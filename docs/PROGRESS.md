# UniConnect — Progress Log

## Phase 0 — Environment inspection (2026-10-26)

**Location mismatch.** The brief names `/home/ramez/Projects/design`. This session runs in a
cloud container where that path does not exist. The same GitHub repository
(`RAMEZ-WAEL/design`) is cloned at `/home/user/design`, and all work happens there.
`/home/ramez/Projects/uniconnect` was not accessed.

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
