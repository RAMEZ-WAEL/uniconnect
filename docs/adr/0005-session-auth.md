# ADR 0005: Server-side sessions instead of JWTs

- Status: accepted
- Date: 2026-10-26

## Decision

Login creates a random 256-bit token stored in an HttpOnly, SameSite=Lax cookie. The database
keeps only its SHA-256 hash with an expiry. Every request loads the user, role and permissions
from the database.

## Why

- Revocation is immediate: logout, deactivation and role changes take effect on the next request.
  JWTs would need a deny-list to match that.
- The token is useless if the sessions table leaks (only hashes are stored).
- HttpOnly cookies are not readable by scripts; the SPA never handles credentials.

## Consequences

One indexed lookup per request (acceptable here). CSRF must be handled: SameSite=Lax, JSON-only
bodies and an Origin check. SSO (SAML/OIDC) would plug in before session creation.
