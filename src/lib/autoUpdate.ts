/**
 * autoUpdate — centralised automatic update service for Stitch POS.
 *
 * Checks https://pos.stitchapp.com.au/version.json against the BUILD_VERSION
 * embedded at build time. When a newer version is detected, defers the reload
 * until the application is idle and safe (no active cart, payment, or save).
 *
 * Trigger points:
 *   • Periodic interval — every 5 minutes while the tab is active
 *   • Foreground resume — when the tab / app becomes visible again
 *   • Nightly 3 AM — rescheduled each night; fires again if missed
 *   • Explicit call — from screensaver activation or other layout hooks
 *   • Network reconnect — if an update was pending while offline
 *
 * Safety:
 *   • Safety checks registered by POSLayout prevent reload during active orders
 *   • Actual server reachability is verified before reloading (not just navigator.onLine)
 *   • A cooldown prevents duplicate checks within 60 seconds
 *   • Loop prevention: pendingUpdate flag cleared before reload
 *
 * Never runs in development (import.meta.env.DEV guard).
 */

import { PROD_URL, VERSION_URL } from './appConfig'
import { BUILD_VERSION } from '../buildVersion'

// ── Constants ─────────────────────────────────────────────────────────────────
const CHECK_INTERVAL_MS  = 5 * 60 * 1000  // 5-minute periodic check
const CHECK_COOLDOWN_MS  = 60 * 1000       // minimum gap between checks
const CONNECTIVITY_TIMEOUT_MS = 6_000      // server reachability timeout

// ── State ─────────────────────────────────────────────────────────────────────
type SafetyCheck = () => boolean
let _initialised    = false
let _intervalId: ReturnType<typeof setInterval> | null = null
let _nightlyTimer:  ReturnType<typeof setTimeout> | null = null
let _safetyChecks:  Set<SafetyCheck> = new Set()
let _pendingUpdate  = false
let _lastCheckAt    = 0

// ── Safety checks ─────────────────────────────────────────────────────────────
/**
 * Register a function that returns true when it is safe to reload.
 * Returns an unregister function.
 */
export function registerSafetyCheck(fn: SafetyCheck): () => void {
  _safetyChecks.add(fn)
  return () => _safetyChecks.delete(fn)
}

function isSafeToReload(): boolean {
  for (const fn of _safetyChecks) {
    try { if (!fn()) return false } catch { return false }
  }
  return true
}

// ── Connectivity ──────────────────────────────────────────────────────────────
/**
 * Confirm the production server is actually reachable.
 * navigator.onLine can return true while the network is captive-portalled or down.
 */
async function isServerReachable(): Promise<boolean> {
  if (!navigator.onLine) return false
  try {
    const res = await fetch(`${VERSION_URL}?probe=${Date.now()}`, {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout(CONNECTIVITY_TIMEOUT_MS),
    })
    return res.ok
  } catch {
    return false
  }
}

// ── Reload ────────────────────────────────────────────────────────────────────
async function applyUpdateIfSafe(): Promise<void> {
  if (!_pendingUpdate) return
  if (!isSafeToReload()) return
  if (!(await isServerReachable())) return

  // Clear flag before reload to prevent loops if reload is somehow cancelled.
  _pendingUpdate = false

  // Reload at the same path so React Router restores the current screen.
  // Firebase auth and localStorage (staff, location) survive a hard reload.
  const target = PROD_URL + window.location.pathname + window.location.search
  window.location.replace(target)
}

// ── Version check ─────────────────────────────────────────────────────────────
export async function checkForUpdate(): Promise<void> {
  // Skip entirely in development — BUILD_VERSION is 0 and would always mismatch.
  if (import.meta.env.DEV) return

  const now = Date.now()
  if (now - _lastCheckAt < CHECK_COOLDOWN_MS) {
    // Cooldown active — but if an update is already pending, try to apply it.
    if (_pendingUpdate) applyUpdateIfSafe()
    return
  }
  _lastCheckAt = now

  try {
    const res = await fetch(`${VERSION_URL}?t=${now}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) return
    const data = await res.json()
    if (typeof data?.version !== 'number') return

    if (data.version !== BUILD_VERSION) {
      _pendingUpdate = true
      await applyUpdateIfSafe()
    }
  } catch {
    // Network error — keep existing app running; next check will retry.
    if (_pendingUpdate) applyUpdateIfSafe()
  }
}

// ── Nightly 3 AM ──────────────────────────────────────────────────────────────
function scheduleNightly(): void {
  if (_nightlyTimer) clearTimeout(_nightlyTimer)
  const now  = new Date()
  const next = new Date(now)
  next.setHours(3, 0, 0, 0)
  if (next <= now) next.setDate(next.getDate() + 1)

  _nightlyTimer = setTimeout(async () => {
    // Reset cooldown so the nightly check always runs regardless of recent checks.
    _lastCheckAt = 0
    await checkForUpdate()
    scheduleNightly()   // reschedule for the following night
  }, next.getTime() - now.getTime())
}

// ── Periodic interval ─────────────────────────────────────────────────────────
function startInterval(): void {
  if (_intervalId) return  // idempotent
  _intervalId = setInterval(checkForUpdate, CHECK_INTERVAL_MS)
}

// ── Foreground / online events ────────────────────────────────────────────────
function onVisibilityChange(): void {
  if (document.visibilityState !== 'visible') return
  checkForUpdate()
}

function onOnline(): void {
  // A pending update may have been blocked by lack of connectivity.
  if (_pendingUpdate) {
    applyUpdateIfSafe()
  } else {
    checkForUpdate()
  }
}

// ── Init ──────────────────────────────────────────────────────────────────────
/**
 * Call once at application startup (in main.tsx). Idempotent.
 * Does nothing in development builds.
 */
export function initAutoUpdate(): void {
  if (import.meta.env.DEV) return
  if (_initialised) return
  _initialised = true

  scheduleNightly()
  startInterval()
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('online', onOnline)

  // Initial check — deferred 15 seconds so the app finishes bootstrapping first.
  setTimeout(checkForUpdate, 15_000)
}

/**
 * Trigger an immediate check and apply if an update is pending and it is safe.
 * Call from screensaver activation, manual refresh hooks, etc.
 * Respects the 60-second cooldown — safe to call frequently.
 */
export function triggerUpdateCheck(): void {
  if (_pendingUpdate) {
    applyUpdateIfSafe()
  } else {
    checkForUpdate()
  }
}
