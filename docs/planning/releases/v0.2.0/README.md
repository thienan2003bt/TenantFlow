# v0.2.0 - Tenant management

## Goal and current status

Deliver independent organizations with tenant settings, invitations, membership management,
tenant roles and server-enforced permissions. A global account or selected organization never grants tenant access.

v0.1.0 local acceptance is complete; its [results](../../../v0.1.0/RELEASE_ACCEPTANCE_RESULTS.md)
retain the hosted-CI, container-build and production limits. Tenant creation, owner membership and scoped reads are implemented
and verified offline. The organization frontend and local tenant acceptance are complete: the developer reported SQL passing
and the agent observed 14 focused Playwright cases pass. The remaining release deliverables are pending.
No delivery dates or release-publication claims are introduced here.

The [SRS](../../../requirements/TenantFlow-SRS.md) owns product requirements;
[version planning](../1.0.0/VERSION-PLANNING.md#version-020---tenant-management) owns the release boundary.
This directory owns the requested release work plan and first feature checkpoints.

## Delivery order

Each row is a feature-sized change with its own backend implementation, agent-owned frontend/tests/docs,
and explicit local acceptance. Split a row further when its concrete contract is prepared.

| Order | Work | Usable result and completion boundary |
| --- | --- | --- |
| 1 | [Tenant creation and owner membership](TENANT_CREATION_PLAN.md) | Verified account creates an organization atomically with its own active membership; can list and open only accessible organizations. First branch: feat/tenant-creation. |
| 2 | Tenant authorization foundation | Define initial owner/admin/member roles, independent permission keys and tenant-safe assignments. Bootstrap owners into the role model without losing existing ownership or memberships. Enforce permissions on existing routes before privileged settings or invitation writes ship. |
| 3 | Tenant settings and lifecycle | Authorized settings reads/updates, concurrency-safe edits, archive/restore and clear switching/unavailable states. Store settings separately from membership; preserve membership/history. Define the editable fields and lifecycle policy in this feature's contract. |
| 4 | Invitation lifecycle | Authorized issue/resend/revoke, required email delivery, expiry, target-email-bound acceptance/rejection, replay/concurrency safety and atomic membership/role assignment. Use the established mailer; keep invitation policy with its feature. |
| 5 | Membership administration | Paginated member list, authorized role changes, removal and leave. Protect the last owner and require explicit ownership transfer before owner departure; serialize concurrent changes. Define any multi-owner policy before extending initial single ownership. |
| 6 | Release acceptance | Exercise two independent tenants, different roles for the same user, prohibited cross-tenant access, invitation delivery/replay/expiry, settings isolation and access loss after membership changes. Record actual evidence and remaining release limits. |

Authorization starts with the first tenant read. Row 2 expands that foundation into the role/permission model;
it is not permission to postpone isolation until later. Invitation acceptance establishes membership before access.

The first branch deliberately excludes invitation mail, custom role editors, subscriptions, billing,
customer/project APIs, platform administration and additional account-profile fields.
These are not prerequisites for demonstrating tenant creation.

## Ownership and working rhythm

| Owner | Responsibility |
| --- | --- |
| Developer | Implement new backend behavior from small instructions: routes/DTOs, services, persistence and reviewed migrations. Run generators and retained-database migration operations. |
| Agent | Inspect implementation, repair confirmed defects in scope, implement frontend, add backend/frontend tests after implementation, run offline checks and maintain docs. |
| Developer by default | Execute PostgreSQL suites and real browser/Swagger/Mailpit acceptance using the supplied procedures. Agent execution requires explicit permission for that run. |

Use implementation first, then focused regression coverage. A backend handoff does not require the developer
to implement the frontend or author the test suites. Give one immediate backend checkpoint at a time.
Agent frontend implementation starts once its API contract and backend behavior are ready.

The first feature has five [checkpoints](TENANT_CREATION_PLAN.md#checkpoints).
[Checkpoint 1](CHECKPOINT_1_BACKEND.md) is complete for the feature/input/entity foundation with 68 passing regressions.
Checkpoint 2 atomic creation and checkpoint 3 scoped reads pass offline checks; their SQL gate passed as developer-reported.
[Checkpoint 3 scoped reads](CHECKPOINT_3_BACKEND.md) and its [service companion](CHECKPOINT_3_SERVICE.md) pass offline review.
[Checkpoint 4 frontend](CHECKPOINT_4_FRONTEND_PLAN.md) is implemented; all 545 frontend tests and production build pass.
[Checkpoint 5 local acceptance](CHECKPOINT_5_ACCEPTANCE.md) is complete: developer-reported SQL success and 14 passing
agent-run Playwright cases with confirmed cleanup. The repeatable headless command is npm.cmd run test:browser in frontend/.
Next feature is tenant authorization foundation; Git publication and later release deliverables remain separate.

## Release completion

All six tenant-management deliverables in version planning must have working backend/frontend behavior
and recorded evidence. Completing the first branch alone does not complete v0.2.0.

The exit criterion is multiple tenants operating independently. Demonstrate server enforcement through real
database and browser evidence as well as automated offline tests. A hidden button, schema or passing build
alone cannot establish isolation or release completion.

Update [validation](../../VALIDATION.md) only with observed or explicitly developer-reported results.
Use the [migration guide](../../../../backend/src/database/migrations/README.md) for schema operations;
retain existing rows, migration history and volumes. Deployment and publication remain separately reported.
