import { useState, useEffect, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import {
  getItem, saveItem, duplicateItem, getCategories, getSubcategories,
  getAttributes, getUnits, getVariants, uploadSupplyImage, deleteSupplyImage,
  enforceVariantLocationRestrictions,
} from '../lib/supply'
import type { SupplyItem, SupplyCategory, SupplySubcategory, SupplyAttribute, SupplyUnit, SupplyVariant } from '../types/supply'
import SupplyVariationBuilderSheet from '../components/SupplyVariationBuilderSheet'
import {
  Camera, Package, ToggleLeft, ToggleRight,
  Copy, AlertCircle, Check,
} from 'lucide-react'

const LOCATION_STUB = [
  { id: 'bondi', name: 'Bondi Junction' },
  { id: 'eastgardens', name: 'Eastgardens' },
  { id: 'warringah', name: 'Warringah' },
  { id: 'stives', name: 'St Ives' },
  { id: 'carlingford', name: 'Carlingford' },
  { id: 'menai', name: 'Menai' },
  { id: 'chatswood', name: 'Chatswood' },
]

export default function SupplyItemPage() {
  const navigate = useNavigate()
  const { id } = useParams<{ id: string }>()
  const { accountId } = useAuth()
  const fileRef = useRef<HTMLInputElement>(null)
  const isNew = id === 'new'

  const [loading, setLoading] = useState(!isNew)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [showBuilder, setShowBuilder] = useState(false)
  const [variants, setVariants] = useState<SupplyVariant[]>([])

  const [categories, setCategories] = useState<SupplyCategory[]>([])
  const [subcategories, setSubcategories] = useState<SupplySubcategory[]>([])
  const [attributes, setAttributes] = useState<SupplyAttribute[]>([])
  const [units, setUnits] = useState<SupplyUnit[]>([])

  const emptyForm = (): Partial<SupplyItem> => ({
    name: '', description: '', categoryId: '', subCategoryId: '',
    imageUrl: '', imageStoragePath: '',
    attributeIds: [], attributeConfigs: {},
    unitId: '', packSize: undefined,
    availableAtAll: true, restrictedToLocationIds: [],
    isActive: true, sortOrder: 0,
  })

  const [form, setForm] = useState<Partial<SupplyItem>>(emptyForm())
  const [origImagePath, setOrigImagePath] = useState<string>('')

  async function loadData() {
    if (!accountId) return
    const [cats, subs, attrs, uns] = await Promise.all([
      getCategories(accountId), getSubcategories(accountId),
      getAttributes(accountId), getUnits(accountId),
    ])
    setCategories(cats); setSubcategories(subs); setAttributes(attrs); setUnits(uns)

    if (!isNew && id) {
      const item = await getItem(accountId, id)
      if (item) {
        setForm(item)
        setOrigImagePath(item.imageStoragePath ?? '')
        setVariants(await getVariants(accountId, id))
      }
    }
  }

  useEffect(() => { loadData().finally(() => setLoading(false)) }, [accountId, id])

  async function handleImageUpload(file: File) {
    if (!accountId) return
    setUploading(true)
    try {
      if (origImagePath) await deleteSupplyImage(origImagePath)
      const { url, path } = await uploadSupplyImage(accountId, id === 'new' ? 'new-' + Date.now() : id!, file)
      setForm(f => ({ ...f, imageUrl: url, imageStoragePath: path }))
      setOrigImagePath(path)
    } catch (e) { console.error(e) }
    setUploading(false)
  }

  async function handleSave() {
    if (!accountId || !form.name?.trim() || !form.unitId) return
    setSaving(true)
    try {
      const savedId = await saveItem(accountId, { ...form, name: form.name!.trim() }, isNew ? undefined : id)
      await enforceVariantLocationRestrictions(accountId, savedId, form)
      navigate(`/mgmt-supply/items/${savedId}`)
    } catch (e) { console.error(e) }
    setSaving(false)
  }

  async function handleDuplicate() {
    if (!accountId || !id || isNew) return
    const newId = await duplicateItem(accountId, id)
    navigate(`/mgmt-supply/items/${newId}`)
  }

  function toggleAttr(attrId: string) {
    setForm(f => {
      const ids = f.attributeIds ?? []
      const configs = { ...(f.attributeConfigs ?? {}) }
      if (ids.includes(attrId)) {
        delete configs[attrId]
        return { ...f, attributeIds: ids.filter(a => a !== attrId), attributeConfigs: configs }
      } else {
        const attr = attributes.find(a => a.id === attrId)
        configs[attrId] = { isRequired: attr?.isRequired ?? false, sortOrder: ids.length }
        return { ...f, attributeIds: [...ids, attrId], attributeConfigs: configs }
      }
    })
  }

  function toggleLocation(locationId: string) {
    setForm(f => {
      const ids = f.restrictedToLocationIds ?? []
      return { ...f, restrictedToLocationIds: ids.includes(locationId) ? ids.filter(l => l !== locationId) : [...ids, locationId] }
    })
  }

  const subCatsForCategory = subcategories.filter(s => s.categoryId === form.categoryId && s.isActive)
  const activeAttributes = attributes.filter(a => a.isActive)
  const activeUnits = units.filter(u => u.isActive)
  const canSave = !!(form.name?.trim() && form.unitId)

  if (loading) return <div className="flex items-center justify-center h-screen text-sm text-gray-400">Loading…</div>

  return (
    <div className="min-h-screen bg-gray-50 pb-24">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-5 pt-14 pb-4">
        <div className="flex items-center justify-between">
          <button onClick={() => navigate('/mgmt-supply/items')} className="text-sm text-navy">← Products</button>
          <div className="flex items-center gap-2">
            {!isNew && (
              <button onClick={handleDuplicate} className="p-2 rounded-xl bg-gray-100 hover:bg-gray-200 transition" title="Duplicate">
                <Copy size={16} className="text-gray-600" />
              </button>
            )}
          </div>
        </div>
        <h1 className="text-xl font-bold text-gray-900 mt-3">{isNew ? 'New Product' : form.name || 'Edit Product'}</h1>
      </div>

      <div className="px-5 py-5 space-y-5">
        {/* Image */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
          <label className="text-xs text-gray-500 uppercase tracking-wide mb-3 block">Product Image</label>
          <div className="flex items-center gap-4">
            <div className="w-20 h-20 rounded-xl border border-gray-200 overflow-hidden flex items-center justify-center bg-gray-50 flex-shrink-0">
              {form.imageUrl
                ? <img src={form.imageUrl} className="w-full h-full object-cover" />
                : <Package size={28} className="text-gray-200" />}
            </div>
            <div>
              <button onClick={() => fileRef.current?.click()}
                className="flex items-center gap-2 bg-gray-100 hover:bg-gray-200 text-gray-700 px-4 py-2 rounded-xl text-sm font-semibold transition disabled:opacity-40"
                disabled={uploading}>
                <Camera size={15} />{uploading ? 'Uploading…' : form.imageUrl ? 'Replace image' : 'Upload image'}
              </button>
              {form.imageUrl && (
                <button onClick={() => setForm(f => ({ ...f, imageUrl: '', imageStoragePath: '' }))}
                  className="text-xs text-red-400 mt-1.5 block">Remove image</button>
              )}
              <p className="text-xs text-gray-400 mt-1">JPG/PNG, compressed automatically</p>
            </div>
          </div>
          <input ref={fileRef} type="file" accept="image/*" className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) handleImageUpload(f) }} />
        </div>

        {/* Basic info */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 space-y-4">
          <label className="text-xs text-gray-500 uppercase tracking-wide block">Product Details</label>

          <div>
            <label className="text-xs text-gray-500 mb-1 block">Name *</label>
            <input value={form.name ?? ''} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              placeholder="e.g. DB×1 Machine Needles"
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
          </div>

          <div>
            <label className="text-xs text-gray-500 mb-1 block">Description (optional)</label>
            <textarea value={form.description ?? ''} onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              placeholder="Brief description of this product"
              rows={2}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20 resize-none" />
          </div>

          <div>
            <label className="text-xs text-gray-500 mb-1 block">Category</label>
            <select value={form.categoryId ?? ''} onChange={e => setForm(f => ({ ...f, categoryId: e.target.value, subCategoryId: '' }))}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20 bg-white">
              <option value="">— No category —</option>
              {categories.filter(c => c.isActive).map(c => <option key={c.id} value={c.id}>{c.iconEmoji} {c.name}</option>)}
            </select>
          </div>

          {subCatsForCategory.length > 0 && (
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Subcategory (optional)</label>
              <select value={form.subCategoryId ?? ''} onChange={e => setForm(f => ({ ...f, subCategoryId: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20 bg-white">
                <option value="">— None —</option>
                {subCatsForCategory.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Quantity Unit *</label>
              <select value={form.unitId ?? ''} onChange={e => setForm(f => ({ ...f, unitId: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20 bg-white">
                <option value="">— Select —</option>
                {activeUnits.map(u => <option key={u.id} value={u.id}>{u.name}{u.abbreviation ? ` (${u.abbreviation})` : ''}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Pack size (optional)</label>
              <input type="number" min="1" value={form.packSize ?? ''} onChange={e => setForm(f => ({ ...f, packSize: e.target.value ? parseInt(e.target.value) : undefined }))}
                placeholder="e.g. 10"
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
            </div>
          </div>
        </div>

        {/* Attributes */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
          <label className="text-xs text-gray-500 uppercase tracking-wide mb-3 block">Attributes</label>
          <p className="text-xs text-gray-400 mb-3">Select which attributes apply to this product. These define what variations are possible.</p>
          {activeAttributes.length === 0 ? (
            <p className="text-xs text-gray-400">No attributes configured. <button onClick={() => navigate('/mgmt-supply/attributes')} className="text-navy underline">Add attributes →</button></p>
          ) : (
            <div className="space-y-2">
              {activeAttributes.map(attr => {
                const isSelected = (form.attributeIds ?? []).includes(attr.id)
                const config = form.attributeConfigs?.[attr.id]
                return (
                  <div key={attr.id} className={`border rounded-xl p-3 ${isSelected ? 'border-navy bg-blue-50' : 'border-gray-200'}`}>
                    <div className="flex items-center gap-3">
                      <input type="checkbox" checked={isSelected} onChange={() => toggleAttr(attr.id)}
                        className="rounded" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-gray-900">{attr.name}</p>
                        <p className="text-xs text-gray-400">{attr.inputType}{attr.unit ? ` · ${attr.unit}` : ''}{attr.options?.length ? ` · ${attr.options.filter(o => o.isActive).length} options` : ''}</p>
                      </div>
                      {isSelected && (
                        <div className="flex items-center gap-2 text-xs">
                          <label className="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" checked={config?.isRequired ?? attr.isRequired}
                              onChange={() => setForm(f => ({
                                ...f,
                                attributeConfigs: {
                                  ...f.attributeConfigs,
                                  [attr.id]: { ...(f.attributeConfigs?.[attr.id] ?? { sortOrder: 0 }), isRequired: !(config?.isRequired ?? attr.isRequired) }
                                }
                              }))} className="rounded" />
                            Required
                          </label>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Location availability */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
          <label className="text-xs text-gray-500 uppercase tracking-wide mb-3 block">Location Availability</label>
          <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl mb-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">Available at all locations</p>
              <p className="text-xs text-gray-400">Turn off to restrict to specific locations</p>
            </div>
            <button onClick={() => setForm(f => ({ ...f, availableAtAll: !f.availableAtAll, restrictedToLocationIds: [] }))}>
              {form.availableAtAll ? <ToggleRight size={28} className="text-navy" /> : <ToggleLeft size={28} className="text-gray-300" />}
            </button>
          </div>
          {!form.availableAtAll && (
            <div className="space-y-2">
              <p className="text-xs text-gray-500">Select which locations can see this product:</p>
              {LOCATION_STUB.map(loc => {
                const selected = (form.restrictedToLocationIds ?? []).includes(loc.id)
                return (
                  <label key={loc.id} className={`flex items-center gap-3 p-3 border rounded-xl cursor-pointer ${selected ? 'border-navy bg-blue-50' : 'border-gray-200'}`}>
                    <input type="checkbox" checked={selected} onChange={() => toggleLocation(loc.id)} className="rounded" />
                    <span className="text-sm text-gray-900">{loc.name}</span>
                  </label>
                )
              })}
              {(form.restrictedToLocationIds?.length ?? 0) === 0 && (
                <div className="flex items-center gap-2 text-xs text-orange-500 p-2">
                  <AlertCircle size={14} /> No locations selected — product will be hidden everywhere.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Active status */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold text-gray-900">Active</p>
            <p className="text-xs text-gray-400">Inactive products are hidden from staff</p>
          </div>
          <button onClick={() => setForm(f => ({ ...f, isActive: !f.isActive }))}>
            {form.isActive ? <ToggleRight size={28} className="text-green-500" /> : <ToggleLeft size={28} className="text-gray-300" />}
          </button>
        </div>

        {/* Variations section (only for existing items) */}
        {!isNew && (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <label className="text-xs text-gray-500 uppercase tracking-wide block">Variations</label>
                <p className="text-xs text-gray-400 mt-0.5">{variants.length} variation{variants.length !== 1 ? 's' : ''} · {variants.filter(v => v.isActive).length} active</p>
              </div>
              {(form.attributeIds?.length ?? 0) > 0 && (
                <button onClick={() => setShowBuilder(true)}
                  className="bg-navy text-white px-3 py-2 rounded-xl text-sm font-semibold">
                  Manage
                </button>
              )}
            </div>
            {(form.attributeIds?.length ?? 0) === 0 ? (
              <p className="text-xs text-gray-400">Select attributes above to enable variations.</p>
            ) : (
              <div className="space-y-2">
                {variants.slice(0, 5).map(v => (
                  <div key={v.id} className="flex items-center gap-3 py-1.5 border-b border-gray-100 last:border-0">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-gray-900 truncate">{v.displayName}</p>
                      {v.sku && <p className="text-xs text-gray-400">{v.sku}</p>}
                    </div>
                    {!v.isActive && <span className="text-xs bg-gray-100 text-gray-400 px-2 py-0.5 rounded-full flex-shrink-0">Inactive</span>}
                  </div>
                ))}
                {variants.length > 5 && (
                  <button onClick={() => setShowBuilder(true)} className="text-xs text-navy w-full text-center pt-1">
                    + {variants.length - 5} more — tap to view all
                  </button>
                )}
                {variants.length === 0 && (
                  <p className="text-xs text-gray-400">No variations yet. Tap Manage to create them.</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Save bar */}
      <div className="fixed bottom-0 inset-x-0 bg-white border-t border-gray-200 px-5 py-4">
        <button onClick={handleSave} disabled={!canSave || saving}
          className="w-full bg-navy text-white py-3.5 rounded-xl font-semibold text-sm disabled:opacity-40 flex items-center justify-center gap-2">
          {saving ? 'Saving…' : <><Check size={16} /> {isNew ? 'Create Product' : 'Save Changes'}</>}
        </button>
      </div>

      {/* Variation builder */}
      {showBuilder && id && accountId && (
        <SupplyVariationBuilderSheet
          accountId={accountId}
          itemId={id}
          item={form as SupplyItem}
          attributes={attributes.filter(a => (form.attributeIds ?? []).includes(a.id))}
          existingVariants={variants}
          onClose={() => setShowBuilder(false)}
          onSaved={async () => {
            if (accountId && id) setVariants(await getVariants(accountId, id))
            setShowBuilder(false)
          }}
        />
      )}
    </div>
  )
}
