import { useState, useEffect } from 'react'
import { Phone, ChevronDown, Pencil, Tag, Receipt } from 'lucide-react'
import { doc, getDoc, getDocs, updateDoc, addDoc, collection, serverTimestamp } from 'firebase/firestore'
import SplitPaymentSheet from './SplitPaymentSheet'
import ConfirmDialog from './ConfirmDialog'
import RedoSheet from './RedoSheet'
import CancelOrderSheet from './CancelOrderSheet'
import { usePrinter } from '../context/PrinterContext'

import { db } from '../lib/firebase'

/** Compute physical piece count from a raw stored items array.
 *  Uses stored pieceCount when available; falls back to garmentId-grouped calculation.
 */
function computeReceiptPieceCount(items: any[], storedPieceCount?: number | null): number {
  if (storedPieceCount != null && storedPieceCount > 0) return storedPieceCount
  const groups = new Map<string, any[]>()
  for (const item of items) {
    const key = item.garmentId ?? item.id ?? '_'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(item)
  }
  let total = 0
  for (const group of groups.values()) {
    const maxQty  = group.reduce((m: number, i: any) => Math.max(m, i.quantity ?? 1), 0)
    const maxComp = group.reduce((m: number, i: any) => Math.max(m, i.components?.length ?? 1), 1)
    total += maxQty * maxComp
  }
  return total
}
import { withRetry } from '../lib/withRetry'
import { useStaff } from '../context/StaffContext'
import { useAccountProfile } from '../hooks/useAccountProfile'

/** Map a saved order item to the receipt item shape used by buildReceipt.
 *  Adds fabric price and stain surcharges ($2 each) to the base unitPrice,
 *  matching the formula used at checkout in POSPage.
 *  extras carry their own price and are unchanged.
 */
function toReceiptItem(i: any) {
  return {
    garmentId:  i.garmentId,
    category:   i.category,
    name:       i.name,
    qty:        i.quantity,
    unitPrice:  (i.unitPrice ?? 0) + (i.fabric?.price ?? 0) + (i.stains?.length ?? 0) * 2,
    note:       i.note,
    extras:     i.extras     ?? [],
    components: i.components ?? [],
  }
}

interface OrderItem {
  id: string; garmentId?: string; category: string; name: string; quantity: number; unitPrice: number; note: string; components?: string[]; extras?: { name: string; price: number }[]
}

interface OrderDoc {
  voucherCode?: string
  voucherDeduction?: number
  id: string
  orderNumberString: string
  customerName: string
  customerPhone: string
  orderDate: string
  createdAt?: { seconds: number } | null
  completedBy?: string
  orderNote?: string
  servedBy?: string
  barcode?: string
  pickupDate: string
  redoReason?: string
  redoReceivedDate?: string
  redoPickupDate?: string
  originalPickupDate?: string
  cancelReason?: string
  cancelledBy?: string
  cancelledAt?: any
  refundAmount?: number
  refundReason?: string
  refundedBy?: string
  refundedAt?: any
  orderAmount: number
  paidAmount: number
  stillDueAmount: number
  isPaid: boolean
  status: string
  location: string
  paymentMethod: string
  items: string
  subTotalAmount: number
  discountApplied?: number
  locationId?: string
  pieceCount?: number
  billedToPartnerId?: string
  billedToPartnerName?: string
  partnerAmountOwed?: number
  partnerInvoiceId?: string | null
  garmentStatuses?: Record<string, string>
  shopType?: string
  conveyorSlotNumber?: string          // legacy single slot
  conveyorSlotNumbers?: string[]       // multi-slot array (new)
  conveyorAssignedBy?: string
  conveyorAssignedAt?: { seconds: number } | null
}

const STATUS_OPTIONS = ['In progress', 'Ready for Pick Up', 'Picked Up', 'Redo', 'Cancelled']

function formatDate(str: string) {
  if (!str) return '—'
  try { return new Date(str).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) }
  catch { return str }
}

