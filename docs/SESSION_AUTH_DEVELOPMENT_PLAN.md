# Session authentication overview

The backend owns local accounts and credentials. The application-owned Next.js account UI uses Nest directly.
The old template/provider integration was removed. Frontend unit/build checks pass; integrated acceptance is developer-reported passed.
This page explains the current structure. The explicitly requested [PR plan](v0.1.0/AUTH_LOGIN_SESSIONS_PR_PLAN.md) tracks the login/session work.

## Current behavior

Registration is implemented and covered by automated HTTP and PostgreSQL tests.
It creates a pending account, preserves credentials on duplicate input and creates no session.
New accounts attempt initial verification after commit; duplicates send no email. Known post-creation verification failures
preserve generic acceptance, with authenticated resend available after login.
The developer has reported passing the six-request browser registration sequence.

The login route looks up canonical email, verifies the stored password and allows only active/pending accounts.
Unknown accounts and missing credentials execute dummy verification before generic denial.
After verification, one transaction locks/rechecks the user and credential and inserts a digest-only session.
The cookie is written after commit; JSON contains only current caller fields in data.user.
The route allows ten attempts per socket IP per minute. GET /auth/me resolves the cookie and returns current caller data.
Resolution locks user then session, checks eligibility/revocation/deadlines and renews idle expiry without extending absolute expiry.
Invalid credentials clear the cookie; operational failures preserve it. Logout revokes the current session before clearing its cookie.
Internal eligibility changes revoke all sessions atomically. Checkpoints 1–5 are complete for local implementation and acceptance.
The compiled backend passed real browser and Swagger login/me/logout checks against disposable PostgreSQL.
Retention cleanup deletes at most 100 eligible sessions per developer invocation after seven days of invalidity.
It skips locked rows and rechecks eligibility within the same transaction; authentication does not depend on cleanup.
Publication and merge remain developer actions. Production readiness is separate from local acceptance.
The accepted behavior is defined in the
[auth contract](requirements/BACKEND_REQUIREMENTS.md#accepted-initial-session-auth-contract).

## Request path

Shared HTTP setup applies CORS, native CSRF and body checks.
One RateLimitGuard reads route-specific count/window metadata before the global pipe constructs a credential DTO.
RegisterDto and LoginDto inherit shared input validation; their OpenAPI descriptions retain the blocklist distinction.
AuthService coordinates registration, login, current/account-wide logout and internal eligibility changes with shared injected dependencies.
SessionService owns creation, resolution, revocation and bounded retention cleanup through the supplied transaction manager.
The developer-invoked cleanup script uses the shared DataSource; its command lives in the backend guide.
getDatabaseTimestamp samples PostgreSQL time through the transaction manager.
Shared getLatestDate and createSha256Digest utilities live under backend/src/utils/.
SessionGuard attaches a typed caller; SessionCookieService owns reading, issuance and clearing.
mapAuthUser and getAuthErrorDefinition share public user mapping and error selection across consumers.
Registration checks the blocklist, hashes the exact password and writes both records in one transaction.
A shared success factory and global error filter return { code, message, data, meta? } envelopes.
Numeric application codes are independent of HTTP status; errors use data: null and omit private causes.

The auth controller and service remain at backend/src/auth/. DTOs, entities and password code are grouped beneath it.
auth-endpoint.ts selects auth policies; its documentation helper owns auth-specific request bodies.
http/api-endpoint.documentation.ts shares status, cookie/security, success/error and rate-limit metadata with the profile feature.
The API policy registry also drives safe runtime auth/profile error selection.
Database suites live under backend/test/database/, with fixtures and transaction controls in its support/ folder.
HTTP suites live under backend/test/http/; unit tests remain beside their source files.
Shared transport, rate limiting and error responses are in backend/src/http/; global validation is in backend/src/validation/.

## Email verification

The [email verification branch plan](v0.1.0/AUTH_EMAIL_VERIFICATION_PR_PLAN.md) tracks the current checkpoints.
Request/resend passes transport checks, rate limit, SessionGuard and controller before EmailVerificationService.
It locks/rechecks the caller, enforces quota, inserts digest-only proof and commits before building a frontend link.
MailerModule renders through HelpersModule and awaits bounded SMTP delivery; the shared filter maps failures safely.
Public confirmation validates proof and atomically consumes it, activates the pending user and revokes prior sessions.
The frontend captures/scrubs replacement links in an already mounted page and cancels stale confirmation/resend state before explicit submission.
Registration reuses this issuance flow only for newly created accounts. Checkpoint 3 PostgreSQL and real SMTP acceptance
passed as developer-reported. Checkpoint 4 implements register/login/verification/resend/account/logout UI;
the developer reports the real frontend/Nest/Mailpit lifecycle passed, including old-session denial and fresh login.
EmailVerificationTokenRetentionService deletes at most 100 token rows invalid for seven days per manual invocation.
Its script uses the shared DataSource, a caller-owned transaction and PostgreSQL time; it never starts the HTTP application.
Expiry/consumption validation works independently of cleanup. See the coverage summary for current retention evidence.

## Password reset confirmation

The [password reset plan](v0.1.0/AUTH_PASSWORD_RESET_PR_PLAN.md) tracks checkpoints 1–5; confirmation checkpoints 1–2 are complete.
Public POST confirmation passes the existing transport, rate guard and strict DTO validation to PasswordResetService.
It applies the blocklist and hashes outside locks, then locks user/credential/reset proof and samples PostgreSQL time.
Consumption, password replacement, sibling-link invalidation and all-session revocation share one transaction.
Success preserves account/verification state and requires normal login; replayed, expired or ineligible proof is rejected.
Public request admission now defers lookup/issuance/delivery through a bounded in-process dispatcher.
Issuance commits digest-only proof before SMTP and enforces database-backed cooldown/quota. Reset success schedules a proof-free notice.
The [background-work guide](architecture/AUTH_BACKGROUND_WORK.md) owns shutdown, crash-loss limits and future broker integration.
Unit/HTTP and isolated PostgreSQL evidence remain separate from developer-reported real Mailpit acceptance, passed on 12 December 2026.

The frontend implements public forgot/reset screens, fragment capture/scrubbing and explicit matching-password submission.
Reset proof stays in memory and remains available after ambiguous 400 responses so a corrected password can be retried.
Frontend automated checks pass; the developer reported core frontend/Mailpit/reset/fresh-login acceptance passed on 12 December 2026.
Separate live browser edge cases were not reported. Manual reset-token retention is implemented and validated; local Compose manages PostgreSQL and Mailpit together.
The cleanup script constructs PasswordResetTokenRetentionService and supplies one transaction; each invocation deletes at most 100 rows
seven days after their earliest expiry, consumption or invalidation. Existing proof rejection works independently of cleanup.

## Authenticated password change

POST /auth/password/change uses SessionGuard and current-password proof, with hashing outside row locks.
PasswordChangeService rechecks user, credential and requesting session after locks, then replaces the password,
invalidates unused reset links and revokes every session in one transaction. Success clears the cookie and requires fresh login.
Wrong current proof preserves authentication; authorization lost during password work returns 401 and clears the stale cookie.
The existing dispatcher/mail service schedules the proof-free notice after commit. The account form submits only current/new passwords,
clears sensitive fields and caller state appropriately, and shares admission/cooldown handling with logout.
Backend/frontend checks and disposable PostgreSQL pass. Live change/fresh-login acceptance is developer-reported passed;
real changed-password notice delivery was not independently observed, and the task-owned frontend has been stopped.
See the [contract](requirements/BACKEND_REQUIREMENTS.md#authenticated-password-change) and [branch plan](v0.1.0/AUTH_PASSWORD_CHANGE_PR_PLAN.md).

## Sign out everywhere

POST /auth/logout-all passes shared empty-body/transport admission, RateLimitGuard and SessionGuard to AuthService.logoutAll.
Its READ COMMITTED transaction locks user then requesting session, samples database time after waits and rechecks current authorization.
SessionService.revokeAllForUser writes through that manager. Commit precedes cookie clearing and empty 204; stale authorization is 401.
Login and renewal share the user-first lock order. A login after revocation can create a fresh session; existing sessions cannot revive.
The account action shares request/cooldown controls with current logout and password change and clears identity only on success or 401.
See the [accepted contract](requirements/BACKEND_REQUIREMENTS.md#sign-out-everywhere) and
[coverage summary](planning/VALIDATION.md#sign-out-everywhere) for behavior and actual verification limits.

## Profile updates

GET/PATCH /profile reuse session authentication and the shared API policy/response layer. ProfileService rechecks account/session state
under the same user-first lock order, then reads or conditionally writes the profile in one transaction.
PATCH takes expectedRevision plus editable fields. Stale revisions return safe 409/code 2009; omitted fields are retained, explicit empty/null values clear,
and canonical no-ops preserve revision/timestamps. The operation leaves credentials, sessions and verification/reset proof valid.
The registry selects policies by path and method; trusted PATCH preflight, JSON/body admission and distinct quotas use the shared HTTP setup.
See the [profile specification](v0.1.0/USER_PROFILE_SPEC.md) and [coverage summary](planning/VALIDATION.md#basic-profile-read).

## Reading order

Use the [backend guide](../backend/README.md) to run or test the application.
Use the [coverage summary](planning/VALIDATION.md) to understand what has been checked.
The [persistence mapping](requirements/BACKEND_REQUIREMENTS.md#minimal-auth-persistence-mapping)
defines stored fields and invariants.

Development-only Swagger UI describes the implemented routes and supports requests through the same protections.
See the [backend guide](../backend/README.md#swagger-ui) for usage.
