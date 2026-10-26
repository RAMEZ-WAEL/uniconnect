# Architecture

UniConnect is a **modular monolith** (see [ADR 0001](adr/0001-modular-monolith.md)): one API
process with explicit internal boundaries, plus two simulator processes that stand in for the
university's real systems, plus a single-page web app.

## Components

| Component         | Path                               | Responsibility                                                                                                                      |
| ----------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| SIS simulator     | `apps/simulators/src/sis-*.ts`     | Student records. `X-API-Key` auth, `?page=&per_page=` pagination, snake_case, status codes `ENR/LOA/GRD/WDN/APP`.                   |
| HR simulator      | `apps/simulators/src/hr-*.ts`      | Staff records. Bearer auth, `?cursor=&limit=` pagination, camelCase, nested names, department codes resolved via `/v2/departments`. |
| Simulator control | `apps/simulators/src/control.ts`   | Data revisions (1→3) and fault injection (`flaky`, `down`, `slow`), protected by a control token.                                   |
| HTTP layer        | `apps/api/src/app.ts`, `src/http/` | Fastify setup, zod validation, error envelope, security headers, CSRF origin check, session resolution, OpenAPI.                    |
| Route modules     | `apps/api/src/modules/*-routes.ts` | One module per resource. Each route declares its permission, request schema and response schema.                                    |
| Repositories      | `apps/api/src/modules/*-repo.ts`   | SQL for runs and source systems (parameterised; dynamic fragments come only from whitelists).                                       |
| Auth              | `apps/api/src/auth/`               | scrypt hashing, sessions (token hash only), permission model.                                                                       |
| Audit             | `apps/api/src/audit/audit.ts`      | Append-only audit events with key-based redaction.                                                                                  |
| Integrations      | `apps/api/src/integrations/`       | `SourceAdapter` interface, SIS and HR adapters, retrying HTTP client, validation helpers.                                           |
| Sync engine       | `apps/api/src/sync/engine.ts`      | Pure orchestration over `SourceAdapter` + `SyncStore`; decides each record's outcome and the run status.                            |
| Sync store        | `apps/api/src/sync/pg-store.ts`    | PostgreSQL implementation: upserts, items, failure inbox, progress, completion.                                                     |
| Runner            | `apps/api/src/sync/runner.ts`      | Creates runs (DB-enforced single active run per source), executes them in the background, audits, recovers interrupted runs.        |
| Web app           | `apps/web/src/`                    | React pages, TanStack Query for server state, URL-backed list filters.                                                              |

## Request flow

```
browser ──/api/v1──▶ onRequest: request id, Origin check, resolve session cookie → request.user
                    preHandler: requirePermission('…')  → 401 / 403 (+ audit for denied writes)
                    zod validation of params/query/body → 400 validation_error
                    handler → repository SQL / runner
                    zod serialisation of the response (unknown fields stripped)
                    onSend: security headers, no-store
```

## Synchronisation flow

```
POST /integrations/:key/sync
  └─ runner.start: INSERT sync_runs (status=queued)  ← unique partial index → 409 if active
       └─ background: executeSyncRun
            markRunning
            normalize = adapter.prepare()            (HR loads departments, with retries)
            for each page from adapter.fetchPages()  (retries transient errors, bounded)
              for each raw record:
                normalize(raw) → ok | skip | invalid
                duplicate external id in this feed  → skipped (duplicate_in_feed)
                invalid                             → failed item + open failure (validation)
                skip                                → skipped item, open failure resolved
                ok → store.applyValid (one transaction):
                       INSERT … ON CONFLICT (source, external_id) DO UPDATE … WHERE hash differs
                       → created / updated / unchanged ; resolves any open failure
                       unique violation on student/employee number → failed (conflict)
              saveProgress (counters visible to the UI while running)
            finishRun: status + counters + error summary (+ last_successful_sync_at if full fetch)
```

Retry runs use the same engine with `scopeExternalIds`: each record is fetched individually via the
source's single-record endpoint. A record the source no longer has is skipped and its failure
resolved; a record that cannot be fetched stays open as a _transient_ failure.

### Run status rules

| Situation                                                                           | Status                                        |
| ----------------------------------------------------------------------------------- | --------------------------------------------- |
| Everything processed, no failed records                                             | `succeeded`                                   |
| Some records failed, or a later page could not be fetched after retries             | `partially_failed`                            |
| Nothing could be fetched (source down, bad credentials, reference data unavailable) | `failed`                                      |
| API restarted while running                                                         | `failed` with “Interrupted…” (set on startup) |

## Frontend

- Server state lives in TanStack Query. Active runs are polled (1–2 s) and stop polling when the
  run finishes; the item list reloads once more when the status changes.
- Filters, search, sort and page live in the URL (`useListParams`), so links and back/forward work.
- The UI hides actions the user's role cannot perform, but the API is the authority: every route
  checks the permission again.
- Sensitive actions (start sync, retry all, dismiss, deactivate, role change) use a native
  `<dialog>` confirmation.
