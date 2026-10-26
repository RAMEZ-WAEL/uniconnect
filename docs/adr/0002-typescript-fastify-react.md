# ADR 0002: TypeScript end to end (Fastify, zod, React)

- Status: accepted
- Date: 2026-10-26

## Context

The project needs a typed backend with request validation and generated API documentation, a
React + TypeScript frontend (required), and a small dependency surface.

## Decision

- **Fastify 5** for the API: fast, plugin-based, first-class schema validation and serialisation.
- **zod 4** schemas via `fastify-type-provider-zod`: one definition drives request validation,
  response serialisation (unknown fields such as password hashes can never leak) and the OpenAPI
  document.
- **`pg` with hand-written SQL** instead of an ORM: the sync logic depends on PostgreSQL features
  (`ON CONFLICT … WHERE`, `xmax`, partial unique indexes) that are clearer in SQL.
- **React 19 + Vite + TanStack Query + React Router**, plain CSS with design tokens.
- **npm workspaces**: no extra tooling needed to install.

## Consequences

One language and one test runner (Vitest) across the repository. Hand-written SQL needs
discipline: all values are bind parameters and dynamic fragments come from fixed maps.
