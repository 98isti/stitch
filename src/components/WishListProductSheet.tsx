import { useState, useEffect } from 'react'
import { getVariants } from '../lib/supply'
import { getOutstandingForVariant, type WishListRequestItem } from '../lib/wishlist'
import type { SupplyItem, SupplyVariant, SupplyUnit, SupplyAttribute } from '../types/supply'
import ItemImage from '../components/ItemImage'
import { X, AlertTriangle, Check } from 'lucide-react'

interface Props {
  accountId: string
  item: SupplyItem
  attributes: SupplyAttribute[]
  units: SupplyUnit[]
  locationId: string
  onAdd: (item: SupplyItem, variant: SupplyVariant | null, quantity: number, notes?: string, selectedAttrs?: Record<string, string | number>) => void
  onClose: () => void
}

export default function WishListProductSheet({
  accountId, item, attributes, units, locationId, onAdd, onClose,
}: Props) {
  const [variants, setVariants] = useState<SupplyVariant[]>([])
  const [loading, setLoading] = useState(true)

  // Attribute selection (key = attributeId, value = selected optionId or value)
  const [selectedAttrs, setSelectedAttrs] = useState<Record<string, string | number>>({})
  const [quantity, setQuantity] = useState(1)
  const [notes, setNotes] = useState('')
  const [outstanding, setOutstanding] = useState<WishListRequestItem[]>([])
  const [checkingDup, setCheckingDup] = useState(false)
  const [showDupWarning, setShowDupWarning] = useState(false)
  const [adding, setAdding] = useState(false)

  const relevantAttrs = attributes.filter(a => item.attributeIds.includes(a.id) && a.isActive)
  const hasVariants = item.attributeIds.length > 0

  // Load variants
  useEffect(() => {
    if (!hasVariants) { setLoading(false); return }
    getVariants(accountId, item.id).then(vs => {
      setVariants(vs.filter(v => v.isActive && (item.availableAtAll || (v.additionalLocationRestrictionIds ?? []).length === 0 || !(v.additionalLocationRestrictionIds ?? []).some(id => !(item.restrictedToLocationIds ?? []).includes(id)))))
    }).finally(() => setLoading(false))
  }, [accountId, item.id])

  // Find matching variant from current attribute selections
  const matchedVariant = hasVariants ? variants.find(v => {
    return item.attributeIds.every(attrId => {
      const sel = selectedAttrs[attrId]
      if (sel === undefined) return false
      return String(v.attributeValues[attrId]) === String(sel)
    })
  }) ?? null : null

  const noVariantsLoaded = hasVariants && variants.length === 0 && !loading
  // For number inputs: 0 is not a valid dimension (must be > 0); exclude '' and undefined.
  // For select/colour/text: any non-empty string satisfies.
  const allAttrsSelected = item.attributeIds.every(id => {
    const val = selectedAttrs[id]
    if (val === undefined || val === '') return false
    const attr = relevantAttrs.find(a => a.id === id)
    if (attr?.inputType === 'number') return typeof val === 'number' ? val > 0 : Number(val) > 0
    return true
  })
  const isComplete = !hasVariants || (noVariantsLoaded ? allAttrsSelected : matchedVariant !== null)
  const unit = units.find(u => u.id === (matchedVariant?.unitId ?? item.unitId)) ?? units[0]
  const allowDecimal = unit?.allowDecimal ?? false

  // Get available options for each attribute based on current selections
  function availableOptionsForAttr(attrId: string): string[] {
    if (!hasVariants) return []
    const attr = relevantAttrs.find(a => a.id === attrId)
    if (!attr) return []
    // If no variants exist yet, all active options are available
    if (variants.length === 0) return attr.options.filter(o => o.isActive).map(o => o.id)
    // Filter variants that match all OTHER selected attributes
    const otherAttrs = item.attributeIds.filter(id => id !== attrId)
    const compatibleVariants = variants.filter(v =>
      otherAttrs.every(id => selectedAttrs[id] === undefined || String(v.attributeValues[id]) === String(selectedAttrs[id]))
    )
    const vals = new Set(compatibleVariants.map(v => String(v.attributeValues[attrId])).filter(Boolean))
    return attr.options.filter(o => o.isActive && vals.has(o.id)).map(o => o.id)
  }

  async function handleAdd(force = false) {
    if (!isComplete) return

    if (!force) {
      // Check for outstanding requests (duplicate warning)
      setCheckingDup(true)
      const outs = await getOutstandingForVariant(accountId, locationId, item.id, matchedVariant?.id)
      setCheckingDup(false)
      if (outs.length > 0) {
        setOutstanding(outs)
        setShowDupWarning(true)
        return
      }
    }

    setAdding(true)
    onAdd(item, matchedVariant, quantity, notes || undefined, selectedAttrs)
    setAdding(false)
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl max-h-[90vh] flex flex-col">
        {/* Handle */}
        <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mt-3 mb-0 flex-shrink-0" />

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3 flex-shrink-0">
          <div className="flex items-center gap-3">
            <ItemImage imageUrl={item.imageUrl} size="w-12 h-12" iconSize={20} className="rounded-xl" />
            <div>
              <h2 className="font-bold text-gray-900">{item.name}</h2>
              {item.description && <p className="text-xs text-gray-400 mt-0.5 line-clamp-1">{item.description}</p>}
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400 flex-shrink-0"><X size={20} /></button>
        </div>

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto px-5 pb-4">
          {loading ? (
            <p className="text-sm text-gray-400 text-center py-10">Loading…</p>
          ) : (
            <>
              {/* Attribute selectors */}
              {relevantAttrs.map(attr => {
                const availableIds = availableOptionsForAttr(attr.id)
                const config = item.attributeConfigs?.[attr.id]
                const opts = attr.options.filter(o => o.isActive)

                // For select attributes with zero active options: show a manual text input
                // rather than a disabled empty picker. This handles items (Hooks & Eyes,
                // Press Studs, Buttons) where sizes haven't been seeded yet.
                const hasOpts = opts.length > 0

                if ((attr.inputType === 'select' || attr.inputType === 'colour') && !hasOpts) {
                  const isRequired = config?.isRequired ?? attr.isRequired
                  return (
                    <div key={attr.id} className="mb-5">
                      <label className="text-sm font-semibold text-gray-900 mb-2 block">
                        {attr.name} {isRequired && <span className="text-red-400">*</span>}
                      </label>
                      <input
                        type="text"
                        value={selectedAttrs[attr.id] ?? ''}
                        onChange={e => setSelectedAttrs(prev => ({ ...prev, [attr.id]: e.target.value }))}
                        placeholder={`Enter ${attr.name.toLowerCase()} (e.g. 10mm, Large)`}
                        className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20"
                      />
                      {isRequired && !selectedAttrs[attr.id] && (
                        <p className="text-xs text-gray-400 mt-1">Type a {attr.name.toLowerCase()} to continue</p>
                      )}
                    </div>
                  )
                }

                if (attr.inputType === 'select' || attr.inputType === 'colour') {
                  return (
                    <div key={attr.id} className="mb-5">
                      <label className="text-sm font-semibold text-gray-900 mb-2 block">
                        {attr.name} {(config?.isRequired ?? attr.isRequired) && <span className="text-red-400">*</span>}
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {opts.map(opt => {
                          const isAvailable = hasVariants ? availableIds.includes(opt.id) : true
                          const isSelected = String(selectedAttrs[attr.id]) === opt.id
                          const allowedOpts = config?.allowedOptionIds
                          if (allowedOpts && !allowedOpts.includes(opt.id)) return null
                          return (
                            <button key={opt.id}
                              onClick={() => {
                                if (!isAvailable) return
                                setSelectedAttrs(prev => ({
                                  ...prev,
                                  [attr.id]: isSelected ? '' : opt.id,
                                }))
                              }}
                              disabled={!isAvailable}
                              className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-sm font-medium transition ${
                                isSelected ? 'bg-navy text-white border-navy' :
                                isAvailable ? 'bg-white text-gray-700 border-gray-200 hover:border-navy' :
                                'bg-gray-50 text-gray-300 border-gray-100 cursor-not-allowed'
                              }`}>
                              {attr.inputType === 'colour' && opt.colourHex && (
                                <span className="w-4 h-4 rounded-full border border-white/40 flex-shrink-0" style={{ backgroundColor: opt.colourHex }} />
                              )}
                              {opt.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                }

                if (attr.inputType === 'number') {
                  const isRequired = config?.isRequired ?? attr.isRequired
                  // Avoid double-unit: attr.name may already contain the unit in parentheses
                  // e.g. name="Width (mm)" and attr.unit="mm" → would render "Width (mm) (mm)"
                  const nameHasUnit = attr.unit && attr.name.includes(`(${attr.unit})`)
                  const labelSuffix = (!nameHasUnit && attr.unit) ? ` (${attr.unit})` : ''
                  const hasValue = selectedAttrs[attr.id] !== undefined && selectedAttrs[attr.id] !== ''
                  return (
                    <div key={attr.id} className="mb-5">
                      <label className="text-sm font-semibold text-gray-900 mb-2 block">
                        {attr.name}{labelSuffix}
                        {isRequired && <span className="text-red-400"> *</span>}
                      </label>
                      <input type="number" value={selectedAttrs[attr.id] ?? ''}
                        onChange={e => setSelectedAttrs(prev => ({ ...prev, [attr.id]: e.target.value ? parseFloat(e.target.value) : '' }))}
                        placeholder={attr.unit ? `Enter ${attr.unit}` : 'Enter value'}
                        className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
                      {isRequired && !hasValue && (
                        <p className="text-xs text-gray-400 mt-1">Enter a value to continue</p>
                      )}
                    </div>
                  )
                }

                return null
              })}

              {/* Matched variant confirmation */}
              {hasVariants && matchedVariant && (
                <div className="flex items-center gap-2 bg-green-50 border border-green-200 rounded-xl px-3 py-2 mb-5">
                  <Check size={14} className="text-green-500 flex-shrink-0" />
                  <p className="text-xs text-green-700 font-medium">{matchedVariant.displayName}</p>
                </div>
              )}

              {/* Quantity */}
              <div className="mb-5">
                <label className="text-sm font-semibold text-gray-900 mb-2 block">
                  Quantity {unit && <span className="font-normal text-gray-400">({unit.name}{unit.abbreviation ? ` / ${unit.abbreviation}` : ''})</span>}
                </label>
                <div className="flex items-center gap-3">
                  <div className="flex items-center border border-gray-200 rounded-xl overflow-hidden">
                    <button onClick={() => setQuantity(q => Math.max(allowDecimal ? 0.5 : 1, q - (allowDecimal ? 0.5 : 1)))}
                      className="px-4 py-3 text-gray-400 hover:bg-gray-50 font-bold text-xl leading-none">−</button>
                    <input type="number" value={quantity} step={allowDecimal ? 0.5 : 1} min={allowDecimal ? 0.5 : 1}
                      onChange={e => setQuantity(parseFloat(e.target.value) || 1)}
                      className="w-20 text-center font-bold text-lg text-gray-900 py-3 border-x border-gray-200 outline-none" />
                    <button onClick={() => setQuantity(q => q + (allowDecimal ? 0.5 : 1))}
                      className="px-4 py-3 text-gray-400 hover:bg-gray-50 font-bold text-xl leading-none">+</button>
                  </div>
                  {item.packSize && <p className="text-xs text-gray-400">{item.packSize} per pack</p>}
                </div>
              </div>

              {/* Notes */}
              <div className="mb-5">
                <label className="text-sm font-semibold text-gray-900 mb-2 block">Notes (optional)</label>
                <textarea value={notes} onChange={e => setNotes(e.target.value)}
                  placeholder="Any specific requirements?"
                  rows={2}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20 resize-none" />
              </div>

              {/* Duplicate warning */}
              {showDupWarning && outstanding.length > 0 && (
                <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 mb-4">
                  <div className="flex items-center gap-2 mb-2">
                    <AlertTriangle size={16} className="text-orange-500 flex-shrink-0" />
                    <p className="text-sm font-semibold text-orange-700">Already requested</p>
                  </div>
                  {outstanding.map(r => (
                    <p key={r.id} className="text-xs text-orange-600 mb-1">
                      {r.quantity} {r.snapshot.unitName} requested
                      {r.submittedAt?.toDate ? ` on ${new Date(r.submittedAt.toDate()).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}` : ''}
                    </p>
                  ))}
                  <p className="text-xs text-orange-600 mt-2">Add anyway if you need additional quantities.</p>
                  <div className="flex gap-2 mt-3">
                    <button onClick={() => setShowDupWarning(false)}
                      className="flex-1 border border-orange-200 text-orange-600 py-2 rounded-xl text-sm font-semibold">
                      Cancel
                    </button>
                    <button onClick={() => { setShowDupWarning(false); handleAdd(true) }}
                      className="flex-1 bg-orange-500 text-white py-2 rounded-xl text-sm font-semibold">
                      Add anyway
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Add button */}
        {!showDupWarning && (
          <div className="px-5 pb-10 pt-3 border-t border-gray-100 flex-shrink-0">
            <button
              onClick={() => handleAdd(false)}
              disabled={!isComplete || quantity <= 0 || adding || checkingDup}
              className="w-full bg-navy text-white py-4 rounded-2xl font-bold text-base disabled:opacity-40 shadow-lg shadow-navy/20">
              {checkingDup ? 'Checking…' : adding ? 'Adding…' : 'Add to Wish List'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
