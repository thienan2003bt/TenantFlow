# Session authentication overview

The backend owns local accounts and credentials. The frontend still uses Stack Auth.
This page explains the current structure. The explicitly requested [PR plan](v0.1.0/AUTH_LOGIN_SESSIONS_PR_PLAN.md) tracks the login/session work.

## Current behavior

Registration is implemented and covered by automated HTTP and PostgreSQL tests.
It creates a pending account, preserves credentials on duplicate input and creates no session.
The developer has reported passing the six-request browser registration sequence.

The login route looks up canonical email, verifies the stored password and allows only active/pending accounts.
Unknown accounts and missing credentials execute dummy verification before generic denial.
After verification, one transaction locks/rechecks the user and credential and inserts a digest-only session.
The cookie is written after commit; JSON contains only current caller fields in data.user.
The route allows ten attempts per socket IP per minute. GET /auth/me resolves the cookie and returns current caller data.
Resolution locks user then session, checks eligibility/revocation/deadlines and renews idle expiry without extending absolute expiry.
Invalid credentials clear the cookie; operational failures preserve it. Logout and retention cleanup remain unfinished.
Their accepted behavior is defined in the
[auth contract](requirements/BACKEND_REQUIREMENTS.md#accepted-initial-session-auth-contract).

## Request path

Shared HTTP setup applies CORS, native CSRF and body checks.
One RateLimitGuard reads route-specific count/window metadata before the global pipe constructs a credential DTO.
RegisterDto and LoginDto inherit shared input validation; their OpenAPI descriptions retain the blocklist distinction.
AuthService coordinates registration and login with shared injected dependencies.
SessionService owns creation and resolution through the supplied transaction manager.
SessionGuard attaches a typed caller; SessionCookieService owns reading, issuance and clearing.
toAuthUser and authErrorDefinition share public user mapping and error selection across consumers.
Registration checks the blocklist, hashes the exact password and writes both records in one transaction.
A shared success factory and global error filter return { code, message, data, meta? } envelopes.
Numeric application codes are independent of HTTP status; errors use data: null and omit private causes.

The auth controller and service remain at backend/src/auth/. DTOs, entities and password code are grouped beneath it.
auth-endpoint.ts composes response documentation and admission policy so handlers stay short.
Shared transport, rate limiting and error responses are in backend/src/http/; global validation is in backend/src/validation/.

## Reading order

Use the [backend guide](../backend/README.md) to run or test the application.
Use the [coverage summary](planning/VALIDATION.md) to understand what has been checked.
The [persistence mapping](requirements/BACKEND_REQUIREMENTS.md#minimal-auth-persistence-mapping)
defines stored fields and invariants.

Development-only Swagger UI describes the implemented routes and supports requests through the same protections.
See the [backend guide](../backend/README.md#swagger-ui) for usage.
