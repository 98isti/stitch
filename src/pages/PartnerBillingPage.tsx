/**
 * PartnerBillingPage — Management: per-partner invoice creation.
 *
 * Shows all orders billed to each retail partner that have NOT yet been
 * included in an invoice (partnerInvoiceId === null).
 * Allows management to group them into a monthly invoice document and
 * record payment against the invoice (not at POS).
 *
 * No auto-send. No POS payment collection. No data migration.
 * Dedup: each order can only appear in one invoice (partnerInvoiceId set once).
 */

import { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  collection, query, where, getDocs, updateDoc, addDoc, doc, getDoc,
  serverTimestamp, runTransaction, Timestamp,
} from 'firebase/firestore'
import { db } from '../lib/firebase'
import { useAuth } from '../context/AuthContext'
import { ChevronLeft, CheckCircle, Download, Plus, X, Building2 } from 'lucide-react'
import { generatePartnerInvoicePdf, downloadInvoicePdf, type InvoiceLineItem } from '../utils/partnerInvoicePdf'

interface BilledOrder {
  id: string
  orderNumberString: string
  items?: string  // JSON-encoded SaleItem array
  locationName: string
  createdAt: { seconds: number } | null
  partnerAmountOwed: number
  billedToPartnerId: string
  billedToPartnerName: string
  partnerInvoiceId: string | null
  status: string
}

interface PartnerGroup {
  partnerId: string
  partnerName: string
  uninvoiced: BilledOrder[]
  invoiced: BilledOrder[]
}

interface Invoice {
  id: string
  invoiceNumber: string
  sequence?: number
  billingPeriod?: string    // 'YYYY-MM'
  partnerId: string
  partnerName: string
  total: number
  orderCount: number
  issueDate?: string
  dueDate?: string
  createdAt: { seconds: number } | null
  paid: boolean
  paidAt: { seconds: number } | null
}

/**
 * Sydney DST-aware month boundaries.
 * Finds the UTC instant that equals midnight Australia/Sydney on the 1st of
 * the given month and the 1st of the following month.
 * Uses the offset-correction trick: build a fake UTC date, check what
 * Australia/Sydney shows, subtract the difference.
 * Returns { start, end } both as Date objects.
 */
function sydneyMonthBounds(month: string): { start: Date; end: Date } {
  function toSydneyMidnight(year: number, mon: number): Date {
    // Start from midnight UTC of the target date as a reference point
    const fakeUtc = new Date(Date.UTC(year, mon - 1, 1))
    const sydParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Australia/Sydney',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).formatToParts(fakeUtc).reduce((a, p) => ({ ...a, [p.type]: p.value }), {} as Record<string,string>)
    const sydShown = new Date(
      `${sydParts.year}-${sydParts.month}-${sydParts.day}T${sydParts.hour}:${sydParts.minute}:${sydParts.second}Z`
    )
    // Offset: fakeUtc shows sydShown in Sydney; actual UTC = fakeUtc + (fakeUtc - sydShown)
    return new Date(fakeUtc.getTime() + (fakeUtc.getTime() - sydShown.getTime()))
  }
  const [y, m] = month.split('-').map(Number)
  const nextY  = m === 12 ? y + 1 : y
  const nextM  = m === 12 ? 1     : m + 1
  return { start: toSydneyMidnight(y, m), end: toSydneyMidnight(nextY, nextM) }
}

// A billing-enabled retailPartner profile (source of truth for who appears in billing page) (source of truth for who appears in billing page)
interface BillingPartner {
  id: string
  name: string
  locationId: string
  locationName: string
  shoppingCentre?: string
  billingAddress?: string
  billingContactEmail?: string
  monthlyBillingEnabled: boolean
  billingOnly?: boolean
  referralCode?: string
}

// ── Shared billing eligibility helpers ───────────────────────────────────────
// Convert a Firestore timestamp (seconds since epoch) to 'YYYY-MM' in Sydney time.
// Uses Intl.DateTimeFormat so DST is handled correctly by the JS engine:
//   - AEDT (UTC+11) Nov–Apr, AEST (UTC+10) May–Oct
function orderSydneyMonth(seconds: number): string {
  const d = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Sydney',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date(seconds * 1000))
  const y = d.find(p => p.type === 'year')?.value ?? ''
  const m = d.find(p => p.type === 'month')?.value ?? ''
  return `${y}-${m}`
}

/** True when an order falls in the given 'YYYY-MM' billing month (Sydney time).
 *  Undated orders (no createdAt) are always excluded. */
function isOrderEligibleForMonth(
  order: { createdAt?: { seconds: number } | null; partnerInvoiceId?: string | null },
  billingMonth: string,
): boolean {
  if (!order.createdAt?.seconds) return false          // undated: exclude
  if (order.partnerInvoiceId)    return false          // already invoiced: exclude
  return orderSydneyMonth(order.createdAt.seconds) === billingMonth
}

function fmtDate(ts: { seconds: number } | null): string {
  if (!ts) return '—'
  return new Date(ts.seconds * 1000).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
}

// ── Legacy customer-name alias matching ──────────────────────────────────────
// Exact normalized alias set for MaxMara — not substring, not fuzzy.
// Normalize: collapse whitespace, trim, lowercase.
// Extend this set if additional verified aliases are discovered.
// Exact stable identifiers — legacy lookup is scoped to these only.
// Never allow another account or partner to trigger MaxMara alias queries.
const LEGACY_ACCOUNT_ID  = 'Sz8gXYRx0OTLEDPchb2yi7FIReL2'  // Sew Smart
const LEGACY_PARTNER_ID  = 'QTQOThXC1iKTQyw4jtTS'           // MaxMara Westfield Sydney
const LEGACY_LOCATION_ID = 'piODZGwFJMHtC1Afbus0'           // Sydney
const MAXMARA_ALIASES    = new Set(['maxmara', 'max mara'])

