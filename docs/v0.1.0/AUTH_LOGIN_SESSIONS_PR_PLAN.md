# PR plan: login and sessions

Status: checkpoints 1–5 complete for local implementation and acceptance on 5 December 2026.
Automated checks and agent-observed compiled API/browser/Swagger acceptance passed against disposable PostgreSQL.
PR publication, review and merge remain developer actions. Created: 28 November 2026.
Proposed branch: `feat/auth-login-sessions`. Target: `dev`.

## Purpose and lifetime

Deliver the next backend identity slice after merged [registration PR #12](https://github.com/thienan2003bt/TenantFlow/pull/12):
sign in, resolve the caller, renew an eligible session and sign out of the current session.

Maintain this file only for this PR. Update checkpoint status and replace the current next action as work progresses.
Keep detailed discussions in the chat and executable cases in tests. At closeout, record the PR link, final outcome,
verification limits and any deliberately deferred scope here, then retain this file as a completed snapshot.
Future PRs receive their own plans; this file must not become the v0.1.0 backlog.

The developer explicitly requested this repo-local plan. That is a scoped exception to the general chat-only planning
convention. The folder name is an organizational choice, not a change to canonical release boundaries.

## Baseline and ownership

The inspected checkout is `C:\Workspace\AnTrieu\TenantFlow`, on `feat/auth-registration` at `5de8668`.
It was clean before this planning edit. Registration is merged remotely; local branch synchronization remains a developer action.
Existing registration, Argon2id verification, auth entities, InitialAuth migration, HTTP protections and Swagger are reusable.
The inspected lockfile selects Nest core/Express 12.1.3 and TypeORM 1.1.2; Nest's installed adapter exposes cookie setters/clearing.
At the registration baseline, login and session behavior were requirements. Login, session resolution, idle renewal and logout pass automated checks; checkpoint 3 browser acceptance is developer-reported.

The [accepted auth contract](../requirements/BACKEND_REQUIREMENTS.md#accepted-initial-session-auth-contract)
owns policy. [ADR 0001](../architecture/decisions/0001-BACKEND-STACK-AND-SESSION-AUTH.md) owns architecture.
The [backend guide](../../backend/README.md) owns runtime commands; the
[migration guide](../../backend/src/database/migrations/README.md) owns migration safety.
The [coverage summary](../planning/VALIDATION.md) owns verified feature claims.

Implementation and local acceptance are complete. The developer owns Git operations, publication, review and merge.
Dependency installation, retained-database operations, staging, commits, publication and branch changes remain separate actions.

## PR boundary

| Include | Completion boundary |
| --- | --- |
| Password login | Validate input, verify credentials, enforce account eligibility, persist a new session and set its cookie. |
| Caller/session resolution | A small Nest guard resolves current database state and conditionally renews activity. |
| Caller read | `GET /auth/me` returns the explicit safe user response. |
| Current-session logout | Revoke durably before clearing the cookie; anonymous/invalid logout is idempotent. |
| Session retention | A bounded developer-invoked cleanup path honors seven-day retention; scheduling is separate. |
| Verification and usage | Unit, assembled HTTP, isolated PostgreSQL and actual browser checks; matching Swagger and docs. |

Defer verification email delivery, recovery/password-change flows, logout-all, account-management endpoints,
frontend Stack Auth replacement, tenant membership/roles, hosted backend CI, deployment/proxy infrastructure,
Redis, queues, scheduled cleanup and new auth frameworks. No new migration or dependency is expected.
If implementation reveals a concrete schema/package need, explain it before expanding this boundary.

## Observable API contract

| Route | Success | Important denial/failure behavior |
| --- | --- | --- |
| `POST /auth/login` | `200`, session cookie and safe user response | `400 INVALID_INPUT`; generic `401 INVALID_CREDENTIALS`; `429` after ten admitted attempts per socket IP per minute. |
| `GET /auth/me` | `200`, safe user response and refreshed cookie lifetime | `401 AUTH_REQUIRED` for missing/malformed/expired/revoked/ineligible sessions; clear the invalid cookie. |
| `POST /auth/logout` | Empty `204`; clear the current cookie after durable revocation | Missing/already invalid credentials also return `204`; persistence failure remains an error. |

JSON responses use `{ code, message, data, meta? }`. Login/me success data contains only
`{ user: { id, email, status, emailVerified } }`, with code 1001 and message "OK". Errors use data: null.
Use display email and stored verification state. Return `Cache-Control: no-store` on auth successes and errors.
Reuse fixed safe error bodies, including `403`, `413`, `415`, recognized persistence `503` and unexpected `500`.

Active and pending-verification users may authenticate. Pending sessions permit caller read/logout only;
they establish no business access. Inactive, frozen and deleted users cannot authenticate or keep using old sessions.
No tenant permission is inferred from identity or stored inside a session.

## Ordered implementation checkpoints

Complete and verify each checkpoint before advancing. The first runnable slice is login with a persisted cookie;
caller read and logout complete the browser round trip. Necessary safeguards ship with the behavior they protect.

### 1. Login input, verification and session creation

- [x] **Objective:** registered users can sign in without changing registration behavior (automated HTTP/PostgreSQL evidence).

- **Action:** extend `dto/login.dto.ts`, `AuthService.login` and the shared endpoint policy in `auth-endpoint.ts` under
  `backend/src/auth/`. Reuse `http/RateLimitGuard` and shared response definitions; keep wiring in `AuthModule`.
  Reuse shared email/password validation, `PasswordService.verify` and explicit secret-column selection.
  Preserve exact passwords and canonical email rules. Do not consult the blocklist during login.

- **Action:** verify a stored hash or one maintained valid dummy hash for an unknown account.
  Keep wrong-password and account-ineligibility responses generic; do not promise identical timing.
  Verify before taking row locks, then lock/recheck the user and credential snapshot before inserting a session.
  A credential/state change during verification must not authorize a stale login.

- **Action:** add `session.service.ts` and a small cookie helper. Generate 32 random bytes as canonical,
  unpadded base64url; persist only its SHA-256 hex digest. Create a new UUID/session on every successful login.
  Use one database timestamp for creation/activity and the initial 30-minute idle/24-hour absolute deadlines.
  Set a cookie only after commit; failures must leave no committed partial session or success response.

- **Action:** preserve CSRF/body checks before login admission counting, and count DTO-invalid/failed attempts
  before expensive work. Key local limits by route and direct socket IP; include readable `Retry-After`.
  Extend safe exception handling without changing existing registration responses or leaking dependency errors.

- **Command:** from `backend/`, run `npm.cmd test` and `npm.cmd run test:e2e` after adding focused cases.

- **Check:** correct pending/active credentials produce the exact response and one digest-only session;
  unknown/wrong/ineligible input produces no session. Duplicate registration still preserves credentials.

### 2. Session resolution, caller read and idle renewal

- [x] **Objective:** cookie reuse, current caller state and idle renewal are complete, with automated checks and developer-reported browser/Swagger acceptance.

- **Action:** add `session.guard.ts`, a typed caller context and `GET /auth/me` in the existing controller.
  Read the cookie with the installed Nest/Express capabilities; check their actual APIs before coding.
  Reject malformed/noncanonical credentials before lookup. Keep hashes, raw cookies and entities out of responses/logs.

- **Action:** resolve digest, current user eligibility, revocation and both deadlines together.
  Use transaction-bound queries, a consistent user-then-session lock order, and database time sampled after lock waits.
  An initial digest lookup may identify the user; recheck every predicate under the locks before authorizing.

- **Action:** renew conditionally only while still valid. Equality with either deadline is expired.
  Preserve monotonic activity/idle instants and the same credential; cap idle expiry at the absolute deadline.
  Never use an unconditional entity save that can overwrite revocation or restore stale lifecycle state.

- **Action:** centralize cookie scope and clearing. Local: `tenantflow_session_dev`, HttpOnly, SameSite=Lax,
  Path=/, host-only, Secure disabled. Production configuration: `__Host-tenantflow_session`, Secure,
  HttpOnly, SameSite=Lax, Path=/ and no Domain. This does not establish production deployment readiness.
  Round remaining lifetime down to whole seconds; convert units for the chosen cookie API and test the header.

- **Command:** from `backend/`, run `npm.cmd test`, `npm.cmd run test:e2e` and `npm.cmd run test:db`.

- **Check:** login then me works with one cookie; malformed, missing, expired, revoked and ineligible sessions fail safely.
  Renewal cannot exceed 24 hours, move timestamps backward or revive an invalid row.

### 3. Logout and revocation races

- [x] **Objective:** signing out invalidates the server-side session, including during overlapping requests. Automated checks pass; the developer reports passing all checkpoint 3 browser checks.

- **Action:** add `POST /auth/logout` using the session service. Do not put a mandatory-auth guard on this route:
  absent/invalid credentials must still produce `204`. Revoke a valid current session transactionally before clearing.
  An unexpected/persistence fault must not be converted to a successful logout.

- **Action:** adjust `backend/src/http/configure-http.ts` narrowly so logout accepts an empty body or `{}`.
  Keep login/register JSON-only. Continue enforcing CSRF, the 16 KiB limit, identity encoding, unknown-field
  rejection and safe errors for logout input; accept no nonempty alternate media payloads.

- **Action:** keep account-ineligibility revocation in a small internal transactional path with the same lock order.
  It must revoke sessions atomically with supported eligibility changes; do not expose account-management routes.
  Exercise this path with isolated fixtures so reactivation cannot restore old sessions.

- **Command:** from `backend/`, run `npm.cmd run test:e2e` and `npm.cmd run test:db`.

- **Check:** logout then me is `401`; repeated/anonymous logout is empty `204`.
  Forced overlap of renewal/logout and login/eligibility changes cannot restore a revoked session.
  A late Set-Cookie response may reach the browser, but its credential remains invalid in PostgreSQL.

### 4. Bounded retention cleanup

- [x] **Objective:** invalid sessions can be removed after the accepted retention period without affecting live sessions. PostgreSQL and compiled-command checks pass.

- **Implementation:** `SessionService.cleanup` locks at most 100 eligible IDs with `SKIP LOCKED`, then deletes
  with an eligibility recheck through the same transaction manager. The cutoff uses one database clock sample.
  Seven days after the earliest idle expiry, absolute expiry or revocation is eligible, including equality.
  `backend/scripts/cleanup-sessions.mjs` reuses the validated DataSource; run `npm.cmd run auth:session:cleanup`
  from `backend/` after verifying the target database. The backend guide owns operational details.
  No scheduler, queue, index or schema change was added.

- **Command:** from `backend/`, run `npm.cmd run test:db` with cleanup boundary and overlap cases.

- **Check:** live/recently invalid rows remain, eligible old rows are removed within the batch bound,
  and authentication rejects invalid sessions even when cleanup has never run.

### 5. Integrated acceptance and PR closeout

- [x] **Objective:** demonstrate the full local browser/API/database flow and document its actual limits. Automated and real browser/Swagger checks pass.

- **Implementation:** assembled HTTP checks and nine PostgreSQL suites cover the acceptance matrix below.
  `auth-lifecycle.db-spec.ts` verifies the complete registration/login/me/logout path with independent sessions.
  The guarded harness retains independent database settings, temporary storage and ownership-checked cleanup.

- **Implementation:** the existing check page runs a credentialed session lifecycle and displays synthetic test credentials.
  OpenAPI describes browser-managed cookie authentication for me, public login/register and idempotent logout.
  Swagger remains development-only with normal request protections; the real frontend and Stack Auth are unchanged.

- **Command:** from `backend/`, run `npm.cmd run check` and `npm.cmd run test:db`.
  For repeatable isolated browser acceptance, use `npm.cmd run test:db -- --browser` in an interactive terminal.
  The backend guide owns URLs, expected responses and the stop command. The check page creates disposable test accounts/sessions.

- **Check:** the acceptance matrix below passes, compiled startup works, Swagger describes real behavior,
  and actual browser cookie/CORS/CSRF evidence is distinguished from Supertest results.

- **Documentation:** the backend guide, authentication overview, roadmap and coverage summary describe the completed slice.
  The accepted contract is unchanged.

- **Closeout:** local acceptance is complete; publication handoff and limits are recorded below.
  Retain this snapshot and add the PR link after the developer publishes it.

## Acceptance matrix

| Layer | Verified acceptance boundary |
| --- | --- |
| Login | Exact email/password handling; dummy verification for unknown users; eligible/ineligible statuses; separate throttle windows; no blocklist lookup. |
| Persistence | Raw session secret absent from stored data; rollback on session creation/revocation failures; no cookie before successful commit. |
| Lifecycle | Idle/absolute equality, monotonic renewal, absolute cap, concurrent renewals, current eligibility and no revival after reactivation. |
| Revocation | Overlapping logout/renewal and login/status change; independent devices; current logout leaves other eligible sessions valid. |
| Transport | CSRF rejection, exact credentialed CORS, safe parsing/body limits, empty logout, no-store, sanitized errors and readable Retry-After. |
| Cookies | Correct name/scope/flags, lifetime units/rounding, matching clear scope, malformed credential rejection and actual browser reuse/clearing. |
| Retention | Seven-day boundary, bounded deletion and concurrent recheck; live authentication independent of cleanup. |
| Regression | Existing registration/blocklist/schema checks pass; no unrelated frontend, migration-history or retained-volume changes. |

Use controlled database fixtures for expiry and barriers for races; do not wait 30 minutes or rely on probabilistic overlap.
Verify pending-user flow directly through registration/login/me/logout. Use isolated verified-active fixtures for active cases;
do not create a production activation shortcut or silently mark development users verified.

## Current next action and completion record

Current branch: `feat/auth-login-sessions`; the developer completed the branch move. Git operations remain developer actions.
Next action: developer publication/review of this branch against `dev`; no implementation checkpoint remains in this slice.
Canonical lookup, real/dummy verification, eligibility denial, safe lookup/commit failures and transactional rechecks are verified.
The ten-per-minute window and common numeric response envelope are complete; use the shared factories for future JSON endpoints.

PR: not published in this task; no link recorded. Outcome: checkpoints 1–5 complete for local implementation and acceptance. Current checks pass: 326 unit, 67 HTTP,
74 isolated PostgreSQL, two compiled cleanup-command smoke checks and seven hook checks,
typecheck, lint, formatting, build and compiled asset smoke.
Session insertion and resolution use transaction-bound checks; cookies follow commit and internal credentials stay out of JSON.
Renewal tests cover deadline equality, absolute caps, monotonic timestamps, lock waits, overlapping requests and commit rollback.
The [response convention](../architecture/BACKEND_CONVENTIONS.md#inputs-and-responses) owns the user-approved common envelope.
On 5 December 2026 the agent observed passing browser registration/session checks and Swagger login/me/logout
against the compiled API and disposable PostgreSQL, including 401 after logout and repeated empty 204 logout.
Earlier checkpoint 2 browser/Swagger and checkpoint 3 browser checks remain developer-reported evidence.
Frontend integration, hosted backend CI and production operation are outside this local acceptance.
Git state was not mutated; publication/review/merge remain developer actions.
Documentation links/anchors, scope consistency, document limits and whitespace are checked at closeout.

## Publication handoff

Suggested PR title: feat(auth): add password login and persisted sessions

Suggested description: Adds password login, database-backed opaque sessions, caller resolution with idle renewal,
current-session logout, transactional account-state revocation and bounded seven-day retention cleanup.
Session secrets remain out of stored rows and JSON; cookies follow successful commits.

Validation: 326 unit, 67 HTTP, 74 isolated PostgreSQL, seven hook checks and two compiled cleanup-command smoke checks;
typecheck, lint, formatting, build, compiled assets and real browser/Swagger acceptance passed.
The frontend still uses Stack Auth; frontend integration, hosted backend CI and production operation are unverified.

## Implementation references

These references were checked while planning; they support API choices, not a claim of local feature verification.
Recheck against installed package versions when implementing. Preserve explicit TypeScript types, braced conditions,
ESM imports and the existing Nest build pipeline.

- [Nest guards](https://docs.nestjs.com/guards): request context and guard responsibilities.

- [Nest cookies](https://docs.nestjs.com/techniques/cookies): current cookie APIs and response passthrough; confirm installed support and units.

- [Nest CSRF](https://docs.nestjs.com/security/csrf): native protection, trusted origins and rejection before controllers.

- [TypeORM transactions](https://typeorm.io/docs/transactions/) and [locking](https://typeorm.io/docs/query-builder/select-query-builder/#set-locking): transaction-bound operations and PostgreSQL locks.

- [TypeORM issue #4810](https://github.com/typeorm/typeorm/issues/4810): historical transaction/repository-context pitfall, not evidence of a current installed defect.

- [PostgreSQL 17 time functions](https://www.postgresql.org/docs/17/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT): transaction time differs from current clock time after waits.

- [Node 24 crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html): maintained random-byte and digest APIs.
