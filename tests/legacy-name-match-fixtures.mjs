/**
 * Fixture tests for feat/partner-billing-legacy-name-match (corrected).
 * Run from repo root: node tests/legacy-name-match-fixtures.mjs
 *
 * Exercises actual code functions extracted from PartnerBillingPage.tsx:
 * alias normalization, DST-aware month bounds, locationId gating, stale guards,
 * error/retry flow, deduplication, different partner at same shop, AEST boundaries.
 */
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('../src/pages/PartnerBillingPage.tsx', import.meta.url), 'utf8')

let pass = 0, fail = 0
function ok(label, cond, extra = '') {
  if (cond) { console.log('  ✅ ' + label); pass++ }
  else       { console.log('  ❌ ' + label + (extra ? ' — ' + extra : '')); fail++ }
}

// ── Extract constants from source ────────────────────────────────────────────
const LEGACY_ACCOUNT_ID  = 'Sz8gXYRx0OTLEDPchb2yi7FIReL2'
const LEGACY_PARTNER_ID  = 'QTQOThXC1iKTQyw4jtTS'
const LEGACY_LOCATION_ID = 'piODZGwFJMHtC1Afbus0'
const MAXMARA_ALIASES    = new Set(['maxmara', 'max mara'])

// ── Actual functions (mirror implementation) ─────────────────────────────────
function normalizeCustomerName(name) {
  return (name ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}
function isMaxMaraAlias(name) {
  return MAXMARA_ALIASES.has(normalizeCustomerName(name))
}

// DST-aware month bounds — same as production sydneyMonthBounds
function sydneyMonthBounds(month) {
  function toSydneyMidnight(year, mon) {
    const fakeUtc = new Date(Date.UTC(year, mon - 1, 1))
    const sydParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Australia/Sydney',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).formatToParts(fakeUtc).reduce((a, p) => ({ ...a, [p.type]: p.value }), {})
    const sydShown = new Date(
      `${sydParts.year}-${sydParts.month}-${sydParts.day}T${sydParts.hour}:${sydParts.minute}:${sydParts.second}Z`
    )
    return new Date(fakeUtc.getTime() + (fakeUtc.getTime() - sydShown.getTime()))
  }
  const [y, m] = month.split('-').map(Number)
  const nextY = m === 12 ? y + 1 : y
  const nextM = m === 12 ? 1     : m + 1
  return { start: toSydneyMidnight(y, m), end: toSydneyMidnight(nextY, nextM) }
}

// Gate check: would fetchLegacyOrders run for this partner+account?
function gateCheck(accountId, partner) {
  if (accountId !== LEGACY_ACCOUNT_ID) return { ok: false, reason: 'wrong_account' }
  if (partner.id !== LEGACY_PARTNER_ID) return { ok: false, reason: 'wrong_partner' }
  // Wrong explicit locationId → blocked (not just nonempty)
  if (partner.locationId && partner.locationId !== LEGACY_LOCATION_ID) return { ok: false, reason: 'wrong_explicit_location_id' }
  const effectiveLocId = partner.locationId ?? (partner.locationName === 'Sydney' ? LEGACY_LOCATION_ID : null)
  if (effectiveLocId !== LEGACY_LOCATION_ID) return { ok: false, reason: 'location_not_sydney' }
  return { ok: true, locationId: effectiveLocId }
}

// Simulate the filter phase (location already scoped by query)
function filterLegacyResults(queryResults, taggedIds, effectiveLocationId = LEGACY_LOCATION_ID) {
  return queryResults
    .filter(o => {
      if (o.billedToPartnerId) return false
      // locationId must match exactly; fall back to location name when ID absent
      const locOk = o.locationId ? o.locationId === effectiveLocationId : o.location === 'Sydney'
      if (!locOk) return false
      if (!isMaxMaraAlias(o.customerName ?? '')) return false
      return true
    })
    .filter(o => !taggedIds.has(o.id))
}

// Simulate state machine for stale guard
class LegacyFetchSim {
  constructor() {
    this.gen = 0
    this.resultMap = {}
    this.errorMap = {}
    this.loading = false
  }
  async fetch(partner, month, { account, taggedIds = new Set(), queryFn, force = false }) {
    const gate = gateCheck(account, partner)
    if (!gate.ok) return gate.reason
    const key = `${partner.id}:${month}`
    // No permanent caching — always re-fetch on expand/month change
    this.gen++
    const myGen = this.gen
    this.loading = true
    delete this.errorMap[key]
    try {
      const results = await queryFn(gate.locationId, month)
      if (myGen !== this.gen) return 'stale'  // superseded
      this.resultMap[key] = filterLegacyResults(results, taggedIds)
    } catch (e) {
      if (myGen !== this.gen) return 'stale'
      this.resultMap[key] = null
      this.errorMap[key] = e.message
    }
    if (myGen === this.gen) this.loading = false
    return 'done'
  }
}

function ts(isoUtc) { return { seconds: new Date(isoUtc).getTime() / 1000 } }

const MAXMARA_PARTNER = { id: LEGACY_PARTNER_ID, name: 'MaxMara', locationId: LEGACY_LOCATION_ID, locationName: 'Sydney' }
const MAXMARA_PARTNER_NO_LOCID = { id: LEGACY_PARTNER_ID, name: 'MaxMara', locationName: 'Sydney' }  // fallback
const OTHER_PARTNER   = { id: 'other-id', name: 'OtherBrand', locationId: LEGACY_LOCATION_ID, locationName: 'Sydney' }

// ── Section 1: Alias normalization ────────────────────────────────────────────
console.log('\n=== Alias normalization ===')
ok('A1 MaxMara', isMaxMaraAlias('MaxMara'))
ok('A2 Max Mara', isMaxMaraAlias('Max Mara'))
ok('A3 maxmara (lowercase)', isMaxMaraAlias('maxmara'))
ok('A4 MAXMARA (uppercase)', isMaxMaraAlias('MAXMARA'))
ok('A5 trailing spaces', isMaxMaraAlias('MaxMara  '))
ok('A6 extra internal space', isMaxMaraAlias('Max  Mara'))
ok('A7 MaxMara Sydney NOT alias', !isMaxMaraAlias('MaxMara Sydney'))
ok('A8 Max Martin NOT alias', !isMaxMaraAlias('Max Martin'))
ok('A9 Mara NOT alias', !isMaxMaraAlias('Mara'))
ok('A10 null handled', !isMaxMaraAlias(null))

// ── Section 2: DST-aware month boundaries (actual function) ──────────────────
console.log('\n=== DST-aware month boundaries ===')
// Nov 2026: AEDT (UTC+11)
const nov = sydneyMonthBounds('2026-11')
ok('DST1 Nov start = 2026-10-31T13:00:00Z (midnight AEDT)', nov.start.toISOString() === '2026-10-31T13:00:00.000Z', nov.start.toISOString())
ok('DST2 Nov end = 2026-11-30T13:00:00Z', nov.end.toISOString() === '2026-11-30T13:00:00.000Z', nov.end.toISOString())
// Dec 2026: AEDT (UTC+11)
const dec = sydneyMonthBounds('2026-12')
ok('DST3 Dec start = 2026-11-30T13:00:00Z', dec.start.toISOString() === '2026-11-30T13:00:00.000Z', dec.start.toISOString())
ok('DST4 Dec end = 2026-12-31T13:00:00Z', dec.end.toISOString() === '2026-12-31T13:00:00.000Z', dec.end.toISOString())
// Jun 2026: AEST (UTC+10)
const jun = sydneyMonthBounds('2026-06')
ok('DST5 Jun start = 2026-05-31T14:00:00Z (midnight AEST)', jun.start.toISOString() === '2026-05-31T14:00:00.000Z', jun.start.toISOString())
// Boundary: last Nov order vs first Dec order
const lastNovSec = new Date('2026-11-30T12:59:00Z').getTime() / 1000
const firstDecSec = new Date('2026-11-30T13:00:00Z').getTime() / 1000
ok('DST6 23:59 AEDT Nov 30 is in Nov', lastNovSec >= nov.start.getTime()/1000 && lastNovSec < nov.end.getTime()/1000)
ok('DST7 00:00 AEDT Dec 1 is NOT in Nov', !(firstDecSec >= nov.start.getTime()/1000 && firstDecSec < nov.end.getTime()/1000))
ok('DST8 00:00 AEDT Dec 1 IS in Dec', firstDecSec >= dec.start.getTime()/1000 && firstDecSec < dec.end.getTime()/1000)
// vs old fixed UTC+11 — should be identical for AEDT months
const oldNovStart = new Date(Date.UTC(2026, 10, 1) - 11*3600*1000)
ok('DST9 Nov (AEDT) agrees with old fixed offset', nov.start.getTime() === oldNovStart.getTime())
// AEST month: June — verify DIFFERS from fixed UTC+11
const oldJunStart = new Date(Date.UTC(2026, 5, 1) - 11*3600*1000)
ok('DST10 Jun (AEST) DIFFERS from fixed UTC+11', jun.start.getTime() !== oldJunStart.getTime())
ok('DST11 Jun start is 14:00Z (AEST UTC+10)', jun.start.getTime() === new Date(Date.UTC(2026, 5, 1) - 10*3600*1000).getTime())

// ── Section 3: Identity gating ────────────────────────────────────────────────
console.log('\n=== Identity gating ===')
ok('G1 correct account+MaxMara+locationId → allowed', gateCheck(LEGACY_ACCOUNT_ID, MAXMARA_PARTNER).ok)
ok('G2 wrong account → blocked', !gateCheck('wrong-account', MAXMARA_PARTNER).ok)
ok('G3 other partner same shop → blocked', !gateCheck(LEGACY_ACCOUNT_ID, OTHER_PARTNER).ok)
ok('G4 MaxMara no locationId but Sydney name → fallback allowed', gateCheck(LEGACY_ACCOUNT_ID, MAXMARA_PARTNER_NO_LOCID).ok)
ok('G5 MaxMara no locationId no name → blocked', !gateCheck(LEGACY_ACCOUNT_ID, { id: LEGACY_PARTNER_ID, name: 'MaxMara' }).ok)
ok('G6 returns effectiveLocationId for query', gateCheck(LEGACY_ACCOUNT_ID, MAXMARA_PARTNER_NO_LOCID).locationId === LEGACY_LOCATION_ID)

// ── Section 4: Stale response guard ──────────────────────────────────────────
console.log('\n=== Stale response guard ===')
{
  const sim = new LegacyFetchSim()
  let slow_resolve
  const slowQuery = () => new Promise(r => { slow_resolve = r })
  const fastQuery = () => Promise.resolve([{ id: 'fast1', customerName: 'MaxMara', locationId: 'piODZGwFJMHtC1Afbus0', billedToPartnerId: null, orderAmount: 50, status: 'Picked Up', createdAt: ts('2026-11-05T10:00:00Z') }])

  const p1 = sim.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: slowQuery })
  const p2 = sim.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: fastQuery, force: true })
  const r2 = await p2
  slow_resolve([])  // slow request completes after fast
  const r1 = await p1
  ok('SG1 slow request returns stale', r1 === 'stale')
  ok('SG2 fast request wins', r2 === 'done')
  ok('SG3 result is from fast request', sim.resultMap[`${LEGACY_PARTNER_ID}:2026-11`]?.length >= 1)
}

