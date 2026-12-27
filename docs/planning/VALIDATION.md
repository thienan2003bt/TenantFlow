# Verification coverage

This page explains current backend/frontend verification evidence, not the project's task queue.
Commands and browser instructions live in the [backend guide](../../backend/README.md).

## Current evidence

Tenant creation and scoped reads pass typecheck, lint, formatting, 818 unit tests, 281 HTTP checks, seven hook checks, 39 tooling checks, Nest build and compiled asset smoke checks.
The developer reported the 371-case PostgreSQL gate passing after the fixture correction. The agent observed 14 focused headless Playwright tenant cases pass against real Nest/PostgreSQL/production Next, including browser isolation, cookies, mobile reflow and interrupted delivery after a real commit; owned services/container/storage cleanup was confirmed. Frontend static/build checks and all 545 Vitest cases pass. [Checkpoint 5](releases/v0.2.0/CHECKPOINT_5_ACCEPTANCE.md) records boundaries; retained-database application and hosted deployment remain unverified.
The earlier identity baseline passed 638 unit/233 HTTP cases and the same offline tooling/build checks on 24 December 2026.
The email-verification registration-delivery cases cover post-commit ordering, awaited completion, duplicate suppression,
account-creation failures, generic acceptance after known verification failures, safe warnings and unexpected-error mapping.
HTTP cases run the assembled AppModule with persistence/issuance doubles.

With explicit permission, the agent observed all 337 PostgreSQL tests passing across 25 suites on 24 December 2026.
That earlier PostgreSQL run applies/reverses the seven then-registered migrations. Verification rollback cases target named migrations and
assert actual constraint removal. Reset-specific schema and confirmation acceptance now also pass.

Reset schema/confirmation PostgreSQL cases cover digest-only storage, constraints, exact expiry, account/email checks, replay, sibling
invalidation, two-session revocation, active/pending preservation, unrelated-account isolation and recovery with the new password.
Synthetic revocation/commit failures prove rollback; real lock barriers cover fresh state, overlapping confirmations and login/reset in both orders.
The PostgreSQL clock is controlled for exact boundaries; SQL, locks and credential hashing run against the real isolated database.
Unit cases cover admission and persistence mapping; HTTP doubles cover safe envelopes, commit-wait behavior, strict input,
throttling, CSRF/media rejection and OpenAPI. The integrated PostgreSQL case also exercises the actual reset HTTP route.

The 23-case reset-request PostgreSQL suite covers stored-recipient selection, thirty-minute issuance, generic public acceptance,
cooldown/hour boundaries including consumed history, clock regression, uncertain SMTP retention and issuance commit rollback.
Controlled locks cover overlapping requests, fresh account state and request/confirmation in both orders. A complete HTTP
request-to-confirm flow checks digest-only persistence, session denial, fresh login and a proof-free notice with SMTP doubled.

Dispatcher cases exercise deferral, two active/twenty waiting slots, overload, handled failure, idle synchronization and shutdown deadlines.
A real testing-module lifecycle case verifies dispatcher draining before MailerModule closes; fake timers control its pending work.
Configuration, mail presentation and compiled checks cover fragment proof, safe destinations, copied assets and escaped rendering.
Notice admission/delivery failures preserve committed reset success. On 12 December 2026 the developer reported passing
real Mailpit request-to-confirm acceptance. This is developer-reported evidence, separate from agent-observed tests with SMTP doubled.
The reset frontend passes automated checks. On 12 December 2026 the developer also reported passing the frontend/Mailpit/reset/fresh-login flow.
Separate live browser edge cases were not reported; reset-token retention is implemented and validated.

Earlier email-verification coverage includes 14 verification-token retention cases, initial delivery, shared quota/cooldown, account/token rollback,
recovery, committed-state visibility and overlapping issuance. Real verification services run with SMTP doubled.
All three compiled session/verification/reset cleanup commands passed against the owned PostgreSQL 17 target, including safe configuration
failure with nonzero exit and no secret leakage. The harness removed its container and temporary storage successfully.
The developer reported checkpoint 3 real registration-to-Mailpit acceptance, including duplicate suppression and recovery.
No retained database or user mailbox was accessed by the agent for this update.

