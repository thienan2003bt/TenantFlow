---
name: tenantflow-code-review
description: "Review TenantFlow changes for concrete correctness, security, data integrity and regression risks. Use for code or PR reviews; distinguish findings from optional cleanup."
---

# TenantFlow code review

Repository paths below are relative to the TenantFlow checkout root.

Review the requested change against its callers, contracts and failure paths. Report demonstrated defects with precise locations.

## Establish the boundary

- Read the repository AGENTS.md and applicable nested instructions; preserve the task's review-only or repair scope.
- Check branch, status and the requested diff with read-only Git. Include relevant untracked files and unchanged callers.
- Use docs/requirements for accepted behavior, docs/architecture/BACKEND_CONVENTIONS.md for backend placement,
  and docs/planning/VALIDATION.md for evidence limits. Read frontend/package.json for frontend-only changes.
- Verify version-sensitive conclusions against installed packages and official documentation. Community reports suggest
  hypotheses; they do not establish a defect in this checkout.

## Review the behavior

Trace input through transport checks, guards, DTOs, controller, service and persistence where those layers apply.
Check runtime validation, explicit safe responses, authorization boundaries, transaction ownership and error propagation.
For auth changes, examine eligibility, deadline equality, lock order, commit-before-cookie behavior and secret exposure.
For tenant code, verify server-side membership and tenant-scoped reads/writes, including child records; do not invent new product rules.
Look for complexity that obscures an actual requirement; prefer a concrete failure example over speculative abstraction.

Inspect tests for missing behavior or mocks that bypass the claimed guarantee. Use the smallest relevant existing checks;
unit doubles cannot prove PostgreSQL locking, and HTTP tests cannot prove browser cookie behavior.
Apply concrete repairs when authorized by the task and repository instructions, then verify the changed behavior.
Do not turn optional style suggestions into blocking defects or expand a review into unrelated refactoring.

## Report

Lead with actionable findings ordered by severity. Include file/line, triggering condition, impact and correction;
separate verified findings from unresolved hypotheses. If none are found, say so and identify material coverage limits.
Report commands actually run and repair status. Follow repository guidance for concise, file-labeled examples and commit suggestions.

## Basis

- [Google reviewer guidance](https://google.github.io/eng-practices/review/reviewer/looking-for.html): behavior, design, complexity and tests.
- [Nest testing](https://docs.nestjs.com/fundamentals/testing): choose the appropriate test boundary.
- [TypeORM transactions](https://typeorm.io/docs/transactions/): use the transaction's supplied manager.
