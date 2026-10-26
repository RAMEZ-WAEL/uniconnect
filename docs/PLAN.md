# UniConnect — Implementation Plan

UniConnect is a University Systems Integration Hub. It pulls records from independent
university systems, validates and normalises them, stores them in one PostgreSQL database,
and makes every synchronisation observable, retryable and auditable.

All data is synthetic. No real university system is contacted.

## 1. Functional requirements

| ID  | Requirement                                                                                                                                                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Two independent simulated source systems: **SIS** (students, programmes, enrolment) and **HR** (staff, departments, roles, employment status). Each runs as its own HTTP service with its own data shape, auth key, pagination style and failure modes. |
| F2  | A central integration layer with one adapter per source: health check, paginated fetch, single-record fetch, validation, field mapping and normalisation.                                                                                               |
| F3  | Synchronisation runs that create, update, leave unchanged, skip or fail each record, are idempotent, and never create duplicates.                                                                                                                       |
| F4  | Bounded retry with exponential backoff for transient source errors; permanent errors are recorded once and are not retried automatically.                                                                                                               |
| F5  | Persisted run history: status, timing, counters, attempts, error summary, per-record items.                                                                                                                                                             |
| F6  | Failure inbox: open failures per source record, retry (single or all of a run), dismiss (admin).                                                                                                                                                        |
| F7  | Student and staff directories with search, filters, sorting and pagination.                                                                                                                                                                             |
| F8  | Authentication (email + password, server-side sessions) and role-based authorisation: `admin`, `operator`, `viewer`.                                                                                                                                    |
| F9  | User and role administration for admins.                                                                                                                                                                                                                |
| F10 | Audit log of security-relevant and data-changing actions.                                                                                                                                                                                               |
| F11 | Health endpoints and an operational status page (DB, sources, last runs).                                                                                                                                                                               |
| F12 | Dashboard with live figures from the API.                                                                                                                                                                                                               |

## 2. Non-functional requirements

- Modular monolith; every layer testable without HTTP.
- Versioned, forward-only SQL migrations; the app starts from an empty database with documented commands.
- Deterministic seed data.
- Structured JSON logs with request IDs; no secrets, tokens, passwords or unnecessary personal data in logs.
- Consistent JSON error envelope; no stack traces to clients.
- Responsive, accessible UI (semantic HTML, labels, keyboard support, visible focus, contrast).
- Runs locally without paid services.

## 3. Architecture

```
            ┌──────────────┐      ┌──────────────┐
            │ SIS simulator│      │ HR simulator │   apps/simulators (2 processes)
            │  :4101       │      │  :4102       │
            └──────▲───────┘      └──────▲───────┘
                   │ HTTP + API key      │
┌──────────────────┴─────────────────────┴───────────────────┐
│ apps/api  (Fastify, modular monolith)                       │
│  http/ routes ─▶ services ─▶ repositories ─▶ PostgreSQL     │
│  integrations/ adapters (sis, hr) + http client w/ retry    │
│  sync/ engine (pure orchestration) + runner (concurrency)   │
│  auth/ sessions, password hashing, RBAC                     │
│  audit/, health/, db/ migrations + seed                     │
└──────────────────▲──────────────────────────────────────────┘
                   │ JSON over /api/v1 (cookie session)
┌──────────────────┴──────────────┐
│ apps/web  (React + TypeScript)  │
└─────────────────────────────────┘
```

Boundaries:

- **routes** parse/validate input (zod), check permissions, call services, shape responses.
- **services** hold business rules and transactions.
- **repositories** are the only code that writes SQL (parameterised queries only).
- **integrations** know source formats; they return normalised records or typed validation errors.
- **sync engine** depends on interfaces (adapter, store, clock, sleep), so it is unit-testable.

## 4. Data model

- `roles`, `role_permissions`: role name → permission strings.
- `users`: email (unique, case-insensitive), display name, scrypt password hash, role, active flag.
- `sessions`: SHA-256 of the session token, user, expiry, last seen.
- `source_systems`: key (`sis`/`hr`), entity type, base URL, enabled flag, integration settings
  (timeout, max retries, backoff base, page size), health status, last successful sync.
- `students`: unique `(source_system_id, external_id)`, unique `student_number`, normalised fields,
  `content_hash`, timestamps.
- `staff`: unique `(source_system_id, external_id)`, unique `employee_number`, normalised fields,
  `content_hash`, timestamps.
- `sync_runs`: status, trigger (`manual`/`retry`), scope, actor, counters, attempts, timings,
  error summary. A partial unique index allows only one active run per source.
- `sync_run_items`: per-record outcome for every non-unchanged record (created, updated,
  skipped, failed) with error code/message.
- `sync_failures`: one open failure per `(source, external_id)`; category (`validation`,
  `conflict`, `transient`), attempts, sanitised payload, status (`open`, `resolved`, `dismissed`).
