# UniConnect

[![CI](https://github.com/RAMEZ-WAEL/uniconnect/actions/workflows/ci.yml/badge.svg)](https://github.com/RAMEZ-WAEL/uniconnect/actions/workflows/ci.yml)

**A university systems integration hub.** UniConnect pulls records from independent university
systems, validates and normalises them, stores them in PostgreSQL, and makes every
synchronisation observable, retryable and auditable through a role-based web dashboard.

> All data is synthetic. UniConnect ships with two simulated source systems and never contacts
> a real university system.

![Dashboard](docs/screenshots/dashboard.png)

**25-second demo:** a sync saves the good records and keeps the bad ones with their reason. Then the
source fixes its data and one record is retried.

![Demo: sync, failure inspection, retry](docs/demo.gif)

**At a glance:** 143 automated tests on every push, 19 of them in a real browser · 4,948 generated API
requests and 6,000 with hostile values, without a server error · no known vulnerable dependencies.

## The problem

Student and staff records live in different systems, and each one has its own format, its own paging
and its own bad days. A script that copies them at night works until one record is broken, one page
is missing or the connection drops half way. Then nobody knows what was copied and what was not.

UniConnect is built around that moment. Good records are saved, bad ones are kept with the reason and
the original data, and running it again never makes things worse.

## Three decisions

**1. A content hash decides whether anything changed.** Every record is hashed without the source's own
timestamps, and only a different hash is written. A second run on unchanged data writes nothing, and
"updated" always means that a real field changed.

**2. Temporary and permanent errors are treated differently.** A timeout or a 503 is retried with
growing pauses. A wrong e-mail address is not, because it will be just as wrong in ten seconds. It goes
to the failure inbox, where a person can see it.

**3. The database allows one active run per source.** A check in the code would miss two requests that
arrive together. A partial unique index does not. The price is an answer of 409 that the page has to
explain.

The reasoning behind these is in [ADR 0004](docs/adr/0004-sync-reliability.md).

## Three bugs worth reading about

**One character stopped a whole sync.** PostgreSQL does not store a NUL character in text. One record that
contained it failed the whole run instead of only itself.

**The second process that ended the first one's work.** At start, the API marked every unfinished run as
interrupted. That is right after a crash and wrong when another process is still working on it. Every
run now holds a lock in the database, which PostgreSQL releases by itself when that process dies. Only
a run without its lock is closed.

**A success with records missing.** When a source answered with an empty page in the middle, the run
stopped reading there and reported success. The page number is now compared with the number of pages the source
announced, and such a run no longer counts as a success.

All 25 findings of that review, each with the test that failed first, are in
[docs/testing.md](docs/testing.md#robustness-review-2026-12-24).

## What it does

| Capability                     | Details                                                                                                                                                                                                                                                                     |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two independent source systems | A **Student Information System** (API key, page/per_page pagination, snake_case, coded statuses) and an **HR / Staff Directory** (bearer token, cursor pagination, camelCase, department lookup). Each runs as its own HTTP service with its own data and failure modes.    |
| Validation and normalisation   | Per-source schemas, status-code mapping, email/whitespace normalisation, reference-data checks (unknown departments), real-date checks.                                                                                                                                     |
| Idempotent synchronisation     | Every record ends up _created_, _updated_, _unchanged_, _skipped_ or _failed_. Change detection uses a content hash; re-running a sync on unchanged data writes nothing.                                                                                                    |
| Duplicate prevention           | Unique keys per source record and per business number; duplicates inside a feed are skipped; collisions become _conflict_ failures.                                                                                                                                         |
| Reliability                    | Bounded retries with exponential backoff and jitter for transient errors (timeouts, 429, 5xx); permanent errors are never retried automatically. A database index guarantees one active run per source. Runs interrupted by a restart are marked failed.                    |
| Honest outcomes                | Runs finish as `succeeded`, `partially_failed` or `failed`, with counters, attempts, duration and an error summary.                                                                                                                                                         |
| Failure inbox                  | Every failed record keeps its error, validation issues, attempt count and the original payload. Operators retry one record or all of a run's failures; admins can dismiss with a reason, and a dismissed record stays dismissed until the source sends something different. |
| Security                       | Email/password login, scrypt hashes, HttpOnly session cookies (only the token hash is stored), server-enforced RBAC (`admin`, `operator`, `viewer`), login rate limiting, CSRF defences, security headers.                                                                  |
| Observability                  | Structured JSON logs with request IDs, append-only audit log, integration health checks, `/health/live`, `/health/ready`, a system status page.                                                                                                                             |
| API documentation              | OpenAPI 3 generated from the same zod schemas that validate requests: Swagger UI at `/api/docs`, committed spec in [`docs/openapi.json`](docs/openapi.json).                                                                                                                |

### Screenshots

| Run detail (data revision 2)                                   | Failure inspection                           |
| -------------------------------------------------------------- | -------------------------------------------- |
| ![Run detail](docs/screenshots/run-detail.png)                 | ![Failures](docs/screenshots/failures.png)   |
| **Integration settings and health**                            | **Staff directory on a phone**               |
| ![Integration detail](docs/screenshots/integration-detail.png) | ![Mobile](docs/screenshots/mobile-staff.png) |

## Architecture

```mermaid
flowchart LR
  subgraph Sources["Simulated source systems (apps/simulators)"]
    SIS["SIS :4101<br/>X-API-Key · page/per_page"]
    HR["HR :4102<br/>Bearer · cursor"]
  end
  subgraph API["UniConnect API (apps/api, Fastify)"]
    R[HTTP routes + zod validation] --> AUTH[Sessions + RBAC]
    R --> RUN[Sync runner]
    RUN --> ENG[Sync engine]
    ENG --> AD[Adapters + retrying HTTP client]
    ENG --> ST[(PostgreSQL)]
    R --> ST
  end
  AD --> SIS
  AD --> HR
  WEB["Web dashboard (apps/web, React)"] -- "/api/v1 (cookie session)" --> R
```

A modular monolith: one deployable API with clear internal boundaries (routes → services/repos →
SQL; adapters isolated behind an interface; the sync engine depends only on interfaces). See
[`docs/architecture.md`](docs/architecture.md) and the decision records in [`docs/adr/`](docs/adr).

| Layer    | Technology                                                                             |
| -------- | -------------------------------------------------------------------------------------- |
| API      | Node.js 22, TypeScript, Fastify 5, zod 4, `pg`                                         |
| Database | PostgreSQL 16, versioned SQL migrations (custom runner with checksum verification)     |
| Web      | React 19, TypeScript, Vite 7, React Router 7, TanStack Query 5, hand-written CSS       |
| Tests    | Vitest (unit, PostgreSQL integration, React Testing Library), Playwright (E2E)         |
| Tooling  | npm workspaces, ESLint 9 + typescript-eslint, Prettier, GitHub Actions, Docker Compose |

## Repository layout

```
apps/
  api/          Fastify API: src/{auth,audit,db,http,integrations,modules,sync}, migrations/, test/
  web/          React dashboard: src/{api,auth,components,lib,pages}, test/
  simulators/   SIS and HR simulator services, synthetic data revisions, control CLI
e2e/            Playwright end-to-end tests
docs/           Plan, changelog, architecture, database, API, testing, security, ADRs, OpenAPI
infra/postgres/ Database init script used by Docker Compose
.github/        CI workflow
```

## Getting started

### Prerequisites

- Node.js **22** (20.11+ works) and npm 10
- PostgreSQL **16**, either via Docker Compose (below) or a local installation

### 1. Install and configure

```bash
npm install
cp .env.example .env        # local-only placeholder values; edit if you like
```

### 2. Start PostgreSQL

**With Docker:**

```bash
docker compose up -d postgres     # creates uniconnect_dev, uniconnect_test and uniconnect_e2e
```

**Without Docker** (an existing PostgreSQL 16; use the password you set in `.env`):

```sql
CREATE ROLE uniconnect LOGIN PASSWORD 'change-me-db-password';
CREATE DATABASE uniconnect_dev  OWNER uniconnect;
CREATE DATABASE uniconnect_test OWNER uniconnect;
CREATE DATABASE uniconnect_e2e  OWNER uniconnect;
```

### 3. Create the schema and demo data

```bash
npm run db:migrate    # applies migrations/ in order (safe to re-run)
npm run db:status     # lists applied and pending migrations
npm run db:seed       # source systems + demo accounts (idempotent, never deletes data)
```

### 4. Run everything

```bash
npm run dev
```

This starts four processes: the SIS simulator (`:4101`), the HR simulator (`:4102`), the API
(`:4000`) and the web app on **http://127.0.0.1:5173**. Stop them with `Ctrl+C`; stop the
database with `docker compose down` (add `-v` only if you want to delete its data).

### Demo accounts (local development only)

| Email                      | Role     | Password                                 |
| -------------------------- | -------- | ---------------------------------------- |
| `admin@uniconnect.test`    | admin    | value of `SEED_ADMIN_PASSWORD` in `.env` |
| `operator@uniconnect.test` | operator | value of `SEED_OPERATOR_PASSWORD`        |
| `viewer@uniconnect.test`   | viewer   | value of `SEED_VIEWER_PASSWORD`          |

### A two-minute tour

1. Sign in as the operator, open **Integrations → Student Information System**, choose **Sync now**.
   The run finishes as _partially failed_: 112 students created, 3 skipped (two applicants and a
   duplicate in the feed) and 6 failed (bad emails, an unknown status code, a duplicate student
   number…).
2. Run the sync again: everything is _unchanged_, nothing is duplicated.
3. Open **Failures**, pick `SIS-000042` to see the conflict and the payload the SIS sent.
4. Make the source systems change their data, then sync again to see _updated_ and _created_
   records and fixed failures resolve themselves:
   ```bash
   npm run sim:advance            # next data revision for both systems (there are 3)
   ```
5. Use **Retry failed records** on a run, or **Retry this record** on a failure.
6. Simulate an outage and watch retries and failure handling:
   ```bash
   npm run sim:fault -- sis flaky 2   # the next 2 requests fail with 503, then recover
   npm run sim:fault -- hr down       # HR returns 503 until reset
   npm run sim:fault -- hr none       # back to normal
   ```
7. Sign in as the viewer: everything is readable, nothing can be changed (the API returns 403
   even if you call it directly).

## Commands

| Command                                        | What it does                                                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                  | Simulators, API and web app with reload                                                                 |
| `npm run db:migrate` / `db:status` / `db:seed` | Database schema and demo data                                                                           |
| `npm test`                                     | All unit, PostgreSQL integration and component tests (needs `uniconnect_test`)                          |
| `npm run test:e2e`                             | Playwright end-to-end tests; starts its own stack on ports 4100/4201/4202/5174 against `uniconnect_e2e` |
| `npm run lint`                                 | ESLint                                                                                                  |
| `npm run format` / `format:check`              | Prettier                                                                                                |
| `npm run typecheck`                            | TypeScript in every workspace and the E2E suite                                                         |
| `npm run build`                                | API to `apps/api/dist`, web app to `apps/web/dist`                                                      |
| `npm run openapi:export`                       | Regenerate `docs/openapi.json` (a test fails if it drifts)                                              |
| `npm run verify`                               | format check + lint + typecheck + tests + build                                                         |
| `npm run sim:advance`, `npm run sim:fault`     | Change simulator data or inject faults                                                                  |

Production-style run: `npm run build`, then `npm start -w @uniconnect/api` and serve
`apps/web/dist` behind a reverse proxy that forwards `/api` to the API (see
[`docs/security.md`](docs/security.md) for the settings that matter).

## Documentation

- [Implementation plan](docs/PLAN.md) and [changelog](docs/CHANGELOG.md)
- [Architecture](docs/architecture.md) · [Database](docs/database.md) · [API](docs/api.md)
- [Testing](docs/testing.md) · [Security](docs/security.md) · [Troubleshooting](docs/troubleshooting.md)
- [Architecture decision records](docs/adr)

## Limitations

UniConnect is a portfolio project, not a production service. Notable gaps are listed in
[`docs/security.md`](docs/security.md#known-limitations): no SSO, syncs run inside the API
process (no job queue), in-memory login rate limiting, records deleted at the source are not detected.

## How this was built


The design decisions, the review findings and the checks are written down in [docs](docs/), so you can judge the result yourself.

## Copyright

Copyright (c) 2026 Ramez Wael. All rights reserved. The code is published for viewing as a portfolio project.
