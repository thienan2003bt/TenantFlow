# TenantFlow documentation

Choose a document by the question you need answered.

## Run and test

- [Backend guide](../backend/README.md): configure the API, run tests and check authentication in a browser.

- [Start Here](setup/START_HERE.md): run the existing frontend and development PostgreSQL service.

- [Environment guide](setup/ENV_AND_GITIGNORE_SETUP.md): understand environment files and their consumers.

- [Migration guide](../backend/src/database/migrations/README.md): review and apply schema changes safely.

## Understand the system

- [SRS](requirements/TenantFlow-SRS.md): product rules and release boundaries.

- [Backend requirements](requirements/BACKEND_REQUIREMENTS.md): authentication and persistence contracts.

- [Backend conventions](architecture/BACKEND_CONVENTIONS.md): responsibility placement and coding conventions.

- [ADR 0001](architecture/decisions/0001-BACKEND-STACK-AND-SESSION-AUTH.md): why the stack was selected.

- [Authentication background work](architecture/AUTH_BACKGROUND_WORK.md): dispatcher purpose, shutdown, limitations and future broker integration.

- [Auth overview](SESSION_AUTH_DEVELOPMENT_PLAN.md): how the current auth components fit together.

## Understand status

- [Roadmap](planning/ROADMAP.md): high-level delivery sequence.

- [Coverage summary](planning/VALIDATION.md): verified behavior and verification limits.

- [Release scope](planning/releases/1.0.0/VERSION-PLANNING.md): release intent, not implementation evidence.

## Identity feature status

- [v0.1.0 release acceptance](v0.1.0/RELEASE_ACCEPTANCE_SPEC.md) and [local results](v0.1.0/RELEASE_ACCEPTANCE_RESULTS.md): completed browser/Mailpit evidence and remaining password-reset/change manual steps.

- [Basic profile specification](v0.1.0/USER_PROFILE_SPEC.md): GET/PATCH and /account editing with post-implementation regressions; local branch review is complete, with developer-reported editor recovery and explicit browser verification limits.

- [Sign out everywhere](planning/VALIDATION.md#sign-out-everywhere): implementation and automated acceptance complete; live multi-browser acceptance remains separate.

- [Password change plan](v0.1.0/AUTH_PASSWORD_CHANGE_PR_PLAN.md): completed local implementation/verification and developer-reported core acceptance, merged in PR #16.

- [Password reset plan](v0.1.0/AUTH_PASSWORD_RESET_PR_PLAN.md): completed local implementation/acceptance snapshot, merged in PR #15.

- [Email verification plan](v0.1.0/AUTH_EMAIL_VERIFICATION_PR_PLAN.md): completed local implementation/acceptance snapshot, merged in PR #14.

- [Login and sessions plan](v0.1.0/AUTH_LOGIN_SESSIONS_PR_PLAN.md): completed local implementation/acceptance snapshot; publication and merge remain developer actions.

## Work with an agent

- [Project skill catalog](../AGENTS.md#project-skills): code review, unit tests, integration checks and debugging workflows.

## Maintain these pages

Each document should answer one reader question and link to the owner of other details.
Keep current explanations, not chronological work logs or accumulating proposed-case lists.
General implementation discussion and reviews belong in the chat; executable cases belong in tests.
The remaining branch plans above are retained as completed snapshots. Sign-out-everywhere behavior and evidence live in the permanent contract and coverage summary.

Limits: 300 lines per document, 120 words per line and 200 words per statement.
A statement is a prose paragraph, list item or table entry.
Preserve accepted requirements when simplifying; remove duplication and stale links.
