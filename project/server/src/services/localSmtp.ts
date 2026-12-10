import net from 'node:net';
import http from 'node:http';
import { randomUUID } from 'node:crypto';

export interface CapturedEmail {
  id: string;
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  raw: string;
  receivedAt: string;
}

export interface LocalSmtpOptions {
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  failDataCode?: number;
  delayDataMs?: number;
  maxMessages?: number;
}

function decodeMimeWords(input: string): string {
  const unfolded = input.replace(/\r?\n([ \t]+)/g, '$1');
  const collapsed = unfolded.replace(/(=\?[^?]+\?[BQ]\?[^?]*\?=)\s+(==?\?[^?]+\?[BQ]\?[^?]*\?=)/gi, '$1$2');
  return collapsed.replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_m, charset: string, enc: string, data: string) => {
    if (!data) return '';
    try {
      const lower = charset.toLowerCase();
      if (enc.toUpperCase() === 'B') {
        const buf = Buffer.from(data, 'base64');
        return lower.includes('utf-8') || lower === 'utf8' ? buf.toString('utf8') : buf.toString('latin1');
      }
      const bytes: number[] = [];
      const norm = data.replace(/_/g, ' ');
      for (let i = 0; i < norm.length; i++) {
        if (norm[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(norm.slice(i + 1, i + 3))) {
          bytes.push(parseInt(norm.slice(i + 1, i + 3), 16));
          i += 2;
        } else {
          bytes.push(norm.charCodeAt(i) & 0xff);
        }
      }
      const buf = Buffer.from(bytes);
      return lower.includes('utf-8') || lower === 'utf8' ? buf.toString('utf8') : buf.toString('latin1');
    } catch {
      return data;
    }
  });
}

