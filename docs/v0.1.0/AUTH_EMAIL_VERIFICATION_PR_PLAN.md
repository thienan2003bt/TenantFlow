# PR plan: email verification

Branch: `feat/auth-email-verification`. Target: `dev`. Created: 6 December 2026.
Status: checkpoints 1–5 are complete for local implementation/acceptance. Frontend/Nest/Mailpit acceptance is developer-reported.
On 6 December 2026 the agent observed passing offline checks, 142 PostgreSQL tests and both compiled retention commands
against an owned disposable database. Container/storage cleanup succeeded; production operation remains separate.
Merged into dev in [PR #14](https://github.com/thienan2003bt/TenantFlow/pull/14), recorded locally at commit 3af82dc.

## Purpose and lifetime

Deliver email ownership verification after the completed [login/session slice](AUTH_LOGIN_SESSIONS_PR_PLAN.md).
Maintain this explicitly requested branch plan while the feature is in progress. Replace checkpoint status and the current
next action as evidence changes. At closeout, record the PR link, outcome and limits, then retain a completed snapshot.
Keep discussion in the chat, executable cases in tests and exact runtime commands in the backend guide.

## Owners and baseline

- [SRS](../requirements/TenantFlow-SRS.md#24-canonical-release-boundaries): release boundaries and activation requirements.
- [Backend requirements](../requirements/BACKEND_REQUIREMENTS.md#email-verification-confirmation): accepted API and token rules.
- [Backend guide](../../backend/README.md#email-verification): local operation and verification commands.
- [Coverage summary](../planning/VALIDATION.md): actual checks, evidence ownership and remaining limits.
- [Migration guide](../../backend/src/database/migrations/README.md): registration, immutable history and target safety.

The branch contains global users, credentials, sessions and email_verification_token persistence.
Confirmation, authenticated request/resend, account issuance limits and local SMTP delivery are implemented.
Earlier automated PostgreSQL acceptance passed against an owned disposable target; current evidence belongs in the coverage summary.
The developer requested a fresh Next.js account UI. Next.js 16.5, React 19.3, TypeScript 6.0 and Tailwind 4.3 now provide
register/login/verification/resend/account/logout screens; Nest remains the only identity authority.
The old template/provider runtime and associated build secrets were removed; the existing license was retained.

## PR boundary

| Include | Boundary |
| --- | --- |
| Confirmation | Consume proof once; activate a pending user and revoke prior sessions in one transaction. |
| Request/resend | Use the authenticated caller and stored email; durable cooldown/quota; delivery after commit. |
| Email UX | Original CC0 HTML/text assets; a button/link targeting the frontend; no visible raw token or technical timestamp in HTML. |
| Shared modules | MailerModule exports delivery/templates; HelpersModule exports safe rendering. Explicit imports preserve module ownership. |
| Registration integration | Define and implement required initial delivery while preserving generic duplicate behavior. |
| Frontend acceptance | Remove Stack Auth wiring, build Nest-backed account/confirmation pages, then verify the real browser/API/mailbox lifecycle. |
| Closeout | Manual seven-day/100-row token retention, verified cleanup, current evidence and publication handoff. |

Password recovery/change, public logout-all, tenant APIs and production SMTP/provider setup
remain separate work. A queue/outbox is not a prerequisite for the current synchronous local delivery boundary.

## Accepted request and link contracts

POST /auth/email-verification/request accepts an absent body or {} and requires the existing session.
The guard resolves identity; the service rechecks pending/unverified/non-deleted state under a user-row lock.
Do not accept recipient, user ID or destination URL from request input.
Use a 60-second account cooldown and five issuances in a rolling hour, plus the independent socket-IP route limit.
Tokens contain 32 random bytes, persist only as unique SHA-256 digests and expire after one hour of database time.

Issuance commits before SMTP. HTTP 202 waits for the SMTP operation, with its ten-second send deadline;
it does not promise inbox arrival. Suppressed/unnecessary requests share the generic accepted envelope.
Uncertain SMTP failure retains committed proof and quota; return a safe 503 without automatic retry.
Previous links remain valid until expiry or account activation.

The server-owned FRONTEND_VERIFICATION_URL defaults locally to http://localhost:3000/auth/verify-email.
Require an absolute HTTPS destination, or HTTP on an explicit loopback host, with no credentials/query/fragment in the base.
Append proof only as #token=... . Fragments are handled by the browser and are not part of the HTTP request target.
The link remains sensitive in email source and browser state; button presentation does not remove that sensitivity.
Do not derive the destination from Host, forwarded headers or request input.

The email button navigates to the frontend. GET navigation never consumes proof or activates an account.
The implemented page reads the fragment, removes it from browser history, avoids analytics/error logging of proof,
sets no-store/no-referrer behavior, and submits { token } to the existing POST confirmation API after explicit user action.
No mutation runs automatically on page load; this limits accidental activation by link previews/scanners.
After success, require a fresh login. Invalid/expired/replayed proof gets a safe retry/resend experience.

## Request and dependency flow

```text
POST /auth/email-verification/request
  -> middleware: no-store/CORS/CSRF/media/body checks
  -> router dispatch -> RateLimitGuard -> SessionGuard
  -> global pipe (no body DTO for this empty-body route) -> controller
  -> auth issuance policy -> user lock/current state/quota -> digest insert -> commit
  -> auth constructs frontend link -> mail templates use helper rendering
  -> generic mail delivery -> response envelope
Errors -> global safe filter

AuthModule -> MailerModule -> HelpersModule
```

No inbound/outbound interceptors are registered for this flow. The controller creates the success envelope;
the global filter handles exceptions. Confirmation uses the same transport boundary without SessionGuard,
then validates VerifyEmailDto in the pipe before AuthService consumes proof transactionally.

MailerService accepts prepared recipient/subject/HTML/text; it does not select users, issue tokens or activate accounts.
MailTemplateService owns mail presentation and module-relative assets. TemplateRendererService owns escaped interpolation.
Auth owns token format, link proof, recipient selection, limits and transactions.
Pure date/hash functions remain shared imports under utils; they do not require injectable wrappers.

## Checkpoints

### 1. Confirmation and persistence

- [x] Implement token format/DTO, constrained persistence, public POST confirmation and safe envelopes.
- [x] Verify expiry equality, single consumption, account/email rechecks, user-first locks, rollback and prior-session revocation.
- [x] Preserve the original applied token-table migration; add subsequent constraints through a forward migration.

### 2. Request/resend, local delivery and presentation

- [x] Implement authenticated caller selection, stored recipient, bounded account limits and post-commit SMTP.
- [x] Add original standalone CC0 HTML/text assets and compiled module-relative asset smoke checks.
- [x] Extract reusable mail/helper modules and prepare the frontend button/link contract.
- [x] Complete real Mailpit delivery acceptance (developer-reported); unit/SQL doubles and static previews remain separate evidence.

### 3. Registration integration

- [x] Define new-account-only initial delivery; duplicates send no email. Known post-creation verification failures preserve generic 202.
- [x] Integrate delivery after the account transaction while preserving credentials and no automatic session; verify unit/HTTP behavior.
- [x] Complete current PostgreSQL and real SMTP acceptance for shared issuance limits, rollback, recovery and overlap behavior (developer-reported).

### 4. Frontend confirmation and integrated acceptance

- [x] Establish the frontend TDD red baseline, implement production behavior and pass 103 frontend tests.
- [x] 4a: remove provider packages/routes/build secrets and rebuild the account UI on the latest compatible Next stack; retain the license.
- [x] 4b: implement the typed Nest client, public account screens, session restoration and safe recovery states.
- [x] Capture/scrub proof before requests; require explicit confirmation; use only Nest HttpOnly sessions and no browser credential storage.
- [x] 4c: complete real frontend/Nest/Mailpit acceptance, including verification, old-session denial, fresh login, resend and logout (developer-reported).

Tests live under frontend/test/. At the developer's request, the agent implemented this frontend batch after the red baseline.
Frontend DOM/fetch doubles do not establish actual Next routing, response headers, CORS, cookie enforcement or mailbox delivery.

### 5. Retention and branch closeout

- [x] Use seven days after the first expiry/consumption event and delete at most 100 rows per invocation.
- [x] Preserve the complete issuance quota window; verify bounded deletion, rollback, locked rows and overlapping invocations.
- [x] Pass offline regressions, 142 PostgreSQL cases and compiled cleanup success/safe-failure checks; update contract/operation/evidence docs.
- [x] Publish/review against dev and merge in [PR #14](https://github.com/thienan2003bt/TenantFlow/pull/14); retain this completed snapshot.

The manual command uses the shared validated DataSource and one transaction. PostgreSQL time determines the inclusive
cutoff; selection locks eligible IDs with SKIP LOCKED and DELETE rechecks eligibility. Cleanup never changes accounts,
credentials or sessions. No HTTP route or scheduler invokes it; token validity does not depend on deletion.

```text
npm command -> compiled script -> validated DataSource -> initialize -> transaction
  -> retention service -> PostgreSQL clock -> lock at most 100 IDs -> conditional DELETE
  -> commit -> close connection -> safe count; failure -> safe stderr and nonzero exit
```

## Evidence of completion

| Boundary | Required evidence |
| --- | --- |
| Unit/HTTP | Policy/time boundaries, correct module injection, safe escaped links, validation, throttling, safe errors and no proof in JSON. |
| PostgreSQL | Actual constraints, concurrent issuance/confirmation, fresh state after lock waits, commit rollback and quota preservation. |
| Build | Exact HTML/text/license assets available from compiled modules outside the source working directory. |
| Real delivery | A message reaches local Mailpit with the intended recipient, button URL and safe content. |
| Browser | The implemented frontend page handles proof and confirmation safely; old sessions fail and fresh login succeeds. |

Database suites and real browser/mailbox acceptance remain developer-run unless explicitly authorized for that run.
Existing development data/volumes and applied migration history must be preserved.

## Current next action

Local feature implementation and acceptance are complete, and PR #14 is merged into dev.
Continue with [password reset checkpoint 1](AUTH_PASSWORD_RESET_PR_PLAN.md#1-input-contracts-and-constrained-persistence).
Scheduling, external SMTP/provider deployment and hosted image/CI verification are separate follow-up work.
Use the coverage summary for evidence ownership; current browser acceptance is developer-reported, not agent-observed.
