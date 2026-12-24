# PR plan: authenticated password change

Branch: `feat/auth-password-change`. Target: `dev`. Created: 24 December 2026.
Status: backend API, repairs and offline verification are complete; disposable PostgreSQL verification is prepared and pending. Frontend and closeout remain open.
Predecessor: [password reset](AUTH_PASSWORD_RESET_PR_PLAN.md), merged in [PR #15](https://github.com/thienan2003bt/TenantFlow/pull/15).
The developer created feat/auth-password-change from merged dev; changes remain unpublished.

## Purpose and ownership

Let a signed-in local account replace its password after proving its current password.
This is the next identity slice in the [roadmap](../planning/ROADMAP.md), before tenant-owned business APIs.
The [SRS](../requirements/TenantFlow-SRS.md#24-canonical-release-boundaries) owns release boundaries.
Existing [backend requirements](../requirements/BACKEND_REQUIREMENTS.md) own shared password/session rules.
The API below is implemented. The [accepted contract](../requirements/BACKEND_REQUIREMENTS.md#authenticated-password-change) owns its rules; the coverage summary owns observed evidence.

The developer implements feature code; the agent maintains documentation and adds tests after implementation.
Use implementation first, then tests and verification. No TDD is required.
Keep file-by-file code instruction batches in chat. Maintain this requested plan as a checkpoint summary, not a task diary.
Database/browser acceptance needs explicit authorization for each agent run; Git/publication remain developer actions.

## Branch contract

| API | Input and outcome |
| --- | --- |
| POST /auth/password/change | Only { currentPassword, newPassword }; requires SessionGuard and existing CSRF admission. |
| Success | 200/code 1001/data null; message: "Password changed. Sign in to continue." |
| Invalid input/current password | 400/code 2001; "Invalid password change input or current password." |
| Missing, expired, revoked or ineligible authentication | 401/code 2003 through the existing AUTH_REQUIRED_RESPONSE. |

Use the server-resolved caller's user/session IDs; never accept a target ID, email or session ID in the body.
Non-deleted active and pending_verification accounts with local credentials are eligible.
Preserve account status, email, email verification and credential creation time.
Passwords stay exact, with the existing Unicode/complexity bounds; never trim or normalize either input.
Check only the proposed password against the existing blocklist. A matching current password remains usable for reauthentication.
Reject a replacement equal to the current password. Repeated-password matching belongs to the frontend only.
Keep the existing safe transport limits, no-store headers and error envelopes.
Use an independent socket-IP rate bucket: ten attempts per sixty seconds, including invalid DTOs.
Wrong-current-password failures preserve authentication; do not report them as 401 or clear the session cookie.

A committed change atomically updates the hash/passwordChangedAt, invalidates all unused reset proof and revokes every session.
Clear the requesting browser cookie after commit. Do not issue a replacement session; require normal login.
If the transaction detects authentication lost after the guard, return 401 and clear that stale cookie.
Persistence or validation failures must not clear an otherwise valid cookie or partially change credentials/proof/sessions.
The existing guard may renew the session before a later validation failure; this does not authorize a password change.
Schedule the existing password-changed notice after commit through the bounded auth dispatcher.
Reuse PasswordResetMailService.sendChanged initially; notification rejection/failure must not undo or falsely fail a committed change.
No password, hash, raw cookie or proof belongs in JSON, logs, browser persistence or telemetry.

## Request and transaction flow

```text
POST /auth/password/change
  -> existing transport/CSRF -> controller RateLimitGuard -> route SessionGuard
  -> strict DTO validation -> AuthController -> PasswordChangeService
  -> parse exact passwords -> replacement blocklist -> load credential snapshot
  -> verify current password and hash replacement outside database locks
  -> READ COMMITTED transaction, using only its supplied manager
     -> lock/recheck user -> credential -> requesting session
     -> sample database time after lock waits; recheck session validity
     -> compare credential hash/creation/change timestamps with verified snapshot
     -> update password -> invalidate unused reset tokens -> revoke all sessions
     -> commit
  -> best-effort notice admission -> clear cookie -> safe 200
```

SessionGuard's earlier resolution is insufficient authorization after asynchronous password work.
Logout, reset, state changes and another password change can invalidate that authorization before the transaction starts.
Use user-first lock ordering shared with existing account/session operations; recheck after waiting for locks.
Reject expiry equality; the session must belong to the caller's user and remain unrevoked.
Compare the credential snapshot without running Argon2 under row locks; reject stale verification.
Use the existing database clock/date helpers and SessionService.revokeAllForUser with the transaction manager.
Reuse User, PasswordCredential, Session and PasswordResetToken. No schema change, migration or new cleanup command is needed.
Leave reset/verification token consumption and their existing retention jobs unchanged.

## Checkpoints

### 1. Working backend API and verification

- [x] Add the strict DTO, endpoint policy/response schema and guarded controller method in the existing auth module.
- [x] Implement current-password verification and transactional replacement with fresh session/credential checks.
- [x] Register the service; reuse postcommit notices and clear cookies only for success or actual authentication loss.
- [x] After implementation, add unit/HTTP coverage and adapt existing controller/module test doubles.
- [ ] Verify atomic rollback, lock waits, expiry boundaries and logout/reset/login/two-change races against disposable PostgreSQL.
- [x] Run backend offline checks; record actual database results separately from unexecuted commands.

Done when correct current proof changes the password once, all old sessions/reset links fail, and fresh login succeeds.
Wrong current proof and failed persistence must preserve the old password and valid sessions/reset links.
Concurrent requests cannot reuse stale password verification or a session revoked during password work.
Offline verification passed on 24 December 2026: 534 unit, 168 HTTP, 39 tooling and seven hook checks, plus typecheck/lint/format/build/assets.
PostgreSQL lifecycle, rollback and concurrency suites are prepared but not yet run. Checkpoint 1 remains open until that evidence exists.

### 2. Frontend account flow and local acceptance

- [ ] Add a password-change form within the existing account page, a typed API method and current/new/repeated-password fields.
- [ ] Preserve exact passwords and code-point limits; send only currentPassword/newPassword on explicit submission.
- [ ] Distinguish recoverable 400/429/503 errors from 401; prevent duplicate submits and clear sensitive field state.
- [ ] On success, clear local caller state and direct to login with a safe success message; require fresh login.
- [ ] After implementation, add frontend regression coverage and pass frontend checks/build.
- [ ] Confirm signed-in change, old-session rejection, fresh login and the notice through Compose-managed Mailpit.

Use existing Compose postgres/mailpit services; do not add a separate parallel Mailpit process.
Core browser/mailbox results remain developer-reported unless a specific agent acceptance run is authorized.

### 3. Review and closeout

- [ ] Review the complete branch against dev and repair confirmed findings, with regression tests afterward.
- [ ] Update canonical requirements, operation guides and coverage summary to match implemented behavior and observed evidence.
- [ ] Pass applicable backend/frontend checks and record explicit database/browser/CI limits.
- [ ] Prepare copyable PR title/body; the developer publishes/merges and records the PR link here.

Done when the API and frontend work together, regression evidence supports the contract and review findings are resolved.
Tenant APIs follow only after this identity slice closes; public logout-all and durable mail infrastructure remain separate work.

## Sources and limits

- [OWASP authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html): current-password proof for sensitive account changes.
- [Nest request lifecycle](https://docs.nestjs.com/faq/request-lifecycle): controller guards precede route guards and DTO pipes.
- [Nest guard-order discussion #1567](https://github.com/nestjs/docs.nestjs.com/issues/1567): supporting context for avoiding assumptions about stacked decorators.
- [TypeORM transactions](https://typeorm.io/docs/transactions/): isolation argument and exclusive use of the supplied transaction manager.

Planning verified against the current auth source and installed Nest 12 / TypeORM 1.1 interfaces.
The backend API and offline tests are implemented. No password-change frontend, real browser/Mailpit acceptance or hosted CI result is claimed.
