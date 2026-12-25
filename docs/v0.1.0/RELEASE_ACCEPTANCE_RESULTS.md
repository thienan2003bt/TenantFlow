# v0.1.0 local release acceptance results

## Candidate and environment

Candidate: local dev f02dfb0 plus unstaged palette changes. The synthetic account is release-acceptance-1798176091580@example.test. No staging, commit, push or release publication occurred.
Frontend http://localhost:3000; Nest API http://localhost:14400; Compose-managed Mailpit http://localhost:8025.
The existing local PostgreSQL target is tenantflow_dev. The profile migration was already applied.
The existing services were reused. A new synthetic account was created; retained accounts, database volumes and mailbox contents were preserved.

## Agent-observed browser and Mailpit results

| Scenario | Result | Observation |
| --- | --- | --- |
| Registration | Pass | Generic acceptance; verification email arrived for the synthetic recipient. |
| Email verification | Pass | Correct subject, localhost verification link and one-hour expiry; explicit confirmation activated the account; fragment was scrubbed. |
| Fresh login/restoration | Pass | Verified identity appeared and /account restored the browser-managed session; wrong credentials showed a safe error and corrected credentials recovered. |
| Profile save/refresh | Pass | Unicode name and multiline bio persisted across refresh. |
| Explicit clearing | Pass | Blank bio saved and remained blank after refresh. |
| Two-tab revision conflict | Pass | Stale draft remained visible; Save paused; explicit reload recovered the newer stored values. |
| Current-session logout | Pass | The initiating browser lost access; independent Chrome Incognito remained authenticated. |
| Sign out everywhere | Pass | In-app browser and Chrome Incognito both showed authentication loss after reload; fresh login with unchanged password succeeded. |
| Reset request/delivery | Pass | Generic acceptance; Mailpit showed reset-specific subject/link and 30-minute expiry. |
| Reset confirmation/credential replacement | Awaiting manual input | Password entry/submission requires manual takeover under the computer-use confirmation policy. |
| Password change/notice delivery | Pending | Complete the password-change UI after reset, then inspect the resulting notice. |
| Desktop layout/focus | Pass, bounded | At 1280px viewport, shell measured 1217px with a scrollbar; no horizontal overflow. Keyboard focus showed a 3px visible outline. |
| Mobile layout | Pass, bounded | Chrome iPhone SE emulation at 375 × 667 showed the account shell stacked and navigation wrapped. Authenticated mobile profile fields were not separately verified. |

The browser viewport override capability did not alter the in-app viewport; mobile observation used Chrome DevTools instead.
The temporary Chrome Incognito window was closed after session checks; existing Chrome windows were retained.
Mailpit messages and the synthetic account remain available for continuation. No email proof/session credentials are recorded here.

## Automated evidence and release limits

Backend full check passes: 638 unit, 233 HTTP, seven hook and 39 tooling checks, typecheck/lint/format/build and asset smoke.
Frontend full check passes with 387 tests across 21 suites, typecheck/lint/format/build and compiled route smoke. Three palette checks are implementation-first; see the [coverage summary](../planning/VALIDATION.md).
The active brown primary reset button was inspected in-browser after the requested palette adjustment; cyan dark tokens remain inactive.
The previous 337-case disposable PostgreSQL result is retained. No persistence code changed, so that suite was not repeated.

The secure-authentication-flow release exit criterion remains open until reset/change/notice acceptance is completed.
Hosted CI, image builds and production deployment were not performed; local acceptance is not production certification.
No new application runtime defect was confirmed in the completed scenarios.
