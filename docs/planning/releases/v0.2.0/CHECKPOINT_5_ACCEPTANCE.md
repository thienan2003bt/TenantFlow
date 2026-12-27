# Checkpoint 5 - Tenant creation acceptance

## Result and evidence

Local tenant creation acceptance is complete. The developer reported the 371-case PostgreSQL gate passing
after the duplicate-membership fixture correction. That result is developer-reported, not an agent SQL-suite rerun.
The agent observed 14 focused Playwright acceptance tests across seven spec files pass against the real Nest API, PostgreSQL 17 and production
Next standalone frontend. All eight registered migrations were applied only to this browser run's disposable database.
The runner confirmed closure of its app processes and removal of its owned container/temporary storage.
Retained PostgreSQL and Mailpit remained running and were not used for test data.

Frontend offline verification passes type generation, TypeScript, lint, formatting, 545 Vitest cases across 28 suites,
production build and compiled-route checks. Twenty-five cases cover runner ownership, fixture target verification, safe case selection and child-process cleanup.
The unchanged backend's recorded offline gate passes 818 unit/281 HTTP, seven hook/39 tooling cases and build checks.

This completes local acceptance for the first tenant creation/membership feature. Git staging/publication, hosted CI,
deployment and later v0.2.0 authorization/settings/invitation/membership features remain separate.

## Repeatable headless command

Prerequisites: Node.js 24, frontend/backend npm dependencies installed, Docker Desktop with Linux containers,
the postgres:17 image available, and free localhost ports 3000/14400.
Install the pinned Playwright browser once, then run the acceptance suite from frontend/:

```powershell
Set-Location C:\Workspace\AnTrieu\TenantFlow\frontend
npx.cmd playwright install chromium
npm.cmd run test:browser
```

The explicit command rebuilds both apps, starts a uniquely named/labelled PostgreSQL container with tmpfs storage,
applies the registered migrations, seeds isolated fixtures and starts owned Nest/Next servers.
It runs Playwright's headless Chromium in fresh browser contexts, then removes the owned resources even on failure.
It refuses occupied app ports and does not reuse a retained API or development database.
Direct playwright test execution is guarded; use this wrapper so target setup and cleanup remain owned.
Use npm.cmd run test:browser -- --list for offline discovery, a spec path for one suite, or --grep @network for the controlled network case.

Ordinary npm.cmd run check remains offline and does not launch Docker or browsers.
Future agent-run browser/database acceptance still needs explicit authorization for that run.
Prefer this Playwright workflow when authorized; do not control the developer's existing Chrome/profile.

## What the browser suite established

| Scenario | Observed behavior |
| --- | --- |
| Account entry and validation | Real password login restores an HttpOnly, SameSite=Lax session. Account navigation reaches an empty organization list; blank/overlong names are rejected locally. |
| Creation and duplicate names | Real POST responses return 201/code 1001, expected CORS/no-store headers and committed organization IDs. Multiple organizations, duplicate display names, ownership, switching and refresh work. |
| Tenant isolation | Independent Chromium contexts for A/B see only their memberships. Both directions of foreign deep-link access return 404 and expose no foreign name. |
| Pending verification | Pending account sessions get verification/account recovery on list and detail routes without tenant content. The verification link reaches the existing verification page. |
| Authentication loss | Logout in another tab ends the shared session. The next workspace read removes tenant content and offers sign-in. |
| Lost create response | A real POST commits and returns 201 to route.fetch; the harness then aborts delivery to the page. The draft remains, a repeated pending submit sends no second POST, and Check organizations discovers the committed tenant before an explicit new-attempt action. |
| Pagination/mobile/keyboard | Real API pages load 20 then 23 accessible organizations. Escaped names remain text; a 375px viewport has no horizontal overflow on list/detail, and keyboard focus reaches the create action. |
| Signed-out access | Fresh unauthenticated contexts get sign-in recovery on both organization routes without tenant data. |

The 14 executable cases are grouped by behavior under frontend/e2e/organizations/.
See the [suite organization guide](../../../../frontend/e2e/README.md) for fixtures, page objects and adding/selecting cases.
The lost-response case deliberately controls transport after a real database commit. Other application responses are not mocked.
Each case receives fresh actors and rows from a worker-owned fixture store, after container label/port verification.
One case exercises real password login/cookie policy. Other authenticated cases install credentials created by the backend
SessionService, then exercise real session resolution/renewal, authorization and tenant HTTP operations through Nest.
This suite does not claim registration, email delivery, token confirmation or retained-database migration acceptance.

## Artifacts and cleanup

frontend/test-results/ contains ignored service logs and browser artifacts. Failures retain screenshots/traces;
the passing run also writes desktop-list and mobile-workspace screenshots under test-results/playwright/.
Fixture credentials are intentionally public synthetic data and disappear with the disposable database.
No personal browser profile, saved login, user mailbox or retained tenant row is needed.

Expect 14 passing browser cases and an explicit owned-resource cleanup confirmation.
If a run fails, inspect its logs/trace and cleanup message before retrying. Never delete a retained volume to repair a test.
The runner verifies the exact container name/ownership label before stop/removal and waits for tracked child closure.
Ownership mismatch or failed shutdown stops disposal and reports the owned resource needing attention.

## Limits and next work

Observed browser coverage is headless Chromium 161 through Playwright 1.66.1, including desktop and a 375px viewport.
It is not Firefox/WebKit, a physical mobile device, a screen-reader audit or production-hosted acceptance.
Removed-member/archive/delete races and migration round-trip evidence belong to the PostgreSQL suite.
The next feature is the release plan's tenant authorization foundation; completing this branch does not complete v0.2.0.

Use the [feature contract](TENANT_CREATION_PLAN.md), [release plan](README.md) and
[coverage summary](../../VALIDATION.md) for the accepted boundary and remaining release scope.
Playwright's [isolation fixtures](https://playwright.dev/docs/test-fixtures) explain fresh browser contexts;
the owned runner additionally provides application/database lifecycle management.
