# Checkpoint 5 - Tenant creation acceptance

## Current boundary

Creation, scoped reads and organization frontend are implemented and pass both offline gates.
The latest developer-reported PostgreSQL run passed 370/371 cases and removed its disposable container/storage.
One invalid duplicate-membership fixture has been corrected; the SQL rerun remains pending.
Live tenant browser acceptance and retained-database migration readiness are not established.
This checkpoint verifies the first feature; it does not complete the v0.2.0 release's settings/invitation/roles work.

The developer runs SQL and real browser acceptance. The agent reviews results, fixes confirmed defects,
maintains tests/docs and supplies commit/PR text. No frontend or test authorship is required from the developer.

## 1. Rerun the isolated SQL gate

Prerequisites: Docker Desktop available and backend dependencies installed. From the real checkout:

```powershell
Set-Location C:\Workspace\AnTrieu\TenantFlow\backend
npm.cmd run test:db
```

Expect all 371 cases to pass, including 34 tenant creation/read/race cases, and the harness to report owned
container/storage removal. The repaired fixture supplies createdAt, updatedAt and joinedAt consistently;
the uniqueness assertion now requires 23505 and uq_tenant_memberships_tenant_user.
The existing migration apply/revert/reapply and constraint checks remain unchanged.

On failure, retain the safe error/output and inspect the cleanup report before retrying.
Do not substitute a retained database or relax constraints to obtain a passing run.
Report the suite totals and cleanup outcome; the agent will investigate any remaining failure.

## 2. Prepare the real local application

Use the [startup guide](../../../setup/START_HERE.md) for PostgreSQL/Mailpit and existing environment values.
The SQL harness does not apply migrations to tenantflow_dev. Review the
[migration guide](../../../../backend/src/database/migrations/README.md) and apply missing registered migrations deliberately
to the selected local development database, including AddTenantCreation1798285316639 for the tenant tables.
Preserve applied migration history and retained volumes. No schema or migration execution was performed by the agent.

With dependencies/schema ready, use separate terminals, or reuse servers you already own:

```powershell
Set-Location C:\Workspace\AnTrieu\TenantFlow\backend
npm.cmd run start:dev
```

```powershell
Set-Location C:\Workspace\AnTrieu\TenantFlow\frontend
npm.cmd run dev
```

Use http://localhost:3000 with the configured API at http://localhost:14400.
Keep localhost consistent for the existing cookie/CORS/CSRF policy.
Use two independent browser contexts that do not share cookies, with verified users A and B.
Use a third pending-verification account when checking the verification gate.
Local Mailpit at http://localhost:8025 supplies verification mail when needed.

## 3. Browser acceptance

| Check | Action and expected result |
| --- | --- |
| Entry/empty | Open /account as A, follow Your organizations. A new account sees the empty list and labeled creation form. |
| Atomic creation | Create Cedar Studio. A reaches its workspace showing Owner and active membership; refreshing preserves access. Record the URL/ID. |
| Multiple/switching | Create another organization, return to the list and open each. Name/ID/membership match the current URL after switching, deep links and refresh. |
| Duplicate labels | Create the same name deliberately in another organization. Distinct IDs remain visible/selectable; the UI does not report a name conflict. |
| Isolation | B creates its own organization. B's list excludes A's organizations; directly opening A's recorded URL shows Organization unavailable without A's name or membership. A likewise cannot open B's ID. |
| Verification | Pending account opens /organizations and a known workspace URL. Both show Verify your email/account links without tenant content. Complete verification and sign in again before using organizations. |
| Auth loss | With a workspace open, end its session from the account page in another tab. Navigate to another organization or refresh; tenant content clears and sign-in recovery appears. |
| Validation/duplicate clicks | Blank/control-only or overlong names show safe feedback. A pending submission disables repeated creation. A successful receipt cannot resubmit the same create. |
| Uncertain outcome | Optionally use browser offline mode for one creation request. Draft remains, no automatic POST retry occurs, and Check organizations is required before Create another organization. Restore connectivity first; an empty first page is not proof that an earlier POST failed. |
| Responsive/keyboard | At desktop and about 375px width, list/create and detail reflow without horizontal overflow. Tab through navigation/forms; focus, labels, errors and loading announcements remain usable. |

The controlled SQL suites cover removed memberships, archived/deleted tenants and lock-wait authorization races;
there are no administrative controls for creating these states in this frontend slice.
DOM/fetch regressions cover deterministic throttling and malformed-response cases; do not intentionally overload a retained service.

## 4. Report and closeout

Report SQL totals/cleanup, browser scenarios passed or failed, and the safe route/error details for failures.
Keep developer-reported observations distinct from agent-run offline checks.
Stop only your owned app terminals with Ctrl+C; preserve PostgreSQL volumes and migration history.
The agent then reviews the final diff against dev and updates validation, feature/release status and commit/PR text.
Staging, commits, publication and merge remain developer actions. This branch is not accepted until required SQL/browser evidence passes.