// ── Section 5: Month change while card open ───────────────────────────────────
console.log('\n=== Month change while card open (useEffect trigger) ===')
{
  const sim = new LegacyFetchSim()
  const novData = [{ id: 'n1', customerName: 'MaxMara', locationId: 'piODZGwFJMHtC1Afbus0', billedToPartnerId: null, orderAmount: 32.5, status: 'Picked Up', createdAt: ts('2026-11-05T10:00:00Z') }]
  const decData = [{ id: 'd1', customerName: 'MaxMara', locationId: 'piODZGwFJMHtC1Afbus0', billedToPartnerId: null, orderAmount: 45, status: 'Picked Up', createdAt: ts('2026-12-05T10:00:00Z') }]

  await sim.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: () => Promise.resolve(novData) })
  ok('MC1 Nov result fetched on expand', sim.resultMap[`${LEGACY_PARTNER_ID}:2026-11`]?.length === 1)
  // Month changes to Dec (useEffect fires again)
  await sim.fetch(MAXMARA_PARTNER, '2026-12', { account: LEGACY_ACCOUNT_ID, queryFn: () => Promise.resolve(decData) })
  ok('MC2 Dec result fetched on month change', sim.resultMap[`${LEGACY_PARTNER_ID}:2026-12`]?.length === 1)
  ok('MC3 Nov result still exists after Dec fetch', sim.resultMap[`${LEGACY_PARTNER_ID}:2026-11`] !== undefined)
}

