# TenantFlow frontend

An application-owned account and organization UI using Next.js 16.5 App Router, React 19.3, TypeScript 6.0 and Tailwind CSS 4.3.
Node.js 24 and npm are required. TypeScript and ESLint are pinned to versions supported by the current Next lint-plugin peer ranges.
Nest owns accounts, credentials, verification, password reset/change and opaque HttpOnly sessions. No external auth provider is required.

## Run locally

From the repository root, start Compose-managed local dependencies:

~~~powershell
docker compose up -d --wait --wait-timeout 90 postgres mailpit
~~~

Mailpit opens at http://localhost:8025; SMTP listens on localhost:1025. No separate Mailpit process is needed.
Before starting Nest, follow the [backend migration workflow](../backend/src/database/migrations/README.md) to apply pending migrations to its selected local database.
The profile editor requires AddUserProfile1798129539873, which creates user_profiles; passing disposable tests does not apply it locally.
Start the configured Nest API using the [backend guide](../backend/README.md). Preserve its existing database and applied migrations.
From frontend/:

~~~powershell
npm.cmd ci
npm.cmd run dev
~~~

Open http://localhost:3000. The API defaults to http://localhost:14400.
Use localhost consistently: the backend's current development CORS/CSRF origin is http://localhost:3000.
To change the public API origin, create frontend/.env.local from .env.local.example only if it does not already exist.
Restart development after a change. Do not put secrets in NEXT_PUBLIC_ variables.

## Local UI test account

This deliberately public account was created through the local Nest API and its sign-in/session restoration were verified.

| Field | Value |
| --- | --- |
| Email | profile.ui@example.test |
| Password | Ui-Profile-7391!Cedar |
| Last verified state | pending_verification; email not yet verified |

Sign in at http://localhost:3000/auth/login, then open http://localhost:3000/account to test the profile editor.
Pending accounts may edit their own profile. Complete email verification through local Mailpit when an active account is needed.
The temporary HTTP verification session was logged out; no browser profile acceptance is implied.
This account belongs to the current local database and is not automatically seeded by migrations.
For a fresh local database, register these same credentials through the application.
The credentials are intentionally publishable development data; this is not a production account.

## Visual layout

Auth/account pages use a 1280px desktop shell with 24px gutters. [Palette tokens](PALETTES.md) select Orange/Stone for light mode and reserve Cyan/Slate for future dark mode; only the warm light palette is active, with brown primary buttons to distinguish actions from red errors.
The shell remains at least 1200px wide on ordinary desktop viewports of 1280px or wider, allowing for a scrollbar; smaller viewports remain fluid.
Below 900px the panels stack; below 540px profile names and account summary fields also stack. Form controls remain readable rather than spanning the full shell.
Desktop rendering/focus and Chrome iPhone SE shell reflow were observed during [local acceptance](../docs/v0.1.0/RELEASE_ACCEPTANCE_RESULTS.md). Real API reset/change, final-password browser login/restoration and Mailpit notices passed with a disposable fixture that was then removed.

## Pages

| Route | Behavior |
| --- | --- |
| / | Opens sign-in. |
| /auth/register | Submits email/password to Nest; shows generic request acceptance without automatically signing in. |
| /auth/login | Signs in; pending users can continue to verification; active users can view their account or sign out. |
| /auth/verify-email | Captures/scrubs initial and replacement fragment proof; confirms only after a click; supports authenticated resend and safe errors. |
| /auth/forgot-password | Requests reset instructions using email only; always shows generic acceptance for a successful request. |
| /auth/reset-password | Captures/scrubs fragment proof; requires matching new passwords and an explicit submission; success requires fresh login. |
| /account | Restores identity through GET /auth/me; edits the private profile and supports current-session logout, sign out everywhere, password change and organization navigation. |
| /organizations | Lists accessible organizations with cursor pagination and an explicit create form; pending accounts get a verification path. |
| /organizations/[tenantId] | Resolves one protected organization and caller membership; switching uses URL navigation through the organization list. |

Registration accepts the backend's password policy: 8–128 Unicode code points with uppercase/lowercase ASCII, a digit and a symbol.
The frontend preserves passwords exactly; backend validation and blocklist checks remain authoritative.
New accounts attempt verification delivery after commit. Duplicate registrations preserve credentials and send no additional email.
The local mail adapter uses Mailpit; see the backend guide for delivery behavior and acceptance.

