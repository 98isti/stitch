import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { getCategories, getSubcategories, saveCategory, saveSubcategory } from '../lib/supply'
import type { SupplyCategory, SupplySubcategory } from '../types/supply'
import { Plus, ChevronDown, ChevronRight, Pencil, Check, X } from 'lucide-react'

type EditTarget = { type: 'category'; id?: string } | { type: 'subcategory'; id?: string; categoryId: string } | null

export default function SupplyCategoriesPage() {
  const navigate = useNavigate()
  const { accountId } = useAuth()

  const [categories, setCategories] = useState<SupplyCategory[]>([])
  const [subcategories, setSubcategories] = useState<SupplySubcategory[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<EditTarget>(null)
  const [form, setForm] = useState({ name: '', description: '', iconEmoji: '' })
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)

  async function reload() {
    if (!accountId) return
    const [cats, subs] = await Promise.all([getCategories(accountId), getSubcategories(accountId)])
    setCategories(cats); setSubcategories(subs)
  }

  useEffect(() => { reload().finally(() => setLoading(false)) }, [accountId])

  function openEdit(target: EditTarget, prefill?: Partial<typeof form>) {
    setEditing(target)
    setForm({ name: prefill?.name ?? '', description: prefill?.description ?? '', iconEmoji: prefill?.iconEmoji ?? '' })
  }

  async function handleSave() {
    if (!accountId || !editing || !form.name.trim()) return
    setSaving(true)
    try {
      if (editing.type === 'category') {
        const data = { name: form.name.trim(), description: form.description.trim(), iconEmoji: form.iconEmoji.trim(), isActive: true, sortOrder: categories.length }
        await saveCategory(accountId, data, editing.id)
      } else {
        const data = { name: form.name.trim(), description: form.description.trim(), categoryId: editing.categoryId, isActive: true, sortOrder: subcategories.filter(s => s.categoryId === editing.categoryId).length }
        await saveSubcategory(accountId, data, editing.id)
      }
      await reload()
      setEditing(null)
    } catch (e) { console.error(e) }
    setSaving(false)
  }

  const toggleExpanded = (id: string) => setExpanded(prev => {
    const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next
  })

  if (loading) return <div className="flex items-center justify-center h-screen text-sm text-gray-400">Loading…</div>

  return (
    <div className="h-full flex flex-col bg-gray-50">
      <div className="bg-white border-b border-gray-200 px-5 pt-14 pb-4 flex-shrink-0">
        <button onClick={() => navigate('/mgmt-supply/settings')} className="text-sm text-navy mb-3">← Settings</button>
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold text-gray-900">Categories</h1>
          <button onClick={() => openEdit({ type: 'category' })}
            className="flex items-center gap-1.5 text-sm font-semibold text-navy">
            <Plus size={16} /> Add
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-3">
        {categories.map(cat => (
          <div key={cat.id} className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            {/* Category row */}
            <div className="flex items-center px-4 py-3 gap-3">
              <button onClick={() => toggleExpanded(cat.id)} className="text-gray-400">
                {expanded.has(cat.id) ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </button>
              <span className="text-lg">{cat.iconEmoji || '📦'}</span>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm text-gray-900">{cat.name}</p>
                {cat.description && <p className="text-xs text-gray-400 truncate">{cat.description}</p>}
              </div>
              <button onClick={() => openEdit({ type: 'category', id: cat.id }, cat)}
                className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400">
                <Pencil size={14} />
              </button>
            </div>

            {/* Subcategories */}
            {expanded.has(cat.id) && (
              <div className="border-t border-gray-100 bg-gray-50 px-4 py-2 space-y-1.5">
                {subcategories.filter(s => s.categoryId === cat.id).map(sub => (
                  <div key={sub.id} className="flex items-center gap-3 py-1">
                    <span className="text-gray-300 text-xs ml-4">└</span>
                    <p className="flex-1 text-sm text-gray-700">{sub.name}</p>
                    <button onClick={() => openEdit({ type: 'subcategory', id: sub.id, categoryId: cat.id }, sub)}
                      className="p-1 rounded-lg hover:bg-gray-200 text-gray-400">
                      <Pencil size={12} />
                    </button>
                  </div>
                ))}
                <button onClick={() => openEdit({ type: 'subcategory', categoryId: cat.id })}
                  className="flex items-center gap-1.5 text-xs text-navy py-1 pl-6">
                  <Plus size={12} /> Add subcategory
                </button>
              </div>
            )}
          </div>
        ))}

        {categories.length === 0 && (
          <div className="text-center py-16 text-sm text-gray-400">
            <p className="mb-4">No categories yet.</p>
            <button onClick={() => openEdit({ type: 'category' })}
              className="bg-navy text-white px-5 py-2.5 rounded-xl text-sm font-semibold">
              Add first category
            </button>
          </div>
        )}
      </div>

      {/* Edit sheet */}
      {editing && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-end">
          <div className="bg-white w-full rounded-t-2xl px-5 pt-5 pb-10">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-bold text-gray-900">
                {editing.id ? 'Edit' : 'Add'} {editing.type === 'category' ? 'Category' : 'Subcategory'}
              </h2>
              <button onClick={() => setEditing(null)} className="text-gray-400"><X size={20} /></button>
            </div>

            {editing.type === 'category' && (
              <div className="mb-4">
                <label className="text-xs text-gray-500 mb-1 block">Emoji</label>
                <input value={form.iconEmoji} onChange={e => setForm(f => ({ ...f, iconEmoji: e.target.value }))}
                  placeholder="📦" maxLength={2}
                  className="w-20 text-2xl text-center border border-gray-200 rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-navy/20" />
              </div>
            )}

            <div className="mb-4">
              <label className="text-xs text-gray-500 mb-1 block">Name *</label>
              <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder={editing.type === 'category' ? 'e.g. Needles' : 'e.g. Machine Needles'}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20"
                autoFocus />
            </div>

            <div className="mb-6">
              <label className="text-xs text-gray-500 mb-1 block">Description (optional)</label>
              <input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                placeholder="Brief description"
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
            </div>

            <button onClick={handleSave} disabled={!form.name.trim() || saving}
              className="w-full bg-navy text-white py-3.5 rounded-xl font-semibold text-sm disabled:opacity-40 flex items-center justify-center gap-2">
              {saving ? 'Saving…' : <><Check size={16} /> Save</>}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
