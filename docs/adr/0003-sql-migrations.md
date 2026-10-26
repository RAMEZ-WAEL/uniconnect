# ADR 0003: Plain SQL migrations with a small runner

- Status: accepted
- Date: 2026-10-26

## Decision

Migrations are numbered `.sql` files applied in order by ~100 lines of code
(`apps/api/src/db/migrate.ts`): one transaction per file, an advisory lock, and a stored checksum
that blocks edited or missing migrations. Forward-only; no down migrations.

## Why not a migration library

The schema is PostgreSQL-specific and small. Plain SQL is reviewable, and the runner is fully
tested. A library would add a dependency without adding safety.

## Consequences

Rollbacks are new forward migrations. Reference data that every environment needs (roles and
permissions) is a migration; environment-specific and demo data is the seed script.
