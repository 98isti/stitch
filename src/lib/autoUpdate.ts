/**
 * autoUpdate — centralised automatic update service for Stitch POS.
 *
 * Checks https://pos.stitchapp.com.au/version.json against BUILD_VERSION
 * embedded at build time. When a newer version is detected, defers the reload
 * until the application is idle and safe (no active cart, payment, unsaved form).
 *
 * Trigger points:
 *   • Initial check   — 15 s after startup (lets the app bootstrap first)
 *   • 5-min interval  — while the tab is active
 *   • Foreground wake — visibilitychange → visible (covers iPad wake / app switch)
 *   • Nightly 3 AM    — rescheduled each night; never permanently missed
 *   • Network back    — online event retries a pending update
 *
 * Safety before reload (all must pass):
 *   1. All registered safety checks pass (POS cart, payment, saving, input focus)
 *   2. Actual server reachability confirmed (HEAD request — navigator.onLine not trusted)
 *   3. All safety checks pass again after the async connectivity wait
 *   4. sessionStorage loop guard: no reload within the last 5 minutes
 *
 * Never runs in development (import.meta.env.DEV guard).
 */

import { PROD_URL, VERSION_URL } from './appConfig'
import { BUILD_VERSION } from '../buildVersion'

// Extract the exact production hostname once at module load.
// All auto-update entry points check window.location.hostname against this
// value using strict equality (≠ .includes or suffix matching).
// On Cloudflare preview URLs (e.g. *.stitch-5oy.pages.dev) the check fails
// and no live version metadata is fetched, no redirect to PROD_URL occurs.
const PROD_HOSTNAME = new URL(PROD_URL).hostname  // → 'pos.stitchapp.com.au'

/** Returns true only when running on the exact production origin. */
function isProductionOrigin(): boolean {
  return window.location.hostname === PROD_HOSTNAME
}

// ── Constants ─────────────────────────────────────────────────────────────────
const CHECK_INTERVAL_MS      = 5 * 60 * 1000   // 5-minute periodic check
const CHECK_COOLDOWN_MS      = 60 * 1000        // minimum gap between version-fetch calls
const CONNECTIVITY_TIMEOUT   = 6_000            // server reachability timeout (ms)
const RELOAD_GUARD_KEY       = 'stitch_last_reload_at'
const RELOAD_MIN_INTERVAL_MS = 5 * 60 * 1000   // sessionStorage loop-prevention window

// ── State ─────────────────────────────────────────────────────────────────────
type SafetyCheck = () => boolean
let _initialised  = false
let _intervalId: ReturnType<typeof setInterval> | null = null
let _nightlyTimer: ReturnType<typeof setTimeout> | null = null
let _safetyChecks: Set<SafetyCheck> = new Set()
let _pendingUpdate = false
let _lastCheckAt   = 0

// ── Built-in safety: active input focus ───────────────────────────────────────
// Prevents reload while staff are typing in any form field (POS customer name,
// management order edit fields, etc.) — covers both POS and Management App.
function isInputFocused(): boolean {
  const el = document.activeElement
  if (!el || el === document.body) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable
}

// ── Safety checks ─────────────────────────────────────────────────────────────
/**
 * Register a function that returns true when it is safe to reload.
 * Returns an unregister callback.
 */
export function registerSafetyCheck(fn: SafetyCheck): () => void {
  _safetyChecks.add(fn)
  return () => _safetyChecks.delete(fn)
}

function isSafeToReload(): boolean {
  if (isInputFocused()) return false
  for (const fn of _safetyChecks) {
    try { if (!fn()) return false } catch { return false }
  }
  return true
}

// ── Reload-loop guard (persists across page reloads via sessionStorage) ────────
function canReload(): boolean {
  try {
    const last = parseInt(sessionStorage.getItem(RELOAD_GUARD_KEY) ?? '0', 10)
    return Date.now() - last > RELOAD_MIN_INTERVAL_MS
  } catch {
    return true  // if sessionStorage is unavailable, don't block the reload
  }
}