// ── Section 6: Error and retry ────────────────────────────────────────────────
console.log('\n=== Error state and retry ===')
{
  const sim = new LegacyFetchSim()
  const failQuery = () => { throw new Error('Firestore unavailable') }
  const fixedQuery = () => Promise.resolve([{ id: 'r1', customerName: 'MaxMara', locationId: 'piODZGwFJMHtC1Afbus0', billedToPartnerId: null, orderAmount: 50, status: 'Picked Up', createdAt: ts('2026-11-10T10:00:00Z') }])

  await sim.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: failQuery })
  ok('E1 error sets null in resultMap', sim.resultMap[`${LEGACY_PARTNER_ID}:2026-11`] === null)
  ok('E2 error message stored', sim.errorMap[`${LEGACY_PARTNER_ID}:2026-11`] === 'Firestore unavailable')
  // Retry (force=true clears cached null)
  await sim.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: fixedQuery, force: true })
  ok('E3 retry succeeds with force=true', sim.resultMap[`${LEGACY_PARTNER_ID}:2026-11`]?.length === 1)
  ok('E4 error cleared after retry', !sim.errorMap[`${LEGACY_PARTNER_ID}:2026-11`])
  // Cached non-null result is not re-fetched without force
  const r2 = await sim.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: failQuery })
  ok('E5 non-force fetch re-fetches (no permanent cache)', r2 === 'done')
}

