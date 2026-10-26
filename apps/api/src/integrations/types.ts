export type EntityType = 'student' | 'staff';

export interface NormalizedStudent {
  studentNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  programCode: string;
  programName: string;
  enrollmentStatus: 'enrolled' | 'leave_of_absence' | 'graduated' | 'withdrawn';
  intakeYear: number;
  sourceUpdatedAt: string | null;
}

export interface NormalizedStaff {
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  departmentCode: string;
  departmentName: string;
  jobTitle: string;
  staffCategory: 'academic' | 'professional';
  employmentStatus: 'active' | 'on_leave' | 'terminated';
  startDate: string;
  sourceUpdatedAt: string | null;
}

export type NormalizedRecord = NormalizedStudent | NormalizedStaff;

export interface ValidationIssue {
  path: string;
  message: string;
}

/** Result of mapping one raw source record. */
export type NormalizeResult =
  | { kind: 'ok'; externalId: string; record: NormalizedRecord }
  | { kind: 'skip'; externalId: string; reason: string; message: string }
  | {
      kind: 'invalid';
      externalId: string | null;
      code: string;
      message: string;
      issues: ValidationIssue[];
    };

export type Normalizer = (raw: unknown) => NormalizeResult;

export interface FetchStats {
  requests: number;
  retries: number;
}

export interface HealthResult {
  status: 'healthy' | 'degraded' | 'down';
  latencyMs: number;
  error: string | null;
}

/** Integration settings stored per source system (editable by admins). */
export interface IntegrationSettings {
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  pageSize: number;
}

export interface SourceAdapter {
  readonly key: string;
  readonly entityType: EntityType;
  checkHealth(): Promise<HealthResult>;
  /** Loads reference data (e.g. departments) and returns the record normaliser. */
  prepare(stats: FetchStats): Promise<Normalizer>;
  /** Yields pages of raw records. Transient errors are retried inside; exhausted retries throw. */
  fetchPages(stats: FetchStats): AsyncIterable<unknown[]>;
  /** Fetches one raw record, or null when the source no longer has it. */
  fetchOne(externalId: string, stats: FetchStats): Promise<unknown | null>;
}
