import 'dotenv/config';
import { createInboxHttpServer, LocalSmtpServer } from '../src/services/localSmtp';

const smtpHost = process.env.LOCAL_SMTP_HOST || '127.0.0.1';
const smtpPort = Number(process.env.LOCAL_SMTP_PORT || 1025);
const webPort = Number(process.env.LOCAL_SMTP_WEB_PORT || 1080);

const authUser = process.env.LOCAL_SMTP_USER || (process.env.SMTP_USER && process.env.SMTP_PASS ? process.env.SMTP_USER : undefined);
const authPass = process.env.LOCAL_SMTP_PASS || (process.env.SMTP_USER && process.env.SMTP_PASS ? process.env.SMTP_PASS : undefined);

const smtp = new LocalSmtpServer({
  host: smtpHost,
  port: smtpPort,
  ...(authUser && authPass ? { username: authUser, password: authPass } : {}),
});

await smtp.listen();
const inbox = createInboxHttpServer(smtp, smtpHost);
inbox.on('error', (err) => {
  console.error('[local-smtp] HTTP inbox error:', err);
  process.exit(1);
});
inbox.listen(webPort, smtpHost, () => {
  console.info(`Local SMTP listening on smtp://${smtpHost}:${smtp.port}`);
  console.info(`Local SMTP Web Inbox: http://${smtpHost}:${webPort}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    inbox.close(() => void smtp.close().then(() => process.exit(0)));
  });
}
