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
  collection, query, where, getDocs, updateDoc, doc, getDoc,
  serverTimestamp, runTransaction,
} from 'firebase/firestore'
import { db } from '../lib/firebase'
import { useAuth } from '../context/AuthContext'
import { ChevronLeft, FileText, CheckCircle, Download } from 'lucide-react'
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

export default function PartnerBillingPage() {
  const { accountId } = useAuth()
  const navigate = useNavigate()
  // Raw orders (all partner-billed, all months) — month filtering done reactively in useMemo
  const [allOrders, setAllOrders] = useState<BilledOrder[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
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
  // Derive per-partner group for the selected month reactively — no stale cache
  const groups = useMemo<PartnerGroup[]>(() => {
    const map = new Map<string, PartnerGroup>()
    for (const o of allOrders) {
      if (!o.billedToPartnerId) continue
      if (!map.has(o.billedToPartnerId)) {
        map.set(o.billedToPartnerId, {
          partnerId: o.billedToPartnerId,
          partnerName: o.billedToPartnerName,
          uninvoiced: [],
          invoiced: [],
        })
      }
      const g = map.get(o.billedToPartnerId)!
      if (o.partnerInvoiceId) {
        g.invoiced.push(o)
      } else if (isOrderEligibleForMonth(o, selectedMonth)) {
        g.uninvoiced.push(o)
      }
    }
    return Array.from(map.values()).sort((a, b) => a.partnerName.localeCompare(b.partnerName))
  }, [allOrders, selectedMonth])

  useEffect(() => {
    if (!accountId) return
    loadData()
  }, [accountId])

  async function loadData() {
    if (!accountId) return
    setLoading(true)
    try {
      // Load all partner-billed orders
      const ordersSnap = await getDocs(query(
        collection(db, 'accounts', accountId, 'orders'),
        where('billedToPartnerId', '!=', null),
      ))
      setAllOrders(ordersSnap.docs.map(d => ({ id: d.id, ...d.data() } as BilledOrder)))

      // Load existing invoices
      const invSnap = await getDocs(collection(db, 'accounts', accountId, 'partnerInvoices'))
      setInvoices(invSnap.docs.map(d => ({ id: d.id, ...d.data() } as Invoice)))
    } catch (e) {
      console.error('PartnerBillingPage load error:', e)
    }
    setLoading(false)
  }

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

      // Invoice number uses an atomic counter to guarantee uniqueness
      // across concurrent creates (different partners, same partner second batch, etc.)
      const invoiceCounterRef = doc(db, 'accounts', accountId, 'counters', 'partnerInvoices')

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
              const perItem = Math.round((unit + extras) * 100) / 100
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

        const invRef = doc(collection(db, 'accounts', accountId, 'partnerInvoices'))
        const invoiceTotal = Math.round(lineSnapshots.reduce((s,l) => s + l.lineTotalIncGST, 0) * 100) / 100
        // pdfSnapshot contains everything needed to reproduce the PDF exactly.
        // On re-download: read ONLY pdfSnapshot — never live settings or order data.
        const pdfSnapshot = {
          invoiceNumber:        atomicInvNumber,
          billingPeriod:        selectedMonth,
          issueDate:            today,
          dueDate,              // from settings.paymentTermsDays at time of creation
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
          pdfSnapshot,     // immutable: generate PDF from this, never from live data
        })

        // Mark each claimed order
        for (const o of eligible_orders) {
          tx.update(doc(db, 'accounts', accountId, 'orders', o.id), {
            partnerInvoiceId: invRef.id,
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

  async function handleDownloadPdf(inv: Invoice) {
    if (!accountId) return
    setDownloadingId(inv.id)
    try {
      // Load full invoice doc for immutable line snapshots
      const invDoc = await getDoc(doc(db, 'accounts', accountId, 'partnerInvoices', inv.id))
      const invData = invDoc.data() as any
      // ⚠️ Read ONLY from pdfSnapshot — zero live settings/orders reads.
      // The snapshot was written atomically at invoice creation and is immutable.
      // Changing live settings or orders cannot affect this download.
      const snap = invData?.pdfSnapshot
      if (!snap) {
        alert('This invoice was created before the PDF snapshot feature was added. It cannot be downloaded — the original data is not stored. Re-create a new invoice for the same period if needed.')
        return
      }
      if (!snap.senderName || !snap.senderABN) {
        alert(`Invoice PDF blocked: required sender details are missing from the stored snapshot.\nMissing: ${[!snap.senderName && 'Business name', !snap.senderABN && 'ABN'].filter(Boolean).join(', ')}\n\nThis invoice was created with incomplete billing settings.`)
        return
      }

      // Generate from snapshot — deterministic: same snapshot → same bytes every time
      const bytes = await generatePartnerInvoicePdf({
        invoiceNumber:        snap.invoiceNumber,
        billingPeriod:        snap.billingPeriod,
        issueDate:            snap.issueDate,
        dueDate:              snap.dueDate,
        senderName:           snap.senderName,
        senderABN:            snap.senderABN,
        senderAddress:        snap.senderAddress,
        senderEmail:          snap.senderEmail,
        paymentInstructions:  snap.paymentInstructions,
        partnerName:          snap.partnerName,
        partnerAddress:       snap.partnerAddress,
        items:                snap.lineSnapshots ?? [],
      })
      downloadInvoicePdf(bytes, snap.invoiceNumber)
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
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {/* Month picker — always visible regardless of job count.
           Must be at top level so it's reachable when current month has zero orders. */}
        <div className="px-4 py-3 bg-white border-b border-gray-100 flex items-center gap-3">
          <label className="text-xs font-semibold text-gray-500 whitespace-nowrap">Billing month</label>
          <input
            type="month"
            value={selectedMonth}
            onChange={e => setSelectedMonth(e.target.value)}
            className="flex-1 border border-gray-200 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:border-indigo-400"
          />
        </div>

      {loading ? (
          <div className="flex justify-center py-16"><div className="w-6 h-6 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : groups.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            <FileText size={40} className="mx-auto mb-3 text-gray-300" />
            <p className="font-medium">No partner-billed orders yet</p>
            <p className="text-sm mt-1">Use "Bill to partner" at POS to create partner orders</p>
          </div>
        ) : (
          <div className="p-4 space-y-4">
            {groups.map(group => {
              const uninvoicedTotal = group.uninvoiced.reduce((s, o) => s + (o.partnerAmountOwed ?? 0), 0)
              return (
                <div key={group.partnerId} className="bg-white rounded-2xl shadow-sm border border-gray-100">
                  {/* Partner header */}
                  <div className="p-4 flex items-center justify-between cursor-pointer"
                    onClick={() => setExpanded(e => e === group.partnerId ? null : group.partnerId)}>
                    <div>
                      <p className="font-bold text-gray-900">{group.partnerName}</p>
                      <p className="text-xs text-gray-400 mt-0.5">
                        {group.uninvoiced.length} uninvoiced · {group.invoiced.length} invoiced
                      </p>
                    </div>
                    <div className="text-right">
                      {uninvoicedTotal > 0 && (
                        <p className="text-sm font-bold text-indigo-600">${uninvoicedTotal.toFixed(2)} owed</p>
                      )}
                    </div>
                  </div>

                  {expanded === group.partnerId && (
                    <div className="border-t border-gray-100">
                      {/* Uninvoiced jobs */}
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
    </div>
  )
}
