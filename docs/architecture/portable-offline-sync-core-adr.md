# ADR: Portable Offline Sync Core

- **Status:** Proposed
- **Date:** 2026-12-29
- **Decision scope:** Architecture direction for evolving Oil Reminder's offline-first implementation into a reusable core suitable for other products, including restaurant-management applications.
- **Current baseline:** `main` at `54bc0bd72f0f1842948fc43bc582fd810531b9aa` (merged PR #203, 2027-01-02).
- **Implementation status:** No production code extraction is authorized by this ADR. First prove the current production behavior, then extract behind compatibility-preserving ports.
- **Implementation checkpoint (2027-01-02):** PR #199 routes authenticated ReminderType UI CRUD through Dexie/outbox and makes Firestore inbound-snapshot-only. PR #201 aligns terminal `superseded` handling with invariant S17. PR #202 adds safe remote hard-delete convergence from complete server-confirmed snapshots while retaining stable identity mappings. PR #203 completes auth-session-generation fencing for ReminderType snapshot callbacks and Dexie transaction boundaries; its PR CI passed 57/57 steps and it was merged as `54bc0bd72f0f1842948fc43bc582fd810531b9aa`. The post-merge Firebase Hosting workflow completed successfully, although its explicit deployment-verification step was skipped. Parent Vehicle identity arrival ordering, repository-wide caller/system-writer coverage, and destructive cache-replacement safety remain open. Extraction remains NO-GO. See `entity-sync-inventory.md` for evidence and remaining gates.

## Context

Oil Reminder now has Dexie-first local mutations, an account-scoped outbox, leases and fencing, bounded replay, entity-specific Firestore transaction adapters, snapshot reconciliation, and a separate receipt-photo job lifecycle. PR #160 adds an independent reference oracle, but explicitly does not connect generated schedules to every production adapter, prove separate-browser-context coordination, or demonstrate SDK-boundary response loss after a remote commit.

The current implementation is not yet a portable core:
- The account worker imports Firebase Auth/Firestore, the Dexie outbox table, and Oil Reminder entity adapters directly.
- Lease and eligibility code is coupled to the current Dexie schema and Oil Reminder's account ownership model.
- Entity adapters encode domain-specific rules: Vehicle parent/child lifecycle and cascade, maintenance revision semantics, Parts absolute target quantities, legacy Oil Change identity, and receipt-photo ownership.
- The reference model is test-only and intentionally independent; it is an oracle, not a production engine or a package to publish.

Extracting these files as-is would preserve accidental dependencies and make a future restaurant product inherit vehicle-specific assumptions.

## Decision

Evolve toward a domain-agnostic, backend-agnostic Offline Sync Core with explicit ports. Do not extract the current implementation wholesale and do not create a public package until the production integration and contract tests prove the boundaries.

The core owns the generic delivery protocol. Applications own domain semantics. Infrastructure adapters own persistence, authentication/session lookup, remote transport, and durable coordination.

### Core responsibilities

1. Define a versioned, immutable operation envelope and stable operation identity.
2. Model operation lifecycle and transitions: pending, claimed/in-flight, acknowledged, retryable, blocked/conflicted, and explicit resolution.
3. Enforce account/tenant/session fencing and lease-token fencing through injected capabilities.
4. Enforce same-aggregate ordering and explicit dependency eligibility.
5. Provide bounded batch execution, retry scheduling/backoff policy hooks, and liveness signals.
6. Require idempotent remote acknowledgement/receipt semantics; promise at-least-once delivery, never exactly-once transport.
7. Expose structured diagnostics and deterministic event traces without leaking secrets or domain payloads.
8. Provide reusable adapter contract tests and deterministic fault-injection hooks.

### Application responsibilities

1. Define aggregates, operation payload schemas, validation, authorization expectations, and conflict policies.
2. Define parent-child lifecycle, tombstones, cascade behavior, and snapshot materialization rules.
3. Decide which operations are safe to queue offline and which require an online authoritative decision.
4. Define identity mapping between local and remote identifiers.
5. Integrate local domain mutation and outbox append in one database transaction.
6. Define attachment/blob lifecycle separately from ordinary JSON operations, while reusing the core's ownership, idempotency, retry, and acknowledgement principles where appropriate.

### Infrastructure ports

The core must not import Firebase, Dexie, IndexedDB, React, browser globals, or Oil Reminder entities. Define ports for:

- **OutboxStore:** atomic append with a caller-owned local transaction; read/scan eligible work; claim, renew, release, acknowledge, retry, block, and explicit resolution with compare-and-set fencing.
- **SessionProvider:** authenticated principal, tenant/organization scope, and monotonically changing session generation. UID equality alone is insufficient after sign-out/sign-in.
- **RemoteOperationAdapter:** validate and deliver one typed operation; return a structured receipt/revision or a typed retryable, ambiguous, conflict, or permanent failure.
- **ReceiptStore / remote idempotency contract:** one immutable operation ID maps to one owner-scoped logical effect and payload fingerprint. Same ID + same payload returns the same logical receipt; same ID + different payload fails closed.
- **Clock and ID generator:** injectable for deterministic tests; production implementations must provide collision-resistant IDs and trustworthy lease-time handling.
- **Scheduler / connectivity signal:** request bounded follow-up work on due retry, reconnect, startup, and remaining eligible work. Scheduling is a liveness aid, never the source of truth; durable state remains in the store.
- **Diagnostics sink:** structured, redacted events for claim, attempt, receipt, retry, conflict, block, stale-session rejection, and recovery.

Ports describe capabilities, not a mandated database or cloud provider. A Dexie implementation and Firestore adapters remain in the Oil Reminder integration layer.

## Operation envelope and invariants

The initial envelope should be versioned and transport-neutral. At minimum it needs:
- `schemaVersion`, immutable `operationId`, operation kind, immutable payload and payload fingerprint;
- tenant/owner scope, actor and originating device/session metadata where applicable;
- aggregate type and stable aggregate ID;
- local sequence and explicit dependency operation IDs;
- optional base revision / expected version and domain idempotency key;
- creation time and retry/claim metadata kept separate from the immutable intent.

Do not make every field mandatory before a concrete second application needs it. In particular, distinguish **tenant scope** from **actor identity**: a restaurant operation may be authorized for an organization and location while created by an employee on a shared POS device. Never assume one Firebase UID is the complete ownership model.

The portable contract must preserve these invariants:

- **Atomic intent:** local aggregate mutation and durable operation intent commit together or neither commits.
- **Isolation:** no operation, claim, receipt, snapshot, or acknowledgement crosses tenant/owner scope.
- **Session fencing:** a stale session, including same-principal re-login, cannot claim or acknowledge work.
- **Immutable intent:** retries reuse the exact operation ID and payload; edits create a new operation.
- **At-least-once delivery:** remote effects are idempotent by durable operation identity; no exactly-once network claim.
- **Lease fencing:** stale or expired claims cannot mutate a newer claim.
- **Ordering:** same-aggregate sequence and explicit dependencies are enforced; unrelated aggregates may progress independently where the store/transport permits.
- **Conflict visibility:** a stale base revision is surfaced as a conflict according to application policy, never silently converted to last-write-wins.
- **Snapshot safety:** remote snapshots cannot overwrite unresolved local intent, regress acknowledged versions, or resurrect tombstones.
- **Liveness:** due eligible work resumes after restart/reconnect and continues across bounded batches without a new user mutation.
- **Fail closed:** malformed, unknown-version, unsupported, foreign-scope, or unauthorized operations remain diagnosable and are not silently discarded.

## Vehicle durable operation receipts (Oil Reminder integration)

The Vehicle Firestore adapter stores one immutable receipt document per update operation under the Vehicle's mutationReceipts subcollection, keyed by operation ID. The aggregate revision update and receipt are created in the same Firestore transaction. A retry reads that exact receipt and validates owner, operation ID, operation kind, base revision, resulting revision, and a SHA-256 fingerprint of the canonical immutable payload. It returns the original logical acknowledgement even if later devices have advanced the Vehicle.

Reusing an operation ID with a different payload or base revision fails closed. A stale operation without a matching receipt remains a genuine revision conflict; receipts do not implement last-write-wins or suppress conflicts. Firestore Rules make receipts owner-scoped and immutable, and require the corresponding parent revision update in the same atomic write. Ordinary online Vehicle updates that preserve existing outbox receipt metadata remain compatible.

Receipts are retained durably. Do not add TTL or cleanup until a maximum retry/recovery horizon and safe archival protocol are explicitly defined; deleting a receipt too early would make an old ambiguous operation indistinguishable from an operation that never committed. This remains at-least-once delivery with durable idempotency, not exactly-once network delivery. The collection is an Oil Reminder transport detail and must not leak into the portable core contract.

## Restaurant-management portability constraints

A restaurant product is a useful second domain, not a reason to bake restaurant concepts into the core. The following must remain application policies and receive their own domain tests:

- **Tenant and location scope:** organization, branch/location, employee, role, and shared device may all differ. An employee can work across shifts or locations; a device can be shared. Session fencing must not be confused with tenant authorization.
- **Orders and kitchen workflow:** order creation, line changes, voids, kitchen tickets, and status transitions have domain-specific ordering and audit requirements. Do not treat every update as a generic last-write-wins document replacement.
- **Inventory:** stock movement is generally a ledger of business events (receive, consume, waste, transfer, count adjustment), not a blindly replayed quantity increment. Offline concurrent adjustments need an explicit policy and reconciliation model.
- **Payments:** payment authorization/capture/refund and external terminal interactions must not be treated as ordinary offline CRUD. Queue only operations explicitly safe under the payment provider's idempotency and compliance model; the core must not promise that an offline payment is valid.
- **Pricing, tax, discounts and receipts:** calculations and legal/audit rules belong to the restaurant domain and may require server-authoritative validation.
- **Attachments:** receipt scans and product images need a separate blob transfer lifecycle with durable references, ownership, and cleanup rules.

The second application should prove that the core is generic. If it requires importing Vehicle, MaintenanceRecord, Firestore, Dexie, or restaurant types into the core, the boundary is wrong.

## Target package shape (direction, not an immediate refactor)

```text
packages/
  offline-sync-core/
    src/
      contracts/       # operation envelope, ports, typed outcomes
      engine/          # eligibility, claims, bounded replay orchestration
      policy/          # retry and conflict policy interfaces
      diagnostics/     # redacted event model
      testing/         # adapter contract suite and fault injection
apps/
  oil-reminder/
    persistence/       # Dexie schema, atomic mutation integration, migrations
    auth/              # Firebase Auth session adapter
    transport/         # Firestore operation receipts and entity adapters
    domain/            # Vehicle, Maintenance, Fuel, Parts, Inspection, etc.
    attachments/       # receipt-photo job and Storage lifecycle
  restaurant/
    ...                # future app-specific policies and adapters
```

The package name and final folder structure are not fixed. Avoid a premature monorepo/package extraction if it creates churn without improving the proven boundaries.

## Verification and extraction gates

### Gate 1 — Production correctness in Oil Reminder

- Inject failures before remote send, after server commit but before response, and after response but before local acknowledgement.
- Prove the same durable operation ID and immutable payload are retried after ambiguous outcomes, with exactly one logical remote receipt/effect.
- Run separate Playwright browser contexts against the same Emulator project to represent independent devices; test concurrent claims and restart.
- Exercise logout/login with same UID and account A → B while a request is pending.
- Drive production adapters/worker through deterministic schedules or an equivalent event harness and compare persisted local/cloud state with the independent oracle.
- Verify every enabled entity adapter, parent/child lifecycle, snapshot reconciliation, and receipt-photo job separately.
- Promote every discovered failing seed/trace to a fixed regression test.

### Gate 2 — Stable contracts

- Define ports from observed production behavior, not imagined generic abstractions.
- Run one reusable adapter contract suite against the real Dexie store and Firestore adapter integration.
- Demonstrate at least two materially different adapter configurations without adding domain-specific branches to the core.
- Preserve current Oil Reminder behavior during a strangler-style migration: one adapter/operation family at a time, with old and new paths never delivering the same operation concurrently.

### Gate 3 — Extraction and second-domain proof

- Extract only protocol/state-machine/orchestration code with no app imports.
- Publish no package until API, schema versioning, migrations, compatibility, and support policy are explicit.
- Build a small restaurant-domain vertical slice (for example, offline order draft plus a separately modeled inventory movement) to validate tenant/location scope and domain-owned conflict policy.
- Prove that the restaurant integration can use a different local store or remote transport without changing core logic.
- Keep payments and other non-offline-safe operations outside generic replay unless a dedicated, reviewed provider contract exists.

## Non-goals and guardrails

- No Firebase Functions.
- No production Rules, Indexes, Storage, Hosting, or data deployment as part of verification or extraction.
- No immediate migration of all existing adapters.
- No generic CRUD abstraction that erases operation semantics, base revisions, parent identity, or audit history.
- No promise of exactly-once delivery or conflict-free multi-writer state.
- No silent dropping, rewriting, or automatic conversion of legacy Oil Reminder records.
- No weakening of current ADR invariants to make the package appear generic.

## Consequences

This adds a deliberate architecture and verification phase before extraction. It may take more PRs than a direct file move, but it reduces the risk of exporting accidental coupling and gives Oil Reminder a stronger production correctness baseline. The reusable asset will be the protocol, ports, contract suite, and operational semantics—not the current Firebase/Dexie implementation details.


## Long-term direction: composable reusable capability ecosystem

Offline Sync Core is the first candidate reusable capability, not the entirety of the reuse strategy. The longer-term product direction is to build a catalog of independently verifiable software building blocks that can be composed into customer solutions. The goal is to reduce repeated implementation while keeping customer-specific business rules explicit.

### Composition model

Organize reusable assets into four broad categories. These are discovery and ownership categories, not a requirement that every item become a separate package:

- **Foundation modules:** cross-cutting contracts and capabilities such as identity/session context, tenant and location context, authorization integration points, persistence ports, event contracts, observability, and test infrastructure.
- **Business capabilities:** cohesive capabilities such as offline sync, inventory ledger, order/workflow orchestration, document management, audit trail, notifications, search, and reporting. Each capability owns its own domain contract; do not force unrelated domains into generic CRUD.
- **Infrastructure integrations:** replaceable adapters for databases, remote APIs, authentication providers, object storage, messaging, email, and other external systems.
- **Experience components:** reusable UI primitives and workflows such as forms, tables, search/filter patterns, dashboards, and accessible interaction components. UI components must not silently own business policy.

A customer solution composes selected capabilities with compatible foundation modules and infrastructure adapters, then adds customer-specific domain policies, integrations, and experience. The composition must be explicit and inspectable; avoid hidden dependency injection, implicit global configuration, or a monolithic starter that obscures what is being reused.

### Reusable module quality contract

A module is considered a reusable building block only when it has:

1. A clearly stated purpose, scope, non-goals, and ownership.
2. Stable, documented public contracts with typed inputs, outputs, events, and failure semantics.
3. Explicit dependencies and supported compatibility ranges; no undeclared imports from a consuming application.
4. Configuration for legitimate variation and extension points for application-owned policy.
5. Replaceable infrastructure adapters where external systems are involved.
6. Independent unit, integration, contract, security, and relevant adversarial tests.
7. Installation, composition, migration, troubleshooting, and operational documentation with a working example.
8. Versioning and a compatibility/deprecation policy, including data/schema migration expectations where applicable.
9. Observability that is useful to operators while redacting credentials, personal data, and sensitive payloads.

Do not split code into packages solely to increase package count. A cohesive module may contain multiple internal folders; extraction is justified by a stable boundary and demonstrated reuse, not by file size or aesthetic preference.

### Maturity levels

Track reusable assets with explicit maturity so experimental code is not mistaken for a customer-ready component:

- **Experimental:** useful prototype; contracts may change; not approved for production reuse.
- **Validated:** documented contract, independent tests, and at least one real integration; known limitations are recorded. Suitable for controlled reuse with review.
- **Production-ready:** supported versioning, compatibility policy, migration and rollback guidance, security review, observability, CI evidence, operational documentation, and demonstrated production use.

A second implementation or materially different integration is strong evidence of portability, but not an automatic requirement for every module before any controlled reuse. The required evidence should match the risk and scope of the module.

### Customer solution assembly workflow

For each new customer request:

1. Translate requirements into domain capabilities, constraints, security needs, scale, and integration requirements.
2. Search the reusable catalog and select only modules whose maturity and compatibility meet the customer's risk profile.
3. Compose the solution and make dependencies, adapters, configuration, and ownership visible.
4. Implement only missing customer-specific policies, workflows, integrations, and experience.
5. Verify the composed system end-to-end; individually validated modules do not guarantee that a new composition is correct.
6. Feed genuinely reusable improvements back into the catalog without leaking one customer's confidential rules or data into shared modules.

The success measure is not the percentage of code reused. It is reduced lead time and duplicated effort while preserving correctness, security, maintainability, and the ability to evolve customer-specific behavior independently.

### Initial proving strategy

Oil Reminder is the first proving ground for reusable infrastructure and capability contracts. Offline Sync is the first candidate module. A small restaurant-management vertical slice is the second-domain proof, not a commitment to build a complete restaurant product now.

Use the restaurant slice to challenge assumptions around tenant/location scope, shared devices, employee actors, order transitions, and inventory event ledgers. Keep restaurant-specific concepts in that application. Promote only the genuinely generic contracts and mechanisms into shared modules.

Do not create a large catalog or extract every apparent common utility up front. Build the catalog incrementally from repeated, verified needs, and prefer a small number of cohesive, well-supported building blocks over many thin packages.
