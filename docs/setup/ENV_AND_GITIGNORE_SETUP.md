# Environment and ignore rules

The frontend uses a public Nest API origin. Nest owns private application/database settings and validates its startup configuration.
No external auth-provider credentials are used.

## Files and consumers

| File | Consumer | Purpose |
| --- | --- | --- |
| frontend/.env.local | Next.js in frontend/ | Optional public API origin; copy .env.local.example only when creating a new file. |
| backend/.env | Nest ConfigModule from backend/ | Application, database and frontend verification-link configuration. Preserve existing values. |
| Root .env | Docker Compose interpolation | Frontend public build argument, with a documented default in root .env.example. |
| docker-compose.yml | Docker Compose | Existing PostgreSQL service/volume and the frontend image. It does not start Nest. |
| CI | Independent frontend/backend gates | No provider keys are required for the frontend build or image. |

## Public frontend configuration

NEXT_PUBLIC_API_ORIGIN defaults to http://localhost:14400.
Use a browser-accessible absolute HTTPS origin, or loopback HTTP for local work, without credentials, path, query or fragment.
The API client never derives the destination from the current page's query/fragment.
Next embeds NEXT_PUBLIC_ values during the build. Restart development or rebuild the production image after changing this value.
Do not place secrets in frontend public variables.

The Dockerfile accepts NEXT_PUBLIC_API_ORIGIN as a build argument and uses Next standalone output under Node.js 24.
No private build-secret mount or provider runtime key is required.
The frontend .dockerignore excludes local environment files, dependencies, keys and generated output.
Old private environment files were preserved; obsolete provider settings are unused by the new app.

The backend's current development CORS/CSRF origin is http://localhost:3000; use that hostname and port for the UI.
The server-owned FRONTEND_VERIFICATION_URL defaults to http://localhost:3000/auth/verify-email.
It carries proof in a fragment; the frontend captures and removes it before an explicit confirmation POST.

## Ignore behavior and private backend settings

Root/frontend ignore rules cover local env files, dependencies, Next output, logs and temporary build state.
Example environment files remain trackable. Inspect tracked files separately; an ignore rule does not untrack existing content.

PostgreSQL development settings are retained in Compose. Changing an initialization password does not update an existing volume.
Use the [backend guide](../../backend/README.md) for private values, loading precedence and operational commands,
and the [migration guide](../../backend/src/database/migrations/README.md) before schema operations.
Do not log or commit real secrets. Current verification limits belong in the [coverage summary](../planning/VALIDATION.md).

Sources: [Next environment loading](https://nextjs.org/docs/app/guides/environment-variables),
[standalone output](https://nextjs.org/docs/app/api-reference/config/next-config-js/output),
and [Compose build arguments](https://docs.docker.com/reference/compose-file/build/#args).
