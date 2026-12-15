import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';

const root = fileURLToPath(new URL('.', import.meta.url));
const server = join(root, 'server');
const data = join(root, '.demo');
const db = join(data, 'postgres');
const owner = join(data, 'launcher.pid');
const stopFile = join(data, 'stop');
const windows = process.platform === 'win32';
const host = '127.0.0.1';
const env = { ...process.env, NODE_ENV: 'development', SEED_DEMO: 'true',
  PORT: '3000', WEB_DIST: '../client/dist', WEB_ORIGINS: 'http://127.0.0.1:3000,http://localhost:3000',
  SMTP_HOST: host, SMTP_PORT: '1025', SMTP_SECURE: 'false', SMTP_USER: '', SMTP_PASS: '',
  ADMIN_EMAIL: '', ADMIN_PASSWORD: '', DEV_RETURN_CODES: 'false',
  JWT_SECRET: randomBytes(32).toString('hex'), CODE_SECRET: randomBytes(32).toString('hex') };

function run(file, args, cwd = server) {
  const result = spawnSync(file, args, { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(file + ' failed: ' + result.status);
}
function npm(cwd, ...args) {
  if (windows) run('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], cwd);
  else run('npm', args, cwd);
}
function postgresBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  if (windows) {
    const base = join(process.env.ProgramFiles, 'PostgreSQL');
    if (existsSync(base)) {
      const version = readdirSync(base).sort((a,b) => Number(b)-Number(a))
        .find(v => existsSync(join(base,v,'bin','initdb.exe')));
      if (version) return join(base, version, 'bin');
    }
  }
  return '';
}
function available(port) {
  return new Promise((resolve,reject) => {
    const probe = createServer();
    probe.once('error', () => reject(Error('Port ' + port + ' is busy. Close the previous demo or service.')));
    probe.listen(port,host,() => probe.close(resolve));
  });
}
function install(dir) {
  const lock = createHash('sha256').update(readFileSync(join(dir,'package-lock.json'))).digest('hex');
  const stamp = join(dir,'node_modules','.demo-lock');
  if (existsSync(stamp) && readFileSync(stamp,'utf8') === lock) return;
  npm(dir,'ci','--prefer-offline','--no-audit','--no-fund');
  writeFileSync(stamp,lock);
}

function launcherRunning() {
  if (!existsSync(owner)) return false;
  try {
    const pid = Number(readFileSync(owner, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0); // Probe only. Never terminate a process by PID.
    return true;
  } catch (error) {
    if (error.code === 'ESRCH' || error.code === 'ENOENT') return false;
    throw error;
  }
}

function stopDatabase() {
  if (!existsSync(join(db, 'postmaster.pid'))) return;
  const ctl = join(postgresBin(), 'pg_ctl');
  run(ctl,['-D',db,'-m','fast','-w','stop']);
}

async function stop() {
  // Only for separately launched Windows services recorded before the BAT upgrade.
  const legacy = join(data, 'legacy.json');
  if (windows && existsSync(legacy)) {
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      foreach ($entry in (Get-Content -Raw -LiteralPath '../.demo/legacy.json' | ConvertFrom-Json)) {
        $proc = Get-Process -Id ([int]$entry.id) -ErrorAction SilentlyContinue
        if (!$proc -or $proc.ProcessName -ne 'node' -or
            $proc.StartTime.ToUniversalTime().Ticks.ToString() -ne $entry.started) { continue }
        $line = (Get-CimInstance Win32_Process -Filter ("ProcessId=" + $proc.Id)).CommandLine
        if ($line -notmatch ' --import tsx scripts/(defense|local-smtp)[.]ts$') { continue }
        Stop-Process -InputObject $proc -ErrorAction Stop
        $proc.WaitForExit()
      }
    `]);
    rmSync(legacy);
  }
  if (launcherRunning()) {
    writeFileSync(stopFile, 'stop');
    for (let i = 0; i < 300 && launcherRunning(); i++) await delay(200);
    if (launcherRunning()) throw Error('Stop requested. Launcher is still busy. Check its window.');
  }
  // Recover the private cluster if the launch window was closed abruptly.
  stopDatabase();
  console.log('Demo stopped. Database files preserved.');
}

async function start() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw Error('Node.js 22+ required');
  const prepareOnly = process.argv.includes('--prepare');
  if (!prepareOnly) for (const port of [3000,1025,1080]) await available(port);
  const bin = postgresBin();
  const init = join(bin,'initdb'), ctl = join(bin,'pg_ctl');
  run(init,['--version']);
  const client = join(root,'client');
  install(client);
  install(server);
  npm(client,'run','build');
  mkdirSync(data,{recursive:true});
  const key = join(data,'password');
  if (!existsSync(key)) {
    if (existsSync(join(db,'PG_VERSION'))) throw Error('Missing local demo password file.');
    writeFileSync(key, randomBytes(24).toString('hex')+'\n',{mode:0o600});
  }
  const password = readFileSync(key,'utf8').trim();
  env.DATABASE_URL = 'postgresql://demo:'+password+'@127.0.0.1:55432/postgres?schema=defense_20261215';
  if (!existsSync(join(db,'PG_VERSION'))) {
    run(init,['-D',db,'-U','demo','--pwfile='+key,'--auth=scram-sha-256','--encoding=UTF8','--locale=C']);
  }
  if (existsSync(stopFile)) return;
  if (spawnSync(ctl,['-D',db,'status'],{stdio:'ignore'}).status !== 0) {
    await available(55432);
    run(ctl,['-D',db,'-l',join(data,'postgres.log'),'-o','-h 127.0.0.1 -p 55432','-w','start']);
  }
  try {
    npm(server,'run','db:generate');
    run(process.execPath,['node_modules/prisma/build/index.js','migrate','deploy']);
    npm(server,'run','db:seed');
    process.on('SIGINT', () => {});
    if (existsSync(stopFile)) return;
    env.DEMO_STOP_FILE = stopFile;
    run(process.execPath,['--import','tsx','scripts/defense.ts', ...(prepareOnly ? ['--prepare'] : [])]);
  } finally {
    stopDatabase();
  }
}
async function main() {
  if (process.argv.includes('--stop')) return stop();
  mkdirSync(data, {recursive:true});
  if (existsSync(owner)) {
    if (launcherRunning()) throw Error('Demo is already starting or running.');
    rmSync(owner, {force:true});
  }
  rmSync(stopFile, {force:true});
  writeFileSync(owner, String(process.pid), {flag:'wx'});
  try {
    await start();
  } finally {
    rmSync(owner, {force:true});
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
