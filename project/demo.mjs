import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';

const root = fileURLToPath(new URL('.', import.meta.url));
const server = join(root, 'server');
const data = join(root, '.demo');
const db = join(data, 'postgres');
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
  if (spawnSync(ctl,['-D',db,'status'],{stdio:'ignore'}).status !== 0) {
    await available(55432);
    run(ctl,['-D',db,'-l',join(data,'postgres.log'),'-o','-h 127.0.0.1 -p 55432','-w','start']);
  }
  try {
    npm(server,'run','db:generate');
    run(process.execPath,['node_modules/prisma/build/index.js','migrate','deploy']);
    npm(server,'run','db:seed');
    process.on('SIGINT', () => {});
    run(process.execPath,['--import','tsx','scripts/defense.ts', ...(prepareOnly ? ['--prepare'] : [])]);
  } finally {
    run(ctl,['-D',db,'-m','fast','-w','stop']);
  }
}
start().catch(error => { console.error(error.message); process.exitCode = 1; });
