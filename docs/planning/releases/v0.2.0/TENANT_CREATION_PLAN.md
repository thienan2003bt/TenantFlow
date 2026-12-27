# Tenant creation and owner membership

## Scope and status

First v0.2.0 feature; branch feat/tenant-creation, created from local dev.
Status: checkpoints 2–3 creation and scoped reads are implemented and reviewed with passing offline verification.
POST and both GET operations have passing local SQL acceptance as developer-reported.
The registered AddTenantCreation1798285316639 migration is generated; retained-database application is developer-owned.
[Checkpoint 4 frontend](CHECKPOINT_4_FRONTEND_PLAN.md) is implemented. [Checkpoint 5 acceptance](CHECKPOINT_5_ACCEPTANCE.md)
is complete locally: developer-reported SQL success and 14 focused agent-observed Playwright cases with confirmed cleanup.
This contract proposes concrete implementation choices where the SRS leaves details open.

Result: a verified account creates an organization, becomes its owner and active member in the same transaction,
then lists and opens its organizations. This establishes the membership boundary for later tenant features.

Release order and ownership live in the [release plan](README.md).
Product basis: SRS [organizations](../../../requirements/TenantFlow-SRS.md#52-organization-management),
[memberships](../../../requirements/TenantFlow-SRS.md#53-invitations-and-memberships),
[permissions](../../../requirements/TenantFlow-SRS.md#54-roles-and-permissions)
and [validation rules](../../../requirements/TenantFlow-SRS.md#10-validation-rules).

## API contract: controller and routing first

Use backend/src/tenants/ with TenantsModule, TenantsController and TenantsService.
Public resource name is tenants; the UI calls them organizations.

| Method/path | Input | Successful response |
| --- | --- | --- |
| POST /tenants | JSON object with exactly name | HTTP 201, code 1001, data { tenant, membership }. Returns only after commit. |
| GET /tenants | Optional limit and after query keys | HTTP 200, code 1001, data { items: [{ tenant, membership }], nextCursor }. Empty membership list is successful. |
| GET /tenants/:tenantId | UUID v4 tenant ID | HTTP 200, code 1001, data { tenant, membership } for this caller only. |

All successes use message OK and the existing envelope factory. No session credentials or ORM entities are serialized.
tenant contains exactly id, name, status, createdAt and updatedAt.
membership contains exactly id, status, isOwner and joinedAt, for the requesting user.
IDs are UUID strings, timestamps ISO UTC strings and isOwner is a derived boolean.
Do not return owner email, another member, account IDs, session IDs or deletedAt.

POST name is a single-line Unicode string, 1–100 code points after surrounding whitespace trimming.
Reject null, empty/whitespace-only names, arrays/non-objects, unknown keys, wrong types, unpaired surrogates,
U+0000–U+001F, U+007F–U+009F and U+2028/U+2029. Check forbidden characters before trimming.
Preserve case/interior spaces; no Unicode normalization, HTML rendering or coercion.
Enforce the same parser for DTO validation and direct service calls.

Names are display labels, not global identifiers: duplicate organization names are allowed, including for one owner.
No slug, global name uniqueness or duplicate-name conflict is introduced.
The unique-name comment in root schemas.ts is provisional and does not override this feature contract.
Do not accept caller-supplied ownerUserId, membership, roles, status or tenant ID on creation.

List pagination: limit defaults to 20, accepts decimal integers 1–50, and after is an optional UUID v4 cursor.
Reject unknown/repeated query keys and malformed values with 400. Do not use implicit DTO numeric coercion.
Order by tenant.id ascending, filter tenant.id > after, fetch limit + 1 accessible rows, return at most limit.
nextCursor is the last returned tenant ID only if an extra accessible row exists; otherwise null.
A cursor is an ordering boundary, not permission to access that tenant. No total count is required.
New UUIDs may sort before the current page; refresh restarts the list. This is not a snapshot-pagination guarantee.

## Authentication, errors and shared HTTP policy

All operations require a valid session, active user and stored email verification.
An otherwise valid pending-verification session receives 403/code 2010 FORBIDDEN:
Verify your email before using organizations. It remains logged in and may use account/verification routes.
Invalid/expired/revoked sessions or ineligible/deleted accounts receive 401/code 2003 and stale-cookie clearing.
Check session validity before treating the pending account as an authenticated 403.

An active verified caller without active membership receives the same 404/code 2005 as a missing,
archived or soft-deleted tenant. A removed membership grants no access, even for the stored owner.
Malformed tenant IDs receive 400. Empty lists expose no other tenant data.

FORBIDDEN=2010 is implemented without changing existing values.
The filter recognizes TenantAccessDeniedError and maps its safe 403/2010 response;
ordinary CSRF rejection retains 403/2004. Both examples appear in the generated OpenAPI response.
Do not remap every tenant-path 403 to 2010; early origin rejection must remain 2004.
Document both 403 outcomes in OpenAPI and cover their runtime distinction.

Other errors keep existing contracts: 400/2001 Invalid tenant input.; 413/2006; 415/2007;
429/2008 with Retry-After and matching meta.retryAfterSeconds; 500/3001; 503/3002.
Only invalid authentication clears the cookie; validation, 403/404 and operational failures preserve valid authentication.
The session guard may have renewed the cookie before a later failure.

Integrate /tenants with early no-store, native CSRF, local credentialed CORS, identity-encoded JSON
and the existing 16 KiB write-body limit. No-store must cover parser/auth failures and HEAD as well as success.
HEAD follows GET authorization without a response body. Keep existing auth/profile behavior unchanged.

Declare three method-aware policies: tenants:create (5 attempts/60 seconds), tenants:list (30/60 seconds),
and tenants:read (30/60 seconds), per socket IP. Detail requests share one bucket across tenant IDs.
Admitted auth/DTO failures count; earlier transport/CSRF/parser failures do not. Reuse RateLimitGuard.

The registry selects literal creation/list policies and matches the single-segment detail route,
not a blanket prefix match that assigns unrelated routes the wrong contract.
Touch configure-http.ts, api-endpoint.registry.ts, safe error/OpenAPI helpers and configure-openapi.ts as needed.
Use real DTO classes and additionalProperties: false; document POST's 201, list pagination and private projections.

## Services and helpers

TenantsService owns createTenant, listTenants and getTenants workflows; the detail controller method is getTenant.
tenants-input.ts and tenant-list-input.ts own pure input parsing; tenant-endpoint.ts owns route admission/documentation policy.
Use concise JSDoc, explicit variable types, braced multiline guards and .js relative imports.
Reuse AuthModule exports; do not register another AuthService, SessionService or mail dispatcher.

Recheck authorization after the guard inside READ COMMITTED transactions, using the supplied manager throughout.
Lock the user, then the requesting session, preserving existing auth/profile lock order.
Sample database time after these locks. Reject foreign/missing/revoked/future-created sessions,
or now >= idleExpiresAt/absoluteExpiresAt. Recheck stored user state, deletion and emailVerifiedAt.
A caller object is identification for the recheck, not trusted authorization state.

Create: generate tenant/membership UUID v4 values in the application; use the rechecked user as owner.
Insert active tenant and active creator membership in one transaction using the same database timestamp.
Rollback leaves neither row; commit failure cannot produce success. Do not change account/profile/session state.
Map unavailable persistence through the existing safe 503 boundary; unexpected failures remain safe 500.

List: query via caller-owned active memberships joined to active, undeleted tenants in one scoped statement.
Detail: scope by both tenant ID and caller user ID in the query; lock tenant then membership after caller locks,
using explicit inner joins/lock targets or separate scoped queries in that order.
Recheck active/not-deleted tenant and active/not-removed membership after waits before projecting the result.
Never load an arbitrary tenant and rely on frontend selection to authorize it.

Creation is non-idempotent; independent deliberate submissions may create distinct tenants with the same name.
There is no automatic mutation retry or idempotency-key framework in this slice.
If the response is lost, the UI preserves the draft and requires checking the organization list before explicitly
starting another creation attempt. Do not report a timeout as proof that nothing committed.

## Persistence

Use two new entities and one reviewed forward migration; existing auth/profile tables remain unchanged.
Root enum.ts and schemas.ts remain reference files, not runtime imports or instructions to create unused tables.

| Table | Required columns and constraints |
| --- | --- |
| tenants | id UUID PK; name varchar(100) NOT NULL with char_length 1–100; owner_user_id UUID NOT NULL restrictive FK to users; status checked varchar active/archived, default active; created_at/updated_at finite timestamptz(3), created_at <= updated_at; nullable finite deleted_at >= created_at. |
| tenant_memberships | id UUID PK; tenant_id UUID NOT NULL restrictive FK to tenants; user_id UUID NOT NULL restrictive FK to users; unconditional UNIQUE(tenant_id, user_id); status checked varchar active/removed, default active; finite created_at/updated_at/joined_at timestamptz(3), joined_at required; nullable finite removed_at; ordered timestamps with created_at <= joined_at <= updated_at and removed_at, when present, between joined_at and updated_at. |

Membership status removed iff removed_at is non-null. Active membership has null removed_at.
Index memberships by (user_id, tenant_id) for caller lists; the tenant-first unique constraint supports tenant lookups.
No cascade deletes, eager/lazy relations, globally unique names or tenant ID columns on identity tables.
Use ordinary deletedAt columns so access filters stay explicit.

Ownership is stored on tenants.owner_user_id; the creation transaction must also establish the matching active membership.
This minimal schema enforces parent references/unique memberships; it does not by itself prove an owner is a member.
No endpoint can change ownership, remove members or hard-delete tenants in this branch.
Later ownership/removal work must preserve this invariant transactionally before exposing those mutations.
isOwner alone never grants access without active membership. Roles/permission tables arrive in the next feature.

Explicitly register both entities and the forward migration in backend/src/database/database.options.ts.
Keep synchronize and migrationsRun false. Follow the [migration guide](../../../../backend/src/database/migrations/README.md)
for generation/review/isolated apply-revert-reapply; no retained-database execution is authorized by this plan.

## Checkpoints

Checkpoints 1–4 are implemented and pass offline checks; the SQL gate passed as developer-reported.
[Checkpoint 3 backend instructions](CHECKPOINT_3_BACKEND.md) retain the implementation guide.
[Checkpoint 4 frontend](CHECKPOINT_4_FRONTEND_PLAN.md) is implemented and verified offline.
[Checkpoint 5 acceptance](CHECKPOINT_5_ACCEPTANCE.md) records 14 passing Playwright cases, cleanup and limits.

| Checkpoint | Developer backend work | Agent work and evidence to finish |
| --- | --- | --- |
| 1. Feature/input/schema foundation — complete | Module/controller/service, strict parser/DTO, two entities and shared entity registration are implemented. No active endpoints or migration. | Reviewed and repaired; 41 parser and 27 application-pipe/DTO regressions pass. Full backend offline gate passes. Current SQL acceptance is summarized above. See the [checkpoint guide](CHECKPOINT_1_BACKEND.md). |
| 2. Atomic creation — locally accepted | POST, fresh authorization, atomic owner membership, safe 201/403, HTTP policy and the reviewed forward migration are implemented. | 37 new unit and 18 assembled-HTTP cases pass. The corrected uniqueness fixture now passes in the developer-reported 371-case SQL gate. The checkpoint 2 offline gate passed 743 unit/251 HTTP cases; the browser suite exercises real creation and committed-response loss. |
| 3. Scoped reads — locally accepted | Paginated GET list/detail, strict path/query parsing and membership-scoped authorization are implemented; the missing detail controller route was repaired. | 75 new unit/30 HTTP cases pass; 17 read/race cases are included in the SQL harness; the developer reported all 371 SQL cases passing. Full offline gate: 818 unit/281 HTTP. |
| 4. Frontend integration — offline verified | Report SQL/browser acceptance and answer contract issues; no frontend/test authorship required. | Typed tenant client, organization list/create, protected workspace, account navigation and responsive UI are implemented. Full frontend gate passes 545 tests, including 133 feature cases and 25 browser-harness checks, plus static/build/route checks. |
| 5. Local acceptance — complete | The 371-case PostgreSQL gate passed as developer-reported. Publication/merge remain developer actions. | Fourteen focused headless Playwright cases pass with real Nest/PostgreSQL/Next. Added guarded disposable setup/cleanup, updated validation/docs and supplied commit text. Chromium-only limits and controlled lost-response behavior remain explicit. |

Checkpoint 1 is complete for its input/entity foundation; it is not a usable tenant feature.
The [coverage summary](../../VALIDATION.md#current-evidence) owns observed checks and their limits.
Creation, scoped reads, frontend and required local acceptance have evidence. Hosted CI, publication and release-wide acceptance remain separate.
No checkpoint requires TDD. Tests follow implemented behavior and expose concrete failures for repair.

## Agent-owned frontend

The frontend provides /organizations for paginated accessible organizations and an explicit Create organization form.
It is linked from /account; show a verification action for pending users while keeping account recovery usable.
Create opens /organizations/[tenantId] after a committed 201. This workspace shows only the selected tenant
and caller membership; it must resolve the tenant through the protected detail API.

Switching is explicit navigation to an accessible organization; selected IDs do not live in auth cookies or localStorage
as authorization claims. No server-side active-tenant mutation is needed for this first slice.
Refresh/deep links recheck the API. Later tenant-owned APIs carry an explicit tenant ID and independently authorize it.

Use frontend/lib/tenants/ for typed contracts/client and frontend/components/tenants/ for UI.
Reuse the established credentialed transport, request cancellation, cooldown and safe error handling where practical.
Avoid coupling a new tenant permission decision to display-name/profile state.

Cover empty/loading/paginated lists, strict name validation, saving/success, 401, 403, 404, 429,
unavailable/network failures and uncertain creation. Disable duplicate submissions and ignore aborted/late responses.
An invalid tenant response must not leave a previous tenant's content visible under the new route.
Authentication loss clears tenant state; render names as escaped text; use responsive, keyboard-accessible controls.
No mock organization data or non-working settings/member controls should imply later features exist.

## Verification and completion evidence

Agent adds unit tests beside backend source, HTTP cases under backend/test/http/ and real SQL cases under
backend/test/database/, following existing Vitest harnesses. Frontend cases live under frontend/test/.
Cover parser/direct-call parity, strict projections, transaction failure/commit failure and fresh authorization after waits.
Prove no orphan creation, duplicate membership rejection, restrictive FKs, migration round-trip and A/B tenant isolation
with real PostgreSQL; offline doubles cannot establish those guarantees.

Run npm.cmd run check from backend/ and frontend/ for the completed feature.
The developer reported npm.cmd run test:db passing its 371 cases. Repeat SQL runs use the guarded disposable harness.
The harness must clean its owned container/storage; stop on failure and inspect its cleanup report before retrying.
Migration application to retained tenantflow_dev remains a separate deliberate developer operation.

The automated browser command is npm.cmd run test:browser from frontend/. It builds dedicated apps and uses an owned PostgreSQL target.
Browser acceptance covers verified users A/B with isolated memberships; A creates a second, switches and refreshes;
B cannot list/open A's IDs; pending accounts reach verification instead of tenant data; empty accounts see an empty list.
Check mobile/keyboard behavior and uncertain-create recovery. SQL fixtures cover inactive/removed membership and stale
authorization until real membership administration exists. Record developer reports separately from agent observations.

## Technical basis and limits

Installed interfaces inspected: Nest CLI 12.0.8, Nest 12 dependencies, TypeORM 1.1.2 and the existing Vitest setup.
The local CLI help confirms generate, --flat, --format and --no-spec; no generator was run for this plan.
[Nest CLI](https://docs.nestjs.com/cli/usages) and [modules](https://docs.nestjs.com/modules) explain scaffolding/imports.
[TypeORM transactions](https://typeorm.io/docs/transactions/) requires the supplied transaction manager;
[locking documentation](https://typeorm.io/docs/query-builder/select-query-builder/#set-locking) covers PostgreSQL lock targets.
[Discussion #4810](https://github.com/typeorm/typeorm/issues/4810) is a historical warning about mismatched transaction
repositories, not evidence of a current installed-version defect. SQL/race evidence comes from the developer-reported passing PostgreSQL suite.