Checkpoint 2 database and real Mailpit delivery/content, cooldown and cleanup acceptance were developer-reported
before these registration changes. Earlier checkpoint 1 database acceptance was also developer-reported.
Keep those earlier reports separate from the developer-reported checkpoint 3 acceptance above.

Issuance cases cover authenticated caller selection, account rechecks, newest-token cooldown, exact rolling-hour boundaries,
concurrent issuance/confirmation, commit rollback and retention of proof after uncertain delivery failure.
SMTP is doubled in the workflow/database tests. Shared module injection, URL configuration/fragment proof and escaped rendering
have unit coverage. Mail-adapter tests verify HTML/text content, bounded waits,
environment restrictions and safe failure propagation; they do not establish real Mailpit or external inbox delivery.

The original standalone HTML/text email assets are CC0-dedicated. The earlier token-display version had desktop (760 px)
and mobile (375 px) static previews without horizontal overflow. The new button version has automated content/link coverage;
the developer reported checking the delivered button email in Mailpit. Fresh standalone previews were not rerun.
The configured frontend destination page is implemented; the developer reported passing real frontend/Nest/Mailpit acceptance.
This establishes local layout, not compatibility with every email client or a real browser/API/mailbox lifecycle.
The original AddEmailVerification migration remains unchanged. No retained database migration was executed in this batch.

## Authenticated password change

The implemented API has 19 service unit and 29 AuthModule HTTP regression cases, added after feature implementation.
They cover exact input/blocklist boundaries, wrong-current proof, lookup/password-work/transaction failures, safe notices,
real module injection, commit-wait cookie clearing, strict DTOs, safe 400/401/500/503 mapping, throttle/CSRF/media admission and OpenAPI.
Controller repairs correct the service injection token and clear the requesting cookie after committed replacement.
Service repairs bind the reset-invalidation timestamp correctly, preserve unexpected lookup errors and select READ COMMITTED explicitly.

All 31 password-change PostgreSQL cases pass: HTTP replacement/cookie clearing, state/other-account preservation, old-session/reset-proof denial,
current-proof rejection, session deadline/ownership checks, timestamp-safe invalidation, revocation/commit rollback and fresh login.
Deterministic barriers verify logout/reset/freeze during password verification, stale credential snapshots, fresh state after row-lock waits,
two overlapping changes and login in both lock orders. SQL/locks/hashing are real; exact deadline cases control the shared database clock.
All three compiled cleanup command checks passed and the harness removed its disposable container/storage.

The password-change frontend adds 33 client/account cases for exact field projection, validation, Unicode, duplicate/cross-action suppression, cookie-loss UX,
retry cooldown, cancellation, password clearing and operation-specific feedback. All 245 frontend cases and the optimized build pass.
The 17 reproduced Prettier failures were line-ending differences; LF formatting and frontend Git checkout attributes now agree.

Authorized live browser acceptance created only a synthetic account and verified registration, login, account restoration/form rendering
and its verification email in the existing Compose Mailpit instance. No real account credentials were changed.
On 24 December 2026 the developer reported successful live password change and fresh login after handoff. This is developer-reported,
not agent-observed submission. The task-owned frontend process was stopped and its localhost:3000 listener no longer responded.
Subsequent [local release acceptance](../v0.1.0/RELEASE_ACCEPTANCE_RESULTS.md) verified real API reset/change, final-password browser login/restoration and two real Mailpit notices. Password-replacement form submission remains developer-reported; only the new fixture and its four messages were removed.
Hosted CI and Docker image builds remain unverified.

## Sign out everywhere

POST /auth/logout-all and the account action are implemented. Twenty-one service unit and twenty AuthModule HTTP cases cover
fresh locked authorization, strict empty input, safe errors, commit-before-cookie clearing, independent throttling, CSRF/media and OpenAPI.
All 28 isolated PostgreSQL cases passed on 24 December 2026: own-session revocation, other-account/credential/proof preservation,
active/pending accounts, exact expiry, stale guard authorization, rollback and future-created sibling timestamps.
Real row-lock barriers verify fresh account/session state, login and renewal in both orders, and overlapping global revocation.
A fresh login after revocation remains valid. The authorized run also passed all three compiled cleanup checks and removed its container/storage.

