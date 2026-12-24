# UniConnect — Progress Log

> The entries below were written during development in a private repository that also held an unrelated
> older project. This public repository contains only the UniConnect commits, so the commit ids, branch
> name and paths in the entries refer to the private one.

## Publication (2026-12-24)

- README: demo recording, how the project was built, copyright notice. Screenshots retaken at 2x.
- React Router 7.18.8 and semver 7.8.6 replace versions with known advisories. Two moderate advisories remain in
  `glob`/`minimatch`, pulled in by the Swagger UI plugin; CI fails on high severity only.
- `npm run verify` after the upgrade: format, lint, typecheck and build pass; tests 6 + 71 + 10 passed.

## Phase 0 — Environment inspection (2026-10-26)

**Location mismatch.** The brief names `design`. This session runs in a
cloud container where that path does not exist. The same GitHub repository
(`RAMEZ-WAEL/design`) is cloned at `/home/user/design`, and all work happens there.
`uniconnect` was not accessed.

| Item                          | Finding                                                                                                                                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Git root                      | `/home/user/design`                                                                                                                                                                                        |
| Remote                        | `origin` → `https://github.com/RAMEZ-WAEL/design`                                                                                                                                                          |
| HEAD at start                 | `e251375` (old garage/computer-centre design, R0.1)                                                                                                                                                        |
| Old design files              | Still tracked and present in this clone (the local deletions described in the brief exist only on the user's machine). Removed here with `git rm` to match the intended state; they remain in history.     |
| Untracked / modified at start | none                                                                                                                                                                                                       |
| OS                            | Linux x86_64, 4 CPUs, 15 GB RAM                                                                                                                                                                            |
| Node / npm / pnpm             | v22.22.0 / 10.9.4 / 10.28.0                                                                                                                                                                                |
| Python                        | 3.13                                                                                                                                                                                                       |
| PostgreSQL                    | 16.15 installed locally (cluster `16/main`, started with `pg_ctlcluster`)                                                                                                                                  |
| Docker                        | CLI 29.8 + Compose v5.6. Daemon was not running; started `dockerd` manually. **Image pulls fail: Docker Hub returns 429 Too Many Requests**, so containers cannot run here. `docker compose config` works. |
| Playwright                    | Chromium preinstalled at `/opt/pw-browsers` (matches `@playwright/test` 1.56.1)                                                                                                                            |

Decision: develop and test against the local PostgreSQL 16 (same major version as the
Compose service). Databases `uniconnect_dev` and `uniconnect_test`, role `uniconnect`.

## Phase 1–2 — Plan and foundation

- Plan recorded in `docs/PLAN.md`.
- npm workspaces: `apps/simulators`, `apps/api`, `apps/web`.
- Initial pins were outdated and `npm audit` reported advisories (fastify, zod, react-router 6,
  esbuild, vitest). Upgraded to current releases; `npm audit` → 0 vulnerabilities.
- npm 10.9.4 crashed (`reading 'edgesOut'`) while resolving Vite 8's optional peers; fixed with a
  root `overrides: { vite: 7.3.7 }`.

## Phase 3–8 — Backend, database, integrations, sync, auth, audit (checkpoint 1)

Completed:

- `apps/simulators`: SIS (API key, offset pagination, snake_case) and HR (bearer token, cursor
  pagination, camelCase, department lookup) as separate Fastify services with deterministic
  synthetic data, three data revisions, fault injection (`flaky`/`down`/`slow`) and a control CLI.
- `apps/api`: Fastify modular monolith — config validation, SQL migrations with checksum drift
  detection, idempotent seed, scrypt passwords, hashed server-side sessions, RBAC (admin /
  operator / viewer), append-only audit log, adapters with bounded retry + backoff, sync engine,
  PostgreSQL store with hash-based change detection, runner with a DB-enforced single active
  run per source, OpenAPI generated from zod schemas (`docs/openapi.json`).

Commands run (all passed):

- `npm run db:migrate`, `npm run db:status`, `npm run db:seed` (twice; second run idempotent)
- `npm test -w @uniconnect/api` → 6 files, 68 tests passed (real PostgreSQL `uniconnect_test`,
  real simulator HTTP servers)
- `npm test -w @uniconnect/simulators` → 6 tests passed
- `npx eslint .`, `npx prettier --write .`, API `tsc --noEmit`, `npm run build -w @uniconnect/api`

Next action: build `apps/web` (React + TypeScript dashboard).

## Phase 9–13 — Frontend, E2E, CI (checkpoints 2–3)

- `4d98265` React dashboard: 11 required screens plus audit log; component tests (10).
- `777fc65` Playwright E2E (isolated `uniconnect_e2e` DB), GitHub Actions CI, `TRUST_PROXY`,
  configuration tests.
- Bugs found by driving the real UI and fixed:
  - Login stayed on the login page after a 200: `queryClient.clear()` detached the active
    `/auth/me` observer. Now only non-auth queries are removed.
  - Run item list could freeze on a mid-run snapshot: the run status is now part of the query key.
- Flaky test found during final verification and fixed: the 202 response of `POST …/sync` can
  already report `running` (the run starts in the background). The test now accepts both
  states; the API suite then passed three consecutive runs.

## Phase 14–18 — Hardening, documentation, final verification (2026-10-26)

integration-testing, final-verification), screenshots in `docs/screenshots/` taken from the
running app.

