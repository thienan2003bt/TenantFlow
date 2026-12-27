# Delivery roadmap

TenantFlow is a modular SaaS learning project. This page shows delivery order, not a task backlog.
The [SRS](../requirements/TenantFlow-SRS.md#24-canonical-release-boundaries) owns release scope.

## Current state

The Nest backend supports protected registration, password login, caller reads, idle renewal, logout,
transactional account-state revocation and bounded session retention cleanup.
Login/session checkpoints 1–5 are complete for local implementation and acceptance. Unit, HTTP, isolated PostgreSQL,
compiled startup, real browser and Swagger checks pass; see the [PR plan](../v0.1.0/AUTH_LOGIN_SESSIONS_PR_PLAN.md)
and [verification evidence](VALIDATION.md). PR publication and merge remain developer actions.

The completed identity slice is [email verification](../v0.1.0/AUTH_EMAIL_VERIFICATION_PR_PLAN.md), merged in PR #14.
Confirmation and authenticated request/resend are implemented, including bounded local SMTP and frontend button/link preparation.
Checkpoints 2–3 database/Mailpit acceptance passed as developer-reported. Registration-triggered delivery is implemented.
Checkpoint 4 implements an application-owned Next.js account/verification UI using the existing Nest API and HttpOnly sessions.
The old provider/template runtime is removed. Frontend checks pass; real frontend/Nest/Mailpit acceptance is developer-reported passed.
Manual token cleanup retains seven days after expiry/consumption and deletes at most 100 rows per invocation.
Email-verification checkpoints 1–5 are complete for local implementation/acceptance: offline checks, 142 PostgreSQL tests
and both compiled retention commands passed.
Scheduling, tenant-owned business APIs and production readiness are separate work.

The completed [password reset](../v0.1.0/AUTH_PASSWORD_RESET_PR_PLAN.md) slice merged in [PR #15](https://github.com/thienan2003bt/TenantFlow/pull/15).
Its five checkpoints cover constrained input/persistence, transactional confirmation, public request/local delivery,
frontend recovery and retention/closeout. Checkpoints 1–2 are complete for the local confirmation foundation and automated acceptance.
Confirmation atomically replaces the password, retires sibling proof and revokes every session while preserving account state.
Checkpoint 3 request admission, bounded background issuance and local mail delivery pass automated checks.
Checkpoint 3 real Mailpit acceptance passed as developer-reported on 12 December 2026.

Checkpoint 4 frontend recovery is implemented; 192 frontend tests and the production build pass.
Core frontend/Mailpit/reset/fresh-login acceptance passed as developer-reported on 12 December 2026.
Checkpoint 5 manual reset-token retention is implemented and validated: 515 unit, 139 HTTP and 224 PostgreSQL cases pass.
The maintenance command deletes at most 100 rows seven days after their first invalidating event. Local branch review is complete with its confirmed issue fixed.
Implement first and validate afterward; TDD is not part of this branch plan.

The completed identity slice is [authenticated password change](../v0.1.0/AUTH_PASSWORD_CHANGE_PR_PLAN.md), before tenant-owned business APIs.
Its backend API is implemented with passing offline checks: 534 unit and 168 HTTP cases, plus tooling/build checks.
Checkpoint 1 passed 255 PostgreSQL cases across 20 suites and all compiled cleanup checks; the disposable target was removed.
The account form and main-baseline local review are complete; 245 frontend tests and production build pass without warnings.
Core live password change and fresh login passed as developer-reported on 24 December 2026; the temporary frontend was stopped.
Real changed-password notices were subsequently observed in Mailpit during local release acceptance. Password change merged in [PR #16](https://github.com/thienan2003bt/TenantFlow/pull/16).

The [sign-out-everywhere slice](../requirements/BACKEND_REQUIREMENTS.md#sign-out-everywhere) is implemented: an authenticated, empty-body endpoint and account action revoke all current sessions.
Backend checks pass with 555 unit/188 HTTP cases; the frontend passes 273 cases and its production build.
The authorized disposable run passed 283 PostgreSQL cases, including 28 for this slice; its container/storage were removed.
Local independent-browser sign-out acceptance passed; see the release results below. Sign out everywhere merged in [PR #17](https://github.com/thienan2003bt/TenantFlow/pull/17). Fresh login remains possible after revocation.
The completed identity slice is [basic profile management](../v0.1.0/USER_PROFILE_SPEC.md). GET and PATCH /profile implement nullable fields, revision metadata, strict partial updates, authorization rechecks and shared Swagger/error policies.
Backend checks pass with 638 unit, 233 HTTP and 337 PostgreSQL cases, including 24 new update/rollback/race cases; see the [coverage summary](VALIDATION.md#basic-profile-read).
The current schema needs no additional migration for PATCH. Checkpoint 3 profile editing and 111 new frontend regressions are implemented; all 384 frontend tests and static/build checks pass. Local profile branch review against dev and checkpoint 4 closeout are complete; the developer confirmed editor recovery after migration. Extended browser scenarios and local v0.1.0 acceptance now pass; tenant management starts in v0.2.0.

## v0.1.0 acceptance and release boundary

All identity feature deliverables and [local acceptance](../v0.1.0/RELEASE_ACCEPTANCE_SPEC.md) are complete.
The [local results](../v0.1.0/RELEASE_ACCEPTANCE_RESULTS.md) cover registration/verification, profile persistence/conflicts, independent-browser logout, real API password replacement and final browser login/Mailpit notices. The secure-authentication-flow exit criterion is complete locally.
Hosted CI, Docker image builds and release publication remain separate; production deployment is unverified. The next feature milestone is v0.2.0 tenant creation and membership.

## v0.2.0 tenant management

The [release plan](releases/v0.2.0/README.md) sequences tenant creation, authorization, settings/lifecycle,
invitations, membership administration and release acceptance within the existing version boundary.
First work is [tenant creation and owner membership](releases/v0.2.0/TENANT_CREATION_PLAN.md): atomic creation,
bounded caller-owned lists and protected detail reads. Creation, scoped GET operations and the forward migration are implemented
and reviewed; the full backend offline gate passes 818 unit/281 HTTP cases. Organization list/create/workspace UI is
implemented; all 545 frontend Vitest cases and production build pass. The developer reported the 371-case SQL gate passing.
Fourteen focused agent-run headless Playwright cases pass against real Nest/PostgreSQL/production Next; owned-resource cleanup is confirmed.

The developer implements the backend in manageable checkpoints; the agent implements frontend, tests and docs.
[Checkpoint 5 local acceptance](releases/v0.2.0/CHECKPOINT_5_ACCEPTANCE.md) is complete. Next feature: tenant authorization foundation.
Database/browser acceptance remains developer-run unless explicitly authorized for an agent run.

## Delivery sequence

1. Foundation: application setup, configuration, PostgreSQL and reviewed migrations.

2. Identity: registration, login, session resolution, caller read, logout, email verification/account activation,
   password reset, authenticated password change, sign out everywhere and basic profile management.

3. Tenant model: organizations and membership with server-enforced isolation.

4. Authorization: tenant/project roles and permissions.

5. Billing: plans, limits and test-mode provider integration.

6. Customers and contacts: tenant-owned business records.

7. Projects and tasks: assignments, status and collaboration.

8. Files: ownership metadata, authorized access and storage integration.

9. Notifications: persisted delivery/read state; optional live transport is separate.

10. Audit: retained actor, tenant, target, action and time.

11. Reporting and dashboarding: operational summaries over implemented data.

12. Production readiness: deployment-specific security, recovery and observability.

13. Deployment: verified frontend/API/database operation in the selected environment.

14. Portfolio documentation: accurate setup, architecture and usage examples.

## Account enhancements after v0.1.0

These are candidates for v0.2.0 or later, separately scoped when a consuming workflow is defined; v0.2.0 remains the tenant-management milestone.
The basic profile editor continues with firstName, lastName and bio in v0.1.0. No extra columns are implemented merely as placeholders.

| Candidate | Requirement before implementation |
| --- | --- |
| phoneNumber and address | Define optional contact/address formats, editing and visibility; keep private by default. |
| avatarUrl | Connect an authorized avatar/attachment flow, storage ownership and removal; define URL/access rules with file work. |
| gender | Establish a product use; optional, user-selected and nullable, with no default assumption. |
| visibility | Controls who can view profile information; remains private until audiences and read authorization are specified. Keep User.status for account eligibility. |
| timeZone and locale | Add with date, notification or localization workflows that use them. |

Each implemented expansion gets a new forward migration, a deliberate API contract, validation and privacy/UI coverage.

## Using this sequence

Deliver a small usable feature with the validation, integrity and tests it needs.
A schema, template screen or SDK does not establish a completed product feature.
Detailed PR plans and proposed cases belong in the chat and tests.

Development-only Swagger/OpenAPI supports testing the implemented API; see the backend guide for usage.
Hosting remains undecided; the local topology is not a production deployment design.

See the [backend guide](../../backend/README.md) for commands and the
[coverage summary](VALIDATION.md) for observed verification.