function formatDateTime(str: string) {
  if (!str) return '—'
  try { return new Date(str).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' }) }
  catch { return str }
}

function formatTime(ts?: { seconds: number } | null) {
  if (!ts?.seconds) return ''
  return new Date(ts.seconds * 1000).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase()
}

interface Props {
  orderId: string | null
  accountId: string | null
  onClose: () => void
  onEdit?: (orderId: string) => void
  readOnly?: boolean
}

const SMS_WORKER_URL = 'https://stitch-sms.supto98.workers.dev'

// ── Cash Change Calculator (Order Detail) ────────────────────────────────────
function CashChangePanelDetail({ due, onConfirm, onBack }: {
  due: number; onConfirm: () => void; onBack: () => void
}) {
  const [received, setReceived] = useState('')
  const amount = parseFloat(received) || 0
  const change = amount - due
  const short  = due - amount
  return (
    <div className="flex flex-col gap-3">
      <div className="text-center mb-1">
        <p className="text-gray-400 text-xs">Amount due</p>
        <p className="text-xl font-bold text-gray-900">${due.toFixed(2)}</p>
      </div>
      <input
        type="number" inputMode="decimal" value={received}
        onChange={e => setReceived(e.target.value)} placeholder="Cash received"
        autoFocus
        className="w-full text-center text-3xl font-bold border-2 border-gray-200 rounded-2xl py-4 focus:outline-none focus:border-navy"
      />
      <button
        onClick={() => setReceived(due.toFixed(2))}
        className="text-navy text-sm font-medium underline mt-0.5">
        Use exact amount
      </button>
      {received !== '' && (
        change >= 0 ? (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 text-center">
            <p className="text-xs text-emerald-600 font-medium">Change to return</p>
            <p className="text-2xl font-bold text-emerald-600">${change.toFixed(2)}</p>
          </div>
        ) : (
          <div className="bg-red-50 border border-red-200 rounded-2xl px-4 py-3 text-center">
            <p className="text-xs text-red-500 font-medium">Short by</p>
            <p className="text-2xl font-bold text-red-500">${short.toFixed(2)}</p>
          </div>
        )
      )}
      <button onClick={onConfirm} disabled={amount < due}
        className="w-full py-4 rounded-2xl bg-gray-800 text-white font-bold disabled:opacity-30 transition-opacity">
        Confirm Cash Payment
      </button>
      <button onClick={onBack} className="w-full py-2 text-sm text-gray-400 hover:text-gray-600">← Back</button>
    </div>
  )
}

export default function OrderDetailSheet({ orderId, accountId, onClose, onEdit, readOnly = false }: Props) {
  const { staff } = useStaff()
  const accountProfile = useAccountProfile(accountId)
  const [order, setOrder] = useState<OrderDoc | null>(null)
  const [locationData, setLocationData] = useState<any>(null)
  // If order has shopType set → trust it (immutable snapshot)
  // If missing (old order / data gap) → fall back to current location's shopType
  const isDryCleaning = order?.shopType
    ? order.shopType === 'dryCleaning'
    : locationData?.shopType === 'dryCleaning'
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmDialog, setConfirmDialog] = useState<{ message: string; subMessage?: string; onConfirm: () => void } | null>(null)
  const [showStatusMenu, setShowStatusMenu] = useState(false)
  const [showSplit, setShowSplit] = useState(false)
  const [showRedoSheet, setShowRedoSheet] = useState(false)
  const [showCancelSheet, setShowCancelSheet] = useState(false)
  const printer = usePrinter()
  const [showPaymentPrompt, setShowPaymentPrompt] = useState(false)
  const [showCashChange, setShowCashChange] = useState(false)
  const [garmentStatuses, setGarmentStatuses] = useState<Record<string, string>>({})
  const [activeGarmentMenu, setActiveGarmentMenu] = useState<string | null>(null)
  const [dropdownPos, setDropdownPos] = useState<{ top: number; right: number } | null>(null)
  const [garmentReadyId, setGarmentReadyId] = useState<string | null>(null)
  const [showCompletedByPopup, setShowCompletedByPopup] = useState(false)
  const [staffList, setStaffList] = useState<string[]>([])
  const [selectedEmployee, setSelectedEmployee] = useState('Select Your Name')
  const [showConveyorSlotPopup, setShowConveyorSlotPopup] = useState(false)
  const [conveyorSlots, setConveyorSlots] = useState<string[]>([''])

  // Block auto-update reloads while a payment operation is in progress.
  // Covers payments from Orders and Pickup screens (not just POSPage).
  useEffect(() => {
    ;(window as any).__STITCH_OP_BUSY__ = (
      showPaymentPrompt || showCashChange || showSplit || saving
    )
    return () => { ;(window as any).__STITCH_OP_BUSY__ = false }
  }, [showPaymentPrompt, showCashChange, showSplit, saving])

  useEffect(() => {
    setOrder(null)
    setShowStatusMenu(false)
    setShowPaymentPrompt(false)
    setShowCashChange(false)
    setShowCompletedByPopup(false)
    setShowConveyorSlotPopup(false)
    setConveyorSlots([''])
    setSelectedEmployee('Select Your Name')
    setShowSplit(false)
    if (!orderId || !accountId) { return }
    setLoading(true)
    withRetry(() => getDoc(doc(db, 'accounts', accountId, 'orders', orderId)))
      .then(snap => {
        if (snap.exists()) {
          const orderData = { id: snap.id, ...snap.data() } as OrderDoc
          setOrder(orderData)
          setGarmentStatuses(orderData.garmentStatuses ?? {})
          setActiveGarmentMenu(null)
          setDropdownPos(null)
          // Fetch location doc for correct businessName + SMS settings.
          // Use locationId if present (new orders), else query by location name (old orders).
          if (orderData.locationId) {
            withRetry(() => getDoc(doc(db, `accounts/${accountId}/locations/${orderData.locationId}`)))
              .then(s => { if (s.exists()) setLocationData(s.data()) })
              .catch(() => {})
          } else if (orderData.location) {
            // Old orders don't have locationId — query by name
            import('firebase/firestore').then(({ collection: col, query: q, where, getDocs: gd }) => {
              gd(q(col(db, 'accounts', accountId, 'locations'), where('name', '==', orderData.location)))
                .then(snap => { if (!snap.empty) setLocationData(snap.docs[0].data()) })
                .catch(() => {})
            })
          }
        }
        setLoading(false)
      }).catch(() => setLoading(false))
  }, [orderId, accountId])

  async function updateStatus(status: string) {
    if (!accountId || !orderId || !order) return
    setShowStatusMenu(false)
    // "Ready for Pick Up" — dry cleaning shows conveyor slot, alterations shows employee selection
    if (status === 'Ready for Pick Up') {
      if (isDryCleaning) {
        setConveyorSlots([''])
        setShowConveyorSlotPopup(true)
        return
      }
      setSaving(true)
      try {
        const snap = await withRetry(() => getDocs(collection(db, 'accounts', accountId, 'staff')))
        const names = snap.docs
          .map(d => { const s = d.data(); return `${s.firstName} ${s.lastName}`.trim() })
          .filter(Boolean)
          .sort()
        setStaffList(names)
        setSelectedEmployee('Select Your Name')
        setShowCompletedByPopup(true)
      } finally { setSaving(false) }
      return
    }
    // Redo — open RedoSheet for reason + new pickup date
    if (status === 'Redo') {
      setShowRedoSheet(true)
      return
    }
    // Cancel — open CancelSheet
    if (status === 'Cancelled') {
      setShowCancelSheet(true)
      return
    }
    // Warn if marking Picked Up with outstanding balance
    if (status === 'Picked Up' && order.stillDueAmount > 0) {
      setConfirmDialog({
        message: 'Outstanding Balance',
        subMessage: `This order has $${order.stillDueAmount.toFixed(2)} still due. Mark as Picked Up anyway?`,
        onConfirm: async () => {
          setConfirmDialog(null)
          setSaving(true)
          try {
            await updateDoc(doc(db, 'accounts', accountId, 'orders', orderId), { status, updatedAt: serverTimestamp() })
            setOrder(o => o ? { ...o, status } : o)
          } finally { setSaving(false) }
        },
      })
      return
    }
    setSaving(true)
    try {
      // Sync garment statuses — update all except those already "Cancelled"
      const newGarmentStatuses = { ...garmentStatuses }
      Object.keys(newGarmentStatuses).forEach(gid => {
        if (newGarmentStatuses[gid] !== 'Cancelled') newGarmentStatuses[gid] = status
      })
      await updateDoc(doc(db, 'accounts', accountId, 'orders', orderId), {
        status, garmentStatuses: newGarmentStatuses, updatedAt: serverTimestamp(),
      })
      setOrder(o => o ? { ...o, status } : o)
      setGarmentStatuses(newGarmentStatuses)
    } finally { setSaving(false) }
  }


  async function confirmConveyorSlot() {
    const validSlots = conveyorSlots.map(s => s.trim()).filter(Boolean)
    if (!validSlots.length || !accountId || !orderId || !order) return
    setSaving(true)
    try {
      const assignedBy = staff?.name ?? ''
      await updateDoc(doc(db, 'accounts', accountId, 'orders', orderId), {
        status: 'Ready for Pick Up',
        conveyorSlotNumbers: validSlots,
        conveyorSlotNumber: validSlots[0], // backward compat
        conveyorAssignedBy: assignedBy,
        conveyorAssignedAt: serverTimestamp(),
        jobCompletedDate: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      setOrder(o => o ? { ...o, status: 'Ready for Pick Up', conveyorSlotNumbers: validSlots, conveyorSlotNumber: validSlots[0], conveyorAssignedBy: assignedBy } : o)
      setShowConveyorSlotPopup(false)
      if (order.customerPhone && accountProfile) {
        const smsSettings = locationData?.sms || (accountProfile as any).sms
        const senderName = smsSettings?.senderName || ''
        if (senderName) {
          const template = smsSettings?.template ||
            'Hi {firstName}, your order at {businessName} is ready for pick-up! Order: {orderNumber}. {balance}'
          fetch(SMS_WORKER_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              to: order.customerPhone,
              senderName,
              template,
              firstName: order.customerName || 'there',
              orderNumber: order.orderNumberString,
              businessName: locationData?.businessName || accountProfile.businessName || 'Us',
              stillDueAmount: order.stillDueAmount,
            })
          }).then(r => r.json()).then(d => console.log('[SMS]', d)).catch(e => console.error('[SMS]', e))
        }
      }
    } finally { setSaving(false) }
  }

  async function confirmReadyForPickup() {
    if (!accountId || !orderId || !order || selectedEmployee === 'Select Your Name') return
    setSaving(true)
    // If triggered by a garment item (not the whole order)
    if (garmentReadyId) {
      try {
        await updateGarmentStatus(garmentReadyId, 'Ready for Pick Up')
        setGarmentReadyId(null)
        setShowCompletedByPopup(false)
        // Send SMS
        if (order.customerPhone && accountProfile) {
          const smsSettings = locationData?.sms || (accountProfile as any).sms
          const senderName = smsSettings?.senderName || ''
          if (senderName) {
            const template = smsSettings?.template || 'Hi {firstName}, your order at {businessName} is ready for pick-up! Order: {orderNumber}. {balance}'
            fetch(SMS_WORKER_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ to: order.customerPhone, senderName, template,
                firstName: order.customerName || 'there', orderNumber: order.orderNumberString,
                businessName: locationData?.businessName || accountProfile.businessName || 'Us',
                stillDueAmount: order.stillDueAmount }) }).catch(() => {})
          }
        }
      } finally { setSaving(false) }
      return
    }
    try {
      await updateDoc(doc(db, 'accounts', accountId, 'orders', orderId), {
        status: 'Ready for Pick Up',
        completedBy: selectedEmployee,
        jobCompletedDate: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      setOrder(o => o ? { ...o, status: 'Ready for Pick Up', completedBy: selectedEmployee } : o)
      setShowCompletedByPopup(false)
      // Send SMS if customer has a phone number
      if (order.customerPhone && accountProfile) {
        const smsSettings = locationData?.sms || (accountProfile as any).sms
        const senderName = smsSettings?.senderName || ''
        if (senderName) {
          const template = smsSettings?.template ||
            'Hi {firstName}, your order at {businessName} is ready for pick-up! Order: {orderNumber}. {balance}'
          fetch(SMS_WORKER_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              to: order.customerPhone,
              senderName,
              template,
              firstName: order.customerName || 'there',
              orderNumber: order.orderNumberString,
              businessName: locationData?.businessName || accountProfile.businessName || 'Us',
              stillDueAmount: order.stillDueAmount,
            })
          }).then(r => r.json()).then(d => console.log('[SMS]', d)).catch(e => console.error('[SMS]', e))
        }
      }
    } finally { setSaving(false);  }
  }

  async function handleRedoConfirm(reason: string, newPickupDate: string) {
    if (!accountId || !orderId || !order) return
    setShowRedoSheet(false)
    setSaving(true)
    try {
      const today = new Date().toLocaleDateString('en-CA')
      await updateDoc(doc(db, 'accounts', accountId, 'orders', orderId), {
        status: 'Redo',
        redoReason: reason,
        redoReceivedDate: today,
        redoPickupDate: newPickupDate,
        redoTakenBy: staff?.name ?? '',
        // Update pickupDate to the new redo date so all Firestore queries
        // (calendars, today's-due, search) automatically find this order on
        // its actual due date.  The original date is preserved in
        // originalPickupDate for history and display (strikethrough).
        // On repeat redo: preserve the FIRST originalPickupDate so the true
        // original date is never overwritten.
        pickupDate: newPickupDate,
        originalPickupDate: order.originalPickupDate ?? order.pickupDate,
        updatedAt: serverTimestamp(),
      })
      setOrder(o => o ? { ...o, status: 'Redo', redoReason: reason, redoReceivedDate: today, redoPickupDate: newPickupDate, redoTakenBy: staff?.name ?? '', pickupDate: newPickupDate, originalPickupDate: o.originalPickupDate ?? o.pickupDate } : o)

      // Reprint labels with REDO flag
      await printer.printLabelsForOrder({
        orderNumberString: order.orderNumberString,
        customerName: order.customerName,
        pickupDate: newPickupDate,
        items: order.items,
        shopType: isDryCleaning ? 'dryCleaning' : 'alterations',
        isRedo: true,
        redoReason: reason,
      })

      // Reprint receipt with REDO info
      const items = JSON.parse(order.items || '[]')
      const subtotal = order.subTotalAmount ?? order.orderAmount
      const createdDate = order.createdAt ? new Date(order.createdAt.seconds * 1000) : new Date()
      const newPickupDateObj = new Date(newPickupDate)
      let locData: any = {}
      let acctData: any = {}
      try {
        const [acctSnap, locSnap] = await Promise.all([
          withRetry(() => getDoc(doc(db, `accounts/${accountId}`))),
          order.locationId ? withRetry(() => getDoc(doc(db, `accounts/${accountId}/locations/${order.locationId}`))) : Promise.resolve(null),
        ])
        if (acctSnap.exists()) acctData = acctSnap.data()
        if (locSnap?.exists()) locData = locSnap.data()
      } catch {}
      await printer.printReceipt({
        businessName: locData.businessName || acctData.businessName || order.location,
        locationName: order.location,
        locationAddress: [
          [locData.shopNumber, locData.shoppingCentre].filter(Boolean).join(' '),
          locData.streetAddress,
          [locData.suburb, locData.state, locData.postCode].filter(Boolean).join(' '),
        ].filter(Boolean).join('\n'),
        locationPhone: locData.phone || locData.businessPhone || '',
        abn: locData.abn || '',
        orderNumber: order.orderNumberString,
        orderDate: createdDate.toLocaleDateString('en-AU', { weekday:'long', day:'numeric', month:'long', year:'numeric' }),
        orderTime: createdDate.toLocaleTimeString('en-AU', { hour:'numeric', minute:'2-digit', hour12:true }),
        servedBy: order.servedBy || '',
        redoTakenBy: staff?.name ?? '',
        customerName: order.customerName,
        customerPhone: order.customerPhone ?? '',
        pickupDay: newPickupDateObj.toLocaleDateString('en-AU', { weekday:'long' }),
        pickupDateFull: newPickupDateObj.toLocaleDateString('en-AU', { day:'numeric', month:'long', year:'numeric' }),
        items: items.map(toReceiptItem),
        pieceCount: computeReceiptPieceCount(items, order.pieceCount),
        subtotal, discount: (order.discountApplied ?? 0) > 0 ? order.discountApplied : undefined,
        total: order.orderAmount, paidAmount: order.paidAmount, stillDue: order.stillDueAmount,
        paymentMethod: order.paymentMethod, orderNote: order.orderNote || undefined,
        barcode: order.barcode,
        isRedo: true,
        redoReason: reason,
        // originalPickupDate on the receipt should be the TRUE first original date.
        // On repeat redo, order.originalPickupDate already holds that; fall back
        // to order.pickupDate (which is still the pre-redo value at this point
        // in the function, before setOrder fires).
        originalPickupDate: order.originalPickupDate ?? order.pickupDate ?? '',
      })
    } finally { setSaving(false) }
  }

  async function handleCancelConfirm(reason: string) {
    if (!accountId || !orderId || !order) return
    setShowCancelSheet(false)
    setSaving(true)
    try {
      await updateDoc(doc(db, 'accounts', accountId, 'orders', orderId), {
        status: 'Cancelled',
        cancelReason: reason || null,
        cancelledBy: staff?.name || 'Unknown',
        cancelledAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      setOrder(o => o ? { ...o, status: 'Cancelled', cancelReason: reason, cancelledBy: staff?.name || 'Unknown' } : o)
    } finally { setSaving(false) }
  }


  async function printOrderReceipt(overrides: { paidAmount?: number; stillDue?: number; paymentMethod?: string } = {}) {
    if (!order || !accountId) return
    try {
      const items = JSON.parse(order.items || '[]')
      const subtotal = order.subTotalAmount ?? order.orderAmount
      const createdDate = order.createdAt ? new Date(order.createdAt.seconds * 1000) : new Date()
      const pickupDateObj = order.pickupDate ? new Date(order.pickupDate) : null
      let locData: any = {}; let acctData: any = {}
      try {
        const [acctSnap, locSnap] = await Promise.all([
          withRetry(() => getDoc(doc(db, `accounts/${accountId}`))),
          order.locationId ? withRetry(() => getDoc(doc(db, `accounts/${accountId}/locations/${order.locationId}`))) : Promise.resolve(null),
        ])
        if (acctSnap.exists()) acctData = acctSnap.data()
        if (locSnap?.exists()) locData = locSnap.data()
      } catch {}
      await printer.printReceipt({
        businessName: locData.businessName || acctData.businessName || order.location,
        locationName: order.location,
        locationAddress: [
          [locData.shopNumber, locData.shoppingCentre].filter(Boolean).join(' '),
          locData.streetAddress,
          [locData.suburb, locData.state, locData.postCode].filter(Boolean).join(' '),
        ].filter(Boolean).join('\n'),
        locationPhone: locData.phone || locData.businessPhone || '',
        abn: locData.abn || '',
        orderNumber: order.orderNumberString,
        orderDate: createdDate.toLocaleDateString('en-AU', { weekday:'long', day:'numeric', month:'long', year:'numeric' }),
        orderTime: createdDate.toLocaleTimeString('en-AU', { hour:'numeric', minute:'2-digit', hour12:true }),
        servedBy: order.servedBy || '',
        isRedo: order.status === 'Redo',
        redoTakenBy: order.status === 'Redo' ? (order.redoTakenBy || '') : undefined,
        redoReason: order.status === 'Redo' ? (order.redoReason || '') : undefined,
        originalPickupDate: order.status === 'Redo' ? (order.originalPickupDate || '') : undefined,
        customerName: order.customerName,
        customerPhone: order.customerPhone ?? '',
        pickupDay: pickupDateObj ? pickupDateObj.toLocaleDateString('en-AU', { weekday:'long' }) : '',
        pickupDateFull: pickupDateObj ? pickupDateObj.toLocaleDateString('en-AU', { day:'numeric', month:'long', year:'numeric' }) : '',
        items: items.map(toReceiptItem),
        pieceCount: computeReceiptPieceCount(items, order.pieceCount),
        subtotal,
        discount: (order.discountApplied ?? 0) > 0 ? order.discountApplied : undefined,
        total: order.orderAmount,
        // Partner-billed orders: always $0 due from customer, show payer not Paid.
        // billedToPartner triggers the BILLED TO block in buildReceipt.ts.
        paidAmount: order.billedToPartnerId ? 0 : (overrides.paidAmount ?? order.paidAmount),
        stillDue: order.billedToPartnerId ? 0 : (overrides.stillDue ?? order.stillDueAmount),
        paymentMethod: order.billedToPartnerId ? 'Partner Account' : (overrides.paymentMethod ?? order.paymentMethod ?? ''),
        billedToPartner: order.billedToPartnerId ? (order.billedToPartnerName ?? 'Partner') : undefined,
        orderNote: order.orderNote || undefined,
        barcode: order.barcode,
        refundAmount: order.refundAmount,
        refundReason: order.refundReason,
      })
    } catch {}
  }

    async function markSplitPay(cash: number, card: number, stillDue: number) {
    if (!order || !accountId) return
    setShowSplit(false)
    const paidAmount = Math.round((cash + card) * 100) / 100
    const isPaid = stillDue === 0
    const method = cash > 0 && card > 0 ? 'Split' : cash > 0 ? 'Cash' : 'Card'
    const paidDate = new Date().toLocaleDateString('en-CA')
    await updateDoc(doc(db, 'accounts', accountId, 'orders', orderId!), {
      isPaid, paidAmount, stillDueAmount: stillDue,
      paymentMethod: method, paidAt: serverTimestamp(), paidDate,
      updatedAt: serverTimestamp()
    })
    if (cash > 0) {
      await addDoc(collection(db, 'accounts', accountId, 'payments'), {
        orderId, orderNumberString: order.orderNumberString, customerName: order.customerName,
        amount: cash, method: 'Cash', location: order.location,
        paidBy: 'Staff', paidAt: serverTimestamp(), paidDate,
      })
    }
    if (card > 0) {
      await addDoc(collection(db, 'accounts', accountId, 'payments'), {
        orderId, orderNumberString: order.orderNumberString, customerName: order.customerName,
        amount: card, method: 'Card', location: order.location,
        paidBy: 'Staff', paidAt: serverTimestamp(), paidDate,
      })
    }
    setOrder(o => o ? { ...o, isPaid, paidAmount, stillDueAmount: stillDue, paymentMethod: method } : o)
    await printOrderReceipt({ paidAmount, stillDue, paymentMethod: method })
  }

  async function markPaid(method: string) {
    if (!accountId || !orderId || !order) return
    setSaving(true)
    setShowPaymentPrompt(false)
    try {
      const paidDate = new Date().toLocaleDateString('en-CA')
      await updateDoc(doc(db, 'accounts', accountId, 'orders', orderId), {
        isPaid: true, paidAmount: order.orderAmount, stillDueAmount: 0,
        paymentMethod: method, paidAt: serverTimestamp(), paidDate,
        updatedAt: serverTimestamp()
      })
      // Write payment record
      await addDoc(collection(db, 'accounts', accountId, 'payments'), {
        orderId,
        orderNumberString: order.orderNumberString,
        customerName: order.customerName,
        amount: Math.round(order.orderAmount * 100) / 100,
        method,
        location: order.location,
        paidBy: staff?.name ?? 'Unknown',
        paidAt: serverTimestamp(),
        paidDate,
      })
      setOrder(o => o ? { ...o, isPaid: true, paidAmount: o.orderAmount, stillDueAmount: 0, paymentMethod: method } : o)
      await printOrderReceipt({ paidAmount: order.orderAmount, stillDue: 0, paymentMethod: method })
    } finally { setSaving(false) }
  }

  if (!orderId) return null


  let items: OrderItem[] = []
  if (order) { try { items = JSON.parse(order.items) } catch { items = [] } }

  // ── Per-garment status helpers ──────────────────────────────────────────────
  function getGarmentStatus(garmentId: string) {
    return garmentStatuses[garmentId] ?? order?.status ?? 'In progress'
  }

  async function updateGarmentStatus(garmentId: string, status: string) {
    if (!accountId || !orderId || !order) return
    const newStatuses = { ...garmentStatuses, [garmentId]: status }
    setGarmentStatuses(newStatuses)
    setActiveGarmentMenu(null)
    // Check if all non-cancelled garments are "Picked Up" → auto-update order
    const gids = groups.map(g => g.garmentId)
    const nonCancelled = gids.filter(gid => (newStatuses[gid] ?? order.status) !== 'Cancelled')
    const allPickedUp = nonCancelled.every(gid => newStatuses[gid] === 'Picked Up')
    const updates: Record<string, unknown> = { garmentStatuses: newStatuses, updatedAt: serverTimestamp() }
    if (allPickedUp && order.status !== 'Picked Up') {
      updates.status = 'Picked Up'
      setOrder(o => o ? { ...o, status: 'Picked Up' } : o)
    }
    await updateDoc(doc(db, 'accounts', accountId, 'orders', orderId), updates)
    // SMS for garment 'Ready for Pick Up' is sent via confirmReadyForPickup after staff selection
  }

  // Group by garmentId
  const groups: { garmentId: string; category: string; items: OrderItem[] }[] = []
  items.forEach(item => {
    const gid = item.garmentId ?? item.id
    const g = groups.find(g => g.garmentId === gid)
    if (g) g.items.push(item)
    else groups.push({ garmentId: gid, category: item.category, items: [item] })
  })

  const STATUS_COLOR: Record<string, string> = {
    'In progress':    'bg-blue-500',
    'Ready for Pick Up':     'bg-green-500',
    'Picked Up': 'bg-gray-400',
  }

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />

      {/* Card */}
      <div className="relative z-10 bg-white rounded-3xl shadow-2xl w-full max-w-xl flex flex-col overflow-hidden relative"
        style={{ maxHeight: '82vh' }}>

        {/* ── Dark header ── */}
        <div className="bg-navy px-5 pt-5 pb-4 shrink-0">
          <div className="flex items-start justify-between mb-3">
            {/* LEFT — all info */}
            <div className="flex-1 min-w-0 pr-4">
              <p className="text-white text-xl font-bold leading-tight whitespace-nowrap">
                {order?.orderNumberString ?? '—'}
              </p>
              {order?.location && <p className="text-white/60 text-xs font-medium mt-0.5">{order.location}</p>}
              <p className="text-white/50 text-xs mt-1 whitespace-nowrap">
                {order ? formatDateTime(order.orderDate) : '—'}
                {order?.createdAt && <span> at {formatTime(order.createdAt)}</span>}
              </p>
              {order?.servedBy && <p className="text-white/50 text-xs mt-0.5">Served by: {order.servedBy}</p>}
            </div>
            {/* RIGHT — status (with completedBy below) + edit button */}
            <div className="flex items-start gap-2 shrink-0">
              {/* Status pill + Completed by stacked */}
              <div className="flex flex-col items-end">
                <div className="relative">
                  {readOnly ? (
                    <span className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-sm font-semibold whitespace-nowrap ${STATUS_COLOR[order?.status ?? 'Active'] ?? 'bg-blue-500'}`}>
                      {order?.status ?? '—'}
                    </span>
                  ) : (
                    <button
                      onClick={() => setShowStatusMenu(m => !m)}
                      className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-sm font-semibold whitespace-nowrap transition-colors ${STATUS_COLOR[order?.status ?? 'Active'] ?? 'bg-blue-500'}`}>
                      {order?.status ?? '—'}
                      <ChevronDown size={14} />
                    </button>
                  )}
                  {showStatusMenu && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setShowStatusMenu(false)} />
                      <div className="absolute right-0 top-full mt-1 z-20 bg-white rounded-xl shadow-xl overflow-hidden w-44 border border-gray-100">
                        {STATUS_OPTIONS.filter(s => order?.status !== 'Cancelled' || s === order.status).map(s => (
                          <button key={s} onClick={() => updateStatus(s)}
                            className={`w-full text-left px-4 py-3 text-sm transition-colors hover:bg-gray-50 ${
                              order?.status === s ? 'font-semibold text-navy' : 'text-gray-700'
                            }`}>
                            {s}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
                {order?.completedBy && (
                  <p className="text-white/50 text-xs text-right mt-1">Completed by: {order.completedBy}</p>
                )}
                {isDryCleaning && order?.status === 'Ready for Pick Up' && (order?.conveyorSlotNumbers?.length || order?.conveyorSlotNumber) && (
                  <div className="text-right">
                    <p className="text-white/70 text-xs mb-1">Conveyor Slot{(order.conveyorSlotNumbers?.length ?? 1) > 1 ? 's' : ''}</p>
                    <div className="flex flex-wrap gap-1 justify-end">
                      {(order.conveyorSlotNumbers ?? [order.conveyorSlotNumber!]).map((s, i) => (
                        <span key={i} className="bg-white/20 text-white font-bold text-base px-2.5 py-0.5 rounded-lg">
                          #{s}
                        </span>
                      ))}
                    </div>
                    {order.conveyorAssignedBy && (
                      <p className="text-white/50 text-xs mt-1">Loaded by: {order.conveyorAssignedBy}</p>
                    )}
                  </div>
                )}
              </div>
              {/* Edit button alongside status */}
              {order && onEdit && !readOnly && (
                <button onClick={() => onEdit(orderId!)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors mt-0.5">
                  <Pencil size={14} className="text-white" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ── Scrollable body ── */}
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-16">
              <div className="w-6 h-6 border-2 border-navy border-t-transparent rounded-full animate-spin" />
            </div>
          ) : order ? (
            <div className="px-5 py-4 space-y-4">

              {/* Customer + Pickup row */}
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-bold text-gray-900 text-base">{order.customerName || 'Walk-in'}</p>
                  {order.customerPhone && (
                    <a href={`tel:${order.customerPhone}`} className="text-blue-500 text-sm flex items-center gap-1 mt-0.5">
                      <Phone size={12} /> {order.customerPhone}
                    </a>
                  )}
                </div>
                <div className="text-right">
                  {/* Show strikethrough/redo display when this is a redo order.
                      New records: originalPickupDate = old date, pickupDate = new date.
                      Legacy records: redoPickupDate = new date, pickupDate = old date. */
                  (order.originalPickupDate || order.redoPickupDate) ? (
                    <>
                      <p className="text-xs text-gray-400 mb-0.5">Original pick up:</p>
                      <p className="text-sm text-gray-400 line-through">{formatDate(order.originalPickupDate ?? order.pickupDate)}</p>
                      <p className="text-xs text-orange-500 font-bold mt-1">REDO pick up:</p>
                      <p className="text-sm font-semibold text-orange-500">{formatDate(order.originalPickupDate ? order.pickupDate : (order.redoPickupDate ?? order.pickupDate))}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-xs text-gray-400 mb-0.5">Pick up:</p>
                      <p className="text-sm font-semibold text-red-500">{formatDate(order.pickupDate)}</p>
                    </>
                  )}
                </div>
              </div>

              {/* Cancelled banner */}
              {order.status === 'Cancelled' && (
                <div className="bg-red-50 border border-red-200 rounded-2xl px-4 py-3">
                  <p className="text-xs font-bold text-red-500 uppercase tracking-wide mb-1">⛔ Order Cancelled</p>
                  {order.cancelledBy && <p className="text-xs text-gray-400 mb-1">By {order.cancelledBy}</p>}
                  {order.cancelReason && <p className="text-sm text-gray-700">{order.cancelReason}</p>}
                </div>
              )}

              {/* Refund badge */}
              {order.refundAmount != null && order.refundAmount > 0 && (
                <div className="bg-orange-50 border border-orange-200 rounded-2xl px-4 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-bold text-orange-500 uppercase tracking-wide mb-0.5">Refunded</p>
                    {order.refundedBy && <p className="text-xs text-gray-400 mb-0.5">By {order.refundedBy}</p>}
                    {order.refundReason && <p className="text-sm text-gray-600">{order.refundReason}</p>}
                  </div>
                  <p className="text-lg font-bold text-orange-500">${order.refundAmount.toFixed(2)}</p>
                </div>
              )}

              {/* Redo reason */}
              {order.redoReason && (
                <div className="bg-orange-50 border border-orange-200 rounded-2xl px-4 py-3">
                  <p className="text-xs font-bold text-orange-500 uppercase tracking-wide mb-1">Redo Reason</p>
                  <p className="text-sm text-gray-700">{order.redoReason}</p>
                </div>
              )}

              {/* Items — each garment group is its own card */}
              <div className="flex flex-col gap-2">
                {groups.map(group => (
                  <div key={group.garmentId} className="bg-white rounded-2xl overflow-hidden border border-gray-100">
                    <div className="px-4 py-2 bg-gray-100 flex items-center justify-between">
                      <p className="text-xs font-bold text-navy uppercase tracking-wide">{group.category}</p>
                      {!readOnly && groups.length > 1 && import.meta.env.VITE_SHOW_GARMENT_STATUS === 'true' && (
                        <button
                          onClick={e => {
                            const rect = e.currentTarget.getBoundingClientRect()
                            setDropdownPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right })
                            setActiveGarmentMenu(g => g === group.garmentId ? null : group.garmentId)
                          }}
                          className={`text-xs font-semibold px-2.5 py-1 rounded-full ${(STATUS_COLOR[getGarmentStatus(group.garmentId)] ?? 'bg-blue-500')} text-white`}>
                          {getGarmentStatus(group.garmentId)} ▾
                        </button>
                      )}
                    </div>
                    {group.items.map((item, i) => (
                      <div key={i} className="flex items-start justify-between pl-7 pr-4 py-3 border-b border-gray-100 last:border-0">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-gray-900">{item.name}</p>
                          {item.components?.map((c: string) => (
                            <p key={c} className="text-xs text-gray-400 mt-0.5">↳ {c}</p>
                          ))}
                          {item.extras?.map((e: any) => (
                            <p key={e.name} className="text-xs text-navy/60 mt-0.5">+ {e.name} ${e.price.toFixed(0)}</p>
                          ))}
                          {item.note && <p className="text-xs text-amber-500 italic mt-0.5">Note: {item.note}</p>}
                        </div>
                        <div className="flex items-center gap-4 shrink-0 ml-4">
                          <p className="text-sm text-gray-400">x{item.quantity}</p>
                          <p className="text-sm font-semibold text-gray-900">${((item.unitPrice + (item.extras ?? []).reduce((s: number, e: any) => s + e.price, 0)) * item.quantity).toFixed(2)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}

                {/* Totals */}
                {(() => {
                  // Prefer stored pieceCount (saved at creation time); calculate as fallback for old orders
                  const pieceCount = (order.pieceCount != null && order.pieceCount > 0)
                    ? order.pieceCount
                    : groups.reduce((sum, g) => {
                        const maxQty  = g.items.reduce((m, item) => Math.max(m, item.quantity), 0)
                        const maxComp = g.items.reduce((m, item) => Math.max(m, (item.components?.length ?? 1)), 1)
                        return sum + maxQty * maxComp
                      }, 0)
                  return (
                    <div className="px-4 py-3 border-t border-gray-200 bg-white flex items-center gap-4">
                      {/* Piece count circle */}
                      <div className="flex flex-col items-center gap-1 shrink-0">
                        <div className="w-14 h-14 rounded-full border-2 border-gray-800 flex items-center justify-center">
                          <span className="text-2xl font-bold text-gray-900">{pieceCount}</span>
                        </div>
                        <span className="text-xs text-gray-500">items</span>
                      </div>
                      {/* Totals — right-aligned */}
                      <div className="flex-1 flex flex-col items-end">
                        <div className="flex items-baseline gap-3 text-sm text-gray-500 mb-1">
                          <span>Subtotal</span>
                          <span>${(order.subTotalAmount ?? order.orderAmount).toFixed(2)}</span>
                        </div>
                        {(order.discountApplied ?? 0) > 0 && (
                          <div className="flex items-baseline gap-3 text-sm text-red-500 mb-1">
                            <span>Discount</span>
                            <span>-${(order.discountApplied ?? 0).toFixed(2)}</span>
                          </div>
                        )}
                        {order.voucherDeduction && order.voucherDeduction > 0 && (
                          <div className="flex items-baseline gap-3 text-sm text-amber-600 mb-1">
                            <span>🎟️ Voucher {order.voucherCode ? `(${order.voucherCode})` : ''}</span>
                            <span>-${order.voucherDeduction.toFixed(2)}</span>
                          </div>
                        )}
                        <div className="w-full border-t border-dashed border-gray-200 my-1.5" />
                        <div className="flex items-baseline gap-3 font-bold text-gray-900 text-base">
                          <span>Total</span>
                          <span>${order.orderAmount.toFixed(2)}</span>
                        </div>
                        {order.refundAmount != null && order.refundAmount > 0 && (
                          <>
                            <div className="w-full border-t border-dashed border-gray-200 my-1.5" />
                            <div className="flex items-baseline gap-3 text-sm text-orange-500">
                              <span>Refund</span>
                              <span>-${order.refundAmount.toFixed(2)}</span>
                            </div>
                            <div className="flex items-baseline gap-3 text-sm font-semibold text-gray-700">
                              <span>Net Payment</span>
                              <span>${Math.max(0, order.paidAmount - order.refundAmount).toFixed(2)}</span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  )
                })()}
              </div>

            </div>
          ) : (
            <div className="text-center py-16 text-gray-400">
              <p className="text-3xl mb-2">🔍</p>
              <p className="text-sm">Order not found</p>
            </div>
          )}
        </div>

        {/* Job Completed By popup — shown when changing to Ready for Pick Up */}
        {showCompletedByPopup && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 rounded-3xl">
            <div className="bg-white rounded-2xl shadow-xl p-6 mx-6 w-full">
              <p className="text-center font-bold text-gray-900 text-lg mb-4">Job Completed By:</p>
              <select
                value={selectedEmployee}
                onChange={e => setSelectedEmployee(e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-base text-gray-800 focus:outline-none focus:border-navy mb-2 bg-gray-50">
                <option value="Select Your Name">Select Your Name ↕</option>
                {staffList.map(name => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
              <button
                onClick={confirmReadyForPickup}
                disabled={saving || selectedEmployee === 'Select Your Name'}
                className="w-full py-3.5 rounded-xl bg-gray-600 hover:bg-gray-700 disabled:opacity-40 text-white font-semibold text-base transition-colors mt-2">
                {saving ? 'Saving…' : 'Done'}
              </button>
              <p className="text-center text-red-400 text-xs mt-3 italic">
                (this will send a text message to customer)
              </p>
              <button onClick={() => setShowCompletedByPopup(false)}
                className="w-full py-2 text-sm text-gray-400 hover:text-gray-600 transition-colors mt-1">
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Conveyor Slot Number popup — dry cleaning only */}
        {showConveyorSlotPopup && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 rounded-3xl">
            <div className="bg-white rounded-2xl shadow-xl p-6 mx-6 w-full">
              <p className="text-center font-bold text-gray-900 text-lg mb-1">Conveyor Slot Numbers</p>
              <p className="text-center text-gray-500 text-sm mb-4">Enter all slots where this order is loaded</p>

              <div className="flex flex-col gap-2 mb-3">
                {conveyorSlots.map((slot, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="number"
                      inputMode="numeric"
                      value={slot}
                      onChange={e => {
                        const updated = [...conveyorSlots]
                        updated[idx] = e.target.value.replace(/\D/g, '')
                        setConveyorSlots(updated)
                      }}
                      placeholder={`Slot ${idx + 1}`}
                      className="flex-1 text-center text-2xl font-bold border-2 border-gray-200 rounded-xl py-3 focus:outline-none focus:border-navy"
                      autoFocus={idx === 0}
                    />
                    {conveyorSlots.length > 1 && (
                      <button
                        onClick={() => setConveyorSlots(conveyorSlots.filter((_, i) => i !== idx))}
                        className="w-9 h-9 rounded-full bg-red-100 text-red-500 font-bold text-lg flex items-center justify-center shrink-0">
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <button
                onClick={() => setConveyorSlots([...conveyorSlots, ''])}
                className="w-full py-2.5 rounded-xl border-2 border-dashed border-gray-200 text-gray-400 hover:border-navy hover:text-navy transition-colors text-sm font-medium mb-3">
                + Add Another Slot
              </button>

              <p className="text-center text-red-400 text-xs italic mb-4">
                (this will send a text message to customer)
              </p>
              <button
                onClick={confirmConveyorSlot}
                disabled={!conveyorSlots.some(s => s.trim()) || saving}
                className="w-full py-3.5 rounded-xl bg-navy disabled:opacity-40 text-white font-semibold text-base transition-colors">
                {saving ? 'Saving…' : 'Confirm'}
              </button>
              <button onClick={() => setShowConveyorSlotPopup(false)}
                className="w-full py-2 text-sm text-gray-400 hover:text-gray-600 transition-colors mt-1">
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Payment method prompt */}
        {showPaymentPrompt && order && !showCashChange && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/30 rounded-3xl">
            <div className="bg-white rounded-2xl shadow-xl p-6 mx-6 w-full">
              <p className="text-center font-bold text-gray-900 text-base mb-1">Collect Payment</p>
              <p className="text-center text-gray-500 text-sm mb-5">${order.stillDueAmount.toFixed(2)} due</p>
              <div className="grid grid-cols-3 gap-3 mb-3">
                <button onClick={() => setShowCashChange(true)}
                  className="py-4 rounded-2xl bg-gray-100 hover:bg-gray-200 active:scale-95 text-gray-800 font-bold text-sm transition-all">
                  💵 Cash
                </button>
                <button onClick={() => markPaid('Card')}
                  className="py-4 rounded-2xl bg-navy hover:bg-navy-light active:scale-95 text-white font-bold text-sm transition-all">
                  💳 Card
                </button>
                <button onClick={() => { setShowPaymentPrompt(false); setShowSplit(true) }}
                  className="py-4 rounded-2xl bg-purple-50 border-2 border-purple-200 text-purple-700 font-bold text-sm transition-all hover:bg-purple-100">
                  ✂️ Split
                </button>
              </div>
              <button onClick={() => setShowPaymentPrompt(false)}
                className="w-full py-2 text-sm text-gray-400 hover:text-gray-600 transition-colors">
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Cash change calculator — Order Detail */}
        {showPaymentPrompt && order && showCashChange && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/30 rounded-3xl">
            <div className="bg-white rounded-2xl shadow-xl p-6 mx-6 w-full">
              <p className="text-center font-bold text-gray-900 text-base mb-4">💵 Cash Payment</p>
              <CashChangePanelDetail
                due={order.stillDueAmount}
                onConfirm={() => { setShowCashChange(false); markPaid('Cash') }}
                onBack={() => setShowCashChange(false)}
              />
            </div>
          </div>
        )}

        {/* Order Note */}
        {order?.orderNote && (
          <div className="mx-5 mb-4 flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
            <span className="text-lg shrink-0">📝</span>
            <div>
              <p className="text-xs font-bold text-amber-700 mb-0.5">Order Note</p>
              <p className="text-sm text-amber-700 leading-snug">{order.orderNote}</p>
            </div>
          </div>
        )}

        {/* ── Bottom action bar ── */}
        {order && !readOnly && (
          <div className="shrink-0 border-t border-gray-100 px-5 py-4">
            <div className="grid grid-cols-3 gap-3 mb-3">
              <button
                onClick={async () => {
                  if (!order) return
                  const ok = await printer.printLabelsForOrder({
                    orderNumberString: order.orderNumberString,
                    customerName: order.customerName,
                    pickupDate: order.pickupDate ?? '',
                    items: order.items,
                    shopType: isDryCleaning ? 'dryCleaning' : 'alterations',
                  })
                  if (!ok) {
                    const noImpact = !printer.impactPrinter
                    const noThermal = !printer.thermalPrinter
                    if (noImpact && noThermal) alert('No printers selected — check Settings → Printers')
                    else alert('Print failed — check printer connections in Settings → Printers')
                  }
                }}
                disabled={printer.status !== 'connected' || (!printer.impactPrinter && !printer.thermalPrinter)}
                className="py-3 rounded-2xl bg-gray-100 hover:bg-gray-200 disabled:opacity-40 text-gray-600 text-sm font-semibold transition-colors">
                <Tag size={15} className="inline mr-1.5 -mt-0.5" />Print Labels
              </button>
              <button
                onClick={!order.isPaid && !order.billedToPartnerId ? () => setShowPaymentPrompt(true) : undefined}
                disabled={saving}
                className={`py-3 rounded-2xl text-white text-sm font-bold transition-colors ${
                  order.refundAmount && order.refundAmount >= order.paidAmount ? 'bg-orange-400' :
                  order.refundAmount && order.refundAmount > 0 ? 'bg-orange-400' :
                  order.isPaid ? 'bg-green-500' : 'bg-red-400 hover:bg-red-500'
                }`}>
                {order.refundAmount && order.refundAmount >= order.paidAmount
                  ? '↩ Fully Refunded'
                  : order.refundAmount && order.refundAmount > 0
                  ? `↩ Partial Refund $${order.refundAmount.toFixed(2)}`
                  : order.billedToPartnerId ? `Billed to ${order.billedToPartnerName ?? 'partner'}` : order.isPaid ? '✓ Paid' : `Due $${order.stillDueAmount.toFixed(2)}`}
              </button>
              <button
                onClick={async () => {
                  if (!order) return
                  const items = JSON.parse(order.items || '[]')
                  const subtotal = order.subTotalAmount ?? order.orderAmount
                  const createdDate = order.createdAt ? new Date(order.createdAt.seconds * 1000) : new Date()
                  const pickupDateObj = order.pickupDate ? new Date(order.pickupDate) : null
                  // Fetch location + account for address/phone/ABN/company name
                  let locData: any = {}
                  let acctData: any = {}
                  try {
                    const [acctSnap, locSnap] = await Promise.all([
                      withRetry(() => getDoc(doc(db, `accounts/${accountId}`))),
                      order.locationId ? withRetry(() => getDoc(doc(db, `accounts/${accountId}/locations/${order.locationId}`))) : Promise.resolve(null),
                    ])
                    if (acctSnap.exists()) acctData = acctSnap.data()
                    if (locSnap?.exists()) locData = locSnap.data()
                  } catch {}
                  const ok = await printer.printReceipt({
                    businessName: locData.businessName || acctData.businessName || order.location,
                    locationName: order.location,
                    locationAddress: [
                      [locData.shopNumber, locData.shoppingCentre].filter(Boolean).join(' '),
                      locData.streetAddress,
                      [locData.suburb, locData.state, locData.postCode].filter(Boolean).join(' '),
                    ].filter(Boolean).join('\n'),
                    locationPhone: locData.phone || locData.businessPhone || '',
                    abn: locData.abn || '',
                    orderNumber: order.orderNumberString,
                    orderDate: createdDate.toLocaleDateString('en-AU', { weekday:'long', day:'numeric', month:'long', year:'numeric' }),
                    orderTime: createdDate.toLocaleTimeString('en-AU', { hour:'numeric', minute:'2-digit', hour12:true }),
                    servedBy: order.servedBy || '',
                    isRedo: order.status === 'Redo',
                    redoTakenBy: order.status === 'Redo' ? (order.redoTakenBy || '') : undefined,
                    redoReason: order.status === 'Redo' ? (order.redoReason || '') : undefined,
                    originalPickupDate: order.status === 'Redo' ? (order.originalPickupDate || '') : undefined,
                    customerName: order.customerName,
                    customerPhone: order.customerPhone ?? '',
                    pickupDay: pickupDateObj ? pickupDateObj.toLocaleDateString('en-AU', { weekday:'long' }) : '',
                    pickupDateFull: pickupDateObj ? pickupDateObj.toLocaleDateString('en-AU', { day:'numeric', month:'long', year:'numeric' }) : (order.pickupDate ?? ''),
                    items: items.map(toReceiptItem),
                    pieceCount: computeReceiptPieceCount(items, order.pieceCount),
                    subtotal,
                    discount: (order.discountApplied ?? 0) > 0 ? order.discountApplied : undefined,
                    total: order.orderAmount,
                    paidAmount: order.billedToPartnerId ? 0 : order.paidAmount,
                    stillDue: order.billedToPartnerId ? 0 : order.stillDueAmount,
                    paymentMethod: order.billedToPartnerId ? 'Partner Account' : (order.paymentMethod ?? ''),
                    billedToPartner: order.billedToPartnerId ? (order.billedToPartnerName ?? 'Partner') : undefined,
                    orderNote: order.orderNote ?? undefined,
                    barcode: order.barcode,
                    refundAmount: order.refundAmount,
                    refundReason: order.refundReason,
                  }, 1)
                  if (!ok) alert(`Print failed. Printer status: ${printer.status}, Thermal: ${printer.thermalPrinter ?? 'none selected'}`)
                }}
                className="py-3 rounded-2xl bg-gray-100 hover:bg-gray-200 text-gray-600 text-sm font-semibold transition-colors">
                <Receipt size={15} className="inline mr-1.5 -mt-0.5" />Print Receipt
              </button>
            </div>
          </div>
        )}
      </div>
    </div>

      {/* Garment status compact dropdown — fixed position to avoid overflow clipping */}
      {activeGarmentMenu && dropdownPos && import.meta.env.VITE_SHOW_GARMENT_STATUS === 'true' && (
        <>
          <div className="fixed inset-0 z-[49]" onClick={() => { setActiveGarmentMenu(null); setDropdownPos(null) }} />
          <div className="fixed z-50 bg-white border border-gray-200 rounded-2xl shadow-xl overflow-hidden"
            style={{ top: dropdownPos.top, right: dropdownPos.right, width: 190 }}>
            {STATUS_OPTIONS.map(s => (
              <button key={s}
                onClick={() => {
                  if (s === 'Ready for Pick Up') {
                    setGarmentReadyId(activeGarmentMenu)
                    setActiveGarmentMenu(null); setDropdownPos(null)
                    withRetry(() => getDocs(collection(db, 'accounts', accountId!, 'staff'))).then(snap => {
                      const names = snap.docs.map(d => { const d2 = d.data(); return `${d2.firstName} ${d2.lastName}`.trim() }).filter(Boolean).sort()
                      setStaffList(names); setSelectedEmployee('Select Your Name'); setShowCompletedByPopup(true)
                    })
                  } else {
                    updateGarmentStatus(activeGarmentMenu!, s)
                    setDropdownPos(null)
                  }
                }}
                className={`w-full text-left px-3 py-2 text-sm font-medium transition-colors hover:bg-gray-50 ${
                  getGarmentStatus(activeGarmentMenu) === s ? 'text-navy font-semibold bg-navy/5' : 'text-gray-700'
                }`}>
                {s}
              </button>
            ))}
          </div>
        </>
      )}

    {showSplit && order && (
      <SplitPaymentSheet
        total={order.stillDueAmount > 0 ? order.stillDueAmount : order.orderAmount}
        onConfirm={markSplitPay}
        onClose={() => setShowSplit(false)}
      />
    )}
      {showCancelSheet && order && (
        <CancelOrderSheet
          orderNumber={order.orderNumberString}
          onConfirm={handleCancelConfirm}
          onCancel={() => setShowCancelSheet(false)}
        />
      )}

      {showRedoSheet && order && (
        <RedoSheet
          onConfirm={handleRedoConfirm}
          onCancel={() => setShowRedoSheet(false)}
        />
      )}

      {confirmDialog && (
        <ConfirmDialog
          message={confirmDialog.message}
          subMessage={confirmDialog.subMessage}
          confirmLabel="Yes, Pick Up"
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => setConfirmDialog(null)}
        />
      )}
    </>
  )
}
