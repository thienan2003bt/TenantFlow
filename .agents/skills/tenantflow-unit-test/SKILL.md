---
name: tenantflow-unit-test
description: "Add or repair TenantFlow backend unit tests using Vitest and Nest testing utilities. Use for isolated policies, workflow decisions and failure paths; HTTP, SQL and browser guarantees require integration evidence."
---

# TenantFlow unit tests

Repository paths below are relative to the TenantFlow checkout root.

Write the smallest tests that distinguish correct behavior from a plausible defect.

## Choose the subject

Read AGENTS.md, backend/AGENTS.md, the owning source and nearest tests first. Inspect backend/package.json,
vitest.config.ts and installed versions before choosing APIs. Keep unit cases beside their source as .spec.ts.
Pure rules can be instantiated directly; use Test.createTestingModule when DI wiring or provider tokens are the behavior under test.
Replace external boundaries with explicit, typed doubles; keep the subject's actual decision logic running.

For HTTP pipeline, database constraints/locking or browser cookie claims, use the integration-test skill instead.
Do not claim those guarantees from controller calls or mocked repositories.

## Write the cases

- Start from observable input/output, state transitions and failure consequences. Add boundaries such as exact deadline
  equality, generic auth denial or no side effect after a rejected operation when relevant to this change.
- Await asynchronous results and rejection assertions. Assert meaningful outcomes; use call assertions for important
  sequencing or forbidden side effects, not every internal method invocation.
- Use vi.fn or vi.spyOn with readable types. Reset per-test state and restore spies/timers/globals in teardown.
  Remember vi.mock is hoisted; avoid a factory that captures unavailable variables.
- Control clocks only where needed. Avoid sleeps and probabilistic race tests; real row-lock races belong in the database harness.
- Preserve explicit TypeScript variable annotations and braced multiline guards. Keep JSDoc descriptive and tag-free.

Preserve the existing OXC decorator-metadata and tsconfig-path configuration. Investigate a DI failure's token,
module registration and runtime imports before changing compiler/runner settings or adding a replacement transformer.

## Verify

Run from backend/: npm.cmd test -- src/auth/session.service.spec.ts is a verified example; replace the file with the subject.
Then run the affected suite and relevant typecheck/lint checks. A backend implementation batch normally finishes with
npm.cmd run check, which excludes database/browser acceptance. For database behavior, prepare the guarded test:db cases
and give the developer the manual command; obtain explicit permission before running that harness or real browser checks.
Do not repeat prior acceptance runs or broaden prose-only work into tests.
Report actual results and limits; avoid empty construction tests, wholesale snapshots or coverage-count targets without behavioral value.

## Regression handoff

Select cases from the changed contract and the review's concrete trigger, not from a target coverage percentage.
When fixing a bug, first run a focused regression against the original behavior when practical; preserve the failure output,
then rerun it after the correction. Report when failing-first evidence could not be obtained.
Include exact boundaries and forbidden side effects only where meaningful. Do not encode a current bug as the expected result.
If an assertion requires middleware, SQL locks/rollback or an actual browser, move it to the owning integration boundary.
Finish with the tested file/command, observed result and any remaining gap; distinguish a fixture/mocking failure from a product defect.

## Basis

- [Nest testing](https://docs.nestjs.com/fundamentals/testing): testing modules, overrides and isolated units.
- [Vitest mocking](https://vitest.dev/guide/mocking.html): mock lifecycle and hoisting.
- [Nest maintainer discussion](https://github.com/nestjs/nest/issues/17047): older DI reports are not a reason to replace working OXC configuration.
