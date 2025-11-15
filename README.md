# 🛠️ Oil Change Reminder – PWA

A lightweight Progressive Web App (PWA) built with Vite + React to help motorbike/car owners track mileage, schedule oil changes, and receive push notifications.

This app is designed to be offline-first, installable on both iOS & Android, and fast enough to run smoothly even on low-end devices.

## 🚀 Features

### 🔧 Core Features

-   Add and manage multiple vehicles
-   Track last oil change date & odometer
-   Automatically calculate upcoming oil change schedule
-   Push notifications when it’s time to change oil
-   History of all oil changes
-   Works offline (service worker caching)
-   Installable PWA (Add to Home Screen)

### 🛡️ Tech Features

-   SPA using Vite + React
-   PWA via `vite-plugin-pwa`
-   **Firebase**:
    -   Authentication (Google Login)
    -   Firestore (cloud database)
    -   FCM (Web Push Notifications)
-   SCSS modules for styling (optional Tailwind)

## 📦 Tech Stack

| Layer              | Technology                                   |
| ------------------ | -------------------------------------------- |
| **Frontend**       | React + Vite                                 |
| **State Mgmt.**    | Zustand / React Context (choose one)         |
| **PWA**            | `vite-plugin-pwa`                            |
| **Database**       | Firebase Firestore                           |
| **Authentication** | Firebase Auth                                |
| **Push Notify**    | Firebase Cloud Messaging (FCM)               |
| **Hosting**        | Firebase Hosting / Vercel / Netlify          |
| **Styling**        | SCSS Modules                                 |

## 📁 Project Structure

```
.
├── public/
│   ├── manifest.json      # PWA manifest
│   ├── icons/             # App icons
│   └── firebase-messaging-sw.js
├── src/
│   ├── components/        # UI components
│   ├── pages/             # App screens
│   ├── hooks/             # Custom hooks
│   ├── stores/            # Zustand or context stores
│   ├── services/          # Firebase / notification logic
│   ├── styles/            # SCSS modules
│   ├── sw.js              # Custom service worker
│   ├── main.jsx           # App bootstrap
│   └── App.jsx            # Router entry
├── vite.config.js
├── package.json
└── README.md
```

## 🧩 Installation

1.  **Clone project**
    ```sh
    git clone https://github.com/yourusername/oil-change-pwa.git
    cd oil-change-pwa
    ```

2.  **Install dependencies**
    ```sh
    npm install
    ```

3.  **Environment variables**

    Create a `.env` file in the root directory:

    ```env
    VITE_FIREBASE_API_KEY=xxxx
    VITE_FIREBASE_AUTH_DOMAIN=xxxx
    VITE_FIREBASE_PROJECT_ID=xxxx
    VITE_FIREBASE_SENDER_ID=xxxx
    VITE_FIREBASE_APP_ID=xxxx
    VITE_FIREBASE_VAPID_KEY=xxxx
    ```
    Get these credentials from your Firebase project console.

## 🔥 Run Development Server

```sh
npm run dev
```

App runs at: 👉 `http://localhost:5173/`

## 🏗️ Build for Production

```sh
# Build the app for production
npm run build

# Preview the production build locally
npm run preview
```

## 📱 PWA Setup

PWA plugin configuration in `vite.config.js`:

```javascript
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png'],
      manifest: {
        name: 'Oil Change Reminder',
        short_name: 'OilReminder',
        description: 'A simple app to track vehicle oil changes.',
        theme_color: '#ffffff',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      }
    })
  ]
})
```

## 📬 Push Notifications (FCM)

To support push notifications:

1.  Enable Firebase Cloud Messaging in your Firebase project.
2.  Generate and upload your VAPID key to the Firebase console.
3.  Add a `firebase-messaging-sw.js` file in the `/public` directory.
4.  Request notification permission from the user within your app.

**Service worker example (`/public/firebase-messaging-sw.js`):**
```javascript
// Scripts for firebase and firebase messaging
importScripts('https://www.gstatic.com/firebasejs/9.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/9.0.0/firebase-messaging-compat.js');

// Initialize the Firebase app in the service worker
// with the same config as in the main app
firebase.initializeApp({
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_AUTH_DOMAIN",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_STORAGE_BUCKET",
  messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
  appId: "YOUR_APP_ID"
});

// Retrieve an instance of Firebase Messaging
const messaging = firebase.messaging();
```

## 🔄 Oil Change Logic

You can customize the calculation logic inside `/src/services/oil.js`:
```javascript
// Example logic
const nextChangeDate = lastChangeDate + X_DAYS;
const nextChangeKm = lastChangeKm + Y_KM;
```

## ☁️ Deployment Options

### Firebase Hosting (recommended)
```sh
npm run build
firebase deploy
```

### Vercel
Connect your Git repository, and Vercel will automatically build and deploy your project.

### Netlify
Connect your Git repository or drag and drop the `dist/` folder into the Netlify UI.

## 🛡️ Security Notes

-   Store minimal vehicle information (e.g., nickname, model).
-   Never store sensitive real-world identifiers like VIN or license plate numbers.
-   A Privacy Policy is recommended for any public release.

## 🧩 Roadmap

#### v1.0 (MVP)
-   [x] Add a single vehicle
-   [x] Track oil change history
-   [x] Push notifications for reminders
-   [x] PWA installation support
-   [x] Basic offline support

#### v1.1
-   [ ] Multi-vehicle support
-   [ ] Dark mode
-   [ ] Improved UI/UX and animations

#### v2.0
-   [ ] Sync data across multiple devices for a logged-in user
-   [ ] Export maintenance history (CSV/PDF)
-   [ ] Integration with local garages (optional feature)

## 🤝 Contributing

Pull requests are welcome. For major changes, please open an issue first to discuss what you would like to change.

## 📄 License

[MIT License](https://opensource.org/licenses/MIT)