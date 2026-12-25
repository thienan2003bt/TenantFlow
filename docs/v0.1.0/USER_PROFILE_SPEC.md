# Basic user profile specification

Branch: feat/user-profile. Target: dev. Baseline: a04dd23, merged sign-out-everywhere PR #17.
Status: checkpoints 1–4 are complete for local implementation, automated verification and branch review against dev a04dd23. The developer confirmed Edit profile works after the local migration repair; broader browser scenarios remain unverified. Publication remains developer-owned.
Backend and frontend use implementation-first work followed by regression coverage; no TDD. The /account editor consumes the verified GET/PATCH contract.
The agent does not create branches, stage, commit or publish.

## Purpose and scope

Allow a signed-in person to read and edit their own basic profile across all future tenants.
The [release plan](../planning/releases/1.0.0/VERSION-PLANNING.md#version-010---authentication) places this in v0.1.0.
The [SRS](../requirements/TenantFlow-SRS.md#24-canonical-release-boundaries) owns release boundaries.
The root [UserProfile reference](../../schemas.ts) is a design candidate, not an instruction to implement all its fields.

This slice contains optional first name, last name and bio. These fields are private to the account holder in this release.
Email/verification/status/password changes, avatar uploads or external image URLs, phone, birth date, location, preferences,
public profile lookup, tenant roles and administrative editing remain outside this contract.
A profile edit preserves account eligibility, credentials, sessions and verification/reset proof. It sends no mail.
Existing session renewal may occur through SessionGuard; editing does not revoke sessions or require password reauthentication.

## API contract

| Operation | Request | Success |
| --- | --- | --- |
| GET /profile | Existing HttpOnly session; no request payload or target ID. | 200/code 1001/message OK/data { profile }. |
| PATCH /profile | JSON expectedRevision plus at least one editable field. | 200/code 1001/message Profile updated./data { profile }. |

Only the server-resolved user/session identify the target. Never accept userId, id, tenantId, email or a client-selected account.
Both active and pending_verification, non-deleted accounts may use this account feature. This grants no tenant access.
Do not expand GET /auth/me or login payloads; their existing safe caller contract stays intact.
Return an explicit profile DTO with only firstName, lastName, bio, revision, createdAt and updatedAt.
Fields are always present in responses. Names/bio are string or null; timestamps are UTC ISO 8601 or null for an unpersisted profile.
Do not return an ORM entity, user ID, credential, session metadata or other relationships.

An account without a profile row receives all three fields null, revision 0, createdAt null and updatedAt null.
This is a normal 200, not a 404; reading does not create or backfill a profile row.
GET may renew the existing session through normal guard behavior, but performs no profile mutation.
The first meaningful save creates the row at revision 1. Registration and login do not create profile rows.

## Editable input

| Field | Contract |
| --- | --- |
| firstName | Optional string or null; at most 100 Unicode code points after trimming. |
| lastName | Optional string or null; at most 100 Unicode code points after trimming. |
| bio | Optional plain-text string or null; at most 500 Unicode code points after line-ending normalization and trimming. |
| expectedRevision | Required JSON integer from 0 through 2147483647; never coerce a string, boolean or null. |

Omitted editable fields retain their stored values. Explicit null, an empty string or input containing only otherwise allowed whitespace clears that field to null.
At least one editable field must be present; {} and a body containing only expectedRevision are invalid.
Reject arrays, scalar/null bodies, unknown/reserved fields, wrong types, unpaired UTF-16 surrogates and embedded NUL.
Trim surrounding Unicode whitespace without Unicode normalization or case conversion. Preserve interior spaces and supplementary characters.
Names are single-line; reject control characters, line/paragraph separators and DEL. Do not impose ASCII-only or letters-only names.
For bio, normalize CRLF and bare CR to LF before trimming/length checks; allow LF and tab, reject other controls and DEL.
Treat controls as U+0000–U+001F and U+007F–U+009F; names also reject U+2028/U+2029.
Bio has no HTML/Markdown rendering contract; clients display it as escaped text.
Validate supplied text before trimming can hide disallowed controls. Length limits apply to the resulting canonical text.
The service boundary enforces these rules for direct callers too. DTO defaults must not turn omitted fields into null updates.

## Revision and write semantics

revision is the change counter for this profile, independent of session state, User.updatedAt or an API release number.
Clients submit the last revision they read as expectedRevision. A missing row has effective revision 0.
A write with a different expectedRevision returns 409/code 2009 REVISION_CONFLICT, data null and a fixed safe message:
Profile changed. Reload it and try again.
Never silently overwrite newer values, automatically merge a stale form or automatically retry a mutation.

After a current-revision write changes canonical stored values, increment revision once and return the committed profile.
A current-revision no-op returns the current profile without changing revision or updatedAt.
A stale-revision no-op still conflicts; compare the revision before deciding whether values changed.
An all-null save against the initial empty profile remains unpersisted at revision 0.
An existing row remains present when every field is cleared; its revision never returns to 0 and createdAt is preserved.
A write at the maximum stored revision fails safely without wrapping or changing fields; use safe 500, not false success.
Revision counters alone do not enforce conditional writes; check the supplied revision within the protected write transaction.
ETag/If-Match support is not part of this slice.

## Authorization, transactions and persistence

Keep this workflow in backend/src/profile/, with a thin controller, concrete input/output DTOs, service and entity.
Reuse the existing session/cookie/validation components through explicit module imports/exports; do not duplicate AuthService
or the auth dispatcher and its lifecycle merely to make the guard injectable. Register the feature in AppModule.

For both operations, recheck authorization transactionally after the guard. In READ COMMITTED, lock user, requesting session
and then the existing profile row, in that order. Use the supplied manager for every read/write inside the transaction.
Sample database time after the authorization locks; reject ineligible/deleted users and missing, foreign, revoked,
future-created, idle-expired or absolute-expired requesting sessions. Expiry equality is invalid.
The user lock also serializes first-save attempts when there is no profile row to lock.
Compare expectedRevision, canonicalize the patch against stored values and commit the whole write or nothing.
Creation uses one database time for both timestamps. Changed writes preserve createdAt and keep updatedAt monotonic.
Rollback/commit failure preserves the previously stored fields/revision/timestamps. Return success only after commit.
Login, logout, password changes and account-state changes retain the shared user-first lock order.

Create user_profiles with user_id UUID as both primary key and restrictive FK to users.id; no separate profile UUID is needed.
Store first_name/last_name as nullable varchar(100), bio as nullable varchar(500), and revision as a positive integer.
Use finite timestamptz(3) created_at/updated_at, requiring created_at <= updated_at. Maintain updates explicitly.
Database constraints reject non-null empty fields and invalid revision/length/timestamp states; service rules own canonical text normalization.
One primary key enforces at most one profile per user. No tenant ID, cascade deletion, lazy/eager relationships or speculative indexes.
Add one reviewed forward migration and explicitly register the entity/migration in the shared DataSource options.
Existing accounts start without a profile row. Preserve all existing tables, rows, applied migration history and volumes.
Follow the [migration guide](../../backend/src/database/migrations/README.md); no retained-database operation is authorized by this specification.

## Shared HTTP behavior

The new path is outside /auth: it must receive the existing CSRF, safe JSON/error, cookie and no-store behavior explicitly.
Credentialed local CORS remains limited to http://localhost:3000; allow PATCH in its preflight method list.
Profile writes require application/json, identity encoding and the existing 16 KiB body limit before controller work.
All responses, including early/parser/auth failures, use no-store and the existing safe envelope where a body is present.
Missing/invalid authentication is 401/code 2003 and clears its stale cookie; transaction recheck failures use the same contract.
Operational 500/503, validation and conflict failures preserve otherwise valid authentication; the guard may already have renewed it.
Use independent socket-IP buckets: profile:read, thirty attempts per sixty seconds; profile:update, ten per sixty seconds.
Count admitted attempts, including auth denial/DTO failures. Earlier CSRF/media/parser failures do not count. Expose Retry-After.

REVISION_CONFLICT=2009 represents stale profile writes without renumbering existing codes. The shared filter and OpenAPI definitions support 409.
Policy selection uses path and method to distinguish GET/PATCH quotas and errors; HEAD retains GET authorization semantics.
Document GET/PATCH security, exact response DTOs, optional/nullable fields, revision conflicts and safe error responses.
Expected errors: 400/code 2001 Invalid profile input.; 401/2003; 403/2004; 409/2009; 413/2006; 415/2007;
429/2008 with matching Retry-After/meta.retryAfterSeconds; 500/3001; 503/3002. Parser/media errors are write-specific.
Profile policy integration must preserve the existing auth routes and their body, admission and error contracts.

## Checkpoints and ownership

| Checkpoint | Scope | Completion evidence |
| --- | --- | --- |
| 1. Backend implementation — complete | Routes, DTOs, service, entity, forward migration, module wiring, shared transport/error support and OpenAPI. | The contract works through the real application; static/build checks pass; migration SQL is reviewable. |
| 2. Backend verification — complete | Add post-implementation unit/HTTP/PostgreSQL cases, repair confirmed defects and update evidence. | Offline gate passes; migration/SQL/rollback/race evidence is recorded separately after an authorized disposable run. |
| 3. Frontend — automated verification complete | /account editor, typed profile client, normalization and post-implementation regressions. | All 384 frontend tests and the full static/build gate pass; live browser profile acceptance belongs to closeout. |
| 4. Review and closeout — complete with recorded limits | Reviewed dev...HEAD plus pending docs, reran backend/frontend offline gates and recorded developer-reported editor recovery. | No new runtime defects confirmed; earlier PostgreSQL evidence retained. Extended browser scenarios, hosted CI and deployment are unverified. |

Checkpoint 1 implements both operations, revision conflicts, strict partial input, shared write transport and Swagger definitions.
GET never inserts a profile; PATCH keeps omitted fields, handles explicit clears and returns committed results without ending sessions.
Offline checks and all 337 PostgreSQL cases pass, including 24 new update/rollback/race cases. The [coverage summary](../planning/VALIDATION.md#basic-profile-read) owns evidence and limits.
Checkpoint 3 adds 111 helper/client/account regressions. Live profile/browser acceptance remains distinct from DOM/fetch tests.
Backend completion must demonstrate own-account isolation, active/pending eligibility, initial empty reads, partial updates,
explicit clearing, strict Unicode/type limits, no-op behavior, revision conflicts and fresh state after lock waits.
Concurrent first saves and edits using the same revision cannot both overwrite each other; revocation before the write's
recheck prevents mutation. Failed persistence must preserve fields/revision/account state and valid cookies.
HTTP evidence must exercise real module wiring, credentialed PATCH preflight, CSRF, 16 KiB/media admission, 401/409 mapping,
no-store, readable Retry-After and generated OpenAPI. Those backend checks pass; the coverage summary distinguishes SQL, doubled HTTP and live acceptance.
Database suites and browser acceptance require [permission for each agent run](../../AGENTS.md#developer-run-database-and-browser-acceptance).

## Profile expansion after v0.1.0

The current PATCH accepts only firstName, lastName and bio. Additional fields are deferred with the user's agreement to the [account-enhancement roadmap](../planning/ROADMAP.md#account-enhancements-after-v010).
The future privacy field is named visibility and describes who can view profile data; it is distinct from account eligibility on User.status.
The current API has no visibility field or audience selection. Profiles remain private; later work defines audiences and read authorization before adding the control.
Do not add unused nullable columns or change the existing applied migration. A later implementation introduces its own forward migration and API/privacy rules.

## Frontend direction for checkpoint 3

Keep /account and place Profile before session/password actions. An explicit Edit profile action loads the saved profile.
Show names side by side on larger screens and stacked on mobile, followed by a multiline bio, Save changes and Cancel.
Use saved names as the display name, falling back to account email. Keep revision metadata internal to the client.
GET and PATCH share the account request lock, cancellation and cooldown; send only changed fields with the loaded expectedRevision.
Loading, saving, success, validation, unavailable/network, authentication-loss and stale-revision states need explicit UI behavior.
Conflicts and uncertain saves preserve the draft and pause saving until an explicit reload; no automatic mutation retry.
Reload clearly warns that it replaces local edits. Authentication loss clears the editor with the account state.
There is no visibility selector while the API supports only firstName, lastName and bio.

## Technical basis

- [Nest modules](https://docs.nestjs.com/modules): explicit imports/exports for shared providers; official [source](https://github.com/nestjs/docs.nestjs.com/blob/master/content/modules.md).
- [TypeORM transactions](https://typeorm.io/docs/transactions/): explicit isolation and the supplied transaction manager.
- [TypeORM update-lock discussion](https://github.com/typeorm/typeorm/issues/2848): historical warning to verify actual conditional-update behavior, not evidence of a current regression.

Both backend operations are implemented; use the coverage summary for actual database/browser verification.
The frontend editor and regression coverage are implemented. The developer confirmed editor recovery; browser save/clear/conflict scenarios were not separately observed. Checked against installed Nest 12/TypeORM 1.1 and Next 16.5/React 19.3 interfaces.
