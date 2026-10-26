import { FIRST_NAMES, LAST_NAMES, createRandom, slug } from './random.js';

/** Raw record exactly as the simulated HR / Staff Directory returns it (camelCase, nested name). */
export interface HrEmployee {
  employeeId: string;
  personnelNumber: string | null;
  name: { first: string; last: string };
  workEmail: string;
  department: string;
  jobTitle: string;
  staffCategory: string;
  employmentStatus: string;
  startDate: string;
  isTestAccount?: boolean;
  lastModified: string;
}

export const HR_DEPARTMENTS = [
  { code: 'DEP-CS', name: 'School of Computing' },
  { code: 'DEP-ENG', name: 'Faculty of Engineering' },
  { code: 'DEP-BUS', name: 'Business School' },
  { code: 'DEP-LIFE', name: 'Life Sciences' },
  { code: 'DEP-IT', name: 'IT Services' },
  { code: 'DEP-REG', name: 'Registry' },
  { code: 'DEP-LIB', name: 'Library' },
] as const;

const ACADEMIC_TITLES = ['Lecturer', 'Senior Lecturer', 'Associate Professor', 'Professor'];
const PROFESSIONAL_TITLES = [
  'Systems Analyst',
  'Registry Officer',
  'Librarian',
  'IT Support Engineer',
  'Data Engineer',
];
const STATUSES = ['A', 'A', 'A', 'A', 'A', 'L', 'T'] as const;
export const HR_REVISIONS = 3;
const BASE_COUNT = 48;

function stamp(revision: number, index: number): string {
  const day = String(1 + (index % 27)).padStart(2, '0');
  return `2026-0${Math.min(revision + 6, 9)}-${day}T14:30:00.000Z`;
}

function baseEmployees(): HrEmployee[] {
  const rnd = createRandom(4021);
  const list: HrEmployee[] = [];
  for (let i = 1; i <= BASE_COUNT; i += 1) {
    const first = rnd.pick(FIRST_NAMES);
    const last = rnd.pick(LAST_NAMES);
    const academic = rnd.next() < 0.55;
    const dept = academic
      ? rnd.pick(HR_DEPARTMENTS.slice(0, 4))
      : rnd.pick(HR_DEPARTMENTS.slice(4));
    const year = rnd.int(2008, 2025);
    const month = String(rnd.int(1, 12)).padStart(2, '0');
    list.push({
      employeeId: `E-${4000 + i}`,
      personnelNumber: `P${String(4000 + i).padStart(6, '0')}`,
      name: { first, last },
      workEmail: `${slug(first)}.${slug(last)}${i}@staff.uniconnect.test`,
      department: dept.code,
      jobTitle: academic ? rnd.pick(ACADEMIC_TITLES) : rnd.pick(PROFESSIONAL_TITLES),
      staffCategory: academic ? 'ACADEMIC' : 'PROFESSIONAL',
      employmentStatus: rnd.pick(STATUSES),
      startDate: `${year}-${month}-01`,
      lastModified: stamp(1, i),
    });
  }
  return list;
}

function byId(list: HrEmployee[], n: number): HrEmployee {
  const record = list.find((e) => e.employeeId === `E-${4000 + n}`);
  if (!record) throw new Error(`missing HR fixture ${n}`);
  return record;
}

export function buildHrDataset(revision: number): HrEmployee[] {
  const list = baseEmployees();

  // --- Revision 1: data quality problems -------------------------------------------------
  byId(list, 5).department = 'DEP-UNKNOWN'; // unknown department -> validation failure
  byId(list, 9).startDate = '2019-13-45'; // impossible date -> validation failure
  byId(list, 12).personnelNumber = null; // missing personnel number -> validation failure
  byId(list, 18).staffCategory = 'EXTERNAL'; // external contractor -> skipped
  byId(list, 24).isTestAccount = true; // test account -> skipped
  byId(list, 30).workEmail = 'Mixed.CASE30@Staff.UniConnect.TEST'; // normalised to lower case

  if (revision >= 2) {
    byId(list, 5).department = 'DEP-IT';
    byId(list, 2).employmentStatus = 'T';
    byId(list, 4).department = 'DEP-LIB';
    byId(list, 6).jobTitle = 'Head of Department';
    for (const n of [2, 4, 5, 6]) byId(list, n).lastModified = stamp(2, n);
    for (let i = BASE_COUNT + 1; i <= BASE_COUNT + 3; i += 1) {
      list.push({
        employeeId: `E-${4000 + i}`,
        personnelNumber: `P${String(4000 + i).padStart(6, '0')}`,
        name: {
          first: FIRST_NAMES[i % FIRST_NAMES.length] ?? 'New',
          last: LAST_NAMES[i % LAST_NAMES.length] ?? 'Hire',
        },
        workEmail: `new.hire${i}@staff.uniconnect.test`,
        department: 'DEP-CS',
        jobTitle: 'Lecturer',
        staffCategory: 'ACADEMIC',
        employmentStatus: 'A',
        startDate: '2026-09-01',
        lastModified: stamp(2, i),
      });
    }
  }
  if (revision >= 3) {
    byId(list, 9).startDate = '2019-11-01';
    byId(list, 12).personnelNumber = 'P004012';
    byId(list, 7).employmentStatus = 'L';
    for (const n of [7, 9, 12]) byId(list, n).lastModified = stamp(3, n);
  }
  return list;
}
