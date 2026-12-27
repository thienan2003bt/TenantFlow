# Checkpoint 4 - Organization frontend

## Status and ownership

Implemented by the agent: typed tenant client, list/create UI, protected workspace, cancellation/cooldown handling,
account navigation, responsive layout, regression tests and documentation.
Frontend npm.cmd run check passes type generation, TypeScript, lint, formatting, 545 tests, production build
and compiled-route smoke checks. The feature adds 133 cases and the browser harness adds 25 to the prior 387-case baseline.
Backend npm.cmd run check passes 818 unit/281 HTTP, seven hook/39 tooling cases, build and compiled asset checks.
These are offline results using DOM/fetch or persistence doubles, not real browser or PostgreSQL acceptance.

The developer reported the 371-case PostgreSQL gate passing after the fixture correction.
The duplicate membership fixture mixed a previous joinedAt with default current createdAt, violating timestamp ordering.
It now supplies all three timestamps explicitly and expects the named membership uniqueness constraint.
The corrected SQL test passes as developer-reported. No schema, migration or persistence behavior was changed for this fix.
Fourteen focused agent-run Playwright cases now pass against real Nest/PostgreSQL/production Next, with confirmed resource cleanup.

[Checkpoint 5 local acceptance](CHECKPOINT_5_ACCEPTANCE.md) is complete; its headless command is repeatable when authorized.
The agent repairs confirmed issues and maintains tests/docs. No new backend feature checkpoint is required now.

## 1. Typed tenant client and request ownership

frontend/lib/tenants/ owns public response types, canonical name/UUID validation, the Nest client and request hook.
The established auth client remains intact. All tenant requests use the configured API origin, HttpOnly credentials,
no-store, no-referrer and AbortSignal; redirects and automatic retries are disabled.
The reader validates HTTP/code pairs, public projections, canonical dates, pagination order/cursors and detail identity.
Creation requires HTTP 201/code 1001 confirming the requested canonical name and owner membership.

Name validation rejects controls/line separators and unpaired surrogates before trimming, then enforces 1–100 code points.
Duplicate names remain valid. Names render as escaped React text; no HTML interpretation or Unicode normalization.
Malformed responses and private/unexpected projection fields are rejected before updating UI state.

The request hook suppresses duplicate submissions, aborts on unmount, ignores stale completions and owns cooldowns.
List, creation and detail streams are independent. Authentication or verification loss unmounts all tenant streams.
There is no persistent tenant cache, browser-storage selection or active-tenant session claim.

## 2. List and creation

/organizations resolves identity with GET /auth/me, then loads the protected bounded list for active verified users.
Pending users get verification/account links; 401 clears tenant UI and offers sign-in.
Cards show name, caller ownership, creation date and an ID fragment, with explicit organization links.
Load more follows UUID cursor order; Refresh resets to the first page. Neither action implies a snapshot guarantee.
Operational refresh failures preserve the current list; authentication loss removes it.

The form disables duplicate submission and validates the name locally; Nest remains authoritative.
A valid 201 clears the draft, stores a temporary receipt and opens /organizations/[tenantId].
The receipt includes an Open organization link if navigation cannot complete; the form stays locked against repeat creation.

Network, malformed-success and 500/503 creation responses are uncertain outcomes, not proof of rollback.
The UI preserves the draft and requires Check organizations before a deliberate Create another organization action.
Failed reconciliation keeps creation paused. The refreshed first page does not prove absence; users can load more.
Names alone are never used to match a committed creation, and no mutation is automatically replayed.

## 3. Workspace and switching

/organizations/[tenantId] awaits Next's Promise-based params and renders a protected client workspace.
Every mount/deep link calls GET /tenants/:tenantId and shows only that organization and caller membership.
Changing the tenant ID remounts request state immediately, removing the previous workspace while the next loads.
Late responses cannot restore an old tenant under a new URL. Switching uses the accessible list and URL navigation.

403/2010 means verification required; CSRF 403/2004 remains a safe request rejection.
Missing, foreign, archived, deleted and removed-member resources share the same unavailable state.
429 provides a bounded countdown and explicit retry; 500/503/network reads offer safe recovery without automatic retries.
Next organization routes declare no-store/no-referrer/nosniff response policy; metadata contains no private tenant names.

Organization panels reuse the existing warm light palette and visible focus controls.
Desktop list/create panels stack below 900px; cards/actions and membership fields reflow below 540px.
Labeled inputs, field feedback, status announcements and links support keyboard use.
There are no placeholder invitation, settings, role or membership administration controls.

## Verification limits

The production build includes both dynamic organization routes and the standalone entry point.
Regression coverage exercises client contracts, malformed projections, validation, pagination, duplicate submission,
uncertain-create recovery, access loss, Strict Mode, cancellation and successful/failed tenant switching.
The existing account regression also verifies its organization navigation link.
Configuration tests inspect response policies; they do not prove live Next/Nest header or cookie behavior.
Playwright verified desktop and 375px Chromium layouts, focus and no horizontal overflow. This is not physical-device or cross-engine acceptance.

Installed Next.js guides for dynamic routes, server/client components and custom headers were inspected before implementation.
Playwright is a pinned frontend development dependency for acceptance; runtime dependencies and backend feature code are unchanged.
No retained database, Git index or publication change was made by the agent. The [acceptance record](CHECKPOINT_5_ACCEPTANCE.md) owns the completed local results and remaining limits.
