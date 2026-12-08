import { StrictMode } from 'react'
import ErrorBoundary from './components/ErrorBoundary'
import { logError } from './lib/errorLogger'
import { initAutoUpdate } from './lib/autoUpdate'

// Start the automatic update service.
// Handles periodic 5-minute checks, nightly 3 AM reload, foreground resume,
// and network-reconnect retries — all in one place.
// See src/lib/autoUpdate.ts for full details.
initAutoUpdate()

// ── Global error handlers ─────────────────────────────────────────────────────
// Catch uncaught JS errors that escape React's render cycle
window.addEventListener('error', (e) => {
  // Ignore cross-origin script errors (no useful info available)
  if (!e.message || e.message === 'Script error.') return
  logError(e.error ?? new Error(e.message), 'uncaught')
})

// Catch unhandled promise rejections (e.g. failed Firebase calls not caught)
window.addEventListener('unhandledrejection', (e) => {
  // Only log if the rejection looks like an actual app error (not a network timeout)
  const reason = e.reason
  if (!reason) return
  const msg = reason?.message ?? String(reason)
  // Skip transient network/Firebase fetch errors — these don't blank the screen
  if (msg.includes('fetch') || msg.includes('network') || msg.includes('Failed to fetch')) return
  logError(reason, 'unhandledrejection')
})

import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
