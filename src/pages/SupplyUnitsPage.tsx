import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { getUnits, saveUnit, toggleUnit } from '../lib/supply'
import type { SupplyUnit } from '../types/supply'
import { Plus, Pencil, X, Check, ToggleLeft, ToggleRight } from 'lucide-react'

const DEFAULT_UNITS = [
  { name: 'Pieces', abbreviation: 'pcs', allowDecimal: false },
  { name: 'Packs', abbreviation: 'pks', allowDecimal: false },
  { name: 'Boxes', abbreviation: 'bx', allowDecimal: false },
  { name: 'Cones', abbreviation: 'cns', allowDecimal: false },
  { name: 'Spools', abbreviation: 'spl', allowDecimal: false },
  { name: 'Rolls', abbreviation: 'rls', allowDecimal: false },
  { name: 'Metres', abbreviation: 'm', allowDecimal: true },
  { name: 'Bottles', abbreviation: 'btl', allowDecimal: false },
  { name: 'Sets', abbreviation: 'set', allowDecimal: false },
  { name: 'Pairs', abbreviation: 'pr', allowDecimal: false },
]

export default function SupplyUnitsPage() {
  const navigate = useNavigate()
  const { accountId } = useAuth()

  const [units, setUnits] = useState<SupplyUnit[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<{ id?: string } | null>(null)
  const [form, setForm] = useState({ name: '', abbreviation: '', allowDecimal: false })
  const [saving, setSaving] = useState(false)
  const [seeding, setSeeding] = useState(false)

  async function reload() {
    if (!accountId) return setUnits([])
    setUnits(await getUnits(accountId))
  }

  useEffect(() => { reload().finally(() => setLoading(false)) }, [accountId])

  async function handleSave() {
    if (!accountId || !form.name.trim()) return
    setSaving(true)
    try {
      await saveUnit(accountId, {
        name: form.name.trim(),
        abbreviation: form.abbreviation.trim() || undefined,
        allowDecimal: form.allowDecimal,
        isActive: true,
        sortOrder: units.length,
      }, editing?.id)
      await reload()
      setEditing(null)
    } catch (e) { console.error(e) }
    setSaving(false)
  }

  async function seedDefaults() {
    if (!accountId) return
    setSeeding(true)
    for (const u of DEFAULT_UNITS) {
      if (!units.find(x => x.name === u.name)) {
        await saveUnit(accountId, { ...u, isActive: true, sortOrder: units.length })
      }
    }
    await reload()
    setSeeding(false)
  }

  if (loading) return <div className="flex items-center justify-center h-screen text-sm text-gray-400">Loading…</div>

  return (
    <div className="h-full flex flex-col bg-gray-50">
      <div className="bg-white border-b border-gray-200 px-5 pt-14 pb-4 flex-shrink-0">
        <button onClick={() => navigate('/mgmt-supply/settings')} className="text-sm text-navy mb-3">← Settings</button>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Quantity Units</h1>
            <p className="text-xs text-gray-400 mt-0.5">Units used when requesting supplies (cones, packs, metres…)</p>
          </div>
          <button onClick={() => { setForm({ name: '', abbreviation: '', allowDecimal: false }); setEditing({}) }}
            className="flex items-center gap-1.5 text-sm font-semibold text-navy">
            <Plus size={16} /> Add
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-2">
        {units.length === 0 && (
          <div className="text-center py-10">
            <p className="text-sm text-gray-400 mb-4">No units configured yet.</p>
            <button onClick={seedDefaults} disabled={seeding}
              className="bg-navy text-white px-5 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-40">
              {seeding ? 'Adding defaults…' : 'Add common units'}
            </button>
          </div>
        )}

        {units.map(unit => (
          <div key={unit.id} className="bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-3 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <p className="font-semibold text-sm text-gray-900">{unit.name}</p>
                {unit.abbreviation && <span className="text-xs text-gray-400">({unit.abbreviation})</span>}
                {!unit.isActive && <span className="text-xs bg-gray-100 text-gray-400 px-2 py-0.5 rounded-full">Inactive</span>}
              </div>
              <p className="text-xs text-gray-400 mt-0.5">
                {unit.allowDecimal ? 'Supports decimal quantities (e.g. 1.5 m)' : 'Whole quantities only'}
              </p>
            </div>
            <button onClick={() => { setForm({ name: unit.name, abbreviation: unit.abbreviation ?? '', allowDecimal: unit.allowDecimal }); setEditing({ id: unit.id }) }}
              className="p-1.5 text-gray-400 hover:bg-gray-100 rounded-lg">
              <Pencil size={14} />
            </button>
            <button onClick={() => { if (accountId) toggleUnit(accountId, unit.id, !unit.isActive).then(reload) }}
              className="p-1.5 text-gray-400 hover:bg-gray-100 rounded-lg">
              {unit.isActive ? <ToggleRight size={18} className="text-green-500" /> : <ToggleLeft size={18} />}
            </button>
          </div>
        ))}
      </div>

      {editing !== null && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-end">
          <div className="bg-white w-full rounded-t-2xl px-5 pt-5 pb-10">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-bold text-gray-900">{editing.id ? 'Edit' : 'Add'} Unit</h2>
              <button onClick={() => setEditing(null)} className="text-gray-400"><X size={20} /></button>
            </div>

            <div className="mb-4">
              <label className="text-xs text-gray-500 mb-1 block">Unit Name *</label>
              <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Cones" autoFocus
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
            </div>

            <div className="mb-4">
              <label className="text-xs text-gray-500 mb-1 block">Abbreviation (optional)</label>
              <input value={form.abbreviation} onChange={e => setForm(f => ({ ...f, abbreviation: e.target.value }))}
                placeholder="e.g. cns" maxLength={6}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
            </div>

            <div className="mb-6 flex items-center justify-between p-3 bg-gray-50 rounded-xl">
              <div>
                <p className="text-sm font-semibold text-gray-900">Allow decimal quantities</p>
                <p className="text-xs text-gray-400">e.g. 1.5 metres, 0.5 rolls</p>
              </div>
              <button onClick={() => setForm(f => ({ ...f, allowDecimal: !f.allowDecimal }))}>
                {form.allowDecimal ? <ToggleRight size={28} className="text-navy" /> : <ToggleLeft size={28} className="text-gray-300" />}
              </button>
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
