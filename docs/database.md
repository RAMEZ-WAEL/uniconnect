# Database

PostgreSQL 16. Schema changes live in `apps/api/migrations/NNNN_name.sql` and are applied by
`npm run db:migrate` (see [ADR 0003](adr/0003-sql-migrations.md)).

## Migration rules

- Forward-only. Never edit a migration that has been applied anywhere; add a new file.
- The runner stores a SHA-256 checksum per migration and refuses to run if an applied file
  changed or disappeared.
- Each migration runs in its own transaction under an advisory lock, so two processes cannot
  migrate at the same time.
- Nothing in the migration path drops data. Tests reset only databases whose name ends in
  `_test` (`uniconnect_test`) and E2E resets only `_e2e` databases.

## Entities

```mermaid
erDiagram
  roles ||--o{ role_permissions : grants
  roles ||--o{ users : has
  users ||--o{ sessions : owns
  source_systems ||--o{ students : provides
  source_systems ||--o{ staff : provides
  source_systems ||--o{ sync_runs : runs
  sync_runs ||--o{ sync_run_items : records
  sync_runs ||--o{ sync_failures : "first/last seen"
  users ||--o{ sync_runs : triggers
  users ||--o{ audit_events : performs
```

| Table                       | Purpose and key constraints                                                                                                                                                                                                                           |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `roles`, `role_permissions` | Reference data seeded by migration `0002`.                                                                                                                                                                                                            |
| `users`                     | `email` unique and lower-case (CHECK), scrypt `password_hash`, `is_active`. Users are deactivated, never deleted.                                                                                                                                     |
| `sessions`                  | `token_hash` (SHA-256 of the cookie token) primary key, `expires_at` with sliding renewal.                                                                                                                                                            |
| `source_systems`            | `key` unique; integration settings with CHECK ranges (timeout 500–60000 ms, retries 0–10, backoff 10–30000 ms, page size 1–200); health fields; `last_successful_sync_at`. Credentials are **not** stored here; they come from environment variables. |
| `students`                  | Unique `(source_system_id, external_id)` and unique `student_number`; status CHECK; `content_hash` for change detection; `first_synced_at`, `last_changed_at`.                                                                                        |
| `staff`                     | Same pattern with unique `employee_number`, department code and name, category and status CHECKs.                                                                                                                                                     |
| `sync_runs`                 | Status/trigger CHECKs, counters, request/retry counts, timings. CHECK: finished ⇔ not active. Retry runs must have a scope. **Partial unique index `sync_runs_one_active_per_source`** allows at most one queued/running run per source.              |
| `sync_run_items`            | One row per created/updated/skipped/failed record of a run (unchanged records are only counted).                                                                                                                                                      |
| `sync_failures`             | Failure inbox. **Partial unique index**: one _open_ failure per `(source, external_id)`; repeated failures increment `attempts`. Status `open` ⇔ `resolved_at IS NULL`. Stores a size-bounded copy of the source payload.                             |
| `audit_events`              | Append-only: a trigger rejects UPDATE and DELETE.                                                                                                                                                                                                     |

`updated_at` columns are maintained by a trigger.

## Seed data

`npm run db:seed` is idempotent: it upserts the two source systems (base URLs from `.env`) and
creates the three demo users if they do not exist (existing passwords are left alone). It refuses
to run with `NODE_ENV=production`. Student and staff records are not inserted directly; they come
from the deterministic synthetic datasets in `apps/simulators` through synchronisation, exactly
as real data would.

## Resetting the development database

There is intentionally no reset command. To start over locally:

```bash
docker compose down -v && docker compose up -d postgres   # Docker: deletes the volume
# or, with a local PostgreSQL:
dropdb uniconnect_dev && createdb -O uniconnect uniconnect_dev
npm run db:migrate && npm run db:seed
```
