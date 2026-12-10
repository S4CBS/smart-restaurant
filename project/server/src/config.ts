import 'dotenv/config';

const production = process.env.NODE_ENV === 'production';
if (production && [process.env.JWT_SECRET, process.env.CODE_SECRET].some(value => !value || value.length < 32)) {
  throw new Error('Configure JWT_SECRET and CODE_SECRET with at least 32 characters.');
}

const bool = (value: string | undefined, fallback = false) =>
  value == null || value.trim() === '' ? fallback : ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());

export const config = {
  trustProxy: Number(process.env.TRUST_PROXY || 0),
  port: Number(process.env.PORT || 4000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/restaurant?schema=public',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  jwtTtlSeconds: Number(process.env.JWT_TTL_SECONDS || 900),
  refreshTtlDays: Number(process.env.REFRESH_TTL_DAYS || 30),
  codeSecret: process.env.CODE_SECRET ?? 'dev-code-secret-change-me',
  codeTtlMinutes: Number(process.env.CODE_TTL_MINUTES || 10),
  codeMaxAttempts: Number(process.env.CODE_MAX_ATTEMPTS || 5),
  devReturnCodes: !production && bool(process.env.DEV_RETURN_CODES, true),
  webOrigins: (process.env.WEB_ORIGINS ?? 'http://localhost:3000,http://localhost:4173,http://localhost:5177,http://127.0.0.1:4173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  mail: {
    host: (process.env.SMTP_HOST ?? '').trim(),
    port: Number(process.env.SMTP_PORT || 465),
    secure: bool(process.env.SMTP_SECURE, true),
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    from: process.env.MAIL_FROM ?? 'Maison Lumière <no-reply@maison-lumiere.ru>',
    timeoutMs: Number(process.env.SMTP_TIMEOUT_MS || 10_000),
  },
};

export const isSmtpConfigured = () => {
  const host = config.mail.host.trim().toLowerCase();
  return Boolean(host && ((config.mail.user && config.mail.pass) || ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)));
};
export const smtpConfigured = isSmtpConfigured();
