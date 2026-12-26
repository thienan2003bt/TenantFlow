# Checkpoint 4 - Organization frontend plan

## Status and ownership

Plan only: no frontend feature code, dependencies or routes have been changed for this checkpoint.
The agent owns frontend implementation, frontend/backend regression tests, fixes and documentation.
The developer supplies acceptance results and handles any newly agreed backend feature changes.
No additional backend feature checkpoint is currently required for this slice.

Checkpoint 3 passes implementation review and the full offline backend gate: 818 unit and 281 HTTP cases,
seven hook checks, 39 tooling checks, typecheck, lint, formatting, build and compiled asset checks.
The new read suites contain 17 prepared PostgreSQL cases; checkpoint 2 adds 17 creation cases.
These 34 tenant SQL cases, the migration round-trip and live browser acceptance remain unexecuted.
This plan is ready; run the isolated SQL gate below before starting frontend implementation.
An SQL failure returns to a focused backend fix and verification before proceeding.

The [feature contract](TENANT_CREATION_PLAN.md) owns API fields, validation and authorization.
This document divides the next agent-owned implementation into reviewable increments.

## 1. Typed tenant client and request lifecycle

Planned files: frontend/lib/tenants/types.ts, tenant-client.ts, tenant-input.ts and use-tenant-request.ts,
with focused tests under frontend/test/ using the existing Vitest setup.
Keep the established auth client contract intact; add a tenant-specific result type for unavailable resources.
Reuse getApiOrigin/normalizeApiOrigin and the existing credentialed request conventions.

| API | Client operation and interpretation |
| --- | --- |
| POST /tenants | Send exactly { name }; accept only HTTP 201/code 1001 with a valid tenant/membership projection. |
| GET /tenants | Send canonical limit/after query values; accept HTTP 200/code 1001 with items and nullable nextCursor. |
| GET /tenants/:tenantId | Encode a validated UUID v4 path segment; accept HTTP 200/code 1001 with the requested tenant ID. |

Validate envelopes and field types before UI state changes: UUIDs, active statuses, ISO UTC timestamps,
boolean isOwner and the public projection only. Reject malformed JSON, mismatched status/code, mismatched detail ID
and invalid pagination cursors safely. Build query strings with URLSearchParams; never interpolate an arbitrary path.
Use credentials: include, cache: no-store and AbortSignal. No automatic retries or persistent tenant-data cache.

The name validator mirrors backend rules: 1–100 Unicode code points after trimming surrounding whitespace;
reject forbidden controls/line separators and unpaired surrogates before trimming. Do not normalize Unicode or coerce types.
Render names as React text. Duplicate names are valid; do not identify or reconcile organizations by name alone.

| Response | Required UI behavior |
| --- | --- |
| 400/2001 | Show safe validation feedback; preserve the creation draft. |
| 401/2003 | Clear identity-dependent tenant state, abort related requests and offer sign-in. |
| 403/2010 | Show verification required with /auth/verify-email and /account links; preserve authentication. |
| 403/2004 | Show safe request rejection; do not mislabel a CSRF failure as verification required. |
| 404/2005 | Show Organization unavailable for detail; reveal no existence or membership distinction. |
| 429/2008 | Honor valid Retry-After/meta using a bounded cooldown; allow an explicit retry after it expires. |
| 500/3001, 503/3002, network or malformed response | Show safe recovery; reads may be retried explicitly, uncertain creation uses reconciliation below. |

Request state must reject duplicate submissions, cancel on unmount/identity change and ignore late results.
Key detail state by tenant ID and request generation; changing routes immediately clears the previous tenant.
Keep list loading, creation submission and detail loading independent while sharing authentication-loss handling.

Completion evidence: client tests for all three requests, projections, query construction, status/code handling,
abort/late-response isolation, name boundaries and cooldown. Existing auth/profile tests continue to pass.

## 2. Organization list and creation

Planned files: frontend/app/organizations/page.tsx, frontend/components/tenants/organizations-page.tsx
and focused form/list components only where useful. Add an Organizations link to the existing account page.
Use existing light-theme tokens and controls; no dependency or design-system replacement is needed.

Resolve identity through the existing auth client. Pending users can reach verification/account actions;
active users load the protected tenant list. A display-side eligibility check never replaces API authorization.
Keep all tenant requests in the client using the existing HttpOnly cookie flow; no Next.js API proxy is required.

