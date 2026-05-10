# Implementation Plan: Search & Filter Functionality

## Goal
Enhance the Dashboard UX by allowing users to search for vehicles and filter them by maintenance status (Overdue, Upcoming, Up-to-date).

## Proposed Changes

### 1. Dashboard UI Enhancements
- Add a `SearchBar` and `FilterChips` section in `src/pages/Dashboard.tsx` above the vehicle grid.
- Search should filter by `nickname`, `model`, and `year`.
- Filter chips for status:
    - **All**: Show all vehicles.
    - **Overdue**: Show vehicles where `anyDue` is true and days until due is negative.
    - **Upcoming**: Show vehicles where `anyDue` is true but not yet overdue.
    - **Up-to-date**: Show vehicles with no due reminders.

### 2. Logic Implementation
- Implement `useState` for `searchQuery` and `activeFilter` in `Dashboard.tsx`.
- Create a `filteredVehicles` computed array that applies both search and status filters.
- Update the vehicle grid to map over `filteredVehicles` instead of the raw `vehicles` array.

### 3. Styling
- Add styles for the search input and filter chips in `src/styles/Dashboard.css`.
- Ensure mobile-friendly touch targets for filter chips.

## Progress Tracking
- [x] Research & Setup (Identify filter logic)
- [x] Implement Search Query Logic
- [x] Implement Status Filter Logic
- [x] Add UI Components (Input & Chips)
- [x] Styling & Visual Polish
- [ ] Verification & Testing

## Verification Plan
1.  **Search Test**: Type a vehicle nickname and verify only that vehicle is shown.
2.  **Filter Test**: Select "Overdue" and verify only vehicles with overdue tasks are displayed.
3.  **Combination Test**: Search for a vehicle AND apply a filter to ensure they work together.
4.  **Empty State**: Verify that searching for a non-existent vehicle shows a clear "No results found" message.

---

# Future Improvements Backlog

Ideas to make the app better, prioritized by impact. Pick one as the next implementation plan.

## High Impact

### 1. Receipt Photo Attachments
Attach a photo of the receipt/invoice to each maintenance record.
- **Why**: Transforms the app from a tracker into a trusted record-of-truth. Biggest single UX win for a mobile-first PWA.
- **Where**: `MaintenanceRecord` type, add-oil-change form, vehicle detail page.
- **Tech**: `<input type="file" accept="image/*" capture>`, client-side compression (canvas → webp, quality 0.6), IndexedDB locally / Firebase Storage when signed in.

#### v1 — Local-first, soft cap + waitlist
Ship the feature without a billing system. Validate demand first, monetize later.
- [x] Capture photo via `<input type="file" accept="image/*" capture="environment">`.
- [x] Compress on client (canvas → webp @ quality 0.6) — target ~150KB per photo.
- [x] Store locally in IndexedDB (anonymous and signed-in users).
- [ ] Sync to Firebase Storage when signed in (path: `users/{uid}/receipts/{recordId}.webp`) — **Deferred to v2**.
- [x] Wrap uploads in `canUploadPhoto(user)` so v2 can swap in entitlement logic with no call-site changes.
- [x] Soft cap on free users: 50 photos per vehicle OR 200MB total per user.
- [x] When cap is hit, show "Premium coming soon — notify me" CTA.
- [ ] Update Firebase Storage rules to enforce the cap server-side (v2).

#### v2 — Premium tier (only after ~100+ users hit the cap)
Don't build this until v1 demand is proven. Subscription ops is multi-week work; premature monetization kills momentum.
- [ ] Use **RevenueCat** (free up to $2.5K MRR) over raw Stripe — handles web + iOS + Android uniformly.
- [ ] `users/{uid}` doc gains `tier: 'free' | 'premium'` and `premiumUntil: Date`.
- [ ] Mirror `tier` to a Firebase Auth custom claim for fast Storage rules checks (no Firestore read per upload).
- [ ] Free tier: photos in IndexedDB only (still useful, still synced via Firestore record metadata).
- [ ] Premium tier: photos in IndexedDB + Firebase Storage (offline-first, syncs up when online).
- [ ] Premium gating UI: upgrade modal triggered when free user hits cap or tries to enable cross-device photo sync.
- [ ] Handle downgrade gracefully: keep existing photos accessible, block new cloud uploads, surface "X photos will be lost in 30 days unless you renew" warning.
- [ ] Webhook to handle expired/cancelled subscriptions (RevenueCat → Cloud Function → flip claim).

### 2. Quick-Log from Dashboard Card
Add a "+ Log service" action directly on each reminder row in the vehicle card.
- **Why**: The most common action ("I just got my oil changed") currently takes 3+ taps. Reduce friction on the primary use case.
- **Where**: `Dashboard.tsx` reminder-item, pre-fill add-oil-change form with reminder type.
- [x] **Done** — Added `+ Log` button to Dashboard reminders. Standardized `onNavigate` to pass `reminderTypeId` across the app, enabling direct pre-filling of the Add Record form.

### 3. Sort by Urgency on Dashboard
Auto-sort vehicles: overdue first → soonest due → most recent.
- **Why**: Natural pair with the search/filter we just shipped. Filters narrow, sort orders. With many vehicles, urgency-first is the right default.
- **Where**: `Dashboard.tsx`, extend the `filteredVehicles` computation with sort logic. Optional sort dropdown.
- [x] **Done** — `getUrgencyScore` computes the smallest `daysUntilDue` across each vehicle's *due* reminders (Infinity if none). `filteredVehicles` is sorted ascending by that score, so overdue vehicles surface first, then soonest-due, then up-to-date.

## Medium Impact

### 4. Cost Trends Chart
Visualize spend over time and cost-per-km on the dashboard.
- **Why**: Cost tracking was just added (commit `dabf6bd`). A chart makes that data feel alive instead of a list and surfaces trends users care about.
- **Where**: `DashboardStats.tsx` or new `CostTrendsChart` component.
- **Tech**: Recharts (small, fits existing stack).
- [ ] Not started

### 5. Calendar Export (.ics)
"Subscribe to maintenance calendar" link — each reminder becomes a calendar event.
- **Why**: For users who don't want push notifications, calendar subscription is low-effort and surprisingly sticky.
- **Where**: New utility for .ics generation, add to `data-export` page.
- [ ] Not started

### 6. Smarter `averageWeeklyKm`
Auto-derive average weekly km from the slope of (date, odometer) points across maintenance records.
- **Why**: Currently user-set. Auto-derived means better predictions and less manual config.
- **Where**: `src/services/maintenance.ts`, replace manual `averageWeeklyKm` with computed value.
- [ ] Not started

## Polish (Lower Effort)

### 7. First-Time User Onboarding
2-screen intro shown when `vehicles.length === 0`: "Add a vehicle → Log your first service".
- **Why**: Lifts activation. Current empty state is functional but not motivating.
- **Where**: New `Onboarding.tsx` component, swap with current empty state.
- [ ] Not started

### 8. PWA Install Prompt
One-time "Install app" banner for mobile Safari/Chrome users with 1+ vehicle.
- **Why**: PWA discoverability is poor; an in-app prompt converts engaged users.
- **Where**: New install-prompt hook + banner component.
- [ ] Not started
