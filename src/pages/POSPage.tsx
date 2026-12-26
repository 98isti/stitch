import React, { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Delete, ScanLine, UserPlus, ChevronDown, MoreHorizontal, MapPin, CheckCircle , X} from 'lucide-react'
import EditSaleItemSheet from '../components/EditSaleItemSheet'
import ScanOrderSheet from '../components/ScanOrderSheet'
import OrderDetailSheet from '../components/OrderDetailSheet'
import SplitPaymentSheet from '../components/SplitPaymentSheet'
import { usePrinter } from '../context/PrinterContext'
import {
  collection, query, getDocs, addDoc, serverTimestamp, where, limit,
  doc, runTransaction, updateDoc, setDoc, deleteDoc
} from 'firebase/firestore'
import { db } from '../lib/firebase'
import ItemPickerSheet from '../components/ItemPickerSheet'
import type { PriceItem } from '../hooks/useItems'
import { useCategories } from '../hooks/useCategories'
import { usePersistedSale } from '../hooks/usePersistedSale'
import { useItems } from '../hooks/useItems'
import { useLocations } from '../hooks/useLocations'
import { useAccountProfile } from '../hooks/useAccountProfile'
import { useAuth } from '../context/AuthContext'
import { useStaff } from '../context/StaffContext'

import type { SaleItem } from '../types/sale'
import { totalPieceCount } from '../types/sale'  // itemEffectivePrice available if needed

// ─── Referral constants (Sew Smart only) ────────────────────────────────────
const SEW_SMART_ACCOUNT_ID = 'Sz8gXYRx0OTLEDPchb2yi7FIReL2'
interface AppliedReferral {
  partnerId: string
  partnerName: string
  partnerLocationName: string
  partnerLocationId: string
  referralCode: string
}

interface Customer {
  id: string
  firstName: string
  lastName: string
  phone: string
  email?: string
}

function formatPickupDate(d: Date) {
  return new Intl.DateTimeFormat('en-AU', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
  }).format(d)
}

function defaultPickup() {
  return null  // No default — staff must explicitly select
}

function isoDate(d: Date) {
  return d.toLocaleDateString('en-CA') // YYYY-MM-DD in local timezone (not UTC)
}

// ── Save Order ────────────────────────────────────────────────────────────────
async function writePayment(db: any, accountId: string, {
  orderId, orderNumberString, customerName, amount, method, location, staffName
}: {
  orderId: string; orderNumberString: string; customerName: string
  amount: number; method: string; location: string; staffName: string
}) {
  const { addDoc, collection, serverTimestamp: sts } = await import('firebase/firestore')
  await addDoc(collection(db, 'accounts', accountId, 'payments'), {
    orderId,
    orderNumberString,
    customerName,
    amount: Math.round(amount * 100) / 100,
    method,
    location,
    paidBy: staffName,
    paidAt: sts(),
    paidDate: new Date().toLocaleDateString('en-CA'), // local date (AEDT), not UTC
  })
}

async function saveOrder({
  accountId,
  locationId,
  locationName,
  orderPrefix,
  customerName,
  customerPhone,
  pickupDate,
  items,
  total,
  discountAmount,
  paymentMethod,
  orderNote,
  overridePaidAmount,
  overrideStillDue,
  overrideIsPaid,
  barcode,
  servedBy,
  voucherCode,
  voucherDeduction,
  referralPartnerId,
  referralCode,
  referralPartnerName,
  referralPartnerLocationId,
  referralPartnerLocationName,
  referralDiscountPercent,
  referralDiscountAmount,
}: {
  accountId: string
  locationId: string
  locationName: string
  orderPrefix: string
  customerName: string
  customerPhone: string
  pickupDate: Date | null
  items: SaleItem[]
  total: number
  discountAmount: number
  paymentMethod: 'Cash' | 'Card' | 'Pay Later' | 'Split'
  orderNote?: string
  overridePaidAmount?: number
  overrideStillDue?: number
  overrideIsPaid?: boolean
  shopType?: string
  barcode?: string
  servedBy?: string
  voucherCode?: string
  voucherDeduction?: number
  referralPartnerId?: string
  referralCode?: string
  referralPartnerName?: string
  referralPartnerLocationId?: string
  referralPartnerLocationName?: string
  referralDiscountPercent?: number
  referralDiscountAmount?: number
}): Promise<{ orderNumber: string; orderId: string; barcode: string }> {
  const counterRef = doc(db, 'accounts', accountId, 'orderCounters', locationId)
  const ordersRef = collection(db, 'accounts', accountId, 'orders')

  let orderNumberString = ''
  const savedBarcode = barcode ?? crypto.randomUUID()
  const newOrderRef = doc(ordersRef) // pre-generate ID before transaction

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef)
    const next = snap.exists() ? (snap.data().counter as number) + 1 : 1
    tx.set(counterRef, { counter: next })
    orderNumberString = `${orderPrefix}-${String(next).padStart(4, '0')}`

    const isPaid = overrideIsPaid !== undefined ? overrideIsPaid : paymentMethod !== 'Pay Later'
    const subTotalAmount = total + discountAmount  // sum of items incl GST, before discount

    tx.set(newOrderRef, {
      orderNumber: next,
      orderNumberString,
      orderDate: isoDate(new Date()),
      customerName,
      customerPhone,
      pickupDate: pickupDate ? isoDate(pickupDate) : '',
      items: JSON.stringify(items.map(i => ({
        id: i.id, garmentId: i.garmentId, category: i.category, name: i.name,
        quantity: i.quantity, unitPrice: i.unitPrice, note: i.note,
        ...(i.components?.length ? { components: i.components } : {}),
        ...(i.extras?.length ? { extras: i.extras } : {}),
        ...(i.colour ? { colour: i.colour } : {}),
        ...(i.fabric ? { fabric: i.fabric } : {}),
        ...(i.stains?.length ? { stains: i.stains } : {}),
      }))),
      subTotalAmount: Math.round(subTotalAmount * 100) / 100,
      discountApplied: discountAmount,          // actual amount, not boolean
      discountType: discountAmount > 0 ? 'flat' : null,
      orderAmount: Math.round(total * 100) / 100,
      paidAmount: overridePaidAmount !== undefined ? overridePaidAmount : (isPaid ? Math.round(total * 100) / 100 : 0),
      stillDueAmount: overrideStillDue !== undefined ? overrideStillDue : (isPaid ? 0 : Math.round(total * 100) / 100),
      isPaid,
      status: 'In progress',
      location: locationName,
      locationName,
      locationId,
      paymentMethod,
      barcode: savedBarcode,
      orderNote: orderNote || null,
      pieceCount: totalPieceCount(items),
      completedBy: '',
      jobCompletedDate: null,
      createdAt: serverTimestamp(),
      ...(servedBy ? { servedBy } : {}),
      ...(voucherDeduction && voucherDeduction > 0 ? { voucherCode, voucherDeduction } : {}),
      ...(referralPartnerId ? {
        referralPartnerId,
        referralCode,
        referralPartnerName,
        referralPartnerLocationId,
        referralPartnerLocationName,
        referralDiscountPercent,
        referralDiscountAmount: Math.round((referralDiscountAmount ?? 0) * 100) / 100,
      } : {}),
    })
  })

  return { orderNumber: orderNumberString, orderId: newOrderRef.id, barcode: savedBarcode }
}

// ── Success Screen ────────────────────────────────────────────────────────────
function SuccessToast({
  orderNumber,
  total,
  paymentMethod,
  onDone,
}: {
  orderNumber: string
  total: number
  paymentMethod: string
  onDone: () => void
}) {
  useEffect(() => {
    const t = setTimeout(onDone, 3500)
    return () => clearTimeout(t)
  }, [onDone])

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center pointer-events-none">
      <div className="bg-gray-900 text-white rounded-3xl shadow-2xl px-10 py-8 text-center pointer-events-auto min-w-[280px]">
        <CheckCircle size={52} className="text-green-400 mx-auto mb-4" strokeWidth={1.5} />
        <p className="text-white/60 text-sm mb-1">Order Saved</p>
        <p className="text-2xl font-bold mb-1">{orderNumber}</p>
        <p className="text-3xl font-bold text-green-400 mb-1">${total.toFixed(2)}</p>
        <p className="text-white/50 text-sm">{paymentMethod}</p>
      </div>
    </div>
  )
}

// ── Payment Sheet ─────────────────────────────────────────────────────────────
function CashChangePanel({
  total, onConfirm, onBack,
}: {
  total: number
  onConfirm: () => void
  onBack: () => void
}) {
  const [received, setReceived] = React.useState('')
  const amount = parseFloat(received) || 0
  const change = amount - total
  const short  = total - amount

  return (
    <div className="flex flex-col gap-4 px-6 pb-2">
      <div className="text-center">
        <p className="text-gray-400 text-sm mb-1">Amount due</p>
        <p className="text-2xl font-bold text-gray-900">${total.toFixed(2)}</p>
      </div>
      <div>
        <p className="text-sm font-semibold text-gray-600 mb-1.5">Cash received</p>
        <input
          type="number"
          inputMode="decimal"
          value={received}
          onChange={e => setReceived(e.target.value)}
          placeholder="0.00"
          autoFocus
          className="w-full text-center text-3xl font-bold border-2 border-gray-200 rounded-2xl py-4 focus:outline-none focus:border-navy"
        />
        <button
          onClick={() => setReceived(total.toFixed(2))}
          className="text-navy text-sm font-medium underline mt-0.5">
          Use exact amount
        </button>
      </div>
      {received !== '' && (
        change >= 0 ? (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 text-center">
            <p className="text-sm text-emerald-600 font-medium">Change to return</p>
            <p className="text-3xl font-bold text-emerald-600">${change.toFixed(2)}</p>
          </div>
        ) : (
          <div className="bg-red-50 border border-red-200 rounded-2xl px-4 py-3 text-center">
            <p className="text-sm text-red-500 font-medium">Short by</p>
            <p className="text-3xl font-bold text-red-500">${short.toFixed(2)}</p>
          </div>
        )
      )}
      <button
        onClick={onConfirm}
        disabled={amount < total}
        className="w-full py-4 rounded-2xl bg-gray-800 text-white font-bold text-lg disabled:opacity-30 transition-opacity active:scale-95">
        Confirm Cash Payment
      </button>
      <button onClick={onBack} className="w-full py-2 text-sm text-gray-400 hover:text-gray-600 transition-colors">
        ← Back
      </button>
    </div>
  )
}

