# GEMINI.md - Maintenance Tracker PWA

## Project Overview
Maintenance Tracker (also known as Oil Change Reminder) is a high-performance Progressive Web App (PWA) designed for vehicle maintenance tracking. It features an offline-first architecture, cloud synchronization, and push notifications.

- **Primary Technologies:** React 19, TypeScript, Vite 7.
- **Experimental Features:** React Compiler (via `babel-plugin-react-compiler`).
- **Data Persistence:** Dexie (IndexedDB) for local storage, Firebase Firestore for cloud sync.
- **Authentication:** Firebase Auth (Google Sign-In).
- **Notifications:** Firebase Cloud Messaging (FCM).
- **Styling:** Vanilla CSS.
- **State Management:** React Context (Auth, Theme, Currency).

## Architecture & Patterns

### Repository & Provider Pattern
The project uses a decoupled data access layer to handle multiple data sources (Local vs. Cloud):
- **Providers:** Platform-specific implementations (e.g., `IndexedDBMaintenanceRecordProvider`, `FirestoreMaintenanceRecordProvider`).
- **Repositories:** Coordinate providers and encapsulate business logic (e.g., `MaintenanceRecordRepository`).
- **Hooks:** React hooks (e.g., `useMaintenanceRecords`) consume repositories to provide data to components.

### Data Models
- **MaintenanceRecord:** The primary entity for tracking services. Replaces the legacy `OilChange` model. Supports costs, currencies, and multiple reminder types.
- **ReminderType:** Defines service categories (e.g., "Oil Change", "Tire Rotation") with default intervals.
- **ReceiptPhotoRef:** Metadata for photos stored in IndexedDB (as WebP blobs) and Firebase Storage.

### Offline-First & Sync Logic
- **IndexedDB:** The primary source of truth. All changes are first applied locally.
- **Sync Service:** `src/services/syncService.ts` handles migration and ongoing synchronization between IndexedDB and Firestore.
- **Migration:** Automated migration of local data to Firestore upon first sign-in.

## Building and Running

### Key Commands
- `npm run dev`: Starts the Vite development server.
- `npm run build`: Compiles the project using TypeScript and Vite.
- `npm run preview`: Previews the production build locally.
- `npm run emulator`: Starts Firebase Auth and Firestore emulators.
- `npm run lint`: Runs ESLint for code quality checks.
- `npm run repomix`: Generates a repository context file for LLM consumption.

### Environment Setup
Requires a `.env` file with Firebase configuration:
```env
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
VITE_FIREBASE_VAPID_KEY=...
```

## Testing

### Strategy
The project uses Playwright for end-to-end (E2E) testing and Vitest for unit/integration testing.

### Commands
- `npm run test:unit`: Runs Vitest unit tests.
- `npm run test:pw`: Runs Playwright E2E tests.
- `npm run test:pw:ui`: Opens Playwright's UI for interactive debugging.
- `npm run test:unit:coverage`: Generates code coverage reports via Vitest.

## Development Conventions

### Coding Standards
- **Component Structure:** Functional components with React 19 patterns.
- **Type Safety:** Strict TypeScript usage for all services, hooks, and components.
- **Data Access:** Always use the Repository/Provider pattern. Avoid direct Firestore/IndexedDB calls in components.
- **Error Handling:** Use `src/utils/errorHandler.ts` for consistent error reporting.

### PWA Standards
- **Service Worker:** Managed via `vite-plugin-pwa` with `autoUpdate`.
- **Caching:** Runtime caching for Google Fonts and static assets defined in `vite.config.ts`.
- **Manifest:** Configured in `vite.config.ts`.

### Directory Structure
- `src/components/`: Reusable UI elements (e.g., `ReceiptPhotoUploader`).
- `src/contexts/`: Global state (Auth, Theme, Currency).
- `src/hooks/`: Data access and utility hooks.
- `src/pages/`: Application views (including `AdminDashboard`).
- `src/services/`: Business logic and sync services.
  - `src/services/providers/`: Data providers and repositories.
- `src/styles/`: Component and global styles.
- `src/types/`: Centralized TypeScript interfaces (`index.ts`).
- `src/utils/`: Shared helpers (migration, validation, formatting, error handling).
- `tests/`: Playwright E2E specs and fixtures.


## Mandatory Repository Change Guardrails

All coding agents and contributors MUST read and follow the repository-root `AGENTS.md` before changing code, tests, Firestore Rules, CI, or architecture. The impact-analysis, security-rules, regression-testing, and CI-verification requirements there are release-blocking—not optional review suggestions.
