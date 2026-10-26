import { FIRST_NAMES, LAST_NAMES, createRandom, slug } from './random.js';

/** Raw record exactly as the simulated Student Information System returns it (snake_case). */
export interface SisStudent {
  id: string;
  student_no: string | null;
  given_name: string;
  family_name: string;
  email: string | null;
  program: { code: string; title: string } | null;
  status: string;
  intake_year: number | string;
  updated_at: string;
}

export const SIS_PROGRAMS = [
  { code: 'CS-BSC', title: 'BSc Computer Science' },
  { code: 'SE-BSC', title: 'BSc Software Engineering' },
  { code: 'DS-MSC', title: 'MSc Data Science' },
  { code: 'EE-BENG', title: 'BEng Electrical Engineering' },
  { code: 'BA-BBA', title: 'Bachelor of Business Administration' },
  { code: 'BIO-BSC', title: 'BSc Biology' },
  { code: 'ARCH-BA', title: 'BA Architecture' },
  { code: 'PSY-BSC', title: 'BSc Psychology' },
] as const;

const STATUSES = ['ENR', 'ENR', 'ENR', 'ENR', 'ENR', 'LOA', 'GRD', 'WDN'] as const;
export const SIS_REVISIONS = 3;
const BASE_COUNT = 120;

function stamp(revision: number, index: number): string {
  const day = String(1 + (index % 27)).padStart(2, '0');
  return `2026-0${Math.min(revision + 6, 9)}-${day}T09:00:00.000Z`;
}

function baseStudents(): SisStudent[] {
  const rnd = createRandom(20260901);
  const students: SisStudent[] = [];
  for (let i = 1; i <= BASE_COUNT; i += 1) {
    const given = rnd.pick(FIRST_NAMES);
    const family = rnd.pick(LAST_NAMES);
    const intake = rnd.int(2021, 2026);
    students.push({
      id: `SIS-${String(i).padStart(6, '0')}`,
      student_no: `S${intake}-${String(i).padStart(4, '0')}`,
      given_name: given,
      family_name: family,
      email: `${slug(given)}.${slug(family)}${i}@student.uniconnect.test`,
      program: { ...rnd.pick(SIS_PROGRAMS) },
      status: rnd.pick(STATUSES),
      intake_year: intake,
      updated_at: stamp(1, i),
    });
  }
  return students;
}

function byId(list: SisStudent[], id: number): SisStudent {
  const record = list.find((s) => s.id === `SIS-${String(id).padStart(6, '0')}`);
  if (!record) throw new Error(`missing SIS fixture ${id}`);
  return record;
}

/**
 * Builds the SIS dataset for a revision. Revision 1 contains deliberate data-quality problems;
 * later revisions model normal source-side change (updates, new students, fixes).
 */
export function buildSisDataset(revision: number): SisStudent[] {
  const list = baseStudents();

  // --- Revision 1: data quality problems -------------------------------------------------
  byId(list, 7).email = null; // missing email -> validation failure
  byId(list, 13).email = 'not-an-email'; // malformed email -> validation failure
  byId(list, 21).status = 'XYZ'; // unknown status code -> validation failure
  byId(list, 34).intake_year = 'twenty-twenty'; // wrong type -> validation failure
  byId(list, 42).student_no = byId(list, 41).student_no; // duplicate student number -> conflict
  byId(list, 55).status = 'APP'; // applicant -> skipped (not yet a student)
  byId(list, 56).status = 'APP';
  byId(list, 63).program = null; // missing programme -> validation failure
  byId(list, 70).given_name = '  Leila  '; // whitespace -> normalised
  byId(list, 70).email = '  LEILA.UPPER70@Student.UniConnect.TEST '; // case/whitespace -> normalised
  // The SIS export has a known bug: one record appears twice in the feed -> second copy skipped.
  list.push({ ...byId(list, 80), program: { ...byId(list, 80).program! } });

  if (revision >= 2) {
    byId(list, 7).email = 'repaired.seven@student.uniconnect.test';
    byId(list, 21).status = 'ENR';
    byId(list, 3).status = 'GRD';
    byId(list, 9).email = 'changed.nine@student.uniconnect.test';
    byId(list, 15).program = { code: 'DS-MSC', title: 'MSc Data Science' };
    byId(list, 55).status = 'ENR'; // applicant enrolled -> created
    for (const id of [3, 7, 9, 15, 21, 55]) byId(list, id).updated_at = stamp(2, id);
    for (let i = BASE_COUNT + 1; i <= BASE_COUNT + 5; i += 1) {
      list.push({
        id: `SIS-${String(i).padStart(6, '0')}`,
        student_no: `S2026-${String(i).padStart(4, '0')}`,
        given_name: FIRST_NAMES[i % FIRST_NAMES.length] ?? 'New',
        family_name: LAST_NAMES[i % LAST_NAMES.length] ?? 'Student',
        email: `new.student${i}@student.uniconnect.test`,
        program: { code: 'SE-BSC', title: 'BSc Software Engineering' },
        status: 'ENR',
        intake_year: 2026,
        updated_at: stamp(2, i),
      });
    }
  }
  if (revision >= 3) {
    byId(list, 13).email = 'fixed.thirteen@student.uniconnect.test';
    byId(list, 34).intake_year = 2024;
    byId(list, 42).student_no = 'S2025-0042';
    byId(list, 63).program = { code: 'PSY-BSC', title: 'BSc Psychology' };
    byId(list, 11).status = 'WDN';
    for (const id of [11, 13, 34, 42, 63]) byId(list, id).updated_at = stamp(3, id);
  }
  return list;
}
