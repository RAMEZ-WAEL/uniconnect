# API

- Base path: `/api/v1`
- Interactive docs: **http://127.0.0.1:4000/api/docs** (or through the web dev server at
  `http://127.0.0.1:5173/api/docs`)
- Machine-readable spec: [`docs/openapi.json`](openapi.json), generated from the route schemas by
  `npm run openapi:export`. `apps/api/test/openapi.test.ts` fails if the committed file drifts
  from the code.

## Conventions

| Topic               | Convention                                                                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication      | `POST /auth/login` sets the `uc_session` cookie (HttpOnly, SameSite=Lax, Secure when `COOKIE_SECURE=true`). Send it with every request.        |
| Authorisation       | Each route requires one permission; missing session → `401`, missing permission → `403`.                                                       |
| Bodies              | JSON only (`Content-Type: application/json`); other content types → `415`. Max 64 KB.                                                          |
| Cross-origin writes | Requests with an `Origin` header outside `CORS_ORIGINS` → `403 origin_not_allowed`.                                                            |
| Lists               | `?page=1&pageSize=25` (max 100) → `{ "data": [...], "pagination": { "page", "pageSize", "total", "totalPages" } }`                             |
| Errors              | `{ "error": { "code", "message", "details"?, "requestId" } }`; `requestId` matches the `x-request-id` response header and the server log line. |
| Async work          | Starting a sync returns `202` with the queued run; poll `GET /sync-runs/{id}`.                                                                 |

Common error codes: `validation_error` (400), `unauthorized` / `invalid_credentials` (401),
`forbidden` / `origin_not_allowed` (403), `not_found` (404), `sync_in_progress` /
`failure_not_open` / `email_taken` (409), `integration_disabled` / `nothing_to_retry` (422),
`rate_limited` (429), `internal_error` (500, no details).

## Endpoints

| Method and path                                                | Permission            | Notes                                                                                                                         |
| -------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/login`                                             | none                  | rate limited (10/min/IP)                                                                                                      |
| `POST /auth/logout`                                            | none                  | 204                                                                                                                           |
| `GET /auth/me`                                                 | session               | user, role, permissions                                                                                                       |
| `GET /dashboard/summary`                                       | `dashboard:read`      | live counts, runs per day, recent runs                                                                                        |
| `GET /integrations`, `GET /integrations/{key}`                 | `integrations:read`   | settings, health, counts, last/active run                                                                                     |
| `PATCH /integrations/{key}`                                    | `integrations:manage` | `enabled`, `timeoutMs`, `maxRetries`, `retryBaseDelayMs`, `pageSize` (base URL is not editable)                               |
| `POST /integrations/{key}/health-check`                        | `integrations:check`  | probes the source now                                                                                                         |
| `POST /integrations/{key}/sync`                                | `syncs:run`           | 202; 409 if a run is active; 422 if disabled                                                                                  |
| `GET /sync-runs`                                               | `syncs:read`          | filters `source`, `status`                                                                                                    |
| `GET /sync-runs/{id}`, `GET /sync-runs/{id}/items`             | `syncs:read`          | items filter `outcome`                                                                                                        |
| `POST /sync-runs/{id}/retry-failures`                          | `failures:retry`      | retry run for that run's still-open failures                                                                                  |
| `GET /failures`, `GET /failures/{id}`                          | `failures:read`       | filters `status` (default `open`), `source`, `category`, `q`                                                                  |
| `POST /failures/{id}/retry`                                    | `failures:retry`      | 202 retry run for one record                                                                                                  |
| `POST /failures/{id}/dismiss`                                  | `failures:dismiss`    | body `{ "reason" }`                                                                                                           |
| `GET /students`, `GET /students/{id}`, `GET /students/facets`  | `records:read`        | `q`, `status`, `program`, `sort` (`name`, `studentNumber`, `intakeYear`, `status`, `lastChangedAt`), `dir`                    |
| `GET /staff`, `GET /staff/{id}`, `GET /staff/facets`           | `records:read`        | `q`, `status`, `department`, `category`, `sort` (`name`, `employeeNumber`, `department`, `startDate`, `lastChangedAt`), `dir` |
| `GET /roles`, `GET /users`, `POST /users`, `PATCH /users/{id}` | `users:manage`        | admins cannot demote or deactivate themselves                                                                                 |
| `GET /audit-events`                                            | `audit:read`          | filters `action` (prefix), `outcome`, `actor`                                                                                 |
| `GET /system/status`                                           | `system:read`         | API, database and source health                                                                                               |
| `GET /health/live`, `GET /health/ready`                        | none                  | minimal probes for orchestration                                                                                              |

## Trying it with curl

```bash
# log in and keep the cookie
curl -s -c /tmp/uc.cookies -H 'content-type: application/json' \
  -d '{"email":"operator@uniconnect.test","password":"<SEED_OPERATOR_PASSWORD>"}' \
  http://127.0.0.1:4000/api/v1/auth/login

# start a sync and read the run
RUN=$(curl -s -b /tmp/uc.cookies -X POST http://127.0.0.1:4000/api/v1/integrations/hr/sync | jq -r .id)
curl -s -b /tmp/uc.cookies http://127.0.0.1:4000/api/v1/sync-runs/$RUN | jq '{status, counts}'

# open failures for HR
curl -s -b /tmp/uc.cookies 'http://127.0.0.1:4000/api/v1/failures?source=hr' | jq '.data[] | {externalId, message}'
```

Example run response (abridged):

```json
{
  "id": "abac75fb-582c-4a29-9291-3b490572fa0c",
  "source": { "key": "hr", "name": "HR / Staff Directory" },
  "status": "partially_failed",
  "trigger": "manual",
  "counts": {
    "fetched": 48,
    "created": 43,
    "updated": 0,
    "unchanged": 0,
    "skipped": 2,
    "failed": 3
  },
  "fetchRequests": 3,
  "fetchRetries": 0,
  "errorSummary": "3 record(s) failed. See the failure details for each record."
}
```
