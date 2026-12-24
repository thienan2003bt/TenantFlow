# PR plan: password reset

Branch: `feat/auth-password-reset`. Target: `dev`. Created: 6 December 2026.
Status: checkpoints 1–4 are complete for local implementation and reported core acceptance.
Current backend checks pass: 515 unit, 139 HTTP and 224 PostgreSQL cases, plus compiled retention smoke checks.
The developer reported passing real Mailpit reset acceptance on 12 December 2026. This is separate from agent-observed automated evidence.
Checkpoint 4 frontend implementation and automated checks pass; the developer reported passing frontend/Mailpit/reset/fresh-login acceptance on 12 December 2026.
All five checkpoints and local branch review are complete. [PR #15](https://github.com/thienan2003bt/TenantFlow/pull/15) merged into dev on 12 December 2026 (UTC).
Baseline: clean `dev` at `3af82dc`, after merged email verification PR #14.

## Purpose and ownership

Deliver forgotten-password recovery before moving from identity to tenant-owned APIs.
The [SRS](../requirements/TenantFlow-SRS.md#24-canonical-release-boundaries) includes reset and authenticated password change;
this branch implements reset only. Password change and public logout-all remain separate slices.
The [email verification plan](AUTH_EMAIL_VERIFICATION_PR_PLAN.md) records the preceding feature.

Maintain this explicitly requested plan while the branch is in progress; replace checkpoint status as evidence arrives.
At closeout, retain the PR link, outcome and limits. Keep implementation instruction batches in chat and executable cases in tests.
Use implementation first, followed by validation and regression coverage. No TDD or failing-test-first checkpoint is required.
The developer owns feature code, branch creation, migrations and browser/database acceptance unless separately authorized.

## Proposed branch contract

Confirmation, constrained persistence, public request admission and local mail delivery are implemented; frontend recovery and reset retention are implemented.
The implemented [confirmation contract](../requirements/BACKEND_REQUIREMENTS.md#password-reset-confirmation) is owned by backend requirements.
Reuse existing exact-password validation, blocklist, Argon2id, safe envelopes, CSRF, no-store and socket-IP throttling.

| API | Input and outcome |
| --- | --- |
| POST /auth/password-reset/request | Only `{ email }`; public, no SessionGuard. Generic 202/code 1002/data null after bounded admission. |
| POST /auth/password-reset/confirm | Only `{ token, password }`; public. 200/code 1001/data null after committed replacement. |

Request message: "If the account is eligible, password reset instructions will be sent."
Confirmation message: "Password reset. Sign in to continue."
Unknown, expired, consumed, invalidated and ineligible proof share safe 400/code 2001 behavior.
Malformed/extra fields fail validation. Existing transport and safe 429/500/503 error handling still applies.
Neither endpoint issues or renews a session cookie. Success requires ordinary login.

Eligible accounts are non-deleted active or pending_verification users with a local password credential.
Inactive, frozen and deleted accounts cannot recover through this route.
Reset preserves status, emailVerifiedAt and email spelling; it never activates or unfreezes an account.
Pending accounts still need the existing verification flow after recovery.

Generate 32 random bytes as canonical, unpadded base64url; store only a unique SHA-256 digest.
Use a separate PasswordResetToken / password_reset_token entity, never email-verification proof.
Store application UUID, user FK, canonical-email snapshot, digest, created/expires/consumed/invalidated timestamps.
Use timestamptz(3), finite timestamp constraints and restrictive user FK actions.
Consumption must occur inside the validity interval; invalidation may occur after expiry and is separate from consumption.
All queries reject consumed or invalidated proof even when retention has not run.

Tokens expire after 30 minutes of database time; expiry equality is invalid.
Issue at most once per 60 seconds and five times in the rolling hour per account, serialized by its user-row lock.
Count all issuance rows, including consumed/invalidated rows. Use created_at > now - one hour and an inclusive 60-second release.
Earlier links remain usable until expiry or a successful password replacement invalidates them.
Independent request/confirm socket-IP buckets each admit 10 attempts per 60 seconds, including DTO-invalid attempts.

## Request, delivery and proof handling

Normalize email using the existing identity policy. Never accept a recipient override, account ID or destination URL.
Admit every valid email through the same bounded in-process dispatcher before account lookup or SMTP work.
Use two active jobs and at most 20 waiting jobs per process; reject capacity exhaustion with generic safe 503.
Unknown, ineligible and quota-suppressed accounts receive the same HTTP response through the same admission path.
Do not await account-specific SMTP on the public request path: its duration/failure would reveal account eligibility.
Drain for up to thirty seconds on shutdown, then drop queued jobs; in-flight promises retain rejection handlers and are not forcibly cancelled.
Handle every task rejection with a static warning. SMTP closes in onApplicationShutdown after dispatcher module destruction.
Process termination can lose accepted work; 202 promises admission, not durable delivery. Users can request again.
A durable outbox/provider and distributed admission controls are deployment follow-ups, not prerequisites for local acceptance.

The background job locks/rechecks the user and credential, applies account quotas and inserts proof transactionally.
Commit before rendering/sending through existing MailerModule and HelpersModule.
Keep committed proof and quota after uncertain SMTP failure; never retry automatically or return proof in JSON/logs.
Successful reset also schedules a password-changed notice with no password or reset token.
Notice failure cannot undo a committed password replacement or turn it into a false HTTP failure.

Use server-owned FRONTEND_PASSWORD_RESET_URL, default http://localhost:3000/auth/reset-password.
Apply the existing destination policy: HTTPS or explicit HTTP loopback, no credentials/query/fragment in the base.
Append proof only as #token=...; never derive the base from Host, forwarded headers or client input.
Add reset HTML/text assets and a changed-password notice using the existing escaped rendering and asset-copy patterns.

Frontend /auth/forgot-password requests delivery and always shows the generic accepted state.
Frontend /auth/reset-password captures/removes fragment proof, including replacement links in an already mounted page, uses no-store/no-referrer, and changes nothing on GET/page load.
Submit only after explicit user action, with matching password/repeated-password fields; send only token/password to Nest.
Preserve exact passwords and code-point bounds; avoid HTML UTF-16 truncation.
No proof in browser storage, analytics, error reporting or logs. Clear proof after success/unmount and require fresh login.
Reset local caller state on success; other sessions must fail on their next authenticated API call.

## Confirmation and dependency flow

```text
POST confirm -> existing transport admission -> RateLimitGuard -> global DTO pipe -> AuthController
  -> PasswordResetService.confirm -> shape/blocklist checks -> Argon2id outside locks
  -> READ COMMITTED transaction
     -> digest lookup for candidate user -> lock/recheck user -> credential -> reset token
     -> sample database time after locks -> check current email/state/expiry
     -> consume proof + replace hash/passwordChangedAt + invalidate other reset links
     -> revoke every user session -> commit
  -> best-effort changed-password notice -> safe success envelope, no automatic login

POST request -> transport/guard/DTO -> controller -> bounded dispatcher -> generic 202
  -> background job -> PasswordResetService.request -> user/credential locks -> quotas/digest insert -> commit
  -> server-owned link -> templates/helpers -> bounded SMTP
```

User-first lock ordering matches login, verification and session resolution; reset then locks credential before proof.
Recheck state after lock waits. Concurrent reset confirmations must yield at most one successful replacement.
Concurrent login must either precede reset and be revoked or see the changed credential and fail/reverify.
Any consume/hash-update/invalidation/revocation/commit failure rolls back the complete replacement.
Future authenticated password changes must use the same user-first ordering and invalidate outstanding reset links.
Keep pure token/hash/date helpers as imports; AuthModule owns reset providers and imports the existing mail module.

## Checkpoints

### 1. Input contracts and constrained persistence

- [x] Add the confirmation DTO and canonical reset-token helper. Request input and lifetime configuration accompany issuance in checkpoint 3.
- [x] Add PasswordResetToken, quota lookup index, constraints and explicit entity registration.
- [x] Register the table, constraint and constraint-name migrations; preserve their applied history.
- [x] Include reset tokens in isolated fixture truncation; make older rollback checks target named migrations and assert actual constraint removal.
- [x] Pass offline checks and isolated migration apply/revert/reapply. Dedicated reset-token rejection cases also pass with checkpoint 2 validation.

The confirmation input, migration chain and reset-specific constraint rejection cases pass.
Complete recovery through email and frontend remains separate from this confirmation foundation.
No controller method/service stub should claim successful recovery. HTTP reset routes are still absent at this checkpoint.
Use the [migration guide](../../backend/src/database/migrations/README.md) for commands, target safety and registration.

### 2. Working transactional confirmation API

- [x] Implement public POST confirmation, endpoint policies/OpenAPI and safe response DTOs in the existing auth feature.
- [x] Reuse password policy/blocklist/hash; atomically consume, replace, invalidate sibling proof and revoke all sessions.
- [x] Add behavior/regression checks after implementation, including schema rejection, rollback, expiry, replay, lock waits and login/reset races.
- [x] Confirm real PostgreSQL behavior using isolated fixture-issued proof; never add a public/debug token-issuance route.

Done when one fixture proof changes the password once, all prior sessions fail, fresh login succeeds and replay fails.
Email issuance and frontend UX are not yet complete. No email-delivery success is claimed here.

### 3. Public request, local delivery and complete backend flow

- [x] Add the email-only request DTO and 30-minute token lifetime constant with issuance.

- [x] Add common bounded admission, background issuance, account limits, shutdown handling and generic public acceptance.
- [x] Add validated reset destination, escaped reset/notice assets and compiled asset checks; reuse MailerModule.
- [x] Deliver reset proof only after commit; attach the post-reset notice without jeopardizing committed success.
- [x] Validate unknown/ineligible/quota behavior, concurrency, bounded capacity, SMTP failure and safe logging after implementation.
- [x] Complete real Mailpit request-to-confirm acceptance (developer-reported, 12 December 2026); nonblocking admission also has automated coverage.

Done when a real local message enables recovery, old credentials/sessions fail and fresh login succeeds.
Record in-process crash-loss and delivery limits explicitly; no production durability is claimed.

### 4. Frontend recovery and integrated acceptance

- [x] Add forgot/reset screens, typed API methods, login navigation and safe generic/error/retry states.
- [x] Capture/scrub proof, require explicit submission and repeated-password matching, and clear stale caller state.
- [x] After implementation, validate frontend behavior and build: 192 frontend tests across 12 suites, typecheck, lint, formatting and compiled-route smoke pass.
- [x] Complete core real frontend/Mailpit/reset/fresh-login acceptance using the recovery screens (developer-reported, 12 December 2026).

Core frontend recovery and fresh login are developer-reported passed. Automated tests cover explicit submission and safe recovery states;
backend tests cover replay/session denial and pending-account preservation. Separate live browser edge-case results were not reported.

### 5. Retention and branch closeout

- [x] Add manual bounded cleanup: seven days after the earliest expiry/consumption/invalidation, at most 100 rows per invocation.
- [x] Preserve live proof and the full quota window; use shared database time, SKIP LOCKED and defensive delete predicates.
- [x] After implementation, validate rollback/concurrency, compiled cleanup success/safe failure and offline regressions.
- [x] Update requirements, backend operation guide and coverage summary with observed versus developer-reported evidence.
- [x] Review against dev and resolve the confirmed reset-page link-navigation defect; offline checks pass.
- [x] Publish against dev and retain this completed snapshot: [PR #15](https://github.com/thienan2003bt/TenantFlow/pull/15), merged.

Validity never depends on cleanup. Keep retained development data/volumes and applied migration history intact.
No scheduler or HTTP cleanup route is included. Publication/review/merge are developer actions.

## Current next action and sources

Password reset is merged, including the reset-page navigation repair at 2ece5e3. Continue with the [authenticated password-change plan](AUTH_PASSWORD_CHANGE_PR_PLAN.md).
The manual auth:password-reset:cleanup command invokes the compiled retention service in one bounded transaction.
Use Compose-managed PostgreSQL/Mailpit through the backend guide; keep implementation first and validate afterward.
The automated request-to-confirm lifecycle uses real isolated PostgreSQL and doubled SMTP.
On 12 December 2026 all 224 PostgreSQL cases and three compiled cleanup command checks passed against the disposable target;
its container/storage were removed without accessing the retained development database.
Database and browser/mailbox acceptance remain developer-run unless authorized for a specific agent run.
Backend and core frontend reset Mailpit acceptance are developer-reported; automated checks are agent-observed. Broader live browser edge cases remain separately unverified. See the [background-work guide](../architecture/AUTH_BACKGROUND_WORK.md) for dispatcher limits and future broker migration.

- [Nest validation](https://docs.nestjs.com/techniques/validation): DTO metadata, strict validation and Swagger mapped-type imports.
- [TypeORM generation](https://typeorm.io/docs/migrations/generating/) and [setup](https://typeorm.io/docs/migrations/setup/): migration generation and explicit registration.
- [TypeORM decorators](https://typeorm.io/docs/help/decorator-reference/): named constraints, indexes and columns.
- [OWASP recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html): generic acceptance, proof handling and session invalidation.
- [TypeORM issue 11714](https://github.com/typeorm/typeorm/issues/11714): supporting evidence for reviewing generated constraint SQL, not proof of an installed-version defect.

Installed packages inspected: Nest common 12.1.3 and TypeORM 1.1.2. No framework/package upgrade is required.
