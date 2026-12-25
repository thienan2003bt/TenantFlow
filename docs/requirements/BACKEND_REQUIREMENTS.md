# Backend requirements

This document defines the accepted backend contract, not a list of completed features. The [backend guide](../../backend/README.md) owns commands and the [coverage summary](../planning/VALIDATION.md) owns verification evidence.

The [basic profile contract](../v0.1.0/USER_PROFILE_SPEC.md) defines this v0.1.0 slice. GET and PATCH implement the revision-based contract with offline coverage; the coverage summary owns database evidence. The frontend remains planned.

## System boundaries

Use application-owned identity, Nest/Express, TypeORM repositories/Data Mapper and PostgreSQL. [ADR 0001](../architecture/decisions/0001-BACKEND-STACK-AND-SESSION-AUTH.md) owns the stack decision. The application-owned Next.js frontend uses Nest authentication and HttpOnly sessions; Stack Auth has been removed.

The [SRS](TenantFlow-SRS.md#24-canonical-release-boundaries) owns product scope and tenant rules. Global identity does not grant tenant access. Every tenant-owned read/write must check membership and permission, including child resources, joins, assignments and file access.

Root schemas.ts and enum.ts are design references, not a requirement to create every modeled table. Provisional field lengths and provider models do not become constraints without a consuming requirement. Use explicit UUIDs, foreign keys, tenant-aware uniqueness, soft deletion and retained history.

## API and integration boundaries

Validate input at the boundary and enforce durable invariants in services and the database. Return explicit JSON envelopes using the [shared response convention](../architecture/BACKEND_CONVENTIONS.md#inputs-and-responses). Never serialize secrets, hashes, unrestricted entities or internal relationships. Use HTTPS in production and keep credentials out of logs and browser-public configuration.

Lists require bounded pagination and tenant-aware queries. Audit records retain actor, tenant, target, action and time without credential contents. External clients require timeouts; state-changing retries require idempotency.

Provider webhooks require signature verification and delivery deduplication. Payments use the SRS test-mode provider design; never handle raw card data. File ownership/metadata belongs in PostgreSQL and binaries behind an authorized storage boundary. Queues, cache and live delivery are implementation choices, not prerequisites for basic domain behavior.
Hosting is not selected. Preserve the development PostgreSQL volume.

## Accepted initial session-auth contract

The first slice is registration, login, caller read and current-session logout. Email verification, password reset, authenticated password change and sign out everywhere follow the contracts below. The password policy below reflects the developer's accepted 24 November 2026 revision. These project rules are not a standards-compliance claim.

### Email

Use one global account per canonical email, including soft-deleted accounts.
Trim outer whitespace, preserve the trimmed spelling for display and lowercase the whole address for identity.
Preserve dots and plus tags. Lowercasing the local part is a deliberate product policy.

Accept ASCII mailbox addresses up to 254 characters, with a local part up to 64 and a dotted DNS domain.
Reject display names, quoted local parts, IP literals and Unicode mailbox input.
ASCII punycode domains are allowed. Registration and login use the same identity rule.

### Password and blocklist

Require 8-128 Unicode code points, at least one lowercase ASCII letter, uppercase ASCII letter,
ASCII digit and a symbol recognized by the installed isStrongPassword validator; ASCII space counts as a symbol.
Preserve the exact string without trimming, normalization or truncation.
Reject unpaired UTF-16 surrogates and enforce code-point bounds before hashing.

The validator's UTF-16 length check does not replace the explicit maximum and Unicode safeguards.
Use maintained Argon2id; the current implementation uses 64 MiB, two iterations and parallelism one.
Deployment parameters require measurement on the actual runtime.

Registration and password replacement compare the complete password against a checksum-pinned local blocklist.
Keep source commit, SHA-256, license and maintained additions with the assets; review the snapshot monthly.
Missing or corrupt data is an operational failure, not an empty list.
Do not apply this blocklist to login or send raw passwords to third parties.
The common-password snapshot is not comprehensive breach screening.

### Registration and account states

Create the user and credential atomically, with pending_verification status and no automatic session.
Validate and blocklist-check duplicate requests too, and hash before opening the transaction.
Valid new/duplicate input receives the same generic 202 without IDs, credentials or email-delivery claims.
Duplicates must not change existing credentials. Database uniqueness resolves concurrent identity conflicts.
Only newly created accounts attempt initial verification after the user/credential transaction commits.
Duplicates, including pending accounts, send no email; existing pending users use login and authenticated resend.
Initial delivery reuses the existing account issuance limits. Known verification persistence/SMTP failures after account commit
preserve generic 202 and committed state; emit only a fixed safe operational warning, without dependency details.
Account-creation database failures retain their existing error contract. Unexpected failures reach the safe global filter.

Statuses are active, inactive, pending_verification, frozen and deleted.
Correct credentials may establish a restricted pending-verification session for caller read/logout.
Only active accounts are eligible for normal business access, subject to authorization.
Inactive, frozen and deleted accounts cannot authenticate; subsequent requests reflect current eligibility.
Deletion is terminal in this slice.

### Session credentials and lifetime

Generate 32 cryptographically random bytes and encode unpadded base64url: 43 characters.
Persist only the SHA-256 digest of that ASCII credential as 64 lowercase hexadecimal characters.
Reject malformed credentials before lookup. Each successful login creates a new session; multiple devices are allowed.

Use a 30-minute idle limit and 24-hour absolute limit, measured from creation with database time.
A session is invalid at equality with either deadline.
A successful guarded resolution conditionally advances activity and idle expiry to
min(database time + 30 minutes, absolute expiry), preserving monotonic timestamps and the same credential.
Refresh the cookie only for the remaining valid lifetime; never extend the absolute deadline.

Resolution checks digest, expiry, revocation and account eligibility.
Expired/revoked rows must not be renewed or recreated.
Login locks/rechecks the user row; eligibility changes use a consistent lock order and revoke sessions atomically.
Reactivation must not revive revoked sessions. Authentication alone grants no tenant permissions.

Revoke before clearing the current cookie. Missing/already invalid logout is idempotent 204.
Persistence failure must not be reported as successful logout.
Clear malformed/missing/invalid cookie credentials using the same cookie scope.
A response already in flight cannot make a revoked database session valid again.

### Sign out everywhere

POST /auth/logout-all requires SessionGuard and an omitted body or {}. Reject every supplied field; use only the resolved caller's user/session IDs.
Allow non-deleted active and pending_verification accounts. In READ COMMITTED, lock user then requesting session and sample database time after locks.
Recheck current eligibility, session ownership, revocation, creation time and both deadlines; expiry equality is invalid. Revoke every unrevoked account session atomically.
Success is an empty 204; clear the requesting cookie after commit. Other devices lose access on their next request; fresh login remains possible.
Preserve credentials, account state and verification/reset proof. No new session or email is issued; rollback preserves the batch.
Missing/invalid/stale authorization returns 401/code 2003 and clears its cookie; replay is 401. Current-session logout remains idempotent 204.
Safe 500/503 responses preserve otherwise valid cookies. SessionGuard can renew before a subsequent operation fails.
Reuse CSRF/transport/no-store and an independent socket-IP bucket of ten admitted attempts per sixty seconds, including auth denials.
Empty-body rejection precedes guards. Serialize login/renewal through the shared user-first lock order; a later fresh login is valid.

### Session retention

Retain invalid sessions for seven days after the earliest idle expiry, absolute expiry or revocation.
Cleanup is bounded and rechecks eligibility; deletion of old rows does not enforce live session validity.

### Browser and HTTP behavior

Local frontend origin is http://localhost:3000; browser API URL is http://localhost:14400.
Listen explicitly on 127.0.0.1 with local PORT=14400 and proxy trust disabled.
Grant credentialed CORS only to that exact frontend origin.

Use Nest 12.1+ native CSRF protection with that trusted origin and no auth exclusions.
Preserve its Fetch Metadata/Origin algorithm, including same-origin/none, matching authority fallback,
requests with neither browser header and safe GET/HEAD/OPTIONS methods. No CSRF-token route is needed.
CORS and SameSite do not replace CSRF checks.

Production uses one HTTPS browser origin with external /api proxy routing.
Nest routes remain /auth/... with no global prefix. Verify trusted proxy/Host forwarding before deployment.
Safe methods do not perform user-requested state changes; authenticated reads may perform explicit idle renewal.
Assembled HTTP tests use the same bootstrap protections as the application.

Register/login require application/json objects with only email/password strings. Reject unknown fields, bodies over 16 KiB and non-identity content encoding. Current-session and account-wide logout accept an omitted body or empty JSON object. Auth responses use Cache-Control: no-store.

Count admitted attempts after security/body parsing and before DTO validation, hashing or database work.
Registration allows five per direct socket IP per 3,600 seconds; login allows ten per 60 seconds.
DTO-invalid/failed-credential attempts count. Key by route and socket IP; return 429 with Retry-After.
Use single-process memory locally. Shared limits and trusted proxies need a deployment-specific design.

### Cookies and response contracts

Production cookie: __Host-tenantflow_session, HttpOnly, Secure, SameSite=Lax, Path=/, no Domain.
Local cookie: tenantflow_session_dev, HttpOnly, SameSite=Lax, Path=/, host-only, Secure disabled.
Max-Age is whole seconds rounded down from remaining min(idle, absolute) validity.
Clearing uses the same name/path/domain scope.

JSON responses use { code, message, data, meta? }, with stable numeric application codes distinct from HTTP status. POST /auth/register returns HTTP 202 with code 1002, the generic acceptance message and data: null. POST /auth/login returns HTTP 200, code 1001, message "OK" and a cookie when session issuance is implemented. GET /auth/me returns the same success envelope for a valid session. Login/me data contains only { user: { id, email, status, emailVerified } }, using stored display email and verification state. POST /auth/logout returns HTTP 204 without a body. POST /auth/logout-all uses the same success shape and requires authentication.

Errors use the same envelope with data: null and fixed safe messages. Optional meta.retryAfterSeconds accompanies 429.
The shared convention owns numeric assignments; these semantic names describe each HTTP outcome:

- 400 INVALID_INPUT.
- 401 INVALID_CREDENTIALS for login, AUTH_REQUIRED for session resolution.
- 403 CSRF_REJECTED.
- 413 PAYLOAD_TOO_LARGE; 415 UNSUPPORTED_MEDIA_TYPE.
- 429 RATE_LIMITED; expose Retry-After to the allowed browser origin.
- 503 SERVICE_UNAVAILABLE for recognized persistence unavailability.
- 500 INTERNAL_ERROR for unexpected faults.

Login verifies either the stored hash or a maintained dummy hash for an unknown account.
Return generic credential/eligibility denial without promising identical timing.
Input, throttling and persistence failures remain distinguishable.

### Email verification confirmation

POST /auth/email-verification/confirm accepts only a token string in a JSON object, without requiring a session.
Use canonical base64url encoding of 32 random bytes; preserve the exact 43-character token and store only its SHA-256 digest.
Admit ten attempts per socket IP per minute before DTO validation, using an independent route bucket.
Existing CSRF, media/body limits, no-store and safe response conventions apply.

Lock the user before its token and sample database time after both locks. Accept only an unconsumed token with created_at <= database time < expires_at whose email snapshot matches the current account. Only pending, unverified, non-deleted accounts can activate. Consumption, activation and revocation of all prior sessions commit atomically; failure rolls everything back. Success is HTTP 200/code 1001 with data: null and no session issuance. The user signs in again. Invalid, expired, consumed or ineligible proof returns the same HTTP 400/code 2001. Token issuance and email delivery are separate from this confirmation boundary.

EmailVerificationToken / email_verification_token stores application UUID id, user_id, canonical email snapshot,
unique lowercase hexadecimal token_digest, created_at, expires_at and nullable consumed_at.
Use timestamptz(3), finite instants, created_at < expires_at, and consumption within [created_at, expires_at).
The user foreign key restricts deletion/update; digest selection is opt-in. Preserve the existing singular table name.
Applied migration history is immutable; subsequent constraints use a new forward migration.

### Email verification requests

POST /auth/email-verification/request requires a valid session and accepts no body or an empty JSON object.
Use the caller's server-resolved user ID and stored recipient; never accept an email/user ID from the body.
Recheck pending/unverified/non-deleted state under the same user-first lock used by confirmation.
Allow ten admitted attempts per socket IP per minute and enforce durable per-account limits after locking:
at least 60 seconds between issuances and at most five issuances where created_at > database time minus one hour.
Use the newest issuance for cooldown; exact equality releases the respective limit.

Generate fresh 32-byte proof and store its digest, current email snapshot and one-hour database deadline atomically.
Deliver only after commit, with a ten-second SMTP deadline. The development/test adapter targets loopback Mailpit.
Successful/unnecessary/suppressed requests share HTTP 202/code 1002 and data: null; this does not promise inbox delivery.
Delivery failure is HTTP 503/code 3002. Retain committed proof and quota after uncertain SMTP failure; do not retry automatically.
Older links remain valid until expiry or activation. Original CC0 HTML/text assets provide a button and plain-text link.
Use the server-owned FRONTEND_VERIFICATION_URL, never a request-provided destination or Host header.
Require absolute HTTPS, or loopback HTTP, without credentials/query/fragment; append proof as #token=... .
The HTML shows friendly expiry guidance rather than raw proof or an ISO timestamp. The link remains sensitive.
The frontend removes the fragment before requests, uses no-store/no-referrer and confirms through explicit-user-action POST.
GET navigation/page loading must not consume proof. Nest remains the only identity authority.
Registration reuses this issuance policy for newly created accounts. Authenticated resend retains safe 503 delivery errors;
registration handles known post-creation verification failures as generic acceptance. Neither operation activates an account.

### Verification and reset-token retention

Verification-token cleanup uses expiry or consumption; reset-token cleanup uses expiry, consumption or invalidation, whichever came first.
Each developer-invoked command deletes at most 100 tokens per transaction after seven days, using PostgreSQL time; exact equality qualifies.
Preserve live/recently invalid proof and the complete rolling-hour issuance history. Select IDs with SKIP LOCKED and recheck eligibility
when deleting through the same transaction manager. Rollback restores rows; users, credentials, sessions and other token types remain unchanged.
Cleanup is independent of proof validity and is not triggered by HTTP or a scheduler.

### Password reset confirmation

POST /auth/password-reset/confirm is public and accepts only token/password string fields in a JSON object.
Use the exact replacement-password policy and local blocklist; hash before acquiring database locks.
Reset proof is canonical unpadded base64url for 32 random bytes; only its SHA-256 digest is persisted.
Lock user, credential and token in that order, then sample PostgreSQL time. Reject unknown, consumed, invalidated, future-created, expired or wrong-email proof; expiry equality is invalid.
Only non-deleted active or pending_verification accounts with a local credential may recover.

Atomically consume proof, replace the credential/passwordChangedAt, invalidate every unused sibling reset link and revoke all sessions.
Use the transaction manager for every write; failure including commit rolls back all effects. Keep lifecycle timestamps monotonic. Sibling invalidation may follow expiry and must not predate creation.
Preserve account status and emailVerifiedAt. Reset does not activate, unfreeze or automatically sign in an account.

Success is HTTP 200/code 1001, message "Password reset. Sign in to continue.", data null and no Set-Cookie.
Invalid input/proof uses safe 400/code 2001 with "Invalid password reset input or link."; retain safe 500/503 mapping.
The independent socket-IP bucket admits ten attempts per 60 seconds, including DTO-invalid attempts.
Existing JSON/body limits, CSRF, no-store and readable Retry-After rules apply. Never return or log proof/password/hash.
After commit, schedule a proof-free changed-password notice. Admission/delivery failure preserves reset success.
Frontend recovery and manual reset-token retention are implemented; validation evidence is recorded in the coverage summary.

### Password reset requests

POST /auth/password-reset/request is public and accepts only email, using the existing canonical-email policy.
Return 202/code 1002/data null with "If the account is eligible, password reset instructions will be sent."
Admit before account lookup/SMTP through the bounded [dispatcher](../architecture/AUTH_BACKGROUND_WORK.md); full/closing admission returns safe 503.
Unknown, ineligible, missing-credential and quota-suppressed requests share generic acceptance; no cookie is issued or renewed.
Lock/recheck user then credential, sample database time, and issue only for non-deleted active/pending accounts.
Use thirty-minute proof, a sixty-second account cooldown and five issuances where created_at > now - one hour, counting all rows.
Exactly sixty seconds permits issuance. Commit before SMTP; uncertain delivery failure retains proof/quota without automatic retry.
Use stored recipient and server-owned FRONTEND_PASSWORD_RESET_URL, HTTPS or explicit loopback HTTP, without base query/fragment.
Append proof only as #token=... . GET navigation never changes a password. The request has its own ten-attempt/minute socket-IP bucket.
Existing strict JSON, CSRF, no-store, safe errors and readable Retry-After apply. Real inbox delivery is not promised by acceptance.

### Authenticated password change

POST /auth/password/change accepts only currentPassword/newPassword and requires a session for a non-deleted active/pending local account.
Preserve exact passwords and shared structural bounds. Blocklist only the replacement and reject equality with the current password.
Verify the current hash and hash its replacement outside locks. In READ COMMITTED, lock user, credential and requesting session in that order.
Sample database time after locks; reject revoked, future-created or expired authentication, including expiry equality. Recheck the verified hash and credential creation/change timestamps.
Atomically replace password/passwordChangedAt, invalidate every unused reset token and revoke all sessions. Preserve account/email/verification state and credential creation time; rollback restores all writes.

Success is 200/code 1001/data null, "Password changed. Sign in to continue." Clear the cookie after commit and require ordinary login.
Invalid input/current proof is 400/code 2001, "Invalid password change input or current password." Preserve valid authentication; genuine authentication loss is 401/code 2003 and clears its cookie.
Operational failures preserve the cookie and use safe 500/503 mapping. The guard may renew a session before a later validation failure.
Reuse JSON/CSRF/no-store protections and an independent socket-IP bucket of ten attempts per sixty seconds, counting invalid DTOs.

After commit, admit the existing proof-free notice through the bounded dispatcher. Notification failure cannot undo or falsely fail committed replacement.
Accept user/session identity only from the resolved caller. Never expose passwords/hashes/cookies/proof in JSON, logs or browser persistence. Reuse existing entities without migrations.
The frontend account form sends only current/new passwords after local confirmation matching; success/401 clear caller state, while 400 preserves it. See the [branch plan](../v0.1.0/AUTH_PASSWORD_CHANGE_PR_PLAN.md) for acceptance status.

### Minimal auth persistence mapping

Use explicit snake_case names and timestamptz(3) instants. Columns are NOT NULL unless stated otherwise.
Core auth tables are global and contain no tenant IDs, roles, profile fields or provider credentials; profile data has its own table. Generate User/Session UUID v4 values in the application; no database UUID extension is needed.

User / users:

- id uuid primary key; email varchar(254); email_canonical varchar(254), COLLATE C, unconditionally unique.
- status varchar(32), default pending_verification, checked against the five exact status strings.
- email_verified_at and deleted_at nullable; created_at/updated_at default CURRENT_TIMESTAMP(3).
- Active requires verification; pending_verification requires no verification timestamp.
- Deleted status is equivalent to a non-null deleted_at; other ineligible states may retain verification.
- Stored email is trimmed printable ASCII and nonempty; canonical email equals lower(email COLLATE C).

PasswordCredential / password_credentials:

- user_id uuid is both primary key and foreign key to users.id.
- password_hash is nonempty text containing the full encoded Argon2 hash, excluded from default ORM selection.
- created_at defaults to CURRENT_TIMESTAMP(3); password_changed_at is nullable until first replacement.

Session / sessions:

- id uuid primary key; user_id uuid foreign key; credential_digest varchar(64) unconditionally unique.
- credential_digest is exactly 64 lowercase hexadecimal characters and excluded from default ORM selection.
- created_at defaults to CURRENT_TIMESTAMP(3); last_seen_at, idle_expires_at and absolute_expires_at are explicit.
- revoked_at is nullable. Initial activity equals creation; initial deadlines are creation + 30 minutes/+24 hours.
- Check created_at <= last_seen_at < idle_expires_at <= absolute_expires_at.
- Check revoked_at is null or >= created_at, and all stored session lifecycle instants are finite.
- Index user_id for account-wide revocation. Do not add speculative cleanup indexes.

PasswordResetToken / password_reset_token:

- Application UUID id; user_id FK; canonical-email snapshot; unique lowercase SHA-256 token_digest excluded from default selection.
- created_at/expires_at and nullable consumed_at/invalidated_at are finite timestamptz(3); creation precedes expiry.
- Consumption is within the validity interval. Invalidation is at/after creation and mutually exclusive with consumption.
- Index user_id/created_at for issuance limits. Rejection works independently of cleanup.

All user foreign keys use ON DELETE RESTRICT and ON UPDATE RESTRICT.
Disable relation cascades, eager/lazy relation loading and automatic orphan deletion. Credential uniqueness establishes at most one row; the registration transaction establishes both local records.

Services maintain update/activity/revocation/password-change timestamps explicitly.
Serialize exposed instants as UTC ISO 8601 and use one consistent database time per lifecycle operation.
Database creation defaults do not maintain later updates. Never use now()-dependent CHECK constraints for validity.

Runtime and CLI register the same explicit entities and migrations. Keep synchronize and migrationsRun false; review SQL and verify migrations in isolation before applying to retained data. See the [migration guide](../../backend/src/database/migrations/README.md) and [PostgreSQL constraints](https://www.postgresql.org/docs/17/ddl-constraints.html).
