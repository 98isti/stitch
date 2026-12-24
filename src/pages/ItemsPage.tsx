/**
 * ItemsPage — POS More › Items
 *
 * Catalogue editor scoped to the POS active shop.
 * Mirrors Home's category tiles, subcategory drill-down and item ordering.
 * Honours /items?category=X deep-links from the Categories page.
 *
 * Archive replaces hard delete: sets isArchived=true so the item vanishes
 * from new sales (picker, search, quick items) while preserving all history.
 *
 * Access semantics: same as before — all authenticated staff can view and edit
 * items for their active shop. No permission expansion.
 */
import { useState } from 'react'
import { doc, updateDoc, addDoc, collection, serverTimestamp } from 'firebase/firestore'
import { db } from '../lib/firebase'
import { useAuth } from '../context/AuthContext'
import { useLocations } from '../hooks/useLocations'
import { useCategories } from '../hooks/useCategories'
import { useItems } from '../hooks/useItems'
import { useStaff } from '../context/StaffContext'
import { Plus, Pencil, Archive, AlertCircle, ArrowLeft, ChevronLeft, ChevronRight, Loader } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { PriceItem } from '../hooks/useItems'

// ─── Item form ────────────────────────────────────────────────────────────────

interface FormState {
  itemName: string
  itemCategoryName: string
  itemSubCategoryName: string
  itemPrice: string
}

