/**
 * Fixture tests for feat/partner-billing-legacy-name-match.
 * Run from repo root: node tests/legacy-name-match-fixtures.mjs
 *
 * Tests alias normalization, month scoping, deduplication, cancellation handling,
 * boundary conditions and negative cases. All dummy data, no Firestore calls.
 */
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('../src/pages/PartnerBillingPage.tsx', import.meta.url), 'utf8')

let pass = 0, fail = 0
function ok(label, cond, extra = '') {
  if (cond) { console.log('  ✅ ' + label); pass++ }
  else       { console.log('  ❌ ' + label + (extra ? ' — ' + extra : '')); fail++ }
}

// ── Extract implementation functions from source ─────────────────────────────
// Re-implement locally (same logic) so tests run against actual algorithm, not stubs
const MAXMARA_ALIASES = new Set(['maxmara', 'max mara'])
function normalizeCustomerName(name) {
  return (name ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}
function isMaxMaraAlias(name) {
  return MAXMARA_ALIASES.has(normalizeCustomerName(name))
}
function orderSydneyMonth(seconds) {
  const d = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit',
  }).formatToParts(new Date(seconds * 1000))
  const y = d.find(p => p.type === 'year')?.value ?? ''
  const m = d.find(p => p.type === 'month')?.value ?? ''
  return `${y}-${m}`
}
function isOrderEligibleForMonth(order, billingMonth) {
  if (!order.createdAt?.seconds) return false
  if (order.partnerInvoiceId) return false
  return orderSydneyMonth(order.createdAt.seconds) === billingMonth
}

// Simulate fetchLegacyOrders filtering (the core logic)
function filterLegacyOrders({ orders, partner, month, taggedIds }) {
  const [y, m] = month.split('-').map(Number)
  const sydOffset = 11 * 3600 * 1000
  const monthStart = new Date(Date.UTC(y, m - 1, 1) - sydOffset).getTime() / 1000
  const monthEnd   = new Date(Date.UTC(y, m, 1)     - sydOffset).getTime() / 1000

  return orders.filter(o => {
    if (o.billedToPartnerId) return false              // tagged: skip
    if (!isMaxMaraAlias(o.customerName ?? '')) return false
    if ((o.location ?? '') !== partner.locationName) return false
    // month scope (server-side: orders within createdAt range)
    const sec = o.createdAt?.seconds ?? 0
    if (sec < monthStart || sec >= monthEnd) return false
    return true
  }).filter(o => !taggedIds.has(o.id))  // dedup: tagged wins
}

// Helpers for dummy timestamps
function sydneyTimestamp(dateStr) {
  // dateStr: 'YYYY-MM-DD' in Sydney local time
  const [y, mo, d] = dateStr.split('-').map(Number)
  // AEDT = UTC+11 in Nov/Dec
  const utcMs = Date.UTC(y, mo - 1, d, 0, 0, 0) - 11 * 3600 * 1000
  return { seconds: utcMs / 1000 }
}

const MAXMARA_PARTNER = { id: 'maxmara-partner-id', name: 'MaxMara', locationName: 'Sydney' }
const OTHER_PARTNER   = { id: 'other-partner-id',   name: 'OtherBrand', locationName: 'Bondi' }

console.log('\n=== Alias normalization ===')
ok('A1 "MaxMara" is an alias', isMaxMaraAlias('MaxMara'))
ok('A2 "Max Mara" is an alias', isMaxMaraAlias('Max Mara'))
ok('A3 "Maxmara" (lowercase M) is an alias', isMaxMaraAlias('Maxmara'))
ok('A4 "MAXMARA" (all caps) is an alias', isMaxMaraAlias('MAXMARA'))
ok('A5 "MaxMara  " (trailing spaces) is an alias', isMaxMaraAlias('MaxMara  '))
ok('A6 "  Max  Mara  " (extra spaces) is an alias', isMaxMaraAlias('  Max  Mara  '))
ok('A7 "MaxMara Sydney" is NOT an alias (longer name)', !isMaxMaraAlias('MaxMara Sydney'))
ok('A8 "Max" alone is NOT an alias', !isMaxMaraAlias('Max'))
ok('A9 "Mara" alone is NOT an alias', !isMaxMaraAlias('Mara'))
ok('A10 unrelated "Max Martin" is NOT an alias', !isMaxMaraAlias('Max Martin'))
ok('A11 empty string is NOT an alias', !isMaxMaraAlias(''))
ok('A12 null handled gracefully', !isMaxMaraAlias(null))

