# GEMINI.md - Maintenance Tracker PWA

## Project Overview
Maintenance Tracker (also known as Oil Change Reminder) is a high-performance Progressive Web App (PWA) designed for vehicle maintenance tracking. It features an offline-first architecture, cloud synchronization, and push notifications.

- **Primary Technologies:** React 19, TypeScript, Vite 7.
- **Data Persistence:** Dexie (IndexedDB) for local storage, Firebase Firestore for cloud sync.
- **Authentication:** Firebase Auth (Google Sign-In).
- **Notifications:** Firebase Cloud Messaging (FCM).
- **Styling:** Vanilla CSS with CSS Modules.

## Architecture & Patterns

### Repository & Provider Pattern
The project uses a decoupled data access layer to handle multiple data sources (Local vs. Cloud):
- **Providers:** Implement low-level data operations for specific platforms (e.g., `IndexedDBMaintenanceRecordProvider`, `FirestoreMaintenanceRecordProvider`).
- **Repositories:** Coordinate providers and encapsulate business logic.
- **Hooks:** React hooks (e.g., `useMaintenanceRecords`) use repositories to expose data to components.

### Offline-First & Sync Logic
- **IndexedDB:** The primary source of truth for the UI. All changes are first applied locally.
- **Sync Service:** `src/services/syncService.ts` handles merging local data with Firestore when the user is online and authenticated.
- **Connectivity Awareness:** Hooks monitor `navigator.onLine` to switch between local and cloud providers dynamically.

## Building and Running

### Key Commands
- `npm run dev`: Starts the Vite development server.
- `npm run build`: Compiles the project using TypeScript and Vite.
- `npm run preview`: Previews the production build locally.
- `npm run emulator`: Starts Firebase Auth and Firestore emulators.
- `npm run lint`: Runs ESLint for code quality checks.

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
The project relies on Cypress for end-to-end (E2E) testing. Tests are designed to run against the Firebase emulator.

### Commands
- `npm run test:precommit`: Runs comprehensive workflow tests.
- `npm run test:auth`: Validates authentication flows.
- `npm run test:consistency`: Ensures data remains consistent between local and cloud.
- `npm run cypress:open:emulator`: Opens the Cypress UI with emulator settings enabled.

## Development Conventions

### Coding Standards
- **Component Structure:** Functional components using React 19 hooks and patterns.
- **Type Safety:** Strict TypeScript usage for all services, hooks, and components.
- **Styling:** Use Vanilla CSS. Prefer CSS Modules or component-specific `.css` files.
- **Data Access:** Always use the Repository/Provider pattern. Do not access Firestore or IndexedDB directly from components.

### PWA Standards
- **Service Worker:** Managed via `vite-plugin-pwa` with `autoUpdate` enabled.
- **Manifest:** Defined in `vite.config.ts`.
- **Icons:** Required in various sizes in `public/icons/`.

### Directory Structure
- `src/components/`: Reusable UI elements.
- `src/contexts/`: Global state management.
- `src/hooks/`: Data access and utility hooks.
- `src/pages/`: Main application views.
- `src/services/`: Business logic, providers, and sync services.
- `src/styles/`: Component and global styles.
- `src/types/`: Centralized TypeScript interfaces.
- `src/utils/`: Shared helper functions.