Final verification, all run in this environment (local PostgreSQL 16, Chromium):

| Check                                       | Command                                                                                                                                                                                                                         | Result                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Clean install                               | `npm ci`                                                                                                                                                                                                                        | pass                        |
| Formatting                                  | `npm run format:check`                                                                                                                                                                                                          | pass                        |
| Lint                                        | `npm run lint`                                                                                                                                                                                                                  | pass                        |
| Type check (3 workspaces + E2E)             | `npm run typecheck`                                                                                                                                                                                                             | pass                        |
| Migrations                                  | `db:migrate` twice (second a no-op), `db:status`, `db:seed`                                                                                                                                                                     | pass                        |
| From empty database                         | migrate + status + seed on a new temporary DB (dropped afterwards)                                                                                                                                                              | pass                        |
| Simulator tests                             | `npm test`                                                                                                                                                                                                                      | 6/6                         |
| API unit + PostgreSQL integration + OpenAPI | `npm test`                                                                                                                                                                                                                      | 71/71                       |
| Web component tests                         | `npm test`                                                                                                                                                                                                                      | 10/10                       |
| Production build (API + web)                | `npm run build`                                                                                                                                                                                                                 | pass                        |
| End-to-end                                  | `npm run test:e2e`                                                                                                                                                                                                              | 3/3                         |
| OpenAPI drift                               | `openapi:export` + `git diff --exit-code`                                                                                                                                                                                       | no drift                    |
| Compose file                                | `docker compose config --quiet`                                                                                                                                                                                                 | valid                       |
| Dependencies                                | `npm audit --omit=dev --audit-level=high` (and full `npm audit`)                                                                                                                                                                | 0 vulnerabilities           |
| Secret scan                                 | `git grep` for keys/tokens/local DB password                                                                                                                                                                                    | none                        |
| Manual walkthrough                          | Playwright-driven browser session on `npm run dev`: login, sync both sources, revision 2 sync (8 created / 3 updated / 109 unchanged / 2 skipped / 4 failed), failure detail, integrations, users, audit, system, mobile layout | as expected, no page errors |

Not run here:

- `docker compose up` — the Docker daemon runs, but Docker Hub returned **429 Too Many Requests**
  for `postgres:16-alpine`, so the containerised database could not be started. The same
  PostgreSQL major version ran locally instead. The CI workflow uses the image as a service.
- GitHub Actions itself has not run yet; it will on the next push.

Known limitations: see `docs/security.md#known-limitations`.

Local commits: `0ee110b`, `4d98265`, `777fc65`, `9735441` (+ this log update), pushed to

GitHub Actions: run 1 failed only on `format:check` of this log (edited after local checks);
fixed in `bfdceee`. Run 2 (`bfdceee`) passed every step, including PostgreSQL integration tests and
E2E.

## Acceptance check (2026-10-26)