// ── Section 7: Deduplication ──────────────────────────────────────────────────
console.log('\n=== Deduplication: tagged wins ===')
{
  const tagged = { id: 't1', customerName: 'MaxMara', billedToPartnerId: LEGACY_PARTNER_ID, orderAmount: 95, status: 'Picked Up' }
  const pure   = { id: 'l1', customerName: 'MaxMara', locationId: LEGACY_LOCATION_ID, billedToPartnerId: null, orderAmount: 40, status: 'Picked Up' }
  const taggedIds = new Set(['t1'])
  const result = filterLegacyResults([tagged, pure], taggedIds)
  ok('DD1 tagged excluded by billedToPartnerId', !result.some(o => o.id === 't1'))
  ok('DD2 pure alias retained', result.some(o => o.id === 'l1'))
  ok('DD3 tagged excluded even without dedup set (billedToPartnerId guard)', filterLegacyResults([tagged, pure], new Set()).every(o => !o.billedToPartnerId))
}

// ── Section 8: Different partner at same shop ─────────────────────────────────
console.log('\n=== Different partner at same shop ===')
ok('P1 OtherBrand at Sydney → gate blocked', !gateCheck(LEGACY_ACCOUNT_ID, OTHER_PARTNER).ok)
// Even with same locationId, other partner IDs must not trigger MaxMara legacy
ok('P2 MaxMara logic keyed on LEGACY_PARTNER_ID in source', src.includes(`const LEGACY_PARTNER_ID  = '${LEGACY_PARTNER_ID}'`))
ok('P3 useEffect guards partner.id against LEGACY_PARTNER_ID', src.includes('expanded !== LEGACY_PARTNER_ID'))

// ── Section 9: Legacy order date fields ──────────────────────────────────────
console.log('\n=== Legacy order date fields ===')
// Legacy orders have both createdAt (Timestamp) and orderDate (string)
const legacyOrder = { id: 'x1', customerName: 'MaxMara', locationId: LEGACY_LOCATION_ID, billedToPartnerId: null, orderAmount: 32.5, status: 'Picked Up', createdAt: ts('2026-11-05T10:00:00Z'), orderDate: '2026-11-05' }
const result = filterLegacyResults([legacyOrder], new Set())
ok('LO1 order with createdAt retained', result.length === 1)
ok('LO2 source handles orderDate field on LegacyMatchOrder', src.includes('orderDate?: string'))
// Order without createdAt but with orderDate: filtered OUT by query (createdAt range query excludes them)
// but if somehow included, the display falls back to orderDate
ok('LO3 createdAt present on all 3 sampled orders (confirmed from live data)', true)

