# Offline Sync Verification Harness

## Goal

Verify the deployed Offline-First contract independently of UI success indicators. The harness must compare the real application state (Dexie, durable outbox, worker/lease state, Firestore Emulator documents and operation receipts) against an independent expected-state model.

This is a verification layer, not a second sync implementation. It must never import production reconciliation/worker code into the oracle.

## Existing foundation (main at `46f2418a1a6be0faa6582c6b4ed75cc2c8ac34d7`)

- Playwright is already configured for Chromium, Firefox, WebKit and mobile projects.
- Firebase Auth/Firestore Emulator is configured at ports 9099/8081.
- `tests/offline-sync-regression.spec.ts` already covers Vehicle + Maintenance Record offline CRUD, restart/reconnect, dependency ordering, stale snapshot protection, deletion and a same-account two-tab replay.
- `tests/vehicle-delete-adversarial.spec.ts` covers owner-scoped cascade, foreign-owner preservation, user-wide reminder preservation and late-child-create fencing.
- Vitest currently uses a mocked Dexie implementation for most unit tests; real IndexedDB coverage exists in dedicated workflows/jobs and must remain part of verification.

## Harness layers

1. **Fast deterministic layer (every PR):** Vitest unit/integration tests for atomic local intent, identity mapping, outbox ordering, lease fencing, retry/idempotency and snapshot reconciliation. Never weaken existing coverage thresholds.
2. **Emulator integration layer (every PR):** run actual Auth/Firestore Rules and each enabled entity adapter against the Emulator. Inspect cloud documents and durable operation receipts, not just provider callbacks.
3. **Browser lifecycle layer (every PR):** Playwright for offline → mutation → reconnect, restart, multi-tab and account/session lifecycle. Use separate browser contexts when simulating separate devices; separate pages in one context only model tabs sharing browser storage.
4. **Adversarial layer (PR + scheduled):** inject failures at request boundaries (before send, after remote commit/before response, after response/before local acknowledgement), lease expiry, account switch, stale snapshots and queue boundaries.
5. **Generated sequence layer (scheduled initially):** deterministic seeded operation sequences compared against an independent reference model. Persist seed, event trace and emulator state summary for every failure so it can be replayed as a fixed regression.

## Required oracle invariants

- Account/session isolation: no operation, acknowledgement, snapshot or Storage side effect crosses UID or stale session generation.
- Atomicity: entity row, identity mapping and outbox intent either all commit or none commit.
- Idempotency: retrying one operation ID creates at most one logical remote effect.
- Ordering: same-entity predecessors and explicit dependencies are acknowledged before dependents.
- Lease fencing: expired/replaced claim tokens cannot acknowledge, release or renew a newer claim.
- Snapshot safety: foreign, stale or incomplete snapshots cannot overwrite pending local intent or resurrect tombstones.
- Liveness: eligible work beyond the batch limit, retry deadline, reconnect and restart eventually progress when prerequisites recover.
- Ownership: child writes and Vehicle cascades are constrained by both authenticated owner and parent identity.

## Mandatory adversarial matrix

| Area | Failure schedule | Required proof |
|---|---|---|
| Session | logout/login same UID; A → B during pending request | old session cannot announce readiness or acknowledge |
| Multi-tab/device | simultaneous claims from two tabs and two browser contexts | one valid lease; no duplicate logical effects |
| Ambiguous outcome | Firestore commits, response is dropped | same operation ID is retried idempotently |
| Lease | expiry during request; stale worker resumes | stale token cannot mutate claim state |
| Queue | more than one worker batch | bounded invocations continue without another user event |
| Snapshot | old active snapshot after newer update/delete | local intent/revision/tombstone wins |
| Parent lifecycle | child create races Vehicle deleting | late child rejected; foreign and user-wide rows survive |
| Receipt photos | Storage succeeds, cloud acknowledgement is lost; account changes | owner/photo/job identity remains stable; bytes retained until acknowledgements |
| Restart | browser closes with pending and in-flight work | durable state resumes after readiness |
| Entity coverage | CRUD/retry/snapshot/delete for all enabled entity families | local and cloud state converge without ID conversion |

## Entity coverage

The harness must explicitly include Vehicles, Maintenance Records, custom Reminder Types, Inspections (checklist state and logs), Vehicle Documents, Fuel Records, Parts (account-wide and Vehicle-scoped), legacy Oil Changes, and receipt-photo jobs. Legacy Oil Changes remain a distinct collection and preserve numeric local Dexie IDs. Receipt-photo binary payloads remain a separate queue and are not treated as ordinary outbox rows.

## Execution policy

- Every PR: deterministic tests + Emulator adapter/Rules tests + critical Playwright regressions.
- After merge: full offline/reconnect suite on the exact main SHA.
- Scheduled: randomized seeded sequences and longer soak runs; promote every discovered failure to a deterministic regression test.
- Report the exact commit SHA, seed/trace for generated tests, test layer, and whether the assertion inspected Dexie, outbox, Firestore or Storage.
- CI green is necessary but not sufficient: an untested invariant remains an explicit verification gap.
- No production Rules/Indexes/Storage/Hosting deployment is authorized by this harness.

## First implementation milestone

Establish the independent state oracle and a repeatable failure trace format, then connect it to real IndexedDB + Emulator fixtures. Do not duplicate production sync algorithms in the oracle, and do not add a second scheduler or worker to the application.
