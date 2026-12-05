---
name: tenantflow-integration-test
description: "Add or run TenantFlow backend HTTP, isolated PostgreSQL or browser acceptance checks. Use when behavior depends on the assembled request pipeline, durable writes, locks, cookies or CORS rather than isolated units."
---

# TenantFlow integration tests

Repository paths below are relative to the TenantFlow checkout root.

Choose the real boundary required by the claim. Read AGENTS.md, backend/AGENTS.md, backend/README.md,
the relevant Vitest configuration and existing suite before changing the harness.

## HTTP

Keep assembled API cases under backend/test/http/ as .e2e-spec.ts. Create a Nest application, apply the same
configureHttpApplication and httpApplicationOptions as production bootstrap, await app.init and close it in teardown.
Override persistence/services with the correct Nest tokens only when their behavior is outside the claim.
Do not bypass a guard, pipe or filter while claiming to test its response. Assert status, safe body, relevant headers
and important side effects; distinguish an HTTP test with persistence doubles from a full database flow.

## PostgreSQL

Put database cases under backend/test/database/ as .db-spec.ts and reuse support/auth-database.ts.
Run npm.cmd run test:db from backend/. Its ownership-checked container and tmpfs storage are the permitted test target;
do not substitute backend/.env or weaken fixture/harness identity checks to connect elsewhere.
Read the migration guide before schema-related work; a test request does not authorize retained-database migration or reset.

Use actual transactions and the supplied EntityManager to test constraints, rollback, conditional writes and locks.
Control boundary time deliberately; document when the clock helper is doubled while SQL still runs for real.
Use support/transaction-barrier.ts and real lock waits for races. Always release barriers, query runners, apps and connections,
including failure paths. Keep lock order and independent-session behavior observable rather than inferred from mocks.

## Browser and tools

Use npm.cmd run test:db -- --browser in an interactive terminal for the disposable compiled API/check page.
Follow backend/README.md for current URLs and steps. Type stop and Enter afterward and verify owned resources are removed.
Do not stop an unknown process to resolve a port conflict. Preserve the real frontend/Stack Auth and development volumes.
The check page's client files live in backend/scripts/auth-browser-check/; the Node entry point only serves its fixed assets.
Tooling HTTP cases use npm.cmd run test:tools and do not require PostgreSQL.

Browser checks establish actual credentialed requests, cookie reuse and logout; mocks/Supertest do not substitute for that evidence.
Observe browser/Swagger results before marking manual acceptance complete. Keep time/race guarantees in controlled database tests.
Report the boundary tested, commands/results, cleanup outcome and any external checks left unverified.

## Basis

- [Nest testing](https://docs.nestjs.com/fundamentals/testing): full application lifecycle and Supertest integration.
- [TypeORM transactions](https://typeorm.io/docs/transactions/): transaction-bound operations.
- [MDN request credentials](https://developer.mozilla.org/en-US/docs/Web/API/Request/credentials): browser credential handling.
