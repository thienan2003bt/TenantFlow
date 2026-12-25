---
name: tenantflow-debugger
description: "Diagnose and fix TenantFlow backend runtime, dependency-injection, test, configuration or session failures. Use for a reproducible error or regression; do not use as a general feature-building or speculative audit workflow."
---

# TenantFlow debugger

Repository paths below are relative to the TenantFlow checkout root.

Find the failing boundary and establish a reproducible cause before selecting a fix.

## Reproduce narrowly

Read AGENTS.md and backend/AGENTS.md, check status/branch, and record expected versus actual behavior.
Inspect the smallest owning source, current package scripts, installed versions and relevant configuration.
Use the reported command/input or a focused regression case. Ask for missing evidence only when it blocks useful diagnosis.
Database suites and real browser/Swagger checks are developer-run by default, even for disposable targets. Prepare the reproduction
and manual steps; obtain explicit permission before launching them. A previous run is not permission to repeat it.
Do not print environment contents, passwords, credential/digest values, raw query parameters or unrestricted request bodies.

## Follow the evidence

- DI: inspect the actual injection token, providers/imports/exports, runtime class imports and duplicate/circular registrations.
  NEST_DEBUG can temporarily add resolution logs; scope it to the diagnostic process and restore any prior environment value.
  Preserve the existing OXC metadata and ESM alias pipeline; do not hide a missing registration with an unrelated provider.
- HTTP/auth: trace transport checks, CSRF, guard, validation, controller, workflow and persistence separately.
  Health is liveness, not proof of database readiness. Check cookie scope/origin and the failing response's actual status.
- Database: verify the selected target without exposing secrets, transaction-manager ownership, committed state and lock order.
  Prepare writes/races for the disposable test harness; the developer runs it unless this run is explicitly approved. Do not reset data, synchronize schema or run migrations as a debugging shortcut.
- Build/runtime: compare source execution with Nest-compiled output and asset paths. A passing typecheck does not prove alias
  rewriting or compiled startup; do not change module mode or suppress diagnostics to conceal the failure.

Form a specific hypothesis, make a discriminating check, then revise it from the result. Keep temporary instrumentation bounded
and remove it afterward. Do not weaken auth, CSRF, throttling or fixture guards to make a reproduction pass.

## Debugger when needed

From backend/, npm.cmd run test:debug -- src/auth/session.service.spec.ts starts the existing paused Vitest debugger;
substitute the relevant unit file. It intentionally waits for attachment; silence is not a passing test.
For an authorized local API reproduction, npm.cmd run start:debug starts Nest's existing debug/watch script.
Confirm the inspector is loopback-only, keep credentials out of logs and stop only task-owned processes.
Do not launch a retained-database application merely to inspect a unit failure.

## Fix and verify

Apply authorized concrete fixes with a regression test at the failing layer. Run the focused check, then the relevant repository gate;
use the integration-test skill for HTTP/PostgreSQL/browser claims. Preserve unrelated edits and the accepted product contract.
Report cause, changed files, actual evidence and unresolved limits. Distinguish a hypothesis or workaround from a proven correction.

## Review finding to verified fix

Carry the review's original location, trigger and consequence into a minimal reproduction. Separate observed facts from the hypothesis.
Test the suspected cause with the smallest discriminating check; do not change several unrelated layers to make the symptom disappear.
When debugging a harness, trace ownership and completion across child error/exit/close, signals, EOF, ports and container cleanup.
Prove the reported failure when practical, fix its cause, then rerun the focused reproduction and affected caller/regression checks.
If a failure is external or cannot be reproduced, retain that uncertainty; do not call it fixed merely because the current suite passes.

## Basis

- [Nest common errors](https://docs.nestjs.com/faq/common-errors): dependency-resolution diagnostics.
- [Vitest debugging](https://vitest.dev/guide/debugging.html): paused inspector and serialized test execution.
- [Node inspector](https://nodejs.org/en/learn/getting-started/debugging): debugger access and loopback defaults.
