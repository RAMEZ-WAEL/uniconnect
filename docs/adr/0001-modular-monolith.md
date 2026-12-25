# ADR 0001: Modular monolith with separate simulator processes

- Status: accepted
- Date: 2026-10-26

## Context

UniConnect must show integration engineering (adapters, sync reliability, auditability) and be
runnable on one laptop. Microservices would add
network calls and deployments without solving a problem this project has.

## Decision

One API process organised into modules with strict dependency direction
(routes → repositories/runner → engine → adapter and store interfaces). The two source systems are
**separate processes** with their own data, auth and pagination, because they represent systems
UniConnect does not own; calling them over real HTTP exercises timeouts, status codes and retries.

## Consequences

- Simple deployment, one database, one log stream, transactions across modules.
- The sync engine is testable without HTTP or a database.
- Scaling the API horizontally would need a real job queue (see ADR 0004).
