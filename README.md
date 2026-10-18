# 🛢️ Maintenance Tracker – Progressive Web App

[![Coverage](https://img.shields.io/endpoint?url=https://oil-change-reminder-999f4.web.app/coverage/badge.json)](https://github.com/glorynguyen/xe/actions/workflows/deploy-to-firebase.yml)

A comprehensive vehicle maintenance tracking application built with React, Firebase, and IndexedDB. Track multiple vehicles, manage maintenance schedules, and never miss a service reminder again.

![Dashboard](screenshots/dashboard_with_demo_car_1764915958809.png)

## ✨ Features

### 🚗 Vehicle Management
- **Multiple Vehicles**: Track unlimited cars, motorcycles, or any vehicle
- **Detailed Information**: Store nickname, model, year, and custom intervals
- **Quick Overview**: Dashboard shows all vehicles with maintenance status at a glance
- **Visual Indicators**: Color-coded cards highlight overdue maintenance
- **Full Editing**: Edit vehicle details and maintenance intervals anytime

### 📝 Maintenance Tracking
- **Complete History**: Log all maintenance activities with dates, odometer readings, and notes
- **Specialized Oil Changes**: Dedicated workflow for tracking oil changes with specific intervals
- **Multiple Reminder Types**: Tire rotations, inspections, brake service, and more
- **Custom Intervals**: Set unique maintenance schedules for each vehicle
- **Automatic Calculations**: App calculates next service date based on km and time intervals
- **Overdue Alerts**: Visual warnings when maintenance is past due

### 🔔 Smart Reminders
- **Push Notifications**: Receive real-time alerts on your device when maintenance is due (supports iOS and Android)
- **Customizable Types**: Create custom reminder categories with icons
- **Dual Tracking**: Monitor both mileage-based and time-based intervals
- **Status Dashboard**: See all upcoming and overdue maintenance at a glance
- **Flexible Management**: Edit or delete reminder types as needed

### ☁️ Cloud Sync & Local Storage
- **Offline-First**: Works completely offline with IndexedDB
- **Google Sign-In**: Optional cloud sync across devices
- **Data Consistency**: Automatic sync when online
- **Local Mode**: Full functionality without an account
- **Conflict Resolution**: Smart merging of local and cloud data

### 📊 Data Management
- **Export to JSON**: Backup all your data for portability
- **Import Data**: Restore from previous exports with full validation
- **User Feedback**: Share ideas or report issues directly through the app
- **Privacy First**: Your data stays on your device unless you enable cloud sync

### 📱 Progressive Web App
- **Installable**: Add to home screen for a native app experience
- **Offline Support**: Service worker caching for reliable offline use
- **Responsive Design**: Optimized for desktop, tablet, and mobile
- **Fast Loading**: High performance powered by Vite 7
- **Modern UI**: Clean, intuitive interface with interactive feedback

## 🎯 Screenshots

### Dashboard
![Dashboard Overview](screenshots/dashboard_populated_1764915928016.png)
*Main dashboard showing all vehicles and their maintenance status*

### Add Vehicle
![Add Vehicle Form](screenshots/add_vehicle_form_1764915938258.png)
*Simple form to add new vehicles with custom intervals*

### Vehicle Details
![Vehicle Details](screenshots/vehicle_details_demo_car_1764916968191.png)
*Detailed view showing maintenance history and upcoming reminders*

### Add Maintenance Record
![Add Record](screenshots/add_record_form_1764915978317.png)
*Log maintenance activities with date, odometer, and notes*

### Reminder Types
![Reminder Types](screenshots/reminder_types_page_1764916022924.png)
*Manage and customize maintenance reminder categories*

### Data Export
![Export Data](screenshots/export_data_page_1764916063406.png)
*Export and import your data for backup and portability*

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | React 19 + TypeScript |
| **Build Tool** | Vite 7 |
| **State Management** | React Context API |
| **Local Database** | Dexie (IndexedDB wrapper) |
| **Cloud Database** | Firebase Firestore |
| **Authentication** | Firebase Auth (Google) |
| **Notifications** | Firebase Cloud Messaging (FCM) |
| **Architecture** | Repository & Provider Pattern |
| **PWA** | vite-plugin-pwa |
| **Styling** | Vanilla CSS |
| **Testing** | Playwright (E2E), Vitest (Unit) |

## 📦 Architecture

The application follows a decoupled **Repository and Provider pattern** to handle multiple data sources seamlessly:
- **Repositories**: Define the business logic and high-level data operations.
- **Providers**: Implement the actual data fetching for specific platforms (Firestore vs. IndexedDB).
- **Sync Service**: Orchestrates data movement between local and cloud providers to ensure offline-first reliability.

## 📦 Installation

### Prerequisites
- Node.js 18+ (using NVM recommended)
- Firebase project (for cloud sync features)

### Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/yourusername/xe.git
   cd xe
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure Firebase** (optional, for cloud sync)
   
   Create a `.env` file in the root directory:
   ```env
   VITE_FIREBASE_API_KEY=your_api_key
   VITE_FIREBASE_AUTH_DOMAIN=your_auth_domain
   VITE_FIREBASE_PROJECT_ID=your_project_id
   VITE_FIREBASE_STORAGE_BUCKET=your_storage_bucket
   VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
   VITE_FIREBASE_APP_ID=your_app_id
   VITE_FIREBASE_MEASUREMENT_ID=your_measurement_id
   VITE_FIREBASE_VAPID_KEY=your_vapid_key
   ```

4. **Run development server**
   ```bash
   npm run dev
   ```
   App runs at: `http://localhost:5173`

## 🧪 Testing

### Run All Tests
```bash
# Start emulator (Terminal 1)
npm run emulator

# Run unit tests
npm run test:unit

# Run Playwright E2E tests
npm run test:pw
```

### Individual Test Suites
```bash
# Open Playwright UI
npm run test:pw:ui

# Run coverage report
npm run test:unit:coverage

# Write the shields.io badge JSON (defaults to dist/coverage/badge.json)
npm run coverage:badge
```

### Coverage Badge
CI publishes only `coverage/badge.json` (the line-coverage percentage) to Firebase Hosting for the README badge. The full HTML report contains source code, so it is uploaded as the private `coverage-report` workflow artifact and summarized in the job summary instead of being hosted.

### Pre-commit Hook
Husky automatically runs linting and basic checks before each commit.

### Commit Messages
Commits must follow [Conventional Commits](https://www.conventionalcommits.org/) (e.g. `feat(today): add quick-log sheet`, `fix: handle empty odometer`). A `commit-msg` hook runs commitlint and rejects anything else.

## 🏗️ Build & Deploy

### Releases & Versioning
Every push to `main` runs [semantic-release](https://semantic-release.gitbook.io/) in CI before the build. It reads the commits since the last tag and creates a `vX.Y.Z` tag plus a GitHub Release:

| Commit | Release |
|---|---|
| `fix:` / `perf:` | patch |
| `feat:` | minor |
| `feat!:` or a `BREAKING CHANGE:` footer | major |
| `docs:`, `test:`, `ci:`, `refactor:`, `chore:`, … | none (still deployed) |

The app version shown in Settings and `version.json` comes from the latest tag (`git describe`), not `package.json`. Run `git fetch --tags` to get the same version in local builds.

### Production Build
```bash
npm run build
```

### Preview Production Build
```bash
npm run preview
```

### Deploy to Firebase Hosting
```bash
npm run build
firebase deploy
```

### Deploy to Vercel/Netlify
Connect your Git repository, and the platform will automatically build and deploy.

## 📁 Project Structure

```
xe/
├── public/
│   ├── manifest.json          # PWA manifest
│   └── icons/                 # App icons
├── src/
│   ├── components/            # Reusable UI components
│   ├── contexts/              # React Contexts (Auth, State)
│   ├── hooks/                 # Custom React hooks for data access
│   ├── pages/                 # Application views and routing
│   ├── services/              # Core business logic
│   │   ├── providers/         # Implementation of data providers (Firestore/IndexedDB)
│   │   ├── syncService.ts     # Cloud-local synchronization logic
│   ├── styles/                # CSS and global styles
│   ├── types/                 # TypeScript interfaces and types
│   ├── utils/                 # Helpers (validation, migration, cleaning, error handling)
│   ├── App.tsx                # Main app component & routing
│   └── main.tsx               # Application entry point
├── tests/
│   ├── comprehensive-workflows.spec.ts  # Playwright E2E specs
│   └── utils/                           # Test helpers
├── .husky/                    # Git hooks
└── package.json
```

## 🔧 Configuration

### PWA Configuration
The app is configured as a PWA in `vite.config.ts`:
- Automatic service worker updates
- Offline caching strategy
- Installable on mobile devices
- Custom app icons and theme colors

### Firebase Emulator
For local development and testing:
```bash
npm run emulator
```
This starts:
- Auth emulator on port 9099
- Firestore emulator on port 8081

## 🎨 Customization

### Adding Custom Reminder Types
1. Navigate to Settings → Manage Reminder Types
2. Click "Add Reminder Type"
3. Enter name, icon, and default intervals
4. Save and use in maintenance records

### Modifying Calculation Logic
Edit `src/services/maintenance.ts` to customize:
- Next maintenance date calculations
- Overdue threshold logic
- Reminder priority sorting

## 🔐 Privacy & Security

- **Local-First**: All data stored locally by default
- **Optional Cloud Sync**: Sign in only if you want cross-device sync
- **No Tracking**: No analytics or third-party trackers
- **Data Ownership**: Export your data anytime
- **Secure Auth**: Firebase Authentication with Google Sign-In

## 🗺️ Roadmap

### ✅ Completed (v1.0)
- [x] Multiple vehicle support
- [x] Maintenance history tracking
- [x] Custom reminder types
- [x] Cloud sync with Firebase
- [x] Offline-first with IndexedDB
- [x] Push notifications for reminders (v1.1 feature merged early)
- [x] Dark mode support (Manual toggle & System preference)
- [x] Service cost tracking & analytics
- [x] User feedback system
- [x] Data export/import
- [x] PWA installation
- [x] Automated screenshot generation (Cypress)
- [x] Repository/Provider architecture

### 🚧 In Progress (v1.1)
- [ ] PDF export for maintenance history
- [x] Fuel consumption tracking

### 🔮 Future (v2.0)
- [ ] Multi-language support
- [ ] Garage/mechanic integration
- [ ] Parts inventory tracking
- [ ] Photo attachments for records
- [ ] Calendar integration
- [ ] Sharing vehicles with family members

## 🤝 Contributing

Contributions are welcome! Please follow these steps:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Make your changes
4. Run tests (`npm run test:precommit`)
5. Commit your changes (`git commit -m 'Add amazing feature'`)
6. Push to the branch (`git push origin feature/amazing-feature`)
7. Open a Pull Request

### Development Guidelines
- Write tests for new features
- Follow existing code style
- Update documentation as needed
- Ensure all tests pass before submitting PR

## 🐛 Troubleshooting

### Husky pre-commit hook fails
If you encounter `MODULE_NOT_FOUND` or `command not found` errors:
- The `.husky/pre-commit` hook includes NVM sourcing and ELECTRON_RUN_AS_NODE fixes
- Ensure you have the emulator and dev server running before committing

### Firebase connection issues
- Check your `.env` file has correct Firebase credentials
- Verify Firebase project has Auth and Firestore enabled
- For local testing, use `npm run emulator`

### IndexedDB errors
- Clear browser cache and IndexedDB
- Check browser console for specific errors
- Ensure browser supports IndexedDB (all modern browsers do)

## 📄 License

[MIT License](LICENSE)

## 🙏 Acknowledgments

- Built with [React](https://react.dev/)
- Powered by [Firebase](https://firebase.google.com/)
- Tested with [Cypress](https://www.cypress.io/)
- Icons from various emoji sets

---

**Made with ❤️ for vehicle owners who want to stay on top of maintenance**
