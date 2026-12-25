# Product Direction

This project should improve the complete experience of managing vehicles—not optimize one technical layer in isolation.

PWA reliability and user-facing UI are both product quality. The interface is where people experience the product, while reliable offline behavior and data handling make that experience trustworthy.

## Three quality pillars

### 1. User experience

- Keep workflows clear, predictable, and efficient, especially on mobile.
- Treat accessibility, responsive behavior, visual consistency, and interaction feedback as core requirements.
- Make loading, empty, success, error, disabled, offline, and sync states understandable.
- Reduce unnecessary steps and duplicate data entry.
- Build or standardize shared UI components when they solve a demonstrated consistency, accessibility, or maintenance problem.

### 2. PWA reliability

- Make core workflows resilient to intermittent or absent connectivity.
- Protect user data across offline writes, sign-in, synchronization, conflicts, and device storage changes.
- Keep service-worker registration, caching, updates, and installability predictable.
- Communicate connectivity and synchronization state honestly; never imply data is safely synced when it is not.

### 3. Product quality

- Improve the real vehicle-management workflows: vehicles, maintenance, reminders, records, and related tasks.
- Prioritize correctness and usefulness of data and reminders.
- Prefer changes that reduce user effort, prevent mistakes, or help users make timely decisions.

## How to prioritize work

- Do not assume infrastructure is inherently more important than UI, or UI more important than infrastructure.
- Prioritize demonstrated user impact, severity, frequency, and risk to user data.
- Consider all three pillars when auditing the product and selecting work; a change may improve more than one.
- Avoid abstractions, component migrations, or technical complexity without a concrete user or maintenance benefit.
- Keep changes focused, explain the intended impact, and verify relevant regressions before merging.
- For user-facing changes, consider mobile behavior, accessibility, and meaningful interaction states—not only whether the code compiles.
- For data/offline changes, trace the complete lifecycle and failure/recovery paths—not only the happy path.

These pillars are a decision framework, not fixed percentage targets or a rigid ranking. Choose the right balance based on evidence from the affected workflow.
