# Testing

| Suite                 | Location                                                | Runs against                                                                                  | Command                              |
| --------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------ |
| Simulator tests       | `apps/simulators/test`                                  | in-process Fastify                                                                            | `npm test -w @uniconnect/simulators` |
| API unit tests        | `apps/api/test/{adapters,engine,config}.test.ts`        | pure functions, in-memory fakes                                                               | `npm test -w @uniconnect/api`        |
| API integration tests | `apps/api/test/{database,sync.integration,api}.test.ts` | **real PostgreSQL** (`TEST_DATABASE_URL`) and **real simulator HTTP servers** on random ports | `npm test -w @uniconnect/api`        |
| OpenAPI drift         | `apps/api/test/openapi.test.ts`                         | route definitions vs `docs/openapi.json`                                                      | `npm test -w @uniconnect/api`        |
| Regression tests      | `apps/api/test/robustness.test.ts`                      | real PostgreSQL, sources that misbehave on purpose                                            | `npm test -w @uniconnect/api`        |
| Web component tests   | `apps/web/test`                                         | jsdom + React Testing Library, `fetch` stubbed per test                                       | `npm test -w @uniconnect/web`        |
| End-to-end            | `e2e/`                                                  | full stack in Chromium, isolated `uniconnect_e2e` database                                    | `npm run test:e2e`                   |

`npm test` runs all but the last; CI also runs the E2E suite.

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

- **Accessibility:** axe (WCAG 2.1 A and AA) on every page, in light and dark mode, and no page may
  scroll sideways at 390 or 1280 px.

## Latest verified results (2026-12-24)

| Check                                                     | Result                        |
| --------------------------------------------------------- | ----------------------------- |
| `npm test`                                                | 6 + 100 + 18 = 124 passed     |
| `npm run test:e2e`                                        | 19 passed                     |
| `npm run verify` (format, lint, types, tests, build)      | clean                         |
| `npm audit` (all dependencies)                            | 0 vulnerabilities             |
| Schemathesis, generated requests as operator and as admin | 4,948 requests, no 5xx answer |
| 6,000 requests with hostile values on real ids, as admin  | no 5xx answer                 |

## Robustness review (2026-12-24)

The code was read again as a reviewer would, and every suspicion was written down as a test first. These
are the ones that failed. Tests: `apps/api/test/robustness.test.ts` (A), `e2e/regressions.spec.ts` (E),
`apps/web/test/format.test.ts` (W).

| #   | Finding                                                                                               | Effect                                                                                              | Test |
| --- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---- |
| R1  | A NUL character or half a surrogate pair in one record                                                | The whole run failed instead of that record                                                         | A    |
| R2  | A number handed from one student to another within a feed                                             | A conflict that was none; such records are now tried again at the end                               | A    |
| R3  | An empty, repeated or circular page from the source                                                   | The run was called a success although records were missing                                          | A    |
| R4  | A response cut off half way                                                                           | Treated as bad data and not retried                                                                 | A    |
| R5  | A run that could not save its result, or not start at all                                             | Stayed "running" and blocked its source until a restart                                             | A    |
| R6  | Starting a second API process                                                                         | Declared the running syncs of the first one dead. Every run now holds a lease                       | A    |
| R7  | A lost idle database connection                                                                       | Ended the API process                                                                               | A    |
| R8  | A run left over for more than 25 days                                                                 | The API could not start: the duration did not fit its column                                        | A    |
| R9  | The session was extended but not its cookie                                                           | Signed out after eight hours in the middle of work                                                  | A    |
| R10 | Two administrators demoting each other at once                                                        | Nobody left who could manage users                                                                  | A    |
| R11 | `X-Forwarded-For` written by the client                                                               | Every guess counted as a new address for the login limit                                            | A    |
| R12 | Unusual input (NUL characters in text, search and ids)                                                | 500                                                                                                 | A    |
| R13 | A dismissed failure came back with the next sync                                                      | Dismissing had no lasting effect. It now stays dismissed until the source sends something different | A, E |
| R14 | Two people dismissing one failure at once                                                             | Both were told it worked, two audit entries                                                         | A    |
| R15 | Audit entries were written after the change, not with it                                              | A change could exist without its entry                                                              | A    |
| R16 | "Settings saved" was never visible, and a health check threw away unsaved settings                    | Lost input                                                                                          | E    |
| R17 | Opening a failure jumped back to page 1 of the list                                                   | Lost place                                                                                          | E    |
| R18 | A page past the end said there are no records                                                         | Misleading                                                                                          | E    |
| R19 | The search box kept its text after the search was cleared from the menu                               | Box and list disagreed                                                                              | E    |
| R20 | A server that is down looked like being signed out, and "Sign out" claimed success when it had failed | The session was still open                                                                          | E    |
| R21 | One failed refresh replaced the page, and the form on it, by an error                                 | Lost input                                                                                          | E    |
| R22 | The next page opened scrolled down; on a phone, a tapped failure opened out of sight                  | Looked as if nothing had happened                                                                   | E    |
| R23 | Tables on phones showed the first two columns; the run table hid "Failed" on a laptop                 | Rows are cards on small screens, run columns fit at 1280 px                                         | E    |
| R24 | Link contrast on the selected row, record payload not reachable by keyboard                           | Accessibility                                                                                       | E    |
| R25 | 1 min 60 s                                                                                            | Now 2 min 0 s                                                                                       | W    |

## Test databases

`apps/api/test/helpers.ts` refuses to run unless the database name ends in `_test`, and
`apps/api/src/db/e2e-prepare.ts` refuses unless it ends in `_e2e`. Both truncate application
tables before use, so never point them at a database you care about.

The API test files share one database, so Vitest runs them sequentially (`fileParallelism: false`).