Location note: `design` does not exist in this cloud container; the check ran
on the clone of the same repository at `/home/user/design` (branch

| Check                                                                               | Result                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env` has every required key (values not printed)                                  | pass                                                                                                                                                                                                                                               |
| Local PostgreSQL 16: `db:migrate` (up to date), `db:status`, `db:seed` (idempotent) | pass                                                                                                                                                                                                                                               |
| Docker Hub                                                                          | **no longer rate-limited**: `postgres:16-alpine` pulled on the first attempt                                                                                                                                                                       |
| Compose database setup                                                              | image + `infra/postgres/init` in a throwaway container on port 55432 created `uniconnect_dev/_test/_e2e`; migrate + seed from empty passed; container removed. Compose itself was not started because the local PostgreSQL already uses port 5432. |
| `npm run dev`                                                                       | web 200, API live/ready, both simulators healthy, `/api/docs` 200                                                                                                                                                                                  |
| Demo logins (admin, operator, viewer)                                               | 200 with the expected role; wrong password 401; no session 401; viewer `POST …/sync` 403                                                                                                                                                           |
| Browser workflow (operator)                                                         | login → dashboard → integrations → HR sync with confirmation → run finished (48 fetched, 43 unchanged, 2 skipped, 3 failed) → failures → staff search → system status → sign out; no page errors                                                   |
| Idempotency over the API                                                            | SIS sync twice: second run 112 unchanged, 0 created/updated                                                                                                                                                                                        |
| `npm test`                                                                          | 6 + 71 + 10 passed                                                                                                                                                                                                                                 |

No defects found. Processes started for the check were stopped.

## Local run repair (2026-10-27)

`5f94e13`, in sync with origin, clean tree before the repair.

**Cause.** `.env` pointed every database URL at `localhost:5432`. That port belongs to a
PostgreSQL server of another project, which has no `uniconnect` role, so the API failed with
`role "uniconnect" does not exist` and never listened on :4000. Vite therefore reported
`ECONNREFUSED 127.0.0.1:4000`. The UniConnect Compose database could not take 5432 because the
port was hard-coded. (A Vite server on `[::1]:5173` belongs to another project as well; it was
left alone.)

**Change.**

- `docker-compose.yml`: host port is now `${POSTGRES_HOST_PORT:-5432}` (default unchanged).
- `.env.example`: documents `POSTGRES_HOST_PORT`.
- Local `.env` (not committed): `POSTGRES_HOST_PORT=55432`; dev/test/E2E URLs use `localhost:55432`.

| Check                                | Result                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------- |
| `docker compose up -d postgres`      | healthy on `127.0.0.1:55432`, existing `uniconnect_uniconnect-pgdata` volume reused         |
| `db:migrate`, `db:status`, `db:seed` | 0001 + 0002 applied; demo users created                                                     |
| `npm run dev`                        | API live/ready 200, `/api/docs` 200, web `/login` 200, proxy `/api/v1/health/ready` 200     |
| Logins via the Vite proxy            | admin/operator/viewer 200 with correct roles; wrong password 401; no session 401            |
| RBAC                                 | viewer sync 403; `/users` viewer 403, operator 403, admin 200; foreign Origin 403           |
| SIS sync (operator), then repeat     | 121 fetched / 112 created / 3 skipped / 6 failed (injected); repeat 112 unchanged, 0 writes |
| `npm run verify`                     | format, lint, typecheck, build pass; tests 6 + 71 + 10 passed                               |

E2E: `npm run test:e2e` first failed before any test ran because Playwright's
`chromium_headless_shell-1194` is not installed on this machine, and `npx playwright install chromium`
stalled with no progress for about 40 minutes. The suite then ran with the cached
`chromium_headless_shell-1248` through a temporary, uncommitted config override
(`launchOptions.executablePath`): **3 passed** (operator sync/failure/retry, viewer read-only, admin
users + audit). On a fresh machine run `npx playwright install chromium` first.

The dev stack was left running (`npm run dev`, database container `uniconnect-postgres-1`).

## Robustness review (2026-12-24)

- Read all of the code again as a reviewer, tried to break the running system by hand and with generated
  requests. 25 findings, each with a test that failed first: [testing.md](testing.md#robustness-review-2026-12-24).
- New pieces: `sync/run-lease.ts` (advisory lock per run), `lib/text.ts` (text PostgreSQL can store), and in the web
  app `useSearchText`, `usePageFallback`, `useTitle`, `RefreshError`, `ErrorBoundary`, `SortSelect`.
- Dependencies updated within their major versions (jsdom 26 to 27): `npm audit` reports 0 vulnerabilities, development
  packages included.
- Checks: `npm run verify` clean, 6 + 100 + 18 tests passed, E2E 19 passed.

Next action: none planned. Ideas that are deliberately left out are listed under limitations in the README.
