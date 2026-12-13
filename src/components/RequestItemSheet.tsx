import { useState } from 'react'
import { applyManagementAction, canTransition, type WishListRequestItem, type RequestStatus } from '../lib/wishlist'
import { notifyLocation } from '../lib/notifications'
import { X, Package, Zap, Check, ChevronDown, ChevronUp } from 'lucide-react'

const STATUS_LABELS: Record<RequestStatus, string> = {
  requested: 'New', approved: 'Approved', on_hold: 'On Hold', rejected: 'Rejected',
  ready_to_send: 'Ready', on_the_way: 'On the Way', received: 'Received',
}

function formatDate(ts: any) {
  if (!ts?.toDate) return '—'
  return new Date(ts.toDate()).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

interface Props {
  item: WishListRequestItem
  accountId: string
  currentUserId: string
  currentUserName: string
  onClose: () => void
  onSaved: () => void
}

export default function RequestItemSheet({ item, accountId, currentUserId, currentUserName, onClose, onSaved }: Props) {
  const currentStatus = item.status as RequestStatus

  const [action, setAction] = useState<RequestStatus | null>(null)
  const [approvedQty, setApprovedQty] = useState<number>((item as any).approvedQuantity ?? item.quantity)
  const [comment, setComment] = useState('')
  const [rejectionReason, setRejectionReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [error, setError] = useState('')

  const history: any[] = (item as any).statusHistory ?? []

  const availableActions: { status: RequestStatus; label: string; colour: string }[] = ([
    { status: 'approved', label: 'Approve', colour: 'bg-green-500 text-white' },
    { status: 'on_hold', label: 'Hold', colour: 'bg-orange-500 text-white' },
    { status: 'rejected', label: 'Reject', colour: 'bg-red-500 text-white' },
    { status: 'requested', label: 'Return to New', colour: 'border border-gray-300 text-gray-600' },
  ] as {status:RequestStatus;label:string;colour:string}[]).filter(a => canTransition(currentStatus, a.status))

  async function handleSave() {
    if (!action) return
    if (action === 'rejected' && !rejectionReason.trim()) {
      setError('A reason is required when rejecting a request.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await applyManagementAction(accountId, item.id, {
        status: action,
        approvedQuantity: action === 'approved' ? approvedQty : undefined,
        comment: comment.trim() || undefined,
        rejectionReason: action === 'rejected' ? rejectionReason.trim() : undefined,
        reviewedByName: currentUserName,
      }, currentUserId)
      // Notify shop of approval or rejection
      if ((action === 'approved' || action === 'rejected') && item.locationId) {
        await notifyLocation(
          accountId, item.locationId, (item as any).locationName ?? item.locationId,
          action === 'approved' ? 'wish_list_approved' : 'wish_list_rejected',
          action === 'approved' ? 'Supply request approved' : 'Supply request not approved',
          action === 'approved'
            ? `${item.snapshot.displayName} — ${approvedQty} ${item.snapshot.unitName} approved.`
            : `${item.snapshot.displayName} — ${rejectionReason || "See management for details."}`,
          `wish_list_${action}_${item.id}_${Date.now()}`,
          { relatedId: item.id, priority: 'normal' }
        ).catch(() => {})
      }
      onSaved()
    } catch (e: any) {
      setError(e.message ?? 'Failed to update. Please try again.')
    }
    setSaving(false)
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl max-h-[92vh] flex flex-col">
        {/* Handle */}
        <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mt-3 flex-shrink-0" />

        {/* Header */}
        <div className="flex items-start gap-3 px-5 pt-4 pb-3 border-b border-gray-100 flex-shrink-0">
          {item.snapshot.imageUrl
            ? <img src={item.snapshot.imageUrl} className="w-12 h-12 rounded-xl object-cover flex-shrink-0" />
            : <div className="w-12 h-12 rounded-xl bg-gray-100 flex items-center justify-center flex-shrink-0"><Package size={20} className="text-gray-300" /></div>}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {item.isCustom && <span className="text-xs bg-orange-100 text-orange-600 px-1.5 py-0.5 rounded-full">Custom</span>}
              {item.isUrgent && <Zap size={13} className="text-orange-500 fill-orange-500 flex-shrink-0" />}
              <h2 className="font-bold text-gray-900 text-sm truncate">{item.snapshot.displayName}</h2>
            </div>
            <p className="text-xs text-gray-500 mt-0.5">{(item as any).locationName ?? item.locationId}</p>
            <div className="flex items-center gap-2 mt-1">
              <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${
                currentStatus === 'requested' ? 'bg-blue-50 border-blue-200 text-blue-600' :
                currentStatus === 'approved'  ? 'bg-green-50 border-green-200 text-green-600' :
                currentStatus === 'on_hold'   ? 'bg-orange-50 border-orange-200 text-orange-600' :
                'bg-red-50 border-red-200 text-red-600'
              }`}>{STATUS_LABELS[currentStatus]}</span>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400 flex-shrink-0"><X size={20} /></button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">

          {/* Request details */}
          <div className="bg-gray-50 rounded-2xl px-4 py-3 space-y-1.5 text-sm">
            <div className="flex justify-between">
              <span className="text-gray-500">Requested by</span>
              <span className="font-medium text-gray-900">{item.submittedByName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Date</span>
              <span className="font-medium text-gray-900">{formatDate((item as any).submittedAt)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Requested qty</span>
              <span className="font-medium text-gray-900">{item.quantity} {item.snapshot.unitName}{item.snapshot.packSize ? ` (${item.snapshot.packSize}/pack)` : ''}</span>
            </div>
            {(item as any).approvedQuantity != null && (
              <div className="flex justify-between">
                <span className="text-gray-500">Approved qty</span>
                <span className="font-bold text-green-600">{(item as any).approvedQuantity} {item.snapshot.unitName}</span>
              </div>
            )}
            {item.snapshot.attributeLabels && Object.keys(item.snapshot.attributeLabels).length > 0 && (
              <div className="pt-1 border-t border-gray-200">
                <p className="text-gray-500 text-xs mb-0.5">Variant</p>
                <div className="flex flex-wrap gap-1.5 mt-0.5">
                  {Object.entries(item.snapshot.attributeLabels).map(([k, v]) => (
                    <span key={k} className="text-xs bg-indigo-50 text-indigo-700 px-2 py-1 rounded-lg font-semibold">{k}: {v}</span>
                  ))}
                </div>
              </div>
            )}
            {item.notes && (
              <div className="pt-1 border-t border-gray-200">
                <p className="text-gray-500 text-xs mb-0.5">Staff note</p>
                <p className="text-gray-700 italic text-xs">"{item.notes}"</p>
              </div>
            )}
            {(item as any).rejectionReason && (
              <div className="pt-1 border-t border-gray-200">
                <p className="text-gray-500 text-xs mb-0.5">Rejection reason</p>
                <p className="text-red-500 text-xs">{(item as any).rejectionReason}</p>
              </div>
            )}
            {(item as any).comment && (
              <div className="pt-1 border-t border-gray-200">
                <p className="text-gray-500 text-xs mb-0.5">Management comment</p>
                <p className="text-gray-700 text-xs">{(item as any).comment}</p>
              </div>
            )}
          </div>

          {/* Status history */}
          {history.length > 0 && (
            <div>
              <button onClick={() => setShowHistory(v => !v)}
                className="flex items-center gap-1.5 text-xs text-gray-500 font-semibold">
                {showHistory ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                History ({history.length})
              </button>
              {showHistory && (
                <div className="mt-2 space-y-1.5">
                  {history.map((h, i) => (
                    <div key={i} className="flex items-start gap-2 text-xs text-gray-500">
                      <span className="font-semibold text-gray-700 w-16 flex-shrink-0">{STATUS_LABELS[h.status as RequestStatus]}</span>
                      <span>{h.byName} · {formatDate(h.at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Action selection */}
          {availableActions.length > 0 && (
            <div>
              <p className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-2">Action</p>
              <div className="flex gap-2 flex-wrap">
                {availableActions.map(a => (
                  <button key={a.status} onClick={() => setAction(action === a.status ? null : a.status)}
                    className={`px-4 py-2 rounded-xl text-sm font-semibold border transition ${action === a.status ? a.colour + ' ring-2 ring-offset-1 ring-navy/30' : a.colour.includes('border') ? a.colour : 'bg-white border border-gray-200 text-gray-600'}`}>
                    {a.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Approve qty */}
          {action === 'approved' && (
            <div>
              <label className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-2 block">
                Approved Quantity <span className="font-normal normal-case">(requested: {item.quantity} {item.snapshot.unitName})</span>
              </label>
              <div className="flex items-center gap-3">
                <div className="flex items-center border border-gray-200 rounded-xl overflow-hidden">
                  <button onClick={() => setApprovedQty(q => Math.max(1, q - 1))}
                    className="px-4 py-3 text-gray-400 hover:bg-gray-50 font-bold text-xl leading-none">−</button>
                  <input type="number" value={approvedQty} min={1}
                    onChange={e => setApprovedQty(parseInt(e.target.value) || 1)}
                    className="w-20 text-center font-bold text-lg text-gray-900 py-3 border-x border-gray-200 outline-none" />
                  <button onClick={() => setApprovedQty(q => q + 1)}
                    className="px-4 py-3 text-gray-400 hover:bg-gray-50 font-bold text-xl leading-none">+</button>
                </div>
                <span className="text-sm text-gray-500">{item.snapshot.unitName}</span>
              </div>
            </div>
          )}

          {/* Rejection reason */}
          {action === 'rejected' && (
            <div>
              <label className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-1 block">
                Reason for rejection <span className="text-red-500">*</span>
              </label>
              <input value={rejectionReason} onChange={e => setRejectionReason(e.target.value)}
                placeholder="e.g. Already in stock, out of budget…"
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20" />
            </div>
          )}

          {/* Comment */}
          {action && (
            <div>
              <label className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-1 block">
                Comment (optional)
              </label>
              <textarea value={comment} onChange={e => setComment(e.target.value)}
                placeholder="Leave a note for the staff member…"
                rows={2}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-navy/20 resize-none" />
            </div>
          )}

          {error && <p className="text-sm text-red-500 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{error}</p>}
        </div>

        {/* Save button */}
        {action && (
          <div className="px-5 pb-10 pt-3 border-t border-gray-100 flex-shrink-0">
            <button onClick={handleSave} disabled={saving || (action === 'rejected' && !rejectionReason.trim())}
              className="w-full bg-navy text-white py-4 rounded-2xl font-bold text-base disabled:opacity-40 flex items-center justify-center gap-2">
              {saving ? 'Saving…' : <><Check size={18} /> Confirm {STATUS_LABELS[action]}</>}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
