# TenantFlow backend

This NestJS application uses PostgreSQL, TypeORM, Argon2id and global DTO validation.
It exposes health, registration, login, caller, logout and email-verification request/confirmation routes.
Login issues persisted opaque sessions; caller reads renew idle expiry. Logout revokes the current session.
The health endpoint reports process liveness, not database readiness.

## Local configuration and commands

Use Node.js compatible with the lockfile; the verified development runtime is 24.21.0.
Run commands from TenantFlow/backend/. npm.cmd avoids PowerShell shim restrictions.

The application reads backend/.env. Process environment variables override it.
Required settings are NODE_ENV, PORT, DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD and DB_NAME.
Both ports must be integers from 1 to 65535.

Example local settings:

~~~dotenv
NODE_ENV=development
PORT=14400
DB_HOST=localhost
DB_PORT=5432
DB_USERNAME=tenantflow
DB_PASSWORD=tenantflow_password
DB_NAME=tenantflow_dev
~~~

Preserve existing settings when creating .env from .env.example.
The root .env belongs to Compose; frontend/.env.local belongs to Next.js.

Start PostgreSQL from the repository root if needed:

~~~powershell
docker compose up -d --wait --wait-timeout 90 postgres
~~~

Before starting the API, apply the registered migrations to the database selected by backend/.env and any shell overrides.
Verify the host, port, database and user using the [migration guide](src/database/migrations/README.md).
A migration applied to a scratch/test database does not initialize tenantflow_dev.
From backend/, apply pending registered migrations:

~~~powershell
npm.cmd run db:migration:run
~~~

Start the API from backend/:

~~~powershell
npm.cmd run start:dev
~~~

The API binds 127.0.0.1 and the configured PORT, normally 14400.
Use http://localhost:14400 from a browser.
Startup does not apply migrations. A running API can still lack the auth tables.

## Registration

POST /auth/register accepts only email and password string fields in a JSON object.
Valid new and duplicate requests return 202 with:

~~~json
{ "code": 1002, "message": "Registration request accepted.", "data": null }
~~~