Twenty-eight frontend client/account cases cover safe transport, success/401 state, operational failures, cross-action admission, cooldown and cancellation.
Eight recovery cases cover successful restoration and safe 500/503/network failures after logout-all or password change loses authentication.
Check again now replaces old action feedback with the latest GET /auth/me result, so stale 401 messages cannot mask recovery.

The full backend/frontend gates passed, including the post-implementation UI recovery regressions. Database cases use real SQL/locks and controlled clocks/failures; SMTP is doubled.
Backend/SQL code and database cases were unchanged by the UI repair; the prior passing PostgreSQL result is retained without rerunning acceptance.
Live independent-browser sign-out acceptance now passes in the [release results](../v0.1.0/RELEASE_ACCEPTANCE_RESULTS.md); hosted CI and Docker image builds remain unverified.
The manual two-profile procedure is in the [frontend guide](../../frontend/README.md#sign-out-everywhere).

## Basic profile read

GET/PATCH and frontend profile editing are implemented; live save/refresh/clear/two-tab conflict recovery passed during [release acceptance](../v0.1.0/RELEASE_ACCEPTANCE_RESULTS.md). GET has eighteen service unit and twelve AppModule HTTP cases, all passing.
They cover initial empty profiles, private field projection, active/pending eligibility, stale authentication, deadline checks, safe 401/500/503 responses,
real module/guard/controller wiring, cookie preservation/clearing, independent thirty-attempt admission, early no-store and nested OpenAPI schemas.
Auth and profile now share runtime response/rate decorators and Swagger success/error builders; existing auth HTTP contracts pass unchanged.
The registered AddUserProfile migration creates user_profiles with a revision column; the response, entity, tests and expectedRevision input use that name consistently.
All thirty profile PostgreSQL cases passed, covering schema constraints, apply/revert/reapply, account isolation, empty HTTP reads,
Unicode/null defaults, exact expiry and real authorization lock waits. The authorized post-rename run passed all 313 cases across 23 suites.
All three compiled cleanup success/safe-failure checks passed, and the harness removed its disposable container and temporary storage.
Offline HTTP uses persistence/resolution doubles. Local post-migration API verification below used direct HTTP; editor recovery is developer-reported.


PATCH adds 43 input and 22 workflow unit cases plus 33 assembled AppModule HTTP cases, all passing after implementation.
They verify strict shape/Unicode/canonicalization, omitted versus cleared fields, initial/current no-ops, conditional revisions, safe conflict/error responses,
method-aware policy selection, cookie handling, independent quotas, credentialed PATCH preflight, CSRF/media/body rejection and OpenAPI schemas.

All twenty-four new PostgreSQL cases pass for conditional inserts/updates, isolation and proof preservation, exact expiry, rollback,
clock regression, revision exhaustion, overlapping first/existing saves and authorization loss during lock waits or after the HTTP guard.
The authorized full run passed 337 cases across 25 suites and all three compiled cleanup checks; the disposable container/storage were removed.
No new migration is needed; the existing schema already has the required revision and profile columns.
The disposable SQL run accessed no retained database/mailbox. Current live profile evidence is in the release results; hosted CI and Docker image builds remain unverified.

Frontend checkpoint 3 adds 111 normalization/client/account cases after implementation. All 384 frontend cases across 20 suites pass,
along with route types, TypeScript, zero-warning ESLint, formatting, optimized production build and compiled route/standalone smoke checks.
Cases cover optional clears, canonical no-ops, Unicode bounds, private projection, revision/timestamp validation, conflict recovery,
uncertain saves, draft preservation, shared input/admission/cooldown locking, authentication loss and abort/late-response isolation.
The staged frontend review defects were repaired; current-session logout also clears stale account/profile state after a 401.
This is DOM/fetch evidence, not actual browser cookie/CORS/CSRF or layout acceptance. Backend/SQL source is unchanged; disposable PostgreSQL suites were not rerun for this repair.

With explicit permission, the pending AddUserProfile1798129539873 migration was applied to tenantflow_dev, which had no user_profiles table.
Real GET /profile changed from 500/code 3001 to 200/code 1001 with the empty profile/revision zero, no-store and credentialed-origin headers. All twelve focused profile HTTP regressions pass.
The public UI account remains pending verification; login/me returned 200 and logout 204. Its credentials are in the [frontend guide](../../frontend/README.md#local-ui-test-account).
The developer confirmed Edit profile recovery after migration; subsequent agent-observed save/clear/conflict browser checks pass. Retained account data and volumes were preserved.
Checkpoint 4 reviewed dev a04dd23...101e0e0 plus pending docs: no new runtime defects confirmed. Backend/frontend offline gates pass; prior 337-case PostgreSQL evidence was retained without a repeat run.

## Reset-token retention

Twenty PostgreSQL cases cover exact seven-day expiry/consumption/invalidation boundaries, earliest-event selection, preservation
of live/recent proof and rolling-hour quotas, bounded batches, SKIP LOCKED, disjoint overlapping batches and caller rollback.
A controlled same-transaction mutation tests the defensive DELETE predicate. Other accounts, credentials, sessions and verification proof remain unchanged.
A compiled-command case uses the real database clock, deletes seeded old reset proof and preserves live proof on the harness-owned target.
Recently invalid proof remains rejected while its retained row still exists. Most SQL boundary cases double the shared clock helper.
Nine unit cases cover orchestration, affected counts, shared database time and failure propagation. Nine tooling cases cover the npm
entry-point path, argument rejection, transaction/connection lifecycle, zero/success and safe initialization/cleanup/commit/teardown failures.
The service is invoked by the manual CLI, not the HTTP application. No scheduler, retained-database cleanup or browser rerun was performed.

## Frontend account and organization UI

The Next.js 16.5/React 19.3 account/organization app passes all 545 frontend Vitest cases across 28 suites,
route type generation, TypeScript, Next ESLint, formatting and its optimized Turbopack production build. Three palette cases verify light-only activation, reserved dark roles and key text contrast.
Compiled smoke checks verify register/login/verification/forgot-password/reset-password/account and both organization routes are dynamic
and the standalone Docker entry point exists.
A clean lockfile-only npm ci passed in an isolated directory. Docker Compose configuration validation passed;
the updated Docker image build and hosted workflow have not been executed here.

Password reset used implementation-first repairs followed by regression coverage. Cases cover generic email acceptance,
200/code 1001 confirmation, exact token/password JSON, canonical proof, fragment scrubbing, StrictMode and explicit submission.
Password cases cover matching fields, code-point bounds and valid supplementary characters versus unpaired surrogates.
Ambiguous 400/code 2001, overload and network failures retain proof for explicit retries; successful reset removes the form.
Rate-limit countdowns, duplicate suppression, abort-on-unmount and proof-free recovery states are covered with DOM/fetch doubles.
Replacement-fragment cases cover same-page capture/scrubbing, form reset, old-request cancellation, late-result isolation,
StrictMode, malformed/unreplaceable fragments, queued event ordering and listener teardown without automatic submission.
Existing coverage retains session restoration, logout failure preservation and provider-removal boundary checks.

DOM/fetch doubles alone do not establish real cookie/header behavior. Fourteen tenant Playwright cases now cover Chromium
with real Nest/PostgreSQL, isolated contexts and production Next; this does not extend to the email-button/API/mailbox lifecycle. The developer reported checkpoint 4c acceptance passed, including
verification, old-session denial, fresh login, resend and logout. This report is distinct from agent-observed automated evidence.
On 12 December 2026 the developer reported the reset screens working through Mailpit, password replacement and fresh login.
This establishes the reported core local flow; separate live replay/expiry, prior-session and pending-account checks were not reported.
Real browser acceptance was not repeated during retention validation or branch review. The approved retention database run used
only the disposable harness; SQL and database suites were unchanged and were not rerun for the frontend navigation repair.

Mounted verification links are recaptured/scrubbed on hash changes; separate attempt state cancels old confirmation/resend work
and prevents stale responses from consuming replacement proof or showing old success. Twenty additional navigation/token/client boundary cases pass.
Shared authentication-required copy now describes session loss without directing unrelated account operations to verification resend.
The review used local main d40d002 against 6a974f9 plus pending fixes; backend/SQL code was unchanged and its prior passing evidence was retained.

## Automated checks

npm.cmd run check covers input/email/password rules, Unicode safeguards, blocklist behavior,
registration orchestration, duplicates, safe errors and the HTTP request pipeline.
It verifies CORS, native CSRF, body limits, parser errors and socket-IP throttling.
It also verifies copied blocklist assets and compiled loading outside the source working directory.
Swagger checks cover generated input/response schemas, development-only routes/assets and same-origin requests
through the existing validation, CSRF and rate limit.

Regression coverage includes inherited credential DTOs, unknown/reserved fields and browser-readable Retry-After.
One configurable guard is checked for socket identity, independent route buckets, custom windows, reset boundaries
and method-policy overrides. Login's exact 60-second reset, DTO-invalid admission counting and retry metadata are checked.
Shared numeric envelope fields, safe error bodies, null payloads and generated OpenAPI data schemas are also checked.
Compiled-runtime checks passed, and pinned password-list/additions/license hashes matched their metadata.

The browser-check server serves its HTML, CSS and JavaScript as fixed local assets with no-store.
Tooling HTTP cases verify media types, HEAD behavior, unknown/traversal paths and rejection of writes.
Client cases execute the actual page script with DOM/fetch doubles and reject missing no-store, wrong codes,
unsafe null-data envelopes and unreadable/inconsistent Retry-After. Invalid configuration is visible and disables controls.
Supervisor cases cover EOF, stop, signals, spawn failure, peer exit and waiting for every child close before cleanup;
EOF also runs against real Node children. These doubles do not establish browser CORS/cookie behavior.
The corrected page passed real browser registration/session sequences against disposable PostgreSQL, including the visible invalid-port case.

## Manual execution ownership

Database suites and real browser/Swagger acceptance are developer-run by default. Agents provide the
[manual procedure](../../backend/README.md#browser-check) and obtain explicit permission before executing it, including disposable targets.
Use test:db for database-only evidence or check:browser once for combined database/browser evidence.
Prior acceptance is retained as dated evidence, not permission to rerun it or proof of a later change.

## Database tests

npm.cmd run test:db uses a guarded, disposable PostgreSQL 17 instance.
It verifies migration apply/revert/reapply, defaults, real password hashes, duplicate credential preservation,
rollback and overlapping unique-email transactions.
Login checks verify canonical-email matching, all five account states, separately stored password hashes,
wrong-password rejection, unknown/missing-credential denial and login with a now-blocklisted stored password.
Unit checks cover both persistence boundaries, generic denial after real/dummy verification and verifier failures.
The dummy digest is tested against the current Argon2 hashing parameters.
Deterministic barriers verify account, email and credential changes after password verification.
Real PostgreSQL row-lock waits verify fresh user/credential checks after a concurrent writer commits.
Unit checks also cover commit failure, lock order and hashing outside the transaction.

Session checks cover independent random credentials, digest-only storage, database deadlines and insertion rollback.
HTTP checks verify cookie scope, secret-free JSON and no cookie on failed issuance.
Cookie unit checks cover production Secure/__Host- scope and remaining lifetime in seconds after commit delays.

Reading/clearing checks cover missing, malformed, duplicate and noncanonical cookies with matching scope.
Caller HTTP tests verify safe 401/500/503 bodies, no credential leakage and refresh only after committed resolution.
Deterministic unit cases verify exact deadline equality, absolute caps and monotonic renewal after clock regression.
Real PostgreSQL cases verify pending/active callers, expired/revoked/ineligible denial and overlapping renewals.
User/session row-lock barriers verify fresh eligibility, revocation and database time after waits.
Synthetic operation/commit failures verify renewal and logout rollback and preservation of the browser cookie.
Logout checks cover durable revocation, repeated/anonymous requests, input rejection and independent sessions.
Controlled lock barriers verify logout/renewal and login/eligibility overlap in both orders.
Account-state tests verify atomic revocation, terminal deletion and no session revival after fixture reactivation.
Database cases live under backend/test/database/, with fixtures and service doubles in its support/ folder.

Session-retention tests cover millisecond boundaries around seven days for expiry/revocation, earliest-event selection,
live-row preservation, the 100-row limit, locked candidates, committed deadline changes and disjoint overlapping batches.
A controlled same-transaction fixture change verifies the delete's defensive eligibility recheck; it does not model valid renewal of expired sessions.
Rollback restores deleted rows, and invalid credentials remain rejected without cleanup.
The database clock helper is controlled for exact boundaries; deletion and locking execute against real PostgreSQL.
The harness builds the backend and runs the compiled cleanup entry point against its own database settings.
It also checks nonzero exit and a secret-free failure message for invalid configuration, without connecting.

Verification-token retention cases cover inclusive seven-day expiry/consumption boundaries, first-event selection,
live/recently invalid rows, repeated batches, the 100-row limit, identity/session preservation and multiple accounts.
Real SQL exercises SKIP LOCKED, disjoint overlapping batches, defensive eligibility rechecks and caller rollback.
Recently consumed proof remains in rolling-hour quota history, while invalid proof remains rejected without deletion.
The PostgreSQL clock helper is controlled for exact boundaries; real compiled-command smoke uses the database clock.
Eight unit cases cover empty selection, actual affected count, clock/selection/delete failures and one database time sample.
Eight CLI tooling cases cover success, zero, initialization/partial-initialization/cleanup/commit/teardown failures and argument rejection.

An integrated HTTP/PostgreSQL case covers registration, two independent sessions, caller reads, current-session logout,
replayed-cookie denial and repeated logout while preserving the other session, user and credential.
Assembled HTTP cases live under backend/test/http/; unit tests remain beside their source files.

Protected HTTP cases cover new/duplicate input, validation, CSRF/throttle denial,
and a safe 503 with rollback after a synthetic server-reported connection failure.
That synthetic failure is not a physical network-outage simulation.

## Coverage limits

On 5 December 2026 the agent verified the compiled backend against the guarded disposable PostgreSQL instance.
The real check page used origin http://localhost:3000, secure context true, and API http://localhost:14401.
Its six registration responses were 202, 202, 400, 400, 400, 429 with readable Retry-After and no-store.
The session sequence passed wrong-password/anonymous denial, pending-account login, safe caller fields,
HttpOnly invisibility to page JavaScript, browser cookie reuse, logout, subsequent 401, repeated logout and fresh login.

Swagger Try it out used the same real account/database: login and me returned 200, logout returned an empty 204,
me afterward returned 401 AUTH_REQUIRED, and repeated logout returned 204. Auth responses had no-store.
This replaces the earlier service-stubbed Swagger UI evidence for the integrated lifecycle.
Cookie flags/lifetime, expiry/renewal boundaries, races and rollback also have automated HTTP/PostgreSQL evidence;
the browser sequence does not wait for idle/absolute expiry or simulate account eligibility changes.
The harness's stop command removed its owned API/check-page processes, container and temporary storage.

Earlier checkpoint 2 browser/Swagger and checkpoint 3 browser acceptance were developer-reported.
Keep those reports distinct from this agent-observed integrated acceptance.
Login/session and email-verification checkpoints 1–5 are complete for local implementation and acceptance.
PR publication, review and merge remain developer actions. Hosted backend CI and production operation are unverified. The CI workflow now configures a path-filtered
Backend Checks job on Node.js 24 using npm ci and npm run check; it does not run the PostgreSQL suite or real browser acceptance.
This workflow was inspected locally; a hosted Backend Checks result is still required after the developer publishes it.
Some standalone schema constraints have earlier manual evidence rather than dedicated automated cases.
Current agent-observed browser/API/Mailpit evidence and its boundaries are in the [local release results](../v0.1.0/RELEASE_ACCEPTANCE_RESULTS.md); DOM/fetch doubles alone do not establish that integration.

## Local Compose support

Local Compose includes pinned Mailpit v1.35.0 with loopback SMTP/UI ports, a readiness healthcheck and restart-unless-stopped.
Compose configuration validation passed; the agent did not launch or repeat mailbox acceptance for this configuration change.

## Historical context

The frontend/Compose foundation has a separately recorded successful
[CI run](https://github.com/thienan2003bt/TenantFlow/actions/runs/39048634979).
It checked frontend build/image and PostgreSQL readiness, not TenantFlow account/session behavior.
Detailed work history remains in Git and the chat rather than being appended here.
