# Repository Engineering Guardrails

These requirements apply to every contributor and coding agent working in this repository. They are mandatory for implementation, review, and CI triage.

## 1. Understand before changing

- Read the relevant ADRs, architecture notes, project instructions, and existing implementation before editing.
- Trace the complete affected path: UI entry points, hooks, repositories/providers, services, persistence, remote APIs, security rules, background work, and tests as applicable.
- Search all callers and consumers of changed contracts—not only the file being edited.
- Identify invariants, compatibility requirements, migrations, supported legacy data, and rollout constraints.
- Record the expected behavior before and after the change. If the impact is unclear, investigate first; do not code by assumption.

## 2. Mandatory impact analysis

Before changing a shared contract, data model, provider, query, authorization rule, sync flow, or navigation lifecycle:

- Enumerate every affected read, list/query, create, update, delete, subscription, and transaction path.
- Check both direct and indirect consumers, including startup/authentication, offline/online transitions, reload, migration, and error/loading states.
- Check owner, other-user, admin, and unauthenticated behavior where applicable.
- Review the base implementation and the latest known passing tests/CI run. Preserve existing passing behavior unless a deliberate breaking change is explicitly documented and approved.
- Do not infer that a test is irrelevant because its name does not mention the changed file or feature.

## 3. Firestore Rules are application contracts

Firestore Rules changes MUST be reviewed against actual client queries and provider implementations.

- Remember that `read` is an alias for both `get` and `list`; `allow` expressions are ORed. Adding a narrower `get` or `list` rule does not negate a broader matching `read` grant.
- Treat `get`, `list`/query, `create`, `update`, and `delete` as separate operations. Verify each explicitly.
- For every collection whose rules change, inspect every production query and snapshot listener, including its `where`, `orderBy`, and limit constraints.
- Verify that owner-scoped queries remain authorized, cross-account queries cannot disclose records, and unscoped queries are denied when intended.
- Add or update Firebase Emulator tests for positive and negative authorization cases: owner, foreign owner, admin, and unauthenticated as relevant.
- Never rely solely on unit tests or static inspection for Rules changes. Emulator proof is required.

## 4. Regression tests must protect behavior, not implementation details

- Add a regression test for the exact failure mode before or with the fix.
- Include both the allowed path and the prohibited path; a test that only checks denial can miss an accidental lockout of legitimate users.
- Cover important lifecycle boundaries: cold start, sign-in, navigation, reload, offline/online transition, migration, and retry where relevant.
- Keep existing regression tests in the validation set even when the changed code appears unrelated.
- If the test harness cannot observe a failure's cause, improve diagnostics (console/page errors, network or emulator error context, trace/artifact capture) rather than guessing.

## 5. CI and review discipline

- Compare the current branch with its base and inspect the actual changed files and patches before review.
- Inspect the latest Actions run, job steps, and logs. Distinguish PASS, FAIL, SKIPPED, CANCELLED, and NOT RUN; skipped tests are never evidence of success.
- When a previously passing test starts failing after a change, investigate the first changed commit and the full dependency path. Do not label it flaky or unrelated without evidence.
- Run focused tests first, then the complete relevant validation matrix. For Rules, run the Emulator suite; for UI/data-flow changes, run affected unit and E2E regression tests.
- Review the final diff again after fixes. Confirm no unrelated edits, weakened security assertions, or accidental rollout changes.
- Report exactly what was run and its result. Never claim local or CI success without observed output.

## 6. Completion criteria

A change is not ready to merge until:
- The behavior and compatibility impact are understood and documented.
- A regression test reproduces/protects the original failure.
- Existing relevant passing tests still pass.
- Security positive and negative cases are verified where applicable.
- The final diff has been reviewed against the project architecture and ADRs.
- CI has completed successfully; pending, skipped, or failed required checks are not a pass.
- Deployment/rollout gates are respected. Merging source changes does not imply permission to deploy security rules or incompatible clients.

## 7. Missing-document reads and transaction preconditions

- Before adding Firestore transactions that read a deterministic document ID before create, inspect the Rules for that exact collection. A get on a missing document is still an authorization operation and is denied unless explicitly allowed.
- If authenticated missing-document checks are required, allow only the minimum operation (get), return no document data, and keep existing-document reads owner/admin-scoped. Do not widen list or collection queries as a workaround.
- Add Emulator coverage for missing-document get (allowed/404), existing owner get (allowed), and existing foreign-owner get (denied).

## 8. Evidence-based debugging and regression prevention

A failing test, broken screen, or CI error is a symptom—not a root-cause diagnosis.

- Do not implement a speculative fix based only on the visible symptom, a plausible explanation, or a test's name.
- First capture the exact failing step and complete relevant error details. Then trace the error to the responsible source path, runtime behavior, and contract (for example, the actual Firestore query and matching Rules expression).
- State the root-cause hypothesis and the evidence that supports it before changing code. If evidence is insufficient, continue investigating or improve observability; do not present a diagnostic workaround as a confirmed fix.
- Distinguish diagnostic instrumentation or test-environment setup from a product fix. A change that improves logs or grants a test permission is not proof that the underlying application defect is fixed.
- Compare against the last known passing baseline and inspect the commits/diff introduced since then. Identify the earliest change that can explain the regression; do not stack unrelated changes to make CI green.
- For every fix, add a focused regression test that would fail before the fix and pass after it. Also retain tests for adjacent existing behavior and verify both permitted and denied paths where applicable.
- After fixing, rerun the exact failing test first, then the relevant integration/E2E/security suites, then the full required CI. Verify the result against the current branch HEAD—not an earlier commit.
- Before reporting completion, perform a final source-and-diff review and explain: observed symptom, proven root cause, code change, regression coverage, and exact verification result.
- If a proposed change causes a previously passing regression test to fail, treat that as a blocker. Revert or correct the change; never dismiss the failure without evidence and explicit justification.

## 9. Deployment side effects and security rollout gates

- Before merging any change to `main`, inspect every workflow triggered by the resulting push, including reusable workflows and deployment jobs.
- Explicitly list production side effects: Hosting, Cloud Functions, Firestore Rules, indexes, Storage Rules, secrets/configuration, and external services.
- A source merge must not implicitly deploy security Rules or other compatibility-sensitive infrastructure. Keep those deployments behind a separate manually dispatched workflow with an explicit production confirmation.
- Deploy backend callable/API dependencies before publishing frontend code that invokes them.
- For security-contract changes, verify the deployed Rules release and the minimum supported client compatibility plan; CI success alone is not rollout approval.
- After a deployment, inspect the exact Actions step logs and report which resources were actually released. Do not infer deployment state from workflow start or overall status alone.
