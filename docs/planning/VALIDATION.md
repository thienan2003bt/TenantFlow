# Verification coverage

This page explains the evidence behind the current backend, not the project's task queue.
Commands and browser instructions live in the [backend guide](../../backend/README.md).

## Current evidence

Auth contract verification on 5 December 2026 passed typecheck, lint, formatting, 326 unit tests,
67 application HTTP checks, seven hook checks, Nest build and compiled blocklist smoke.
All 73 isolated PostgreSQL cases and two compiled cleanup-command smoke checks passed; the disposable container and storage were removed.
These results describe the reviewed code, not every environment where it may be run.

The developer separately reported passing earlier manual isolated-schema checks.
Keep that report distinct from automated evidence.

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
The database cases are split across eight suites under backend/test/database/, with fixtures and service doubles in its support/ folder.

Retention tests cover millisecond boundaries around seven days for expiry/revocation, earliest-event selection,
live-row preservation, the 100-row limit, locked candidates, committed deadline changes and disjoint overlapping batches.
A controlled same-transaction fixture change verifies the delete's defensive eligibility recheck; it does not model valid renewal of expired sessions.
Rollback restores deleted rows, and invalid credentials remain rejected without cleanup.
The database clock helper is controlled for exact boundaries; deletion and locking execute against real PostgreSQL.
The harness builds the backend and runs the compiled cleanup entry point against its own database settings.
It also checks nonzero exit and a secret-free failure message for invalid configuration, without connecting.

Assembled HTTP cases live under backend/test/http/; unit tests remain beside their source files.

Protected HTTP cases cover new/duplicate input, validation, CSRF/throttle denial,
and a safe 503 with rollback after a synthetic server-reported connection failure.
That synthetic failure is not a physical network-outage simulation.

## Coverage limits

The localhost check page was opened in a real browser: origin http://localhost:3000, secure context true.
Its credentialed health request returned 200 and Service is healthy!.
The developer reported passing all six browser registration checks.
The developer also reports passing all checkpoint 2 browser and Swagger checks, including cookie storage/reuse,
caller reads, idle renewal and invalid-cookie handling. This is developer-reported manual evidence; the agent did not rerun it.
The developer reports passing all checkpoint 3 browser checks on 29 November 2026. This is user-reported evidence; the agent did not rerun them.
No separate checkpoint 3 manual Swagger result has been reported; generated logout schemas and HTTP behavior pass automated checks.
The agent verified Swagger Try it out returning 202 and no-store in a browser against a compiled instance
with persistence/service stubbed. This verifies the UI/request pipeline, not database writes through Swagger.

Hosted backend CI, production operation and the unfinished full login/session lifecycle are not covered here.
Login, session resolution, idle renewal, logout and transactional eligibility revocation pass automated checks.
Checkpoints 1–4 are complete. Retention has automated PostgreSQL and compiled-command evidence;
checkpoint 3 browser acceptance remains developer-reported. Integrated acceptance and PR closeout remain in checkpoint 5.
JSON envelopes are verified through assembled HTTP tests; checkpoint 2 and 3 browser acceptance is recorded from the developer reports.
Some standalone schema constraints have manual evidence rather than dedicated automated cases.
Stack Auth frontend screens do not establish that the Nest endpoint works.

## Historical context

The frontend/Compose foundation has a separately recorded successful
[CI run](https://github.com/thienan2003bt/TenantFlow/actions/runs/39048634979).
It checked frontend build/image and PostgreSQL readiness, not TenantFlow account/session behavior.
Detailed work history remains in Git and the chat rather than being appended here.
