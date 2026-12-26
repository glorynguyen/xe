import { initializeApp, FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, connectAuthEmulator, Auth } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
  Firestore,
} from 'firebase/firestore';
import { getStorage, connectStorageEmulator, FirebaseStorage } from 'firebase/storage';
import { getMessaging, getToken, onMessage, isSupported } from 'firebase/messaging';
import { getFunctions, connectFunctionsEmulator, Functions } from 'firebase/functions';

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env || {
  VITE_FIREBASE_API_KEY: 'mock-api-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'mock-auth-domain',
  VITE_FIREBASE_PROJECT_ID: 'mock-project-id',
  VITE_FIREBASE_STORAGE_BUCKET: 'mock-storage-bucket',
  VITE_FIREBASE_SENDER_ID: 'mock-sender-id',
  VITE_FIREBASE_APP_ID: 'mock-app-id',
};

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

// Initialize Firebase
const app =
  import.meta.env.MODE === 'test' ? ({} as unknown as FirebaseApp) : initializeApp(firebaseConfig);

// Initialize services
export const auth = import.meta.env.MODE === 'test' ? ({} as unknown as Auth) : getAuth(app);

export const db =
  import.meta.env.MODE === 'test'
    ? ({} as unknown as Firestore)
    : initializeFirestore(app, {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      });

export const storage =
  import.meta.env.MODE === 'test' ? ({} as unknown as FirebaseStorage) : getStorage(app);

export const functions =
  import.meta.env.MODE === 'test' ? ({} as unknown as Functions) : getFunctions(app);
export const googleProvider = new GoogleAuthProvider();

// Connect to Firebase Emulator if in Cypress or development mode
const useEmulator =
  env.VITE_USE_EMULATOR === 'true' || (typeof window !== 'undefined' && 'Cypress' in window);

if (useEmulator) {
  try {
    // Connect Auth Emulator
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    console.log('🔧 Connected to Firebase Auth Emulator');

    // Connect Firestore Emulator
    connectFirestoreEmulator(db, '127.0.0.1', 8081);
    console.log('🔧 Connected to Firestore Emulator');

    // Connect Storage Emulator
    connectStorageEmulator(storage, '127.0.0.1', 9199);
    console.log('🔧 Connected to Firebase Storage Emulator');

    // Connect callable deletion operations to the Functions Emulator.
    connectFunctionsEmulator(functions, '127.0.0.1', 5001);
    console.log('🔧 Connected to Firebase Functions Emulator');
  } catch (error) {
    console.warn('Failed to connect to Firebase Emulator:', error);
  }
}

let messaging: ReturnType<typeof getMessaging> | null = null;

async function initializeMessaging() {
  try {
    const supported = await isSupported();
    if (supported && 'Notification' in window && 'serviceWorker' in navigator) {
      messaging = getMessaging(app);
      return true;
    }
    return false;
  } catch (error) {
    console.warn('Firebase Messaging not supported:', error);
    return false;
  }
}

if (import.meta.env.MODE !== 'test') {
  initializeMessaging();
}

export async function isNotificationSupported(): Promise<boolean> {
  if (!('Notification' in window)) {
    return false;
  }

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches;

  if (isIOS && !isStandalone) {
    return false;
  }

  return await isSupported();
}

// Request notification permission and get FCM token
export async function requestNotificationPermission(): Promise<string | null> {
  try {
    const supported = await isNotificationSupported();
    if (!supported) {
      console.warn('Notifications not supported on this device/browser');
      return null;
    }

    if (!messaging) {
      const initialized = await initializeMessaging();
      if (!initialized || !messaging) {
        console.warn('Failed to initialize messaging');
        return null;
      }
    }

    if (Notification.permission === 'denied') {
      console.warn('Notification permission denied');
      return null;
    }

    if (Notification.permission === 'default') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        console.warn('Notification permission not granted');
        return null;
      }
    }

    const token = await getToken(messaging, {
      vapidKey: env.VITE_FIREBASE_VAPID_KEY,
    });

    if (token) {
      console.log('FCM Token:', token);
      return token;
    }

    console.warn('Failed to get FCM token');
    return null;
  } catch (error) {
    console.error('Error getting notification permission:', error);
    return null;
  }
}

// Handle foreground messages
export function onMessageListener() {
  if (!messaging) {
    return Promise.reject('Messaging not initialized');
  }

  return new Promise((resolve) => {
    onMessage(messaging!, (payload) => {
      console.log('Message received:', payload);

      if (payload.notification && Notification.permission === 'granted') {
        new Notification(payload.notification.title || 'Oil Change Reminder', {
          body: payload.notification.body || 'Check your vehicles',
          icon: '/icons/manifest-icon-192.maskable.png',
          badge: '/icons/manifest-icon-192.maskable.png',
          tag: 'oil-change-reminder',
          requireInteraction: true,
          data: payload.data,
        });
      }

      resolve(payload);
    });
  });
}

export function getNotificationPermission(): NotificationPermission {
  if ('Notification' in window) {
    return Notification.permission;
  }
  return 'denied';
}

export function isAppInstalled(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone: boolean }).standalone === true
  );
}

export { messaging };
