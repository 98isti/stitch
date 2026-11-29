import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { getAttributes, saveAttribute, toggleAttribute, slugify } from '../lib/supply'
import type { SupplyAttribute, AttributeInputType, AttributeOption } from '../types/supply'
import { Plus, Pencil, X, Check, ChevronDown, ChevronUp, ToggleLeft, ToggleRight } from 'lucide-react'

type EditState = { id?: string; attr?: SupplyAttribute } | null

const INPUT_TYPES: { value: AttributeInputType; label: string; desc: string }[] = [
  { value: 'select',  label: 'Single select', desc: 'Pick from a list of options' },
  { value: 'colour',  label: 'Colour select', desc: 'Pick a colour from a palette' },
  { value: 'number',  label: 'Number',        desc: 'Enter a numeric value (e.g. width in mm)' },
  { value: 'text',    label: 'Free text',     desc: 'Enter any text' },
]

function newOption(): AttributeOption {
  return { id: crypto.randomUUID(), label: '', colourHex: '#000000', isActive: true, sortOrder: 0 }
}

export default function SupplyAttributesPage() {
  const navigate = useNavigate()
  const { accountId } = useAuth()

  const [attributes, setAttributes] = useState<SupplyAttribute[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<EditState>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    name: '', inputType: 'select' as AttributeInputType,
    unit: '', isRequired: false, options: [newOption()] as AttributeOption[],
  })

  async function reload() {
    if (!accountId) return
    setAttributes(await getAttributes(accountId))
  }

  useEffect(() => { reload().finally(() => setLoading(false)) }, [accountId])

  function openAdd() {
    setForm({ name: '', inputType: 'select', unit: '', isRequired: false, options: [newOption()] })
    setEditing({})
  }

  function openEdit(attr: SupplyAttribute) {
    setForm({
      name: attr.name, inputType: attr.inputType,
      unit: attr.unit ?? '', isRequired: attr.isRequired,
      options: attr.options?.length ? [...attr.options] : [newOption()],
    })
    setEditing({ id: attr.id, attr })
  }

  function updateOption(idx: number, patch: Partial<AttributeOption>) {
    setForm(f => ({
      ...f,
      options: f.options.map((o, i) => i === idx ? { ...o, ...patch } : o),
    }))
  }

  function removeOption(idx: number) {
    setForm(f => ({ ...f, options: f.options.filter((_, i) => i !== idx) }))
  }

  async function handleSave() {
    if (!accountId || !form.name.trim()) return
    setSaving(true)
    try {
      const hasOptions = ['select', 'colour'].includes(form.inputType)
      const data: Partial<SupplyAttribute> = {
        name: form.name.trim(),
        inputType: form.inputType,
        unit: form.inputType === 'number' ? form.unit.trim() : undefined,
        isRequired: form.isRequired,
        options: hasOptions
          ? form.options.map((o, i) => ({ ...o, label: o.label.trim(), sortOrder: i })).filter(o => o.label)
          : [],
        isActive: true,
        sortOrder: attributes.length,
      }
      await saveAttribute(accountId, data, editing?.id)
      await reload()
      setEditing(null)
    } catch (e) { console.error(e) }
    setSaving(false)
  }

  const toggleExpand = (id: string) => setExpanded(prev => {
    const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next
  })

  if (loading) return <div className="flex items-center justify-center h-screen text-sm text-gray-400">Loading…</div>

  return (
    <div className="h-full flex flex-col bg-gray-50">
      <div className="bg-white border-b border-gray-200 px-5 pt-14 pb-4 flex-shrink-0">
        <button onClick={() => navigate('/mgmt-supply/settings')} className="text-sm text-navy mb-3">← Settings</button>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Attributes</h1>
            <p className="text-xs text-gray-400 mt-0.5">Define product attributes shared across your catalogue</p>
          </div>
          <button onClick={openAdd} className="flex items-center gap-1.5 text-sm font-semibold text-navy">
            <Plus size={16} /> Add
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-3">
        {attributes.map(attr => (
          <div key={attr.id} className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="flex items-center px-4 py-3 gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-semibold text-sm text-gray-900">{attr.name}</p>
                  {!attr.isActive && <span className="text-xs bg-gray-100 text-gray-400 px-2 py-0.5 rounded-full">Inactive</span>}
                </div>
                <p className="text-xs text-gray-400 mt-0.5">
                  {INPUT_TYPES.find(t => t.value === attr.inputType)?.label}
                  {attr.unit && ` · ${attr.unit}`}
                  {attr.isRequired && ' · Required'}
                  {attr.options?.length ? ` · ${attr.options.filter(o => o.isActive).length} options` : ''}
                </p>
                <p className="text-xs text-gray-300 mt-0.5 font-mono">key: {attr.key}</p>
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => toggleExpand(attr.id)} className="p-1.5 text-gray-400 hover:bg-gray-100 rounded-lg">
                  {expanded.has(attr.id) ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                <button onClick={() => openEdit(attr)} className="p-1.5 text-gray-400 hover:bg-gray-100 rounded-lg">
                  <Pencil size={14} />
                </button>
                <button onClick={() => { if(accountId) toggleAttribute(accountId, attr.id, !attr.isActive).then(reload) }}
                  className="p-1.5 text-gray-400 hover:bg-gray-100 rounded-lg">
                  {attr.isActive ? <ToggleRight size={16} className="text-green-500" /> : <ToggleLeft size={16} />}
                </button>
              </div>
            </div>
            {expanded.has(attr.id) && attr.options?.length > 0 && (
              <div className="border-t border-gray-100 bg-gray-50 px-4 py-3">
                <div className="flex flex-wrap gap-2">
                  {attr.options.map(o => (
                    <span key={o.id} className={`flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border ${o.isActive ? 'bg-white border-gray-200 text-gray-700' : 'bg-gray-100 border-gray-200 text-gray-400 line-through'}`}>
                      {attr.inputType === 'colour' && o.colourHex && (
                        <span className="w-3 h-3 rounded-full border border-gray-200 flex-shrink-0" style={{ backgroundColor: o.colourHex }} />
                      )}
                      {o.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}

        {attributes.length === 0 && (
          <div className="text-center py-16 text-sm text-gray-400">
            <p className="mb-4">No attributes yet.</p>
            <button onClick={openAdd} className="bg-navy text-white px-5 py-2.5 rounded-xl text-sm font-semibold">
              Add first attribute
            </button>
          </div>
        )}
      </div>

      {/* Edit sheet */}
      {editing !== null && (
        <div className="fixed inset-0 bg-black/40 z-50 overflow-y-auto">
          <div className="min-h-screen flex items-end">
            <div className="bg-white w-full rounded-t-2xl px-5 pt-5 pb-12 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-5">
                <h2 className="font-bold text-gray-900">{editing.id ? 'Edit' : 'Add'} Attribute</h2>
                <button onClick={() => setEditing(null)} className="text-gray-400"><X size={20} /></button>
              </div>

              {/* Name */}
              <div className="mb-4">
                <label className="text-xs text-gray-500 mb-1 block">Attribute Name *</label>
                <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. Thread Colour" autoFocus
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
                {!editing.id && form.name && (
                  <p className="text-xs text-gray-400 mt-1 font-mono">key: {slugify(form.name)}</p>
                )}
                {editing.id && editing.attr && (
                  <p className="text-xs text-gray-400 mt-1 font-mono">key: {editing.attr.key} <span className="text-orange-500">(locked)</span></p>
                )}
              </div>

              {/* Input type */}
              <div className="mb-4">
                <label className="text-xs text-gray-500 mb-2 block">Input Type</label>
                <div className="space-y-2">
                  {INPUT_TYPES.map(t => (
                    <label key={t.value} className={`flex items-start gap-3 p-3 border rounded-xl cursor-pointer ${form.inputType === t.value ? 'border-navy bg-blue-50' : 'border-gray-200'}`}>
                      <input type="radio" name="inputType" value={t.value}
                        checked={form.inputType === t.value}
                        onChange={() => setForm(f => ({ ...f, inputType: t.value }))}
                        className="mt-0.5" />
                      <div>
                        <p className="text-sm font-semibold text-gray-900">{t.label}</p>
                        <p className="text-xs text-gray-400">{t.desc}</p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {/* Unit (for number type) */}
              {form.inputType === 'number' && (
                <div className="mb-4">
                  <label className="text-xs text-gray-500 mb-1 block">Unit (optional, e.g. mm, gsm)</label>
                  <input value={form.unit} onChange={e => setForm(f => ({ ...f, unit: e.target.value }))}
                    placeholder="mm"
                    className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
                </div>
              )}

              {/* Options (for select/colour) */}
              {['select', 'colour'].includes(form.inputType) && (
                <div className="mb-4">
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs text-gray-500">Options</label>
                    <button onClick={() => setForm(f => ({ ...f, options: [...f.options, { ...newOption(), sortOrder: f.options.length }] }))}
                      className="text-xs text-navy flex items-center gap-1"><Plus size={12} /> Add option</button>
                  </div>
                  <div className="space-y-2">
                    {form.options.map((opt, i) => (
                      <div key={opt.id} className="flex items-center gap-2">
                        {form.inputType === 'colour' && (
                          <input type="color" value={opt.colourHex ?? '#000000'}
                            onChange={e => updateOption(i, { colourHex: e.target.value })}
                            className="w-10 h-10 rounded-lg border border-gray-200 cursor-pointer p-0.5" />
                        )}
                        <input value={opt.label} onChange={e => updateOption(i, { label: e.target.value })}
                          placeholder={form.inputType === 'colour' ? 'Colour name' : 'Option label'}
                          className="flex-1 border border-gray-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
                        <button onClick={() => removeOption(i)} className="p-1.5 text-gray-300 hover:text-red-400">
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Required toggle */}
              <div className="mb-6 flex items-center justify-between p-3 bg-gray-50 rounded-xl">
                <div>
                  <p className="text-sm font-semibold text-gray-900">Required by default</p>
                  <p className="text-xs text-gray-400">Can be overridden per product</p>
                </div>
                <button onClick={() => setForm(f => ({ ...f, isRequired: !f.isRequired }))}>
                  {form.isRequired ? <ToggleRight size={28} className="text-navy" /> : <ToggleLeft size={28} className="text-gray-300" />}
                </button>
              </div>

              <button onClick={handleSave} disabled={!form.name.trim() || saving}
                className="w-full bg-navy text-white py-3.5 rounded-xl font-semibold text-sm disabled:opacity-40 flex items-center justify-center gap-2">
                {saving ? 'Saving…' : <><Check size={16} /> Save Attribute</>}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
