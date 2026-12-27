import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'

// Firebase config for StitchApp project (stitchapp-31192)
// These are safe to be public — security is enforced by Firestore rules
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyAAaNV0reYr4sfT5XFtmEdhxQE_bZdcAcs',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'stitchapp-31192.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'stitchapp-31192',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'stitchapp-31192.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '477516192404',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:477516192404:web:68f6c16a30bed1825af281',
}

export const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)
// Memory-only cache — no IndexedDB persistence.
// IndexedDB causes hangs on iOS when WKWebView is killed/resumed by the OS.
// Memory cache is fast enough on shop WiFi; data re-fetches on each app open.
export const db = getFirestore(app)

import { getStorage } from 'firebase/storage'
export const storage = getStorage(app)

// ── Test-only emulator connection ─────────────────────────────────────────
// Activated only when VITE_USE_EMULATOR=true is set at build time.
// Never set in the Cloudflare production build.
import { connectAuthEmulator } from 'firebase/auth'
import { connectFirestoreEmulator } from 'firebase/firestore'
if (import.meta.env.VITE_USE_EMULATOR === 'true') {
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true })
  connectFirestoreEmulator(db, 'localhost', 8080)
}
