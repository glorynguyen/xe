# Offline Sync Verification Harness

## Goal

Verify Offline-First behavior independently of UI success indicators. The oracle separates local intent, request-in-flight, remote operation receipt, and local acknowledgement. This distinction is mandatory: a Firestore commit can succeed while its response is lost, and the client must retry the same operation ID without creating a second logical effect.

The oracle must not import production reconciliation, providers, workers, Dexie, or Firebase code.

## Existing production verification

The repository already has Firebase Auth/Firestore Emulator tests, real IndexedDB atomicity/lease tests, and Playwright regressions. The existing browser regression covers Vehicle + Maintenance Record offline CRUD, restart/reconnect, dependency ordering, stale snapshot protection, deletion and two tabs sharing one browser context. The Vehicle adversarial suite covers owner-scoped cascade and late child-write fencing.

## Layers and acceptance criteria

1. **Fast deterministic oracle tests (every PR):** session generations, ownership, revision monotonicity, dependencies, bounded batches, lease fencing, snapshot safety, remote receipt idempotency and ambiguous outcomes.
2. **Real IndexedDB (every PR):** keep all existing atomicity, migration, lease concurrency and cross-tab tests. The reference model is not a substitute for these.
3. **Firebase Emulator (every PR):** keep adapter, Rules, account-worker, snapshot materialization and receipt-photo tests. Assertions should inspect persisted cloud documents and receipts, not only provider callbacks.
4. **Playwright lifecycle (every PR):** retain current offline/reconnect, restart and same-context multi-tab tests. A separate browser context is required to model a separate device; do not describe pages in one context as separate devices.
5. **Fault injection:** exercise failures before request, after remote commit/before response, and after response/before local acknowledgement. For the ambiguous case, verify the same durable operation ID is retried and only one remote receipt/effect exists.
6. **Generated schedules:** deterministic seed + event trace, with failing seeds promoted to fixed regression cases. Keep the reference oracle independent from the production algorithm.

## Oracle invariants

- **Session isolation:** no stale session can claim or acknowledge after logout/account switch, including same-UID re-login.
- **Atomicity:** entity row, identity mapping and outbox intent either all commit or none commit (proved by real IndexedDB tests).
- **Idempotency:** one operation ID maps to one immutable remote receipt/payload; replay returns the same logical receipt.
- **Ordering:** explicit dependencies must be acknowledged locally before dispatching dependent work; remote receipts are also checked before commit.
- **Lease fencing:** expired/replaced claim tokens cannot acknowledge a newer claim. An already in-flight request may still commit remotely, but its stale worker cannot acknowledge it.
- **Snapshot safety:** foreign, stale, incomplete snapshots cannot overwrite pending local intent or resurrect a tombstone.
- **Liveness:** eligible work beyond the batch limit, retry deadline, reconnect and restart eventually progresses when prerequisites recover.
- **Ownership:** child writes and Vehicle cascades are constrained by authenticated owner and parent identity.

## Adversarial matrix

| Area | Failure schedule | Required proof |
|---|---|---|
| Session | logout/login same UID; A → B during pending request | old session cannot announce readiness or acknowledge |
| Multi-tab/device | two tabs and two independent browser contexts claim concurrently | one valid lease; no duplicate logical effects |
| Ambiguous outcome | server commits, response is dropped | same operation ID retried; one receipt/effect |
| Lease | expiry during request; stale worker resumes | stale token cannot mutate claim state |
| Queue | more than one worker batch | bounded invocations continue without another user event |
| Snapshot | old active snapshot after newer update/delete | local intent/revision/tombstone wins |
| Parent lifecycle | child create races Vehicle deleting | late child rejected; foreign and user-wide rows survive |
| Receipt photos | Storage succeeds, cloud acknowledgement is lost; account changes | bytes retained until all required acknowledgements |
| Restart | browser closes with pending and in-flight work | durable state resumes after readiness |
| Entity coverage | CRUD/retry/snapshot/delete for all enabled entity families | local and cloud state converge without ID conversion |

## Entity coverage

Vehicles, Maintenance Records, custom Reminder Types, Inspections (checklist state and logs), Vehicle Documents, Fuel Records, Parts (account-wide and Vehicle-scoped), legacy Oil Changes, and receipt-photo jobs. Legacy Oil Changes remain a distinct collection and preserve numeric local Dexie IDs. Receipt-photo binary payloads remain a separate queue, not ordinary outbox rows.

## Scope boundaries and known gaps

The reference model and deterministic schedules are test-only. They do not yet drive every production entity adapter through a common generated event interface. The current Playwright suite proves two tabs in one context, not a second device/browser context. Network-level response dropping for the Firebase SDK is not claimed unless a test explicitly demonstrates the remote commit followed by a lost response against the Emulator. Do not mark these gaps complete based solely on model tests.

No production Rules/Indexes/Storage/Hosting deployment is authorized by this harness.