Show initial loading, empty list and accessible organization cards with name and caller ownership label.
Provide explicit Load more and Refresh actions. Append by tenant ID, prevent overlapping page loads,
stop when nextCursor is null and reset pagination on refresh or identity change.
Treat UUID ordering as a boundary, not a creation-date sort or a snapshot guarantee.

The Create organization form has a visible label, field feedback and pending state; prevent double submits.
Only a valid committed 201 opens /organizations/[tenantId]. Clear the successful draft before navigating.
Keep a successful creation receipt if navigation cannot complete, so another create attempt is not encouraged.

If a POST outcome is unknown, preserve the draft and say creation may have completed.
Replace resubmission with Check organizations, which reloads the first page and offers pagination to inspect more.
Do not automatically retry, claim absence from the first page proves failure or match solely on name.
Only an explicit separate Create another organization action starts a new attempt after this reconciliation step.

Completion evidence: component tests for loading/empty/pagination/refresh, account navigation, verification,
strict validation, single submission, successful navigation and uncertain-create recovery.

## 3. Protected workspace and switching

Planned files: frontend/app/organizations/[tenantId]/page.tsx and
frontend/components/tenants/organization-workspace.tsx, with focused tests under frontend/test/.
Use the installed Next.js App Router conventions: await the Promise-based page params and pass tenantId
and configured API origin to the client component. Route wrappers use generic metadata, without private tenant names.

Each deep link and refreshed workspace calls the protected detail endpoint.
Show only the resolved organization's name/status and the caller's ownership/membership summary.
Provide Back to organizations and Account navigation; switching means navigating through the accessible list.
Store selection in the URL. No auth-cookie changes, localStorage tenant claims or active-tenant server mutation.

On a new ID, immediately remove old workspace content and display loading.
Handle malformed IDs, unavailable organizations, auth loss, verification, throttling and operational errors distinctly.
Use the same unavailable state for missing, foreign, archived, deleted and removed-member resources.
Retry always targets the current ID; a late result for another route cannot restore its content.
No placeholder settings, member administration, invitation or permission controls belong in this checkpoint.

Completion evidence: deep-link loading, refresh, safe 404, successful A-to-B navigation, failed A-to-B navigation,
aborted/late responses and sign-in recovery tests. Keyboard focus and status announcements remain usable.

## 4. Verification and documentation handoff

The agent runs npm.cmd run check separately in frontend/ and backend/ after implementation.
Tests cover responsive UI structure, accessible labels/status, escaped names and all material failure states.
Component/doubled-fetch checks establish UI behavior; they do not establish real SQL isolation or cookie interoperability.
Update the feature/release plans, roadmap, frontend setup instructions and validation with observed results.
Then prepare checkpoint 5 acceptance instructions and a copyable commit message; leave Git staging/publication to the developer.

Developer SQL prerequisite: Docker available, repository dependencies installed, no manual schema edits.
Run from the real checkout:

```powershell
Set-Location C:\Workspace\AnTrieu\TenantFlow\backend
npm.cmd run test:db
```

The guarded harness owns a disposable PostgreSQL target, migration apply/revert/reapply and cleanup.
Expect all suites, including tenant creation/read/race cases, to pass and report owned container/storage removal.
On failure, keep the output and inspect the cleanup report before retrying; never substitute a retained database.
Applying the generated tenant migration to retained tenantflow_dev is a separate developer operation under the
[migration guide](../../../../backend/src/database/migrations/README.md), before eventual live frontend acceptance.

After implementation, checkpoint 5 browser acceptance uses two verified users and a pending user:
create multiple organizations, list/switch/refresh/deep-link, reject cross-user IDs, exercise verification and auth loss,
check mobile/keyboard behavior and recover from uncertain creation. The developer runs and reports this evidence.
Database/browser execution by the agent still requires explicit permission for that run.

## Framework basis

Inspected the existing application-owned frontend, auth client, request hook and installed Next.js dynamic-route guide:
frontend/node_modules/next/dist/docs/app/api-reference/file-conventions/dynamic-routes.md.
Read the relevant installed guides again when implementing; the frontend AGENTS.md requires this before code changes.
Current frontend APIs and backend endpoints are the integration basis; no framework upgrade is planned.
