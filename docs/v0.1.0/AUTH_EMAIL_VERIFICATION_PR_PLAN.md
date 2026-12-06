# PR plan: email verification

Branch: `feat/auth-email-verification`. Target: `dev`. Created: 6 December 2026.
Status: checkpoints 1–3 complete for local implementation/acceptance; latest PostgreSQL/Mailpit results are developer-reported.
Checkpoint 4 frontend implementation and local unit/build checks are complete; integrated browser acceptance remains open.
Token retention remains checkpoint 5.
PR publication/review/merge are developer actions; no PR link is recorded here yet.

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
| Closeout | Decide token retention, verify cleanup, update evidence and hand off publication. |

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
The future page reads the fragment, removes it from browser history, avoids analytics/error logging of proof,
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
- [ ] 4c: verify real email-button/browser/API/database behavior, CSRF, cookie reuse/revocation and final no-store/no-referrer headers.

Tests live under frontend/test/. At the developer's request, the agent implemented this frontend batch after the red baseline.
The TDD workflow remains tests first, implementation, green verification and refactoring without weakening the agreed contract.
Frontend DOM/fetch doubles do not establish actual Next routing, response headers, CORS, cookie enforcement or mailbox delivery.

### 5. Retention and branch closeout

- [ ] Agree the verification-token retention window and batch bound before implementing cleanup.
- [ ] Preserve issuance evidence for at least the complete quota window; cleanup must not bypass resend limits.
- [ ] Verify bounded cleanup/rollback, regression suites and current OpenAPI/docs; record actual remaining limits.
- [ ] Publish/review the branch against dev, record the PR link and retain this plan as its final snapshot.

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

Complete checkpoint 4c against the real frontend/API/Mailpit: fresh registration, sign-in/session reuse, email-button
confirmation, prior-session denial, fresh active login, resend limits and logout. Verify final response headers and cleanup.
Unit/build evidence does not replace that browser acceptance. Token retention is checkpoint 5.
Use the coverage summary for current checks; do not infer fresh acceptance from a previous run or a completed commit.
