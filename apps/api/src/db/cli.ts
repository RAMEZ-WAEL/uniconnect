import { createPool } from './pool.js';
import { migrate, migrationStatus } from './migrate.js';
import { seed } from './seed.js';

const command = process.argv[2];
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env first.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production' && command === 'seed') {
  console.error('Refusing to seed demo accounts when NODE_ENV=production.');
  process.exit(1);
}

const db = createPool(url, 2);
const target = new URL(url);
const where = `${target.hostname}:${target.port || 5432}${target.pathname}`; // never print credentials

try {
  if (command === 'migrate') {
    const applied = await migrate(db);
    console.warn(
      applied.length ? `Applied to ${where}: ${applied.join(', ')}` : `${where} is up to date.`,
    );
  } else if (command === 'status') {
    for (const m of await migrationStatus(db)) {
      console.warn(
        `${String(m.version).padStart(4, '0')}_${m.name}  ${m.applied ? `applied ${m.appliedAt?.toISOString()}` : 'PENDING'}`,
      );
    }
  } else if (command === 'seed') {
    const env = (name: string) => {
      const value = process.env[name];
      if (!value) throw new Error(`${name} is not set (see .env.example)`);
      return value;
    };
    const result = await seed(db, {
      sources: { sis: env('SIS_BASE_URL'), hr: env('HR_BASE_URL') },
      passwords: {
        admin: env('SEED_ADMIN_PASSWORD'),
        operator: env('SEED_OPERATOR_PASSWORD'),
        viewer: env('SEED_VIEWER_PASSWORD'),
      },
    });
    console.warn(
      `Seeded ${where}. Source systems ready. ${result.usersCreated.length ? `Created users: ${result.usersCreated.join(', ')}` : 'Demo users already existed (passwords unchanged).'}`,
    );
  } else {
    console.error('Usage: cli.ts <migrate|status|seed>');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Database command failed: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
