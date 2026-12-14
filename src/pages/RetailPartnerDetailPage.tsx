import { useEffect, useState } from 'react'
import {
  collection, doc, onSnapshot, query, orderBy, where,
  serverTimestamp, updateDoc, getDocs, runTransaction, setDoc, writeBatch
} from 'firebase/firestore'
import { db } from '../lib/firebase'
import { useAuth } from '../context/AuthContext'
import { useLocations } from '../hooks/useLocations'
import { useNavigate, useParams } from 'react-router-dom'
import LoadError from '../components/LoadError'
import {
  ArrowLeft, Pencil, Plus, Phone, Mail, MapPin,
  User, FileText, X, ChevronDown, ChevronUp, Layers, Navigation, Printer,
  Gift, CheckCircle, Clock, Download
} from 'lucide-react'
import { generateGiftCardPdf, downloadGiftCardPdf } from '../utils/giftCardPdf'
import { generateReferralPdf, downloadOrSharePdf, getFlyerFilename } from '../utils/referralFlyer'
import type { RetailPartner, PartnerStatus } from './RetailPartnersPage'

// ─── Feature restricted to Sew Smart account ───────────────────────────────
const SEW_SMART_ACCOUNT_ID = 'Sz8gXYRx0OTLEDPchb2yi7FIReL2'

interface ReferralPerf {
  totalOrders: number
  totalRevenue: number
  totalDiscounts: number
  lastReferralDate: string | null
}

// ─── Types ──────────────────────────────────────────────────────────────────
interface RetailPartnerVisit {
  id: string
  visitDate: string   // YYYY-MM-DD
  visitedBy: string
  notes: string
  flyersProvided?: number
  statusAfterVisit: PartnerStatus
  nextFollowUpDate?: string
  createdAt?: { seconds: number }
}

interface StaffMember {
  id: string
  name: string
  firstName: string
}

// ─── Gift Card Reward types ──────────────────────────────────────────────────
interface GiftCardIssuance {
  id: string
  amount: number          // always 50
  issuedAt: { seconds: number } | null
  issuedBy: string
  voucherId?: string      // the vouchers/{id} doc created for redemption
  voucherCode?: string
  issueDate?: string      // YYYY-MM-DD (stored for PDF reprint)
  expiryDate?: string     // YYYY-MM-DD
}

// Reward constants
const REWARD_THRESHOLD = 500   // $500 eligible sales earns one gift card
const REWARD_AMOUNT    = 50    // $50 gift card

// ─── Helpers ────────────────────────────────────────────────────────────────
const STATUS_OPTIONS: PartnerStatus[] = ['Not Visited', 'Interested', 'Active', 'Not Interested']

const STATUS_COLORS: Record<PartnerStatus, string> = {
  'Not Visited':    'bg-gray-100 text-gray-600',
  'Interested':     'bg-yellow-100 text-yellow-700',
  'Active':         'bg-green-100 text-green-700',
  'Not Interested': 'bg-red-100 text-red-600',
}

function todayStr() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function fmtDate(dateStr?: string | null) {
  if (!dateStr) return '—'
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-AU', {
    day: 'numeric', month: 'short', year: 'numeric'
  })
}

function fmtDateTime(seconds?: number) {
  if (!seconds) return ''
  return new Date(seconds * 1000).toLocaleDateString('en-AU', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
  })
}

function isOverdue(dateStr?: string | null) {
  if (!dateStr) return false
  return dateStr < todayStr()
}

// ─── Edit Retailer Sheet ─────────────────────────────────────────────────────
interface EditRetailerSheetProps {
  accountId: string
  partner: RetailPartner
  locations: { id: string; name: string }[]
  allPartners: RetailPartner[]
  onClose: () => void
}