function PaymentSheet({
  total, onPay, onSplit, onClose,
}: {
  total: number
  onPay: (method: 'Cash' | 'Card' | 'Pay Later') => void
  onSplit: () => void
  onClose: () => void
}) {
  const [showCash, setShowCash] = React.useState(false)
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/30" />
      <div className="relative z-10 bg-white rounded-t-3xl w-full max-w-sm pb-10 pt-4 shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-4" />
        {showCash ? (
          <>
            <h3 className="text-center font-bold text-gray-900 text-lg mb-6 px-4">💵 Cash Payment</h3>
            <CashChangePanel total={total} onConfirm={() => onPay('Cash')} onBack={() => setShowCash(false)} />
          </>
        ) : (
          <>
            <h3 className="text-center font-bold text-gray-900 text-lg mb-1 px-4">Charge ${total.toFixed(2)}</h3>
            <p className="text-center text-gray-400 text-sm mb-6 px-4">Select payment method</p>
            <div className="flex flex-col gap-3 px-6">
              <button onClick={() => setShowCash(true)}
                className="w-full py-4 rounded-2xl bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold text-lg transition-colors active:scale-95">
                💵 Cash
              </button>
              <button onClick={() => onPay('Card')}
                className="w-full py-4 rounded-2xl bg-navy text-white font-bold text-lg transition-colors active:scale-95 hover:opacity-90">
                💳 Card
              </button>
              <button onClick={onSplit}
                className="w-full py-4 rounded-2xl bg-purple-50 border-2 border-purple-200 text-purple-700 font-bold text-lg transition-colors active:scale-95 hover:bg-purple-100">
                ✂️ Split / Partial
              </button>
              <button onClick={() => onPay('Pay Later')}
                className="w-full py-4 rounded-2xl bg-amber-50 border-2 border-amber-200 text-amber-700 font-bold text-lg transition-colors active:scale-95 hover:bg-amber-100">
                🕐 Pay Later
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ── Customer Sheet ────────────────────────────────────────────────────────────
function CustomerSheet({
  accountId, onSelect, onClose
}: {
  accountId: string | null
  onSelect: (name: string, phone: string) => void
  onClose: () => void
}) {
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<Customer[]>([])
  const [searching, setSearching] = useState(false)
  const [addMode, setAddMode] = useState(false)
  const [form, setForm] = useState({ firstName: '', lastName: '', phone: '', email: '' })
  const [saving, setSaving] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { setTimeout(() => inputRef.current?.focus(), 100) }, [])

  useEffect(() => {
    if (!accountId || search.length < 3) { setResults([]); return }
    setSearching(true)
    const term = search.trim()
    const stripped = term.replace(/\D/g, '')
    const cap = term.charAt(0).toUpperCase() + term.slice(1)
    const col = collection(db, 'accounts', accountId, 'customers')
    Promise.all([
      stripped.length >= 3
        ? getDocs(query(col, where('phone', '>=', stripped), where('phone', '<=', stripped + '\uf8ff'), limit(20)))
        : Promise.resolve(null),
      getDocs(query(col, where('firstName', '>=', cap), where('firstName', '<=', cap + '\uf8ff'), limit(20))),
    ]).then(([phoneSnap, nameSnap]) => {
      const seen = new Set<string>()
      const merged: Customer[] = []
      for (const snap of [phoneSnap, nameSnap]) {
        if (!snap) continue
        snap.docs.forEach((d: any) => {
          if (!seen.has(d.id)) { seen.add(d.id); merged.push({ id: d.id, ...d.data() } as Customer) }
        })
      }
      setResults(merged.slice(0, 8))
      setSearching(false)
    }).catch(() => setSearching(false))
  }, [search, accountId])

  async function saveNewCustomer() {
    if (!accountId || !form.firstName) return
    setSaving(true)
    try {
      if (editingCustomer) {
        // Editing existing customer
        const newPhone = form.phone.trim()
        if (newPhone && newPhone !== editingCustomer.id) {
          // Phone changed — create new doc, delete old
          await setDoc(doc(db, 'accounts', accountId, 'customers', newPhone), {
            firstName: form.firstName.trim(), lastName: form.lastName.trim(),
            name: `${form.firstName.trim()} ${form.lastName.trim()}`.trim(),
            phone: newPhone, email: form.email.trim() || null,
            orderCount: (editingCustomer as any).orderCount ?? 0,
          })
          await deleteDoc(doc(db, 'accounts', accountId, 'customers', editingCustomer.id))
        } else {
          await updateDoc(doc(db, 'accounts', accountId, 'customers', editingCustomer.id), {
            firstName: form.firstName.trim(), lastName: form.lastName.trim(),
            name: `${form.firstName.trim()} ${form.lastName.trim()}`.trim(),
            email: form.email.trim() || null,
          })
        }
        onSelect(`${form.firstName} ${form.lastName}`.trim(), newPhone || editingCustomer.phone)
        setEditingCustomer(null)
      } else {
        await addDoc(collection(db, 'accounts', accountId, 'customers'), {
          ...form, createdAt: serverTimestamp()
        })
        onSelect(`${form.firstName} ${form.lastName}`.trim(), form.phone)
      }
    } catch { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/30" />
      <div className="relative z-10 bg-white rounded-2xl w-full max-w-sm shadow-2xl max-h-[70vh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}>
        {/* Header + search bar — always visible, never scrolls */}
        <div className="flex-shrink-0 border-b border-gray-100">
          <div className="flex items-center justify-between px-4 py-3.5">
            <h3 className="font-bold text-gray-900 text-base">{addMode ? 'New Customer' : 'Customer Lookup'}</h3>
            {addMode && <button onClick={() => setAddMode(false)} className="text-sm text-navy font-medium">← Back</button>}
          </div>
          {!addMode && (
            <div className="px-4 pb-3">
              <input ref={inputRef} value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Search by phone or name…"
                inputMode="tel"
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-navy" />
            </div>
          )}
        </div>

        {!addMode ? (
          <>
            <div className="flex-1 overflow-y-auto px-4 pt-2 space-y-1">
              {searching && <p className="text-center text-gray-400 text-sm py-4">Searching…</p>}
              {!searching && results.map(c => (
                <button key={c.id}
                  onClick={() => onSelect(`${c.firstName} ${c.lastName}`.trim(), c.phone)}
                  className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-gray-50 hover:bg-gray-100 text-left">
                  <div className="w-9 h-9 rounded-full bg-navy/10 flex items-center justify-center text-navy font-bold text-sm shrink-0">
                    {c.firstName[0]}{c.lastName?.[0] ?? ''}
                  </div>
                  <div className="flex-1">
                    <p className="font-semibold text-sm text-gray-900">{c.firstName} {c.lastName}</p>
                    {c.phone && <p className="text-xs text-gray-400">{c.phone}</p>}
                  </div>
                  <button
                    onClick={e => { e.stopPropagation(); setEditingCustomer(c); setAddMode(true); setForm({ firstName: c.firstName, lastName: c.lastName ?? '', phone: c.phone ?? '', email: c.email ?? '' }) }}
                    className="p-2 text-gray-400 hover:text-navy rounded-full hover:bg-white transition-colors shrink-0">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                  </button>
                </button>
              ))}
              {!searching && search.length >= 2 && results.length === 0 && (
                <p className="text-center text-gray-400 text-sm py-4">No customers found</p>
              )}
            </div>
            <div className="px-4 mt-3">
              <button onClick={() => {
                  const term = search.trim()
                  // Only pre-fill phone if search looks like a phone number (digits, spaces, +, -)
                  const isPhone = /^[\d\s+\-()]+$/.test(term)
                  setAddMode(true)
                  setForm(f => ({
                    ...f,
                    phone: isPhone ? term : '',
                    firstName: !isPhone && term ? term : f.firstName,
                  }))
                }}
                className="w-full py-3 rounded-xl border-2 border-dashed border-gray-200 text-navy text-sm font-semibold hover:border-navy transition-colors">
                + Add New Customer
              </button>
            </div>
          </>
        ) : (
          <div className="px-4 space-y-3 flex-1 overflow-y-auto">
            {(['firstName', 'lastName', 'phone', 'email'] as const).map(field => (
              <input key={field} value={form[field]}
                onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))}
                placeholder={field === 'firstName' ? 'First Name *' : field === 'lastName' ? 'Last Name' : field === 'phone' ? 'Phone' : 'Email'}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-navy"
              />
            ))}
            <button disabled={!form.firstName || saving} onClick={saveNewCustomer}
              className="w-full py-3.5 rounded-xl bg-navy text-white font-semibold text-sm disabled:opacity-50">
              {saving ? 'Saving…' : 'Save Customer'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Main POS Page ─────────────────────────────────────────────────────────────




export default function POSPage() {
  const { accountId } = useAuth()
  const { staff, clearStaff } = useStaff()
  const navigate = useNavigate()

  // Redirect to location-setup if no saved location (new device)
  const isManagementDevice = localStorage.getItem('stitch_device_mode') === 'management'
  useEffect(() => {
    const saved = localStorage.getItem('stitch_active_location')
    if (!saved) { navigate('/location-setup', { replace: true }); return }
    // Management users skip staff PIN — already authenticated via email
    if (!staff && !isManagementDevice) navigate('/pin', { replace: true })
  }, [staff, navigate, accountId, isManagementDevice])
  const [showStaffMenu, setShowStaffMenu] = useState(false)
  const { loading: locsLoading, activeLocation } = useLocations(accountId)
  const locationShopType = activeLocation?.shopType || 'alterations'
  const { categories, loading: catsLoading } = useCategories(accountId, locationShopType, activeLocation?.id)
  const { loading: itemsLoading, getItemsForCategory, getSubCategories, items: activeShopItems } = useItems(accountId, activeLocation?.id ?? null, locationShopType)
  const accountProfile = useAccountProfile(accountId)
  const loading = catsLoading || itemsLoading || locsLoading

  // Quick items — loaded from location doc
  const quickItems: { itemId: string; name: string; price: number; category: string; components?: string[] }[] =
    (activeLocation as any)?.quickItems ?? []
  // Filter shortcut strip to exclude archived items — cross-reference against live items set
  // Does not modify quickItems or activeLocation; archived shortcuts simply don't render
  // Filter archived shortcuts: use itemsLoading flag to distinguish loading from loaded-empty.
  // Loading → show unfiltered (safe; avoids blank strip during initial render).
  // Loaded (even if all items archived → empty activeShopItems) → apply filter.
  // This prevents the stale fallback that could expose an archived shortcut when
  // only its item was archived.
  const activeQuickItems = itemsLoading
    ? quickItems
    : quickItems.filter(qi => activeShopItems.some(it => it.id === qi.itemId))

  const {
    items, setItems,
    amount, setAmount,
    customerName, setCustomerName,
    customerPhone, setCustomerPhone,
    pickupDate, setPickupDate,
    discount, setDiscount,
    orderNote, setOrderNote,
    clearSale: clearPersistedSale,
  } = usePersistedSale(defaultPickup())
  const [showPicker, setShowPicker] = useState(false)
  const [editingItem, setEditingItem] = useState<SaleItem | null>(null)
  const [pickerCategory, setPickerCategory] = useState<string | null>(null)
  const [longPressGarmentId, setLongPressGarmentId] = useState<string | null>(null)
  const [showSaleMenu, setShowSaleMenu] = useState(false)

  // Google rating for this location
  const [googleRating, setGoogleRating] = useState<{ rating: number; count: number } | null>(null)

  useEffect(() => {
    const placeId = (activeLocation as any)?.googlePlaceId
    const apiKey = import.meta.env.VITE_GOOGLE_PLACES_API_KEY
    if (!placeId || !apiKey) { setGoogleRating(null); return }
    fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
      headers: { 'X-Goog-Api-Key': import.meta.env.VITE_GOOGLE_PLACES_API_KEY, 'X-Goog-FieldMask': 'rating,userRatingCount' },
    })
      .then(r => r.json())
      .then(j => { if (j.rating && j.userRatingCount) setGoogleRating({ rating: j.rating, count: j.userRatingCount }) })
      .catch(() => {})
  }, [activeLocation?.id])
  const [showVoucherEntry, setShowVoucherEntry] = useState(false)
  const [voucherInput, setVoucherInput] = useState('')
  const [voucherLookupResult, setVoucherLookupResult] = useState<{ id: string; code: string; balance: number; customerName: string } | null | 'notfound'>('notfound')
  const [voucherLooking, setVoucherLooking] = useState(false)

  async function lookupVoucherByCode(code: string) {
    if (!accountId || !code.trim()) return
    setVoucherLooking(true)
    try {
      const snap = await getDocs(query(
        collection(db, 'accounts', accountId, 'vouchers'),
        where('code', '==', code.trim().toUpperCase()),
      ))
      if (snap.empty) { setVoucherLookupResult('notfound'); return }
      const d = snap.docs[0].data() as any
      const balance = d.balance ?? d.amount ?? 0
      if (d.isRedeemed || balance <= 0) { setVoucherLookupResult('notfound'); return }
      setVoucherLookupResult({ id: snap.docs[0].id, code: d.code, balance, customerName: d.customerName || '' })
    } catch { setVoucherLookupResult('notfound') }
    finally { setVoucherLooking(false) }
  }
  const [showNoteSheet, setShowNoteSheet] = useState(false)
  const [showClearConfirm, setShowClearConfirm] = useState(false)


  const [showDatePicker, setShowDatePicker] = useState(false)
  const [workload, setWorkload] = useState<Record<string, { count: number; total: number }>>({})

  function openDatePicker() {
    setShowDatePicker(true)
    // Load workload for the active location
    if (!accountId || !activeLocation) return
    import('firebase/firestore').then(({ getDocs, query, collection, where }) => {
      getDocs(query(
        collection(db, 'accounts', accountId, 'orders'),
        where('location', '==', activeLocation.name),
        where('status', '==', 'In progress'),
      )).then(snap => {
        const map: Record<string, { count: number; total: number }> = {}
        snap.docs.forEach(d => {
          const o = d.data()
          const date = o.pickupDate as string
          if (date) {
            if (!map[date]) map[date] = { count: 0, total: 0 }
            map[date].count++
            map[date].total += o.orderAmount ?? 0
          }
        })
        setWorkload(map)
      }).catch(() => {})
    })
  } // ISO date → count
  const [calMonth, setCalMonth] = useState(() => {
    const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() }
  })

  const [showCustomerSheet, setShowCustomerSheet] = useState(false)

  // Voucher
  interface ActiveVoucher { id: string; code: string; balance: number }
  const [pendingVoucher, setPendingVoucher] = useState<ActiveVoucher | null>(null)   // found, not yet applied
  const [appliedVoucher, setAppliedVoucher] = useState<ActiveVoucher | null>(null)  // applied to this sale

  // ── Referral helpers (Sew Smart only) ─────────────────────────────────────────────
  async function lookupReferralCode(code: string) {
    const cleanCode = code.trim().toUpperCase()
    if (!cleanCode) return
    // Already applied — no-op
    if (appliedReferral?.referralCode === cleanCode) {
      setShowReferralEntry(false)
      return
    }
    setReferralLooking(true)
    setReferralError('')
    try {
      const snap = await getDocs(query(
        collection(db, 'accounts', SEW_SMART_ACCOUNT_ID, 'retailPartners'),
        where('referralCode', '==', cleanCode)
      ))
      if (snap.empty) {
        setReferralError('Invalid referral code — no retailer found.')
        return
      }
      const d = snap.docs[0]
      const p = d.data() as { name: string; locationName: string; locationId: string; referralCode: string }
      applyReferral({ partnerId: d.id, partnerName: p.name, partnerLocationName: p.locationName, partnerLocationId: p.locationId, referralCode: p.referralCode })
    } catch {
      setReferralError('Could not validate referral code. Try again.')
    } finally {
      setReferralLooking(false)
    }
  }

  function applyReferral(ref: AppliedReferral) {
    // Replace any existing discount with the 10% referral discount
    setAppliedReferral(ref)
    setDiscount({ type: 'percent', value: 10 })
    setShowReferralEntry(false)
    setReferralCodeInput('')
    setReferralError('')
  }

  function removeReferral() {
    setAppliedReferral(null)
    setDiscount(null)
  }

  async function checkVoucherForPhone(phone: string) {
    if (!accountId || !phone) return
    try {
      const snap = await getDocs(query(
        collection(db, 'accounts', accountId, 'vouchers'),
        where('customerPhone', '==', phone),
        where('isRedeemed', '==', false),
      ))
      const active = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as any))
        .filter((v: any) => (v.balance ?? v.amount ?? 0) > 0)
        .sort((a: any, b: any) => (a.expiryDate ?? '').localeCompare(b.expiryDate ?? ''))
      if (active.length > 0) {
        const v = active[0]
        setPendingVoucher({ id: v.id, code: v.code, balance: v.balance ?? v.amount })
      } else {
        setPendingVoucher(null)
      }
    } catch { /* ignore */ }
  }

  const [showDiscountSheet, setShowDiscountSheet] = useState(false)
  const [discountInput, setDiscountInput] = useState('')
  const [discountType, setDiscountType] = useState<'percent' | 'flat'>('percent')

  const [showPayment, setShowPayment] = useState(false)
  const [showSplit, setShowSplit] = useState(false)
  const [showScanner, setShowScanner] = useState(false)
  const [scannedOrderId, setScannedOrderId] = useState<string | null>(null)
  // Referral state (Sew Smart only)
  const [appliedReferral, setAppliedReferral] = useState<AppliedReferral | null>(null)
  // ── Partner billing ───────────────────────────────────────────────────────
  interface BilledToPartner { partnerId: string; partnerName: string; shoppingCentre?: string }
  const [billedToPartner, setBilledToPartner] = useState<BilledToPartner | null>(null)
  const [showPartnerPicker, setShowPartnerPicker] = useState(false)
  const [partnerList, setPartnerList] = useState<BilledToPartner[]>([])
  const [partnerSearch, setPartnerSearch] = useState('')
  const [partnerListLoading, setPartnerListLoading] = useState(false)
  const [savingPartnerOrder, setSavingPartnerOrder] = useState(false)

  async function loadPartners() {
    if (!accountId) return
    setPartnerListLoading(true)
    try {
      const snap = await getDocs(query(
        collection(db, 'accounts', accountId, 'retailPartners'),
        where('monthlyBillingEnabled', '==', true)
      ))
      setPartnerList(snap.docs.map(d => ({
        partnerId: d.id,
        partnerName: (d.data() as any).name ?? d.id,
        shoppingCentre: (d.data() as any).shoppingCentre ?? '',
      })))
    } catch { /* ignore */ }
    setPartnerListLoading(false)
  }

  async function handleSaveAndBillPartner() {
    if (!accountId || !activeLocation || !billedToPartner || items.length === 0 || savingPartnerOrder) return
    setSavingPartnerOrder(true)
    try {
      const prefix = activeLocation.orderPrefix || activeLocation.name.slice(0,3).toUpperCase()
      const locId   = activeLocation.id

      // Stable order ID: pre-generate once, persist to sessionStorage for retry.
      // Also store locationId so a shop-switch triggers a fresh ID.
      const storedRaw    = sessionStorage.getItem(PARTNER_IDEM_KEY)
      // Safe parse — legacy keys were plain strings (pre-atomic format); those are ignored.
      let stored: { id: string; locId: string; barcode: string; cartFP?: string; cartTotal?: number } | null = null
      try { stored = storedRaw ? JSON.parse(storedRaw) : null } catch { stored = null }
      // Fingerprint: id is reused only when same shop AND same cart total (avoid cross-cart reuse)
      // Fingerprint the checkout: same request = same account + shop + partner + customer + items + discount + pickup
      // Using a hash prevents cross-cart reuse; total alone is insufficient (different carts can share total).
      // djb2-style hash for cart fingerprint — synchronous, works in browser and Node
      const cartFPInput = [
        accountId, locId, billedToPartner.partnerId,
        customerName, customerPhone,
        pickupDate ? pickupDate.toLocaleDateString('en-CA') : '',
        // Full item detail — extras/fabric/stains/components/notes prevent collision on same name or price
        JSON.stringify(items.map(i => ({
          cat: i.category, name: i.name, qty: i.quantity, price: i.unitPrice,
          note: (i as any).note ?? '',
          extras:     JSON.stringify((i as any).extras ?? []),
          fabric:     JSON.stringify((i as any).fabric ?? null),
          stains:     (i as any).stains?.length ?? 0,
          components: JSON.stringify((i as any).components ?? []),
        })).sort((a, b) => a.name.localeCompare(b.name))),
        // Actual computed total guards against same-item same-name price edit collisions
        String(Math.round(total * 100)),
        discount ? `${discount.type}:${discount.value}` : '',
      ].join('|')
      let _h = 5381
      for (let _i = 0; _i < cartFPInput.length; _i++) _h = ((_h << 5) + _h + cartFPInput.charCodeAt(_i)) | 0
      const cartFingerprint = (_h >>> 0).toString(36)
      const keyValid     = !!(stored && stored.locId === locId && stored.cartFP === cartFingerprint)
      const pendingId    = keyValid ? stored!.id : doc(collection(db, 'accounts', accountId, 'orders')).id
      const pendingBarcode = keyValid ? stored!.barcode : crypto.randomUUID()
      if (!keyValid) {
        sessionStorage.setItem(PARTNER_IDEM_KEY, JSON.stringify({ id: pendingId, locId, barcode: pendingBarcode, cartFP: cartFingerprint }))
      }

      // Pre-generate payment doc ID (deterministic: orderId + suffix)
      const paymentDocId  = `${pendingId}_retail_partner`
      const paymentRef    = doc(db, 'accounts', accountId, 'payments', paymentDocId)

      // Use standard orderCounters (same as saveOrder)
      const counterRef = doc(db, 'accounts', accountId, 'orderCounters', locId)
      let orderNumber  = ''
      const roundedTotal = Math.round(total * 100) / 100

      await runTransaction(db, async tx => {
        // ── READS FIRST (all reads before any write) ────────────────────────
        const orderSnap   = await tx.get(doc(db, 'accounts', accountId, 'orders', pendingId))
        const counterSnap = await tx.get(counterRef)
        const paySnap     = await tx.get(paymentRef)

        // Idempotency: if order already committed, return existing number
        if (orderSnap.exists()) {
          // Recover saved values from committed order — no replay overwrites
          const od = orderSnap.data()!
          orderNumber = od.orderNumberString ?? String(od.orderNumber ?? 'committed')
          // Note: pendingBarcode already matches stored.barcode (from session)
          return  // skip all writes — transaction is a no-op
        }

        // ── WRITES ──────────────────────────────────────────────────────────
        const next = counterSnap.exists() ? (counterSnap.data()!.counter as number) + 1 : 1
        orderNumber = `${prefix}-${String(next).padStart(4, '0')}`
        tx.set(counterRef, { counter: next })

        const orderRef = doc(db, 'accounts', accountId, 'orders', pendingId)
        // orderId assigned for future reference
        tx.set(orderRef, {
          orderNumberString: orderNumber,
          orderNumber:       next,
          orderPrefix:       prefix,
          orderDate:         isoDate(new Date()),
          barcode:           pendingBarcode,
          customerName,
          customerPhone,
          pickupDate:        pickupDate ? isoDate(pickupDate) : '',
          items:             JSON.stringify(items.map(i => ({
            id: (i as any).id, garmentId: (i as any).garmentId,
            category: i.category, name: i.name,
            quantity: i.quantity, unitPrice: i.unitPrice, note: (i as any).note ?? '',
            ...((i as any).components?.length ? { components: (i as any).components } : {}),
            ...((i as any).extras?.length    ? { extras:     (i as any).extras     } : {}),
            ...((i as any).colour            ? { colour:     (i as any).colour     } : {}),
            ...((i as any).fabric            ? { fabric:     (i as any).fabric     } : {}),
            ...((i as any).stains?.length    ? { stains:     (i as any).stains    } : {}),
          }))),
          subTotalAmount:    roundedTotal,  // no discount on partner orders
          discountApplied:   discountAmount,
          discountType:      discountAmount > 0 ? 'flat' : null,
          orderAmount:       roundedTotal,
          paidAmount:        0,          // $0 collected from customer
          stillDueAmount:    0,           // $0 due — settled via partner invoice
          paymentMethod:     'Retail Partner',
          status:            'In progress',
          isPaid:            true,          // settled for customer handover
          location:          activeLocation.name,
          locationName:      activeLocation.name,
          locationId:        activeLocation.id,
          shopType:          activeLocation.shopType,
          orderNote:         orderNote || null,
          pieceCount:        totalPieceCount(items),
          completedBy:       '',
          jobCompletedDate:  null,
          createdAt:         serverTimestamp(),
          ...(staff?.name ? { servedBy: staff.name } : {}),
          // Partner billing fields
          billedToPartnerId:   billedToPartner.partnerId,
          billedToPartnerName: billedToPartner.partnerName,
          partnerAmountOwed:   roundedTotal,
          partnerInvoiceId:    null,  // set when grouped into invoice
          ...(appliedReferral ? {
            referralPartnerId:         appliedReferral.partnerId,
            referralCode:              appliedReferral.referralCode,
            referralPartnerName:       appliedReferral.partnerName,
          } : {}),
        })

        // Write payment INSIDE the transaction — atomic with the order.
        // paySnap.exists() check prevents double-write on idempotent retry.
        if (!paySnap.exists()) {
          tx.set(paymentRef, {
            orderId:           pendingId,
            orderNumberString: orderNumber,
            customerName,
            amount:            roundedTotal,
            method:            'Retail Partner',
            location:          activeLocation.name,
            paidBy:            staff?.name ?? '',
            paidAt:            serverTimestamp(),
            paidDate:          new Date().toLocaleDateString('en-CA'),
          })
        }
      })

      // Payment written atomically in the transaction above.
      sessionStorage.removeItem(PARTNER_IDEM_KEY)

      // Print labels then customer pickup slip
      try {
        await printer.printLabelsForOrder({
          orderNumberString: orderNumber,
          customerName, pickupDate: pickupDate?.toLocaleDateString('en-CA') ?? '',
          items: JSON.stringify(items), shopType: activeLocation?.shopType,
        })
        // Print customer receipt: shows prices, 'Billed to [partner]' and '$0 due'.
        // Uses the same path as normal checkout via printer.printReceipt.
        // billedToPartner field triggers the BILLED TO block in buildReceipt.ts.
        const now = new Date()
        await printer.printReceipt({
          businessName: (activeLocation as any)?.businessName || accountProfile?.businessName || '',
          locationName: activeLocation?.name ?? '',
          locationAddress: [
            [(activeLocation as any)?.shopNumber, (activeLocation as any)?.shoppingCentre].filter(Boolean).join(' '),
            activeLocation?.streetAddress,
            [activeLocation?.suburb, activeLocation?.state, (activeLocation as any)?.postCode].filter(Boolean).join(' '),
          ].filter(Boolean).join('\n'),
          locationPhone: (activeLocation as any)?.phone || '',
          abn: (activeLocation as any)?.abn || '',
          orderNumber,
          orderDate: now.toLocaleDateString('en-AU', { weekday:'long', day:'numeric', month:'long', year:'numeric' }),
          orderTime: now.toLocaleTimeString('en-AU', { hour:'numeric', minute:'2-digit', hour12:true }),
          servedBy: staff?.name || undefined,
          customerName, customerPhone,
          pickupDay: pickupDate?.toLocaleDateString('en-AU', { weekday:'long' }) ?? '',
          pickupDateFull: pickupDate?.toLocaleDateString('en-AU', { day:'numeric', month:'long', year:'numeric' }) ?? '',
          items: items.map(i => ({
            garmentId: (i as any).garmentId,
            category: i.category, name: i.name,
            qty: i.quantity,
            unitPrice: i.unitPrice + ((i as any).fabric?.price ?? 0),
            note: (i as any).note ?? '',
            extras: (i as any).extras ?? [],
            components: (i as any).components ?? [],
          })),
          pieceCount: totalPieceCount(items),
          subtotal: total,
          total,
          paidAmount: 0,
          stillDue: 0,
          paymentMethod: 'Partner Account',
          billedToPartner: billedToPartner.partnerName,
          orderNote: orderNote || undefined,
          barcode: pendingBarcode,
        })
      } catch (e) { console.warn('Partner billing print failed:', e) }
      // Reset sale
      setItems([]); setCustomerName(''); setCustomerPhone(''); setPickupDate(null)
      setOrderNote(''); setAppliedReferral(null); setBilledToPartner(null)
      setSuccess({ orderNumber, total, method: 'Partner Account' })
    } catch (e) {
      console.error('Partner order save failed:', e)
      // Do NOT clear sessionStorage on failure — preserve stable ID for retry (same cart/shop)
    }
    setSavingPartnerOrder(false)
  }
  const [showReferralEntry, setShowReferralEntry] = useState(false)
  const [referralCodeInput, setReferralCodeInput] = useState('')
  const [referralLooking, setReferralLooking] = useState(false)
  const [referralError, setReferralError] = useState('')
  const [showDrawerSuccess, setShowDrawerSuccess] = useState(false)
  const printer = usePrinter()
  const [saving, setSaving] = useState(false)
  const [success, setSuccess] = useState<{ orderNumber: string; total: number; method: string } | null>(null)

  // Keep the auto-update safety flag current.
  // window.__STITCH_CART_BUSY__ = true whenever a reload would lose user data.
  // POSLayout's registered safety check reads this before any automatic reload.
  // Covers: active cart, cash/split/pay-later payment sheets, voucher entry,
  //         voucher lookup in-flight, and order-save in progress.
  useEffect(() => {
    ;(window as any).__STITCH_CART_BUSY__ = (
      items.length > 0 ||
      showPayment ||
      showSplit ||
      showVoucherEntry ||
      voucherLooking ||
      saving
    )
  }, [items, showPayment, showSplit, showVoucherEntry, voucherLooking, saving])

  const rawTotal = items.reduce((sum, i) => {
    const extrasP = (i.extras ?? []).reduce((s, e) => s + e.price, 0)
    const fabricP = i.fabric?.price ?? 0
    const stainsP = (i.stains?.length ?? 0) * 2
    return sum + (i.unitPrice + extrasP + fabricP + stainsP) * i.quantity
  }, 0)
  const discountAmount = discount
    ? discount.type === 'percent' ? rawTotal * discount.value / 100 : Math.min(discount.value, rawTotal)
    : 0
  const afterDiscount = rawTotal - discountAmount
  const voucherDeduction = appliedVoucher ? Math.min(appliedVoucher.balance, afterDiscount) : 0
  const total = Math.max(0, afterDiscount - voucherDeduction)

  // True when a voucher fully covers the entire order balance:
  //   - Cart has items
  //   - Order has positive value after manual discounts (not an ordinary $0 sale)
  //   - A valid voucher is applied
  //   - Voucher deduction covers the full afterDiscount amount (currency-safe)
  //   - Pickup date is selected
  const isFullyCovered = (
    items.length > 0 &&
    afterDiscount > 0 &&
    appliedVoucher !== null &&
    Math.round(total * 100) === 0 &&
    pickupDate !== null
  )

  const categoryCount: Record<string, number> = {}
  items.forEach(i => {
    const base = i.category.replace(/ \d+$/, '')
    categoryCount[base] = (categoryCount[base] ?? 0) + 1
  })

  function handleKey(key: string) {
    setAmount(prev => {
      if (key === 'C') return '0'
      if (key === '.' && prev.includes('.')) return prev
      if (prev === '0' && key !== '.') return key
      const next = prev + key
      const parts = next.split('.')
      if (parts[1]?.length > 2) return prev
      return next
    })
  }

  function handleDelete() {
    setAmount(prev => prev.length <= 1 ? '0' : prev.slice(0, -1))
  }

  function handleAddToSale() {
    const val = parseFloat(amount)
    if (!val) return
    setItems(prev => [...prev, {
      id: crypto.randomUUID(), garmentId: crypto.randomUUID(),
      category: 'Custom', name: 'Custom Amount', quantity: 1, unitPrice: val, note: ''
    }])
    setAmount('0')
  }

  function handleItemSelected(categoryLabel: string, item: PriceItem) {
    const price = item.itemPrice > 0 ? item.itemPrice : parseFloat(amount) || 0
    // If long-pressed from an existing garment, reuse its garmentId (same group)
    const garmentId = longPressGarmentId ?? crypto.randomUUID()
    // Use base category name (no numbering — cleaner UI)
    const baseCategoryLabel = categoryLabel.replace(/ \d+$/, '')
    setItems(prev => [...prev, {
      id: crypto.randomUUID(), garmentId,
      category: baseCategoryLabel, name: item.itemName, quantity: 1, unitPrice: price, note: '',
      ...(item.components?.length ? { components: item.components } : {})
    }])
    if (item.itemPrice > 0) setAmount('0')
    setShowPicker(false)
    setPickerCategory(null)
    setLongPressGarmentId(null)
  }

  function updateItem(updated: SaleItem) {
    setItems(prev => prev.map(i => i.id === updated.id ? updated : i))
  }

  function updateGroupQty(garmentId: string, delta: number) {
    setItems(prev => {
      const groupItems = prev.filter(it => it.garmentId === garmentId)
      const currentQty = groupItems[0]?.quantity ?? 1
      const next = currentQty + delta
      if (next <= 0) return prev.filter(it => it.garmentId !== garmentId) // remove whole group
      return prev.map(it => it.garmentId === garmentId ? { ...it, quantity: next } : it)
    })
  }

  function clearSale() {
    setOrderNote('')
    clearPersistedSale()
    setPendingVoucher(null)
    setAppliedVoucher(null)
    sessionStorage.removeItem('__STITCH_VOUCHER_PENDING_ID__')  // reset for next order
    setAppliedReferral(null)
    setCalMonth(() => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() } })
  }

  async function autoPrintReceipt(params: {
    orderNumber: string; items: any[]; subtotal: number; total: number;
    discount?: number; voucherCode?: string; voucherDeduction?: number;
    paidAmount: number; stillDue: number; method: string; createdAt: Date; barcode?: string;
    pieceCount?: number;
  }) {
    if (printer.status !== 'connected' || !printer.thermalPrinter) return
    try {
      const defaultPickup = new Date()
      defaultPickup.setDate(defaultPickup.getDate() + 2)
      await printer.printReceipt({
        businessName: (activeLocation as any)?.businessName || accountProfile?.businessName || '',
        locationName: activeLocation?.name ?? '',
        locationAddress: [
          [(activeLocation as any)?.shopNumber, (activeLocation as any)?.shoppingCentre].filter(Boolean).join(' '),
          activeLocation?.streetAddress,
          [activeLocation?.suburb, activeLocation?.state, (activeLocation as any)?.postCode].filter(Boolean).join(' '),
        ].filter(Boolean).join('\n'),
        locationPhone: (activeLocation as any)?.phone || (activeLocation as any)?.businessPhone || '',
        abn: (activeLocation as any)?.abn || '',
        orderNumber: params.orderNumber,
        orderDate: params.createdAt.toLocaleDateString('en-AU', { weekday:'long', day:'numeric', month:'long', year:'numeric' }),
        orderTime: params.createdAt.toLocaleTimeString('en-AU', { hour:'numeric', minute:'2-digit', hour12:true }),
        servedBy: staff?.name || undefined,
        customerName,
        customerPhone,
        pickupDay: pickupDate?.toLocaleDateString('en-AU', { weekday:'long' }) ?? '',
        pickupDateFull: pickupDate?.toLocaleDateString('en-AU', { day:'numeric', month:'long', year:'numeric' }) ?? '',
        items: params.items.map((i: any) => ({ garmentId: i.garmentId, category: i.category, name: i.name, qty: i.quantity, unitPrice: i.unitPrice + (i.fabric?.price ?? 0) + (i.stains?.length ?? 0) * 2, note: i.note, extras: i.extras ?? [], components: i.components ?? [] })),
        pieceCount: params.pieceCount ?? totalPieceCount(params.items as SaleItem[]),
        subtotal: params.subtotal,
        discount: (params.discount ?? 0) > 0 ? params.discount : undefined,
        voucherCode: params.voucherCode,
        voucherDeduction: (params.voucherDeduction ?? 0) > 0 ? params.voucherDeduction : undefined,
        total: params.total,
        paidAmount: params.paidAmount,
        stillDue: params.stillDue,
        paymentMethod: params.method,
        orderNote: orderNote || undefined,
        barcode: params.barcode,
      }, 2)
      // Open drawer for cash payments
      if (params.method === 'Cash' || params.method === 'Split') {
        await printer.openDrawer()
      }

      // Print garment labels (1 copy — same logic as Order Detail view)
      await printer.printLabelsForOrder({
        orderNumberString: params.orderNumber,
        customerName,
        pickupDate: pickupDate?.toLocaleDateString('en-CA') ?? '',
        items: JSON.stringify(items.map(i => ({
          id: i.id, garmentId: i.garmentId, category: i.category,
          name: i.name, quantity: i.quantity, unitPrice: i.unitPrice, note: i.note,
          ...(i.components?.length ? { components: i.components } : {})
        }))),
        shopType: activeLocation?.shopType,
      })
    } catch (e) {
      console.warn('Auto-print failed:', e)
    }
  }

  async function handlePay(method: 'Cash' | 'Card' | 'Pay Later') {
    if (!accountId || !activeLocation || items.length === 0) return
    setShowPayment(false)
    setSaving(true)
    try {
      const prefix = activeLocation.orderPrefix
        || activeLocation.name.slice(0, 3).toUpperCase()
      const { orderNumber, orderId, barcode } = await saveOrder({
        accountId,
        locationId: activeLocation.id,
        locationName: activeLocation.name,
        shopType: activeLocation.shopType,
        orderPrefix: prefix,
        customerName,
        customerPhone,
        pickupDate,
        items,
        total,
        discountAmount,
        paymentMethod: method,
        orderNote,
        servedBy: staff?.name || undefined,
        voucherCode: appliedVoucher?.code,
        voucherDeduction: voucherDeduction > 0 ? voucherDeduction : undefined,
        ...(appliedReferral ? {
          referralPartnerId: appliedReferral.partnerId,
          referralCode: appliedReferral.referralCode,
          referralPartnerName: appliedReferral.partnerName,
          referralPartnerLocationId: appliedReferral.partnerLocationId,
          referralPartnerLocationName: appliedReferral.partnerLocationName,
          referralDiscountPercent: 10,
          referralDiscountAmount: discountAmount,
        } : {}),
      })
      if (appliedVoucher && voucherDeduction > 0 && accountId) {
        const newBalance = Math.round((appliedVoucher.balance - voucherDeduction) * 100) / 100
        await updateDoc(doc(db, 'accounts', accountId, 'vouchers', appliedVoucher.id), {
          balance: newBalance,
          isRedeemed: newBalance <= 0,
          lastUsedDate: new Date().toLocaleDateString('en-CA'),
        })
      }
      if (method !== 'Pay Later') {
        await writePayment(db, accountId, {
          orderId,
          orderNumberString: orderNumber,
          customerName,
          amount: total,
          method,
          location: activeLocation.name,
          staffName: staff?.name ?? 'Unknown',
        })
      }
      setSuccess({ orderNumber, total, method })
      autoPrintReceipt({ orderNumber, items, subtotal: rawTotal, discount: discountAmount > 0 ? discountAmount : undefined, voucherCode: appliedVoucher?.code, voucherDeduction: voucherDeduction > 0 ? voucherDeduction : undefined, total, paidAmount: method !== 'Pay Later' ? total : 0, stillDue: method !== 'Pay Later' ? 0 : total, method, createdAt: new Date(), barcode, pieceCount: totalPieceCount(items) })
      clearSale()
    } catch (e) {
      console.error(e)
    } finally {
      setSaving(false)
    }
  }

  async function handleTodaysDue() {
    if (!accountId || !activeLocation) return
    const today = new Date().toLocaleDateString('en-CA') // YYYY-MM-DD local time
    try {
      const snap = await getDocs(query(
        collection(db, 'accounts', accountId, 'orders'),
        where('location', '==', activeLocation.name),
        where('pickupDate', '==', today),
        where('status', '==', 'In progress'),
      ))
      if (snap.empty) {
        alert('No In progress orders due today.')
        return
      }
      const orders = snap.docs.map(d => {
        const o = d.data()
        let items = []
        try { items = JSON.parse(o.items || '[]') } catch { items = [] }
        return {
          orderNumberString: o.orderNumberString ?? '',
          customerName:      o.customerName ?? '',
          customerPhone:     o.customerPhone ?? '',
          orderAmount:       o.orderAmount ?? 0,
          items:             items.map((it: any) => ({
            category:  it.category  ?? '',
            name:      it.name      ?? '',
            quantity:  it.quantity  ?? 1,
            unitPrice: it.unitPrice ?? 0,
            note:      it.note      ?? '',
          })),
          status:    o.status    ?? 'In progress',
          orderNote: o.orderNote ?? '',
        }
      }).sort((a, b) => a.orderNumberString.localeCompare(b.orderNumberString))

      const dateLabel = new Date().toLocaleDateString('en-AU', {
        day: 'numeric', month: 'long', year: 'numeric'
      })
      await printer.printPickupSheet({
        businessName: (activeLocation as any).businessName || accountProfile?.businessName || activeLocation?.name || '',
        locationName: activeLocation.name,
        date: dateLabel,
        orders,
      })
    } catch (e) {
      console.error('Today\'s Due print failed:', e)
      alert('Print failed — check printer connection.')
    }
  }

  async function handleSplitPay(cash: number, card: number, stillDue: number) {
    if (!accountId || !activeLocation || items.length === 0) return
    setShowSplit(false)
    setSaving(true)
    try {
      const prefix = activeLocation.orderPrefix
        || activeLocation.name.slice(0, 3).toUpperCase()
      const paidAmount = Math.round((cash + card) * 100) / 100
      const isPaid = stillDue === 0
      const method = cash > 0 && card > 0 ? 'Split' : cash > 0 ? 'Cash' : 'Card'

      const { orderNumber, orderId, barcode } = await saveOrder({
        accountId,
        locationId: activeLocation.id,
        locationName: activeLocation.name,
        shopType: activeLocation.shopType,
        orderPrefix: prefix,
        customerName,
        customerPhone,
        pickupDate,
        items,
        total,
        discountAmount,
        paymentMethod: method as any,
        orderNote,
        overridePaidAmount: paidAmount,
        overrideStillDue: stillDue,
        overrideIsPaid: isPaid,
        servedBy: staff?.name || undefined,
        voucherCode: appliedVoucher?.code,
        voucherDeduction: voucherDeduction > 0 ? voucherDeduction : undefined,
        ...(appliedReferral ? {
          referralPartnerId: appliedReferral.partnerId,
          referralCode: appliedReferral.referralCode,
          referralPartnerName: appliedReferral.partnerName,
          referralPartnerLocationId: appliedReferral.partnerLocationId,
          referralPartnerLocationName: appliedReferral.partnerLocationName,
          referralDiscountPercent: 10,
          referralDiscountAmount: discountAmount,
        } : {}),
      })
      if (appliedVoucher && voucherDeduction > 0 && accountId) {
        const newBalance = Math.round((appliedVoucher.balance - voucherDeduction) * 100) / 100
        await updateDoc(doc(db, 'accounts', accountId, 'vouchers', appliedVoucher.id), {
          balance: newBalance,
          isRedeemed: newBalance <= 0,
          lastUsedDate: new Date().toLocaleDateString('en-CA'),
        })
      }
      // Write separate payment records for cash and card portions
      if (cash > 0) {
        await writePayment(db, accountId, {
          orderId, orderNumberString: orderNumber, customerName,
          amount: cash, method: 'Cash',
          location: activeLocation.name, staffName: staff?.name ?? 'Unknown',
        })
      }
      if (card > 0) {
        await writePayment(db, accountId, {
          orderId, orderNumberString: orderNumber, customerName,
          amount: card, method: 'Card',
          location: activeLocation.name, staffName: staff?.name ?? 'Unknown',
        })
      }
      setSuccess({ orderNumber, total: paidAmount, method })
      autoPrintReceipt({ orderNumber, items, subtotal: rawTotal, discount: discountAmount > 0 ? discountAmount : undefined, voucherCode: appliedVoucher?.code, voucherDeduction: voucherDeduction > 0 ? voucherDeduction : undefined, total, paidAmount, stillDue, method, createdAt: new Date(), barcode, pieceCount: totalPieceCount(items) })
      clearSale()
    } catch (e) {
      console.error(e)
    } finally {
      setSaving(false)
    }
  }

  // ── Voucher-covered order ────────────────────────────────────────────────────
  // Called when isFullyCovered is true. Runs a single Firestore transaction that:
  //   1. Reads the order counter and voucher document (all reads before writes)
  //   2. Revalidates voucher: existence, not redeemed, balance still sufficient, expiry
  //   3. Writes the counter, order document (paymentMethod: 'Voucher', isPaid: true,
  //      paidAmount: 0, stillDueAmount: 0, voucherDeduction = afterDiscount)
  //   4. Updates the voucher balance (and marks isRedeemed if balance reaches zero)
  // No writePayment() call — no fictitious cash or card entry in revenue reports.
  // sessionStorage key: stable order doc ID for voucher-pay idempotency.
  // If Firebase commits but client loses connection, the same ID is reused on
  // retry; the transaction finds the existing document and skips all writes.
  const VOUCHER_IDEM_KEY = '__STITCH_VOUCHER_PENDING_ID__'
  const PARTNER_IDEM_KEY = '__STITCH_PARTNER_PENDING_ID__'

  async function handleVoucherPay() {
    if (!accountId || !activeLocation || items.length === 0 || !appliedVoucher || !pickupDate) return
    if (saving) return
    setSaving(true)

    try {
      const prefix = activeLocation.orderPrefix
        || activeLocation.name.slice(0, 3).toUpperCase()
      const savedBarcode = crypto.randomUUID()
      const ordersRef = collection(db, 'accounts', accountId, 'orders')
      const counterRef = doc(db, 'accounts', accountId, 'orderCounters', activeLocation.id)
      const voucherRef = doc(db, 'accounts', accountId, 'vouchers', appliedVoucher.id)

      // Generate stable order ID once, persist to sessionStorage.
      // On network-loss retry (same tab or page reload), the same doc ID is
      // reused. Transaction reads it first — if it exists, the previous commit
      // succeeded and we skip all writes (no duplicate, no double deduction).
      let pendingId = sessionStorage.getItem(VOUCHER_IDEM_KEY)
      if (!pendingId) {
        pendingId = doc(ordersRef).id
        sessionStorage.setItem(VOUCHER_IDEM_KEY, pendingId)
      }
      const newOrderRef = doc(ordersRef, pendingId)

      let orderNumberString = ''
      let alreadyCommitted = false

      await runTransaction(db, async (tx) => {
        // ── All reads first (Firestore requires reads before writes) ────────────
        // Idempotency check: if doc already exists, previous transaction committed
        // but the client lost connection before receiving confirmation.
        const existingSnap = await tx.get(newOrderRef)
        if (existingSnap.exists()) {
          orderNumberString = existingSnap.data().orderNumberString ?? ''
          alreadyCommitted = true
          return  // skip all writes — order and voucher deduction already done
        }

        const counterSnap = await tx.get(counterRef)
        const voucherSnap = await tx.get(voucherRef)

        // Revalidate voucher from Firestore (not cached appliedVoucher.balance)
        if (!voucherSnap.exists()) throw new Error('Voucher no longer exists')
        const lv = voucherSnap.data()  // "latest voucher"
        if (lv.isRedeemed) throw new Error('This voucher has already been fully redeemed')
        if (typeof lv.balance !== 'number' || lv.balance < 0) throw new Error('Invalid voucher balance')
        if (lv.expiryDate && lv.expiryDate < new Date().toLocaleDateString('en-CA')) {
          throw new Error('This voucher has expired')
        }
        // Currency-safe: balance must cover the full post-discount order value
        if (Math.round(lv.balance * 100) < Math.round(afterDiscount * 100)) {
          throw new Error(
            `Voucher balance ($${lv.balance.toFixed(2)}) is no longer sufficient to cover this order ($${afterDiscount.toFixed(2)})`
          )
        }

        // ── All writes after reads ──────────────────────────────────────────────
        const next = counterSnap.exists() ? (counterSnap.data().counter as number) + 1 : 1
        tx.set(counterRef, { counter: next })
        orderNumberString = `${prefix}-${String(next).padStart(4, '0')}`

        // Actual deduction from latest balance (re-computed inside transaction)
        const actualDeduction = Math.min(lv.balance, afterDiscount)
        // subTotalAmount follows existing formula: total + discountAmount
        // (total = 0 for fully covered; subTotalAmount = discountAmount)
        const subTotalAmount = 0 + discountAmount

        tx.set(newOrderRef, {
          orderNumber: next,
          orderNumberString,
          orderDate: isoDate(new Date()),
          customerName,
          customerPhone,
          pickupDate: isoDate(pickupDate),
          items: JSON.stringify(items.map(i => ({
            id: i.id, garmentId: i.garmentId, category: i.category, name: i.name,
            quantity: i.quantity, unitPrice: i.unitPrice, note: i.note,
            ...(i.components?.length ? { components: i.components } : {}),
            ...(i.extras?.length   ? { extras:     i.extras     } : {}),
            ...(i.colour            ? { colour:     i.colour     } : {}),
            ...(i.fabric            ? { fabric:     i.fabric     } : {}),
            ...(i.stains?.length   ? { stains:     i.stains     } : {}),
          }))),
          subTotalAmount: Math.round(subTotalAmount * 100) / 100,
          discountApplied: Math.round(discountAmount * 100) / 100,
          discountType: discountAmount > 0 ? 'flat' : null,
          orderAmount:    0,
          paidAmount:     0,
          stillDueAmount: 0,
          isPaid:         true,
          status:         'In progress',
          location:       activeLocation.name,
          locationName:   activeLocation.name,
          locationId:     activeLocation.id,
          paymentMethod:  'Voucher',
          barcode:        savedBarcode,
          orderNote:      orderNote || null,
          pieceCount:     totalPieceCount(items),
          completedBy:    '',
          jobCompletedDate: null,
          createdAt:      serverTimestamp(),
          ...(staff?.name ? { servedBy: staff.name } : {}),
          voucherCode:      appliedVoucher.code,
          voucherDeduction: Math.round(actualDeduction * 100) / 100,
          ...(appliedReferral ? {
            referralPartnerId:            appliedReferral.partnerId,
            referralCode:                 appliedReferral.referralCode,
            referralPartnerName:          appliedReferral.partnerName,
            referralPartnerLocationId:    appliedReferral.partnerLocationId,
            referralPartnerLocationName:  appliedReferral.partnerLocationName,
            referralDiscountPercent:      10,
            referralDiscountAmount:       Math.round(discountAmount * 100) / 100,
          } : {}),
        })

        // Update voucher: deduct from latest balance, mark redeemed if zero
        const newBalance = Math.round((lv.balance - actualDeduction) * 100) / 100
        tx.update(voucherRef, {
          balance:      newBalance,
          isRedeemed:   newBalance <= 0,
          lastUsedDate: new Date().toLocaleDateString('en-CA'),
        })
      })

      // Transaction committed (new or idempotent retry) — clear idempotency key
      sessionStorage.removeItem(VOUCHER_IDEM_KEY)
      if (!alreadyCommitted) {
        autoPrintReceipt({
          orderNumber:      orderNumberString,
          items,
          subtotal:         rawTotal,
          discount:         discountAmount > 0 ? discountAmount : undefined,
          voucherCode:      appliedVoucher.code,
          voucherDeduction: voucherDeduction,
          total:            0,
          paidAmount:       0,
          stillDue:         0,
          method:           'Voucher',
          createdAt:        new Date(),
          barcode:          savedBarcode,
          pieceCount:       totalPieceCount(items),
        })
      }
      setSuccess({ orderNumber: orderNumberString, total: 0, method: 'Voucher' })
      clearSale()
    } catch (e: any) {
      // Do NOT clear sessionStorage on failure — preserve stable ID for retry.
      alert(e?.message ?? 'Failed to create order. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  function calDays(year: number, month: number) {
    const first = new Date(year, month, 1).getDay()
    const total = new Date(year, month + 1, 0).getDate()
    return { first, total }
  }
  function prevMonth() {
    setCalMonth(c => c.month === 0 ? { year: c.year - 1, month: 11 } : { year: c.year, month: c.month - 1 })
  }
  function nextMonth() {
    setCalMonth(c => c.month === 11 ? { year: c.year + 1, month: 0 } : { year: c.year, month: c.month + 1 })
  }

  const locationLabel = activeLocation?.name ?? 'Select Location'

  return (
    <div className="flex h-full bg-gray-100 overflow-hidden">

      {/* Success overlay */}
      {success && (
        <SuccessToast
          orderNumber={success.orderNumber}
          total={success.total}
          paymentMethod={success.method}
          onDone={() => setSuccess(null)}
        />
      )}

      {/* Saving overlay */}
      {saving && (
        <div className="fixed inset-0 z-[99] bg-black/40 flex items-center justify-center">
          <div className="bg-white rounded-2xl px-8 py-6 flex flex-col items-center gap-3">
            <div className="w-8 h-8 border-2 border-navy border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-medium text-gray-700">Saving order…</p>
          </div>
        </div>
      )}

      {/* ── LEFT + MIDDLE ── */}
      <div className="flex flex-col flex-1 overflow-hidden">
        <div className="flex flex-1 overflow-hidden">

          {/* LEFT PANEL */}
          <div className="w-56 shrink-0 bg-white border-r border-gray-200 flex flex-col">
            <div className="px-4 pt-4 pb-3 border-b border-gray-100 text-center">
              <div className="flex flex-col items-center mb-2">
                {/* Business name */}
                <div className="text-center px-2">
                  {accountProfile?.logoUrl
                    ? <img src={accountProfile.logoUrl} alt={activeLocation?.businessName || accountProfile.businessName} className="h-10 object-contain mx-auto" />
                    : <p className="font-bold text-navy text-sm leading-tight">{activeLocation?.businessName || accountProfile?.businessName || 'Your Business'}</p>
                  }
                </div>
                {/* Powered by Stitch */}
                <div className="flex items-center gap-1 mt-1">
                  <span className="text-gray-400 text-xs">powered by</span>
                  <img src="/stitch-logo.png" alt="Stitch" className="h-5 object-contain opacity-40" />
                </div>

              </div>
              <div className="w-full flex flex-col items-center gap-1 px-2.5 py-1">
                <div className="flex items-center gap-1.5">
                  <MapPin size={12} className="text-navy shrink-0" />
                  <span className="text-sm font-semibold text-gray-800 truncate">{locationLabel}</span>
                </div>
                {googleRating && (
                  <div className="flex items-center gap-1 text-xs text-gray-500">
                    <span className="font-medium text-gray-600">Google</span>
                    <span className="font-semibold text-gray-800">{googleRating.rating.toFixed(1)}</span>
                    <span className="text-amber-400">★</span>
                    <span className="text-gray-400">({googleRating.count})</span>
                  </div>
                )}
                {staff && (
                  <div className="relative">
                    <button
                      onClick={() => setShowStaffMenu(m => !m)}
                      className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-gray-100 hover:bg-gray-200 active:bg-gray-300 transition-colors">
                      <span className="text-xs text-gray-600 font-medium">Staff: {staff.name.split(' ')[0]}</span>
                    </button>
                    {showStaffMenu && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setShowStaffMenu(false)} />
                        <div className="absolute left-1/2 -translate-x-1/2 top-full mt-1 z-50 bg-white rounded-xl shadow-xl border border-gray-100 overflow-hidden w-40">
                          <button
                            onClick={() => { clearStaff(); setShowStaffMenu(false); navigate('/pin') }}
                            className="w-full flex items-center gap-2 px-4 py-3 hover:bg-red-50 text-red-500 text-sm font-medium transition-colors">
                            🔒 Log out?
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="px-4 py-3 border-b border-gray-100">
              <div className="bg-gray-50 rounded-xl px-3 py-3 text-center border border-gray-200">
                <span className="text-4xl font-bold text-gray-900 tabular-nums">${amount}</span>
              </div>
            </div>

            <div className="px-3 py-2 grid grid-cols-3 gap-1.5">
              {['1','2','3','4','5','6','7','8','9'].map(k => (
                <button key={k} onClick={() => handleKey(k)}
                  className="h-12 rounded-xl bg-gray-50 text-gray-800 text-xl font-semibold hover:bg-gray-100 active:scale-95 transition-all border border-gray-100">{k}
                </button>
              ))}
              <button onClick={() => handleKey('.')}
                className="h-12 rounded-xl bg-gray-50 text-gray-800 text-xl font-semibold hover:bg-gray-100 active:scale-95 transition-all border border-gray-100">.
              </button>
              <button onClick={() => handleKey('0')}
                className="h-12 rounded-xl bg-gray-50 text-gray-800 text-xl font-semibold hover:bg-gray-100 active:scale-95 transition-all border border-gray-100">0
              </button>
              <button onClick={handleDelete}
                className="h-12 rounded-xl bg-gray-50 text-gray-500 hover:bg-gray-100 active:scale-95 transition-all border border-gray-100 flex items-center justify-center">
                <Delete size={17} />
              </button>
            </div>



            <div className="px-3 pb-3">
              <button onClick={handleAddToSale}
                className="w-full py-2.5 rounded-xl bg-gray-600 hover:bg-gray-700 text-white font-semibold text-sm transition-colors active:scale-95">
                Add to Sale
              </button>
            </div>
          </div>

          {/* MIDDLE PANEL */}
          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto p-3">
              {loading ? (
                <div className="flex items-center justify-center h-full text-gray-400">
                  <div className="text-center">
                    <div className="w-8 h-8 border-2 border-navy border-t-transparent rounded-full animate-spin mx-auto mb-3" />
                    <p className="text-sm">Loading…</p>
                  </div>
                </div>
              ) : (
                <>
                {/* Quick Items strip */}
                {activeQuickItems.length > 0 && (
                  <div className="flex gap-2 overflow-x-auto pb-2 mb-2 scrollbar-hide">
                    {activeQuickItems.map(qi => (
                      <button key={qi.itemId}
                        onClick={() => {
                          setItems(prev => [...prev, {
                            id: crypto.randomUUID(), garmentId: crypto.randomUUID(),
                            category: qi.category, name: qi.name,
                            quantity: 1, unitPrice: qi.price, note: '',
                            ...(qi.components?.length ? { components: qi.components } : {})
                          }])
                        }}
                        className="shrink-0 flex flex-col items-center justify-center bg-navy/5 border border-navy/20 rounded-xl px-3 py-2 hover:bg-navy hover:text-white hover:border-navy active:scale-95 transition-all">
                        <span className="text-xs font-semibold whitespace-nowrap text-navy group-hover:text-white">{qi.name}</span>
                        <span className="text-[9px] font-medium text-gray-400 uppercase tracking-wide whitespace-nowrap">{qi.category}</span>
                        <span className="text-xs text-gray-500">${qi.price.toFixed(2)}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-3 gap-2">
                  {categories.map(cat => (
                    <button key={cat.id}
                      onClick={() => { setPickerCategory(cat.categoryName); setShowPicker(true) }}
                      className="flex items-center justify-center rounded-2xl bg-white border border-gray-200 text-gray-800 hover:bg-navy hover:text-white hover:border-navy active:scale-95 transition-all shadow-sm min-h-[80px] px-2 text-center">
                      <span className="font-semibold text-base leading-tight">{cat.categoryName}</span>
                    </button>
                  ))}
                </div>
                </>
              )}
            </div>
            <div className="border-t border-gray-200 bg-white px-4 py-2.5 flex items-center gap-3">
              <div className="w-8 h-8 rounded-full border-2 border-gray-300 flex items-center justify-center shrink-0">
                <span className="text-sm font-bold text-gray-600">
                  {totalPieceCount(items)}
                </span>
              </div>
              <span className="text-sm text-gray-400">
              {items.length === 0 ? 'items in current sale' : (() => {
                  const pieces = totalPieceCount(items)
                  return `${pieces} piece${pieces !== 1 ? 's' : ''}, ${items.length} service${items.length !== 1 ? 's' : ''}`
                })()}
            </span>

            </div>
          </div>
        </div>

        {/* BOTTOM ACTION BAR */}
        <div className="flex shrink-0 bg-white border-t border-gray-200 px-3 py-2 gap-2">
          <button onClick={handleTodaysDue}
            className="flex-1 py-2.5 rounded-xl bg-blue-500 hover:bg-blue-600 active:scale-95 text-white text-sm font-semibold transition-all">
            Today's Due
          </button>
          <button onClick={() => setShowDiscountSheet(true)}
            className="flex-1 py-2.5 rounded-xl bg-red-500 hover:bg-red-600 active:scale-95 text-white text-sm font-semibold transition-all">
            {discount ? `${discount.type === 'percent' ? discount.value + '%' : '$' + discount.value.toFixed(2)} off` : 'Discount'}
          </button>
          <button
            onClick={async () => {
              if (!accountId || !activeLocation) return
              await printer.openDrawer()
              addDoc(collection(db, 'accounts', accountId, 'drawerLogs'), {
                openedAt: serverTimestamp(),
                openedBy: staff?.name ?? 'Unknown',
                location: activeLocation.name,
                locationId: activeLocation.id,
              }).catch(() => {})
              setShowDrawerSuccess(true)
            }}
            className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-white text-sm font-semibold transition-all">
            Open Drawer
          </button>
          <button
            onClick={() => setShowScanner(true)}
            className="flex-1 py-2.5 rounded-xl bg-green-600 hover:bg-green-700 active:scale-95 text-white text-sm font-semibold transition-all flex items-center justify-center gap-1.5">
            <ScanLine size={15} /> Scan
          </button>
        </div>
      </div>

      {/* ── RIGHT PANEL — Current Sale ── */}
      <div className="w-[440px] shrink-0 bg-white border-l border-gray-200 flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 relative">
          <h2 className="font-bold text-gray-900 text-base">Current Sale</h2>
          <button onClick={() => setShowSaleMenu(m => !m)}
            className={`p-1.5 rounded-lg transition-colors ${showSaleMenu ? 'bg-navy text-white' : 'text-gray-400 hover:text-gray-600'}`}>
            <MoreHorizontal size={18} />
          </button>
          {/* Sale menu */}
          {showSaleMenu && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setShowSaleMenu(false)} />
              <div className="absolute top-full right-3 z-50 mt-1 bg-white rounded-xl shadow-xl border border-gray-100 overflow-hidden w-48">
                <button onClick={() => { setShowSaleMenu(false); setShowClearConfirm(true) }}
                  className="w-full flex items-center gap-2.5 px-4 py-3 hover:bg-red-50 text-red-500 text-sm font-medium transition-colors border-b border-gray-50">
                  🗑️ Clear Sale
                </button>
                <button onClick={() => { setShowSaleMenu(false); setShowNoteSheet(true) }}
                  className="w-full flex items-center gap-2.5 px-4 py-3 hover:bg-gray-50 text-gray-600 text-sm font-medium transition-colors border-b border-gray-50">
                  📝 Order Note{orderNote ? ' ✓' : ''}
                </button>
                <button onClick={() => { setShowSaleMenu(false); setVoucherInput(''); setVoucherLookupResult('notfound'); setShowVoucherEntry(true) }}
                  className="w-full flex items-center gap-2.5 px-4 py-3 hover:bg-gray-50 text-gray-600 text-sm font-medium transition-colors border-b border-gray-50">
                  🎟️ Apply Voucher{appliedVoucher ? ' ✓' : ''}
                </button>
                {accountId === SEW_SMART_ACCOUNT_ID && (
                  <button onClick={() => { setShowSaleMenu(false); setReferralCodeInput(''); setReferralError(''); setShowReferralEntry(true) }}
                    className="w-full flex items-center gap-2.5 px-4 py-3 hover:bg-gray-50 text-gray-600 text-sm font-medium transition-colors border-b border-gray-50">
                    🏷️ Referral Code{appliedReferral ? ' ✓' : ''}
                  </button>
                )}
                <button onClick={() => { setShowSaleMenu(false); loadPartners(); setPartnerSearch(''); setShowPartnerPicker(true) }}
                  className="w-full flex items-center gap-2.5 px-4 py-3 hover:bg-gray-50 text-gray-600 text-sm font-medium transition-colors">
                  🏢 Bill to Retail Partner{billedToPartner ? ' ✓' : ''}
                </button>
              </div>
            </>
          )}
          {/* Order Note sheet */}
          {showNoteSheet && (
            <div className="fixed inset-0 z-50 flex items-end justify-center" onClick={() => setShowNoteSheet(false)}>
              <div className="absolute inset-0 bg-black/30" />
              <div className="relative z-10 bg-white rounded-t-3xl w-full max-w-sm pb-10 pt-4 shadow-2xl"
                onClick={e => e.stopPropagation()}>
                <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-4" />
                <h3 className="text-center font-bold text-gray-900 text-base mb-4 px-4">Order Note</h3>
                <div className="px-6 mb-4">
                  <textarea
                    value={orderNote}
                    onChange={e => setOrderNote(e.target.value)}
                    placeholder="e.g. Call before pickup · Rush order · Handle with care"
                    rows={4}
                    autoFocus
                    className="w-full border border-gray-200 rounded-2xl px-4 py-3 text-sm text-gray-800 resize-none focus:outline-none focus:border-navy"
                  />
                </div>
                <div className="px-6 flex gap-3">
                  {orderNote && (
                    <button onClick={() => { setOrderNote(''); setShowNoteSheet(false) }}
                      className="flex-1 py-3 rounded-2xl border border-red-200 text-red-500 font-semibold text-sm">
                      Remove Note
                    </button>
                  )}
                  <button onClick={() => setShowNoteSheet(false)}
                    className="flex-1 py-3 rounded-2xl bg-navy text-white font-semibold text-sm">
                    Done
                  </button>
                </div>
              </div>
            </div>
          )}


          {/* Partner billing picker */}
          {showPartnerPicker && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setShowPartnerPicker(false)}>
              <div className="absolute inset-0 bg-black/40" />
              <div className="relative z-10 bg-white rounded-2xl w-full max-w-sm shadow-2xl flex flex-col max-h-[80dvh]"
                onClick={e => e.stopPropagation()}>
                <div className="px-4 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
                  <h3 className="font-bold text-gray-900 text-base">Select Retail Partner</h3>
                  <button onClick={() => setShowPartnerPicker(false)} className="text-gray-400 hover:text-gray-600 p-1">✕</button>
                </div>
                <div className="px-4 py-3 border-b border-gray-50 shrink-0">
                  <input
                    type="search" value={partnerSearch} onChange={e => setPartnerSearch(e.target.value)}
                    placeholder="Search partner accounts…"
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-indigo-400"
                    autoFocus
                  />
                </div>
                <div className="flex-1 overflow-y-auto px-4 py-2 space-y-1">
                  {partnerListLoading ? (
                    <p className="text-sm text-gray-400 text-center py-4">Loading…</p>
                  ) : partnerList.filter(p => p.partnerName.toLowerCase().includes(partnerSearch.toLowerCase())).length === 0 ? (
                    <p className="text-sm text-gray-400 text-center py-4">No partner accounts found</p>
                  ) : (
                    partnerList.filter(p => p.partnerName.toLowerCase().includes(partnerSearch.toLowerCase())).map(p => (
                      <button key={p.partnerId} onClick={() => { setBilledToPartner(p); setShowPartnerPicker(false) }}
                        className={`w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-colors ${
                          billedToPartner?.partnerId === p.partnerId ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' : 'hover:bg-gray-50 text-gray-800'
                        }`}>
                        <p className="font-semibold">{p.partnerName}</p>
                        {p.shoppingCentre && <p className="text-xs text-gray-400 mt-0.5">{p.shoppingCentre}</p>}
                      </button>
                    ))
                  )}
                </div>
                {billedToPartner && (
                  <div className="px-4 py-3 border-t border-gray-100 shrink-0">
                    <button onClick={() => { setBilledToPartner(null); setShowPartnerPicker(false) }}
                      className="w-full py-2.5 rounded-xl border border-red-200 text-red-500 text-sm font-semibold">
                      Remove partner billing
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Voucher entry sheet */}
          {showVoucherEntry && (
            <div className="fixed inset-0 z-50 flex items-end justify-center" onClick={() => setShowVoucherEntry(false)}>
              <div className="absolute inset-0 bg-black/30" />
              <div className="relative z-10 bg-white rounded-t-3xl w-full max-w-sm pb-10 pt-4 shadow-2xl"
                onClick={e => e.stopPropagation()}>
                <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-4" />
                <h3 className="text-center font-bold text-gray-900 text-base mb-4 px-4">🎟️ Apply Voucher</h3>
                <div className="px-6 mb-4 flex gap-2">
                  <input
                    value={voucherInput}
                    onChange={e => { setVoucherInput(e.target.value.toUpperCase()); setVoucherLookupResult('notfound') }}
                    placeholder="Enter voucher code"
                    autoFocus
                    className="flex-1 border border-gray-200 rounded-xl px-4 py-3 text-sm font-mono tracking-widest focus:outline-none focus:border-navy uppercase"
                  />
                  <button onClick={() => lookupVoucherByCode(voucherInput)}
                    disabled={!voucherInput.trim() || voucherLooking}
                    className="px-4 py-3 rounded-xl bg-navy text-white text-sm font-semibold disabled:opacity-40">
                    {voucherLooking ? '…' : 'Find'}
                  </button>
                </div>
                {voucherLookupResult && voucherLookupResult !== 'notfound' && (
                  <div className="mx-6 mb-4 p-4 bg-amber-50 border border-amber-200 rounded-xl">
                    <p className="text-sm font-semibold text-amber-900">{voucherLookupResult.customerName || 'Customer'}</p>
                    <p className="text-2xl font-bold text-amber-700 mt-0.5">${voucherLookupResult.balance.toFixed(2)} available</p>
                    <button
                      onClick={() => { setAppliedVoucher(voucherLookupResult as any); setPendingVoucher(null); setShowVoucherEntry(false) }}
                      className="w-full mt-3 py-3 rounded-xl bg-amber-500 text-white font-semibold text-sm hover:bg-amber-600 transition-colors">
                      Apply to Sale
                    </button>
                  </div>
                )}
                {voucherInput.length >= 4 && voucherLookupResult === 'notfound' && !voucherLooking && (
                  <p className="text-center text-sm text-gray-400 mb-4">No active voucher found for this code</p>
                )}
                {appliedVoucher && (
                  <div className="px-6 mb-2">
                    <button onClick={() => { setAppliedVoucher(null); setShowVoucherEntry(false) }}
                      className="w-full py-3 rounded-xl border border-red-200 text-red-500 font-semibold text-sm">
                      Remove Applied Voucher ({appliedVoucher.code})
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Clear Sale confirmation */}
          {showClearConfirm && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <div className="absolute inset-0 bg-black/30" onClick={() => setShowClearConfirm(false)} />
              <div className="relative z-10 bg-white rounded-2xl shadow-xl p-6 w-72 text-center">
                <p className="text-2xl mb-2">🗑️</p>
                <h3 className="font-bold text-gray-900 text-base mb-1">Clear Sale?</h3>
                <p className="text-sm text-gray-500 mb-5">This will remove all items from the current sale.</p>
                <div className="grid grid-cols-2 gap-2">
                  <button onClick={() => setShowClearConfirm(false)}
                    className="py-2.5 rounded-xl border border-gray-200 text-gray-600 text-sm font-medium hover:bg-gray-50 transition-colors">
                    Cancel
                  </button>
                  <button onClick={() => { clearSale(); setShowClearConfirm(false) }}
                    className="py-2.5 rounded-xl bg-red-500 hover:bg-red-600 text-white text-sm font-semibold transition-colors">
                    Clear
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          <button onClick={() => setShowCustomerSheet(true)}
            className="w-full flex items-center justify-center gap-2 border-2 border-dashed border-gray-200 rounded-xl py-2.5 text-sm hover:border-navy hover:text-navy transition-colors">
            {customerName
              ? <><span className="font-semibold text-navy truncate">{customerName}</span>{customerPhone && <span className="text-gray-400 text-xs">{customerPhone}</span>}</>
              : <><UserPlus size={17} className="text-gray-400" /><span className="text-gray-400 text-base font-medium">Add Customer +</span></>
            }
          </button>

          {/* Voucher banner */}
          {pendingVoucher && !appliedVoucher && (
            <div className="w-full flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5">
              <span className="text-amber-600 text-base">🎟️</span>
              <span className="flex-1 text-xs font-medium text-amber-800">${pendingVoucher.balance.toFixed(2)} voucher available</span>
              <button onClick={() => setAppliedVoucher(pendingVoucher)}
                className="text-xs font-semibold text-white bg-amber-500 hover:bg-amber-600 rounded-lg px-3 py-1 transition-colors">Apply</button>
              <button onClick={() => setPendingVoucher(null)}
                className="text-xs font-medium text-amber-600 hover:text-amber-800 px-1">Skip</button>
            </div>
          )}
          {appliedVoucher && (
            <div className="w-full flex items-center gap-2 bg-green-50 border border-green-200 rounded-xl px-3 py-2.5">
              <span className="text-green-600 text-base">✓</span>
              <span className="flex-1 text-xs font-medium text-green-800">Voucher applied — -${voucherDeduction.toFixed(2)}</span>
              <button onClick={() => { setAppliedVoucher(null); setPendingVoucher(appliedVoucher) }}
                className="text-xs font-medium text-green-600 hover:text-green-800 px-1">Remove</button>
            </div>
          )}

          {/* Referral discount banner */}
          {appliedReferral && (
            <div className="w-full bg-purple-50 border border-purple-200 rounded-xl px-3 py-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-purple-800">🏷️ Referral discount applied — 10%</p>
                  <p className="text-xs text-purple-600 mt-0.5 truncate">{appliedReferral.partnerName} · {appliedReferral.partnerLocationName}</p>
                  <p className="text-xs font-mono text-purple-500 mt-0.5 tracking-widest">{appliedReferral.referralCode}</p>
                </div>
                <button onClick={removeReferral} className="text-xs font-medium text-purple-500 hover:text-purple-800 px-1 shrink-0 mt-0.5">Remove</button>
              </div>
            </div>
          )}

          <button onClick={openDatePicker}
            className={`w-full flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-medium transition-colors ${
              !pickupDate
                ? 'bg-amber-50 text-amber-600 hover:bg-amber-100 border border-amber-200'
                : isoDate(pickupDate) === new Date().toLocaleDateString('en-CA')
                ? 'bg-red-50 text-red-500 hover:bg-red-100'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}>
            {pickupDate ? <span className="text-sm">Pick up: {formatPickupDate(pickupDate)} <ChevronDown size={13} className="inline" /></span> : <span className="text-base font-medium">📅 Select pickup date</span>}
          </button>

          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full select-none pointer-events-none">
              <img src="/stitch-logo.png" alt="" className="w-48 object-contain opacity-[0.12]" />
            </div>
          ) : (() => {
            // Group items by garmentId
            const groups: { garmentId: string; category: string; items: SaleItem[] }[] = []
            items.forEach(item => {
              const g = groups.find(g => g.garmentId === item.garmentId)
              if (g) g.items.push(item)
              else groups.push({ garmentId: item.garmentId, category: item.category, items: [item] })
            })
            return (
              <div className="space-y-3 mt-1">
                {groups.map(group => (
                  <div key={group.garmentId}>
                    {/* Garment header — category + qty controls + add service */}
                    <div className="flex items-center gap-2 px-2 mb-1">
                      <p className="text-xs font-bold text-navy uppercase tracking-wide flex-1">{group.category}</p>
                      {/* — qty + on the GROUP */}
                      <button onClick={() => updateGroupQty(group.garmentId, -1)}
                        className="w-6 h-6 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-600 flex items-center justify-center text-sm font-bold transition-colors">
                        −
                      </button>
                      <span className="text-xs font-bold text-navy w-4 text-center">{group.items[0]?.quantity ?? 1}</span>
                      <button onClick={() => updateGroupQty(group.garmentId, 1)}
                        className="w-6 h-6 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-600 flex items-center justify-center text-sm font-bold transition-colors">
                        +
                      </button>
                      <button
                        onClick={() => {
                          setLongPressGarmentId(group.garmentId)
                          setPickerCategory(null)
                          setShowPicker(true)
                        }}
                        className="text-xs text-navy/50 hover:text-navy transition-colors px-1 ml-1">
                        + Add service
                      </button>
                    </div>
                    {/* Service lines */}
                    {group.items.map(item => (
                      <div key={item.id}
                        className="flex items-center gap-2 py-1.5 px-3 ml-1">
                        <div className="flex-1 min-w-0 cursor-pointer" onClick={() => setEditingItem(item)}>
                          <p className="text-sm text-gray-700 truncate">{item.name}</p>
                          {item.components?.map(c => (
                            <p key={c} className="text-xs text-gray-400 mt-0.5">↳ {c}</p>
                          ))}
                          {item.extras?.map(e => (
                            <p key={e.name} className="text-xs text-navy/60 mt-0.5">+ {e.name} ${e.price.toFixed(0)}</p>
                          ))}
                          {item.colour && <p className="text-xs text-navy/60 mt-0.5">🎨 {item.colour}</p>}
                          {item.fabric && <p className="text-xs text-navy/60 mt-0.5">🧵 {item.fabric.name}{item.fabric.price > 0 ? ` +$${item.fabric.price}` : ''}</p>}
                          {item.stains?.map(s => (
                            <p key={s} className="text-xs text-navy/60 mt-0.5">🧼 {s} +$2</p>
                          ))}
                          {item.note ? <p className="text-xs text-amber-500 truncate mt-0.5">{item.note}</p> : null}
                        </div>
                        <span className="text-sm text-gray-500 shrink-0 cursor-pointer" onClick={() => setEditingItem(item)}>${(item.unitPrice + (item.extras ?? []).reduce((s, e) => s + e.price, 0) + (item.fabric?.price ?? 0) + (item.stains?.length ?? 0) * 2).toFixed(2)}</span>
                        <button onClick={() => setItems(prev => { const next = prev.filter(it => it.id !== item.id); if (next.length === 0) { setDiscount(null); setOrderNote('') } return next })}
                          className="w-6 h-6 rounded-full flex items-center justify-center text-gray-300 hover:text-red-400 hover:bg-red-50 transition-colors shrink-0 ml-1">
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )
          })()}
        </div>

        {/* Order Note banner */}
        {orderNote && (
          <button onClick={() => setShowNoteSheet(true)}
            className="w-full flex items-start gap-2 bg-amber-50 border-t border-b border-amber-200 px-4 py-2.5 text-left">
            <span className="text-base shrink-0">📝</span>
            <div className="min-w-0">
              <p className="text-xs font-bold text-amber-700 mb-0.5">Order Note</p>
              <p className="text-xs text-amber-600 leading-snug">{orderNote}</p>
            </div>
          </button>
        )}

        <div className="border-t border-gray-100">
          <div className="px-4 py-3 bg-gray-50 space-y-1">
            <div className="flex justify-between text-sm text-gray-500">
              <span>Subtotal</span><span>${rawTotal.toFixed(2)}</span>
            </div>
            {discount && discountAmount > 0 && (
              <div className="flex justify-between text-sm text-red-500">
                <span>Discount</span><span>-${discountAmount.toFixed(2)}</span>
              </div>
            )}
            {appliedVoucher && voucherDeduction > 0 && (
              <div className="flex justify-between text-sm text-amber-600">
                <span>🎟️ Voucher ({appliedVoucher.code})</span><span>-${voucherDeduction.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between items-baseline">
              <span className="font-bold text-gray-900">Total</span>
              <span className="text-xs text-gray-400 mx-1">(incl GST)</span>
              <span className="font-bold text-gray-900 text-lg">${total.toFixed(2)}</span>
            </div>
          </div>
          <div className="p-3">
            <div className="flex flex-col gap-1">
              {total > 0 && (!customerName || !pickupDate) && (
                <p className="text-center text-xs text-amber-500 font-medium">
                  {!customerName && !pickupDate ? '⚠️ No customer added · No pickup date selected' : !customerName ? '⚠️ No customer added' : '⚠️ No pickup date selected'}
                </p>
              )}
              {isFullyCovered && (
                <p className="text-center text-xs text-green-600 font-medium">Fully covered by voucher</p>
              )}
              {billedToPartner ? (
                <div className="flex flex-col gap-1">
                  <p className="text-xs text-center text-indigo-600 font-medium truncate">Bill to: {billedToPartner.partnerName} · $0 due from customer</p>
                  {appliedVoucher && (
                    <p className="text-xs text-center text-red-500 font-semibold">⚠️ Remove voucher to bill to Retail Partner</p>
                  )}
                  <button
                    disabled={saving || savingPartnerOrder || !total || !pickupDate || !!appliedVoucher}
                    onClick={handleSaveAndBillPartner}
                    className="w-full py-4 rounded-2xl bg-indigo-600 disabled:opacity-40 text-white font-bold text-lg active:scale-95 transition-all hover:opacity-90">
                    {savingPartnerOrder ? 'Saving…' : `Save & Bill ${billedToPartner?.partnerName ?? 'Partner'}`}
                  </button>
                </div>
              ) : (
                <button
                  disabled={isFullyCovered ? saving : (!total || saving || !pickupDate)}
                  onClick={isFullyCovered ? handleVoucherPay : () => setShowPayment(true)}
                  className="w-full py-4 rounded-2xl bg-navy disabled:opacity-40 text-white font-bold text-lg active:scale-95 transition-all hover:opacity-90">
                  {isFullyCovered ? 'Create Order' : `Charge $${total.toFixed(2)}`}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Item Picker Sheet */}
      <ItemPickerSheet
        isOpen={showPicker}
        onClose={() => { setShowPicker(false); setPickerCategory(null); setLongPressGarmentId(null) }}
        onSelectItem={handleItemSelected}
        categoryCount={categoryCount}
        categories={categories}
        getItemsForCategory={getItemsForCategory}
        getSubCategories={getSubCategories}
        loading={loading}
        initialCategory={pickerCategory}
      />

      {/* Payment Sheet */}
      {showPayment && (
        <PaymentSheet total={total} onPay={handlePay} onSplit={() => { setShowPayment(false); setShowSplit(true) }} onClose={() => setShowPayment(false)} />
      )}
      {showSplit && (
        <SplitPaymentSheet total={total} onConfirm={handleSplitPay} onClose={() => setShowSplit(false)} />
      )}



      {/* Edit Sale Item Sheet */}
      <EditSaleItemSheet
        item={editingItem}
        accountId={accountId}
        onClose={() => setEditingItem(null)}
        onSave={updateItem}
      />

      {/* Date Picker */}
      {showDatePicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setShowDatePicker(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div className="relative z-10 bg-white rounded-3xl w-full max-w-lg pb-6 pt-4 shadow-2xl"
            onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-4" />
            <h3 className="text-center font-bold text-gray-900 text-base mb-3 px-4">Pick-up Date</h3>
            <div className="flex items-center justify-between px-6 mb-3">
              <button onClick={prevMonth} className="p-2 rounded-full hover:bg-gray-100 text-gray-600 text-lg">‹</button>
              <span className="font-semibold text-gray-900 text-sm">
                {new Date(calMonth.year, calMonth.month).toLocaleString('en-AU', { month: 'long', year: 'numeric' })}
              </span>
              <button onClick={nextMonth} className="p-2 rounded-full hover:bg-gray-100 text-gray-600 text-lg">›</button>
            </div>
            <div className="grid grid-cols-7 px-4 mb-1">
              {['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => (
                <div key={d} className="text-center text-xs font-medium text-gray-400 py-1">{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 px-4 gap-1">
              {(() => {
                const { first, total: daysTotal } = calDays(calMonth.year, calMonth.month)
                const today = new Date(); today.setHours(0,0,0,0)
                const cells: React.ReactNode[] = []
                for (let i = 0; i < first; i++) cells.push(<div key={`e${i}`} />)
                for (let d = 1; d <= daysTotal; d++) {
                  const date = new Date(calMonth.year, calMonth.month, d)
                  const isPast = date < today
                  const isSelected = pickupDate ? date.toDateString() === pickupDate.toDateString() : false
                  const isToday = date.toDateString() === today.toDateString()
                  const iso = `${calMonth.year}-${String(calMonth.month + 1).padStart(2,'0')}-${String(d).padStart(2,'0')}`
                  const dayData = workload[iso]
                  const jobCount = dayData?.count ?? 0
                  cells.push(
                    <button key={d} disabled={isPast}
                      onClick={() => { setPickupDate(date); setShowDatePicker(false) }}
                      className={`flex flex-col items-center justify-center min-h-[72px] w-full rounded-xl text-sm font-medium transition-colors px-0.5 py-1 ${
                        isSelected ? 'bg-navy text-white' :
                        isToday ? 'bg-tan/30 text-navy font-bold' :
                        isPast ? 'text-gray-200 cursor-not-allowed' :
                        'text-gray-800 hover:bg-gray-100'
                      }`}>
                      <span className="text-sm font-bold">{d}</span>
                      {jobCount > 0 && !isPast && (
                        <div className={`mt-1 rounded-md px-1.5 py-1 flex flex-col items-center ${
                          isSelected ? 'bg-white/20' :
                          (dayData?.total ?? 0) >= 1000 ? 'bg-red-100' :
                          (dayData?.total ?? 0) >= 500 ? 'bg-orange-100' :
                          'bg-blue-100'
                        }`}>
                          <span className={`text-xs font-bold leading-tight ${
                            isSelected ? 'text-white' :
                            (dayData?.total ?? 0) >= 1000 ? 'text-red-600' :
                            (dayData?.total ?? 0) >= 500 ? 'text-orange-600' :
                            'text-blue-600'
                          }`}>{jobCount} jobs</span>
                          <span className={`text-xs font-bold leading-tight ${
                            isSelected ? 'text-white/80' :
                            (dayData?.total ?? 0) >= 1000 ? 'text-red-500' :
                            (dayData?.total ?? 0) >= 500 ? 'text-orange-500' :
                            'text-blue-500'
                          }`}>${(dayData?.total ?? 0).toFixed(0)}</span>
                        </div>
                      )}
                    </button>
                  )
                }
                return cells
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Customer Sheet */}
      {showCustomerSheet && (
        <CustomerSheet
          accountId={accountId}
          onSelect={(name, phone) => { setCustomerName(name); setCustomerPhone(phone); setShowCustomerSheet(false); setPendingVoucher(null); setAppliedVoucher(null); checkVoucherForPhone(phone) }}
          onClose={() => setShowCustomerSheet(false)}
        />
      )}

      {/* Discount Sheet */}
      {showDiscountSheet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center" onClick={() => setShowDiscountSheet(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div className="relative z-10 bg-white rounded-t-3xl w-full max-w-sm pb-10 pt-4 shadow-2xl"
            onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-4" />
            <h3 className="text-center font-bold text-gray-900 text-base mb-4 px-4">Apply Discount</h3>
            {appliedReferral ? (
              <div className="px-6 mb-4">
                <div className="bg-purple-50 border border-purple-200 rounded-xl px-4 py-3 text-center">
                  <p className="text-sm font-semibold text-purple-800">🏷️ Referral discount active (10%)</p>
                  <p className="text-xs text-purple-600 mt-1">{appliedReferral.partnerName} · {appliedReferral.partnerLocationName}</p>
                  <p className="text-xs text-purple-500 mt-0.5">Remove the referral to apply a different discount.</p>
                </div>
                <button onClick={() => { removeReferral(); setShowDiscountSheet(false) }}
                  className="w-full mt-3 py-3 rounded-xl bg-red-50 border border-red-200 text-red-500 font-semibold text-sm">
                  Remove Referral Discount
                </button>
              </div>
            ) : (
              <>
                <div className="flex gap-2 px-6 mb-4">
                  <button onClick={() => setDiscountType('percent')}
                    className={`flex-1 py-2 rounded-xl text-sm font-semibold transition-colors ${discountType === 'percent' ? 'bg-navy text-white' : 'bg-gray-100 text-gray-600'}`}>
                    %
                  </button>
                  <button onClick={() => setDiscountType('flat')}
                    className={`flex-1 py-2 rounded-xl text-sm font-semibold transition-colors ${discountType === 'flat' ? 'bg-navy text-white' : 'bg-gray-100 text-gray-600'}`}>
                    $ Flat
                  </button>
                </div>
                {discountType === 'percent' && (
                  <div className="flex gap-2 px-6 mb-4">
                    {[10, 20, 50].map(p => (
                      <button key={p}
                        onClick={() => { setDiscount({ type: 'percent', value: p }); setShowDiscountSheet(false) }}
                        className="flex-1 py-3 rounded-xl bg-tan/30 hover:bg-tan/50 text-navy font-bold text-lg transition-colors">
                        {p}%
                      </button>
                    ))}
                  </div>
                )}
                <div className="px-6 mb-4">
                  <input type="number" value={discountInput} onChange={e => setDiscountInput(e.target.value)}
                    placeholder={discountType === 'percent' ? 'Custom %' : 'Custom $'}
                    className="w-full border border-gray-200 rounded-xl px-4 py-3 text-center text-lg font-semibold focus:outline-none focus:border-navy" />
                </div>
                <div className="flex gap-2 px-6">
                  {discount && (
                    <button onClick={() => { setDiscount(null); setDiscountInput(''); setShowDiscountSheet(false) }}
                      className="flex-1 py-3 rounded-xl bg-red-50 text-red-500 font-semibold text-sm">
                      Remove
                    </button>
                  )}
                  <button onClick={() => {
                    const v = parseFloat(discountInput)
                    if (v > 0) setDiscount({ type: discountType, value: v })
                    setShowDiscountSheet(false)
                  }}
                    className="flex-1 py-3 rounded-xl bg-navy text-white font-semibold text-sm">
                    Apply
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Drawer opened toast */}
      {showDrawerSuccess && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center pointer-events-none">
          <div className="bg-gray-900 text-white rounded-3xl shadow-2xl px-10 py-8 text-center pointer-events-auto min-w-[280px]"
            ref={el => { if (el) setTimeout(() => setShowDrawerSuccess(false), 2500) }}>
            <p className="text-5xl mb-4">🗃️</p>
            <p className="text-white/60 text-sm mb-1">Cash Drawer</p>
            <p className="text-2xl font-bold text-amber-400">Opened</p>
          </div>
        </div>
      )}

      {/* Referral Code Entry Sheet */}
      {showReferralEntry && (
        <div className="fixed inset-0 z-50 flex items-end justify-center" onClick={() => setShowReferralEntry(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div className="relative z-10 bg-white rounded-t-3xl w-full max-w-sm pb-10 pt-4 shadow-2xl"
            onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-4" />
            <h3 className="text-center font-bold text-gray-900 text-base mb-4 px-4">🏷️ Referral Code</h3>
            <div className="px-6 mb-4 flex gap-2">
              <input
                value={referralCodeInput}
                onChange={e => { setReferralCodeInput(e.target.value.toUpperCase()); setReferralError('') }}
                placeholder="Enter code (e.g. SVT7K5N)"
                autoFocus
                maxLength={7}
                className="flex-1 border border-gray-200 rounded-xl px-4 py-3 text-sm font-mono tracking-widest focus:outline-none focus:border-navy uppercase"
              />
              <button onClick={() => lookupReferralCode(referralCodeInput)}
                disabled={referralCodeInput.trim().length < 7 || referralLooking}
                className="px-4 py-3 rounded-xl bg-navy text-white text-sm font-semibold disabled:opacity-40">
                {referralLooking ? '…' : 'Find'}
              </button>
            </div>
            {referralError && (
              <p className="text-center text-sm text-red-500 mb-4 px-6">{referralError}</p>
            )}
            {appliedReferral && (
              <div className="mx-6 mb-4 p-4 bg-purple-50 border border-purple-200 rounded-xl">
                <p className="text-sm font-semibold text-purple-900">{appliedReferral.partnerName}</p>
                <p className="text-xs text-purple-600 mt-0.5">{appliedReferral.partnerLocationName}</p>
                <p className="text-xs font-mono text-purple-500 mt-0.5 tracking-widest">{appliedReferral.referralCode}</p>
                <p className="text-sm font-bold text-purple-800 mt-2">10% discount applied ✓</p>
                <button onClick={() => { removeReferral(); setShowReferralEntry(false) }}
                  className="w-full mt-3 py-2.5 rounded-xl border border-red-200 text-red-500 font-semibold text-sm">
                  Remove Referral
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* QR Scanner */}
      {showScanner && accountId && (
        <ScanOrderSheet
          accountId={accountId}
          onFound={orderId => { setShowScanner(false); setScannedOrderId(orderId) }}
          onReferralScanned={accountId === SEW_SMART_ACCOUNT_ID ? async (code) => {
            // Lookup BEFORE closing: all state updates (setAppliedReferral, setDiscount,
            // setShowScanner) land in one React batch → single render → banner appears immediately.
            await lookupReferralCode(code)
            setShowScanner(false)
          } : undefined}
          onVoucherScanned={async (code) => {
            // Gift card / voucher QR scan during order creation.
            // Reuses existing lookupVoucherByCode which queries accounts/{id}/vouchers by code.
            // Same batch-before-close pattern as referral scan to avoid deferred state updates.
            await lookupVoucherByCode(code)
            setShowScanner(false)
            setShowVoucherEntry(true)   // show the voucher panel so staff can confirm/apply
          }}
          onClose={() => setShowScanner(false)}
        />
      )}

      {/* Order Detail from scan result */}
      {scannedOrderId && accountId && (
        <OrderDetailSheet
          orderId={scannedOrderId}
          accountId={accountId}
          onClose={() => setScannedOrderId(null)}
          onEdit={id => { setScannedOrderId(null); navigate('/orders', { state: { editOrderId: id } }) }}
        />
      )}
    </div>
  )
}