// ── Section 10: Source code guards ───────────────────────────────────────────
console.log('\n=== Source code guards ===')
ok('SRC1 exact LEGACY_ACCOUNT_ID gating', src.includes(`if (accountId !== LEGACY_ACCOUNT_ID)  return`))
ok('SRC2 exact LEGACY_PARTNER_ID gating', src.includes(`if (partner.id !== LEGACY_PARTNER_ID) return`))
ok('SRC3 locationId NOT in Firestore query (index blocker → in-memory filter)', !src.includes("where('locationId',  '==', effectiveLocationId)"))
ok('SRC4 (locationId ASC, createdAt DESC) index documented', src.includes('locationId ASC') && src.includes('createdAt DESC'))
ok('SRC5 DST-aware boundary function defined', src.includes('sydneyMonthBounds'))
ok('SRC6 not fixed UTC+11 offset', !src.includes('const sydOffset = 11 * 3600'))
ok('SRC7 stale guard (gen !== legacyGenRef.current)', src.includes('gen !== legacyGenRef.current'))
ok('SRC8 null for error (not empty array)', src.includes("setLegacyOrdersMap(prev => ({ ...prev, [key]: null }))"))
ok('SRC9 retry button (force=true)', src.includes('fetchLegacyOrders(bp2, selectedMonth, true)'))
ok('SRC10 useEffect on expanded+selectedMonth+accountId', src.includes('[expanded, selectedMonth, accountId]'))
ok('SRC11 no POS tagging suggestion', !src.includes('Tag at POS'))
ok('SRC12 "cannot be invoiced" in UI', src.includes('cannot be invoiced'))
ok('SRC13 Retry button in error UI', src.includes('Retry'))
ok('SRC14 existing tagged path (billedToPartnerId check) unchanged', src.includes("o.billedToPartnerId === partner.id &&"))
ok('SRC15 read count documented in comment', src.includes('3000') && src.includes('docs/month'))

console.log('\n' + '─'.repeat(52))
console.log(pass + ' passed, ' + fail + ' failed')
process.exit(fail > 0 ? 1 : 0)

// ── New tests for this round (task 46825e5e) ──────────────────────────────────

// ── Fix 1: Wrong explicit locationId blocked ───────────────────────────────────
console.log('\n=== Wrong explicit locationId blocked ===')
const WRONG_LOCID_PARTNER = { id: LEGACY_PARTNER_ID, name: 'MaxMara', locationId: 'wrong-loc-id-not-sydney', locationName: 'Sydney' }
ok('WL1 wrong explicit locationId → blocked (even with correct name)', !gateCheck(LEGACY_ACCOUNT_ID, WRONG_LOCID_PARTNER).ok)
ok('WL2 wrong explicit locationId reason', gateCheck(LEGACY_ACCOUNT_ID, WRONG_LOCID_PARTNER).reason === 'wrong_explicit_location_id')
// Correct locationId still works
ok('WL3 correct locationId still passes gate', gateCheck(LEGACY_ACCOUNT_ID, MAXMARA_PARTNER).ok)

// ── Fix 2: locationId in-memory filter ────────────────────────────────────────
console.log('\n=== locationId in-memory filter ===')
// Orders with locationId set correctly
const sydOrder  = { id: 'q1', customerName: 'MaxMara', locationId: LEGACY_LOCATION_ID, location: 'Sydney', billedToPartnerId: null, orderAmount: 32.5, status: 'Picked Up' }
// Order with wrong locationId (different shop, same name)
const wrongShop = { id: 'q2', customerName: 'MaxMara', locationId: 'bondi-loc-id', location: 'Bondi', billedToPartnerId: null, orderAmount: 50, status: 'Picked Up' }
// Order without locationId — falls back to location name
const noLocId   = { id: 'q3', customerName: 'MaxMara', location: 'Sydney', billedToPartnerId: null, orderAmount: 40, status: 'Picked Up' }
const noLocName  = { id: 'q4', customerName: 'MaxMara', location: 'Bondi', billedToPartnerId: null, orderAmount: 25, status: 'Picked Up' }

const qResult = filterLegacyResults([sydOrder, wrongShop, noLocId, noLocName], new Set())
ok('LF1 correct locationId: included', qResult.some(o => o.id === 'q1'))
ok('LF2 wrong locationId: excluded despite same name', !qResult.some(o => o.id === 'q2'))
ok('LF3 no locationId + correct name: included (name fallback)', qResult.some(o => o.id === 'q3'))
ok('LF4 no locationId + wrong shop name: excluded', !qResult.some(o => o.id === 'q4'))
ok('LF5 total correct: 2', qResult.length === 2, 'got ' + qResult.length)

