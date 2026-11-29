import { useState } from 'react'
import { saveVariant, bulkSaveVariants, bulkToggleVariants, toggleVariant, generateVariantDisplayName } from '../lib/supply'
import type { SupplyAttribute, SupplyItem, SupplyVariant } from '../types/supply'
import { Check, X, ToggleLeft, ToggleRight, Pencil } from 'lucide-react'

interface Props {
  accountId: string
  itemId: string
  item: SupplyItem
  attributes: SupplyAttribute[]   // only the attributes selected for this product
  existingVariants: SupplyVariant[]
  onClose: () => void
  onSaved: () => void
}

type Mode = 'list' | 'builder' | 'editVariant'

function cartesian(arrays: string[][]): string[][] {
  if (!arrays.length) return [[]]
  return arrays.reduce<string[][]>((acc, cur) =>
    acc.flatMap(a => cur.map(b => [...a, b])), [[]])
}

export default function SupplyVariationBuilderSheet({
  accountId, itemId, item, attributes, existingVariants, onClose, onSaved,
}: Props) {
  const [mode, setMode] = useState<Mode>('list')
  const [variants, setVariants] = useState<SupplyVariant[]>(existingVariants)
  const [saving, setSaving] = useState(false)
  const [editingVariant, setEditingVariant] = useState<SupplyVariant | null>(null)

  // Builder state
  const [selectedOptions, setSelectedOptions] = useState<Record<string, Set<string>>>({})
  const [proposals, setProposals] = useState<{
    attributeValues: Record<string, string | number>
    displayName: string
    excluded: boolean
    existingId?: string
  }[]>([])
  const [proposalsReady, setProposalsReady] = useState(false)

  // ── Builder: generate proposals ──────────────────────────────────────────────

  function generateProposals() {
    const attrArrays = attributes.map(attr => {
      const sel = selectedOptions[attr.id]
      if (attr.inputType === 'number' || attr.inputType === 'text') {
        return sel ? Array.from(sel) : []
      }
      const opts = attr.options.filter(o => o.isActive && (!sel || sel.has(o.id)))
      return opts.map(o => o.id)
    }).filter(arr => arr.length > 0)

    const combos = cartesian(attrArrays)
    const usedAttrs = attributes.filter((_, i) => attrArrays[i]?.length > 0)

    const newProposals = combos.map(combo => {
      const attributeValues: Record<string, string | number> = {}
      usedAttrs.forEach((attr, i) => { attributeValues[attr.id] = combo[i] })
      const displayName = generateVariantDisplayName(attributeValues, attributes, item.name)
      const existing = variants.find(v =>
        JSON.stringify(Object.fromEntries(Object.entries(v.attributeValues).sort())) ===
        JSON.stringify(Object.fromEntries(Object.entries(attributeValues).sort()))
      )
      return { attributeValues, displayName, excluded: false, existingId: existing?.id }
    })

    setProposals(newProposals)
    setProposalsReady(true)
  }

  function toggleOptionSel(attrId: string, optId: string) {
    setSelectedOptions(prev => {
      const cur = new Set(prev[attrId] ?? [])
      cur.has(optId) ? cur.delete(optId) : cur.add(optId)
      return { ...prev, [attrId]: cur }
    })
    setProposalsReady(false)
  }

  async function confirmGenerate() {
    setSaving(true)
    try {
      const toCreate = proposals.filter(p => !p.excluded && !p.existingId)
      if (toCreate.length > 0) {
        await bulkSaveVariants(accountId, toCreate.map((p, i) => ({
          itemId,
          displayName: p.displayName,
          attributeValues: p.attributeValues,
          isActive: true,
          sortOrder: variants.length + i,
        })))
      }
      await onSaved()
    } catch (e) { console.error(e) }
    setSaving(false)
  }

  // ── Variant list actions ──────────────────────────────────────────────────────

  async function handleToggleVariant(variantId: string, isActive: boolean) {
    await toggleVariant(accountId, variantId, isActive)
    setVariants(v => v.map(x => x.id === variantId ? { ...x, isActive } : x))
  }

  async function handleBulkToggle(isActive: boolean) {
    const ids = variants.map(v => v.id)
    await bulkToggleVariants(accountId, ids, isActive)
    setVariants(v => v.map(x => ({ ...x, isActive })))
  }

  async function handleSaveVariant() {
    if (!editingVariant) return
    setSaving(true)
    try {
      await saveVariant(accountId, { displayName: editingVariant.displayName, sku: editingVariant.sku, isActive: editingVariant.isActive }, editingVariant.id)
      setVariants(v => v.map(x => x.id === editingVariant.id ? { ...x, ...editingVariant } : x))
      setMode('list')
    } catch (e) { console.error(e) }
    setSaving(false)
  }

  // ── Render ────────────────────────────────────────────────────────────────────

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-gray-100 flex-shrink-0">
          <div>
            <h2 className="font-bold text-gray-900 text-lg">Variations</h2>
            <p className="text-xs text-gray-400">{item.name} · {variants.filter(v => v.isActive).length} active</p>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400"><X size={20} /></button>
        </div>

        {/* Tab bar */}
        <div className="flex border-b border-gray-100 flex-shrink-0">
          <button onClick={() => setMode('list')}
            className={`flex-1 py-3 text-sm font-semibold ${mode === 'list' ? 'text-navy border-b-2 border-navy' : 'text-gray-400'}`}>
            All Variations ({variants.length})
          </button>
          <button onClick={() => { setMode('builder'); setProposalsReady(false) }}
            className={`flex-1 py-3 text-sm font-semibold ${mode === 'builder' ? 'text-navy border-b-2 border-navy' : 'text-gray-400'}`}>
            Generate New
          </button>
        </div>

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto">

          {/* ── LIST MODE ── */}
          {mode === 'list' && (
            <div className="px-5 py-4">
              {variants.length > 0 && (
                <div className="flex gap-2 mb-4">
                  <button onClick={() => handleBulkToggle(true)} className="text-xs text-green-600 border border-green-200 px-3 py-1.5 rounded-full">Activate all</button>
                  <button onClick={() => handleBulkToggle(false)} className="text-xs text-gray-500 border border-gray-200 px-3 py-1.5 rounded-full">Deactivate all</button>
                </div>
              )}
              {variants.length === 0 ? (
                <div className="text-center py-16">
                  <p className="text-sm text-gray-400 mb-3">No variations yet.</p>
                  <button onClick={() => setMode('builder')} className="bg-navy text-white px-5 py-2.5 rounded-xl text-sm font-semibold">Generate variations</button>
                </div>
              ) : (
                <div className="space-y-2">
                  {variants.map(v => (
                    <div key={v.id} className="flex items-center gap-3 border border-gray-200 rounded-xl px-4 py-3 bg-white">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-gray-900 truncate">{v.displayName}</p>
                        {v.sku && <p className="text-xs text-gray-400">{v.sku}</p>}
                      </div>
                      {!v.isActive && <span className="text-xs bg-gray-100 text-gray-400 px-2 py-0.5 rounded-full flex-shrink-0">Inactive</span>}
                      <button onClick={() => { setEditingVariant({ ...v }); setMode('editVariant') }}
                        className="p-1.5 text-gray-400 hover:bg-gray-100 rounded-lg flex-shrink-0"><Pencil size={14} /></button>
                      <button onClick={() => handleToggleVariant(v.id, !v.isActive)}
                        className="p-1.5 flex-shrink-0">
                        {v.isActive ? <ToggleRight size={22} className="text-green-500" /> : <ToggleLeft size={22} className="text-gray-300" />}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── BUILDER MODE ── */}
          {mode === 'builder' && (
            <div className="px-5 py-4 space-y-5">
              {attributes.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-10">No attributes selected for this product. Add attributes first.</p>
              ) : (
                <>
                  <p className="text-sm text-gray-600">Select the values for each attribute to generate valid combinations.</p>

                  {attributes.map(attr => {
                    const sel = selectedOptions[attr.id] ?? new Set()
                    if (attr.inputType === 'select' || attr.inputType === 'colour') {
                      const opts = attr.options.filter(o => o.isActive)
                      return (
                        <div key={attr.id}>
                          <div className="flex items-center justify-between mb-2">
                            <p className="text-sm font-semibold text-gray-900">{attr.name}</p>
                            <button onClick={() => {
                              const all = new Set(opts.map(o => o.id))
                              const allSel = opts.every(o => sel.has(o.id))
                              setSelectedOptions(p => ({ ...p, [attr.id]: allSel ? new Set() : all }))
                              setProposalsReady(false)
                            }} className="text-xs text-navy">
                              {opts.every(o => sel.has(o.id)) ? 'Deselect all' : 'Select all'}
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {opts.map(opt => (
                              <button key={opt.id}
                                onClick={() => toggleOptionSel(attr.id, opt.id)}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-sm transition ${sel.has(opt.id) ? 'bg-navy text-white border-navy' : 'bg-white text-gray-700 border-gray-200'}`}>
                                {attr.inputType === 'colour' && opt.colourHex && (
                                  <span className="w-3 h-3 rounded-full border border-white/40" style={{ backgroundColor: opt.colourHex }} />
                                )}
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )
                    }
                    return null // number/text attributes handled separately
                  })}

                  <button onClick={generateProposals}
                    disabled={!attributes.some(a => (selectedOptions[a.id]?.size ?? 0) > 0)}
                    className="w-full bg-gray-900 text-white py-3 rounded-xl font-semibold text-sm disabled:opacity-40">
                    Preview combinations
                  </button>

                  {proposalsReady && (
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <p className="text-sm font-semibold text-gray-900">{proposals.filter(p => !p.excluded && !p.existingId).length} new · {proposals.filter(p => p.existingId).length} already exist</p>
                        <button onClick={() => setProposals(p => p.map(x => ({ ...x, excluded: !x.existingId })))}
                          className="text-xs text-gray-400">Exclude all</button>
                      </div>
                      <div className="space-y-1.5">
                        {proposals.map((p, i) => (
                          <div key={i} className={`flex items-center gap-3 px-4 py-2.5 rounded-xl border ${p.existingId ? 'border-gray-100 bg-gray-50' : p.excluded ? 'border-gray-100 opacity-50' : 'border-blue-200 bg-blue-50'}`}>
                            {!p.existingId && (
                              <input type="checkbox" checked={!p.excluded}
                                onChange={() => setProposals(prev => prev.map((x, j) => j === i ? { ...x, excluded: !x.excluded } : x))}
                                className="rounded flex-shrink-0" />
                            )}
                            {p.existingId && <Check size={14} className="text-gray-400 flex-shrink-0" />}
                            <p className={`text-sm flex-1 truncate ${p.existingId ? 'text-gray-400' : 'text-gray-900'}`}>{p.displayName}</p>
                            {p.existingId && <span className="text-xs text-gray-400 flex-shrink-0">Exists</span>}
                          </div>
                        ))}
                      </div>
                      <button onClick={confirmGenerate} disabled={saving || proposals.filter(p => !p.excluded && !p.existingId).length === 0}
                        className="w-full mt-4 bg-navy text-white py-3.5 rounded-xl font-semibold text-sm disabled:opacity-40">
                        {saving ? 'Creating…' : `Create ${proposals.filter(p => !p.excluded && !p.existingId).length} variations`}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ── EDIT VARIANT MODE ── */}
          {mode === 'editVariant' && editingVariant && (
            <div className="px-5 py-4 space-y-4">
              <button onClick={() => setMode('list')} className="text-sm text-navy">← Back</button>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Display Name</label>
                <input value={editingVariant.displayName}
                  onChange={e => setEditingVariant(v => v ? { ...v, displayName: e.target.value } : v)}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">SKU / Product Code (optional)</label>
                <input value={editingVariant.sku ?? ''}
                  onChange={e => setEditingVariant(v => v ? { ...v, sku: e.target.value } : v)}
                  placeholder="e.g. NDL-DBX1-90-BP"
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
              </div>
              <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl">
                <p className="text-sm font-semibold text-gray-900">Active</p>
                <button onClick={() => setEditingVariant(v => v ? { ...v, isActive: !v.isActive } : v)}>
                  {editingVariant.isActive ? <ToggleRight size={28} className="text-green-500" /> : <ToggleLeft size={28} className="text-gray-300" />}
                </button>
              </div>
              <button onClick={handleSaveVariant} disabled={saving}
                className="w-full bg-navy text-white py-3.5 rounded-xl font-semibold text-sm disabled:opacity-40">
                {saving ? 'Saving…' : 'Save Variation'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
