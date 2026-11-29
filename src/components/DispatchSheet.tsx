import { useState } from 'react'
import { dispatchItem, markReadyToSend, computeFulfilment } from '../lib/fulfilment'
import { notifyLocation } from '../lib/notifications'
import type { WishListRequestItem } from '../lib/wishlist'
import { X, Check, Package } from 'lucide-react'

interface Props {
  items: WishListRequestItem[]  // 1 for single, multiple for bulk
  accountId: string
  locationId: string
  byId: string
  byName: string
  mode: 'ready_to_send' | 'dispatch'
  locationName?: string
  onClose: () => void
  onSaved: () => void
}

export default function DispatchSheet({ items, accountId, locationId, locationName, byId, byName, mode, onClose, onSaved }: Props) {
  // Per-item quantities
  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {}
    for (const item of items) {
      const { remainingToDispatch } = computeFulfilment({
        quantity: item.quantity,
        approvedQuantity: (item as any).approvedQuantity,
        totalDispatchedQty: (item as any).totalDispatchedQty ?? 0,
        totalReceivedQty: (item as any).totalReceivedQty ?? 0,
      })
      init[item.id] = remainingToDispatch
    }
    return init
  })
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const title = mode === 'ready_to_send' ? 'Mark Ready to Send' : 'Dispatch Supplies'

  async function handleSave() {
    setSaving(true)
    setError('')
    try {
      let skipped = 0
      for (const item of items) {
        const qty = quantities[item.id] ?? 0
        if (mode === 'ready_to_send') {
          await markReadyToSend(accountId, item.id, locationId, byId, byName, notes || undefined)
        } else {
          if (qty <= 0) { skipped++; continue }
          await dispatchItem(accountId, item.id, locationId, qty, byId, byName, notes || undefined)
        }
      }
      // Notify shop of dispatch
      const dispatchedItems = items.filter(i => (mode === 'dispatch') && (quantities[i.id] ?? 0) > 0)
      if (mode === 'dispatch' && dispatchedItems.length > 0) {
        const first = dispatchedItems[0]
        const summary = dispatchedItems.length === 1
          ? `${first.snapshot.displayName} — ${quantities[first.id]} ${first.snapshot.unitName} dispatched.`
          : `${dispatchedItems.length} supply items have been dispatched to your shop.`
        await notifyLocation(
          accountId, locationId, locationName ?? locationId,
          'wish_list_dispatched',
          'Supplies are on their way',
          summary,
          `wish_list_dispatch_${accountId}_${locationId}_${Date.now()}`,
          {}
        ).catch(() => {})
      }
      onSaved()
      if (skipped > 0) alert(`${skipped} item(s) skipped (qty was 0).`)
    } catch (e: any) {
      setError(e.message ?? 'Failed to save. Please try again.')
    }
    setSaving(false)
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl max-h-[85vh] flex flex-col">
        {/* Handle */}
        <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mt-3 flex-shrink-0" />

        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-gray-100 flex-shrink-0">
          <h2 className="font-bold text-gray-900">{title}</h2>
          <button onClick={onClose} className="p-2 text-gray-400"><X size={20} /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Item rows */}
          {items.map(item => {
            const f = computeFulfilment({ quantity: item.quantity, approvedQuantity: (item as any).approvedQuantity, totalDispatchedQty: (item as any).totalDispatchedQty ?? 0, totalReceivedQty: (item as any).totalReceivedQty ?? 0 })
            return (
              <div key={item.id} className="bg-gray-50 rounded-2xl p-4">
                <div className="flex items-center gap-3 mb-3">
                  {item.snapshot.imageUrl
                    ? <img src={item.snapshot.imageUrl} className="w-10 h-10 rounded-lg object-cover flex-shrink-0" />
                    : <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0"><Package size={16} className="text-gray-300" /></div>}
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm text-gray-900 truncate">{item.snapshot.displayName}</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Approved: {f.approved} · Dispatched: {f.dispatched} · Remaining: {f.remainingToDispatch} {item.snapshot.unitAbbreviation ?? item.snapshot.unitName}
                    </p>
                  </div>
                </div>

                {mode === 'dispatch' && (
                  <div>
                    <label className="text-xs text-gray-500 mb-1 block">Quantity to dispatch</label>
                    <div className="flex items-center gap-3">
                      <div className="flex items-center border border-gray-200 bg-white rounded-xl overflow-hidden">
                        <button onClick={() => setQuantities(q => ({ ...q, [item.id]: Math.max(0, (q[item.id] ?? 0) - 1) }))}
                          className="px-3 py-2.5 text-gray-400 hover:bg-gray-50 font-bold text-lg leading-none">−</button>
                        <input type="number" value={quantities[item.id] ?? 0} min={0} max={f.remainingToDispatch}
                          onChange={e => setQuantities(q => ({ ...q, [item.id]: Math.min(f.remainingToDispatch, parseInt(e.target.value) || 0) }))}
                          className="w-16 text-center font-bold text-base text-gray-900 py-2.5 border-x border-gray-200 outline-none" />
                        <button onClick={() => setQuantities(q => ({ ...q, [item.id]: Math.min(f.remainingToDispatch, (q[item.id] ?? 0) + 1) }))}
                          className="px-3 py-2.5 text-gray-400 hover:bg-gray-50 font-bold text-lg leading-none">+</button>
                      </div>
                      <span className="text-sm text-gray-500">{item.snapshot.unitAbbreviation ?? item.snapshot.unitName}</span>
                      <button onClick={() => setQuantities(q => ({ ...q, [item.id]: f.remainingToDispatch }))}
                        className="text-xs text-navy">All ({f.remainingToDispatch})</button>
                    </div>
                  </div>
                )}

                {mode === 'ready_to_send' && (
                  <p className="text-xs text-green-600">Will be marked as Ready to Send — no quantity change.</p>
                )}
              </div>
            )
          })}

          {/* Notes */}
          <div>
            <label className="text-xs text-gray-500 mb-1 block">{mode === 'dispatch' ? 'Dispatch notes' : 'Notes'} (optional)</label>
            <textarea value={notes} onChange={e => setNotes(e.target.value)}
              placeholder="e.g. Packed in blue bag. Missing item X — will follow."
              rows={2}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20 resize-none" />
          </div>

          {error && <p className="text-sm text-red-500 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{error}</p>}
        </div>

        <div className="px-5 pb-10 pt-3 border-t border-gray-100 flex-shrink-0">
          <button onClick={handleSave} disabled={saving}
            className="w-full bg-navy text-white py-4 rounded-2xl font-bold text-base disabled:opacity-40 flex items-center justify-center gap-2">
            {saving ? 'Saving…' : <><Check size={18} /> {mode === 'ready_to_send' ? 'Mark Ready to Send' : `Dispatch ${items.length > 1 ? `${items.length} items` : 'Item'}`}</>}
          </button>
        </div>
      </div>
    </div>
  )
}