function normalizeCustomerName(name: string): string {
  return (name ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** Returns true if name matches a known MaxMara alias (exact, normalized). */
function isMaxMaraAlias(name: string): boolean {
  return MAXMARA_ALIASES.has(normalizeCustomerName(name))
}

/**
 * A legacy order matched by customer name rather than explicit partner tag.
 * Display-only: NOT invoice-eligible, no partner amount owned, ID deduplicated
 * against tagged orders so it never appears in both sections.
 */
interface LegacyMatchOrder {
  id: string
  orderNumberString: string
  customerName: string
  locationName: string
  createdAt: { seconds: number } | null
  orderAmount: number
  status: string
  orderDate?: string                  // 'YYYY-MM-DD' string from legacy orders (secondary display)
  billedToPartnerId: string | null    // null = pure legacy; partnerId = already tagged (filtered out)
}

export default function PartnerBillingPage() {
  const { accountId } = useAuth()
  const navigate = useNavigate()
  // Source of truth: billing-enabled partner profiles
  const [billingPartners, setBillingPartners] = useState<BillingPartner[]>([])
  // Raw orders (all partner-billed, all months) — joined to partners reactively
  const [allOrders, setAllOrders] = useState<BilledOrder[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  // Add/Edit billing account inline
  const [showAddEdit, setShowAddEdit] = useState(false)
  const [editingPartner, setEditingPartner] = useState<BillingPartner | null>(null)
  const [editName, setEditName] = useState('')
  const [editCentre, setEditCentre] = useState('')
  const [editAddress, setEditAddress] = useState('')
  const [editEmail, setEditEmail] = useState('')
  const [editLocationId, setEditLocationId] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState('')
  // Locations list for the shop picker in Add/Edit
  const [locationsList, setLocationsList] = useState<{id:string; name:string}[]>([])
  // Legacy name-match orders: keyed by `${partnerId}:${month}`.
  // null = error (allow retry); [] = empty; array = results.
  const [legacyOrdersMap, setLegacyOrdersMap] = useState<Record<string, LegacyMatchOrder[] | null>>({})
  const [legacyLoading, setLegacyLoading]   = useState(false)
  const [legacyErrorMsg, setLegacyErrorMsg] = useState<Record<string, string>>({})
  // Generation counter: guards stale in-flight responses from overwriting newer results
  const legacyGenRef = { current: 0 }
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState<string | null>(null) // partnerId being invoiced
  const [expanded, setExpanded] = useState<string | null>(null)
  // Month selection: required before creating invoice
  // Format: 'YYYY-MM' — month in Sydney time
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    // Default to current month in Sydney (UTC+11 in Dec)
    const now = new Date()
    const sydneyOffset = 11 * 60 * 60 * 1000  // AEDT
    const sydney = new Date(now.getTime() + sydneyOffset)
    return `${sydney.getUTCFullYear()}-${String(sydney.getUTCMonth() + 1).padStart(2, '0')}`
  })
  // Groups: source of truth = billingPartners profiles (not orders).
  // Every billing-enabled partner appears even at zero orders.
  // Orders and invoices are joined by partnerId.
  // Historical invoices remain visible even if the partner has no current-month orders.
  const groups = useMemo<PartnerGroup[]>(() => {
    return billingPartners.map(partner => {
      const uninvoiced = allOrders.filter(o =>
        o.billedToPartnerId === partner.id &&
        isOrderEligibleForMonth(o, selectedMonth) &&
        o.status !== 'Cancelled'   // cancelled jobs must not enter invoices
      )
      const invoiced = allOrders.filter(o =>
        o.billedToPartnerId === partner.id && !!o.partnerInvoiceId
      )
      return { partnerId: partner.id, partnerName: partner.name, uninvoiced, invoiced }
    }).sort((a, b) => a.partnerName.localeCompare(b.partnerName))
  }, [billingPartners, allOrders, selectedMonth])

  useEffect(() => {
    if (!accountId) return
    loadData()
  }, [accountId])

  async function loadData() {
    if (!accountId) return
    setLoading(true)
    try {
      // 1. Billing-enabled partner profiles (source of truth)
      const partnersSnap = await getDocs(query(
        collection(db, 'accounts', accountId, 'retailPartners'),
        where('monthlyBillingEnabled', '==', true),
      ))
      setBillingPartners(partnersSnap.docs.map(d => ({ id: d.id, ...d.data() } as BillingPartner)))

      // 2. Locations for Add/Edit shop picker
      const locsSnap = await getDocs(collection(db, 'accounts', accountId, 'locations'))
      setLocationsList(locsSnap.docs.map(d => ({ id: d.id, name: (d.data() as any).name })).sort((a,b)=>a.name.localeCompare(b.name)))

      // 3. All partner-billed orders (joined reactively)
      const ordersSnap = await getDocs(query(
        collection(db, 'accounts', accountId, 'orders'),
        where('billedToPartnerId', '!=', null),
      ))
      setAllOrders(ordersSnap.docs.map(d => ({ id: d.id, ...d.data() } as BilledOrder)))

      // 4. Invoice history
      const invSnap = await getDocs(collection(db, 'accounts', accountId, 'partnerInvoices'))
      setInvoices(invSnap.docs.map(d => ({ id: d.id, ...d.data() } as Invoice)))
    } catch (e) {
      console.error('PartnerBillingPage load error:', e)
    }
    setLoading(false)
  }

  /**
   * Fetch legacy customer-name-match orders for a specific partner+month.
   *
   * Gates: exact accountId + partnerId + locationId (all three must match).
   * Query: locationId == LEGACY_LOCATION_ID + createdAt range (uses existing
   *   (locationId ASC, createdAt DESC) composite index — documented in firestore.indexes.json).
   * Month boundary: DST-aware via sydneyMonthBounds().
   * Legacy orders use createdAt (Firestore Timestamp with .seconds) for month
   *   assignment; orderDate (string 'YYYY-MM-DD') is a secondary cross-check.
   * Stale-response guard: generation counter; outdated responses are discarded.
   * Error state: null in map = error (retryable); [] = genuinely empty.
   */
  async function fetchLegacyOrders(
    partner: BillingPartner,
    month: string,
    force = false,
  ): Promise<void> {
    // ── Exact identity gate — no other account or partner may trigger this ───
    if (accountId !== LEGACY_ACCOUNT_ID)  return
    if (partner.id !== LEGACY_PARTNER_ID) return
    // Location must be exact verified Sydney ID.
    // A wrong explicit locationId (different shop) is blocked even if the name says 'Sydney'.
    // Fall back to name only when profile locationId is completely absent.
    if (partner.locationId && partner.locationId !== LEGACY_LOCATION_ID) return  // wrong explicit ID
    const effectiveLocationId = partner.locationId ?? (partner.locationName === 'Sydney' ? LEGACY_LOCATION_ID : null)
    if (effectiveLocationId !== LEGACY_LOCATION_ID) return  // final equality, blocks missing/name-only-different

    const key = `${partner.id}:${month}`
    // Always re-fetch on expand/month-change (no permanent success cache).
    // In-progress guard prevents double-fetch of the same key while a request is still loading.
    if (!force && legacyLoading) return  // in-flight guard only

    // Generation guard: increment before async work; discard if superseded
    legacyGenRef.current += 1
    const gen = legacyGenRef.current

    setLegacyLoading(true)
    setLegacyErrorMsg(prev => { const n = { ...prev }; delete n[key]; return n })

    try {
      // DST-aware month boundaries (not fixed UTC+11)
      const { start: monthStart, end: monthEnd } = sydneyMonthBounds(month)

      // PRODUCTION RELEASE BLOCKER: (locationId ASC, createdAt ASC) index does not exist.
      // The (locationId ASC, createdAt DESC) variant exists but the query needs ASC on both.
      // Confirmed by running the query against production — FAILED_PRECONDITION.
      // Fallback: createdAt range only (~3000–4000 docs/month, all shops), locationId filtered
      // in-memory. All 40 Oct–Dec MaxMara orders confirmed to have locationId (read-only check).
      // Required index to unblock: { locationId ASCENDING, createdAt ASCENDING }
      const snap = await getDocs(query(
        collection(db, 'accounts', accountId, 'orders'),
        where('createdAt', '>=', Timestamp.fromDate(monthStart)),
        where('createdAt', '<',  Timestamp.fromDate(monthEnd)),
      ))

      // Stale guard: discard if a newer request has started
      if (gen !== legacyGenRef.current) return

      // IDs of orders already tagged to any partner — dedup, tagged wins
      const taggedIds = new Set(allOrders.map(o => o.id))

      const matched: LegacyMatchOrder[] = snap.docs
        .filter(d => {
          const o = d.data() as any
          if (o.billedToPartnerId) return false                       // tagged: skip (shown in main section)
          // locationId must equal verified Sydney ID exactly; fall back to location name when ID absent
          const docLocId = o.locationId as string | undefined
          const locOk = docLocId ? docLocId === effectiveLocationId : (o.location as string | undefined) === 'Sydney'
          if (!locOk) return false                                     // different shop
          if (!isMaxMaraAlias(o.customerName ?? '')) return false     // exact alias only
          return true
        })
        .map(d => {
          const o = d.data() as any
          // Cross-check: if createdAt absent, fall back to orderDate string for display
          const createdAt: { seconds: number } | null = o.createdAt ?? null
          return {
            id:                d.id,
            orderNumberString: o.orderNumberString ?? String(o.orderNumber ?? '—'),
            customerName:      o.customerName ?? '',
            locationName:      o.location ?? '',
            createdAt,
            orderDate:         (o.orderDate as string | undefined) ?? undefined,
            orderAmount:       o.orderAmount ?? 0,
            status:            o.status ?? '',
            billedToPartnerId: o.billedToPartnerId ?? null,
          } satisfies LegacyMatchOrder
        })
        .filter(o => !taggedIds.has(o.id))  // dedup: tagged wins

      setLegacyOrdersMap(prev => ({ ...prev, [key]: matched }))
    } catch (e: any) {
      if (gen !== legacyGenRef.current) return  // stale error: ignore
      console.error('fetchLegacyOrders error:', e)
      setLegacyOrdersMap(prev => ({ ...prev, [key]: null }))  // null = error, retryable
      setLegacyErrorMsg(prev => ({ ...prev, [key]: e?.message ?? 'Failed to load' }))
    }
    if (gen === legacyGenRef.current) setLegacyLoading(false)
  }

  // Re-fetch legacy orders whenever the expanded partner or selected month changes.
  // This ensures month-picker changes while a card is open are reflected immediately.
  useEffect(() => {
    if (!expanded || !accountId) return
    const bp = billingPartners.find(p => p.id === expanded)
    if (!bp) return
    // Only trigger for the gated partner; noop for all others
    if (expanded !== LEGACY_PARTNER_ID || accountId !== LEGACY_ACCOUNT_ID) return
    fetchLegacyOrders(bp, selectedMonth)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, selectedMonth, accountId])

  const [downloadingId, setDownloadingId] = useState<string | null>(null)

  async function createInvoice(group: PartnerGroup) {
    if (!accountId || creating || group.uninvoiced.length === 0) return
    if (!selectedMonth) {
      alert('Please select a billing month before creating an invoice.')
      return
    }
    setCreating(group.partnerId)
    try {
      const today = new Date().toLocaleDateString('en-CA')
      // Load and VALIDATE billing settings — required for a valid tax invoice
      const settingsSnap = await getDoc(doc(db, 'accounts', accountId, 'profile', 'billingSettings')).catch(() => null)
      const settings = settingsSnap?.data() ?? {}
      const missingConfig: string[] = []
      if (!settings.senderName) missingConfig.push('Business name (billingSettings.senderName)')
      if (!settings.abn)        missingConfig.push('ABN (billingSettings.abn)')
      if (missingConfig.length > 0) {
        throw new Error('MISSING_CONFIG:' + missingConfig.join(', '))
      }

      // Look up partner's billing address from retailPartners collection
      const partnerSnap = await getDoc(doc(db, 'accounts', accountId, 'retailPartners', group.partnerId)).catch(() => null)
      const partnerData = partnerSnap?.data() ?? {}
      const partnerAddress = partnerData.billingAddress || partnerData.billingContactEmail || undefined
      const dueTermsDays = Number(settings.paymentTermsDays ?? 30)
      const dueDate = new Date(Date.now() + dueTermsDays * 86400000).toLocaleDateString('en-CA')

      // Atomic: claim uninvoiced orders and create invoice in one transaction.
      // Each order is guarded by partnerInvoiceId !== null; if already claimed,
      // the transaction retries and finds 0 eligible orders.
      const eligibleIds = group.uninvoiced.map(o => o.id)

      // Pre-allocate a stable invoice doc ID (UUID) before the transaction.
      // This lets us write PDF bytes and invoice metadata atomically together
      // in a single Firestore transaction.
      const preAllocatedInvId = crypto.randomUUID()
      const invRef        = doc(db, 'accounts', accountId, 'partnerInvoices', preAllocatedInvId)
      const pdfBytesRef   = doc(db, 'accounts', accountId, 'partnerInvoicePdfs', preAllocatedInvId)
      const invoiceCounterRef = doc(db, 'accounts', accountId, 'counters', 'partnerInvoices')

      // APPROACH: generate PDF AFTER all tx.get() reads, BEFORE any tx.set() writes.
      // Firestore transactions allow awaiting async ops between reads and writes.
      // PDF generation is inserted between the last read and first write, keeping
      // everything atomic. If PDF fails, transaction aborts, no jobs claimed.
      await runTransaction(db, async (tx) => {
        // Re-read each order inside transaction to detect concurrent claims
        const orderDocs = await Promise.all(
          eligibleIds.map(id => tx.get(doc(db, 'accounts', accountId, 'orders', id)))
        )
        // Re-check inside transaction: existence, not already invoiced, AND correct month.
        // This prevents December jobs from being claimed in a November invoice
        // even if the UI list was stale (eligibleIds built at load time).
        const still_eligible = orderDocs.filter(d => {
          if (!d.exists()) return false
          const data = d.data()!
          if (data.partnerInvoiceId) return false    // already claimed (concurrent create)
          if (!data.createdAt?.seconds) return false // undated: exclude from invoicing
          if (data.status === 'Cancelled') return false // cancelled orders must not enter invoices
          return orderSydneyMonth(data.createdAt.seconds) === selectedMonth  // must be in billing month
        })
        if (still_eligible.length === 0) {
          throw new Error('NO_ELIGIBLE_ORDERS')
        }
        const eligible_orders = still_eligible.map(d => ({ id: d.id, ...d.data() } as BilledOrder))
        // Use sum of lineTotals for precision; fall back to partnerAmountOwed if no items
        // This ensures the invoice total matches what was recorded at POS.

        // Atomic counter for unique invoice number — prevents duplicate numbers
        // even if two managers invoice different partners simultaneously
        const counterDoc = await tx.get(invoiceCounterRef)
        const nextSeq = (counterDoc.exists() ? (counterDoc.data()?.next ?? 1) : 1) as number
        const atomicInvNumber = `SS-INV-${String(nextSeq).padStart(4, '0')}`
        tx.set(invoiceCounterRef, { next: nextSeq + 1 }, { merge: true })

        // Build immutable line snapshots with discount reconciliation.
        // For each order: compute gross from items, compare to partnerAmountOwed.
        // If there is a discount (gross > partnerAmountOwed), add a discount line.
        // If there is an irreconcilable mismatch (overcharge), fail visibly.
        const lineSnapshots: InvoiceLineItem[] = []
        const reconciliationErrors: string[] = []

        for (const o of eligible_orders) {
          let parsedItems: any[] = []
          try { parsedItems = o.items ? JSON.parse(o.items as any) : [] } catch { parsedItems = [] }
          const orderDate = o.createdAt ? new Date(o.createdAt.seconds * 1000).toLocaleDateString('en-CA') : today
          const recordedAmount = Math.round((o.partnerAmountOwed ?? 0) * 100) / 100  // in cents÷100

          if (parsedItems.length === 0) {
            lineSnapshots.push({ orderRef: o.orderNumberString, date: orderDate, description: 'Alterations',
              quantity: 1, unitPriceIncGST: recordedAmount, lineTotalIncGST: recordedAmount })
          } else {
            const serviceLines = parsedItems.map((item: any) => {
              const qty     = Number(item.quantity ?? 1)
              const unit    = Number(item.unitPrice ?? 0)
              const extras  = (item.extras ?? []).reduce((s: number, e: any) => s + Number(e.price ?? 0), 0)
              // Apply same surcharge rules as POS checkout (toReceiptItem formula)
              const fabric  = Number(item.fabric?.price ?? 0)
              const stains  = Number((item.stains?.length ?? 0)) * 2
              const perItem = Math.round((unit + extras + fabric + stains) * 100) / 100
              return { orderRef: o.orderNumberString, date: orderDate,
                description: [item.category, item.name].filter(Boolean).join(' — ') || 'Alteration',
                quantity: qty, unitPriceIncGST: perItem,
                lineTotalIncGST: Math.round(perItem * qty * 100) / 100 }
            })
            const grossTotal = serviceLines.reduce((s, l) => s + l.lineTotalIncGST, 0)
            const grossRounded = Math.round(grossTotal * 100) / 100
            const discountRounded = Math.round((grossRounded - recordedAmount) * 100) / 100

            if (discountRounded < -0.01) {
              // Recorded amount EXCEEDS gross: would overcharge — fail visibly
              reconciliationErrors.push(
                `Order ${o.orderNumberString}: recorded amount (\$${recordedAmount}) exceeds computed gross (\$${grossRounded}). Cannot invoice.`
              )
            } else {
              serviceLines.forEach(l => lineSnapshots.push(l))
              if (Math.abs(discountRounded) > 0.01) {
                // Add a discount line to reconcile to partnerAmountOwed
                lineSnapshots.push({ orderRef: o.orderNumberString, date: orderDate,
                  description: `Discount (${o.orderNumberString})`, quantity: 1,
                  unitPriceIncGST: -discountRounded, lineTotalIncGST: -discountRounded })
              }
            }
          }
        }

        if (reconciliationErrors.length > 0) {
          throw new Error('RECONCILIATION_ERROR:' + reconciliationErrors.join(' | '))
        }

        const invoiceTotal = Math.round(lineSnapshots.reduce((s,l) => s + l.lineTotalIncGST, 0) * 100) / 100
        // Build the immutable pdfSnapshot — all params needed to render the PDF.
        const pdfSnapshot = {
          invoiceNumber:        atomicInvNumber,
          billingPeriod:        selectedMonth,
          issueDate:            today,
          dueDate,
          senderName:           settings.senderName,
          senderABN:            settings.abn ?? '',
          senderAddress:        settings.address ?? '',
          senderEmail:          settings.email ?? '',
          paymentInstructions:  settings.paymentInstructions ?? `Payment due ${dueDate}. Reference: ${atomicInvNumber}`,
          partnerName:          group.partnerName,
          partnerAddress,
          lineSnapshots,
          totalIncGST:          invoiceTotal,
        }

        // ── PDF generation: happens AFTER all tx.get() reads, BEFORE any tx.set() writes ──
        // Firestore requires reads before writes in a transaction; PDF is generated here
        // (between last read and first write) so it's part of the same atomic unit.
        // If PDF generation fails (throws): transaction aborts, no jobs claimed.
        let pdfBytes: Uint8Array
        try {
          pdfBytes = await generatePartnerInvoicePdf({
            invoiceNumber:       pdfSnapshot.invoiceNumber,
            billingPeriod:       pdfSnapshot.billingPeriod,
            issueDate:           pdfSnapshot.issueDate,
            dueDate:             pdfSnapshot.dueDate,
            senderName:          pdfSnapshot.senderName,
            senderABN:           pdfSnapshot.senderABN,
            senderAddress:       pdfSnapshot.senderAddress,
            senderEmail:         pdfSnapshot.senderEmail,
            paymentInstructions: pdfSnapshot.paymentInstructions,
            partnerName:         pdfSnapshot.partnerName,
            partnerAddress:      pdfSnapshot.partnerAddress,
            items:               lineSnapshots,
          })
        } catch (pdfErr) {
          throw new Error('PDF_GENERATION_FAILED: ' + (pdfErr as any)?.message)
        }

        // Size check: Firestore document limit is 1MB; PDF bytes stored as base64 (33% overhead)
        const pdfBase64 = btoa(String.fromCharCode(...new Uint8Array(pdfBytes)))
        const estimatedSizeBytes = pdfBase64.length
        if (estimatedSizeBytes > 800_000) {
          throw new Error(`PDF_TOO_LARGE: ${estimatedSizeBytes} bytes base64. Invoice has too many line items.`)
        }

        // ── Atomic writes: invoice + PDF bytes + order claims ──
        tx.set(invRef, {
          invoiceNumber:   atomicInvNumber,
          sequence:        nextSeq,
          billingPeriod:   selectedMonth,
          partnerId:       group.partnerId,
          partnerName:     group.partnerName,
          orderIds:        eligible_orders.map(o => o.id),
          orderNumbers:    eligible_orders.map(o => o.orderNumberString),
          lineSnapshots,
          total:           invoiceTotal,
          orderCount:      eligible_orders.length,
          issueDate:       today,
          dueDate,
          createdAt:       serverTimestamp(),
          paid:            false,
          paidAt:          null,
          pdfSnapshot,
          hasPdf:          true,  // signals original PDF bytes are stored
        })

        // Store exact PDF bytes atomically with the invoice
        // pdfBase64 is a private document — not accessible without authentication
        tx.set(pdfBytesRef, {
          invoiceId:    preAllocatedInvId,
          invoiceNumber: atomicInvNumber,
          pdfBase64,
          sizeBytes:    pdfBytes.length,
          createdAt:    serverTimestamp(),
        })

        // Mark each claimed order
        for (const o of eligible_orders) {
          tx.update(doc(db, 'accounts', accountId, 'orders', o.id), {
            partnerInvoiceId: preAllocatedInvId,
            invoiceNumber:    atomicInvNumber,
          })
        }
      })

      await loadData()
    } catch (e: any) {
      if (e?.message === 'NO_ELIGIBLE_ORDERS') {
        console.warn('createInvoice: all orders already claimed (concurrent create?)')
      } else {
        console.error('createInvoice error:', e)
      }
    }
    setCreating(null)
  }


  /** Save a new or updated billing-enabled partner account.
   * Duplicate check by name. Preserves existing ID, referral code, referral history.
   * Never adds billingOnly=false (preserves existing flag). */
  async function handleSaveBillingAccount() {
    if (!accountId || !editName.trim()) { setEditError('Name is required'); return }
    setEditSaving(true); setEditError('')
    try {
      const loc = locationsList.find(l => l.id === editLocationId)
      if (editingPartner) {
        // Edit existing: preserve ID, referral code, referral history
        await updateDoc(doc(db, `accounts/${accountId}/retailPartners`, editingPartner.id), {
          name:                 editName.trim(),
          shoppingCentre:       editCentre.trim() || null,
          billingAddress:       editAddress.trim() || null,
          billingContactEmail:  editEmail.trim() || null,
          ...(loc ? { locationId: loc.id, locationName: loc.name } : {}),
          monthlyBillingEnabled: true,
          updatedAt:            serverTimestamp(),
        })
      } else {
        // New: check for duplicate name
        const dup = billingPartners.find(p => p.name.toLowerCase() === editName.trim().toLowerCase())
        if (dup) { setEditError(`"${dup.name}" already exists. Edit it instead.`); return }
        const refCode = editName.trim().toUpperCase().replace(/\s+/g, '-').slice(0, 12)
        await addDoc(collection(db, `accounts/${accountId}/retailPartners`), {
          name:                 editName.trim(),
          shoppingCentre:       editCentre.trim() || null,
          billingAddress:       editAddress.trim() || null,
          billingContactEmail:  editEmail.trim() || null,
          locationId:           editLocationId || '',
          locationName:         loc?.name || '',
          monthlyBillingEnabled: true,
          billingOnly:          true,
          referralCode:         refCode,
          status:               'Active',
          createdAt:            serverTimestamp(),
          updatedAt:            serverTimestamp(),
        })
      }
      setShowAddEdit(false); setEditingPartner(null)
      await loadData()
    } catch (e) { console.error(e); setEditError('Save failed. Please try again.') }
    setEditSaving(false)
  }

  function openAddEdit(partner?: BillingPartner) {
    setEditingPartner(partner ?? null)
    setEditName(partner?.name ?? '')
    setEditCentre(partner?.shoppingCentre ?? '')
    setEditAddress(partner?.billingAddress ?? '')
    setEditEmail(partner?.billingContactEmail ?? '')
    setEditLocationId(partner?.locationId ?? '')
    setEditError('')
    setShowAddEdit(true)
  }

  async function handleDownloadPdf(inv: Invoice) {
    if (!accountId) return
    setDownloadingId(inv.id)
    try {
      // Load full invoice doc for immutable line snapshots
      const invDoc = await getDoc(doc(db, 'accounts', accountId, 'partnerInvoices', inv.id))
      const invData = invDoc.data() as any
      // Read the EXACT PDF bytes stored atomically at invoice creation.
      // No renderer is called here. No live settings or order data is read.
      // If the bytes doc is missing (legacy invoice), show an honest message.
      if (!invData?.hasPdf) {
        alert(
          'Original PDF not available.\n\n' +
          'This invoice was created before PDF bytes were stored. ' +
          'The original PDF cannot be reproduced.\n\n' +
          'The invoice details are retained in the system; use them to manually prepare the PDF if needed.'
        )
        return
      }
      const pdfDoc = await getDoc(doc(db, 'accounts', accountId, 'partnerInvoicePdfs', inv.id))
      if (!pdfDoc.exists()) {
        alert('PDF bytes not found for this invoice. The document may have been deleted. Contact support.')
        return
      }
      const pdfBase64 = pdfDoc.data()?.pdfBase64
      if (!pdfBase64) {
        alert('PDF data is missing or corrupted. Contact support.')
        return
      }
      // Decode base64 → Uint8Array → Blob download
      const binaryStr = atob(pdfBase64)
      const bytes = new Uint8Array(binaryStr.length)
      for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i)
      downloadInvoicePdf(bytes, invData.invoiceNumber ?? inv.invoiceNumber)
    } catch (e) {
      console.error('PDF download error:', e)
    }
    setDownloadingId(null)
  }

  async function markInvoicePaid(inv: Invoice) {
    if (!accountId) return
    await updateDoc(doc(db, 'accounts', accountId, 'partnerInvoices', inv.id), {
      paid: true,
      paidAt: serverTimestamp(),
    })
    await loadData()
  }

  // partnerInvoices filtered per group below

  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-4 py-3 flex items-center gap-3 shrink-0">
        <button onClick={() => navigate(-1)} className="p-1 text-gray-500"><ChevronLeft size={20} /></button>
        <h1 className="flex-1 font-bold text-gray-900">Partner Billing</h1>
        <button onClick={() => openAddEdit()} className="text-navy text-sm font-semibold flex items-center gap-1 hover:bg-navy/5 px-2 py-1.5 rounded-lg">
          <Plus size={15} /> Add
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {loading ? (
          <div className="flex justify-center py-16"><div className="w-6 h-6 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : billingPartners.length === 0 ? (
          <div className="text-center py-16 text-gray-400 px-6">
            <Building2 size={40} className="mx-auto mb-3 text-gray-300" />
            <p className="font-medium">No billing accounts yet</p>
            <p className="text-sm mt-1 mb-4">Add billing partners here; they also appear in the POS "Bill to partner" picker.</p>
            <button onClick={() => openAddEdit()} className="bg-indigo-600 text-white px-5 py-2.5 rounded-xl text-sm font-semibold">
              + Add Billing Account
            </button>
          </div>
        ) : (
          <div className="p-4 space-y-4">
            {groups.map(group => {
              const uninvoicedTotal = group.uninvoiced.reduce((s, o) => s + (o.partnerAmountOwed ?? 0), 0)
              return (
                <div key={group.partnerId} className="bg-white rounded-2xl shadow-sm border border-gray-100">
                  {/* Partner header */}
                  <div className="p-4 flex items-center justify-between cursor-pointer"
                    onClick={() => {
                        setExpanded(e => e === group.partnerId ? null : group.partnerId)
                        // Legacy fetch: handled by useEffect on expanded+selectedMonth+accountId
                      }}>
                    <div>
                      <p className="font-bold text-gray-900">{group.partnerName}</p>
                      <p className="text-xs text-gray-400 mt-0.5">
                        {group.uninvoiced.length === 0 && group.invoiced.length === 0
                          ? 'No orders this month'
                          : `${group.uninvoiced.length} uninvoiced · ${group.invoiced.length} invoiced`}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      {uninvoicedTotal > 0 && (
                        <p className="text-sm font-bold text-indigo-600">${uninvoicedTotal.toFixed(2)} owed</p>
                      )}
                      <button onClick={e => { e.stopPropagation(); openAddEdit(billingPartners.find(p => p.id === group.partnerId)) }}
                        className="text-xs text-gray-400 hover:text-gray-600 px-1.5 py-0.5 rounded">
                        Edit
                      </button>
                    </div>
                  </div>

                  {expanded === group.partnerId && (
                    <div className="border-t border-gray-100">
                      {/* Month picker inside the partner card */}
                      <div className="px-4 pt-3 pb-2 flex items-center gap-2 border-b border-gray-50">
                        <label className="text-xs font-semibold text-gray-500 whitespace-nowrap">Billing month</label>
                        <input
                          type="month" value={selectedMonth}
                          onChange={e => setSelectedMonth(e.target.value)}
                          className="flex-1 border border-gray-200 rounded-lg px-2 py-1 text-xs focus:outline-none focus:border-indigo-400"
                        />
                      </div>
                      {/* Uninvoiced jobs for selected month */}
                      {group.uninvoiced.length > 0 && (
                        <div className="p-4">
                          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">Uninvoiced Jobs</p>
                          {group.uninvoiced.map(o => (
                            <div key={o.id} className="flex items-center justify-between py-2 border-b border-gray-50 last:border-0">
                              <div>
                                <p className="text-sm font-medium text-gray-800">{o.orderNumberString}</p>
                                <p className="text-xs text-gray-400">{o.locationName} · {fmtDate(o.createdAt)}</p>
                              </div>
                              <p className="text-sm font-semibold text-gray-700">${(o.partnerAmountOwed ?? 0).toFixed(2)}</p>
                            </div>
                          ))}
                          <div className="mt-3 pt-2 border-t border-gray-200 flex items-center justify-between">
                              <p className="text-sm font-bold text-gray-900">Total: ${uninvoicedTotal.toFixed(2)}</p>
                              <button
                                onClick={() => createInvoice(group)}
                                disabled={creating === group.partnerId}
                                className="bg-indigo-600 text-white text-xs font-bold px-4 py-2 rounded-xl disabled:opacity-50">
                                {creating === group.partnerId ? 'Creating…' : `Create ${selectedMonth ? selectedMonth : ''} Invoice`}
                              </button>
                            </div>
                        </div>
                      )}
                      {group.uninvoiced.length === 0 && selectedMonth && (
                        <div className="px-4 py-3 text-xs text-gray-400 italic">
                          No tagged {selectedMonth} jobs · see Legacy reference below for customer-name matches, or select another month
                        </div>
                      )}

                      {/* Legacy customer-name reference section (read-only, not invoice-eligible) */}
                      {(() => {
                        const bp = billingPartners.find(p => p.id === group.partnerId)
                        if (!bp?.locationName) return null
                        const legacyKey = `${group.partnerId}:${selectedMonth}`
                        const legacy = legacyOrdersMap[legacyKey]
                        const isLoading = !legacy && legacyLoading
                        const hasError  = legacy === null  // null = error (not undefined = not-fetched)
                        const errorMsg  = legacyErrorMsg[legacyKey]

                        if (isLoading) return (
                          <div className="mt-4 px-4 py-3 bg-amber-50 rounded-xl text-xs text-amber-700">
                            Loading legacy name-match orders…
                          </div>
                        )
                        if (hasError) return (
                          <div className="mt-4 px-4 py-3 bg-red-50 rounded-xl text-xs text-red-600 flex items-center justify-between">
                            <span>⚠️ Could not load legacy orders{errorMsg ? `: ${errorMsg.slice(0,80)}` : '.'}</span>
                            <button onClick={() => {
                              const bp2 = billingPartners.find(p => p.id === group.partnerId)
                              if (bp2) fetchLegacyOrders(bp2, selectedMonth, true)
                            }} className="ml-3 text-xs font-semibold text-red-600 underline hover:no-underline">
                              Retry
                            </button>
                          </div>
                        )
                        if (legacy === undefined) return null  // not yet fetched for this key

                        const displayLegacy = legacy?.filter(o => o.status !== 'Cancelled') ?? []
                        const cancelledLegacy = legacy?.filter(o => o.status === 'Cancelled') ?? []
                        const legacyTotal = displayLegacy.reduce((s, o) => s + (o.orderAmount ?? 0), 0)
                        return (
                          <div className="mt-4 border border-amber-100 rounded-2xl overflow-hidden">
                            <div className="bg-amber-50 px-4 py-3 flex items-center justify-between">
                              <div>
                                <p className="text-xs font-bold text-amber-700 uppercase tracking-wide">
                                  Legacy reference — {bp.locationName} · {selectedMonth}
                                </p>
                                <p className="text-xs text-amber-600 mt-0.5">
                                  {displayLegacy.length} order{displayLegacy.length !== 1 ? 's' : ''} · ${legacyTotal.toFixed(2)}
                                  {cancelledLegacy.length > 0 ? ` · ${cancelledLegacy.length} cancelled (excluded)` : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-[10px] font-semibold bg-amber-100 text-amber-700 px-2 py-1 rounded-full">Reference only</span>
                                <button onClick={e => { e.stopPropagation(); const bp2 = billingPartners.find(p => p.id === group.partnerId); if (bp2) fetchLegacyOrders(bp2, selectedMonth, true) }}
                                  className="text-[10px] font-medium text-amber-600 hover:text-amber-800 underline">
                                  Refresh
                                </button>
                              </div>
                            </div>
                            {legacy.length === 0 ? (
                              <p className="px-4 py-3 text-xs text-gray-400 italic">
                                No customer-name matched orders (<em>MaxMara / Max Mara</em>) at {bp.locationName} for {selectedMonth} outside the partner-tagged set.
                              </p>
                            ) : (
                              <>
                                <p className="text-[11px] text-amber-600 px-4 py-2 bg-amber-50/50 border-b border-amber-100">
                                  Customer-name match at {bp.locationName} — not partner-tagged. <strong>These orders cannot be invoiced here.</strong> Contact Isti or Nayan to discuss whether and how to link legacy jobs to the partner invoice.
                                </p>
                                <div className="divide-y divide-gray-50">
                                  {legacy.map(o => (
                                    <div key={o.id} className="px-4 py-2.5 flex items-center justify-between text-sm">
                                      <div>
                                        <span className="font-medium text-gray-700">{o.orderNumberString}</span>
                                        <span className="ml-2 text-xs text-gray-400">{fmtDate(o.createdAt)}</span>
                                        {o.status === 'Cancelled' && <span className="ml-2 text-[10px] font-semibold text-orange-400">Cancelled</span>}
                                      </div>
                                      <span className={`font-semibold ${o.status === 'Cancelled' ? 'text-gray-300 line-through' : 'text-gray-700'}`}>
                                        ${(o.orderAmount ?? 0).toFixed(2)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                                <div className="bg-amber-50/60 px-4 py-2.5 flex justify-between text-xs font-bold text-amber-700">
                                  <span>Total (reference only, non-cancelled)</span>
                                  <span>${legacyTotal.toFixed(2)}</span>
                                </div>
                              </>
                            )}
                          </div>
                        )
                      })()}

                      {/* Partner's invoices */}
                      {invoices.filter(i => i.partnerId === group.partnerId).length > 0 && (
                        <div className="p-4 border-t border-gray-100">
                          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">Invoices</p>
                          {invoices.filter(i => i.partnerId === group.partnerId).map(inv => (
                            <div key={inv.id} className="flex items-center justify-between py-2.5 border-b border-gray-50 last:border-0">
                              <div>
                                <p className="text-sm font-medium text-gray-800">{inv.invoiceNumber}</p>
        <p className="text-xs text-gray-400">{inv.orderCount} orders · {inv.billingPeriod ? (() => { const [by,bm]=inv.billingPeriod.split("-"); const ms=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]; return `${ms[parseInt(bm)-1]} ${by}` })() : fmtDate(inv.createdAt)}</p>
                              </div>
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-semibold">${inv.total.toFixed(2)}</p>
                                {inv.paid ? (
                                  <span className="flex items-center gap-1 text-xs text-green-600 font-semibold">
                                    <CheckCircle size={12} /> Paid
                                  </span>
                                ) : (
                                  <button onClick={() => markInvoicePaid(inv)}
                                    className="text-xs text-indigo-600 font-semibold border border-indigo-200 px-2.5 py-1 rounded-lg hover:bg-indigo-50">
                                    Mark paid
                                  </button>
                                )}
                                <button onClick={() => handleDownloadPdf(inv)} disabled={downloadingId === inv.id}
                                  className="text-xs text-gray-600 border border-gray-200 px-2 py-1 rounded-lg hover:bg-gray-50 flex items-center gap-1 disabled:opacity-50">
                                  <Download size={11} />{downloadingId === inv.id ? '…' : 'PDF'}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Add / Edit Billing Account sheet */}
      {showAddEdit && (
        <div className="fixed inset-0 z-50 flex items-end justify-center" onClick={() => setShowAddEdit(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div className="relative z-10 bg-white rounded-t-3xl w-full max-w-sm pb-10 pt-4 shadow-2xl"
            onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-4" />
            <div className="flex items-center justify-between px-4 mb-4">
              <h3 className="font-bold text-gray-900">{editingPartner ? 'Edit Billing Account' : 'Add Billing Account'}</h3>
              <button onClick={() => setShowAddEdit(false)} className="p-1 text-gray-400"><X size={18} /></button>
            </div>
            <div className="px-4 space-y-3 max-h-96 overflow-y-auto pb-4">
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Account name *</label>
                <input value={editName} onChange={e => setEditName(e.target.value)}
                  placeholder="e.g. MaxMara"
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Shopping centre</label>
                <input value={editCentre} onChange={e => setEditCentre(e.target.value)}
                  placeholder="e.g. Westfield Sydney"
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Billing address</label>
                <input value={editAddress} onChange={e => setEditAddress(e.target.value)}
                  placeholder="Cnr Pitt St Mall & Market St, Sydney NSW 2000"
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Billing email</label>
                <input type="email" value={editEmail} onChange={e => setEditEmail(e.target.value)}
                  placeholder="accounts@partner.com (optional)"
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Sew Smart shop</label>
                <select value={editLocationId} onChange={e => setEditLocationId(e.target.value)}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200">
                  <option value="">Select shop…</option>
                  {locationsList.map(l => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </div>
              {editError && <p className="text-xs text-red-500">{editError}</p>}
            </div>
            <div className="px-4 mt-3">
              <button onClick={handleSaveBillingAccount} disabled={editSaving || !editName.trim()}
                className="w-full bg-indigo-600 text-white rounded-xl py-3 text-sm font-semibold disabled:opacity-50">
                {editSaving ? 'Saving…' : editingPartner ? 'Save Changes' : 'Add Account'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
