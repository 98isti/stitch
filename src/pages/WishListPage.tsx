import { notifyManagement } from '../lib/notifications'
import ItemImage from '../components/ItemImage'
import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useStaff } from '../context/StaffContext'
import { useLocations } from '../hooks/useLocations'
import { getCategories, getSubcategories, getItems, getUnits, getAttributes } from '../lib/supply'
import { db } from '../lib/firebase'
import { collection, getDocs, orderBy, query } from 'firebase/firestore'
import {
  loadDraft, saveDraft, clearDraft, submitWishList,
  getShopRequestItems, getRecentRequestItems,
  buildDraftItem, buildCustomDraftItem,
  type DraftItem, type WishListRequestItem, type RequestStatus,
} from '../lib/wishlist'

// Simple two-step status display for staff
const SIMPLE_COMPLETE: RequestStatus = 'received'
function simpleStatusLabel(status: string): { label: string; colour: string } {
  return status === SIMPLE_COMPLETE
    ? { label: 'Complete', colour: 'text-gray-500' }
    : { label: 'Requested', colour: 'text-blue-600' }
}
import type { SupplyCategory, SupplySubcategory, SupplyItem, SupplyVariant, SupplyUnit, SupplyAttribute } from '../types/supply'
import WishListProductSheet from '../components/WishListProductSheet'
import WishListCustomSheet from '../components/WishListCustomSheet'
import ReceiptSheet from '../components/ReceiptSheet'
import {
  ClipboardList, Search, ChevronRight, Trash2, AlertTriangle,
  CheckCircle, RotateCcw, Plus, Zap, Clock, ArrowLeft,
} from 'lucide-react'

type View = 'catalogue' | 'requests'
const REVIEW_VIEW_THRESHOLD = 1  // show review button when draft has >= this many items

