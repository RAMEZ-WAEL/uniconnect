// Response shapes of the UniConnect API (see docs/openapi.json).

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
export interface Page<T> {
  data: T[];
  pagination: Pagination;
}

export interface Me {
  id: string;
  email: string;
  displayName: string;
  role: string;
  permissions: string[];
}

export type RunStatus = 'queued' | 'running' | 'succeeded' | 'partially_failed' | 'failed';

export interface SyncRun {
  id: string;
  source: { key: string; name: string };
  status: RunStatus;
  trigger: 'manual' | 'retry';
  scopeSize: number | null;
  parentRunId: string | null;
  triggeredBy: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  counts: {
    fetched: number;
    created: number;
    updated: number;
    unchanged: number;
    skipped: number;
    failed: number;
  };
  fetchRequests: number;
  fetchRetries: number;
  errorSummary: string | null;
}

export interface RunItem {
  id: number;
  externalId: string;
  outcome: 'created' | 'updated' | 'skipped' | 'failed';
  recordId: string | null;
  reasonCode: string | null;
  message: string | null;
  details: unknown;
  createdAt: string;
}

export type HealthStatus = 'unknown' | 'healthy' | 'degraded' | 'down';

export interface Integration {
  key: string;
  name: string;
  description: string;
  entityType: 'student' | 'staff';
  baseUrl: string;
  enabled: boolean;
  settings: { timeoutMs: number; maxRetries: number; retryBaseDelayMs: number; pageSize: number };
  health: {
    status: HealthStatus;
    checkedAt: string | null;
    latencyMs: number | null;
    error: string | null;
  };
  lastSuccessfulSyncAt: string | null;
  recordCount: number;
  openFailures: number;
  lastRun: SyncRun | null;
  activeRunId: string | null;
  updatedAt: string;
}

export interface Failure {
  id: string;
  source: { key: string; name: string };
  externalId: string;
  status: 'open' | 'resolved' | 'dismissed';
  category: 'validation' | 'conflict' | 'transient';
  errorCode: string;
  message: string;
  details: unknown;
  payload: unknown;
  attempts: number;
  firstRunId: string;
  lastRunId: string;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  resolvedByRunId: string | null;
  dismissedBy: string | null;
  dismissReason: string | null;
}

export interface Student {
  id: string;
  externalId: string;
  source: string;
  studentNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  programCode: string;
  programName: string;
  enrollmentStatus: 'enrolled' | 'leave_of_absence' | 'graduated' | 'withdrawn';
  intakeYear: number;
  sourceUpdatedAt: string | null;
  firstSyncedAt: string;
  lastChangedAt: string;
}

export interface StaffMember {
  id: string;
  externalId: string;
  source: string;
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
  firstSyncedAt: string;
  lastChangedAt: string;
}

export interface Facet {
  value: string;
  label: string;
  count: number;
}

export interface DashboardSummary {
  students: { total: number; byStatus: { value: string; count: number }[] };
  staff: { total: number; byStatus: { value: string; count: number }[] };
  integrations: {
    key: string;
    name: string;
    enabled: boolean;
    healthStatus: HealthStatus;
    healthCheckedAt: string | null;
    lastSuccessfulSyncAt: string | null;
    openFailures: number;
  }[];
  openFailures: number;
  runsLast7Days: { day: string; succeeded: number; partiallyFailed: number; failed: number }[];
  recentRuns: SyncRun[];
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: 'admin' | 'operator' | 'viewer';
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface Role {
  name: string;
  description: string;
  permissions: string[];
  userCount: number;
}

export interface AuditEvent {
  id: number;
  occurredAt: string;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  outcome: 'success' | 'failure' | 'denied';
  ip: string | null;
  requestId: string | null;
  details: unknown;
}

export interface SystemStatus {
  status: 'ok' | 'degraded';
  version: string;
  environment: string;
  startedAt: string;
  uptimeSeconds: number;
  nodeVersion: string;
  database: {
    ok: boolean;
    latencyMs: number | null;
    schemaVersion: number | null;
    error: string | null;
  };
  activeRuns: number;
  sessions: { active: number };
  integrations: {
    key: string;
    name: string;
    healthStatus: HealthStatus;
    checkedAt: string | null;
    latencyMs: number | null;
    error: string | null;
  }[];
}