function ItemFormSheet({ form, setForm, onSave, onClose, saving, categoryNames, subcategoryNames, isEdit }: {
  form: FormState
  setForm: (f: FormState) => void
  onSave: () => Promise<void>
  onClose: () => void
  saving: boolean
  categoryNames: string[]
  subcategoryNames: string[]
  isEdit: boolean
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/30" />
      <div className="relative z-10 w-full bg-white rounded-t-2xl max-h-[90dvh] overflow-y-auto"
        onClick={e => e.stopPropagation()}>
        <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mt-3 mb-1" />
        <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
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
              value={form.itemPrice}
              onChange={e => setForm({ ...form, itemPrice: e.target.value })}
              placeholder="0.00" />
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Archive confirmation ─────────────────────────────────────────────────────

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
          Existing orders and receipts are unaffected. The item is preserved in Firestore with isArchived = true.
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

export default function ItemsPage() {
  const navigate = useNavigate()
  const { accountId } = useAuth()
  const { staff } = useStaff()
  const [searchParams] = useSearchParams()

  // Active shop from POS context (same as Home)
  const { activeLocation } = useLocations(accountId)
  const locationShopType = activeLocation?.shopType || 'alterations'

  // Categories + items scoped to active shop — same hooks as Home/POSPage
  const { categories, loading: catsLoading } = useCategories(accountId, locationShopType, activeLocation?.id ?? null)
  const { items, loading: itemsLoading } = useItems(accountId, activeLocation?.id ?? null, locationShopType)

  // Deep-link: /items?category=Jacket pre-selects that category
  const initCat = searchParams.get('category')

  // Drill-down state
  const [selectedCategory, setSelectedCategory] = useState<string | null>(initCat ?? null)
  const [selectedSubcategory, setSelectedSubcategory] = useState<string | null>(null)

  // Form + archive state
  const [showForm, setShowForm] = useState(false)
  const [editingItem, setEditingItem] = useState<PriceItem | null>(null)
  const [form, setForm] = useState<FormState>({ itemName: '', itemCategoryName: '', itemSubCategoryName: '', itemPrice: '' })
  const [saving, setSaving] = useState(false)
  const [archiveTarget, setArchiveTarget] = useState<PriceItem | null>(null)
  const [archiving, setArchiving] = useState(false)

  // ── Derived ────────────────────────────────────────────────────────────────
  // Items per category (from hook, already excludes isArchived)
  function getItemsForCategory(catName: string): PriceItem[] {
    if (catName === '__ungrouped__') return items.filter(i => !i.itemCategoryName || i.itemCategoryName === '')
    return items.filter(i => i.itemCategoryName === catName)
  }
  function getSubCategories(catName: string): string[] {
    const subs = getItemsForCategory(catName)
      .map(i => i.itemSubCategoryName)
      .filter((s): s is string => !!s && s !== '')
    return [...new Set(subs)].sort()
  }

  const catItems = selectedCategory !== null ? getItemsForCategory(selectedCategory) : []
  const subCategories = selectedCategory !== null ? getSubCategories(selectedCategory) : []
  // Skip subcategory screen when only one subcategory exists
  // Auto-skip subcategory screen only when ALL items have that subcategory.
  // If any item has no subcategory, show the subcategory selector so they're reachable.
  const hasUnassignedInCat = catItems.some(i => !i.itemSubCategoryName || i.itemSubCategoryName === '')
  const effectiveSub = (!hasUnassignedInCat && subCategories.length === 1) ? subCategories[0] : selectedSubcategory

  // Items visible at current drill-down level
  // '__all__' sentinel = show all items in category regardless of subcategory
  const visibleItems = catItems.filter(i =>
    !effectiveSub || effectiveSub === '__all__' || i.itemSubCategoryName === effectiveSub
  )

  // Ungrouped = items with no itemCategoryName (or empty string)
  const ungroupedItems = items.filter(i => !i.itemCategoryName || i.itemCategoryName === '')

  // All subcategory names for datalist
  const allSubcatNames = [...new Set(items.map(i => i.itemSubCategoryName).filter((s): s is string => !!s && s !== ''))].sort()

  const loading = catsLoading || itemsLoading

  // ── Handlers ───────────────────────────────────────────────────────────────
  function openAdd() {
    setEditingItem(null)
    setForm({
      itemName: '',
      itemCategoryName: selectedCategory !== null && selectedCategory !== '__ungrouped__' ? selectedCategory : '',
      // Guard: never use '__all__' or '__ungrouped__' sentinel as subcategory value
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
      itemCategoryName: item.itemCategoryName ?? '',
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
        itemCategoryName: form.itemCategoryName || '',
        // Guard: never save sentinel values as subcategory
        // Normalize all UI-only sentinels to null before writing to Firestore
        itemSubCategoryName: (form.itemSubCategoryName && !['__all__','__none__','__ungrouped__'].includes(form.itemSubCategoryName))
          ? form.itemSubCategoryName
          : null,
        itemPrice: parseFloat(form.itemPrice) || 0,
        ...(activeLocation?.id ? { locationId: activeLocation.id } : {}),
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
        archivedAtLocation: activeLocation?.id ?? null,
      })
      setArchiveTarget(null)
    } finally { setArchiving(false) }
  }

  function handleBack() {
    if (selectedSubcategory) { setSelectedSubcategory(null); return }
    if (selectedCategory !== null) { setSelectedCategory(null); return }
    navigate('/categories')
  }

  // ── Header ─────────────────────────────────────────────────────────────────
  const headerTitle =
    effectiveSub && effectiveSub !== '__all__'
      ? `${selectedCategory} › ${effectiveSub}`
      : selectedCategory !== null
        ? (selectedCategory === '__ungrouped__' ? 'Ungrouped' : selectedCategory)
        : activeLocation?.name ?? 'Items'

  const backLabel =
    selectedSubcategory ? (selectedCategory === '__ungrouped__' ? 'Ungrouped' : (selectedCategory ?? 'Items'))
    : selectedCategory !== null ? 'Categories'
    : 'More'

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between shrink-0">
        <button onClick={handleBack}
          className="flex items-center gap-1 text-navy text-sm font-medium min-w-[60px]">
          {selectedCategory !== null ? <ArrowLeft size={18} /> : <ChevronLeft size={18} />}
          {backLabel}
        </button>
        <h1 className="font-bold text-gray-900 text-sm truncate max-w-[180px]">{headerTitle}</h1>
        <button onClick={openAdd}
          className="flex items-center gap-1 text-navy text-sm font-medium min-w-[60px] justify-end">
          <Plus size={16} /> Add
        </button>
      </div>

      {/* Category tiles — shown when no category selected */}
      {selectedCategory === null && (
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {loading ? (
            <div className="flex justify-center py-12"><Loader size={20} className="animate-spin text-gray-400" /></div>
          ) : (
            <>
              {/* 3-col category grid — same layout as Home */}
              <div className="grid grid-cols-3 gap-2 mb-4">
                {categories.map(cat => {
                  const count = getItemsForCategory(cat.categoryName).length
                  return (
                    <button key={cat.id}
                      onClick={() => { setSelectedCategory(cat.categoryName); setSelectedSubcategory(null) }}
                      className="flex flex-col items-center justify-center rounded-2xl bg-white border border-gray-200 text-gray-800 hover:bg-navy hover:text-white hover:border-navy active:scale-95 transition-all shadow-sm min-h-[80px] px-2 text-center">
                      <span className="font-semibold text-sm leading-tight">{cat.categoryName}</span>
                      <span className="text-xs opacity-60 mt-0.5">{count} item{count !== 1 ? 's' : ''}</span>
                    </button>
                  )
                })}
              </div>

              {/* Ungrouped tile — only if items with no category exist */}
              {ungroupedItems.length > 0 && (
                <button onClick={() => { setSelectedCategory('__ungrouped__'); setSelectedSubcategory(null) }}
                  className="w-full flex items-center justify-between px-4 py-3 bg-white rounded-xl border border-gray-200 hover:border-navy active:scale-[0.98] transition-all mb-4">
                  <span className="text-sm text-gray-600 font-medium">Ungrouped ({ungroupedItems.length})</span>
                  <ChevronRight size={16} className="text-gray-400" />
                </button>
              )}

              {categories.length === 0 && ungroupedItems.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-10">
                  {activeLocation ? `No items for ${activeLocation.name} yet.` : 'No items yet.'}
                </p>
              )}
            </>
          )}
        </div>
      )}

      {/* Subcategory list — shown when category selected and >1 subcategory */}
      {selectedCategory !== null && subCategories.length > 1 && !selectedSubcategory && (
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
          <button onClick={() => setSelectedSubcategory('__all__')}
            className="w-full flex items-center justify-between px-4 py-3 bg-white rounded-xl border border-gray-200 hover:border-navy active:scale-[0.98] transition-all">
            <span className="text-sm font-medium text-gray-900">
              All in {selectedCategory === '__ungrouped__' ? 'Ungrouped' : selectedCategory} ({catItems.length})
            </span>
            <ChevronRight size={16} className="text-gray-400" />
          </button>
          {subCategories.map(sub => {
            const subItems = catItems.filter(i => i.itemSubCategoryName === sub)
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
          {/* Items with no subcategory in this category */}
          {(() => {
            const noSubItems = catItems.filter(i => !i.itemSubCategoryName || i.itemSubCategoryName === '')
            return noSubItems.length > 0 ? (
              <button onClick={() => setSelectedSubcategory('__none__')}
                className="w-full flex items-center justify-between px-4 py-3 bg-white rounded-xl border border-gray-200 hover:border-navy active:scale-[0.98] transition-all">
                <span className="text-sm font-medium text-gray-500">No subcategory ({noSubItems.length})</span>
                <ChevronRight size={16} className="text-gray-400" />
              </button>
            ) : null
          })()}
        </div>
      )}

      {/* Items list — shown at leaf level */}
      {selectedCategory !== null && (subCategories.length <= 1 || selectedSubcategory !== null) && (
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {(() => {
            const displayItems = selectedSubcategory === '__none__'
              ? catItems.filter(i => !i.itemSubCategoryName || i.itemSubCategoryName === '')
              : visibleItems
            if (displayItems.length === 0) return (
              <p className="text-sm text-gray-400 text-center py-10">No items here yet. Tap Add to create one.</p>
            )
            return displayItems.map(item => (
              <div key={item.id} className="bg-white rounded-xl border border-gray-200 px-4 py-3 flex items-center justify-between">
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-sm text-gray-900 truncate">{item.itemName}</p>
                  {item.itemSubCategoryName && (
                    <p className="text-xs text-gray-400">{item.itemSubCategoryName}</p>
                  )}
                  <p className="text-sm font-bold text-navy mt-0.5">${item.itemPrice.toFixed(2)}</p>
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
          })()}
        </div>
      )}

      {/* Item add/edit form */}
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