function markReloadAttempt(): void {
  try { sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now())) } catch {}
}

// ── Connectivity ──────────────────────────────────────────────────────────────
/**
 * Confirm the production server is actually reachable.
 * navigator.onLine can be true while the network is captive-portalled or down.
 * On failure the existing running app is kept — no white screen.
 */
async function isServerReachable(): Promise<boolean> {
  if (!navigator.onLine) return false
  try {
    const res = await fetch(`${VERSION_URL}?probe=${Date.now()}`, {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout(CONNECTIVITY_TIMEOUT),
    })
    return res.ok
  } catch {
    return false   // network error — keep existing app, retry later
  }
}

// ── Reload ────────────────────────────────────────────────────────────────────
async function applyUpdateIfSafe(): Promise<void> {
  if (!_pendingUpdate) return

  // Safety check #1 — before the async connectivity wait
  if (!isSafeToReload()) return
  if (!canReload()) return

  // Verify actual server reachability
  const reachable = await isServerReachable()
  if (!reachable) return

  // Safety check #2 — after the async gap (cart/payment state may have changed)
  if (!isSafeToReload()) return
  if (!_pendingUpdate) return   // could have been cleared during await

  // Clear the flag before reload to prevent loops if reload is cancelled/delayed
  _pendingUpdate = false
  markReloadAttempt()

  // Reload at the same path so React Router restores the current screen.
  // Firebase auth (IndexedDB) and localStorage (staff, shop location) survive.
  const target = PROD_URL + window.location.pathname + window.location.search
  window.location.replace(target)
}

// ── Version check ─────────────────────────────────────────────────────────────
export async function checkForUpdate(): Promise<void> {
  if (import.meta.env.DEV) return         // no-op in development
  if (!isProductionOrigin()) return        // no-op on preview/non-production origins

  const now = Date.now()
  if (now - _lastCheckAt < CHECK_COOLDOWN_MS) {
    // Cooldown active — but still try to apply any pending update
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
    // Network error — the existing app keeps running.
    // applyUpdateIfSafe() will retry when the next trigger fires.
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
    _lastCheckAt = 0   // bypass cooldown for the nightly check
    await checkForUpdate()
    scheduleNightly()  // reschedule for the following night
  }, next.getTime() - now.getTime())
}

// ── Periodic interval ─────────────────────────────────────────────────────────
function startInterval(): void {
  if (_intervalId) return
  _intervalId = setInterval(checkForUpdate, CHECK_INTERVAL_MS)
}

// ── Event handlers ────────────────────────────────────────────────────────────
function onVisibilityChange(): void {
  if (document.visibilityState !== 'visible') return
  checkForUpdate()
}

function onOnline(): void {
  if (_pendingUpdate) applyUpdateIfSafe()
  else checkForUpdate()
}

// ── Init ──────────────────────────────────────────────────────────────────────
/**
 * Call once at application startup (in main.tsx). Idempotent.
 * Does nothing in development builds.
 */
export function initAutoUpdate(): void {
  if (import.meta.env.DEV) return
  if (!isProductionOrigin()) return        // no-op on preview/non-production origins
  if (_initialised) return
  _initialised = true

  scheduleNightly()
  startInterval()
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('online', onOnline)

  // Initial check — deferred so the app finishes bootstrapping first
  setTimeout(checkForUpdate, 15_000)
}

/**
 * Trigger an immediate check and apply if an update is pending and it is safe.
 * Call from screensaver activation, navigation hooks, etc.
 * Respects the 60-second check cooldown — safe to call frequently.
 */
export function triggerUpdateCheck(): void {
  if (!isProductionOrigin()) return        // no-op on preview/non-production origins
  if (_pendingUpdate) {
    applyUpdateIfSafe()
  } else {
    checkForUpdate()
  }
}