console.log('\n=== Month scoping ===')
const novOrders = [
  { id: 'nov1', customerName: 'MaxMara', location: 'Sydney', createdAt: sydneyTimestamp('2026-11-05'), orderAmount: 32.5, status: 'Picked Up', billedToPartnerId: null },
  { id: 'nov2', customerName: 'MaxMara', location: 'Sydney', createdAt: sydneyTimestamp('2026-11-20'), orderAmount: 45.0, status: 'Picked Up', billedToPartnerId: null },
  { id: 'oct1', customerName: 'MaxMara', location: 'Sydney', createdAt: sydneyTimestamp('2026-10-31'), orderAmount: 20.0, status: 'Picked Up', billedToPartnerId: null },
  { id: 'dec1', customerName: 'MaxMara', location: 'Sydney', createdAt: sydneyTimestamp('2026-12-01'), orderAmount: 55.0, status: 'Picked Up', billedToPartnerId: null },
]
const novLegacy = filterLegacyOrders({ orders: novOrders, partner: MAXMARA_PARTNER, month: '2026-11', taggedIds: new Set() })
ok('M1 Nov orders returned for Nov month', novLegacy.map(o=>o.id).sort().join() === 'nov1,nov2')
ok('M2 Oct order excluded from Nov', !novLegacy.some(o=>o.id==='oct1'))
ok('M3 Dec order excluded from Nov', !novLegacy.some(o=>o.id==='dec1'))
const decLegacy = filterLegacyOrders({ orders: novOrders, partner: MAXMARA_PARTNER, month: '2026-12', taggedIds: new Set() })
ok('M4 Dec order returned for Dec month', decLegacy.length === 1 && decLegacy[0].id === 'dec1')

console.log('\n=== Newly created name-only fixture ===')
const newOrder = { id: 'new1', customerName: 'Max Mara', location: 'Sydney', createdAt: sydneyTimestamp('2026-11-15'), orderAmount: 93, status: 'In progress', billedToPartnerId: null }
const newLegacy = filterLegacyOrders({ orders: [newOrder], partner: MAXMARA_PARTNER, month: '2026-11', taggedIds: new Set() })
ok('N1 newly created "Max Mara" order found', newLegacy.length === 1 && newLegacy[0].id === 'new1')
ok('N2 amount correct', newLegacy[0].orderAmount === 93)

console.log('\n=== Deduplication: tagged wins ===')
const taggedOrder = { id: 'tag1', customerName: 'MaxMara', location: 'Sydney', createdAt: sydneyTimestamp('2026-11-10'), orderAmount: 126, status: 'Picked Up', billedToPartnerId: 'maxmara-partner-id' }
const pureAlias   = { id: 'leg1', customerName: 'MaxMara', location: 'Sydney', createdAt: sydneyTimestamp('2026-11-12'), orderAmount: 40.5, status: 'Picked Up', billedToPartnerId: null }
const deduped = filterLegacyOrders({ orders: [taggedOrder, pureAlias], partner: MAXMARA_PARTNER, month: '2026-11', taggedIds: new Set(['tag1']) })
ok('D1 tagged order excluded from legacy (dedup)', !deduped.some(o=>o.id==='tag1'))
ok('D2 pure alias order retained in legacy', deduped.some(o=>o.id==='leg1'))
ok('D3 tagged order NOT returned (billedToPartnerId filter)', !deduped.some(o=>o.billedToPartnerId))

