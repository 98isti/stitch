/**
 * ManagementCatalogPage — Management › More › Items
 *
 * Shows category tiles (same layout as Home), scoped to the selected shop.
 * Drill-down: category → subcategories (if any) → items.
 * Tap an item to edit. Add Item pre-fills current category/subcategory.
 * Archive replaces hard delete: sets isArchived=true on the item doc so it
 * disappears from that shop's new sales while preserving all order history.
 */
import { useState } from 'react'
import { ChevronLeft, ChevronRight, Plus, Pencil, Archive, AlertCircle, ArrowLeft, Loader } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { doc, updateDoc, addDoc, collection, serverTimestamp } from 'firebase/firestore'
import { db } from '../lib/firebase'
import { useAuth } from '../context/AuthContext'
import { useLocations } from '../hooks/useLocations'
import { useCategories } from '../hooks/useCategories'
import { useItems } from '../hooks/useItems'
import { useStaff } from '../context/StaffContext'
import type { PriceItem } from '../hooks/useItems'

// ─── Item edit / add form ─────────────────────────────────────────────────────

interface FormState {
  itemName: string
  itemCategoryName: string
  itemSubCategoryName: string
  itemPrice: string
}
const EMPTY_FORM: FormState = { itemName: '', itemCategoryName: '', itemSubCategoryName: '', itemPrice: '' }

interface ItemFormSheetProps {
  form: FormState
  setForm: (f: FormState) => void
  onSave: () => Promise<void>
  onClose: () => void
  saving: boolean
  categoryNames: string[]
  subcategoryNames: string[]
  isEdit: boolean
}

