# PR plan: sign out everywhere

Branch: `feat/auth-logout-all`. Target: `dev`. Baseline: `9670a85`, merged password-change PR #16.
Created: 24 December 2026. Status: checkpoints 1–3 complete for implementation and automated verification; developer publication remains open.
The agent edits files only; the developer creates the branch and owns staging, commits and publication.

## Purpose

Complete user-initiated account-wide session revocation required by the [SRS](../requirements/TenantFlow-SRS.md#51-authentication).
Reuse the existing account/session workflow. This slice follows [password change](AUTH_PASSWORD_CHANGE_PR_PLAN.md).
Basic profile management remains separate v0.1.0 work; tenant management belongs to v0.2.0.
Implement first, then add tests and verify. No TDD, new dependencies, schema changes or migration are required.

## Contract

POST /auth/logout-all requires SessionGuard and accepts an omitted body or an empty JSON object.
Never accept user/session IDs, email, passwords or a target-account override.
Success is 204 with an empty body and an expired requesting session cookie, written only after commit.
Every currently unrevoked session for the caller's account is revoked, including the requesting browser.
Active and pending-verification users may invoke it; account state, credentials and proof remain unchanged.
Fresh login with valid credentials remains possible. This action does not disable the account or change its password.
Other devices fail on their next authenticated request; their cookies cannot be remotely removed.

Missing, expired, revoked, future-created or ineligible caller authentication returns 401/code 2003 and clears its cookie.
A replay of the revoked session receives 401; current-session logout retains its existing idempotent 204 behavior.
Invalid bodies use safe 400/code 2001; transport, CSRF, body-size and encoding rules remain shared.
Persistence/unexpected failures return safe 503/500 and preserve an otherwise valid cookie.
The existing guard can renew the session before a subsequent operation fails; failure must not falsely report global sign-out.
Use no-store and an independent socket-IP bucket of ten attempts per sixty seconds.
Transport/body rejection precedes guards; admitted requests, including authentication denials, enter this rate bucket.
No email, new session, reset-proof invalidation, session listing or scheduler is included in this feature.

## Request and transaction flow

```text
POST /auth/logout-all
 -> shared transport/empty-body admission -> RateLimitGuard -> SessionGuard
 -> AuthController.logoutAll -> AuthService.logoutAll(resolved caller)
 -> READ COMMITTED transaction, using the supplied manager
    -> lock/recheck user -> lock/recheck requesting session
    -> sample database time after lock waits -> reject expiry equality
    -> SessionService.revokeAllForUser -> commit
 -> expire cookie -> empty 204
```

The guard's earlier resolution is not enough after an intervening logout, expiry or account-state change.
User-first locks serialize revocation with login, renewal and other account-wide mutations.
A login committed before global revocation is revoked; a new login after it may establish a fresh session.
Revoke timestamps must not predate session creation. Existing revoked rows and other users remain unchanged.
Any revocation or commit failure rolls back the whole account-wide write.

## Checkpoints

### 1. Backend workflow and verification

- [x] Add the endpoint policy/OpenAPI contract and guarded controller method in the existing auth feature.
- [x] Add the transactional AuthService workflow and reuse SessionService.revokeAllForUser.
- [x] After implementation, add unit and assembled HTTP cases for authorization, bodies, errors, cookies and admission.
- [x] Prepare isolated PostgreSQL lifecycle, rollback and concurrency evidence; run only with permission for that run.
- [x] Pass the backend offline gate and record actual execution results.

### 2. Account UI and verification

- [x] Add typed logoutAll API support and an account-page Sign out everywhere button.
- [x] Explain that the current browser is included; share pending/cooldown admission with logout and password change.
- [x] Clear local identity only on committed success or actual authentication loss; preserve it on operational failure.
- [x] After implementation, cover safe transport, duplicate/cross-action suppression, errors, cooldown and cancellation.
- [x] Pass the frontend gate; record any real browser acceptance separately from DOM/fetch evidence.

### 3. Closeout

- [x] Review the working diff and resolve confirmed in-scope findings.
- [x] Update accepted requirements, operation guides, release checklist and coverage evidence.
- [x] Verify documentation limits, local links/anchors and whitespace.
- [x] Leave all changes unstaged/uncommitted and provide a suggested commit message.
- [ ] Developer publishes against dev and records the PR link after review.

## Verification and handoff

On 24 December 2026 both npm.cmd run check gates passed: 555 backend unit, 188 HTTP, seven hook and 39 tooling cases;
265 frontend cases across 17 suites; type/lint/format/build and compiled assets/routes all pass.
The authorized npm.cmd run test:db run passed 283 cases across 22 suites, including 28 new lifecycle/rollback/concurrency cases.
All three compiled cleanup success/safe-failure checks passed; the harness removed its disposable container and test storage.
New frontend coverage has twenty cases; no live multi-browser acceptance was executed for this feature.
The [frontend guide](../../frontend/README.md#sign-out-everywhere) contains the two-profile manual procedure.
Hosted CI and Docker image builds remain unverified. No retained database, mailbox or running acceptance server was touched.
The working checkout remains on dev, with changes unstaged/uncommitted; feat/auth-logout-all is the proposed developer-created branch.
Basic profile management is next; v0.1.0 is not yet complete. See the [release scope](../planning/releases/1.0.0/VERSION-PLANNING.md#version-010---authentication).

## Execution and sources

Database and real browser acceptance follow the [repository ownership rules](../../AGENTS.md#developer-run-database-and-browser-acceptance).
The prepared database command is npm.cmd run test:db from backend/, using only its disposable PostgreSQL 17 container.
Do not substitute backend/.env or run migrations/cleanup against retained development data.
The implementation does not require another live mailbox flow.

- [Nest request lifecycle](https://docs.nestjs.com/faq/request-lifecycle): controller and route guard placement.
- [Nest guard-order discussion](https://github.com/nestjs/docs.nestjs.com/issues/1567): supporting context for explicit guard binding.
- [TypeORM transactions](https://typeorm.io/docs/transactions/): isolation level and transaction-bound manager.