New accounts are pending_verification. User and credential inserts are atomic.
Duplicates preserve the existing account/password and send no email. Registration issues no session cookie.
New accounts attempt verification after account commit. Known verification persistence/SMTP failures preserve generic 202;
pending users can log in and request authenticated resend. Acceptance does not promise inbox delivery.
The [auth contract](../docs/requirements/BACKEND_REQUIREMENTS.md#accepted-initial-session-auth-contract)
owns exact input and persistence rules.

Shared request processing runs security/media/body checks, then the configured RateLimitGuard, global DTO validation
and the service. The service checks the blocklist, hashes the exact password and opens the transaction.

The local policy permits credentialed CORS only from http://localhost:3000 and uses native Nest CSRF protection.
Register/login require JSON. Logout also accepts an empty body or {}.
Auth writes enforce identity encoding and a body no larger than 16 KiB.
Registration admits five requests per direct socket IP per hour, including DTO-invalid requests.
Earlier CSRF/parser/media failures do not count. Forwarded IP headers are ignored.

A 429 includes a browser-readable Retry-After. Counter state resets when the API process restarts.
Auth responses use no-store and fixed safe error bodies; passwords, hashes and SQL are not returned or logged.

## Email verification

POST /auth/email-verification/request accepts no body or {} and requires the existing session cookie.
It uses the pending account's stored email, with a 60-second cooldown and five issuances per rolling hour.
Tokens last one hour; unnecessary/suppressed requests return the same HTTP 202/code 1002 with data: null.
Issuance commits before the local SMTP send. The response waits for SMTP completion, not inbox arrival or reading.
SMTP has a ten-second send deadline; delivery failure returns a safe 503 and retains the token and issuance count.

The development/test adapter uses loopback SMTP port 1025; Mailpit's UI is http://127.0.0.1:8025.
Standalone [inline-CSS HTML and text assets](src/mailer/templates/README.md) are CC0-dedicated and copied into dist.
The button targets FRONTEND_VERIFICATION_URL (default http://localhost:3000/auth/verify-email) with #token=... .
Use HTTPS outside loopback, without credentials, query or fragment in the configured base. The Next.js verification page is implemented.
HTML hides the raw proof/technical timestamp; the link remains sensitive. No token/message content is logged.
Real Mailpit delivery acceptance passed as developer-reported; see the coverage summary for evidence limits.

POST /auth/email-verification/confirm accepts only { token: string }; no session is required.
Success atomically consumes proof, activates the account and revokes prior sessions: HTTP 200/code 1001, data: null.
Sign in again afterward. Invalid/expired proof returns the same safe 400.
The [accepted contract](../docs/requirements/BACKEND_REQUIREMENTS.md#email-verification-confirmation) owns exact rules.
Preserve applied migration history; see the [migration guide](src/database/migrations/README.md).

## Swagger UI

With NODE_ENV=development, start the API and open http://localhost:14400/docs.
The OpenAPI document is at http://localhost:14400/docs-json. Neither route is registered in other environments.
In disposable browser mode below, use port 14401 instead.

Under Authentication, expand each operation and choose Try it out, then Execute:

1. Register a distinct test email/password with POST /auth/register; expect 202. Skip this if the check page already created the account.

2. POST /auth/login with that account; expect 200 with data.user. The browser stores the HttpOnly cookie.

3. GET /auth/me; expect 200 with the same caller. Its documented cookie scheme describes the browser-managed session.

4. POST /auth/logout with {} or no body; expect an empty 204. GET /auth/me now returns 401; repeated logout returns 204.

Use the test credentials displayed on the check page to share its account. All auth responses have no-store.
Swagger uses the API's origin and normal validation, CSRF and admission rules. Registration allows five attempts
per hour; login allows ten per minute per socket IP. DTO-invalid requests also count. A 429 includes Retry-After.

Sign in through the login operation; do not paste a cookie into Authorize. Swagger cannot manually set a browser's Cookie header.
withCredentials enables browser-supplied cookies; authorization values are not persisted. UI assets are local and the external validator is disabled.
See [Nest security metadata](https://docs.nestjs.com/openapi/security) and
[Swagger cookie limitations](https://swagger.io/docs/specification/v3_0/authentication/cookie-authentication/).

## Browser check

You run real browser/Swagger acceptance manually. Agents must ask your permission before starting it or the database suite.
Use Node.js 24, installed backend dependencies and Docker Desktop with Linux containers; confirm docker info succeeds.
In PowerShell, check ports with Get-NetTCPConnection -State Listen -LocalPort 3000,14401 -ErrorAction SilentlyContinue.
No output means neither port has a listener. If occupied, stop your own server or defer acceptance; do not kill an unknown process.

For isolated acceptance, run from backend/ in an interactive terminal:

~~~powershell
npm.cmd run check:browser
~~~

The guarded harness builds the backend, runs PostgreSQL suites and both retention-command smoke checks, then keeps
its disposable database, compiled API on 14401 and check page on 3000 running. No development database is used.
check:browser is the named alias for test:db -- --browser; run it once for combined database/browser acceptance.
Wait for Server is running on http://localhost:14401 and Open http://localhost:3000 before opening the page.
Ports 14401 and 3000 must be free.
Use a separate browser profile for test cookies; localhost cookies are shared across ports.

1. Open http://localhost:3000/?apiPort=14401 as a normal top-level page. Expect origin http://localhost:3000 and Secure context: true.

2. Click Check API connection; expect 200 and Service is healthy!. This checks liveness, not schema readiness.

3. Run six registration checks once; expect 202, 202, 400, 400, 400, 429 and a readable Retry-After.

4. Run session lifecycle checks; expect PASS for anonymous denial, wrong-password denial, login, caller reuse, logout, denial afterward and fresh login.

5. Open http://localhost:14401/docs and follow the Swagger sequence above with the displayed test account.

6. Type stop and Enter in the harness terminal. EOF also stops acceptance; both owned children must close before container/storage cleanup.

Success includes PostgreSQL suites and both commands' success/failure smokes passing, both page sequences reporting PASS, the Swagger
responses above, and the final Removed disposable PostgreSQL container and its test storage. message with exit code zero.
If startup or a test fails, keep the first failure output, wait for cleanup and report that failure; do not substitute a development database.

The page creates one pending test account and uses credentials: "include". Registration checks status/code, no-store,
null payloads and readable Retry-After matching retry metadata. Invalid apiPort configuration displays an error and disables checks.
The session sequence checks no-store, safe caller fields,
HttpOnly visibility, cookie reuse and logout. Inspect Network/Application for cookie flags, preflight, exact CORS origin and clearing.
The sequence does not wait for expiry; deterministic database fixtures cover lifecycle deadlines and races.
Refreshing the page generates a new test identity; repeated sequences share the current API's attempt windows.

For your existing local API instead, run node scripts/auth-browser-check.mjs and open http://localhost:3000.
That default targets port 14400 and writes test accounts/sessions to the API's configured database.
The page exposes registerAuth, loginAuth, readCaller, logoutAuth and browserCredentials for its console.
Its HTML, CSS and browser JavaScript live in scripts/auth-browser-check/. The Node entry point serves only those fixed assets.
Keep client assets out of the server script; their formatting and browser-global lint checks run with the backend checks.
Run the real Next.js frontend separately from this check page. Stop owned servers afterward; preserve PostgreSQL volumes.
See [secure contexts](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts).

## Retention cleanup

After verifying the host, port, database and user selected by backend/.env and shell overrides, run from backend/:

~~~powershell
npm.cmd run auth:session:cleanup
npm.cmd run auth:verification:cleanup
~~~

Each command builds the backend, loads backend/.env and uses the shared validated DataSource; process variables take precedence.
Neither applies migrations or starts HTTP. Each invocation deletes at most 100 rows invalid for at least seven days:
sessions use the earliest idle expiry, absolute expiry or revocation; verification tokens use expiry or consumption, whichever came first.
Exactly seven days qualifies; live/recently invalid rows remain. Recent token history still enforces the full issuance quota window.
The transaction samples PostgreSQL time, selects IDs with FOR UPDATE SKIP LOCKED, then deletes with an eligibility recheck.
Locked rows are skipped; zero does not prove that no eligible rows remain. Identity, credentials and other sessions are preserved.
Commands close their connections and report committed counts; failures produce a safe message and nonzero exit.
Run additional batches deliberately. Both commands are manual: no HTTP request or scheduler invokes them.
Cleanup reclaims old records; authentication and verification reject invalid credentials/proof without it. Scheduling is separate work.

## Development checks

~~~powershell
npm.cmd run check
~~~

check runs typecheck, lint, formatting, unit/HTTP/hook/tooling tests, Nest build and compiled blocklist/email-template asset smoke.
It does not connect to PostgreSQL. Unit tests stay beside their source files; HTTP suites live under test/http/.
Database suites live under test/database/, with their fixtures and transaction controls under test/database/support/.

For database-only acceptance, you run the following manually from backend/ with Node.js 24, installed dependencies and Docker available:

~~~powershell
npm.cmd run test:db
~~~

Skip this separate command when running check:browser, which already includes the same database suite.
Agents must obtain explicit permission before executing either command, even for disposable targets.
test:db builds the backend and creates a uniquely named PostgreSQL 17 container with independent settings and temporary storage.
It checks real session/token retention queries and both compiled cleanup commands, including safe configuration failure.
It removes the container on pass or failure. Never substitute a development database for this suite.
The [coverage summary](../docs/planning/VALIDATION.md) explains what these results establish.

Other useful commands:

- npm.cmd run build: compile through Nest and copy assets.
- npm.cmd run start:prod: run the compiled application after building.

- npm.cmd run format: apply formatting; format:check verifies it.

- npm.cmd run test:tools: verify asset routes, client acceptance assertions and owned-process lifecycle without PostgreSQL.

- npm.cmd run test:blocklist:build: verify compiled blocklist assets and loading.

The backend pre-commit gate runs lint, unit tests and HTTP tests when backend paths are staged.
It does not run database tests or modify the Git index.

## Backend CI

The [CI workflow](../.github/workflows/ci.yml) runs Backend Checks for pull requests and pushes to dev/main when backend/,
.githooks/ or the workflow changes. It installs backend/package-lock.json with npm ci on Node.js 24, then runs npm run check
from backend/: typecheck, lint, formatting, unit/HTTP/hook/tooling tests, Nest build and compiled blocklist smoke.
Push filtering compares the pushed branch with its previous commit; PR filtering uses the PR base.
The job has a 15-minute timeout; a newer run cancels the superseded run for the same PR/ref.

PostgreSQL suites and real browser/Swagger acceptance remain manual. Compose readiness is a separate infrastructure smoke check,
not backend auth verification. CI configuration is not evidence of a successful hosted run; inspect Backend Checks after your push.
See [GitHub's Node.js CI guide](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs).

## Code boundaries

ValidationModule registers APP_PIPE once. Controllers use concrete DTO classes with plain @Body().
RegisterDto and LoginDto inherit AuthCredentialsDto in src/auth/dto/.
Their constraints reuse the email/password functions in dto/auth-input.ts.
Reserved and inherited Object-method keys are rejected before transformation can discard them.
Non-HTTP callers validate through RegisterDto.fromUnknown or LoginDto.fromUnknown before calling AuthService.

AuthService owns registration and transactional login orchestration.
Registration applies the blocklist and hashing before its transaction; login verifies the stored hash without a blocklist check.
Only the precise canonical-email unique conflict is accepted as a duplicate.
Recognized registration-transaction and login-lookup connection failures become PersistenceUnavailableError
with the original cause retained. Both user and credential lookups share that persistence boundary.
The filter returns 503 for that marker and 500 for unsupported failures. Transactions are not retried.

PasswordBlocklistService loads checksum-pinned local assets at construction and fails closed on invalid data.
It uses exact strings and performs no runtime downloads.
The [asset guide](src/auth/password/data/password-blocklist/README.md) owns provenance, license and updates.

AuthController delegates to AuthService. auth-endpoint.ts owns per-route admission policies and composed OpenAPI responses.
The single http/RateLimitGuard reads each endpoint's key, limit and windowMs; buckets are independent by key and socket IP.
http/api-response.ts owns the stable numeric code registry, generic envelope and success/failure factories.
http/error-response.ts defines safe error bodies/examples used by the global RequestExceptionFilter and OpenAPI.
JSON auth responses use { code, message, data, meta? }; HTTP statuses remain authoritative.
Login returns code 1001, message "OK" and data.user; registration returns code 1002 with data: null.
Errors contain data: null. Throttling also supplies meta.retryAfterSeconds consistent with Retry-After.
The [response convention](../docs/architecture/BACKEND_CONVENTIONS.md#inputs-and-responses) explains codes and exceptions.
DTOs live in auth/dto/, entity mappings in auth/entities/, and password services/assets in auth/password/.
Tests stay beside their code. No controller-local filter or separate registration/login guard is required.

Login admits ten attempts per socket IP per 60 seconds, including invalid DTOs and failed credentials.
It verifies the password before opening a short transaction, locks the user before the credential and rechecks
canonical identity, eligibility, the encoded hash and credential lifecycle timestamps. Caller fields come from the locked row.
SessionService inserts a digest-only session using the same manager and a database clock sampled after the locks.
Creation/activity share one timestamp; initial idle and absolute deadlines are 30 minutes and 24 hours.
After commit, SessionCookieService writes an HttpOnly, SameSite=Lax cookie with Path=/ and no Domain.
Local cookie: tenantflow_session_dev; production: __Host-tenantflow_session with Secure.
Native Nest Max-Age uses seconds, rounded down after subtracting elapsed issuance/commit time.
Only data.user is serialized; the internal session credential is delivered exclusively through Set-Cookie.

GET /auth/me uses SessionGuard to validate the cookie and resolve current account/session state transactionally.
Renewal preserves monotonic activity/idle timestamps, the credential and the absolute deadline.
Missing/malformed/invalid sessions return 401 AUTH_REQUIRED and clear the cookie with matching scope.
Recognized persistence failures return 503 without clearing or refreshing the cookie.
Shared mapAuthUser and getAuthErrorDefinition helpers keep caller mapping and documented/runtime error selection aligned.
Unknown users and missing credentials execute PasswordService.verifyDummy with a maintained Argon2id digest;
the result cannot authorize an account. Its validity and agreement with current hash parameters are tested.

Runtime and migration CLI share explicit registrations. Keep synchronize and migrationsRun false.
Build through Nest, which performs the chosen alias rewrite.
The @enums/environment.enum.ts source alias depends on the ordered tsconfig paths mapping.
