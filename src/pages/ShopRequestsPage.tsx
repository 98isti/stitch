import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import {
  getAllRequestItems, getDashboardCounts, getPurchasingList, bulkApprove, bulkHold,
  markItemComplete,
  type WishListRequestItem, type RequestStatus, type PurchasingLineItem,
} from '../lib/wishlist'

/**
 * SIMPLE_MODE = true: two-step Wish List UI.
 *   Staff see Requested / Complete only.
 *   Management see shop queue + single "Mark Complete" action.
 *   All intermediate approval/dispatch/hold/review controls are hidden
 *   (preserved in code; set false to restore full workflow).
 */
const SIMPLE_MODE = true

// Simple display: statuses that are "Requested" (not yet sent to shop)
const SIMPLE_ACTIVE_STATUSES: RequestStatus[] = ['requested', 'on_hold', 'approved', 'ready_to_send', 'on_the_way']
// Simple display: "Complete" (supplies sent)
const SIMPLE_COMPLETE_STATUS: RequestStatus = 'received'
import DispatchSheet from '../components/DispatchSheet'
import RequestItemSheet from '../components/RequestItemSheet'
import ItemImage from '../components/ItemImage'
import { Package, Zap, ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { useStaff } from '../context/StaffContext'

type View = 'all' | 'byShop' | 'byItem'

// Simple two-step labels (used in SIMPLE_MODE)
const SIMPLE_STATUS_CONFIG: Record<string, { label: string; colour: string; bg: string }> = {
  active:    { label: 'Requested', colour: 'text-blue-600',  bg: 'bg-blue-50 border-blue-200' },
  complete:  { label: 'Complete',  colour: 'text-gray-500',  bg: 'bg-gray-100 border-gray-200' },
}

const STATUS_CONFIG: Record<RequestStatus, { label: string; colour: string; bg: string }> = {
  requested:     { label: 'New',          colour: 'text-blue-600',   bg: 'bg-blue-50 border-blue-200' },
  approved:      { label: 'Approved',     colour: 'text-green-600',  bg: 'bg-green-50 border-green-200' },
  ready_to_send: { label: 'Ready',        colour: 'text-yellow-700', bg: 'bg-yellow-50 border-yellow-300' },
  on_the_way:    { label: 'On the Way',   colour: 'text-blue-700',   bg: 'bg-blue-100 border-blue-300' },
  received:      { label: 'Received',     colour: 'text-gray-500',   bg: 'bg-gray-100 border-gray-200' },
  on_hold:       { label: 'On Hold',      colour: 'text-orange-600', bg: 'bg-orange-50 border-orange-200' },
  rejected:      { label: 'Rejected',     colour: 'text-red-600',    bg: 'bg-red-50 border-red-200' },
}

function StatusBadge({ status }: { status: RequestStatus }) {
  if (SIMPLE_MODE) {
    const isComplete = status === SIMPLE_COMPLETE_STATUS
    const c = isComplete ? SIMPLE_STATUS_CONFIG.complete : SIMPLE_STATUS_CONFIG.active
    return <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${c.bg} ${c.colour}`}>{c.label}</span>
  }
  const c = STATUS_CONFIG[status]
  return <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${c.bg} ${c.colour}`}>{c.label}</span>
}

function formatDate(ts: any) {
  if (!ts?.toDate) return '—'
  return new Date(ts.toDate()).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export default function ShopRequestsPage() {
  const navigate = useNavigate()
  const { accountId, user } = useAuth()

  const [view, setView] = useState<View>(SIMPLE_MODE ? 'byShop' : 'all')
  const [completing, setCompleting] = useState<Set<string>>(new Set())
  const [items, setItems] = useState<WishListRequestItem[]>([])
  const [purchasing, setPurchasing] = useState<PurchasingLineItem[]>([])
  const [counts, setCounts] = useState({ newCount: 0, approvedCount: 0, onHoldCount: 0, urgentCount: 0 })
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterStatus, setFilterStatus] = useState<RequestStatus | ''>('')
  // Clear stale filter state in SIMPLE_MODE so old sessions don't carry a hidden filter
  // that would exclude items from the by-shop view.
  useEffect(() => {
    if (SIMPLE_MODE) {
      setFilterStatus('')
      setFilterUrgent(false)
    }
  }, [])
  const [filterLocation, setFilterLocation] = useState('')
  const [filterUrgent, setFilterUrgent] = useState(false)

  // Selection for bulk actions
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulking, setBulking] = useState(false)
  const [bulkConfirm, setBulkConfirm] = useState<'approve' | 'hold' | null>(null)

  const { staff } = useStaff()

  async function handleMarkComplete(item: WishListRequestItem) {
    if (completing.has(item.id)) return  // already in-flight (idempotency guard)
    setCompleting(prev => new Set(prev).add(item.id))
    try {
      await markItemComplete(accountId!, item.id, (staff as any)?.name ?? 'Management')
      // Refresh item list in-place
      setItems(prev => prev.map(i => i.id === item.id ? ({ ...i, status: 'received' as RequestStatus } as WishListRequestItem) : i))
    } catch (e) {
      console.error('markItemComplete error:', e)
    } finally {
      setCompleting(prev => { const s = new Set(prev); s.delete(item.id); return s })
    }
  }

  // Review sheet
  const [reviewing, setReviewing] = useState<WishListRequestItem | null>(null)
  const [dispatching, setDispatching] = useState<WishListRequestItem[]>([])
  const [dispatchMode, setDispatchMode] = useState<'ready_to_send' | 'dispatch'>('dispatch')

  // By shop: selected location
  const [shopSelected, setShopSelected] = useState<string | null>(null)

  // By item: expanded groups
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const reload = useCallback(async () => {
    if (!accountId) return
    const [allItems, counts, purch] = await Promise.all([
      getAllRequestItems(accountId, {}, 200),
      getDashboardCounts(accountId),
      view === 'byItem' ? getPurchasingList(accountId) : Promise.resolve([]),
    ])
    setItems(allItems)
    setCounts(counts)
    setPurchasing(purch)
  }, [accountId, view])

  useEffect(() => { reload().finally(() => setLoading(false)) }, [reload])

  // Filtered items for All view
  const filtered = items.filter(i => {
    if (filterStatus && i.status !== filterStatus) return false
    if (filterLocation && i.locationId !== filterLocation) return false
    if (filterUrgent && !i.isUrgent) return false
    if (search.trim()) {
      const q = search.toLowerCase()
      return i.snapshot.displayName.toLowerCase().includes(q) ||
        i.snapshot.name.toLowerCase().includes(q) ||
        i.submittedByName.toLowerCase().includes(q)
    }
    return true
  })

  // Locations for filter / by-shop view
  // Build a canonical locationId → locationName map.
  // Map constructor with duplicate keys keeps the LAST value. If later items have
  // a blank/missing locationName, they overwrite the good name from an earlier item.
  // Fix: for each locationId, prefer the first non-empty non-ID value encountered.
  const locationNameMap: Map<string, string> = new Map()
  for (const item of items) {
    const id = item.locationId
    const rawName = (item as any).locationName
    const isUsableName = typeof rawName === 'string' && rawName.trim() !== '' && rawName !== id
    if (!locationNameMap.has(id)) {
      // First time we see this location: take the name if usable, else temporarily use the ID
      locationNameMap.set(id, isUsableName ? rawName.trim() : id)
    } else if (isUsableName && locationNameMap.get(id) === id) {
      // We previously only had the raw ID as placeholder; upgrade to the real name
      locationNameMap.set(id, rawName.trim())
    }
    // If we already have a good name, never overwrite it with an absent/blank/ID value
  }
  const locations = Array.from(locationNameMap.entries())

  // By-shop grouping
  const byShop = locations.map(([id, name]) => ({
    id, name,
    outstanding: SIMPLE_MODE
      ? items.filter(i => i.locationId === id && SIMPLE_ACTIVE_STATUSES.includes(i.status as RequestStatus)).length
      : items.filter(i => i.locationId === id && ['requested', 'on_hold'].includes(i.status)).length,
    urgent: SIMPLE_MODE
      ? items.filter(i => i.locationId === id && i.isUrgent && SIMPLE_ACTIVE_STATUSES.includes(i.status as RequestStatus)).length
      : items.filter(i => i.locationId === id && i.isUrgent && ['requested', 'on_hold'].includes(i.status)).length,
    items: items.filter(i => i.locationId === id),
  }))

  const shopItems = shopSelected ? items.filter(i => i.locationId === shopSelected) : []

  async function handleBulkAction(action: 'approve' | 'hold') {
    if (!accountId || !user) return
    setBulking(true)
    setBulkConfirm(null)
    const ids = Array.from(selected)
    const result = action === 'approve'
      ? await bulkApprove(accountId, ids, user.displayName ?? 'Manager', user.uid)
      : await bulkHold(accountId, ids, user.displayName ?? 'Manager', user.uid)
    setSelected(new Set())
    await reload()
    setBulking(false)
    alert(`${result.succeeded} item(s) updated. ${result.skipped} skipped (invalid status).`)
  }

  function toggleSelect(id: string) {
    setSelected(prev => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next })
  }

  function selectAll() {
    // In simple mode: show all non-rejected items; in full mode: only requestable
    const eligible = SIMPLE_MODE
      ? filtered.filter(i => (i.status as string) !== 'rejected')
      : filtered.filter(i => ['requested', 'on_hold'].includes(i.status))
    if (selected.size === eligible.length) setSelected(new Set())
    else setSelected(new Set(eligible.map(i => i.id)))
  }

  if (loading) return <div className="flex items-center justify-center h-screen text-sm text-gray-400">Loading…</div>

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-5 pt-14 pb-4 flex-shrink-0">
        <div className="flex items-center justify-between mb-4">
          <div>
            <button onClick={() => navigate('/mgmt-more')} className="text-sm text-navy mb-1">← More</button>
            <h1 className="text-xl font-bold text-gray-900">Shop Requests</h1>
            <p className="text-xs text-gray-400 mt-0.5">Supply requests from all locations</p>
          </div>
        </div>

        {/* Summary cards — hidden in SIMPLE_MODE (Requested→Complete two-step flow;
             filter tiles are legacy full-workflow UI not used in simple mode).
             filterStatus + filterUrgent are cleared on load so no stale
             filter carries over from a previous non-simple session. */}
        {!SIMPLE_MODE && (
          <div className="grid grid-cols-4 gap-2 mb-4">
            {[
              { label: 'New', value: counts.newCount, colour: 'text-blue-600', active: filterStatus === 'requested' },
              { label: 'Approved', value: counts.approvedCount, colour: 'text-green-600', active: filterStatus === 'approved' },
              { label: 'On Hold', value: counts.onHoldCount, colour: 'text-orange-600', active: filterStatus === 'on_hold' },
              { label: '⚡ Urgent', value: counts.urgentCount, colour: 'text-red-600', active: filterUrgent },
            ].map(s => (
              <button key={s.label} onClick={() => {
                if (s.label === '⚡ Urgent') setFilterUrgent(v => !v)
                else setFilterStatus(prev => prev === (s.label === 'New' ? 'requested' as RequestStatus : s.label === 'Approved' ? 'approved' as RequestStatus : 'on_hold' as RequestStatus) ? '' : (s.label === 'New' ? 'requested' as RequestStatus : s.label === 'Approved' ? 'approved' as RequestStatus : 'on_hold' as RequestStatus))
              }}
                className={`bg-white rounded-xl border p-2 text-center shadow-sm transition ${s.active ? 'border-navy ring-2 ring-navy/20' : 'border-gray-200'}`}>
                <p className={`text-lg font-bold ${s.colour}`}>{s.value}</p>
                <p className="text-xs text-gray-500 leading-tight">{s.label}</p>
              </button>
            ))}
          </div>
        )}

        {/* View tabs — hidden in SIMPLE_MODE (only By Shop shown) */}
        {!SIMPLE_MODE && (
          <div className="flex gap-1 bg-gray-100 rounded-xl p-1">
            {(['all', 'byShop', 'byItem'] as View[]).map(v => (
              <button key={v} onClick={() => { setView(v); setSelected(new Set()) }}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition ${view === v ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'}`}>
                {v === 'all' ? 'All' : v === 'byShop' ? 'By Shop' : 'Purchasing'}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ─── ALL VIEW ─── */}
      {view === 'all' && (
        <div className="flex flex-col h-[calc(100vh-280px)]">
          {/* Filters */}
          <div className="px-5 pt-4 pb-2 flex-shrink-0 space-y-2">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Search requests…"
                className="w-full pl-9 pr-4 py-2 bg-gray-100 rounded-xl text-sm outline-none focus:ring-2 focus:ring-navy/20" />
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {locations.slice(0, 6).map(([id, name]) => (
                <button key={id} onClick={() => setFilterLocation(prev => prev === id ? '' : id)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold flex-shrink-0 ${filterLocation === id ? 'bg-navy text-white' : 'bg-gray-100 text-gray-600'}`}>
                  {name}
                </button>
              ))}
            </div>
          </div>

          {/* Bulk action bar — hidden in SIMPLE_MODE */}
          {!SIMPLE_MODE && selected.size > 0 && (
            <div className="mx-5 mb-2 bg-navy rounded-xl px-4 py-3 flex items-center justify-between flex-shrink-0">
              <p className="text-white text-sm font-semibold">{selected.size} selected</p>
              <div className="flex gap-2">
                <button onClick={() => setBulkConfirm('hold')} disabled={bulking}
                  className="bg-white/20 text-white text-xs font-semibold px-3 py-1.5 rounded-lg disabled:opacity-40">Hold</button>
                <button onClick={() => setBulkConfirm('approve')} disabled={bulking}
                  className="bg-white text-navy text-xs font-semibold px-3 py-1.5 rounded-lg disabled:opacity-40">Approve all</button>
                <button onClick={() => setSelected(new Set())} className="text-white/60 ml-1"><X size={16} /></button>
              </div>
            </div>
          )}

          {/* Request list */}
          <div className="flex-1 overflow-y-auto px-5 pb-10 space-y-2">
            {/* Select all */}
            {filtered.some(i => ['requested', 'on_hold'].includes(i.status)) && (
              <button onClick={selectAll} className="text-xs text-navy mb-1">
                {selected.size === filtered.filter(i => ['requested', 'on_hold'].includes(i.status)).length ? 'Deselect all' : 'Select all eligible'}
              </button>
            )}

            {filtered.length === 0 && <p className="text-sm text-gray-400 text-center py-16">No requests match your filters.</p>}

            {filtered.map(item => (
              <RequestCard key={item.id} item={item} selected={selected.has(item.id)}
                onToggle={() => toggleSelect(item.id)}
                onReview={() => setReviewing(item)}
                onDispatch={(i, mode) => { setDispatchMode(mode); setDispatching([i]) }}
                onMarkComplete={handleMarkComplete}
                completing={completing.has(item.id)} />
            ))}
          </div>
        </div>
      )}

      {/* ─── BY SHOP VIEW ─── */}
      {view === 'byShop' && (
        <div className="flex flex-col h-[calc(100vh-220px)]">
          {!shopSelected ? (
            <div className="flex-1 overflow-y-auto px-5 pt-4 pb-10 space-y-3">
              {byShop.map(shop => (
                <button key={shop.id} onClick={() => setShopSelected(shop.id)}
                  className="w-full bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-4 flex items-center justify-between text-left hover:shadow-md transition">
                  <div>
                    <p className="font-bold text-gray-900">{shop.name}</p>
                    <p className="text-xs text-gray-400 mt-0.5">{shop.outstanding} outstanding · {shop.urgent} urgent</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {shop.urgent > 0 && <span className="text-orange-500 text-xs font-bold flex items-center gap-1"><Zap size={12} />{shop.urgent}</span>}
                    <span className="text-xs bg-blue-100 text-blue-600 font-bold px-2 py-1 rounded-full">{shop.outstanding}</span>
                  </div>
                </button>
              ))}
              {byShop.length === 0 && <p className="text-sm text-gray-400 text-center py-16">No requests yet.</p>}
            </div>
          ) : (
            <div className="flex flex-col flex-1 overflow-hidden">
              <div className="px-5 pt-4 pb-2 flex-shrink-0">
                <button onClick={() => setShopSelected(null)} className="text-sm text-navy mb-2">← All Shops</button>
                <h2 className="font-bold text-gray-900">{locations.find(([id]) => id === shopSelected)?.[1] ?? shopSelected}</h2>
                <p className="text-xs text-gray-400">{shopItems.length} items</p>
              </div>
              <div className="flex-1 overflow-y-auto px-5 pb-10 space-y-2">
                {shopItems.map(item => (
                  <RequestCard key={item.id} item={item} selected={false} onToggle={() => {}} onReview={() => setReviewing(item)}
                    onMarkComplete={handleMarkComplete} completing={completing.has(item.id)} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── PURCHASING LIST VIEW ─── */}
      {view === 'byItem' && (
        <div className="flex flex-col h-[calc(100vh-220px)] overflow-y-auto px-5 pt-4 pb-10 space-y-3">
          {purchasing.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-16">No approved items yet. Approve requests to build the purchasing list.</p>
          ) : purchasing.map((line, i) => {
            const key = `line_${i}`
            const exp = expanded.has(key)
            return (
              <div key={key} className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="flex items-center gap-3 px-4 py-3">
                  <ItemImage imageUrl={line.imageUrl} size="w-10 h-10" iconSize={16} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-sm text-gray-900 truncate">{line.displayName}</p>
                      {line.isCustom && <span className="text-xs bg-orange-100 text-orange-600 px-1.5 py-0.5 rounded-full flex-shrink-0">Custom</span>}
                    </div>
                    <p className="text-xs text-gray-400 mt-0.5">
                      <span className="font-bold text-gray-900 text-sm">{line.totalApprovedQuantity}</span> {line.unitName}
                      {line.packSize ? ` (${line.packSize}/pack)` : ''}
                      {' · '}{line.byLocation.length} shop{line.byLocation.length !== 1 ? 's' : ''}
                    </p>
                  </div>
                  <button onClick={() => setExpanded(prev => { const next = new Set(prev); next.has(key) ? next.delete(key) : next.add(key); return next })}
                    className="p-1.5 text-gray-400">
                    {exp ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </button>
                </div>
                {exp && (
                  <div className="border-t border-gray-100 bg-gray-50 px-4 py-3 space-y-1.5">
                    {line.byLocation.map(loc => (
                      <div key={loc.locationId} className="flex items-center justify-between text-sm">
                        <span className="text-gray-700">{loc.locationName}</span>
                        <span className="font-semibold text-gray-900">{loc.quantity} {line.unitAbbreviation ?? line.unitName}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Dispatch sheet */}
      {dispatching.length > 0 && accountId && user && (
        <DispatchSheet
          items={dispatching}
          accountId={accountId}
          locationId={dispatching[0].locationId}
          byId={user.uid}
          byName={user.displayName ?? 'Manager'}
          mode={dispatchMode}
          onClose={() => setDispatching([])}
          onSaved={async () => { setDispatching([]); await reload() }}
        />
      )}

      {/* Review sheet */}
      {reviewing && accountId && user && (
        <RequestItemSheet
          item={reviewing}
          accountId={accountId}
          currentUserId={user.uid}
          currentUserName={user.displayName ?? 'Manager'}
          onClose={() => setReviewing(null)}
          onSaved={async () => { setReviewing(null); await reload() }}
        />
      )}

      {/* Bulk confirm dialog */}
      {bulkConfirm && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl">
            <h3 className="font-bold text-gray-900 mb-2">{bulkConfirm === 'approve' ? 'Approve' : 'Hold'} {selected.size} items?</h3>
            <p className="text-sm text-gray-500 mb-5">
              {bulkConfirm === 'approve'
                ? 'All selected items will be approved at their original requested quantities.'
                : 'All selected items will be put on hold.'}
            </p>
            <div className="flex gap-3">
              <button onClick={() => setBulkConfirm(null)} className="flex-1 border border-gray-200 text-gray-600 py-3 rounded-xl font-semibold text-sm">Cancel</button>
              <button onClick={() => handleBulkAction(bulkConfirm)} className="flex-1 bg-navy text-white py-3 rounded-xl font-semibold text-sm">Confirm</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Shared request card ──────────────────────────────────────────────────────

function RequestCard({ item, selected, onToggle, onReview, onDispatch, onMarkComplete, completing }: {
  item: WishListRequestItem; selected: boolean; onToggle: () => void; onReview: () => void
  onDispatch?: (item: WishListRequestItem, mode: "ready_to_send" | "dispatch") => void
  onMarkComplete?: (item: WishListRequestItem) => void
  completing?: boolean
}) {
  const isEligible = ['requested', 'on_hold'].includes(item.status)
  return (
    <div className={`bg-white rounded-2xl border shadow-sm overflow-hidden ${item.isUrgent && item.status === 'requested' ? 'border-orange-300' : 'border-gray-200'}`}>
      <div className="flex items-start gap-3 px-4 py-3">
        {isEligible && (
          <input type="checkbox" checked={selected} onChange={onToggle}
            className="mt-1 rounded flex-shrink-0" />
        )}
        {item.snapshot.imageUrl
          ? <img src={item.snapshot.imageUrl} className="w-10 h-10 rounded-lg object-cover flex-shrink-0" />
          : <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0"><Package size={16} className="text-gray-300" /></div>}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                {item.isCustom && <span className="text-xs bg-orange-100 text-orange-600 px-1.5 py-0.5 rounded-full">Custom</span>}
                {item.isUrgent && <Zap size={12} className="text-orange-500 fill-orange-500 flex-shrink-0" />}
                <p className="font-semibold text-sm text-gray-900 truncate">{item.snapshot.displayName}</p>
              </div>
              <p className="text-xs text-gray-500 mt-0.5">
                {(item as any).locationName ?? item.locationId} · {item.quantity} {item.snapshot.unitAbbreviation ?? item.snapshot.unitName}
              </p>
              <p className="text-xs text-gray-400">{item.submittedByName} · {formatDate((item as any).submittedAt)}</p>
              {(item as any).approvedQuantity && (item.status as string) === 'approved' && (item as any).approvedQuantity !== item.quantity && (
                <p className="text-xs text-green-600 font-semibold mt-0.5">✓ Approved: {(item as any).approvedQuantity} {item.snapshot.unitAbbreviation ?? item.snapshot.unitName}</p>
              )}
              {item.snapshot.attributeLabels && Object.keys(item.snapshot.attributeLabels).length > 0 && (
                <div className="flex flex-wrap gap-1 mt-0.5">
                  {Object.entries(item.snapshot.attributeLabels).map(([k, v]) => (
                    <span key={k} className="text-xs bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded-md font-medium">{k}: {v}</span>
                  ))}
                </div>
              )}
              {item.notes && <p className="text-xs text-gray-400 italic mt-0.5">"{item.notes}"</p>}
              {(item as any).rejectionReason && <p className="text-xs text-red-500 mt-0.5">Reason: {(item as any).rejectionReason}</p>}
            </div>
            <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
              <StatusBadge status={item.status as RequestStatus} />
              {SIMPLE_MODE ? (
                // Simple mode: single "Mark Complete" action; hidden when already complete
                item.status !== SIMPLE_COMPLETE_STATUS && onMarkComplete && (
                  <button
                    onClick={() => onMarkComplete(item)}
                    disabled={completing}
                    className="text-xs text-green-700 font-semibold border border-green-300 bg-green-50 px-2.5 py-1 rounded-lg hover:bg-green-100 transition disabled:opacity-40">
                    {completing ? 'Saving…' : 'Mark Complete'}
                  </button>
                )
              ) : (
                <>
                  <button onClick={onReview}
                    className="text-xs text-navy font-semibold border border-navy/20 px-2.5 py-1 rounded-lg hover:bg-blue-50 transition">
                    Review
                  </button>
                  {(['approved','ready_to_send','on_the_way']).includes(item.status as string) && onDispatch && (
                    <button onClick={() => onDispatch(item, 'dispatch')}
                      className="text-xs text-green-600 font-semibold border border-green-200 px-2.5 py-1 rounded-lg hover:bg-green-50 transition">
                      {(item.status as string) === 'on_the_way' ? 'More' : 'Dispatch'}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
