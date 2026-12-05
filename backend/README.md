# TenantFlow backend

This NestJS application uses PostgreSQL, TypeORM, Argon2id and global DTO validation.
It exposes GET /, GET /health-check, POST /auth/register, POST /auth/login, GET /auth/me and POST /auth/logout.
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

Before starting the API, apply InitialAuth to the database selected by backend/.env and any shell overrides.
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
Duplicates preserve the existing account and password.
Registration issues no session cookie and sends no email.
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

## Swagger UI

With NODE_ENV=development, start the API and open http://localhost:14400/docs.
The OpenAPI document is available at http://localhost:14400/docs-json.
These routes are not registered in other environments.

Expand Authentication → POST /auth/register, click Try it out, edit the example email/password and click Execute.
Use a distinct test email when checking a new account. Expect 202 for new and duplicate canonical emails.
The UI also documents input rules, safe error bodies, no-store and Retry-After headers.

Swagger uses the API's origin, so it needs no separate frontend server or CORS exception.
It sends real requests: successful registration creates a pending account, and invalid DTOs count toward
five attempts per IP per hour. A 429 includes Retry-After; restart the local API for a fresh test window.

Swagger metadata describes the API; the existing global pipe, guards and services enforce the rules.
UI assets are served locally and the external Swagger validator is disabled.
See the [Nest Swagger guide](https://docs.nestjs.com/openapi/introduction).

## Browser check

The requesting page must be http://localhost:3000 in a normal top-level browser tab.
Origin null identifies an opaque context, such as a sandboxed or local-file page.
Browser local-network protection may block such a request before it reaches the API.

1. Stop any frontend/test server using port 3000. Leave PostgreSQL running.

2. Start or restart the API above for a fresh attempt window.

3. In another terminal, from backend/, run:

~~~powershell
node scripts/auth-browser-check.mjs
~~~

4. Navigate the address bar to http://localhost:3000. Do not open a saved HTML file or blank page.

5. Confirm Origin: http://localhost:3000 and Secure context: true on the page.

6. Click Check API connection. Expect 200 and Service is healthy!. This checks liveness, not schema readiness.

7. Click Run six registration checks once. Expect 202, 202, 400, 400, 400, 429.

The sequence uses test credentials and creates one pending account in the local database.
It covers new/duplicate input, weak/blocked passwords, unknown fields and throttling.

The page already defines registerAuth and browserCredentials for console use.
Select its top-level execution context. Check context before a manual request:

~~~javascript
({ url: location.href, origin: location.origin, secure: isSecureContext })
~~~

In Network, inspect the JSON preflight, exact allowed origin, credential grant and no-store header.
Registration must not set a TenantFlow session cookie.
The existing frontend form and Stack Auth cookies are separate from this endpoint.

Stop the API and check-page servers you started with Ctrl+C afterward. Preserve PostgreSQL volumes.
See [secure contexts](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts).

## Session retention cleanup

After verifying the host, port, database and user selected by backend/.env and shell overrides, run from backend/:

~~~powershell
npm.cmd run auth:session:cleanup
~~~

The command builds the backend, loads backend/.env and uses the shared validated DataSource.
Existing process environment variables take precedence. It does not apply migrations or start the HTTP application.
Each invocation deletes at most 100 sessions invalid for at least seven days after the earliest idle expiry,
absolute expiry or revocation. Exactly seven days qualifies; live and more recently invalid sessions remain.
Selection locks eligible IDs with SKIP LOCKED, then deletion rechecks eligibility in the same transaction.
Locked rows are skipped for a later invocation; a zero count does not prove no other eligible rows exist.
The command prints the committed deletion count and closes its connection; failures produce a safe message and nonzero exit.
Run additional batches deliberately. There is no scheduler, and authentication rejects invalid sessions without cleanup.

## Development checks

~~~powershell
npm.cmd run check
npm.cmd run test:db
~~~

check runs typecheck, lint, formatting, unit/HTTP/hook tests, Nest build and compiled blocklist smoke.
It does not connect to PostgreSQL. Unit tests stay beside their source files; HTTP suites live under test/http/.
Database suites live under test/database/, with their fixtures and transaction controls under test/database/support/.

test:db builds the backend and creates a uniquely named PostgreSQL 17 container with independent settings and temporary storage.
It checks real retention queries and the compiled cleanup entry point, including safe configuration failure.
It removes the container on pass or failure. Never substitute a development database for this suite.
The [coverage summary](../docs/planning/VALIDATION.md) explains what these results establish.

Other useful commands:

- npm.cmd run build: compile through Nest and copy assets.

- npm.cmd run start:prod: run the compiled application after building.

- npm.cmd run format: apply formatting; format:check verifies it.

- npm.cmd run test:blocklist:build: verify compiled blocklist assets and loading.

The backend pre-commit gate runs lint, unit tests and HTTP tests when backend paths are staged.
It does not run database tests or modify the Git index.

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
