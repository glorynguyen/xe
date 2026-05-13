# Oil Change Reminder PWA - Setup Guide

This guide will walk you through setting up the Oil Change Reminder PWA from scratch.

## Prerequisites

- Node.js 18+ installed
- npm or yarn package manager
- A Google account for Firebase
- Basic knowledge of React and Firebase

## Step 1: Clone and Install Dependencies

```bash
# Navigate to your project directory
cd xe

# Install dependencies
npm install

# Install additional required packages
npm install firebase
```

## Step 2: Set Up Firebase Project

### 2.1 Create Firebase Project

1. Go to [Firebase Console](https://console.firebase.google.com/)
2. Click "Add project"
3. Enter project name (e.g., "oil-change-reminder")
4. Disable Google Analytics (optional)
5. Click "Create project"

### 2.2 Enable Authentication

1. In Firebase Console, go to **Authentication**
2. Click "Get started"
3. Enable **Google** sign-in method
4. Add your email as an authorized domain (if needed)

### 2.3 Create Firestore Database

1. In Firebase Console, go to **Firestore Database**
2. Click "Create database"
3. Start in **production mode**
4. Choose a location closest to your users
5. Click "Enable"

### 2.4 Deploy Firestore Security Rules

1. Copy the contents of `firestore.rules`
2. In Firebase Console, go to **Firestore Database > Rules**
3. Paste the rules and click "Publish"

### 2.5 Enable Cloud Messaging (for Push Notifications)

1. In Firebase Console, go to **Project Settings** (gear icon)
2. Go to **Cloud Messaging** tab
3. Under **Web Push certificates**, click "Generate key pair"
4. Copy the VAPID key

### 2.6 Register Web App

1. In Firebase Console, go to **Project Settings**
2. Scroll down to "Your apps"
3. Click the web icon (`</>`)
4. Register app name: "Oil Change Reminder"
5. Check "Also set up Firebase Hosting"
6. Copy the Firebase config object

## Step 3: Configure Environment Variables

1. Create a `.env` file in the project root:

```bash
cp .env.example .env
```

2. Fill in your Firebase credentials in `.env`:

```env
VITE_FIREBASE_API_KEY=your_actual_api_key
VITE_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_project.appspot.com
VITE_FIREBASE_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id
VITE_FIREBASE_VAPID_KEY=your_vapid_key
```

3. Update `public/firebase-messaging-sw.js` with your Firebase config

## Step 4: Create App Icons

You need to create app icons in the following sizes and place them in `public/icons/`:

- 72x72 → `icon-72.png`
- 96x96 → `icon-96.png`
- 128x128 → `icon-128.png`
- 144x144 → `icon-144.png`
- 152x152 → `icon-152.png`
- 192x192 → `icon-192.png`
- 384x384 → `icon-384.png`
- 512x512 → `icon-512.png`

**Quick way to generate icons:**

You can use online tools like:
- [PWA Asset Generator](https://github.com/elegantapp/pwa-asset-generator)
- [RealFaviconGenerator](https://realfavicongenerator.net/)

Or use this CLI tool:
```bash
npx pwa-asset-generator public/logo.png public/icons
```

## Step 5: Test Locally

```bash
# Start development server
npm run dev
```

Open `http://localhost:5173` in your browser.

### Testing PWA Features

1. **Test offline mode:**
   - Open DevTools > Application > Service Workers
   - Check "Offline"
   - Reload the page

2. **Test installation:**
   - Look for "Install" icon in address bar
   - Or use Chrome DevTools > Application > Manifest

3. **Test notifications:**
   - Sign in with Google
   - Browser should prompt for notification permission
   - Grant permission to test notifications

## Step 6: Build for Production

```bash
# Create production build
npm run build

# Preview production build locally
npm run preview
```

## Step 7: Deploy to Firebase Hosting

### 7.1 Install Firebase CLI

```bash
npm install -g firebase-tools
```

### 7.2 Login to Firebase

```bash
firebase login
```

### 7.3 Initialize Firebase in Project

```bash
firebase init
```

Select:
- ✓ Hosting
- Choose your existing project
- Public directory: `dist`
- Single-page app: `Yes`
- Set up automatic builds with GitHub: `No`

### 7.4 Deploy

```bash
# Build first
npm run build

# Deploy to Firebase
firebase deploy
```

Your app will be live at: `https://your-project.web.app`

## Step 8: Test on Mobile Devices

### iOS (Safari)
1. Open your deployed app in Safari
2. Tap the Share button
3. Tap "Add to Home Screen"
4. Open the app from home screen

### Android (Chrome)
1. Open your deployed app in Chrome
2. Tap the menu (three dots)
3. Tap "Add to Home Screen"
4. Or look for the install banner at the bottom

## Firestore Data Structure

The app uses these collections:

### users
```javascript
{
  email: string,
  displayName: string,
  photoURL: string,
  fcmToken: string,
  currency: string,
  createdAt: timestamp,
  updatedAt: timestamp
}
```

### vehicles
```javascript
{
  userId: string,
  nickname: string,
  model?: string,
  year?: number,
  oilChangeIntervalKm?: number,
  oilChangeIntervalDays?: number,
  reminderIntervals: map,
  createdAt: timestamp,
  updatedAt: timestamp
}
```

### maintenanceRecords
```javascript
{
  userId: string,
  vehicleId: string,
  reminderTypeId: string,
  date: timestamp,
  odometer: number,
  cost?: number,
  currency?: string,
  notes?: string,
  receiptPhotos?: array,
  createdAt: timestamp
}
```

### reminderTypes
```javascript
{
  name: string,
  icon?: string,
  isCustom: boolean,
  defaultIntervalKm?: number,
  defaultIntervalDays?: number
}
```

## Troubleshooting

### Authentication Issues
- Make sure Google auth is enabled in Firebase Console
- Check that your domain is authorized
- Clear browser cache and cookies

### PWA Not Installing
- Must be served over HTTPS (or localhost)
- Check manifest.json is valid
- Verify service worker is registered
- Check browser console for errors

### Notifications Not Working
- Verify VAPID key is correct
- Check notification permission is granted
- Ensure `firebase-messaging-sw.js` is in public folder
- Test in supported browser (Chrome, Firefox, Edge)

### Firestore Permission Denied
- Check security rules are deployed
- Verify user is authenticated
- Ensure userId matches in queries

## Production Checklist

Before going live:

- [ ] All Firebase credentials are correct
- [ ] Firestore security rules are deployed
- [ ] App icons are generated for all sizes
- [ ] Tested on iOS Safari
- [ ] Tested on Android Chrome
- [ ] Offline mode works
- [ ] Push notifications work
- [ ] Privacy policy created (if needed)
- [ ] Terms of service created (if needed)

## Next Steps

### Optional Enhancements

1. **Add more notification triggers:**
   - Create a Cloud Function to send scheduled notifications
   - Set up background sync for offline changes

2. **Add analytics:**
   - Enable Firebase Analytics
   - Track user engagement

3. **Add export feature:**
   - Export maintenance history to CSV/PDF

4. **Multi-language support:**
   - Use i18n library for translations

5. **Dark mode:**
   - Add theme toggle with system preference detection

## Support

For issues or questions:
- Check Firebase documentation: https://firebase.google.com/docs
- Check Vite PWA plugin docs: https://vite-pwa-org.netlify.app/
- Open an issue on GitHub

## License

MIT License - see LICENSE file for details