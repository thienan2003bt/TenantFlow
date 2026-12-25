# v0.1.0 local release acceptance results

## Candidate and environment

Candidate: local chore/v0.1.0-release-readiness at 6ed1519, with documentation-only closeout changes.
Frontend http://localhost:3000; Nest API http://localhost:14400; Compose-managed Mailpit http://localhost:8025.
The retained PostgreSQL target is tenantflow_dev, with the profile migration applied. Existing services were reused.
No agent staging, commit, push or release publication occurred.

## Agent-observed browser and Mailpit results

| Scenario | Result | Observation |
| --- | --- | --- |
| Registration | Pass | Generic acceptance; verification email arrived for the synthetic recipient. |
| Email verification | Pass | Correct subject, localhost verification link and one-hour expiry; explicit confirmation activated the account; fragment was scrubbed. |
| Fresh login/restoration | Pass | Verified identity and /account restored the browser-managed session, including after reload; invalid credentials failed safely. |
| Profile save/refresh | Pass | Unicode name and multiline bio persisted across refresh. |
| Explicit clearing | Pass | Blank bio saved and remained blank after refresh. |
| Two-tab revision conflict | Pass | Stale draft remained visible; Save paused; explicit reload recovered the newer stored values. |
| Current-session logout | Pass | The initiating browser lost access; independent Chrome Incognito remained authenticated. |
| Sign out everywhere | Pass | In-app browser and Chrome Incognito both lost access after reload; unchanged-password fresh login succeeded. |
| Reset request/delivery | Pass | Browser request received generic acceptance; Mailpit showed reset-specific subject/link and 30-minute expiry. |
| Reset confirmation/replacement | Pass, API boundary | Real API confirmation replaced the password; prior session, initial password and replay failed; reset-password fresh login succeeded. |
| Authenticated password change | Pass, API boundary | Wrong current proof failed without ending the session; valid change succeeded; prior session and reset password then failed. |
| Final login/notice delivery | Pass | Final-password browser login and account reload succeeded; two correct-recipient changed-password notices arrived and one was inspected in Mailpit UI. |
| Desktop layout/focus | Pass, bounded | At 1280px viewport, shell measured 1217px with a scrollbar; no horizontal overflow. Keyboard focus showed a 3px visible outline. |
| Mobile layout | Pass, bounded | Chrome iPhone SE emulation at 375 × 667 showed the account shell stacked and navigation wrapped. Authenticated mobile profile fields were not separately verified. |

Credential replacement used actual HTTP API requests against the retained local database, not password-entry browser automation.
The final login, restoration and notice inspection used the real browser. The developer separately reported working reset/change screens.
Automated frontend tests cover form submission; this run does not claim agent-observed browser submission of either password-replacement form.
Both notices were checked for the correct recipient and absence of proof links or test passwords.
The browser viewport override did not change the in-app viewport; mobile observation used Chrome DevTools.
The temporary Chrome Incognito window was closed; existing Chrome windows were retained.

## Fixture ownership and cleanup

Earlier browser/profile checks used release-acceptance-1798176091580@example.test; that account and its two messages were retained.
The documented profile.ui@example.test development account was preserved with its published credentials unchanged.
Those accounts did not establish the reported password replacement, so credential acceptance used a new, explicitly authorized fixture:
release-finish-1798177452825@example.test. Its initial, reset and final credentials demonstrated each transition independently.

After successful final browser login/restoration, the fixture session was signed out.
Only that fixture's account, dependent profile/credential/session/proof rows and four Mailpit messages were deleted.
Verification found zero matching fixture accounts and exactly the two pre-existing Mailpit messages still present.
The task-owned temporary manifest was removed. No raw session credentials, email proof or disposable passwords are recorded here.

## Automated evidence and release limits

Backend full check passes: 638 unit, 233 HTTP, seven hook and 39 tooling checks, typecheck/lint/format/build and asset smoke.
Frontend full check passes with 387 tests across 21 suites, typecheck/lint/format/build and compiled route smoke.
Three palette checks were added after implementation; see the [coverage summary](../planning/VALIDATION.md).
The active brown primary reset button was inspected in-browser; cyan dark tokens remain inactive.
The previous 337-case disposable PostgreSQL result is retained. Persistence code did not change, so that suite was not repeated.
No application runtime defect was confirmed in these scenarios; final closeout changes only documentation, so the gates were not repeated.

The secure-authentication-flow exit criterion is complete for local v0.1.0 acceptance, within the recorded API/browser boundaries.
Hosted CI, Docker image builds and production deployment were not performed; local acceptance is not production certification.
Tags, PR publication and release publication remain developer-owned. Tenant management begins in v0.2.0.
