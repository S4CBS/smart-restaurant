import '../src/config';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/db';
import { inventory } from '../src/http';
import { publish } from '../src/routes/layout';
import { INITIAL_FLOORS } from './demo-layout';

async function seed() {
  const demo = process.env.SEED_DEMO === 'true';
  if (demo && process.env.NODE_ENV === 'production') throw new Error('Demo accounts are disabled in production.');
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (email && (!password || password.length < 12)) throw new Error('ADMIN_PASSWORD must contain at least 12 characters.');
  if (email && password) {
    await prisma.user.upsert({ where: { email: email.toLowerCase() }, update: {}, create: {
      email: email.toLowerCase(), name: 'Администратор', phone: randomUUID().slice(0, 30),
      passwordHash: await bcrypt.hash(password, 12), role: 'admin',
    } });
  }
  if (demo) {
    for (const [index, role] of (['guest', 'manager', 'constructor', 'admin'] as const).entries()) {
      const email = role + '@restaurant.test';
      await prisma.user.upsert({ where: { email }, update: {}, create: {
        role, email, name: 'Демо ' + role, phone: '+7999000000' + index,
        passwordHash: await bcrypt.hash('Restaurant2026!', 10),
      } });
    }
  }
  await inventory(async tx => {
    if (await tx.layoutWorkspace.findUnique({ where: { id: 1 } })) return;
    const floors = INITIAL_FLOORS.map(floor => {
      const floorId = randomUUID();
      return { ...floor, id: floorId, zones: floor.zones.map(zone => {
        const zoneId = randomUUID();
        return { ...zone, id: zoneId, floorId, tables: zone.tables.map(table => ({ ...table, id: randomUUID(), zoneId })) };
      }) };
    });
    await publish(tx, floors, null, 1, 1, 'Начальная планировка');
  });
}
seed().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
