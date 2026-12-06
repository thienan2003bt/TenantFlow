# Start here

TenantFlow has an application-owned Next.js account UI and a separate Nest API with PostgreSQL.
Use Node.js 24, npm and Docker Desktop with Linux containers when you need local PostgreSQL.
See the [documentation index](../README.md) for requirements, architecture and verification evidence.

## 1. Backend and database

Use the [backend guide](../../backend/README.md) for environment settings, startup and migration ownership.
Preserve existing backend/.env values, applied migrations and PostgreSQL volumes.
If the existing development PostgreSQL service is stopped, start it deliberately from the repository root:

~~~powershell
docker compose up -d postgres
~~~

Start the configured API from backend/:

~~~powershell
npm.cmd ci
npm.cmd run start:dev
~~~

The documented local API is http://localhost:14400. Development Swagger is http://localhost:14400/docs.
Do not infer schema readiness from the greeting/health response; follow the migration guide if your schema is missing.

## 2. Frontend

From frontend/:

~~~powershell
npm.cmd ci
npm.cmd run dev
~~~

Open http://localhost:3000, which matches the backend's local CORS/CSRF origin.
Registration, sign-in, account/session reads, verification and resend use the Nest API directly.
No auth-provider project or keys are needed. See the [frontend guide](../../frontend/README.md) for routes and behavior.

The frontend defaults to http://localhost:14400. For another allowed API origin, use frontend/.env.local:

~~~dotenv
NEXT_PUBLIC_API_ORIGIN=http://localhost:14400
~~~

This setting is public and embedded during builds. See [environment loading](ENV_AND_GITIGNORE_SETUP.md).

## 3. Checks

Run npm.cmd run check independently from frontend/ and backend/ for their local gates.
The [coverage summary](../planning/VALIDATION.md) distinguishes observed checks, developer reports and acceptance still needed.
The frontend suite uses DOM/fetch doubles; full browser/API/mailbox acceptance remains a separate step.

For a frontend image, run docker compose config --quiet and docker compose up -d --build frontend from the root.
Compose does not start Nest. The API origin is a frontend build argument; root .env.example documents its default.
Stop your owned app processes with Ctrl+C. Preserve PostgreSQL storage; do not use volume-removal commands for routine shutdown.
