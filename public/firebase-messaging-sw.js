// Try Firebase Hosting reserved URLs first; fall back to public CDN for
// non-Firebase-Hosting environments (local dev, custom static hosts, etc.).
try {
  importScripts('/__/firebase/10.13.0/firebase-app-compat.js');
  importScripts('/__/firebase/10.13.0/firebase-messaging-compat.js');
  importScripts('/__/firebase/init.js');
} catch (_e) {
  importScripts('https://www.gstatic.com/firebasejs/10.13.0/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/10.13.0/firebase-messaging-compat.js');
  // When not on Firebase Hosting, firebase-config.js must be placed in public/
  // exporting self.firebaseConfig (or we fall back to the default project config).
  try {
    importScripts('/firebase-config.js');
  } catch (_inner) {
    // no-op: use inline default below
  }
  if (!self.firebaseConfig) {
    self.firebaseConfig = {
      apiKey: 'AIzaSyCCbxhUhyJtW3v6duEA0DBB2D3dkrUJgg0',
      authDomain: 'oil-change-reminder-999f4.firebaseapp.com',
      projectId: 'oil-change-reminder-999f4',
      storageBucket: 'oil-change-reminder-999f4.firebasestorage.app',
      messagingSenderId: '144690117364',
      appId: '1:144690117364:web:0c85deb40239fe9183fca1',
    };
  }
  firebase.initializeApp(self.firebaseConfig);
}

const messaging = firebase.messaging();

// Handle background messages
messaging.onBackgroundMessage((payload) => {
  console.log('[firebase-messaging-sw.js] Received background message ', payload);

  const notificationTitle = payload.notification.title || 'Oil Change Reminder';
  const notificationOptions = {
    body: payload.notification.body || 'Time to change your oil!',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: 'oil-change-reminder',
    requireInteraction: true,
    data: payload.data,
  };

  self.registration.showNotification(notificationTitle, notificationOptions);
});

// Handle notification clicks
self.addEventListener('notificationclick', (event) => {
  console.log('[firebase-messaging-sw.js] Notification click received.');

  event.notification.close();

  // Open the app when notification is clicked
  event.waitUntil(clients.openWindow('/'));
});
