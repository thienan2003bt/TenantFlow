# Delivery roadmap

TenantFlow is a modular SaaS learning project. This page shows delivery order, not a task backlog.
The [SRS](../requirements/TenantFlow-SRS.md#24-canonical-release-boundaries) owns release scope.

## Current state

The Nest backend supports protected registration, password login, caller reads, idle renewal, logout,
transactional account-state revocation and bounded session retention cleanup.
Login/session checkpoints 1–5 are complete for local implementation and acceptance. Unit, HTTP, isolated PostgreSQL,
compiled startup, real browser and Swagger checks pass; see the [PR plan](../v0.1.0/AUTH_LOGIN_SESSIONS_PR_PLAN.md)
and [verification evidence](VALIDATION.md). PR publication and merge remain developer actions.

The current identity slice is [email verification](../v0.1.0/AUTH_EMAIL_VERIFICATION_PR_PLAN.md).
Confirmation and authenticated request/resend are implemented, including bounded local SMTP and frontend button/link preparation.
Checkpoints 2–3 database/Mailpit acceptance passed as developer-reported. Registration-triggered delivery is implemented.
Checkpoint 4 implements an application-owned Next.js account/verification UI using the existing Nest API and HttpOnly sessions.
The old provider/template runtime is removed. Frontend checks pass; real frontend/Nest/Mailpit acceptance is developer-reported passed.
Manual token cleanup retains seven days after expiry/consumption and deletes at most 100 rows per invocation.
Email-verification checkpoints 1–5 are complete for local implementation/acceptance: offline checks, 142 PostgreSQL tests
and both compiled retention commands passed. Publication/review/merge remain developer actions.
Scheduling, tenant-owned business APIs and production readiness are separate work.

## Delivery sequence

1. Foundation: application setup, configuration, PostgreSQL and reviewed migrations.

2. Identity: registration, login, session resolution, caller read, logout and email verification/account activation.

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

## Using this sequence

Deliver a small usable feature with the validation, integrity and tests it needs.
A schema, template screen or SDK does not establish a completed product feature.
Detailed PR plans and proposed cases belong in the chat and tests.

Development-only Swagger/OpenAPI supports testing the implemented API; see the backend guide for usage.
Hosting remains undecided; the local topology is not a production deployment design.

See the [backend guide](../../backend/README.md) for commands and the
[coverage summary](VALIDATION.md) for observed verification.