export default function WishListPage() {
  const navigate = useNavigate()
  const { accountId } = useAuth()
  const { staff } = useStaff()
  // Use useLocations canonical activeLocation — it stores a raw loc ID string;
  // the local getActiveLocation() parsed it as JSON which threw on a bare ID string.
  const { activeLocation: activeLoc } = useLocations(accountId)

  const [view, setView] = useState<View>('catalogue')
  const [reviewOpen, setReviewOpen] = useState(false)
  // Catalogue data
  const [categories, setCategories] = useState<SupplyCategory[]>([])
  const [subcategories, setSubcategories] = useState<SupplySubcategory[]>([])
  const [items, setItems] = useState<SupplyItem[]>([])
  const [units, setUnits] = useState<SupplyUnit[]>([])
  const [attributes, setAttributes] = useState<SupplyAttribute[]>([])
  const [loading, setLoading] = useState(true)

  // Browse state
  const [selectedCat, setSelectedCat] = useState<SupplyCategory | null>(null)
  const [selectedSubCat, setSelectedSubCat] = useState<SupplySubcategory | null>(null)
  const [search, setSearch] = useState('')
  const [selectedItem, setSelectedItem] = useState<SupplyItem | null>(null)
  const [showCustom, setShowCustom] = useState(false)

  // Draft
  const [draft, setDraft] = useState<DraftItem[]>([])

  // Shop requests & recent
  const [requests, setRequests] = useState<WishListRequestItem[]>([])
  const [recent, setRecent] = useState<WishListRequestItem[]>([])
  const [requestsLoading, setRequestsLoading] = useState(false)
  const [requestsError, setRequestsError] = useState<string | null>(null)

  // Submission
  const [confirmingReceipt, setConfirmingReceipt] = useState<WishListRequestItem[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [submitError, setSubmitError] = useState('')
  // Location picker (for managers with no active location)
  const [allLocations, setAllLocations] = useState<{ id: string; name: string }[]>([])
  const [showLocPicker, setShowLocPicker] = useState(false)
  const [manualLoc, setManualLoc] = useState<{ id: string; name: string } | null>(null)
  const effectiveLoc = activeLoc ?? manualLoc

  // Load catalogue
  useEffect(() => {
    if (!accountId) return
    Promise.all([
      getCategories(accountId), getSubcategories(accountId),
      getItems(accountId), getUnits(accountId), getAttributes(accountId),
    ]).then(([cats, subs, its, uns, attrs]) => {
      setCategories(cats.filter(c => c.isActive))
      setSubcategories(subs.filter(s => s.isActive))
      setAttributes(attrs.filter(a => a.isActive))
      setUnits(uns.filter(u => u.isActive))
      // Filter items to those available at this location
      const locId = activeLoc?.id ?? ''
      setItems(its.filter(i => i.isActive && (i.availableAtAll || (i.restrictedToLocationIds ?? []).includes(locId))))
    }).finally(() => setLoading(false))
  }, [accountId])

  // Draft identity = accountId + '/' + locId.
  // Separates same locId across different accounts; guards cross-account carryover.
  //
  // loadedIdentity: the full identity whose draft is currently in memory.
  //   - null: no draft loaded yet.
  //   - set: last shop whose localStorage was read.
  //
  // draftReady: true only when loadedIdentity === currentIdentity.
  //   - Paused (false) when location is transiently null; resumes when location returns.
  //   - Paused does NOT wipe in-memory draft (preserves items during staggered hydration).
  //   - Saves resume automatically when location restores to the same shop.
  const [loadedIdentity, setLoadedIdentity] = useState<string | null>(null)
  const [draftReady, setDraftReady] = useState(false)

  const currentIdentity = (accountId && activeLoc?.id)
    ? `${accountId}/${activeLoc.id}`
    : null

  useEffect(() => {
    if (!currentIdentity) {
      // Location transiently null — pause saves but keep in-memory draft and loadedIdentity.
      // When location returns to the same shop, currentIdentity will match loadedIdentity
      // and draftReady will resume without a reload.
      setDraftReady(false)
      return
    }

    if (currentIdentity === loadedIdentity) {
      // Same shop/account restored (e.g. A → null → A): resume saves without reload.
      if (!draftReady) setDraftReady(true)
      return
    }

    // New identity: different shop or first load.
    // Close review, clear in-memory draft, then synchronously load from localStorage.
    setDraftReady(false)
    setReviewOpen(false)
    setDraft([])

    const [acc, loc] = currentIdentity.split('/')
    const loaded = loadDraft(acc, loc)   // synchronous localStorage read
    setDraft(loaded)
    setLoadedIdentity(currentIdentity)
    setDraftReady(true)
  }, [currentIdentity])

  // Load requests & recent when tab changes
  useEffect(() => {
    if (view !== 'requests' || !accountId || !activeLoc?.id) return
    setRequestsLoading(true)
    setRequestsError(null)
    Promise.all([
      getShopRequestItems(accountId, activeLoc.id),
      getRecentRequestItems(accountId, activeLoc.id),
    ])
      .then(([reqs, rec]) => { setRequests(reqs); setRecent(rec) })
      .catch(err => {
        // Show explicit error so a Firestore index failure never looks like empty.
        console.error('Shop requests load error:', err)
        setRequestsError(
          err?.code === 'failed-precondition'
            ? 'Could not load requests: a required Firestore index is missing. Contact support.'
            : 'Could not load requests. Please try again.'
        )
      })
      .finally(() => setRequestsLoading(false))
  }, [view, accountId, activeLoc?.id])

  // Persist draft on change.
  // Only saves when draftReady (identity matches loadedIdentity).
  // currentIdentity and draftReady are captured in the closure; stable account+loc key.
  const updateDraft = useCallback((items: DraftItem[]) => {
    setDraft(items)
    if (draftReady && currentIdentity) {
      const [acc, loc] = currentIdentity.split('/')
      saveDraft(acc, loc, items)
    }
  }, [currentIdentity, draftReady])

  // Items for current browse context
  const visibleItems = items.filter(i => {
    if (search.trim()) return i.name.toLowerCase().includes(search.toLowerCase())
    if (selectedSubCat) return i.categoryId === selectedCat?.id && i.subCategoryId === selectedSubCat.id
    if (selectedCat) return i.categoryId === selectedCat.id
    return false
  })

  const subCatsForCat = (catId: string) => subcategories.filter(s => s.categoryId === catId)

  async function addToDraft(item: SupplyItem, variant: SupplyVariant | null, quantity: number, notes?: string, selectedAttrs?: Record<string, string | number>) {
    const unit = units.find(u => u.id === (variant?.unitId ?? item.unitId)) ?? units[0]
    if (!unit) return
    const draftItem = buildDraftItem(item, variant, unit, attributes, quantity, notes, selectedAttrs)
    updateDraft([...draft, draftItem])
    setSelectedItem(null)
    // Stay in browse — the floating Review request (N) button at the bottom
    // is now visible, letting staff continue adding before reviewing.
  }

  async function addCustomToDraft(name: string, quantity: number, notes?: string, photoDataUrl?: string) {
    const draftItem = buildCustomDraftItem(name, quantity, notes, photoDataUrl)
    updateDraft([...draft, draftItem])
    setShowCustom(false)
    setReviewOpen(true)
  }

  // Optionally pass the location explicitly (from location picker) to avoid
  // the stale-closure bug where setTimeout captures an old effectiveLoc.
  async function handleSubmit(explicitLoc?: { id: string; name: string }) {
    if (!accountId || draft.length === 0) return
    const submitLoc = explicitLoc ?? effectiveLoc
    if (!submitLoc) {
      if (allLocations.length === 0 && accountId) {
        getDocs(query(collection(db, 'accounts', accountId, 'locations'), orderBy('name')))
          .then(snap => setAllLocations(snap.docs.map(d => ({ id: d.id, name: (d.data() as any).name }))))
      }
      setShowLocPicker(true)
      return
    }
    setSubmitting(true)
    setSubmitError('')
    try {
      await submitWishList({
        accountId,
        locationId: submitLoc.id,
        locationName: submitLoc.name,
        employeeId: staff?.id ?? 'manager',
        employeeName: staff?.name ?? 'Manager',
        items: draft,
      })
      // Clear only the identity that was submitted; don't affect other shops/accounts
        if (currentIdentity) { const [acc,loc]=currentIdentity.split('/'); clearDraft(acc, loc) }
      setDraft([])
      setSubmitted(true)
      // Notify management of new wish list submission
      const hasUrgent = draft.some(d => d.isUrgent)
      await notifyManagement(
        accountId,
        hasUrgent ? 'wish_list_urgent' : 'wish_list_submitted',
        hasUrgent ? `⚡ Urgent request from ${submitLoc.name}` : `New wish list from ${submitLoc.name}`,
        `${staff?.name ?? 'Staff'} submitted a wish list with ${draft.length} item${draft.length !== 1 ? 's' : ''}${hasUrgent ? ' (includes urgent items)' : ''}.`,
        'wish_list_submit_' + accountId + '_' + submitLoc.id + '_' + Date.now(),
        { locationId: submitLoc.id, locationName: submitLoc.name, priority: hasUrgent ? 'urgent' : 'normal' }
      ).catch(() => {})  // non-blocking — don't fail the submit if notification fails
    } catch (e) {
      setSubmitError('Submission failed. Your list is saved — please try again.')
    }
    setSubmitting(false)
  }

  if (loading) return <div className="flex items-center justify-center h-screen text-sm text-gray-400">Loading…</div>

  if (submitted) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-gray-50 px-8 text-center">
        <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mb-5">
          <CheckCircle size={32} className="text-green-500" />
        </div>
        <h2 className="text-xl font-bold text-gray-900 mb-2">Request Submitted!</h2>
        <p className="text-sm text-gray-500 mb-8">Your wish list has been sent to management.</p>
        <button onClick={() => { setSubmitted(false); setReviewOpen(false); setView('requests') }}
          className="bg-navy text-white px-8 py-3 rounded-xl font-semibold text-sm">
          Done
        </button>
      </div>
    )
  }

  return (
    <div className="h-full bg-gray-50 flex flex-col">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-5 pt-14 pb-0 flex-shrink-0">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-3">
            {/* Contextual back: navigates through the browse hierarchy; exits to POS only from root */}
            <button
              onClick={() => {
                if (reviewOpen) { setReviewOpen(false); return }
                if (view === 'requests') { setView('catalogue'); return }
                // Catalogue browse hierarchy
                if (selectedSubCat) { setSelectedSubCat(null); return }
                if (selectedCat) { setSelectedCat(null); return }
                // At catalogue root → exit to POS
                navigate(-1)
              }}
              className="p-2 -ml-1 text-gray-500 hover:bg-gray-100 rounded-xl active:bg-gray-200 transition"
            >
              <ArrowLeft size={20} />
            </button>
            <div>
              <h1 className="text-lg font-bold text-gray-900">
                {reviewOpen ? 'Review request' : selectedSubCat?.name ?? selectedCat?.name ?? 'Wish List'}
              </h1>
              {activeLoc && <p className="text-xs text-gray-400">{activeLoc.name}</p>}
            </div>
          </div>
          {draft.length > 0 && (
            <div className="bg-navy text-white text-xs font-bold px-2.5 py-1 rounded-full">{draft.length}</div>
          )}
        </div>

        {/* Two-view tabs — always visible so staff can reach Past Requests from catalogue */}
        {!reviewOpen && (
          <div className="flex border-b border-gray-100 -mx-5 px-5">
            <button
              onClick={() => { setView('catalogue'); setReviewOpen(false) }}
              className={`flex-1 py-2.5 text-xs font-semibold transition-colors border-b-2 ${
                view === 'catalogue' ? 'border-navy text-navy' : 'border-transparent text-gray-400'
              }`}
            >
              Request Supplies
            </button>
            <button
              onClick={() => setView('requests')}
              className={`flex-1 py-2.5 text-xs font-semibold transition-colors border-b-2 ${
                view === 'requests' ? 'border-navy text-navy' : 'border-transparent text-gray-400'
              }`}
            >
              Past Requests
            </button>
          </div>
        )}
      </div>

      {/* ─── BROWSE TAB ─── */}
      {view === 'catalogue' && !reviewOpen && draft.length >= REVIEW_VIEW_THRESHOLD && (
        <div className="fixed bottom-16 inset-x-0 px-5 z-30 pointer-events-none">
          <button
            onClick={() => setReviewOpen(true)}
            className="w-full pointer-events-auto bg-navy text-white py-4 rounded-2xl font-bold text-base shadow-xl shadow-navy/30 flex items-center justify-center gap-2">
            <ClipboardList size={18} />
            Review request ({draft.length} item{draft.length !== 1 ? 's' : ''})
          </button>
        </div>
      )}

      {view === 'catalogue' && !reviewOpen && (
        <div className="flex-1 overflow-y-auto">
          {/* Search */}
          <div className="px-5 pt-4">
            <div className="relative mb-4">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Search supplies…"
                className="w-full pl-9 pr-4 py-2.5 bg-gray-100 rounded-xl text-sm outline-none focus:ring-2 focus:ring-navy/20" />
            </div>

            {/* Can't find / custom */}
            <button onClick={() => setShowCustom(true)}
              className="w-full flex items-center gap-3 bg-white border border-dashed border-gray-300 rounded-2xl px-4 py-3 mb-4 text-sm text-gray-500 hover:border-navy hover:text-navy transition">
              <Plus size={16} />
              Can't find what you need? Add custom request
            </button>
          </div>

          {/* Search results */}
          {search.trim() ? (
            <div className="px-5 pb-10 space-y-2">
              <p className="text-xs text-gray-400 mb-2">{visibleItems.length} result{visibleItems.length !== 1 ? 's' : ''}</p>
              {visibleItems.map(item => (
                <button key={item.id} onClick={() => setSelectedItem(item)}
                  className="w-full bg-white rounded-2xl border border-gray-200 shadow-sm flex items-center gap-3 px-4 py-3 text-left">
                  <ItemImage imageUrl={item.imageUrl} size="w-10 h-10" iconSize={16} />
                  <p className="flex-1 text-sm font-semibold text-gray-900 truncate">{item.name}</p>
                  <ChevronRight size={16} className="text-gray-300 flex-shrink-0" />
                </button>
              ))}
              {visibleItems.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-8">Nothing found. Try a custom request above.</p>
              )}
            </div>
          ) : selectedCat ? (
            /* Products within selected category */
            <div className="px-5 pb-10">
              <div className="flex items-center gap-2 mb-4">
                <button onClick={() => { setSelectedCat(null); setSelectedSubCat(null) }} className="text-sm text-navy flex items-center gap-1">
                  <ArrowLeft size={14} /> Categories
                </button>
                <span className="text-gray-300">/</span>
                <span className="text-sm text-gray-700">{selectedCat.name}</span>
              </div>
              {/* Subcategory pills */}
              {subCatsForCat(selectedCat.id).length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-2 mb-3">
                  <button onClick={() => setSelectedSubCat(null)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold flex-shrink-0 ${!selectedSubCat ? 'bg-navy text-white' : 'bg-gray-100 text-gray-600'}`}>
                    All
                  </button>
                  {subCatsForCat(selectedCat.id).map(sub => (
                    <button key={sub.id} onClick={() => setSelectedSubCat(sub.id === selectedSubCat?.id ? null : sub)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold flex-shrink-0 ${selectedSubCat?.id === sub.id ? 'bg-navy text-white' : 'bg-gray-100 text-gray-600'}`}>
                      {sub.name}
                    </button>
                  ))}
                </div>
              )}
              <div className="space-y-2">
                {visibleItems.map(item => (
                  <button key={item.id} onClick={() => setSelectedItem(item)}
                    className="w-full bg-white rounded-2xl border border-gray-200 shadow-sm flex items-center gap-3 px-4 py-3 text-left">
                    <ItemImage imageUrl={item.imageUrl} size="w-10 h-10" iconSize={16} />
                    <p className="flex-1 text-sm font-semibold text-gray-900 truncate">{item.name}</p>
                    <ChevronRight size={16} className="text-gray-300 flex-shrink-0" />
                  </button>
                ))}
                {visibleItems.length === 0 && <p className="text-sm text-gray-400 text-center py-8">No products in this category.</p>}
              </div>
            </div>
          ) : (
            /* Category grid */
            <div className="px-5 pb-10">
              <p className="text-xs text-gray-400 uppercase tracking-wide mb-3 font-semibold">Categories</p>
              <div className="grid grid-cols-2 gap-3">
                {categories.map(cat => {
                  const count = items.filter(i => i.categoryId === cat.id).length
                  return (
                    <button key={cat.id} onClick={() => { setSelectedCat(cat); setSelectedSubCat(null) }}
                      className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 text-left hover:shadow-md transition">
                      <div className="text-2xl mb-2">{cat.iconEmoji || '📦'}</div>
                      <p className="font-semibold text-sm text-gray-900">{cat.name}</p>
                      <p className="text-xs text-gray-400 mt-0.5">{count} product{count !== 1 ? 's' : ''}</p>
                    </button>
                  )
                })}
              </div>
              {categories.length === 0 && <p className="text-sm text-gray-400 text-center py-16">No supplies available yet.</p>}
            </div>
          )}
        </div>
      )}

      {/* ─── MY LIST TAB ─── */}
      {view === 'catalogue' && reviewOpen && (
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {/* Review panel header */}
          <div className="px-5 pt-4 pb-3 flex items-center gap-3 border-b border-gray-100 flex-shrink-0">
            <button onClick={() => setReviewOpen(false)} className="p-1.5 -ml-1 text-gray-500 hover:bg-gray-100 rounded-lg">
              <ArrowLeft size={18} />
            </button>
            <h2 className="font-bold text-gray-900 flex-1">Review request</h2>
            {draft.length > 0 && <span className="text-xs bg-navy text-white font-bold px-2.5 py-1 rounded-full">{draft.length}</span>}
          </div>

        {draft.length === 0 ? (
            <div className="text-center py-16">
              <ClipboardList size={40} className="mx-auto mb-3 text-gray-200" />
              <p className="text-sm text-gray-400 mb-4">Your wish list is empty.</p>
              <button onClick={() => setReviewOpen(false)} className="bg-navy text-white px-6 py-2.5 rounded-xl text-sm font-semibold">Browse catalogue</button>
            </div>
          ) : (
            <>
              <div className="space-y-3 mb-5">
                {draft.map(item => (
                  <div key={item.draftId} className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4">
                    <div className="flex items-start gap-3">
                      <ItemImage imageUrl={item.snapshot.imageUrl} size="w-12 h-12" iconSize={18} className="rounded-xl" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-sm text-gray-900 truncate">{item.snapshot.displayName}</p>
                            {item.isCustom && <span className="text-xs bg-orange-100 text-orange-600 px-1.5 py-0.5 rounded-full">Custom</span>}
                          </div>
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <button onClick={() => {
                              const updated = draft.map(d => d.draftId === item.draftId ? { ...d, isUrgent: !d.isUrgent } : d)
                              updateDraft(updated)
                            }} className={`p-1.5 rounded-lg ${item.isUrgent ? 'bg-orange-100' : 'hover:bg-gray-100'}`} title="Mark urgent">
                              <Zap size={14} className={item.isUrgent ? 'text-orange-500 fill-orange-500' : 'text-gray-300'} />
                            </button>
                            <button onClick={() => updateDraft(draft.filter(d => d.draftId !== item.draftId))}
                              className="p-1.5 hover:bg-gray-100 rounded-lg" title="Remove">
                              <Trash2 size={14} className="text-gray-300" />
                            </button>
                          </div>
                        </div>
                        {/* Attribute labels */}
                        {item.snapshot.attributeLabels && Object.keys(item.snapshot.attributeLabels).length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {Object.entries(item.snapshot.attributeLabels).map(([k, v]) => (
                              <span key={k} className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">{v}</span>
                            ))}
                          </div>
                        )}
                        {/* Quantity */}
                        <div className="flex items-center gap-2 mt-2">
                          <div className="flex items-center border border-gray-200 rounded-xl overflow-hidden">
                            <button onClick={() => {
                              const updated = draft.map(d => d.draftId === item.draftId ? { ...d, quantity: Math.max(1, d.quantity - 1) } : d)
                              updateDraft(updated)
                            }} className="px-3 py-1.5 text-gray-400 hover:bg-gray-50 font-bold text-lg leading-none">−</button>
                            <span className="px-3 text-sm font-semibold text-gray-900">{item.quantity}</span>
                            <button onClick={() => {
                              const updated = draft.map(d => d.draftId === item.draftId ? { ...d, quantity: d.quantity + 1 } : d)
                              updateDraft(updated)
                            }} className="px-3 py-1.5 text-gray-400 hover:bg-gray-50 font-bold text-lg leading-none">+</button>
                          </div>
                          <span className="text-xs text-gray-400">{item.snapshot.unitName}</span>
                          {item.snapshot.packSize && <span className="text-xs text-gray-400">({item.snapshot.packSize}/pack)</span>}
                        </div>
                        {/* Notes */}
                        <input value={item.notes ?? ''} onChange={e => {
                          const updated = draft.map(d => d.draftId === item.draftId ? { ...d, notes: e.target.value } : d)
                          updateDraft(updated)
                        }} placeholder="Add a note…"
                          className="mt-2 w-full text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-1.5 outline-none focus:ring-1 focus:ring-navy/20" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {submitError && (
                <div className="flex items-center gap-2 text-sm text-red-500 bg-red-50 border border-red-200 rounded-xl p-3 mb-4">
                  <AlertTriangle size={16} /> {submitError}
                </div>
              )}

              <button onClick={() => handleSubmit()} disabled={submitting || draft.length === 0}
                className="w-full bg-navy text-white py-4 rounded-2xl font-bold text-base disabled:opacity-40 shadow-lg shadow-navy/20">
                {submitting ? 'Submitting…' : `Submit ${draft.length} item${draft.length !== 1 ? 's' : ''} →`}
              </button>
            </>
          )}
        </div>
      )}

      {/* ─── PAST REQUESTS VIEW ─── */}
      {view === 'requests' && (
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {requestsLoading ? (
            <p className="text-sm text-gray-400 text-center py-16">Loading…</p>
          ) : requestsError ? (
            <div className="flex flex-col items-center gap-3 py-16">
              <p className="text-sm text-red-500 text-center">{requestsError}</p>
              <button
                onClick={() => { setRequestsError(null); setRequestsLoading(true) }}
                className="text-xs text-navy underline"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {/* Quick reorder */}
              {recent.length > 0 && (
                <div className="mb-5">
                  <div className="flex items-center gap-2 mb-3">
                    <RotateCcw size={14} className="text-gray-400" />
                    <p className="text-xs text-gray-400 uppercase tracking-wide font-semibold">Recently Requested</p>
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-2">
                    {recent.slice(0, 10).filter((r, i, arr) =>
                      arr.findIndex(x => x.variantId === r.variantId && x.itemId === r.itemId) === i
                    ).map(r => {
                      const catalogueItem = r.itemId ? items.find(i => i.id === r.itemId) : null
                      const isAvailable = !catalogueItem ? false :
                        (catalogueItem.isActive && (catalogueItem.availableAtAll || (catalogueItem.restrictedToLocationIds ?? []).includes(activeLoc?.id ?? '')))
                      if (!isAvailable) return null
                      return (
                        <button key={r.id} onClick={() => {
                          const item = items.find(i => i.id === r.itemId)
                          if (item) setSelectedItem(item)
                        }} className="flex-shrink-0 bg-white border border-gray-200 rounded-2xl px-3 py-2.5 text-left shadow-sm max-w-[150px]">
                          <p className="text-xs font-semibold text-gray-900 truncate">{r.snapshot.displayName}</p>
                          <p className="text-xs text-gray-400 mt-0.5">{r.quantity} {r.snapshot.unitName}</p>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Request history */}
              <div className="flex items-center gap-2 mb-3">
                <Clock size={14} className="text-gray-400" />
                <p className="text-xs text-gray-400 uppercase tracking-wide font-semibold">All Requests</p>
              </div>
              <div className="space-y-2">
                {requests.map(r => (
                  <div key={r.id} className="bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-3">
                    <div className="flex items-start gap-3">
                      <ItemImage imageUrl={r.snapshot.imageUrl} size="w-10 h-10" iconSize={16} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-semibold text-gray-900 truncate">{r.snapshot.displayName}</p>
                          {/* Simple two-step status: Requested or Complete */}
                          {(() => { const { label, colour } = simpleStatusLabel(r.status as string); return (
                            <span className={`text-xs px-2 py-0.5 rounded-full flex-shrink-0 font-semibold border ${r.status === SIMPLE_COMPLETE ? 'bg-gray-100 border-gray-200' : 'bg-blue-50 border-blue-200'} ${colour}`}>{label}</span>
                          ) })()}
                        </div>
                        <p className="text-xs text-gray-500 mt-0.5">{r.quantity} {r.snapshot.unitName} · by {r.submittedByName}</p>
                        <p className="text-xs text-gray-400 mt-0.5">
                          {r.submittedAt?.toDate ? new Date(r.submittedAt.toDate()).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : '—'}
                          {r.isUrgent && <span className="ml-2 text-orange-500">⚡ Urgent</span>}
                        </p>
                        {r.notes && <p className="text-xs text-gray-400 italic mt-0.5">"{r.notes}"</p>}
                      </div>
                    </div>
                  </div>
                ))}
                {requests.length === 0 && (
                  <p className="text-sm text-gray-400 text-center py-16">No requests from this shop yet.</p>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Product selection sheet */}
      {selectedItem && accountId && (
        <WishListProductSheet
          accountId={accountId}
          item={selectedItem}
          attributes={attributes}
          units={units}
          locationId={activeLoc?.id ?? ''}
          onAdd={addToDraft}
          onClose={() => setSelectedItem(null)}
        />
      )}

      {/* Phase 4: Receipt confirmation sheet */}
      {confirmingReceipt.length > 0 && accountId && activeLoc && staff && (
        <ReceiptSheet
          items={confirmingReceipt}
          accountId={accountId}
          locationId={activeLoc.id}
          byId={staff.id}
          byName={staff.name}
          onClose={() => setConfirmingReceipt([])}
          onSaved={async () => {
            setConfirmingReceipt([])
            if (accountId && activeLoc?.id) {
              try {
                const [reqs, rec] = await Promise.all([getShopRequestItems(accountId, activeLoc.id), getRecentRequestItems(accountId, activeLoc.id)])
                setRequests(reqs); setRecent(rec); setRequestsError(null)
              } catch (e: any) {
                setRequestsError(e?.code === 'failed-precondition'
                  ? 'Could not load requests: a required Firestore index is missing. Contact support.'
                  : 'Could not load requests. Please try again.')
              }
            }
          }}
        />
      )}

      {/* Custom request sheet */}
      {showCustom && (
        <WishListCustomSheet
          onAdd={addCustomToDraft}
          onClose={() => setShowCustom(false)}
        />
      )}

      {/* Location picker (manager mode — no active location) */}
      {showLocPicker && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={() => setShowLocPicker(false)}>
          <div className="bg-white rounded-t-3xl w-full max-w-lg p-6 pb-10" onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />
            <h2 className="text-base font-bold text-gray-900 mb-1">Select Location</h2>
            <p className="text-sm text-gray-400 mb-5">Which shop is this request for?</p>
            <div className="space-y-2">
              {allLocations.map(loc => (
                <button key={loc.id} onClick={() => { setManualLoc(loc); setShowLocPicker(false); handleSubmit(loc) }}
                  className="w-full text-left px-4 py-3 rounded-2xl border border-gray-200 bg-white hover:bg-gray-50 font-semibold text-sm text-gray-900">
                  {loc.name}
                </button>
              ))}
              {allLocations.length === 0 && <p className="text-sm text-gray-400 text-center py-4">Loading…</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