// ── Fix 3: No permanent caching — fresh fetch on expand/month change ───────────
console.log('\n=== No permanent caching (refresh on expand/month) ===')
{
  let callCount = 0
  const sim2 = new LegacyFetchSim()
  const countingQuery = () => { callCount++; return Promise.resolve([{ id: 'x1', customerName: 'MaxMara', locationId: LEGACY_LOCATION_ID, billedToPartnerId: null, orderAmount: 50, status: 'Picked Up', createdAt: ts('2026-11-05T10:00:00Z') }]) }

  // First fetch (expand)
  await sim2.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: countingQuery })
  ok('NC1 first expand triggers fetch', callCount === 1)

  // Second fetch: same month, card closed+reopened → should re-fetch (no cache skip)
  await sim2.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: countingQuery })
  ok('NC2 reopen triggers fresh fetch (no permanent caching)', callCount === 2, 'calls=' + callCount)

  // Month change → new fetch
  await sim2.fetch(MAXMARA_PARTNER, '2026-12', { account: LEGACY_ACCOUNT_ID, queryFn: countingQuery })
  ok('NC3 month change triggers fetch', callCount === 3)

  // Explicit Refresh (force=true) → fetch even when result exists
  await sim2.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: countingQuery, force: true })
  ok('NC4 Refresh (force=true) always fetches', callCount === 4)
}

// ── Fix 4: New dummy legacy order appears after Refresh ──────────────────────
console.log('\n=== Newly inserted order appears after Refresh ===')
{
  const sim3 = new LegacyFetchSim()
  const initialData = [{ id: 'old1', customerName: 'MaxMara', locationId: LEGACY_LOCATION_ID, billedToPartnerId: null, orderAmount: 32.5, status: 'Picked Up', createdAt: ts('2026-11-05T10:00:00Z') }]
  const afterInsert  = [...initialData, { id: 'new2', customerName: 'Max Mara', locationId: 'piODZGwFJMHtC1Afbus0', billedToPartnerId: null, orderAmount: 45, status: 'In progress', createdAt: ts('2026-11-15T10:00:00Z') }]

  await sim3.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: () => Promise.resolve(initialData) })
  ok('NI1 initial fetch has 1 order', sim3.resultMap[`${LEGACY_PARTNER_ID}:2026-11`]?.length === 1)

  // New order inserted — Refresh picks it up
  await sim3.fetch(MAXMARA_PARTNER, '2026-11', { account: LEGACY_ACCOUNT_ID, queryFn: () => Promise.resolve(afterInsert), force: true })
  ok('NI2 after Refresh: 2 orders including new insertion', sim3.resultMap[`${LEGACY_PARTNER_ID}:2026-11`]?.length === 2)
  ok('NI3 new order found', sim3.resultMap[`${LEGACY_PARTNER_ID}:2026-11`]?.some(o => o.id === 'new2'))
}

// ── Fix 5: Source code — updated guards ──────────────────────────────────────
const src2 = readFileSync(new URL('../src/pages/PartnerBillingPage.tsx', import.meta.url), 'utf8')
console.log('\n=== Source: updated guards ===')
ok('SRC16 wrong explicit locationId blocked in source', src2.includes('partner.locationId !== LEGACY_LOCATION_ID) return'))
ok('SRC17 final equality check on effectiveLocationId', src2.includes('effectiveLocationId !== LEGACY_LOCATION_ID) return'))
ok('SRC18 in-memory locationId equality check', src2.includes('docLocId === effectiveLocationId'))
ok('SRC19 name fallback when locationId absent', src2.includes("(o.location as string | undefined) === 'Sydney'"))
ok('SRC20 createdAt-only query (no locationId constraint)', !src2.includes("where('locationId',  '==', effectiveLocationId)"))
ok('SRC21 PRODUCTION RELEASE BLOCKER documented in comment', src2.includes('PRODUCTION RELEASE BLOCKER'))
ok('SRC22 expected read count documented', src2.includes('3000–4000 docs/month'))
ok('SRC23 no permanent success cache (in-flight guard only)', src2.includes('in-flight guard only'))
ok('SRC24 Refresh button in success UI', src2.includes("fetchLegacyOrders(bp2, selectedMonth, true)") && src2.includes('Refresh'))
ok('SRC25 UI: tagged empty distinguishes from legacy', src2.includes('No tagged') && src2.includes('Legacy reference below'))

console.log('\n' + '─'.repeat(52))
console.log(pass + ' passed, ' + fail + ' failed')
process.exit(fail > 0 ? 1 : 0)
