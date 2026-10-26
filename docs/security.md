# Security

## Controls in place

| Area             | Control                                                                                                                                                                                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Passwords        | scrypt (N=16384, r=8, p=1, 16-byte salt, 64-byte key) via Node `crypto`; constant-time comparison; a dummy hash is verified for unknown emails so timing does not reveal accounts; minimum length 12.                                                                            |
| Sessions         | 256-bit random token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` required when `NODE_ENV=production`). Only its SHA-256 is stored. Sliding expiry (`SESSION_TTL_HOURS`), deleted on logout, on deactivation, on password or role change; expired rows purged periodically. |
| Authorisation    | Permissions per role in the database; every route declares the permission it needs and checks it on the server. Denied write attempts are audited. Admins cannot demote or deactivate themselves.                                                                                |
| CSRF             | SameSite=Lax cookies; only `application/json` bodies are accepted (form and text posts get 415); state-changing requests with a foreign `Origin` are rejected.                                                                                                                   |
| Brute force      | `POST /auth/login` limited to 10 requests per minute per client IP.                                                                                                                                                                                                              |
| Input validation | zod schemas for every params/query/body; enumerations for sort keys and filters; bounded page sizes; 64 KB body limit.                                                                                                                                                           |
| SQL injection    | All values are bind parameters. The few dynamic SQL fragments (sort expressions, settings columns, table names) come from fixed in-code maps, never from input. `LIKE` wildcards in search are escaped.                                                                          |
| XSS              | React escapes output; no `dangerouslySetInnerHTML`. API responses carry `Content-Security-Policy: default-src 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`.                                    |
| SSRF             | Source base URLs and API keys come from environment variables; the API does not let anyone change them. Outbound requests disallow redirects and have timeouts.                                                                                                                  |
| Secrets          | `.env` is git-ignored; `.env.example` has placeholders only. Source credentials are never stored in the database or returned by the API. Configuration errors name variables without printing values.                                                                            |
| Logging          | Structured JSON (pino) with request IDs. Cookie, authorization and API-key headers are redacted; passwords and tokens are never logged. Audit details are redacted by key name.                                                                                                  |
| Errors           | Clients get `{ code, message, requestId }`. Unexpected errors return a generic 500; details stay in the server log. Sync error summaries only contain classified source errors, not raw exception text.                                                                          |
| Audit            | Append-only table enforced by a trigger. Logins (success/failure), logouts, permission denials, sync start/finish, retries, dismissals, settings changes, user changes.                                                                                                          |
| Integrity        | Foreign keys, unique keys, CHECK constraints, single active run per source enforced by a partial unique index, one open failure per record.                                                                                                                                      |
| Dependencies     | `npm audit` reported 0 vulnerabilities at the time of writing; CI runs `npm audit --omit=dev --audit-level=high`.                                                                                                                                                                |

## Personal data

All data is synthetic, but the design treats it as personal data:

- Records keep only what the dashboards need (no dates of birth, addresses or national IDs).
- Failed source payloads are stored (max 8 KB each) because operators need them to diagnose
  problems; they are visible to every signed-in role. In a real deployment, restrict
  `failures:read` or redact payload fields.
- Application logs contain request metadata, not record contents.

## Known limitations

- No SSO/MFA; local accounts only. A university deployment would use SAML/OIDC.
- The sync runner executes jobs inside the API process. A DB index prevents concurrent runs, but
  on startup the API marks _all_ active runs as interrupted, which assumes a single API instance.
  Multiple instances would need a job queue with leases.
- Login rate limiting is in memory (per process) and keyed by client IP. Behind a reverse proxy,
  set `TRUST_PROXY=true` so the real client IP is used.
- Records deleted in a source system are not detected or deactivated.
- Swagger UI (`/api/docs`) is public; it exposes the API's shape, not data. Disable or protect it
  for internet-facing deployments.
- Simulator control endpoints are for local development and tests only.
- Not penetration-tested. Passing these checks does not make the project production-ready.

## Configuration checklist for anything beyond localhost

`NODE_ENV=production`, `COOKIE_SECURE=true` (HTTPS only), strong unique `SIS_API_KEY`/`HR_API_KEY`,
`CORS_ORIGINS` set to the real web origin, `TRUST_PROXY=true` only behind your proxy, no demo
seed accounts, database credentials from a secret store.
