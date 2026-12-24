# TenantFlow

TenantFlow is a B2B workspace project for organizations, members, customers and project work.
It is also a portfolio project for learning application-owned authentication and tenant-safe backend design.

## Current application

The NestJS backend uses PostgreSQL, TypeORM and Argon2id.
It supports protected registration, strict DTO validation and a bundled password blocklist.
Registration creates a pending account and attempts verification email after commit without signing the user in.
Login, opaque sessions, caller reads, logout and email confirmation are implemented.
Password-reset request/confirmation, authenticated password change, sign out everywhere, local mail delivery and bounded manual token retention are implemented.

The rebuilt Next.js 16/React 19 account UI calls Nest directly for registration, login, verification, resend, password recovery/change and current/account-wide logout.
It restores current identity through the Nest session cookie. No external auth provider is required.
Authenticated profile reads/partial updates support first name, last name and bio with revision checks; the profile editor is the next frontend checkpoint.
Tenant-owned business APIs and dashboards remain separate work.

## Run locally

Use the [backend guide](backend/README.md) for configuration, startup and browser checks.
Use [Start Here](docs/setup/START_HERE.md) for the frontend, development PostgreSQL and Compose-managed Mailpit.
Preserve local environment files and existing PostgreSQL volumes.
Schema changes follow the [migration workflow](backend/src/database/migrations/README.md).

## Repository

- backend/: Nest application, migrations and backend tests.

- frontend/: independent Next.js App Router account application, TypeScript, Tailwind and frontend tests.

- docs/: product requirements, architecture and setup documentation.

- schemas.ts and enum.ts: model references, not executable migrations.

## Understand the design

The [documentation index](docs/README.md) helps you find the right guide.
The [SRS](docs/requirements/TenantFlow-SRS.md) owns product scope.
[Backend requirements](docs/requirements/BACKEND_REQUIREMENTS.md) own the accepted auth contract.
[Backend conventions](docs/architecture/BACKEND_CONVENTIONS.md) explain responsibility placement.

Tenant-owned access must check membership and permissions on the server.
A selected organization in the UI does not authorize a request.

## Verification and direction

From backend/, run npm.cmd run check for static checks, HTTP tests and the build.
Run npm.cmd run test:db for the disposable PostgreSQL integration suite.
The [coverage summary](docs/planning/VALIDATION.md) distinguishes automated evidence from browser/hosted behavior.

The [roadmap](docs/planning/ROADMAP.md) shows the delivery sequence.
Development Swagger/OpenAPI documents the implemented Nest auth routes.
Run npm.cmd run check from frontend/ for its type/lint/test/build gate. Real integrated browser acceptance remains separate.
Hosting and tenant business features follow the current identity slice.
