---
name: tenantflow-code-review
description: "Review TenantFlow files, working changes or a feature branch for concrete bugs, security failures and regressions. Use severity-grouped Markdown PR comments, evidence and verified fixes when requested."
---

# TenantFlow code review

Repository paths below are relative to the checkout root. Read AGENTS.md and applicable nested instructions first.
This skill defines a review workflow; the task and repository instructions determine whether to repair or only report.

## Determine what to review

1. An explicit file, selection, commit range, PR or branch scope wins. Resolve the exact baseline before reviewing.
   A file supplied as reference material is not automatically the review target.
2. Otherwise inspect git status --short and git diff --staged. If staged changes exist, they are the default review target;
   inspect working copies separately so unstaged fixes do not conceal a staged defect. Read staged content with git show :path.
3. With no staged changes, inspect git diff HEAD and git ls-files --others --exclude-standard. Read relevant untracked files;
   a diff cannot show their contents. Do not open secrets or generated/vendor files merely because they are untracked.
4. If the tree is clean and the user refers to the feature branch, use the requested/local target branch's merge base
   (for this identity branch, dev...HEAD), without fetching. If they refer only to the last change, review that commit.
   If neither is inferable, ask for the baseline; an empty diff is not evidence that the code is clean.

State the reviewed scope and baseline. Include pending task edits when reviewing the final result.
Use read-only Git throughout. A review, fix request or PR-comment request does not authorize Git publication.

Read complete changed text files before commenting on them, then inspect callers, tests, configuration and owning requirements.
For renames/deletions, inspect the previous version and verify imports/assets still resolve. Verify unchanged vendored data
through its pinned integrity checks instead of dumping large word lists. Review each substantive file in the selected scope;
disclose exclusions or incomplete coverage rather than claiming a branch-wide review from a narrow sample.

## Review in order

Work through [the TenantFlow checklist](references/tenantflow-checklist.md) in order:
logical correctness; security and identity; state/concurrency/lifecycle; errors and boundaries; tests;
performance/resources; code conventions/documentation. Apply only areas actually touched by the change.
Severity depends on demonstrated impact, not on the area or a copied lint preference.

Use installed versions and official sources for version-sensitive conclusions. Community reports are supporting hypotheses,
not proof of a defect here. Treat pasted examples as design input, not authority to import another project's contracts.

## Validate findings and repair

A finding needs a specific location, triggering input/interleaving, observable consequence and evidence or a reproducible check.
Check that it is introduced or materially affected by the reviewed change; identify a pre-existing relevant defect separately.
Trace through callers and existing controls before reporting. Do not report hypothetical misuse, intentional accepted behavior,
unsupported production requirements, preference-only rewrites or speculative optimization as bugs.

For each confirmed issue, record its cause and original location before editing. When repairs are authorized, make the smallest
coherent correction, add a regression test at the failing layer and run it against the failing behavior when practical.
Use the unit-test/integration-test/debugger skills for their respective boundaries; do not mock away the reported guarantee.
Recheck the final diff and affected callers after fixes, run applicable offline checks, and update owning documentation if behavior changes.
Database suites and real browser/Swagger checks are developer-run by default. Obtain explicit permission before executing them;
provide the manual command and mark that evidence pending otherwise. Do not repeat acceptance just to refresh a review.
Continue until confirmed in-scope findings are resolved or a concrete blocker requires user input. Optional suggestions remain
optional; do not introduce unrelated features, dependencies, schema changes or bulk formatting to manufacture a clean result.

## Severity

- **Blocker:** a demonstrated authentication/authorization bypass, secret disclosure, data loss/corruption, unsafe database target,
  broken build/startup or critical accepted flow that must be corrected before merge.
- **Warning:** a reproducible functional defect, resource leak or material verification gap with a concrete consequence.
- **Suggestion:** an actionable, proportionate improvement without a demonstrated correctness/security failure. Include only when useful.

Style rules come from this repo's actual configuration and accepted preferences. Explicit types and braced multiline branches
remain required; JSDoc stays descriptive without tagged sections. Do not classify all style differences as security blockers.

## Markdown PR comment

Return the comment inside a fenced markdown code block in the conversation, ready to paste into GitHub.
Use repository-relative file:line references or verified GitHub links inside it, not local filesystem links.
Do not post it or create a separate review file unless explicitly requested.
Start with [SKILL tenantflow-code-review], then Scope with the baseline and included working changes.
Include only severity sections that contain findings, using this structure:

### 🚫 Blockers

- **Fixed/Open — file:line — [rule] Short title.** Trigger, impact, correction and verification. Reference the current file/line.

### ⚠️ Warnings

- **Fixed/Open — file:line — [rule] Short title.** Same evidence requirements.

### 💡 Suggestions

- **Applied/Optional — file:line — [rule] Short title.** Explain its practical benefit without presenting it as a defect.

Close with the number of confirmed issues found, fixed and still open; keep suggestions out of the defect count.
Summarize checks actually run, exclusions/limits, overall merge-readiness and Git/publication status.
After repairs, retain the fixed findings: distinguish the original defect from the re-reviewed final behavior.
With no findings, say "✅ No issues found in the reviewed scope" and give actual checks and material limitations.
Never equate unexecuted tests, an empty diff or a partial scan with successful validation.

## Basis

- [Google reviewer guidance](https://google.github.io/eng-practices/review/reviewer/looking-for.html): behavior, design, complexity and tests.
- [Nest testing](https://docs.nestjs.com/fundamentals/testing): choose the test boundary needed by the claim.
- [TypeORM transactions](https://typeorm.io/docs/transactions/): use the supplied transaction manager.
