# ADR 0004: Synchronisation reliability model

- Status: accepted
- Date: 2026-10-26

## Decisions

1. **Idempotency by content hash.** Each normalised record is hashed (volatile source timestamps
   excluded). The upsert updates only when the hash differs, so repeated runs write nothing and
   `updated` means a business field really changed.
2. **Identity.** Records are keyed by `(source_system_id, external_id)`; business numbers
   (student/personnel number) are also unique, so a source bug cannot silently merge two people:
   it becomes a `conflict` failure.
3. **Error classes.** Network errors, timeouts, 408, 429 and 5xx are transient and retried with
   exponential backoff and jitter, at most `max_retries` times per request. Other 4xx, invalid
   JSON and validation errors are permanent and never retried automatically.
4. **One active run per source** enforced by a partial unique index, so the guarantee holds across
   processes and races. The API answers 409.
5. **Honest status.** `partially_failed` whenever anything failed; `failed` when nothing could be
   read. Progress is saved after every page.
6. **Failure inbox.** One open failure per record with an attempt counter. A later successful or
   intentionally skipped version resolves it automatically; operators can retry, admins dismiss.
7. **In-process runner.** Runs execute in the API process. On startup, runs left active are marked
   failed (“Interrupted”) so the source is not blocked forever. Since 2026-12-24 every run holds a
   database lock, so the runs of another live process are left alone.

## Consequences

Simple and fully testable on one machine. A run still ends with the process that
started it; continuing it elsewhere would need a durable queue. Deletions in source systems are not handled.
