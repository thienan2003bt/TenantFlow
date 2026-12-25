# v0.1.0 identity release acceptance specification

## Purpose and status

All v0.1.0 identity feature deliverables are implemented. [Local acceptance results](RELEASE_ACCEPTANCE_RESULTS.md) record completed checks and the remaining password reset/change manual steps; the release exit criterion stays open.
This specification defines the next work: integrated acceptance and release evidence, followed by fixes for confirmed failures.
Implement fixes first, then add regression tests. No TDD. Do not introduce new identity features merely to close this release.

Suggested branch: chore/v0.1.0-release-readiness. Branch creation and publication remain developer-owned.
The [release plan](../planning/releases/1.0.0/VERSION-PLANNING.md#version-010---authentication) owns deliverables;
the [coverage summary](../planning/VALIDATION.md) owns actual results and limits.

## Functional acceptance requirements

| Journey | Required observable result | Evidence still needed |
| --- | --- | --- |
| Registration and verification | New account receives the correct verification email; explicit confirmation succeeds; fresh login restores verified identity. | Consolidated acceptance on the release candidate; retain earlier reported evidence separately. |
| Login and restoration | Correct credentials restore the same account; invalid credentials and missing/revoked sessions fail safely. | Browser cookie restoration on the selected candidate. |
| Password reset | Mail uses reset subject/link/expiry; confirmation changes the password; old credentials and prior sessions fail; fresh login succeeds. | Consolidated candidate evidence, with replay/expired-proof behavior covered by existing automated tests. |
| Password change | Current proof is required; new password works; previous sessions end; notice delivery does not change committed success. | Observe the changed-password notice in Mailpit; retain earlier reported password/login success. |
| Session actions | Current-session logout ends that session; sign out everywhere ends both independent browser sessions; unchanged-password login remains possible. | Explicit two-browser-profile acceptance for sign out everywhere. |
| Profile | Save survives refresh; blank values clear; stale saves preserve drafts and require explicit reload; unrelated password/session state is retained. | Browser save/clear/two-tab conflict evidence beyond the reported Edit profile recovery. |

Use synthetic accounts with known initial state. Record expected and observed outcomes without raw session credentials or email tokens.
Do not claim broader scenarios from a generic statement that one screen works.
Account status remains eligibility; future profile visibility and additional profile fields remain deferred.

## Technical acceptance requirements

- Select and record the candidate commit and intended local API/database/frontend origins.
- Review pending migrations against that target. Existing database data and volumes must be preserved.
- Run backend and frontend offline checks after any fixes; both must pass without lint warnings.
- Retain valid PostgreSQL evidence. Rerun the disposable suite when persistence changes or unresolved SQL concerns require it.
- Preserve existing CSRF/CORS, HttpOnly cookie scope, no-store responses, safe errors, quotas, Unicode rules and conditional-write protection.
- Verify keyboard access, visible focus, readable feedback, usable mobile layout and the wide desktop shell in a real browser.
- Confirm the frontend and API use the same configured origin pair; Mailpit remains Compose-managed for local delivery.
- Before publishing a release, inspect hosted CI for the selected revision and document any outstanding image/build evidence.

Automated tests remain the primary evidence for exact deadlines, rollback, row-lock races and malformed inputs.
Browser checks establish the actual cookie, routing, mail-link and UI integration. Do not replace either boundary with mocks.
An isolated database test does not apply migrations to the retained development database.

## Desktop presentation contract

The shared account/auth shell uses a 1280px maximum width, with 24px desktop gutters.
At ordinary desktop viewport widths of at least 1280px, the shell remains at least 1200px wide with scrollbar allowance; smaller screens remain fluid.
Desktop screens use the orange light palette beside readable account content; cyan dark tokens are reserved, with no dark-mode feature. See the [palette decision](../../frontend/PALETTES.md).
Below 900px the panels stack; narrow phones stack profile names and account summary fields.
This is application styling, not tenant-selected theme configuration or a tenant-settings API.

## Completion and boundaries

Complete the local release acceptance when the required journeys have recorded outcomes and confirmed failures are fixed with regression coverage.
Update the release exit criterion only after reviewing that evidence. Keep developer-reported and agent-observed results distinct.
Missing hosted CI or production deployment evidence must remain explicit; local acceptance does not certify a production environment.

Tenant creation, invitations, memberships, roles and tenant isolation begin in v0.2.0.
MFA, OAuth/SSO, public profiles, avatar/contact expansion and broker infrastructure are outside this next step.
Production hosting remains a separate deployment decision; do not invent deployment credentials or treat local Mailpit as production mail.

Database/browser acceptance and migration execution require explicit authorization for each agent run under [repository policy](../../AGENTS.md#developer-run-database-and-browser-acceptance).
Staging, commits, tags, pushes and release publication remain developer-owned.