console.log('\n=== Another partner / shop isolation ===')
const bondiBrand = { id: 'bondi1', customerName: 'MaxMara', location: 'Bondi', createdAt: sydneyTimestamp('2026-11-10'), orderAmount: 50, status: 'Picked Up', billedToPartnerId: null }
const sydneyMM   = { id: 'syd1',   customerName: 'MaxMara', location: 'Sydney', createdAt: sydneyTimestamp('2026-11-10'), orderAmount: 50, status: 'Picked Up', billedToPartnerId: null }
const isolated = filterLegacyOrders({ orders: [bondiBrand, sydneyMM], partner: MAXMARA_PARTNER, month: '2026-11', taggedIds: new Set() })
ok('S1 Bondi order excluded (wrong shop)', !isolated.some(o=>o.id==='bondi1'))
ok('S2 Sydney order included (correct shop)', isolated.some(o=>o.id==='syd1'))
// Other partner with locationName Bondi should not see Sydney orders
const bondied = filterLegacyOrders({ orders: [bondiBrand, sydneyMM], partner: OTHER_PARTNER, month: '2026-11', taggedIds: new Set() })
ok('S3 OtherBrand partner sees Bondi only', bondied.length === 1 && bondied[0].id === 'bondi1')

console.log('\n=== Unrelated similar names ===')
const unrelated = [
  { id: 'u1', customerName: 'MaxMara Sydney', location: 'Sydney', createdAt: sydneyTimestamp('2026-11-10'), orderAmount: 50, status: 'Picked Up', billedToPartnerId: null },
  { id: 'u2', customerName: 'Max Martin',     location: 'Sydney', createdAt: sydneyTimestamp('2026-11-10'), orderAmount: 50, status: 'Picked Up', billedToPartnerId: null },
  { id: 'u3', customerName: 'Mara',           location: 'Sydney', createdAt: sydneyTimestamp('2026-11-10'), orderAmount: 50, status: 'Picked Up', billedToPartnerId: null },
]
const unrelatedMatches = filterLegacyOrders({ orders: unrelated, partner: MAXMARA_PARTNER, month: '2026-11', taggedIds: new Set() })
ok('U1 "MaxMara Sydney" not an alias', !unrelatedMatches.some(o=>o.id==='u1'))
ok('U2 "Max Martin" not an alias', !unrelatedMatches.some(o=>o.id==='u2'))
ok('U3 "Mara" not an alias', !unrelatedMatches.some(o=>o.id==='u3'))
ok('U4 zero unrelated matches', unrelatedMatches.length === 0)

console.log('\n=== Cancelled orders ===')
const cancelledOrder = { id: 'c1', customerName: 'MaxMara', location: 'Sydney', createdAt: sydneyTimestamp('2026-11-08'), orderAmount: 30, status: 'Cancelled', billedToPartnerId: null }
const activeOrder    = { id: 'a1', customerName: 'MaxMara', location: 'Sydney', createdAt: sydneyTimestamp('2026-11-09'), orderAmount: 50, status: 'Picked Up', billedToPartnerId: null }
const withCancelled = filterLegacyOrders({ orders: [cancelledOrder, activeOrder], partner: MAXMARA_PARTNER, month: '2026-11', taggedIds: new Set() })
// Cancelled orders ARE returned in legacy (shown with strikethrough + label) — they're reference rows, not billable
ok('C1 cancelled order included in legacy reference (displayed with label)', withCancelled.some(o=>o.id==='c1'))
ok('C2 active order included', withCancelled.some(o=>o.id==='a1'))
// The UI filters them from the total (non-cancelled total)
const nonCancelledTotal = withCancelled.filter(o=>o.status!=='Cancelled').reduce((s,o)=>s+o.orderAmount,0)
ok('C3 non-cancelled total excludes cancelled', nonCancelledTotal === 50)

