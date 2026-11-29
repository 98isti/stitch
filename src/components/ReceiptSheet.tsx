import { useState } from 'react'
import { confirmReceipt, computeFulfilment, bulkConfirmReceipt } from '../lib/fulfilment'
import { notifyManagement } from '../lib/notifications'
import type { WishListRequestItem } from '../lib/wishlist'
import { X, Check, Package } from 'lucide-react'

interface Props {
  items: WishListRequestItem[]  // 1 for single, multiple for bulk
  accountId: string
  locationId: string
  locationName?: string
  byId: string   // staff session ID
  byName: string
  onClose: () => void
  onSaved: () => void
}

export default function ReceiptSheet({ items, accountId, locationId, locationName, byId, byName, onClose, onSaved }: Props) {
  const isBulk = items.length > 1

  // Per-item quantity defaults to awaitingReceipt
  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {}
    for (const item of items) {
      const { awaitingReceipt } = computeFulfilment({
        quantity: item.quantity,
        approvedQuantity: (item as any).approvedQuantity,
        totalDispatchedQty: (item as any).totalDispatchedQty ?? 0,
        totalReceivedQty: (item as any).totalReceivedQty ?? 0,
      })
      init[item.id] = awaitingReceipt
    }
    return init
  })
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function handleSave() {
    setSaving(true)
    setError('')
    try {
      const hasIssues = notes.toLowerCase().includes('missing') || notes.toLowerCase().includes('damaged') || notes.toLowerCase().includes('wrong') || notes.toLowerCase().includes('incorrect')
      const notifType = hasIssues ? 'wish_list_receipt_issue' : 'wish_list_receipt_confirmed'
      const notifTitle = hasIssues ? 'Receipt issue reported' : 'Supplies received'
      const notifDesc = isBulk
        ? `${items.length} supply items received by ${locationId}${notes ? ': ' + notes.slice(0, 80) : ''}.`
        : `${items[0].snapshot.displayName} received by ${locationId}${notes ? ': ' + notes.slice(0, 80) : ''}.`
      notifyManagement(accountId, notifType, notifTitle, notifDesc,
        `wish_list_receipt_${accountId}_${locationId}_${Date.now()}`,
        { locationId, locationName: locationName ?? locationId, priority: hasIssues ? 'urgent' : 'normal' }
      ).catch(() => {})
      if (isBulk) {
        const payload = items
          .map(i => ({ itemId: i.id, qty: quantities[i.id] ?? 0 }))
          .filter(x => x.qty > 0)
        const result = await bulkConfirmReceipt(accountId, payload, locationId, byId, byName, notes || undefined)
        onSaved()
        if (result.skipped > 0) alert(`${result.skipped} item(s) could not be confirmed.`)
      } else {
        const item = items[0]
        await confirmReceipt(accountId, item.id, locationId, quantities[item.id] ?? 0, byId, byName, notes || undefined)
        onSaved()
      }
    } catch (e: any) {
      setError(e.message ?? 'Failed to confirm receipt. Please try again.')
    }
    setSaving(false)
  }

  const totalItems = items.filter(i => (quantities[i.id] ?? 0) > 0).length

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl max-h-[85vh] flex flex-col">
        <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mt-3 flex-shrink-0" />

        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-gray-100 flex-shrink-0">
          <div>
            <h2 className="font-bold text-gray-900">Confirm Receipt</h2>
            {isBulk && <p className="text-xs text-gray-400 mt-0.5">{items.length} items arriving together</p>}
          </div>
          <button onClick={onClose} className="p-2 text-gray-400"><X size={20} /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {items.map(item => {
            const f = computeFulfilment({
              quantity: item.quantity,
              approvedQuantity: (item as any).approvedQuantity,
              totalDispatchedQty: (item as any).totalDispatchedQty ?? 0,
              totalReceivedQty: (item as any).totalReceivedQty ?? 0,
            })
            const dispatchNotes = (item as any).lastDispatchNotes
            return (
              <div key={item.id} className="bg-gray-50 rounded-2xl p-4">
                <div className="flex items-center gap-3 mb-3">
                  {item.snapshot.imageUrl
                    ? <img src={item.snapshot.imageUrl} className="w-10 h-10 rounded-lg object-cover flex-shrink-0" />
                    : <div className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0"><Package size={16} className="text-gray-300" /></div>}
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm text-gray-900 truncate">{item.snapshot.displayName}</p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Dispatched: {f.dispatched} · Received so far: {f.received} · Awaiting: {f.awaitingReceipt} {item.snapshot.unitAbbreviation ?? item.snapshot.unitName}
                    </p>
                    {dispatchNotes && <p className="text-xs text-blue-600 mt-0.5 italic">📋 {dispatchNotes}</p>}
                  </div>
                </div>

                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Quantity received</label>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center border border-gray-200 bg-white rounded-xl overflow-hidden">
                      <button onClick={() => setQuantities(q => ({ ...q, [item.id]: Math.max(0, (q[item.id] ?? 0) - 1) }))}
                        className="px-3 py-2.5 text-gray-400 hover:bg-gray-50 font-bold text-lg leading-none">−</button>
                      <input type="number" value={quantities[item.id] ?? 0} min={0} max={f.awaitingReceipt}
                        onChange={e => setQuantities(q => ({ ...q, [item.id]: Math.min(f.awaitingReceipt, parseInt(e.target.value) || 0) }))}
                        className="w-16 text-center font-bold text-base text-gray-900 py-2.5 border-x border-gray-200 outline-none" />
                      <button onClick={() => setQuantities(q => ({ ...q, [item.id]: Math.min(f.awaitingReceipt, (q[item.id] ?? 0) + 1) }))}
                        className="px-3 py-2.5 text-gray-400 hover:bg-gray-50 font-bold text-lg leading-none">+</button>
                    </div>
                    <span className="text-sm text-gray-500">{item.snapshot.unitAbbreviation ?? item.snapshot.unitName}</span>
                    {f.awaitingReceipt > 0 && (q => q < f.awaitingReceipt)(quantities[item.id] ?? 0) && (
                      <span className="text-xs text-orange-500">Partial</span>
                    )}
                  </div>
                </div>
              </div>
            )
          })}

          <div>
            <label className="text-xs text-gray-500 mb-1 block">Notes (optional — mention missing or damaged items)</label>
            <textarea value={notes} onChange={e => setNotes(e.target.value)}
              placeholder="e.g. 2 cones arrived damaged. Only 4 of 6 thread cones received."
              rows={2}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20 resize-none" />
          </div>

          {error && <p className="text-sm text-red-500 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{error}</p>}
        </div>

        <div className="px-5 pb-10 pt-3 border-t border-gray-100 flex-shrink-0">
          <button onClick={handleSave}
            disabled={saving || items.every(i => (quantities[i.id] ?? 0) === 0)}
            className="w-full bg-green-500 text-white py-4 rounded-2xl font-bold text-base disabled:opacity-40 flex items-center justify-center gap-2">
            {saving ? 'Confirming…' : <><Check size={18} /> Confirm Receipt{isBulk ? ` (${totalItems} item${totalItems !== 1 ? 's' : ''})` : ''}</>}
          </button>
        </div>
      </div>
    </div>
  )
}
