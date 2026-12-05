---
name: tenantflow-integration-test
description: "Add or run TenantFlow backend HTTP, isolated PostgreSQL or browser acceptance checks. Use when behavior depends on the assembled request pipeline, durable writes, locks, cookies or CORS rather than isolated units."
---

# TenantFlow integration tests

Repository paths below are relative to the TenantFlow checkout root.

Choose the real boundary required by the claim. Read AGENTS.md, backend/AGENTS.md, backend/README.md,
the relevant Vitest configuration and existing suite before changing the harness.

## Execution ownership

HTTP tests with persistence doubles and Node tooling tests may run as scoped offline checks. PostgreSQL suites and real
browser/Swagger acceptance are developer-run by default. Prepare cases and provide exact commands, prerequisites, expected
results and cleanup steps from backend/README.md. Obtain explicit permission before an agent executes those checks, including
disposable targets, direct runners or browser automation. General review/test requests and previous runs do not authorize them.
Do not rerun acceptance to refresh a report; label missing evidence pending and developer reports as developer-reported.

## HTTP

Keep assembled API cases under backend/test/http/ as .e2e-spec.ts. Create a Nest application, apply the same
configureHttpApplication and httpApplicationOptions as production bootstrap, await app.init and close it in teardown.
Override persistence/services with the correct Nest tokens only when their behavior is outside the claim.
Do not bypass a guard, pipe or filter while claiming to test its response. Assert status, safe body, relevant headers
and important side effects; distinguish an HTTP test with persistence doubles from a full database flow.

## PostgreSQL

Put database cases under backend/test/database/ as .db-spec.ts and reuse support/auth-database.ts.
Give the developer npm.cmd run test:db from backend/. Its ownership-checked container and tmpfs storage are the permitted test target;
do not substitute backend/.env or weaken fixture/harness identity checks to connect elsewhere.
Read the migration guide before schema-related work; a test request does not authorize retained-database migration or reset.

Use actual transactions and the supplied EntityManager to test constraints, rollback, conditional writes and locks.
Control boundary time deliberately; document when the clock helper is doubled while SQL still runs for real.
Use support/transaction-barrier.ts and real lock waits for races. Always release barriers, query runners, apps and connections,
including failure paths. Keep lock order and independent-session behavior observable rather than inferred from mocks.

## Browser and tools

Give the developer npm.cmd run check:browser in an interactive terminal for the disposable compiled API/check page.
Follow backend/README.md for current URLs and steps. Type stop and Enter afterward and verify owned resources are removed.
Do not stop an unknown process to resolve a port conflict. Preserve the real frontend/Stack Auth and development volumes.
The check page's client files live in backend/scripts/auth-browser-check/; the Node entry point only serves its fixed assets.
Tooling HTTP cases use npm.cmd run test:tools and do not require PostgreSQL.

Browser checks establish actual credentialed requests, cookie reuse and logout; mocks/Supertest do not substitute for that evidence.
Require actual browser/Swagger results before marking manual acceptance complete; distinguish developer reports from direct observation.
Keep time/race guarantees in controlled database tests.
Report the boundary tested, commands/results, cleanup outcome and any external checks left unverified.

## Failure and teardown review

Match each claim to a real boundary and include relevant setup/partial-startup, timeout, signal, stdin-close and teardown failures.
Ownership belongs to the fixture/harness that created a resource; a port number or a process name alone is not proof of ownership.
Observe owned child completion before deleting its storage, including spawn failures and unexpected exits.
For acceptance helpers, assert required status, body and headers before reporting PASS. A green helper cannot substitute
for database/browser evidence that it never exercised. Keep test accounts synthetic and tests independent of retained data.
Turn a confirmed review finding into a regression at its actual boundary; report original failure and post-fix evidence separately.

## Basis

- [Nest testing](https://docs.nestjs.com/fundamentals/testing): full application lifecycle and Supertest integration.
- [TypeORM transactions](https://typeorm.io/docs/transactions/): transaction-bound operations.
- [MDN request credentials](https://developer.mozilla.org/en-US/docs/Web/API/Request/credentials): browser credential handling.