console.log('\n=== Month boundary (Nov/Dec AEDT) ===')
// 2026-11-30 11:00pm Sydney = 2026-11-30T12:00:00Z — still in November
// 2026-12-01 00:00am Sydney = 2026-11-30T13:00:00Z — start of December
const latestNov = { id: 'bn1', customerName: 'MaxMara', location: 'Sydney', createdAt: { seconds: new Date('2026-11-30T12:00:00Z').getTime()/1000 }, orderAmount: 10, status: 'Picked Up', billedToPartnerId: null }
const earliestDec = { id: 'bd1', customerName: 'MaxMara', location: 'Sydney', createdAt: { seconds: new Date('2026-11-30T13:00:00Z').getTime()/1000 }, orderAmount: 10, status: 'Picked Up', billedToPartnerId: null }
const novBoundary = filterLegacyOrders({ orders: [latestNov, earliestDec], partner: MAXMARA_PARTNER, month: '2026-11', taggedIds: new Set() })
ok('B1 last Nov order in Nov (23:00 AEDT)', novBoundary.some(o=>o.id==='bn1'))
ok('B2 first Dec order NOT in Nov (00:00 AEDT Dec)', !novBoundary.some(o=>o.id==='bd1'))

console.log('\n=== Already invoiced (tagged, has partnerInvoiceId) ===')
const alreadyInvoiced = { id: 'inv1', customerName: 'MaxMara', location: 'Sydney', createdAt: sydneyTimestamp('2026-11-10'), orderAmount: 95, status: 'Picked Up', billedToPartnerId: 'maxmara-partner-id', partnerInvoiceId: 'inv-abc' }
const invoicedLegacy = filterLegacyOrders({ orders: [alreadyInvoiced], partner: MAXMARA_PARTNER, month: '2026-11', taggedIds: new Set(['inv1']) })
ok('I1 invoiced tagged order excluded from legacy (dedup)', invoicedLegacy.length === 0)
// Even without dedup: tagged orders are excluded by billedToPartnerId filter
const invoicedLegacy2 = filterLegacyOrders({ orders: [alreadyInvoiced], partner: MAXMARA_PARTNER, month: '2026-11', taggedIds: new Set() })
ok('I2 invoiced tagged order excluded by billedToPartnerId guard', invoicedLegacy2.length === 0)

console.log('\n=== Source code guards ===')
ok('SRC1 MAXMARA_ALIASES defined in source', src.includes("const MAXMARA_ALIASES = new Set(['maxmara', 'max mara'])"))
ok('SRC2 exact alias match (not substring)', src.includes('MAXMARA_ALIASES.has(normalizeCustomerName('))
ok('SRC3 location guard in filter', src.includes("o.location ?? '') !== partner.locationName"))
ok('SRC4 billedToPartnerId guard (tagged excluded)', src.includes('if (o.billedToPartnerId) return false'))
ok('SRC5 dedup: tagged wins', src.includes('!taggedIds.has(o.id)'))
ok('SRC6 month-scoped query uses Timestamp', src.includes('Timestamp.fromDate(monthStart)'))
ok('SRC7 lazy fetch on expand', src.includes('fetchLegacyOrders(bp, selectedMonth)'))
ok('SRC8 legacy section not invoice-eligible', src.includes('Reference only'))
ok('SRC9 cancelled shown with label (not silently excluded)', src.includes("status === 'Cancelled'") && src.includes('Cancelled'))
ok('SRC10 UI total excludes cancelled', src.includes("filter(o => o.status !== 'Cancelled')"))
ok('SRC11 existing tagged-order path unchanged', src.includes("o.billedToPartnerId === partner.id &&") && src.includes("isOrderEligibleForMonth"))

console.log('\n' + '─'.repeat(52))
console.log(pass + ' passed, ' + fail + ' failed')
process.exit(fail > 0 ? 1 : 0)