Verification, password reset and authenticated password change success end previous sessions. Sign in again afterward.
Reset confirmation sends only token/password; the repeated password remains local. Passwords are preserved exactly.
A 400/code 2001 response can mean a rejected password or invalid/expired/used proof; retain proof to allow correction.
Reset-specific messages offer a new link without exposing backend details. Failed requests are never automatically replayed.
Proof is kept only in component memory; refreshing a scrubbed link requires reopening the email or requesting another one.
Opening a replacement fragment in the mounted reset page clears old inputs and cancels its previous request before explicit resubmission.
No session credentials, passwords or proof are written to browser storage.
Client navigation and account displays are UX; backend guards and database state enforce access.
Organization creation and a minimal protected workspace are implemented; settings, invitations and membership administration remain later release features.

## Organizations

Open /organizations from the account page. Active verified accounts can create an organization, list their memberships and open a workspace.
The UI uses the existing Nest API and HttpOnly cookie; selection stays in the URL and never becomes an authorization claim.
Refresh restarts the bounded list; Load more follows UUID order. Duplicate names are allowed and distinguished by IDs.
All names render as plain text. Names accept 1–100 Unicode code points after trimming, with forbidden controls rejected before trimming.

Creation navigates only after a validated 201. A receipt remains available if navigation fails.
An uncertain POST preserves the draft and pauses resubmission; Check organizations reloads the first page before a deliberate new attempt.
An empty first page or a duplicate name cannot prove whether an earlier attempt committed. There are no automatic retries.
Changing workspace IDs clears old content immediately and aborts old requests; 401 removes tenant state and offers sign-in.
Verification-required 403 preserves authentication; missing/foreign/inactive access shares one unavailable view.
Fourteen focused headless Playwright cases now pass against real Nest/PostgreSQL and the production frontend, including cookies, tenant isolation and a lost response after a real commit. The SQL gate passed as developer-reported; [checkpoint 5](../docs/planning/releases/v0.2.0/CHECKPOINT_5_ACCEPTANCE.md) owns the evidence and limits.

## Basic profile editor

Edit profile explicitly loads GET /profile. The form edits optional firstName, lastName and plain-text bio.
Names use a two-column desktop layout and stack on mobile. Saved names fall back to the account email when empty.
Canonical no-ops disable Save; PATCH sends only changed fields and the loaded expectedRevision. Blank values clear fields to null.
Successful saves use the returned canonical fields/revision. Later edits remove the old success notice.
Client validation matches Unicode code-point limits, allowed controls, trimming and bio line-ending normalization.

