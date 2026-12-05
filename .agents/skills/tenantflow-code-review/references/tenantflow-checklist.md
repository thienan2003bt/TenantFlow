# TenantFlow review checklist

Use only relevant checks. Accepted product rules live in docs/requirements/, backend responsibilities in
docs/architecture/BACKEND_CONVENTIONS.md, commands in backend/README.md, and evidence limits in docs/planning/VALIDATION.md.

## 1. Logical correctness

Trace the accepted happy path and a realistic rejection/failure path through all changed layers.
Check boolean conditions, null/undefined distinctions, exact size/deadline boundaries, response shape and await ordering.
Follow any shared helper refactor through every caller and DI registration; examine removed files and import/asset paths.
Keep generated OpenAPI aligned with real routes, status codes, optional bodies and the common numeric response envelope.
Plaintext, files and empty 204 responses are deliberate envelope exceptions.

## 2. Security and identity

- Validate untrusted HTTP data through concrete DTOs and the global pipe, including unknown/inherited fields.
  Preserve exact password handling; registration blocklisting is not login policy.
- Verify current eligibility and credentials at the appropriate transactional boundary. Authentication alone grants no tenant permissions.
  For tenant features, scope reads/writes and child lookups to verified membership; do not invent tenant APIs while reviewing auth.
- Keep password hashes, session digests and raw credentials out of JSON, URLs and logs. Hash session secrets before storage.
  Test fixtures may display deliberately synthetic passwords; do not mistake those for leaked production credentials.
- Preserve CSRF, exact credentialed CORS, body/media/encoding limits and socket-IP admission behavior.
  A foreign-origin failure must not execute the protected workflow. Forwarded headers must not bypass local identity rules.
- Check HttpOnly/SameSite/Path/host-only cookie scope, production __Host-/Secure settings, lifetime units/rounding and matching clear scope.
  Issue/refresh only after commit; persistence failure must not masquerade as successful logout.
- For local tooling, verify loopback listeners, fixed public assets and independent disposable database settings/ownership.
  Do not add crypto/share-mode/Redux rules from another application or assume the inherited frontend provider implements Nest auth.

## 3. State, concurrency and lifecycle

Review shared mutable state, duplicate in-flight operations, stale reads, lock order and cleanup after partial failure.
Use the same transaction-bound EntityManager for related writes; a precheck alone does not enforce a durable invariant.
Session validity uses database time sampled after relevant lock waits; equality is expired, renewal is monotonic and absolutely capped.
Logout/account-state changes must not be undone by a late renewal or response; reactivation must not revive revoked sessions.
Retention deletes bounded batches only after its accepted period and rechecks eligibility independently of live authentication.
Check child processes, signals, stdin EOF, close/error events, listener cleanup and ownership-aware resource disposal.
Frontend hooks/state rules apply only when such code is touched, using its actual framework/store rather than assumed Redux conventions.

## 4. Error handling and boundaries

Inspect malformed/missing values, unsupported media, exact limits, failed inserts/updates/commits and interrupted operations.
Keep public errors generic and HTTP statuses accurate; preserve internal causes without logging secrets.
A catch must deliberately translate, propagate or handle its failure. Do not mandate a foreign AppError hierarchy or Redux rejectWithValue.
Check async completion and teardown for every exit path; a rejected setup step must not leave owned servers or storage behind.
Browser acceptance must visibly fail on invalid configuration/network failure instead of leaving a misleading Ready/PASS state.

## 5. Tests and evidence

For a meaningful new decision/failure path, inspect whether tests distinguish a plausible defect from intended behavior.
Do not automatically demand tests for reversible prose/style-only edits or count-only scaffolding.
Use colocated .spec.ts for isolated behavior; assembled HTTP .e2e-spec.ts for transport; guarded .db-spec.ts for SQL/locks/rollback;
and browser evidence for actual credential reuse/CORS. Node tooling tests use the existing test:tools/test:hook ownership.
Minimize I/O doubles while keeping the claimed behavior real. Check teardown, clock restoration, barriers and negative assertions.
A test helper that prints PASS must assert the whole claim it reports, not only an HTTP status while ignoring required headers/body.
If a regression test was not observed failing before the fix, explain that limit instead of claiming a red/green cycle.

## 6. Performance and resources

Look for unbounded work where real inputs can grow, blocked event loops, slow hashing/external calls inside held locks,
repeated expensive queries and leaked connections/timers/listeners/children. Establish a concrete impact before requesting optimization.
Do not require caching, indexes, workers, queues or schedulers solely because they are common elsewhere.
Compare readability and database round trips honestly; fewer lines or an ORM builder does not prove faster execution.

## 7. Conventions and documentation

Preserve TypeScript, readable explicit variable/destructuring types, braced multiline conditions, double-quoted imports and existing Prettier/ESLint.
Keep concise descriptive JSDoc without @param/@returns/@throws. Do not import blanket bans on TypeScript, promises,
scientific notation, increments or truthiness unless this repo's actual rule/contract requires a change.
Keep controllers thin and policy/transactions with their owning services. Do not force fetch into an invented repository folder.
Browser-check HTML/CSS/JS stay separate from the Node asset server; browser and Node globals have distinct lint contexts.
Preserve ESM/NodeNext, OXC metadata, tsconfig paths and Nest compilation unless a reproduced defect requires changing them.
Verify owning docs, links/anchors, commands and evidence claims; keep each related document within the repository's size limits.
Project skills must define useful triggers, correct scope fallback, proportionate severity and truthful reporting without granting extra authority.