function EditRetailerSheet({ accountId, partner, locations, allPartners, onClose }: EditRetailerSheetProps) {
  const [name, setName] = useState(partner.name)
  const [selLocationId, setSelLocationId] = useState(partner.locationId)
  const [level, setLevel] = useState(partner.level ?? '')
  const [nearbyLandmark, setNearbyLandmark] = useState(partner.nearbyLandmark ?? '')
  const [shopNumber, setShopNumber] = useState(partner.shopNumber ?? '')
  const [contactPerson, setContactPerson] = useState(partner.contactPerson ?? '')
  const [contactPersonPosition, setContactPersonPosition] = useState(partner.contactPersonPosition ?? '')
  const [phone, setPhone] = useState(partner.phone ?? '')
  const [email, setEmail] = useState(partner.email ?? '')
  const [status, setStatus] = useState<PartnerStatus>(partner.status)
  const [nextFollowUpDate, setNextFollowUpDate] = useState(partner.nextFollowUpDate ?? '')
  // Billing fields
  const [monthlyBillingEnabled, setMonthlyBillingEnabled] = useState(partner.monthlyBillingEnabled ?? false)
  const [shoppingCentre, setShoppingCentre] = useState(partner.shoppingCentre ?? '')
  const [billingContactEmail, setBillingContactEmail] = useState(partner.billingContactEmail ?? '')
  const [billingAddress, setBillingAddress] = useState(partner.billingAddress ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const selLocationName = locations.find(l => l.id === selLocationId)?.name ?? partner.locationName

  async function handleSave() {
    if (!name.trim()) { setError('Retailer name is required'); return }
    if (!selLocationId) { setError('Please select a location'); return }

    const dup = allPartners.find(p =>
      p.id !== partner.id &&
      p.locationId === selLocationId &&
      p.name.trim().toLowerCase() === name.trim().toLowerCase()
    )
    if (dup) {
      setError(`A retailer named "${name.trim()}" already exists at this location.`)
      return
    }

    setSaving(true)
    setError('')
    try {
      await updateDoc(doc(db, 'accounts', accountId, 'retailPartners', partner.id), {
        name: name.trim(),
        locationId: selLocationId,
        locationName: selLocationName,
        level: level.trim() || null,
        nearbyLandmark: nearbyLandmark.trim() || null,
        shopNumber: shopNumber.trim() || null,
        contactPerson: contactPerson.trim() || null,
        contactPersonPosition: contactPersonPosition.trim() || null,
        phone: phone.trim() || null,
        email: email.trim() || null,
        status,
        nextFollowUpDate: nextFollowUpDate || null,
        monthlyBillingEnabled,
        shoppingCentre: shoppingCentre.trim() || null,
        billingContactEmail: billingContactEmail.trim() || null,
        billingAddress: billingAddress.trim() || null,
        updatedAt: serverTimestamp(),
      })
      onClose()
    } catch (e) {
      setError('Failed to save. Please try again.')
      console.error(e)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end justify-center" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-white w-full max-w-lg rounded-t-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-4 border-b border-gray-100">
          <h2 className="text-base font-semibold text-gray-900">Edit Retailer</h2>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600"><X size={20} /></button>
        </div>

        <div className="overflow-y-auto flex-1 px-4 py-4 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-sm text-red-700">{error}</div>
          )}

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Retailer Name *</label>
            <input className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" value={name} onChange={e => setName(e.target.value)} />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Sew Smart Location *</label>
            <select className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20 bg-white" value={selLocationId} onChange={e => setSelLocationId(e.target.value)}>
              {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Floor / Level</label>
            <input className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" placeholder="e.g. 3  or  3, 4, 5" value={level} onChange={e => setLevel(e.target.value)} />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Nearby Landmark</label>
            <input className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" placeholder="e.g. near Myer" value={nearbyLandmark} onChange={e => setNearbyLandmark(e.target.value)} />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Shop Number</label>
            <input className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" placeholder="e.g. Shop 123" value={shopNumber} onChange={e => setShopNumber(e.target.value)} />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Contact Person</label>
            <input className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" value={contactPerson} onChange={e => setContactPerson(e.target.value)} />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Contact Person's Position</label>
            <input className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" placeholder="e.g. Store Manager" value={contactPersonPosition} onChange={e => setContactPersonPosition(e.target.value)} />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Phone Number</label>
            <input className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" value={phone} onChange={e => setPhone(e.target.value)} />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Email Address</label>
            <input type="email" className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" value={email} onChange={e => setEmail(e.target.value)} />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Partnership Status</label>
            <div className="grid grid-cols-2 gap-2">
              {STATUS_OPTIONS.map(s => (
                <button key={s} onClick={() => setStatus(s)} className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors text-left ${status === s ? 'border-navy bg-navy text-white' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}>
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Next Follow-up Date</label>
            <div className="flex gap-2">
              <input type="date" className="flex-1 border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" value={nextFollowUpDate} onChange={e => setNextFollowUpDate(e.target.value)} />
              {nextFollowUpDate && (
                <button onClick={() => setNextFollowUpDate('')} className="px-3 py-2 border border-gray-200 rounded-xl text-xs text-gray-500 hover:bg-gray-50">Clear</button>
              )}
            </div>
          </div>

          <div className="bg-gray-50 rounded-xl px-3 py-3">
            <p className="text-xs font-semibold text-gray-500 mb-1">Referral Code</p>
            <p className="text-sm font-mono font-bold text-gray-800 tracking-widest">{partner.referralCode}</p>
            <p className="text-xs text-gray-400 mt-1">This code is permanent and cannot be changed.</p>
          </div>

          {/* Billing section */}
          <div className="border-t border-gray-100 pt-4">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Monthly Billing</p>
              <button
                onClick={() => setMonthlyBillingEnabled(v => !v)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  monthlyBillingEnabled ? 'bg-indigo-600' : 'bg-gray-200'
                }`}>
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  monthlyBillingEnabled ? 'translate-x-6' : 'translate-x-1'
                }`} />
              </button>
            </div>
            {monthlyBillingEnabled && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Shopping Centre (for POS picker)</label>
                  <input className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                    placeholder="e.g. Chatswood Chase" value={shoppingCentre} onChange={e => setShoppingCentre(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Billing Contact Email</label>
                  <input type="email" className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                    placeholder="accounts@partner.com" value={billingContactEmail} onChange={e => setBillingContactEmail(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Billing Address</label>
                  <textarea rows={2} className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200 resize-none"
                    placeholder="Street, City NSW 2000" value={billingAddress} onChange={e => setBillingAddress(e.target.value)} />
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="px-4 py-4 border-t border-gray-100">
          <button onClick={handleSave} disabled={saving} className="w-full bg-navy text-white rounded-xl py-3 text-sm font-semibold disabled:opacity-60 hover:bg-navy/90 transition-colors">
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Add Visit Sheet ─────────────────────────────────────────────────────────
interface AddVisitSheetProps {
  accountId: string
  partner: RetailPartner
  onClose: () => void
}

function AddVisitSheet({ accountId, partner, onClose }: AddVisitSheetProps) {
  const [visitDate, setVisitDate] = useState(todayStr())
  const [visitedBy, setVisitedBy] = useState('')
  const [notes, setNotes] = useState('')
  const [flyersProvided, setFlyersProvided] = useState('')
  const [status, setStatus] = useState<PartnerStatus>(partner.status)
  const [nextFollowUpDate, setNextFollowUpDate] = useState(partner.nextFollowUpDate ?? '')
  const [staff, setStaff] = useState<StaffMember[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // Load staff list
  useEffect(() => {
    if (!accountId) return
    getDocs(collection(db, 'accounts', accountId, 'staff'))
      .then(snap => {
        const members = snap.docs.map(d => ({ id: d.id, ...d.data() } as StaffMember))
          .sort((a, b) => a.name.localeCompare(b.name))
        setStaff(members)
      })
      .catch(() => {/* non-critical */})
  }, [accountId])

  async function handleSave() {
    if (!notes.trim()) { setError('Visit notes are required'); return }
    if (!visitedBy.trim()) { setError('Please enter who visited'); return }

    setSaving(true)
    setError('')
    try {
      const batch = writeBatch(db)

      // Add visit record
      const visitRef = doc(collection(db, 'accounts', accountId, 'retailPartners', partner.id, 'visits'))
      batch.set(visitRef, {
        visitDate,
        visitedBy: visitedBy.trim(),
        notes: notes.trim(),
        flyersProvided: flyersProvided ? parseInt(flyersProvided) : null,
        statusAfterVisit: status,
        nextFollowUpDate: nextFollowUpDate || null,
        createdAt: serverTimestamp(),
      })

      // Update retailer
      const partnerRef = doc(db, 'accounts', accountId, 'retailPartners', partner.id)
      batch.update(partnerRef, {
        lastVisitDate: visitDate,
        status,
        nextFollowUpDate: nextFollowUpDate || null,
        updatedAt: serverTimestamp(),
      })

      await batch.commit()
      onClose()
    } catch (e) {
      setError('Failed to save visit. Please try again.')
      console.error(e)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end justify-center" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-white w-full max-w-lg rounded-t-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-4 border-b border-gray-100">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Add Visit</h2>
            <p className="text-xs text-gray-400">{partner.name}</p>
          </div>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600"><X size={20} /></button>
        </div>

        <div className="overflow-y-auto flex-1 px-4 py-4 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-sm text-red-700">{error}</div>
          )}

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Visit Date</label>
            <input type="date" className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" value={visitDate} onChange={e => setVisitDate(e.target.value)} />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Visited By *</label>
            {staff.length > 0 ? (
              <select
                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20 bg-white"
                value={visitedBy}
                onChange={e => setVisitedBy(e.target.value)}
              >
                <option value="">Select team member…</option>
                {staff.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
                <option value="__other">Other…</option>
              </select>
            ) : (
              <input
                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
                placeholder="Enter name"
                value={visitedBy}
                onChange={e => setVisitedBy(e.target.value)}
              />
            )}
            {visitedBy === '__other' && (
              <input
                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20 mt-2"
                placeholder="Enter name"
                autoFocus
                onChange={e => setVisitedBy(e.target.value)}
              />
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Visit Notes *</label>
            <textarea
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20 resize-none"
              placeholder="What happened during the visit? Any key conversations or outcomes?"
              rows={4}
              value={notes}
              onChange={e => setNotes(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Flyers Provided</label>
            <input
              type="number"
              min="0"
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
              placeholder="Number of flyers given (optional)"
              value={flyersProvided}
              onChange={e => setFlyersProvided(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Updated Partnership Status</label>
            <div className="grid grid-cols-2 gap-2">
              {STATUS_OPTIONS.map(s => (
                <button key={s} onClick={() => setStatus(s)} className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors text-left ${status === s ? 'border-navy bg-navy text-white' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}>
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Next Follow-up Date</label>
            <div className="flex gap-2">
              <input type="date" className="flex-1 border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20" value={nextFollowUpDate} onChange={e => setNextFollowUpDate(e.target.value)} />
              {nextFollowUpDate && (
                <button onClick={() => setNextFollowUpDate('')} className="px-3 py-2 border border-gray-200 rounded-xl text-xs text-gray-500 hover:bg-gray-50">Clear</button>
              )}
            </div>
          </div>
        </div>

        <div className="px-4 py-4 border-t border-gray-100">
          <button onClick={handleSave} disabled={saving} className="w-full bg-navy text-white rounded-xl py-3 text-sm font-semibold disabled:opacity-60 hover:bg-navy/90 transition-colors">
            {saving ? 'Saving…' : 'Save Visit'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Print Flyers Dialog ────────────────────────────────────────────────────
interface PrintFlyersDialogProps {
  partner: RetailPartner
  onClose: () => void
}

function PrintFlyersDialog({ partner, onClose }: PrintFlyersDialogProps) {
  const [sheets, setSheets] = useState(5)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')

  async function handleGenerate() {
    setGenerating(true)
    setError('')
    try {
      const retailers = [{
        name: partner.name,
        locationName: partner.locationName,
        referralCode: partner.referralCode,
      }]
      const pdfBytes = await generateReferralPdf(retailers, sheets)
      await downloadOrSharePdf(pdfBytes, getFlyerFilename(retailers))
      onClose()
    } catch (e) {
      console.error(e)
      setError('Failed to generate PDF. Please try again.')
    } finally {
      setGenerating(false)
    }
  }

  const totalFlyers = sheets * 3

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end justify-center" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-white w-full max-w-lg rounded-t-2xl">
        <div className="flex items-center justify-between px-4 py-4 border-b border-gray-100">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Print Referral Flyers</h2>
            <p className="text-xs text-gray-400">{partner.name} · {partner.locationName}</p>
          </div>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600"><X size={20} /></button>
        </div>

        <div className="px-4 py-4 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-sm text-red-700">{error}</div>
          )}

          {/* Info summary */}
          <div className="bg-gray-50 rounded-xl px-4 py-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-gray-500">Referral Code</span>
              <span className="text-sm font-mono font-bold text-gray-900 tracking-widest">{partner.referralCode}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-gray-500">QR Payload</span>
              <span className="text-xs font-mono text-gray-500">STITCH-REF:{partner.referralCode}</span>
            </div>
          </div>

          {/* Sheet quantity */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-2">Number of A4 Sheets</label>
            <div className="flex items-center gap-4">
              <button
                onClick={() => setSheets(s => Math.max(1, s - 1))}
                className="w-10 h-10 border border-gray-200 rounded-xl text-gray-700 font-bold text-lg flex items-center justify-center hover:bg-gray-50"
              >−</button>
              <span className="text-2xl font-bold text-gray-900 w-10 text-center">{sheets}</span>
              <button
                onClick={() => setSheets(s => Math.min(50, s + 1))}
                className="w-10 h-10 border border-gray-200 rounded-xl text-gray-700 font-bold text-lg flex items-center justify-center hover:bg-gray-50"
              >+</button>
            </div>
          </div>

          {/* Summary */}
          <div className="bg-blue-50 rounded-xl px-4 py-3">
            <p className="text-sm text-blue-800">
              <strong>{sheets} A4 sheet{sheets !== 1 ? 's' : ''}</strong>
              {' '}→ {sheets * 2} PDF pages → <strong>{totalFlyers} flyers</strong>
            </p>
            <p className="text-xs text-blue-500 mt-0.5">1 sheet = 1 front page + 1 back page (double-sided)</p>
          </div>
        </div>

        <div className="px-4 pb-5 pt-2">
          <button
            onClick={handleGenerate}
            disabled={generating}
            className="w-full bg-navy text-white rounded-xl py-3 text-sm font-semibold disabled:opacity-60 hover:bg-navy/90 transition-colors flex items-center justify-center gap-2"
          >
            <Printer size={16} />
            {generating ? 'Generating PDF…' : 'Generate PDF'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Main Detail Page ────────────────────────────────────────────────────────
export default function RetailPartnerDetailPage() {
  const { accountId } = useAuth()
  const navigate = useNavigate()
  const { id: partnerId } = useParams<{ id: string }>()
  const { locations } = useLocations(accountId)

  const [partner, setPartner] = useState<RetailPartner | null>(null)
  const [allPartners, setAllPartners] = useState<RetailPartner[]>([])
  const [visits, setVisits] = useState<RetailPartnerVisit[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [showEditSheet, setShowEditSheet] = useState(false)
  const [showAddVisit, setShowAddVisit] = useState(false)
  const [showPrintDialog, setShowPrintDialog] = useState(false)
  const [expandedVisits, setExpandedVisits] = useState<Set<string>>(new Set())
  const [perf, setPerf] = useState<ReferralPerf | null>(null)
  const [perfLoading, setPerfLoading] = useState(false)
  const [issuances, setIssuances] = useState<GiftCardIssuance[]>([])
  const [issuingGiftCard, setIssuingGiftCard] = useState(false)
  const [giftCardError, setGiftCardError] = useState('')
  // Active staff for the issuing-by field
  const [activeStaffList, setActiveStaffList] = useState<StaffMember[]>([])
  const [downloadingGiftCardId, setDownloadingGiftCardId] = useState<string | null>(null)

  // Redirect if wrong account
  useEffect(() => {
    if (accountId && accountId !== SEW_SMART_ACCOUNT_ID) {
      navigate('/', { replace: true })
    }
  }, [accountId, navigate])

  // Load partner
  useEffect(() => {
    if (!accountId || !partnerId || accountId !== SEW_SMART_ACCOUNT_ID) return
    setLoading(true)
    setError(false)
    const unsub = onSnapshot(
      doc(db, 'accounts', accountId, 'retailPartners', partnerId),
      snap => {
        if (!snap.exists()) { navigate('/mgmt-retail-partners', { replace: true }); return }
        setPartner({ id: snap.id, ...snap.data() } as RetailPartner)
        setLoading(false)
      },
      () => { setError(true); setLoading(false) }
    )
    return unsub
  }, [accountId, partnerId, navigate])

  // Load all partners (for duplicate checking in edit)
  useEffect(() => {
    if (!accountId || accountId !== SEW_SMART_ACCOUNT_ID) return
    const unsub = onSnapshot(
      collection(db, 'accounts', accountId, 'retailPartners'),
      snap => setAllPartners(snap.docs.map(d => ({ id: d.id, ...d.data() } as RetailPartner)))
    )
    return unsub
  }, [accountId])

  // Load visits (reverse chronological)
  useEffect(() => {
    if (!accountId || !partnerId || accountId !== SEW_SMART_ACCOUNT_ID) return
    const q = query(
      collection(db, 'accounts', accountId, 'retailPartners', partnerId, 'visits'),
      orderBy('visitDate', 'desc')
    )
    const unsub = onSnapshot(q, snap => {
      setVisits(snap.docs.map(d => ({ id: d.id, ...d.data() } as RetailPartnerVisit)))
    })
    return unsub
  }, [accountId, partnerId])

  // Load referral performance data from orders
  useEffect(() => {
    if (!accountId || !partnerId || accountId !== SEW_SMART_ACCOUNT_ID) return
    setPerfLoading(true)
    getDocs(query(
      collection(db, 'accounts', accountId, 'orders'),
      where('referralPartnerId', '==', partnerId)
    )).then(snap => {
      let totalOrders = 0, totalRevenue = 0, totalDiscounts = 0, lastDate: string | null = null
      snap.docs.forEach(d => {
        const o = d.data()
        const status = (o.status as string) ?? ''
        if (status === 'Cancelled' || status === 'Voided') return
        totalOrders++
        // Deduct actual refunds from orderAmount — refundAmount is set by RefundSheet.
        // Clamp to 0 to avoid negative contribution from fully-refunded orders.
        const orderAmt  = (o.orderAmount as number) ?? 0
        const refundAmt = (o.refundAmount as number) ?? 0
        totalRevenue += Math.max(0, orderAmt - refundAmt)
        totalDiscounts += (o.referralDiscountAmount as number) ?? 0
        const od = (o.orderDate as string) ?? ''
        if (od && (!lastDate || od > lastDate)) lastDate = od
      })
      setPerf({
        totalOrders,
        totalRevenue: Math.round(totalRevenue * 100) / 100,
        totalDiscounts: Math.round(totalDiscounts * 100) / 100,
        lastReferralDate: lastDate,
      })
    }).catch(() => setPerf(null)).finally(() => setPerfLoading(false))
  }, [accountId, partnerId])

  // Sync rewardState counter with actual issuance count.
  // Runs once after issuances load. If the counter doc is behind (e.g. older
  // issuances predating this counter), bumps it up so the transaction guard
  // sees the correct floor. Safe to call multiple times (setDoc with merge).
  useEffect(() => {
    if (!accountId || !partnerId || accountId !== SEW_SMART_ACCOUNT_ID) return
    if (issuances.length === 0) return  // nothing to sync
    const rewardStateRef = doc(db, 'accounts', accountId, 'retailPartners', partnerId, 'rewardState', 'counter')
    // Only update if the live count exceeds what the counter knows
    import('firebase/firestore').then(({ getDoc }) => {
      getDoc(rewardStateRef).then(snap => {
        const existing = (snap.exists() ? (snap.data()?.issuedCount ?? 0) : 0) as number
        if (issuances.length > existing) {
          setDoc(rewardStateRef, { issuedCount: issuances.length }, { merge: true }).catch(() => {})
        }
      }).catch(() => {})
    })
  }, [accountId, partnerId, issuances.length])

  // Load gift card issuance history (real-time)
  useEffect(() => {
    if (!accountId || !partnerId || accountId !== SEW_SMART_ACCOUNT_ID) return
    const q = query(
      collection(db, 'accounts', accountId, 'retailPartners', partnerId, 'giftCardIssuances'),
      orderBy('issuedAt', 'desc')
    )
    return onSnapshot(q, snap => {
      setIssuances(snap.docs.map(d => ({ id: d.id, ...d.data() } as GiftCardIssuance)))
    })
  }, [accountId, partnerId])

  // Load staff list once for gift card issuance
  useEffect(() => {
    if (!accountId || accountId !== SEW_SMART_ACCOUNT_ID) return
    getDocs(collection(db, 'accounts', accountId, 'staff'))
      .then(snap => setActiveStaffList(
        snap.docs.map(d => ({ id: d.id, ...d.data() } as StaffMember))
          .sort((a, b) => a.name.localeCompare(b.name))
      ))
      .catch(() => {})
  }, [accountId])

  /**
   * Issue one $50 gift card reward — TRANSACTION-SAFE.
   *
   * Uses a deterministic milestone counter document:
   *   accounts/{accountId}/retailPartners/{partnerId}/rewardState
   *   { issuedCount: number }
   *
   * Inside runTransaction:
   *   1. Read rewardState (the live issued count)
   *   2. Re-check outstanding > 0 against the live count
   *   3. Atomically:
   *      a. Increment issuedCount on rewardState
   *      b. Create the voucher doc
   *      c. Create the issuance record
   *
   * This prevents two simultaneous clicks from both passing the guard —
   * one will conflict and retry (Firestore transaction serialises on the
   * rewardState doc), and on retry the guard will see outstanding = 0.
   */
  async function handleIssueGiftCard() {
    if (!accountId || !partnerId || !partner || !perf) return
    setIssuingGiftCard(true)
    setGiftCardError('')
    try {
      const code     = `SS-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`
      const today    = new Date().toLocaleDateString('en-CA')
      const expiry   = (() => { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return d.toLocaleDateString('en-CA') })()
      const issuedBy = activeStaffList[0]?.name ?? 'Management'

      const eligibleSales = Math.max(0, perf.totalRevenue)
      const earned        = Math.floor(eligibleSales / REWARD_THRESHOLD)

      // Deterministic milestone counter doc
      const rewardStateRef = doc(db, 'accounts', accountId, 'retailPartners', partnerId, 'rewardState', 'counter')
      const voucherRef     = doc(collection(db, 'accounts', accountId, 'vouchers'))
      const issuanceRef    = doc(collection(db, 'accounts', accountId, 'retailPartners', partnerId, 'giftCardIssuances'))

      await runTransaction(db, async (tx) => {
        // 1. Read the live issued count
        const stateSnap  = await tx.get(rewardStateRef)
        const liveIssued = (stateSnap.exists() ? (stateSnap.data()?.issuedCount ?? 0) : 0) as number
        const outstanding = Math.max(0, earned - liveIssued)

        if (outstanding <= 0) {
          throw new Error('NO_OUTSTANDING') // caught below
        }

        // 2. Atomically write all three docs
        tx.set(rewardStateRef, { issuedCount: liveIssued + 1 }, { merge: true })

        tx.set(voucherRef, {
          code,
          amount:        REWARD_AMOUNT,
          balance:       REWARD_AMOUNT,
          customerName:  partner.name,
          customerPhone: partner.phone ?? '',
          locationName:  partner.locationName,
          issueDate:     today,
          expiryDate:    expiry,
          isRedeemed:    false,
          source:        'partnerReward',
          partnerId,
          createdAt:     serverTimestamp(),
        })

        tx.set(issuanceRef, {
          amount:      REWARD_AMOUNT,
          issuedAt:    serverTimestamp(),
          issuedBy,
          voucherId:   voucherRef.id,
          voucherCode: code,
          issueDate:   today,
          expiryDate:  expiry,
        })
      })
    } catch (e: any) {
      if (e?.message === 'NO_OUTSTANDING') {
        setGiftCardError('No outstanding rewards to issue (or another device just issued one).')
      } else {
        console.error('Gift card issuance error:', e)
        setGiftCardError('Failed to issue gift card. Please try again.')
      }
    } finally {
      setIssuingGiftCard(false)
    }
  }

  /**
   * Download (or reprint) the gift card PDF for an already-issued record.
   * Reuses the existing voucherCode — never issues a new gift card.
   */
  async function handleDownloadGiftCard(issuance: GiftCardIssuance) {
    if (!partner || !issuance.voucherCode || !issuance.issueDate || !issuance.expiryDate) return
    setDownloadingGiftCardId(issuance.id)
    try {
      const bytes = await generateGiftCardPdf({
        voucherCode: issuance.voucherCode,
        amount:      issuance.amount,
        recipientName: partner.name,
        issueDate:   issuance.issueDate as string,
        expiryDate:  issuance.expiryDate as string,
      })
      downloadGiftCardPdf(bytes, issuance.voucherCode)
    } catch (e) {
      console.error('Gift card PDF error:', e)
      setGiftCardError('Failed to generate PDF. Please try again.')
    } finally {
      setDownloadingGiftCardId(null)
    }
  }

  function toggleVisitExpand(id: string) {
    setExpandedVisits(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (accountId && accountId !== SEW_SMART_ACCOUNT_ID) return null

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <div className="w-6 h-6 border-2 border-navy border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (error || !partner) {
    return <LoadError onRetry={() => { setError(false); setLoading(true) }} />
  }

  const overdue = isOverdue(partner.nextFollowUpDate)

  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-100 px-4 pt-4 pb-4">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/mgmt-retail-partners')} className="text-gray-500 hover:text-gray-700">
            <ArrowLeft size={20} />
          </button>
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-bold text-gray-900 truncate">{partner.name}</h1>
            <p className="text-xs text-gray-400 flex items-center gap-1 flex-wrap">
              <MapPin size={10} />
              {partner.locationName}
              {partner.level && ` · Level ${partner.level}`}
              {partner.shopNumber && ` · ${partner.shopNumber}`}
            </p>
            {partner.nearbyLandmark && (
              <p className="text-xs text-gray-400">Near {partner.nearbyLandmark}</p>
            )}
          </div>
          <span className={`flex-shrink-0 text-xs font-medium px-2.5 py-1 rounded-full ${STATUS_COLORS[partner.status]}`}>
            {partner.status}
          </span>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">

        {/* Info card */}
        <div className="bg-white rounded-2xl shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-700">Retailer Information</h2>
            <button
              onClick={() => setShowEditSheet(true)}
              className="flex items-center gap-1 text-xs text-navy font-medium"
            >
              <Pencil size={13} />
              Edit
            </button>
          </div>

          {partner.level && (
            <div className="flex items-center gap-2">
              <Layers size={15} className="text-gray-400 flex-shrink-0" />
              <span className="text-sm text-gray-700">Level {partner.level}</span>
            </div>
          )}
          {partner.shopNumber && (
            <div className="flex items-center gap-2">
              <MapPin size={15} className="text-gray-400 flex-shrink-0" />
              <span className="text-sm text-gray-700">{partner.shopNumber}</span>
            </div>
          )}
          {partner.nearbyLandmark && (
            <div className="flex items-center gap-2">
              <Navigation size={15} className="text-gray-400 flex-shrink-0" />
              <span className="text-sm text-gray-700">Near {partner.nearbyLandmark}</span>
            </div>
          )}
          {partner.contactPerson && (
            <div className="flex items-start gap-2">
              <User size={15} className="text-gray-400 mt-0.5 flex-shrink-0" />
              <div>
                <p className="text-sm text-gray-800">{partner.contactPerson}</p>
                {partner.contactPersonPosition && (
                  <p className="text-xs text-gray-400">{partner.contactPersonPosition}</p>
                )}
              </div>
            </div>
          )}
          {partner.phone && (
            <div className="flex items-center gap-2">
              <Phone size={15} className="text-gray-400 flex-shrink-0" />
              <a href={`tel:${partner.phone}`} className="text-sm text-navy">{partner.phone}</a>
            </div>
          )}
          {partner.email && (
            <div className="flex items-center gap-2">
              <Mail size={15} className="text-gray-400 flex-shrink-0" />
              <a href={`mailto:${partner.email}`} className="text-sm text-navy truncate">{partner.email}</a>
            </div>
          )}
          {!partner.level && !partner.shopNumber && !partner.nearbyLandmark && !partner.contactPerson && !partner.phone && !partner.email && (
            <p className="text-xs text-gray-400">No details recorded.</p>
          )}
        </div>

        {/* Key dates */}
        <div className="bg-white rounded-2xl shadow-sm p-4 space-y-3">
          <h2 className="text-sm font-semibold text-gray-700">Dates & Follow-up</h2>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-xs text-gray-400 mb-0.5">Last Visit</p>
              <p className="text-sm font-medium text-gray-800">{fmtDate(partner.lastVisitDate)}</p>
            </div>
            <div>
              <p className="text-xs text-gray-400 mb-0.5">Next Follow-up</p>
              <p className={`text-sm font-medium ${overdue ? 'text-red-600' : 'text-gray-800'}`}>
                {partner.nextFollowUpDate ? fmtDate(partner.nextFollowUpDate) : '—'}
                {overdue && <span className="text-xs ml-1 text-red-500">(overdue)</span>}
              </p>
            </div>
          </div>
        </div>

        {/* Referral code */}
        <div className="bg-white rounded-2xl shadow-sm p-4">
          <h2 className="text-sm font-semibold text-gray-700 mb-2">Referral Code</h2>
          <div className="bg-gray-50 rounded-xl px-4 py-3 text-center">
            <p className="text-xl font-mono font-bold text-gray-900 tracking-[0.3em]">{partner.referralCode}</p>
            <p className="text-xs text-gray-400 mt-1">QR code printed on referral flyers</p>
          </div>
        </div>

        {/* Referral Performance */}
        <div className="bg-white rounded-2xl shadow-sm p-4">
          <h2 className="text-sm font-semibold text-gray-700 mb-3">Referral Performance</h2>
          {perfLoading ? (
            <div className="flex justify-center py-4">
              <div className="w-5 h-5 border-2 border-navy border-t-transparent rounded-full animate-spin" />
            </div>
          ) : perf && perf.totalOrders > 0 ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-purple-50 rounded-xl px-3 py-3 text-center">
                <p className="text-2xl font-bold text-purple-800">{perf.totalOrders}</p>
                <p className="text-xs text-purple-500 mt-0.5">Referred orders</p>
              </div>
              <div className="bg-purple-50 rounded-xl px-3 py-3 text-center">
                <p className="text-2xl font-bold text-purple-800">${perf.totalRevenue.toFixed(2)}</p>
                <p className="text-xs text-purple-500 mt-0.5">Total revenue</p>
              </div>
              <div className="bg-gray-50 rounded-xl px-3 py-3 text-center">
                <p className="text-xl font-bold text-gray-700">${perf.totalDiscounts.toFixed(2)}</p>
                <p className="text-xs text-gray-400 mt-0.5">Discounts given</p>
              </div>
              <div className="bg-gray-50 rounded-xl px-3 py-3 text-center">
                <p className="text-sm font-semibold text-gray-700">{perf.lastReferralDate ? fmtDate(perf.lastReferralDate) : '—'}</p>
                <p className="text-xs text-gray-400 mt-0.5">Last referral</p>
              </div>
            </div>
          ) : (
            <div className="py-4 text-center">
              <p className="text-sm text-gray-400">No referrals yet</p>
              <p className="text-xs text-gray-300 mt-1">Orders using this retailer’s code will appear here</p>
            </div>
          )}
        </div>

        {/* Gift Card Rewards */}
        {(() => {
          const eligibleSales = perf ? Math.max(0, perf.totalRevenue) : 0
          const earned      = Math.floor(eligibleSales / REWARD_THRESHOLD)
          const remainder   = eligibleSales % REWARD_THRESHOLD
          const issued      = issuances.length
          const outstanding = Math.max(0, earned - issued)
          const progressPct = Math.min(100, (remainder / REWARD_THRESHOLD) * 100)

          return (
            <div className="bg-white rounded-2xl shadow-sm p-4 space-y-4">
              <div className="flex items-center gap-2">
                <Gift size={16} className="text-green-600" />
                <h2 className="text-sm font-semibold text-gray-700">Gift Card Rewards</h2>
              </div>

              {perfLoading ? (
                <div className="flex justify-center py-3">
                  <div className="w-5 h-5 border-2 border-green-600 border-t-transparent rounded-full animate-spin" />
                </div>
              ) : (
                <>
                  {/* Stats row */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="bg-green-50 rounded-xl px-2 py-3 text-center">
                      <p className="text-lg font-bold text-green-800">${eligibleSales.toFixed(0)}</p>
                      <p className="text-xs text-green-500 leading-tight mt-0.5">Eligible sales</p>
                    </div>
                    <div className="bg-green-50 rounded-xl px-2 py-3 text-center">
                      <p className="text-lg font-bold text-green-800">{earned}</p>
                      <p className="text-xs text-green-500 leading-tight mt-0.5">Earned</p>
                    </div>
                    <div className="bg-gray-50 rounded-xl px-2 py-3 text-center">
                      <p className="text-lg font-bold text-gray-700">{issued}</p>
                      <p className="text-xs text-gray-400 leading-tight mt-0.5">Issued</p>
                    </div>
                  </div>

                  {/* Progress bar */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-xs text-gray-500">Progress to next reward</p>
                      <p className="text-xs font-semibold text-gray-700">
                        ${remainder.toFixed(0)} / ${REWARD_THRESHOLD}
                      </p>
                    </div>
                    <div className="w-full bg-gray-100 rounded-full h-2.5">
                      <div
                        className="bg-green-500 h-2.5 rounded-full transition-all"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <p className="text-xs text-gray-400 mt-1">
                      ${(REWARD_THRESHOLD - remainder).toFixed(0)} more in eligible sales earns the next $50 gift card
                    </p>
                  </div>

                  {/* Outstanding badge */}
                  {outstanding > 0 && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-center gap-2">
                      <Clock size={15} className="text-amber-600 flex-shrink-0" />
                      <p className="text-sm text-amber-800 font-medium">
                        {outstanding} gift card{outstanding !== 1 ? 's' : ''} outstanding — ready to issue
                      </p>
                    </div>
                  )}

                  {/* Issue button */}
                  {giftCardError && (
                    <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-sm text-red-700">{giftCardError}</div>
                  )}
                  <button
                    onClick={handleIssueGiftCard}
                    disabled={outstanding <= 0 || issuingGiftCard}
                    className={`w-full flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition-colors ${
                      outstanding > 0 && !issuingGiftCard
                        ? 'bg-green-600 text-white hover:bg-green-700'
                        : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                    }`}
                  >
                    <Gift size={15} />
                    {issuingGiftCard
                      ? 'Issuing…'
                      : outstanding > 0
                        ? `Issue $${REWARD_AMOUNT} Gift Card`
                        : 'No rewards outstanding'
                    }
                  </button>

                  {/* Issuance history */}
                  {issuances.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-gray-500">Issuance History</p>
                      {issuances.map(g => (
                        <div key={g.id} className="bg-gray-50 rounded-xl px-3 py-2.5">
                          <div className="flex items-center gap-3">
                            <CheckCircle size={15} className="text-green-500 flex-shrink-0" />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-gray-800">${g.amount} gift card issued</p>
                              <p className="text-xs text-gray-400">
                                {g.issuedAt ? fmtDateTime(g.issuedAt.seconds) : '—'}
                                {g.issuedBy ? ` · by ${g.issuedBy}` : ''}
                              </p>
                              {g.voucherCode && (
                                <p className="text-xs font-mono text-gray-500 mt-0.5">Code: {g.voucherCode}</p>
                              )}
                            </div>
                            {/* Download/reprint PDF — reuses existing voucherCode, never issues another */}
                            {g.voucherCode && (
                              <button
                                onClick={() => handleDownloadGiftCard(g)}
                                disabled={downloadingGiftCardId === g.id}
                                className="flex items-center gap-1 text-xs font-medium text-navy border border-navy/20 rounded-lg px-2.5 py-1.5 hover:bg-navy/5 disabled:opacity-50 flex-shrink-0"
                                title="Download gift card PDF"
                              >
                                <Download size={12} />
                                {downloadingGiftCardId === g.id ? 'Saving…' : 'PDF'}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )
        })()}

        {/* Action buttons */}
        {partner.monthlyBillingEnabled && (
          <button
            onClick={() => navigate(`/mgmt-partner-billing?partner=${partnerId}`)}
            className="w-full flex items-center justify-center gap-2 bg-indigo-50 border border-indigo-200 rounded-xl py-3 text-sm font-semibold text-indigo-700 hover:bg-indigo-100 transition-colors shadow-sm mb-3">
            <FileText size={15} />
            View Billing &amp; Invoices
          </button>
        )}
        <div className="grid grid-cols-2 gap-3">
          <button
            onClick={() => setShowEditSheet(true)}
            className="flex items-center justify-center gap-2 bg-white border border-gray-200 rounded-xl py-3 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors shadow-sm"
          >
            <Pencil size={15} />
            Edit Details
          </button>
          <button
            onClick={() => setShowAddVisit(true)}
            className="flex items-center justify-center gap-2 bg-navy text-white rounded-xl py-3 text-sm font-semibold hover:bg-navy/90 transition-colors shadow-sm"
          >
            <Plus size={15} />
            Add Visit
          </button>
        </div>
        <button
          onClick={() => setShowPrintDialog(true)}
          className="w-full flex items-center justify-center gap-2 bg-white border border-gray-200 rounded-xl py-3 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors shadow-sm"
        >
          <Printer size={15} />
          Print Referral Flyers
        </button>

        {/* Visit history */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-gray-700">
              Visit History
              {visits.length > 0 && (
                <span className="ml-2 text-xs font-normal text-gray-400">({visits.length})</span>
              )}
            </h2>
          </div>

          {visits.length === 0 ? (
            <div className="bg-white rounded-2xl shadow-sm py-10 flex flex-col items-center text-center px-4">
              <FileText size={28} className="text-gray-200 mb-2" />
              <p className="text-sm text-gray-400">No visits recorded yet</p>
              <button
                onClick={() => setShowAddVisit(true)}
                className="mt-3 text-xs text-navy font-medium"
              >
                Record the first visit
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {visits.map((visit, idx) => {
                const expanded = expandedVisits.has(visit.id)
                const isFirst = idx === 0
                return (
                  <div key={visit.id} className="bg-white rounded-2xl shadow-sm overflow-hidden">
                    <button
                      className="w-full px-4 py-3 flex items-start gap-3 text-left"
                      onClick={() => toggleVisitExpand(visit.id)}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                          <p className="text-sm font-semibold text-gray-800">
                            {fmtDate(visit.visitDate)}
                          </p>
                          {isFirst && (
                            <span className="text-xs bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded-md font-medium">Latest</span>
                          )}
                        </div>
                        <p className="text-xs text-gray-400">
                          Visited by {visit.visitedBy}
                          {visit.flyersProvided ? ` · ${visit.flyersProvided} flyers` : ''}
                        </p>
                        {!expanded && (
                          <p className="text-xs text-gray-500 mt-1 line-clamp-2">{visit.notes}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS_COLORS[visit.statusAfterVisit as PartnerStatus] ?? 'bg-gray-100 text-gray-600'}`}>
                          {visit.statusAfterVisit}
                        </span>
                        {expanded ? <ChevronUp size={15} className="text-gray-400" /> : <ChevronDown size={15} className="text-gray-400" />}
                      </div>
                    </button>

                    {expanded && (
                      <div className="px-4 pb-4 border-t border-gray-50 pt-3 space-y-3">
                        <div>
                          <p className="text-xs font-semibold text-gray-400 mb-1">Visit Notes</p>
                          <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">{visit.notes}</p>
                        </div>
                        {visit.nextFollowUpDate && (
                          <div>
                            <p className="text-xs font-semibold text-gray-400 mb-1">Follow-up Scheduled</p>
                            <p className="text-sm text-gray-700">{fmtDate(visit.nextFollowUpDate)}</p>
                          </div>
                        )}
                        {visit.createdAt && (
                          <p className="text-xs text-gray-300">Recorded {fmtDateTime(visit.createdAt.seconds)}</p>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Sheets */}
      {showEditSheet && (
        <EditRetailerSheet
          accountId={accountId!}
          partner={partner}
          locations={locations}
          allPartners={allPartners}
          onClose={() => setShowEditSheet(false)}
        />
      )}
      {showAddVisit && (
        <AddVisitSheet
          accountId={accountId!}
          partner={partner}
          onClose={() => setShowAddVisit(false)}
        />
      )}
      {showPrintDialog && (
        <PrintFlyersDialog
          partner={partner}
          onClose={() => setShowPrintDialog(false)}
        />
      )}
    </div>
  )
}
