# Playwright organization tests

## Where does a new case belong?

Group cases by the behavior a failure should identify. Keep preparation separate from browser actions and expectations.

```text
e2e/
  fixtures/
    runtime.ts                  Owned run metadata and fixed local origins
    test.ts                     Worker store, fresh scenario and authenticated-page fixtures
  pages/
    login.page.ts               Login locators and action
    organizations.page.ts       List/create/navigation locators and actions
  organizations/
    access.spec.ts              Login/account entry, guests, pending users, logout
    creation.spec.ts            Successful creation, validation, duplicate names
    isolation.spec.ts           Independent A/B contexts and foreign-ID denial
    listing.spec.ts             Empty list, cursor pagination and refresh
    navigation.spec.ts          Switching, deep links and refresh
    presentation.spec.ts        Escaped labels, mobile layout and keyboard focus
    recovery.spec.ts            Lost response after a real commit; tagged @network
```

There are 14 focused cases in seven spec files. Each case owns fresh actors and data; no case depends on a previous one.
The suite remains one worker with no retries because the actual API's per-IP limits apply to the whole local run.
SQL fixtures prepare read scenarios; only cases verifying creation submit POST /tenants, keeping writes within that policy.

## Choose the smallest fixture

Import test/expect from [fixtures/test.ts](fixtures/test.ts).
Use page for a signed-out browser or the dedicated real-login case.
Use authenticatedPage for a fresh context containing a SessionService-issued credential.
Use organizations for that authenticated page plus the small organization page object.
Use scenario.createActor and scenario.createOrganization for additional isolated preparation.

The worker's [fixture store](../scripts/browser-fixtures.mjs) verifies the wrapper container's ownership label and
ephemeral loopback port before opening PostgreSQL. Every scenario creates a distinct user; a scenario cannot seed a
tenant for an actor belonging to another case. Its pool closes at worker teardown; the wrapper disposes the entire database.
There is no shared mutable account, persistent storageState file, test-only HTTP endpoint or retained database cleanup.

The dedicated login case verifies real password authentication and cookie attributes.
Other cases avoid repeated login setup by installing credentials created by the real backend SessionService on the owned DB.
Their GET /auth/me, session renewal, authorization, CORS, tenant operations and SQL persistence still run through Nest.
Password hashes and temporary session secrets exist only on this run's fixture/database and browser contexts.

## Write a focused case

1. Put the case in the matching behavior spec; use a title describing its expected outcome.
2. Prepare only that case's data with scenario, then exercise visible controls and assert the outcome in the spec.
3. Reuse a page-object method only for a repeated UI action. Keep business decisions/assertions visible in the spec.

Prefer role/label locators and web-first assertions. Scope alerts to main content to avoid matching Next's route announcer.
Page objects wait for the relevant real response and rendered state; use no fixed sleeps.
Keep selectors in the page object when repeated. Do not add a generic base-page framework for two small screens.
Avoid test.describe.serial, case-order dependencies and shared variables between tests.

The @network case deliberately forwards the POST to the real API, observes its committed 201 and then aborts delivery.
It also dispatches a second pending submit to verify duplicate suppression. Other responses are not mocked.
Do not turn this into a blanket API mock or weaken the production guards/rate limits to make cases pass.

## Discover or select cases

Run from frontend/:

```powershell
npm.cmd run test:browser -- --list
npm.cmd run test:browser -- organizations/isolation.spec.ts
npm.cmd run test:browser -- --grep @network
npm.cmd run test:browser
```

--list only collects tests: it needs no Docker, application startup or Chromium launch.
Other selections rebuild/start the owned applications and disposable PostgreSQL, then clean them up.
The wrapper accepts a spec path, --grep and --list; config/worker/retry/output overrides are intentionally unsupported.
Use the wrapper rather than raw playwright test so live execution always has an owned target.
Agent-run live acceptance requires explicit permission for that run; discovery and ordinary frontend checks remain offline.

See [checkpoint 5](../../docs/planning/releases/v0.2.0/CHECKPOINT_5_ACCEPTANCE.md) for prerequisites, results and limits.
This structure follows Playwright's [isolated fixtures](https://playwright.dev/docs/test-fixtures),
[page objects](https://playwright.dev/docs/pom) and [user-facing assertions](https://playwright.dev/docs/best-practices).