function decodeQuotedPrintable(input: string): string {
  const soft = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < soft.length; i++) {
    if (soft[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(soft.slice(i + 1, i + 3))) {
      bytes.push(parseInt(soft.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const cp = soft.codePointAt(i)!;
      const ch = String.fromCodePoint(cp);
      const chunk = Buffer.from(ch, 'utf8');
      for (const b of chunk) bytes.push(b);
      if (cp > 0xffff) i++;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function decodeBodyPart(headersRaw: string, bodyRaw: string): string {
  const unfolded = headersRaw.replace(/\r?\n([ \t]+)/g, '$1');
  const cteMatch = unfolded.match(/^content-transfer-encoding:[ \t]*([^\r\n]+)/im);
  const cte = cteMatch?.[1]?.trim().toLowerCase() ?? '';
  if (cte === 'base64') return Buffer.from(bodyRaw.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (cte === 'quoted-printable') return decodeQuotedPrintable(bodyRaw);
  return bodyRaw;
}

function extractBodyRecursive(headersRaw: string, bodyRaw: string): { text: string; html: string } {
  const unfolded = headersRaw.replace(/\r?\n([ \t]+)/g, '$1');
  const ctMatch = unfolded.match(/^content-type:[ \t]*([^;\r\n]+)(?:[^\r\n]*?boundary="?([^"\r\n;]+)"?)?/im);
  const contentType = ctMatch?.[1]?.trim().toLowerCase() ?? 'text/plain';
  const boundary = ctMatch?.[2];

  let text = '';
  let html = '';

  if (boundary && contentType.startsWith('multipart/')) {
    const escaped = boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = bodyRaw.split(new RegExp(`(?:^|\\r?\\n)--${escaped}(?:--)?(?:\\r?\\n|$)`));
    for (const part of parts) {
      if (!part.trim()) continue;
      const pIdx = part.search(/\r?\n\r?\n/);
      if (pIdx < 0) continue;
      const pHeaders = part.slice(0, pIdx);
      const pBody = part.slice(pIdx).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
      const sub = extractBodyRecursive(pHeaders, pBody);
      if (!text && sub.text) text = sub.text;
      if (!html && sub.html) html = sub.html;
    }
    return { text, html };
  }

  const decoded = decodeBodyPart(headersRaw, bodyRaw);
  if (contentType === 'text/html') html = decoded;
  else if (contentType.startsWith('text/')) text = decoded;
  return { text, html };
}

export function parseRawEmail(raw: string): Pick<CapturedEmail, 'subject' | 'text' | 'html'> {
  const splitIdx = raw.search(/\r?\n\r?\n/);
  const headersRaw = splitIdx >= 0 ? raw.slice(0, splitIdx) : raw;
  const bodyRaw = splitIdx >= 0 ? raw.slice(splitIdx).replace(/^\r?\n\r?\n/, '') : '';
  const unfolded = headersRaw.replace(/\r?\n([ \t]+)/g, '$1');
  const subjectMatch = unfolded.match(/^subject:[ \t]*([^\r\n]+)/im);
  const subject = subjectMatch ? decodeMimeWords(subjectMatch[1].trim()) : '';
  const { text, html } = extractBodyRecursive(headersRaw, bodyRaw);
  return { subject, text, html };
}

function extractAddress(arg: string): string {
  const m = arg.match(/<([^>]*)>/);
  if (m) return m[1].trim();
  return arg.split(/\s+/)[0]?.trim() ?? '';
}

export class LocalSmtpServer {
  public readonly messages: CapturedEmail[] = [];
  private server: net.Server;
  private options: LocalSmtpOptions;
  private sockets = new Set<net.Socket>();
  private boundPort: number | null = null;

  constructor(options: LocalSmtpOptions = {}) {
    this.options = { ...options };
    this.server = net.createServer((socket) => this.handleConnection(socket));
  }

  public get port(): number {
    const addr = this.server.address();
    if (typeof addr === 'object' && addr) return addr.port;
    return this.boundPort ?? this.options.port ?? 0;
  }

  public setBehavior(patch: Pick<LocalSmtpOptions, 'failDataCode' | 'delayDataMs'>) {
    Object.assign(this.options, patch);
  }

  public clear() {
    this.messages.length = 0;
  }

  public listen(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.options.port ?? 0, this.options.host ?? '127.0.0.1', () => {
        this.server.removeListener('error', reject);
        this.boundPort = this.port;
        resolve(this.boundPort);
      });
    });
  }

  public close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  private handleConnection(socket: net.Socket) {
    this.sockets.add(socket);
    socket.setTimeout(60_000);
    socket.on('timeout', () => socket.destroy());
    socket.on('error', () => {
      this.sockets.delete(socket);
    });

    let rawBuf = Buffer.alloc(0);
    let inData = false;
    let authStage: null | 'plain' | 'login_user' | 'login_pass' = null;
    let authUser = '';
    const authRequired = Boolean(this.options.username && this.options.password);
    let authenticated = !authRequired;
    let mailFrom: string | null = null;
    let rcptTo: string[] = [];
    const dataLines: string[] = [];
    let delayTimer: NodeJS.Timeout | null = null;

    socket.on('close', () => {
      this.sockets.delete(socket);
      if (delayTimer) {
        clearTimeout(delayTimer);
        delayTimer = null;
      }
    });

    const send = (line: string) => {
      if (!socket.destroyed) socket.write(line + '\r\n');
    };

    const verifyCreds = (user: string, pass: string) =>
      !authRequired || (user === this.options.username && pass === this.options.password);

    send('220 localhost Maison Lumiere Local SMTP');

    socket.on('data', (chunk) => {
      if (rawBuf.length + chunk.length > 10 * 1024 * 1024) {
        send('552 5.3.4 Message size exceeds fixed maximum');
        socket.destroy();
        return;
      }
      rawBuf = Buffer.concat([rawBuf, chunk]);

      while (true) {
        const crlf = rawBuf.indexOf('\r\n');
        if (crlf < 0) break;
        const rawLine = rawBuf.subarray(0, crlf).toString('utf8');
        rawBuf = rawBuf.subarray(crlf + 2);

        if (inData) {
          if (rawLine === '.') {
            inData = false;
            const raw = dataLines.join('\r\n');
            dataLines.length = 0;
            const fromSnap = mailFrom ?? '';
            const toSnap = [...rcptTo];
            mailFrom = null;
            rcptTo = [];

            const finalize = () => {
              delayTimer = null;
              if (socket.destroyed) return;
              if (this.options.failDataCode) {
                const prefix = String(this.options.failDataCode).startsWith('4') ? '4.7.1' : '5.7.1';
                send(`${this.options.failDataCode} ${prefix} Local SMTP simulated error`);
              } else {
                const parsed = parseRawEmail(raw);
                const max = this.options.maxMessages ?? 500;
                if (this.messages.length >= max) this.messages.shift();
                this.messages.push({
                  id: randomUUID(),
                  from: fromSnap,
                  to: toSnap,
                  ...parsed,
                  raw,
                  receivedAt: new Date().toISOString(),
                });
                send('250 2.0.0 Ok: queued locally');
              }
            };
            if (this.options.delayDataMs && this.options.delayDataMs > 0) {
              delayTimer = setTimeout(finalize, this.options.delayDataMs);
            } else {
              finalize();
            }
          } else {
            dataLines.push(rawLine.startsWith('..') ? rawLine.slice(1) : rawLine);
          }
          continue;
        }

        if (authStage) {
          const trimmed = rawLine.trim();
          if (trimmed === '*') {
            authStage = null;
            send('501 5.7.0 Authentication canceled');
            continue;
          }
          if (authStage === 'plain') {
            authStage = null;
            const parts = Buffer.from(trimmed, 'base64').toString('utf8').split('\0');
            if (verifyCreds(parts[1] ?? '', parts[2] ?? '')) {
              authenticated = true;
              send('235 2.7.0 Authentication successful');
            } else {
              send('535 5.7.8 Authentication credentials invalid');
            }
            continue;
          }
          if (authStage === 'login_user') {
            authUser = Buffer.from(trimmed, 'base64').toString('utf8');
            authStage = 'login_pass';
            send('334 UGFzc3dvcmQ6');
            continue;
          }
          if (authStage === 'login_pass') {
            const pass = Buffer.from(trimmed, 'base64').toString('utf8');
            authStage = null;
            if (verifyCreds(authUser, pass)) {
              authenticated = true;
              send('235 2.7.0 Authentication successful');
            } else {
              send('535 5.7.8 Authentication credentials invalid');
            }
            continue;
          }
        }

        const lineTrim = rawLine.trim();
        const spaceIdx = lineTrim.search(/\s/);
        const verb = (spaceIdx < 0 ? lineTrim : lineTrim.slice(0, spaceIdx)).toUpperCase();
        const rest = spaceIdx < 0 ? '' : lineTrim.slice(spaceIdx + 1).trim();

        if (verb === 'EHLO') {
          send('250-localhost');
          if (authRequired) send('250-AUTH PLAIN LOGIN');
          send('250 8BITMIME');
        } else if (verb === 'HELO') {
          send('250 localhost');
        } else if (verb === 'AUTH') {
          const [mechRaw, initial] = rest.split(/\s+/, 2);
          const mech = (mechRaw ?? '').toUpperCase();
          if (mech === 'PLAIN') {
            if (initial) {
              const parts = Buffer.from(initial, 'base64').toString('utf8').split('\0');
              if (verifyCreds(parts[1] ?? '', parts[2] ?? '')) {
                authenticated = true;
                send('235 2.7.0 Authentication successful');
              } else {
                send('535 5.7.8 Authentication credentials invalid');
              }
            } else {
              authStage = 'plain';
              send('334 ');
            }
          } else if (mech === 'LOGIN') {
            if (initial) {
              authUser = Buffer.from(initial, 'base64').toString('utf8');
              authStage = 'login_pass';
              send('334 UGFzc3dvcmQ6');
            } else {
              authStage = 'login_user';
              send('334 VXNlcm5hbWU6');
            }
          } else {
            send('504 5.5.4 Unrecognized authentication type');
          }
        } else if (verb === 'MAIL' && rest.toUpperCase().startsWith('FROM:')) {
          if (!authenticated) {
            send('530 5.7.0 Authentication required');
            continue;
          }
          mailFrom = extractAddress(rest.slice(5).trim());
          rcptTo = [];
          send('250 2.1.0 Ok');
        } else if (verb === 'RCPT' && rest.toUpperCase().startsWith('TO:')) {
          if (!authenticated) {
            send('530 5.7.0 Authentication required');
            continue;
          }
          if (mailFrom === null) {
            send('503 5.5.1 Need MAIL command');
            continue;
          }
          rcptTo.push(extractAddress(rest.slice(3).trim()));
          send('250 2.1.5 Ok');
        } else if (verb === 'DATA' && rest === '') {
          if (!authenticated) {
            send('530 5.7.0 Authentication required');
            continue;
          }
          if (mailFrom === null || rcptTo.length === 0) {
            send('503 5.5.1 Need MAIL and RCPT commands');
            continue;
          }
          inData = true;
          send('354 End data with <CR><LF>.<CR><LF>');
        } else if (verb === 'RSET' && rest === '') {
          mailFrom = null;
          rcptTo = [];
          dataLines.length = 0;
          send('250 2.0.0 Ok');
        } else if (verb === 'NOOP') {
          send('250 2.0.0 Ok');
        } else if (verb === 'QUIT' && rest === '') {
          send('221 2.0.0 Bye');
          socket.end();
        } else {
          send('500 5.5.2 Command not recognized');
        }
      }
    });
  }
}

export function createInboxHttpServer(smtp: LocalSmtpServer, host = '127.0.0.1'): http.Server {
  const escape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  return http.createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0];
    if (pathname === '/messages' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(smtp.messages));
      return;
    }
    if (pathname === '/messages' && req.method === 'DELETE') {
      smtp.clear();
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    const items = [...smtp.messages].reverse().map((m) => `
      <article style="background:#fff;border:1px solid #ded8cb;border-radius:12px;padding:16px;margin-bottom:14px">
        <div style="display:flex;justify-content:space-between;gap:12px;font-size:12px;color:#565e54">
          <span><strong>Кому:</strong> ${escape(m.to.join(', '))} · <strong>От:</strong> ${escape(m.from)}</span>
          <span>${escape(m.receivedAt)}</span>
        </div>
        <h2 style="margin:8px 0;font-size:18px;color:#202a23">${escape(m.subject || '(без темы)')}</h2>
        <pre style="white-space:pre-wrap;font-family:inherit;background:#f5f2eb;padding:12px;border-radius:8px">${escape(m.text || m.html)}</pre>
      </article>`).join('');
    res.end(`<!doctype html><html lang="ru"><meta charset="utf-8"><title>Local SMTP — Maison Lumière</title>
      <body style="font-family:system-ui,sans-serif;background:#f5f2eb;color:#202a23;max-width:860px;margin:32px auto;padding:0 16px">
        <header style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
          <div><h1 style="margin:0">Локальный SMTP-ящик</h1><p style="margin:4px 0 0;color:#565e54">SMTP: ${escape(host)}:${smtp.port} · Писем: ${smtp.messages.length}</p></div>
          <button onclick="fetch('/messages',{method:'DELETE'}).then(()=>location.reload())" style="padding:8px 14px;border-radius:8px;border:1px solid #ded8cb;background:#fff;cursor:pointer">Очистить</button>
        </header>
        ${items || '<p style="color:#565e54">Писем пока нет.</p>'}
      </body></html>`);
  });
}
