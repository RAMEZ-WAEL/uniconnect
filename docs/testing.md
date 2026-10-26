# Testing

| Suite                 | Location                                                | Runs against                                                                                  | Command                              |
| --------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------ |
| Simulator tests       | `apps/simulators/test`                                  | in-process Fastify                                                                            | `npm test -w @uniconnect/simulators` |
| API unit tests        | `apps/api/test/{adapters,engine,config}.test.ts`        | pure functions, in-memory fakes                                                               | `npm test -w @uniconnect/api`        |
| API integration tests | `apps/api/test/{database,sync.integration,api}.test.ts` | **real PostgreSQL** (`TEST_DATABASE_URL`) and **real simulator HTTP servers** on random ports | `npm test -w @uniconnect/api`        |
| OpenAPI drift         | `apps/api/test/openapi.test.ts`                         | route definitions vs `docs/openapi.json`                                                      | `npm test -w @uniconnect/api`        |
| Web component tests   | `apps/web/test`                                         | jsdom + React Testing Library, `fetch` stubbed per test                                       | `npm test -w @uniconnect/web`        |
| End-to-end            | `e2e/`                                                  | full stack in Chromium, isolated `uniconnect_e2e` database                                    | `npm run test:e2e`                   |

`npm test` runs the first five; CI also runs the E2E suite.

## What is covered

- **Mapping and validation:** each deliberate data problem in the simulators (missing/invalid
  email, unknown status, wrong type, missing programme, unknown department, impossible date,
  missing personnel number), normalisation of case/whitespace, skip rules, non-object input.
- **Retry policy:** status classification, exponential backoff with jitter and cap, success after
  transient errors, giving up after `maxRetries`, no retry for permanent errors.
- **Sync engine (fakes):** idempotency, hash-based updates, duplicates in a feed, conflicts,
  validation failures, partial failure when a later page fails, total failure without leaking
  internal error text, scoped retry runs with missing and unreachable records.
- **Sync against PostgreSQL:** exact counters for the SIS and HR datasets, re-running writes
  nothing and does not duplicate failures, data revisions produce the expected
  created/updated/unchanged counts and resolve fixed failures, retry runs fix the rest, flaky
  sources are retried, a source that stays down fails the run and creates nothing, reference data
  outage, concurrent starts (only one run per source), disabled integrations, restart recovery,
  audit events.
- **Database rules:** migrations re-run as no-ops, edited migrations are rejected, the audit log
  is append-only, CHECK constraints, role/permission matrix.
- **HTTP API:** login failure (generic message, audited without the password), validation,
  HttpOnly/SameSite cookie with only the hash stored, 401 for missing/forged sessions, logout
  invalidation, login rate limiting, viewer/operator/admin permissions (including audited
  denials), 202/409/422 sync semantics, pagination, filters, literal `%` in search, sort
  whitelist, failure retry/dismiss, retry-all, settings bounds and immutable base URL, user
  admin rules, deactivation ending sessions, 415 for non-JSON, foreign-origin rejection,
  security headers, request id in errors.
- **Web:** login error and success, role-aware navigation and actions, confirmation before sync,
  API errors shown to the user, partial-failure display, empty and error states, debounced search.
- **E2E:** operator sync → failure inspection → source fix → single-record retry → sign out;
  viewer read access and a direct API call refused with 403; admin creates and deactivates a user
  and finds both actions in the audit log.

## Test databases

`apps/api/test/helpers.ts` refuses to run unless the database name ends in `_test`, and
`apps/api/src/db/e2e-prepare.ts` refuses unless it ends in `_e2e`. Both truncate application
tables before use, so never point them at a database you care about.

The API test files share one database, so Vitest runs them sequentially (`fileParallelism: false`).
