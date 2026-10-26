import { hashPassword, MIN_PASSWORD_LENGTH } from '../auth/password.js';
import type { Db } from './pool.js';

export interface SeedOptions {
  sources: { sis: string; hr: string };
  passwords: { admin: string; operator: string; viewer: string };
}

export const DEMO_USERS = [
  { email: 'admin@uniconnect.test', displayName: 'Alex Admin', role: 'admin' },
  { email: 'operator@uniconnect.test', displayName: 'Olivia Operator', role: 'operator' },
  { email: 'viewer@uniconnect.test', displayName: 'Victor Viewer', role: 'viewer' },
] as const;

/**
 * Idempotent development seed: source systems and demo accounts. Existing users keep their
 * passwords; re-running the seed never deletes data. Student and staff records are not seeded
 * directly: they arrive through synchronisation from the simulators.
 */
export async function seed(db: Db, options: SeedOptions): Promise<{ usersCreated: string[] }> {
  for (const [role, pw] of Object.entries(options.passwords)) {
    if (pw.length < MIN_PASSWORD_LENGTH)
      throw new Error(
        `Seed password for ${role} must be at least ${MIN_PASSWORD_LENGTH} characters`,
      );
  }
  await db.query(
    `INSERT INTO source_systems (key, name, description, entity_type, base_url, page_size)
     VALUES ('sis', 'Student Information System', 'Students, programmes and enrolment status (simulated).', 'student', $1, 50),
            ('hr', 'HR / Staff Directory', 'Staff, departments, roles and employment status (simulated).', 'staff', $2, 25)
     ON CONFLICT (key) DO UPDATE SET base_url = EXCLUDED.base_url`,
    [options.sources.sis, options.sources.hr],
  );
  const usersCreated: string[] = [];
  for (const user of DEMO_USERS) {
    const { rowCount } = await db.query(
      `INSERT INTO users (email, display_name, password_hash, role_id)
       VALUES ($1, $2, $3, (SELECT id FROM roles WHERE name = $4))
       ON CONFLICT (email) DO NOTHING`,
      [user.email, user.displayName, await hashPassword(options.passwords[user.role]), user.role],
    );
    if (rowCount) usersCreated.push(user.email);
  }
  return { usersCreated };
}