- `audit_events`: append-only (trigger blocks UPDATE/DELETE).

## 5. Synchronisation semantics

For each source record the engine decides one outcome:

| Outcome   | Rule                                                                                                                                   |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| created   | valid; no row for `(source, external_id)` yet.                                                                                         |
| updated   | valid; row exists and the normalised content hash changed.                                                                             |
| unchanged | valid; hash equal. Nothing is written.                                                                                                 |
| skipped   | intentionally out of scope (SIS applicants, HR external contractors, test accounts) or a duplicate `external_id` within the same feed. |
| failed    | validation error, or conflict (e.g. a `student_number` already owned by another external id). Recorded as an item and an open failure. |

- A record that succeeds resolves its open failure.
- Page fetches retry transient errors (network, timeout, 429, 5xx) up to `max_retries` with
  exponential backoff + jitter. 4xx errors other than 429 are permanent.
- Run status: `succeeded` (no failures), `partially_failed` (some records or a later page failed),
  `failed` (nothing could be fetched or an unexpected error), `running`, `queued`.
- Only one active run per source (DB partial unique index → HTTP 409).
- Runs left `running` by a crashed process are marked `failed` on startup.
- Retry runs re-fetch only specific external IDs via the source's single-record endpoint.

## 6. API (prefix `/api/v1`, documented in OpenAPI at `/api/docs`)

Auth: `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`.
Dashboard: `GET /dashboard/summary`.
Integrations: `GET /integrations`, `GET /integrations/:key`, `PATCH /integrations/:key` (admin),
`POST /integrations/:key/health-check` (operator), `POST /integrations/:key/sync` (operator).
Runs: `GET /sync-runs`, `GET /sync-runs/:id`, `GET /sync-runs/:id/items`,
`POST /sync-runs/:id/retry-failures` (operator).
Failures: `GET /failures`, `GET /failures/:id`, `POST /failures/:id/retry` (operator),
`POST /failures/:id/dismiss` (admin).
Records: `GET /students`, `GET /students/:id`, `GET /staff`, `GET /staff/:id`.
Admin: `GET /roles`, `GET /users`, `POST /users`, `PATCH /users/:id`, `GET /audit-events`.
Ops: `GET /system/status` (auth), `GET /health/live`, `GET /health/ready` (public, minimal).

Errors: `{ "error": { "code", "message", "details?", "requestId" } }`.
Lists: `{ "data": [...], "pagination": { "page", "pageSize", "total", "totalPages" } }`.

## 7. Authentication and authorisation

- Passwords hashed with scrypt (Node `crypto`, random salt, parameters stored with the hash);
  constant-time comparison; dummy hash for unknown users.
- Login sets an `HttpOnly`, `SameSite=Lax` cookie containing a 256-bit random token;
  the DB stores only its SHA-256. Idle expiry, logout deletes the session.
- State-changing requests must carry `Content-Type: application/json` and a whitelisted
  `Origin` when present (CSRF defence in depth).
- Login is rate-limited; failures are audited without recording the password.
- Permissions are checked on the server for every route.

| Permission                                                              | viewer | operator | admin |
| ----------------------------------------------------------------------- | :----: | :------: | :---: |
| read dashboard, integrations, runs, failures, students, staff, status   |   ✓    |    ✓     |   ✓   |
| `sync:run`, `failures:retry`, `integrations:health-check`               |        |    ✓     |   ✓   |
| `integrations:manage`, `failures:dismiss`, `users:manage`, `audit:read` |        |          |   ✓   |

## 8. Frontend

Login · Dashboard · Integrations · Integration detail (settings, health check, start sync) ·
Sync history · Run detail (live progress, items, retry failures) · Failures (filter, inspect,
retry, dismiss) · Students · Staff · Users & roles · Audit log · System status · Logout.

## 9. Test strategy

- **Unit:** mapping/validation, hashing, retry/backoff, sync engine with in-memory fakes,
  password hashing, permission matrix.
- **Integration (real PostgreSQL `uniconnect_test`, real simulator HTTP servers):** migrations,
  repositories, full sync (idempotency, duplicates, partial failures, retries, conflicts,
  concurrency), auth/RBAC via `fastify.inject`, audit events, OpenAPI drift.
- **Frontend:** component tests for critical interactions (login, permission-gated actions,
  confirmation dialogs, error states).
- **End-to-end (Playwright):** login → sync → inspect → retry → logout; viewer restrictions.

## 10. Milestones and acceptance

1. Foundation, tooling, migrations, seed. 2. Simulators + adapters. 3. Sync engine + runner.
2. Auth/RBAC/audit. 5. Remaining API + OpenAPI. 6. Frontend. 7. E2E, CI, hardening, docs.
   Acceptance criteria are the ones listed in the project brief; status is tracked in
   `docs/PROGRESS.md`.
