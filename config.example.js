/**
 * config.example.js — template only. This file is never loaded at runtime.
 *
 * CloakNote reads its configuration from the Settings dialog and keeps it in
 * this browser's localStorage. Copy the shape below into the dialog fields.
 *
 * Why not load it? So that no credential can ever end up in a committed file.
 * The app has no code path that reads a config file: see firebase-service.js,
 * readSettings().
 *
 * Firebase web config values (apiKey, appId, …) are public identifiers, but the
 * App Check debug token IS a secret: it grants your project's AI quota to any
 * browser that holds it. Keep it in localStorage, registered per browser, and
 * delete it in the Firebase console when you are done testing.
 */
export const settingsExample = {
  firebaseConfig: {
    apiKey: 'AIzaSy…',                          // Firebase console → Project settings → Your apps
    authDomain: 'my-project.firebaseapp.com',
    projectId: 'my-project',
    storageBucket: 'my-project.firebasestorage.app',
    messagingSenderId: '1234567890',
    appId: '1:1234567890:web:abcdef123456',
  },
  // App Check is mandatory for Firebase AI Logic.
  // Either a reCAPTCHA Enterprise site key (production / deployed apps) …
  appCheckSiteKey: '6Ld…',
  // … or a debug token for localhost (App Check console → Manage debug tokens).
  appCheckDebugToken: '',
  // Optional. Empty means "use the SDK default cloud model".
  cloudModel: '',
};
