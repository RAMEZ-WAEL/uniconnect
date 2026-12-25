# Changelog

## 1.1.0 (2026-12-24)

A full review of the code. Every suspicion was first written as a failing test. The 25 findings are
listed in [testing.md](testing.md#robustness-review-2026-12-24).

### Fixed

- One broken character in one record no longer fails the whole run.
- A second API process no longer declares the running syncs of the first one dead. Every run holds a lease.
- An empty or repeated page from a source is reported instead of counted as a success.
- A dismissed failure stays dismissed until the source sends something different.
- An audit entry is written together with its change.
- "Sign out" says so when it fails.

### Changed

- Tables become cards on phones, and every page passes the accessibility scan in light and dark mode.
- Dependencies updated: no known vulnerabilities.

## 1.0.0 (2026-12-24)

First public version: two simulated sources, idempotent sync, retries, failure inbox, roles and audit
log.