function ItemFormSheet({ form, setForm, onSave, onClose, saving, categoryNames, subcategoryNames, isEdit }: ItemFormSheetProps) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end" onClick={onClose}>
      <div className="w-full bg-white rounded-t-2xl max-h-[90dvh] overflow-y-auto"
        onClick={e => e.stopPropagation()}>
        <div className="px-4 py-4 border-b border-gray-100 flex items-center justify-between">
          <button onClick={onClose} className="text-gray-500 text-sm">Cancel</button>
          <h2 className="font-semibold text-gray-900">{isEdit ? 'Edit Item' : 'Add Item'}</h2>
          <button onClick={onSave} disabled={saving || !form.itemName.trim()}
            className="text-navy font-semibold text-sm disabled:opacity-40">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
        <div className="px-4 py-4 space-y-4">
          <div>
            <label className="text-xs font-medium text-gray-500 uppercase tracking-wide">Item Name</label>
            <input className="mt-1 w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-navy"
              value={form.itemName} onChange={e => setForm({ ...form, itemName: e.target.value })}
              placeholder="e.g. Jacket" autoFocus />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 uppercase tracking-wide">Category</label>
            <select className="mt-1 w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm bg-white focus:outline-none focus:border-navy"
              value={form.itemCategoryName}
              onChange={e => setForm({ ...form, itemCategoryName: e.target.value, itemSubCategoryName: '' })}>
              <option value="">Select category…</option>
              {categoryNames.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 uppercase tracking-wide">Subcategory (optional)</label>
            <input className="mt-1 w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-navy"
              value={form.itemSubCategoryName}
              onChange={e => setForm({ ...form, itemSubCategoryName: e.target.value })}
              placeholder="e.g. Jacket Lining"
              list="subcats-list" />
            <datalist id="subcats-list">
              {subcategoryNames.map(s => <option key={s} value={s} />)}
            </datalist>
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 uppercase tracking-wide">Price ($)</label>
            <input className="mt-1 w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-navy"
              type="number" inputMode="decimal" min="0" step="0.5"
              value={form.itemPrice} onChange={e => setForm({ ...form, itemPrice: e.target.value })}
              placeholder="0.00" />
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Archive confirmation dialog ──────────────────────────────────────────────

function ArchiveConfirmDialog({ item, onConfirm, onCancel, archiving }: {
  item: PriceItem; onConfirm: () => void; onCancel: () => void; archiving: boolean
}) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center px-6">
      <div className="bg-white rounded-2xl p-5 w-full max-w-sm shadow-xl">
        <div className="flex items-center gap-3 mb-3">
          <div className="bg-amber-50 p-2 rounded-full"><AlertCircle size={20} className="text-amber-500" /></div>
          <h3 className="font-semibold text-gray-900">Archive item?</h3>
        </div>
        <p className="text-sm text-gray-600 mb-1">
          <span className="font-medium">{item.itemName}</span> will no longer appear in new sales at this shop.
        </p>
        <p className="text-xs text-gray-400 mb-5">
          Existing orders and receipts are unaffected. This item remains in Firestore with isArchived = true.
        </p>
        <div className="flex gap-2">
          <button onClick={onCancel} className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-600">Cancel</button>
          <button onClick={onConfirm} disabled={archiving}
            className="flex-1 py-2.5 rounded-xl bg-amber-500 text-white text-sm font-semibold disabled:opacity-40">
            {archiving ? 'Archiving…' : 'Archive'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ManagementCatalogPage() {
  const navigate = useNavigate()
  const { accountId } = useAuth()
  const { staff } = useStaff()
  const { locations, loading: locsLoading } = useLocations(accountId)

  // Selected shop
  const [selectedLocId, setSelectedLocId] = useState<string | null>(null)
  const selectedLoc = locations.find(l => l.id === selectedLocId) ?? null

  // Category / subcategory drill-down (mirrors Home)
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
  const [selectedSubcategory, setSelectedSubcategory] = useState<string | null>(null)

  // Items for selected location (useItems excludes isArchived via post-filter in hook)
  const { items, loading: itemsLoading, getItemsForCategory, getSubCategories } = useItems(
    accountId, selectedLocId
  )

  // Categories scoped to selected shop (same as Home/ItemsPage)
  const selectedLocShopType = selectedLoc?.shopType || 'alterations'
  const { categories } = useCategories(accountId, selectedLocShopType, selectedLocId ?? null)

  // Add / edit form
  const [showForm, setShowForm] = useState(false)
  const [editingItem, setEditingItem] = useState<PriceItem | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)

  // Archive
  const [archiveTarget, setArchiveTarget] = useState<PriceItem | null>(null)
  const [archiving, setArchiving] = useState(false)

  // ── derived ────────────────────────────────────────────────────────────────
  // Local wrappers handle '__ungrouped__' sentinel (items with no/empty category)
  function getItemsCat(catName: string): PriceItem[] {
    if (catName === '__ungrouped__') return items.filter(i => !i.itemCategoryName || i.itemCategoryName === '')
    return getItemsForCategory(catName)
  }
  function getSubCats(catName: string): string[] {
    if (catName === '__ungrouped__') {
      const subs = getItemsCat('__ungrouped__').map(i => i.itemSubCategoryName).filter((s): s is string => !!s && s !== '')
      return [...new Set(subs)].sort()
    }
    return getSubCategories(catName)
  }

  const categoryItems = selectedCategory ? getItemsCat(selectedCategory) : []
  const subCategories = selectedCategory ? getSubCats(selectedCategory) : []
  // Auto-skip subcategory screen only when ALL items have that subcategory.
  // If any item has no subcategory, show the subcategory selector so they're reachable.
  const hasUnassignedInCat = categoryItems.some(i => !i.itemSubCategoryName || i.itemSubCategoryName === '')
  const effectiveSub = (!hasUnassignedInCat && subCategories.length === 1) ? subCategories[0] : selectedSubcategory
  const visibleItems = categoryItems.filter(i =>
    !effectiveSub || effectiveSub === '__all__' || i.itemSubCategoryName === effectiveSub
  )

  // Items with no category — always reachable via "(Ungrouped)"
  const ungroupedItems = items.filter(i => !i.itemCategoryName || i.itemCategoryName === '')

  // All subcategory names across all items (for datalist)
  const allSubcatNames = [...new Set(items.map(i => i.itemSubCategoryName).filter(Boolean) as string[])].sort()

  // ── handlers ───────────────────────────────────────────────────────────────
  function openAdd() {
    setEditingItem(null)
    setForm({
      itemName: '',
      // Guard: sentinels must never land in itemCategoryName
      itemCategoryName: (selectedCategory && selectedCategory !== '__ungrouped__') ? selectedCategory : '',
      // Guard: neither __all__ nor __ungrouped__ should land in itemSubCategoryName
      // Guard all UI-only sentinels — never persist to Firestore
      itemSubCategoryName: (effectiveSub && !['__all__','__none__','__ungrouped__'].includes(effectiveSub)) ? effectiveSub : '',
      itemPrice: '',
    })
    setShowForm(true)
  }

  function openEdit(item: PriceItem) {
    setEditingItem(item)
    setForm({
      itemName: item.itemName,
      itemCategoryName: item.itemCategoryName,
      itemSubCategoryName: item.itemSubCategoryName ?? '',
      itemPrice: String(item.itemPrice),
    })
    setShowForm(true)
  }

  async function handleSave() {
    if (!accountId || !form.itemName.trim()) return
    setSaving(true)
    try {
      const data = {
        itemName: form.itemName.trim(),
        itemCategoryName: form.itemCategoryName,
        // Normalize all UI-only sentinels — never persist to Firestore
        itemSubCategoryName: (form.itemSubCategoryName && !['__all__','__none__','__ungrouped__'].includes(form.itemSubCategoryName))
          ? form.itemSubCategoryName : null,
        itemPrice: parseFloat(form.itemPrice) || 0,
        ...(selectedLocId ? { locationId: selectedLocId } : {}),
      }
      if (editingItem) {
        await updateDoc(doc(db, 'accounts', accountId, 'items', editingItem.id),
          { ...data, updatedAt: serverTimestamp() })
      } else {
        await addDoc(collection(db, 'accounts', accountId, 'items'),
          { ...data, createdAt: serverTimestamp() })
      }
      setShowForm(false)
    } finally { setSaving(false) }
  }

  async function handleArchive() {
    if (!accountId || !archiveTarget) return
    setArchiving(true)
    try {
      await updateDoc(doc(db, 'accounts', accountId, 'items', archiveTarget.id), {
        isArchived: true,
        archivedAt: serverTimestamp(),
        archivedBy: staff?.name ?? 'unknown',
        archivedAtLocation: selectedLocId ?? null,
      })
      setArchiveTarget(null)
    } finally { setArchiving(false) }
  }

  function handleBack() {
    if (selectedSubcategory) { setSelectedSubcategory(null); return }
    if (selectedCategory !== null) { setSelectedCategory(null); return }
    // At the shop's category grid: clear selected shop → return to shop list
    if (selectedLocId) { setSelectedLocId(null); setSelectedCategory(null); setSelectedSubcategory(null); return }
    navigate(-1)
  }

  // ── header label ──────────────────────────────────────────────────────────
  const headerTitle = selectedSubcategory || effectiveSub
    ? `${selectedCategory} › ${effectiveSub}`
    : selectedCategory
    ? selectedCategory
    : selectedLoc ? selectedLoc.name : 'Items'

  // ── render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between shrink-0">
        <button onClick={handleBack} className="flex items-center gap-1 text-navy text-sm font-medium min-w-[60px]">
          {selectedCategory || selectedSubcategory ? <ArrowLeft size={18} /> : <ChevronLeft size={18} />}
          {selectedCategory ? (selectedSubcategory ? selectedCategory : 'Categories') : selectedLocId ? 'Shops' : 'More'}
        </button>
        <h1 className="font-bold text-gray-900 text-sm truncate max-w-[180px]">{headerTitle}</h1>
        <button onClick={openAdd} className="flex items-center gap-1 text-navy text-sm font-medium min-w-[60px] justify-end">
          <Plus size={16} /> Add
        </button>
      </div>

      {/* Shop picker — shown when no location selected */}
      {!selectedLocId && (
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {locsLoading ? (
            <div className="flex justify-center py-12"><Loader size={20} className="animate-spin text-gray-400" /></div>
          ) : (
            <>
              <p className="text-xs text-gray-400 mb-3 font-medium uppercase tracking-wide">Select a shop</p>
              <div className="space-y-2">
                {locations.map(loc => (
                  <button key={loc.id} onClick={() => setSelectedLocId(loc.id)}
                    className="w-full flex items-center justify-between px-4 py-3 bg-white rounded-xl border border-gray-200 hover:border-navy active:scale-[0.98] transition-all">
                    <span className="font-medium text-gray-900">{loc.name}</span>
                    <ChevronRight size={16} className="text-gray-400" />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Category tiles — mirrors Home, shown when no category selected */}
      {selectedLocId && !selectedCategory && (
        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-gray-400 font-medium uppercase tracking-wide">{selectedLoc?.name}</p>
            <button onClick={() => { setSelectedLocId(null); setSelectedCategory(null); setSelectedSubcategory(null) }}
              className="text-xs text-gray-400 hover:text-navy">Change shop</button>
          </div>
          {itemsLoading ? (
            <div className="flex justify-center py-12"><Loader size={20} className="animate-spin text-gray-400" /></div>
          ) : (
            <>
              {/* Category tiles — same 3-col grid as Home */}
              <div className="grid grid-cols-3 gap-2 mb-4">
                {categories.map(cat => {
                  const count = getItemsForCategory(cat.categoryName).length
                  return (
                    <button key={cat.id} onClick={() => setSelectedCategory(cat.categoryName)}
                      className="flex flex-col items-center justify-center rounded-2xl bg-white border border-gray-200 text-gray-800 hover:bg-navy hover:text-white hover:border-navy active:scale-95 transition-all shadow-sm min-h-[80px] px-2 text-center">
                      <span className="font-semibold text-sm leading-tight">{cat.categoryName}</span>
                      <span className="text-xs opacity-60 mt-0.5">{count} item{count !== 1 ? 's' : ''}</span>
                    </button>
                  )
                })}
              </div>

              {/* Ungrouped items tile */}
              {ungroupedItems.length > 0 && (
                <button onClick={() => setSelectedCategory('__ungrouped__')}
                  className="w-full flex items-center justify-between px-4 py-3 bg-white rounded-xl border border-gray-200 hover:border-navy active:scale-[0.98] transition-all mb-4">
                  <span className="text-sm text-gray-600 font-medium">Ungrouped items ({ungroupedItems.length})</span>
                  <ChevronRight size={16} className="text-gray-400" />
                </button>
              )}

              {categories.length === 0 && ungroupedItems.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-10">No items for this shop yet.</p>
              )}
            </>
          )}
        </div>
      )}

      {/* Subcategory list — shown when category selected but no subcategory yet */}
      {selectedLocId && selectedCategory !== null && subCategories.length > 1 && !selectedSubcategory && (
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
          {/* All items in category */}
          <button onClick={() => setSelectedSubcategory('__all__')}
            className="w-full flex items-center justify-between px-4 py-3 bg-white rounded-xl border border-gray-200 hover:border-navy active:scale-[0.98] transition-all">
            <span className="text-sm font-medium text-gray-900">All in {selectedCategory} ({categoryItems.length})</span>
            <ChevronRight size={16} className="text-gray-400" />
          </button>
          {subCategories.map(sub => {
            const subItems = categoryItems.filter(i => i.itemSubCategoryName === sub)
            return (
              <button key={sub} onClick={() => setSelectedSubcategory(sub)}
                className="w-full flex items-center justify-between px-4 py-3 bg-white rounded-xl border border-gray-200 hover:border-navy active:scale-[0.98] transition-all">
                <span className="text-sm font-medium text-gray-900">{sub}</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-gray-400">{subItems.length}</span>
                  <ChevronRight size={16} className="text-gray-400" />
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* Items list — shown when at the item level */}
      {selectedLocId && selectedCategory !== null && (subCategories.length <= 1 || selectedSubcategory) && (
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {(selectedSubcategory === '__all__' ? categoryItems : visibleItems).length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-10">No items here yet. Tap Add to create one.</p>
          ) : (
            (selectedSubcategory === '__all__' ? categoryItems : visibleItems).map(item => (
              <div key={item.id} className="bg-white rounded-xl border border-gray-200 px-4 py-3 flex items-center justify-between">
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-gray-900 text-sm truncate">{item.itemName}</p>
                  {item.itemSubCategoryName && (
                    <p className="text-xs text-gray-400">{item.itemSubCategoryName}</p>
                  )}
                  <p className="text-sm font-semibold text-navy mt-0.5">${item.itemPrice.toFixed(2)}</p>
                </div>
                <div className="flex items-center gap-1 ml-3 shrink-0">
                  <button onClick={() => openEdit(item)}
                    className="p-2 text-gray-400 hover:text-navy rounded-lg hover:bg-gray-50 active:scale-95 transition-all">
                    <Pencil size={15} />
                  </button>
                  <button onClick={() => setArchiveTarget(item)}
                    className="p-2 text-gray-400 hover:text-amber-500 rounded-lg hover:bg-amber-50 active:scale-95 transition-all">
                    <Archive size={15} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Item add/edit form sheet */}
      {showForm && (
        <ItemFormSheet
          form={form} setForm={setForm}
          onSave={handleSave} onClose={() => setShowForm(false)}
          saving={saving}
          categoryNames={categories.map(c => c.categoryName)}
          subcategoryNames={allSubcatNames}
          isEdit={!!editingItem}
        />
      )}

      {/* Archive confirmation */}
      {archiveTarget && (
        <ArchiveConfirmDialog
          item={archiveTarget}
          onConfirm={handleArchive}
          onCancel={() => setArchiveTarget(null)}
          archiving={archiving}
        />
      )}
    </div>
  )
}