The response reader validates private projection, revision bounds and canonical timestamps; shared requests require response no-store.
A 409 preserves the draft and pauses Save. Network, malformed-success and 500/503 responses also require an explicit reload.
Reload replaces local edits; its warning stays visible. Failed reloads preserve the draft and do not resume a paused save.
Profile requests share account pending/cooldown/cancellation handling. All profile/password inputs and competing actions lock during requests.
A 401 removes account/profile state, including current-session logout denial. Profile saves preserve unrelated password drafts.
No visibility selector is implemented; profiles remain private. The developer confirmed Edit profile works after applying the local migration. Browser save/refresh/clear and two-tab conflict recovery passed during local release acceptance; DOM/fetch coverage remains distinct.
Use the [local UI account](#local-ui-test-account) for manual acceptance: save/refresh/clear, then use two tabs to confirm stale-save recovery.

## Authenticated password change

The account form requires current/new/repeated passwords and sends only currentPassword/newPassword to POST /auth/password/change.
Local validation preserves exact values and checks code-point bounds, matching confirmation and a different replacement.
Nest verifies current proof and atomically retires all sessions/reset links. Success removes caller/form state and offers sign-in.
A 400 preserves the signed-in account; a 401 removes stale caller state. Password fields clear after each submitted attempt.
The form and logout share pending/cooldown admission; ambiguous failures are never automatically retried.
Changed-password notices use the existing stored-recipient delivery service after commit. Mailpit remains Compose-managed.
The automated flow passes. Live password change and fresh login passed as developer-reported on 24 December 2026.
Local release acceptance subsequently verified real API password replacement, final-password browser login/restoration and Mailpit notices. Password-replacement form submission remains developer-reported; see the [results](../docs/v0.1.0/RELEASE_ACCEPTANCE_RESULTS.md).

## Sign out everywhere

The account action sends {} to POST /auth/logout-all, using the browser-managed cookie. It includes the current browser.
Success removes the account/password form, displays a success notice and offers sign-in. The password stays unchanged.
A 401 removes stale identity without claiming global success. Network/500/503 failures preserve local identity for an explicit retry.
Check again displays the latest GET /auth/me result, replacing prior action feedback after successful or failed restoration.
Account session/password actions and profile requests share pending/cooldown handling; duplicate submissions and automatic retries are suppressed.
DOM/fetch regression tests cover transport, errors, cancellation and shared admission. Local independent-browser sign-out acceptance passed; see the release results above.
For manual acceptance, log the same synthetic account into two separate browser profiles, invoke Sign out everywhere in one,
then refresh /account in both: expect sign-in. Log in again with the unchanged password: expect restored account access.
Use existing Compose services and preserve retained data; the action sends no mail and needs no additional Mailpit process.

## Request flow and structure

~~~text
Next App Router page -> client form -> typed Nest API client
  -> backend middleware/guard/pipe -> controller -> service/database
  -> safe response -> local UI state
~~~

app/ holds server route wrappers, metadata and layout. components/auth/ and components/tenants/ hold interactive screens and forms.
lib/auth/ holds the API client, proof capture, safe outcome messages and request/cancellation/cooldown handling.
Account and organization pages read the current session; lib/tenants/ owns typed tenant traffic and independent request streams. Confirmation and resend require explicit user actions.
The server-rendered pages are dynamic; auth/account/organization responses declare no-store and no-referrer behavior.

## Checks

~~~powershell
npm.cmd run check
npm.cmd run test:watch
npm.cmd run test:auth-client
~~~

check runs Next route type generation, TypeScript, ESLint, formatting, Vitest, a production build and compiled-route smoke checks.
Tests use DOM/fetch doubles. The build smoke verifies dynamic account/organization routes and the standalone Docker entry point.
Frontend text files use LF through .gitattributes, matching Prettier and preventing Windows checkout formatting failures.
Actual browser cookies, CSRF/CORS, response headers and email-button delivery need integrated acceptance against a running backend.
Current observed evidence and limits belong in the [coverage summary](../docs/planning/VALIDATION.md).

Vitest covers account/organization logic and DOM behavior. Playwright adds real Chromium desktop/mobile-viewport, cookie and browser/API isolation evidence; other browser engines, physical devices and email delivery are outside this tenant suite.

## Headless browser acceptance

From frontend/, install the pinned browser once, then run the explicit acceptance command:

~~~powershell
npx.cmd playwright install chromium
npm.cmd run test:browser
~~~

This requires backend/frontend dependencies, Docker Desktop, postgres:17 and free localhost ports 3000/14400.
The wrapper builds Nest/Next, runs all registered migrations on a labelled disposable PostgreSQL target, seeds fixture actors
and starts dedicated servers. Each case owns fresh actors/data through Playwright fixtures and small page objects.
Playwright uses its own headless Chromium contexts and never controls your Chrome window.
The suite keeps production guards, real cookies/CORS and SQL writes; its lost-response case intentionally interrupts transport.
The wrapper stops owned processes and removes its verified container/tmpfs storage on success or failure.
It rejects occupied ports and never reuses a retained API/database. Failure logs, screenshots and traces stay ignored under test-results/.
Direct playwright test invocation requires the owned wrapper environment. Routine npm.cmd run check remains offline.
Use npm.cmd run test:browser -- --list for offline discovery, -- organizations/isolation.spec.ts for one spec, or -- --grep @network for controlled network recovery.
The [suite organization guide](e2e/README.md) explains the behavior folders, test fixtures and page objects.
Agent-run acceptance requires explicit permission for that run; the [acceptance record](../docs/planning/releases/v0.2.0/CHECKPOINT_5_ACCEPTANCE.md) contains scenarios and limitations.

## Production and Docker

~~~powershell
npm.cmd run build
npm.cmd start
~~~

The Docker image uses Node.js 24 and Next's standalone output, runs as the node user and exposes port 3000.
Set NEXT_PUBLIC_API_ORIGIN as a build argument to a browser-accessible HTTPS API origin outside loopback development.
Next embeds this public setting at build time: rebuild the image to change it. No provider keys or private build secrets are used.
Root Compose retains the existing PostgreSQL service/volume, manages Mailpit and builds the frontend; it does not start the Nest API.
Existing private environment files were preserved; obsolete provider values are unused.

The inherited [license](LICENSE) is retained for provenance. The old template screens/assets and provider integration were removed.
