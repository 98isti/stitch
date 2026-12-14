import { useEffect, useState, useMemo, useRef } from 'react'
import {
  collection, onSnapshot, addDoc, updateDoc, doc,
  serverTimestamp, query, orderBy
} from 'firebase/firestore'
import { db } from '../lib/firebase'
import { useAuth } from '../context/AuthContext'
import { useLocations } from '../hooks/useLocations'
import { useNavigate } from 'react-router-dom'
import LoadError from '../components/LoadError'
import {
  ArrowLeft, Plus, Search, X, ChevronRight,
  MapPin, Calendar, AlertCircle, Store, Printer, CheckSquare, Square
} from 'lucide-react'
import { generateReferralPdf, downloadOrSharePdf, getFlyerFilename } from '../utils/referralFlyer'

// ─── Feature restricted to Sew Smart account ───────────────────────────────
const SEW_SMART_ACCOUNT_ID = 'Sz8gXYRx0OTLEDPchb2yi7FIReL2'

// ─── Types ──────────────────────────────────────────────────────────────────
export type PartnerStatus = 'Not Visited' | 'Interested' | 'Active' | 'Not Interested'

export interface RetailPartner {
  id: string
  name: string
  locationId: string
  locationName: string
  level?: string          // e.g. '5' or '3, 4, 5, 6'
  shopNumber?: string
  nearbyLandmark?: string
  contactPerson?: string
  contactPersonPosition?: string
  phone?: string
  email?: string
  status: PartnerStatus
  referralCode: string
  lastVisitDate?: string   // YYYY-MM-DD
  nextFollowUpDate?: string // YYYY-MM-DD
  createdAt?: { seconds: number }
  updatedAt?: { seconds: number }
  // Billing extension
  monthlyBillingEnabled?: boolean
  billingOnly?: boolean         // true = managed in Partner Billing, excluded from Retail Partnerships
  shoppingCentre?: string        // e.g. 'Chatswood Chase'
  usualShopId?: string           // preferred Sew Smart shop ID
  billingContactPerson?: string
  billingContactEmail?: string
  billingAddress?: string
}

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

function fmtDate(dateStr?: string) {
  if (!dateStr) return '—'
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-AU', {
    day: 'numeric', month: 'short', year: 'numeric'
  })
}

function isOverdue(dateStr?: string) {
  if (!dateStr) return false
  return dateStr < todayStr()
}

function isDueToday(dateStr?: string) {
  if (!dateStr) return false
  return dateStr === todayStr()
}

function generateReferralCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from({ length: 7 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}

// ─── Add / Edit Retailer Sheet ───────────────────────────────────────────────
interface AddEditSheetProps {
  accountId: string
  locationId: string
  locationName: string
  locations: { id: string; name: string }[]
  existing?: RetailPartner
  allPartners: RetailPartner[]
  onClose: () => void
}

function AddEditRetailerSheet({
  accountId, locationId: defaultLocationId, locationName: defaultLocationName,
  locations, existing, allPartners, onClose
}: AddEditSheetProps) {
  const [name, setName] = useState(existing?.name ?? '')
  const [selLocationId, setSelLocationId] = useState(existing?.locationId ?? defaultLocationId)
  const [level, setLevel] = useState(existing?.level ?? '')
  const [nearbyLandmark, setNearbyLandmark] = useState(existing?.nearbyLandmark ?? '')
  const [shopNumber, setShopNumber] = useState(existing?.shopNumber ?? '')
  const [contactPerson, setContactPerson] = useState(existing?.contactPerson ?? '')
  const [contactPersonPosition, setContactPersonPosition] = useState(existing?.contactPersonPosition ?? '')
  const [phone, setPhone] = useState(existing?.phone ?? '')
  const [email, setEmail] = useState(existing?.email ?? '')
  const [status, setStatus] = useState<PartnerStatus>(existing?.status ?? 'Not Visited')
  const [nextFollowUpDate, setNextFollowUpDate] = useState(existing?.nextFollowUpDate ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const selLocationName = locations.find(l => l.id === selLocationId)?.name ?? defaultLocationName

  async function handleSave() {
    if (!name.trim()) { setError('Retailer name is required'); return }
    if (!selLocationId) { setError('Please select a location'); return }

    // Duplicate check (same name + location, excluding self)
    const dup = allPartners.find(p =>
      p.id !== existing?.id &&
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
      if (existing) {
        await updateDoc(doc(db, 'accounts', accountId, 'retailPartners', existing.id), {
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
          updatedAt: serverTimestamp(),
        })
      } else {
        // Generate a unique referral code
        let referralCode = generateReferralCode()
        const existing_codes = new Set(allPartners.map(p => p.referralCode))
        while (existing_codes.has(referralCode)) {
          referralCode = generateReferralCode()
        }
        await addDoc(collection(db, 'accounts', accountId, 'retailPartners'), {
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
          referralCode,
          lastVisitDate: null,
          nextFollowUpDate: nextFollowUpDate || null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      }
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
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-4 border-b border-gray-100">
          <h2 className="text-base font-semibold text-gray-900">
            {existing ? 'Edit Retailer' : 'Add Retailer'}
          </h2>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600">
            <X size={20} />
          </button>
        </div>

        {/* Form */}
        <div className="overflow-y-auto flex-1 px-4 py-4 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Retailer Name *</label>
            <input
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
              placeholder="e.g. Zara, Country Road"
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Sew Smart Location *</label>
            <select
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20 bg-white"
              value={selLocationId}
              onChange={e => setSelLocationId(e.target.value)}
            >
              {locations.map(l => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Floor / Level</label>
            <input
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
              placeholder="e.g. 3  or  3, 4, 5"
              value={level}
              onChange={e => setLevel(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Nearby Landmark</label>
            <input
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
              placeholder="e.g. near Myer"
              value={nearbyLandmark}
              onChange={e => setNearbyLandmark(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Shop Number</label>
            <input
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
              placeholder="e.g. Shop 123"
              value={shopNumber}
              onChange={e => setShopNumber(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Contact Person</label>
            <input
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
              placeholder="Name"
              value={contactPerson}
              onChange={e => setContactPerson(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Contact Person's Position</label>
            <input
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
              placeholder="e.g. Store Manager"
              value={contactPersonPosition}
              onChange={e => setContactPersonPosition(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Phone Number</label>
            <input
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
              placeholder="e.g. 02 9999 9999"
              value={phone}
              onChange={e => setPhone(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Email Address</label>
            <input
              type="email"
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
              placeholder="e.g. manager@store.com"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Partnership Status</label>
            <div className="grid grid-cols-2 gap-2">
              {STATUS_OPTIONS.map(s => (
                <button
                  key={s}
                  onClick={() => setStatus(s)}
                  className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors text-left ${
                    status === s
                      ? 'border-navy bg-navy text-white'
                      : 'border-gray-200 text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Next Follow-up Date</label>
            <input
              type="date"
              className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
              value={nextFollowUpDate}
              onChange={e => setNextFollowUpDate(e.target.value)}
            />
          </div>

          {existing?.referralCode && (
            <div className="bg-gray-50 rounded-xl px-3 py-3">
              <p className="text-xs font-semibold text-gray-500 mb-1">Referral Code</p>
              <p className="text-sm font-mono font-bold text-gray-800 tracking-widest">{existing.referralCode}</p>
              <p className="text-xs text-gray-400 mt-1">This code is permanent and cannot be changed.</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-4 border-t border-gray-100">
          <button
            onClick={handleSave}
            disabled={saving}
            className="w-full bg-navy text-white rounded-xl py-3 text-sm font-semibold disabled:opacity-60 hover:bg-navy/90 transition-colors"
          >
            {saving ? 'Saving…' : existing ? 'Save Changes' : 'Add Retailer'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Bulk Print Dialog ──────────────────────────────────────────────────────
interface BulkPrintDialogProps {
  retailers: RetailPartner[]
  onClose: () => void
  onDone: () => void
}

function BulkPrintDialog({ retailers, onClose, onDone }: BulkPrintDialogProps) {
  const [sheetsEach, setSheetsEach] = useState(2)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')

  async function handleGenerate() {
    setGenerating(true)
    setError('')
    try {
      const payload = retailers.map(r => ({
        name: r.name,
        locationName: r.locationName,
        referralCode: r.referralCode,
      }))
      const pdfBytes = await generateReferralPdf(payload, sheetsEach)
      await downloadOrSharePdf(pdfBytes, getFlyerFilename(payload))
      onDone()
    } catch (e) {
      console.error(e)
      setError('Failed to generate PDF. Please try again.')
    } finally {
      setGenerating(false)
    }
  }

  const totalSheets  = retailers.length * sheetsEach
  const totalFlyers  = totalSheets * 3

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end justify-center" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-white w-full max-w-lg rounded-t-2xl">
        <div className="flex items-center justify-between px-4 py-4 border-b border-gray-100">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Bulk Print Flyers</h2>
            <p className="text-xs text-gray-400">{retailers.length} retailer{retailers.length !== 1 ? 's' : ''} selected</p>
          </div>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600"><X size={20} /></button>
        </div>

        <div className="px-4 py-4 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-sm text-red-700">{error}</div>
          )}

          {/* Retailer list preview */}
          <div className="bg-gray-50 rounded-xl px-4 py-3 space-y-1 max-h-40 overflow-y-auto">
            {retailers.map(r => (
              <div key={r.id} className="flex items-center justify-between">
                <span className="text-sm text-gray-800 truncate">{r.name}</span>
                <span className="text-xs font-mono text-gray-400 ml-2">{r.referralCode}</span>
              </div>
            ))}
          </div>

          {/* Sheets per retailer */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-2">A4 Sheets per Retailer</label>
            <div className="flex items-center gap-4">
              <button onClick={() => setSheetsEach(s => Math.max(1, s - 1))} className="w-10 h-10 border border-gray-200 rounded-xl text-gray-700 font-bold text-lg flex items-center justify-center hover:bg-gray-50">−</button>
              <span className="text-2xl font-bold text-gray-900 w-10 text-center">{sheetsEach}</span>
              <button onClick={() => setSheetsEach(s => Math.min(50, s + 1))} className="w-10 h-10 border border-gray-200 rounded-xl text-gray-700 font-bold text-lg flex items-center justify-center hover:bg-gray-50">+</button>
            </div>
          </div>

          {/* Summary */}
          <div className="bg-blue-50 rounded-xl px-4 py-3">
            <p className="text-sm text-blue-800">
              <strong>{retailers.length} retailers × {sheetsEach} sheets</strong> → {totalSheets * 2} pages → <strong>{totalFlyers} flyers</strong>
            </p>
            <p className="text-xs text-blue-500 mt-0.5">Retailers are grouped — one PDF, all flyers together</p>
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

// ─── Main Page ───────────────────────────────────────────────────────────────
export default function RetailPartnersPage() {
  const { accountId } = useAuth()
  const navigate = useNavigate()
  const { locations } = useLocations(accountId)
  const [partners, setPartners] = useState<RetailPartner[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [selectedLocationId, setSelectedLocationId] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<PartnerStatus | 'All'>('All')
  const [followUpFilter, setFollowUpFilter] = useState<'all' | 'due'>('all')
  const [showAddSheet, setShowAddSheet] = useState(false)
  const [levelFilter, setLevelFilter] = useState<string>('all')
  const [bulkPrintMode, setBulkPrintMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [showBulkPrintDialog, setShowBulkPrintDialog] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  // Redirect if wrong account
  useEffect(() => {
    if (accountId && accountId !== SEW_SMART_ACCOUNT_ID) {
      navigate('/', { replace: true })
    }
  }, [accountId, navigate])

  // Load all retail partners for this account (real-time)
  useEffect(() => {
    if (!accountId || accountId !== SEW_SMART_ACCOUNT_ID) return
    setLoading(true)
    setError(false)
    const q = query(
      collection(db, 'accounts', accountId, 'retailPartners'),
      orderBy('name')
    )
    const unsub = onSnapshot(q, snap => {
      // Exclude billingOnly partners: they appear in Partner Billing, not Retail Partnerships.
      // Legacy partners (no billingOnly flag) and dual-purpose (monthlyBillingEnabled without billingOnly) remain.
      setPartners(snap.docs.map(d => ({ id: d.id, ...d.data() } as RetailPartner)).filter(p => !p.billingOnly))
      setLoading(false)
    }, () => {
      setError(true)
      setLoading(false)
    })
    return unsub
  }, [accountId])

  // Set default location once locations load
  useEffect(() => {
    if (locations.length > 0 && selectedLocationId === 'all') {
      // Keep 'all' as default — show across all locations
    }
  }, [locations, selectedLocationId])

  const today = todayStr()

  // Derive available levels dynamically from filtered-by-location partners
  const availableLevels = useMemo(() => {
    const locationPartners = selectedLocationId === 'all'
      ? partners
      : partners.filter(p => p.locationId === selectedLocationId)
    const levelSet = new Set<string>()
    locationPartners.forEach(p => {
      if (p.level) {
        p.level.split(',').map(l => l.trim()).filter(Boolean).forEach(l => levelSet.add(l))
      }
    })
    return Array.from(levelSet).sort((a, b) => Number(a) - Number(b))
  }, [partners, selectedLocationId])

  const filtered = useMemo(() => {
    let list = partners
    if (selectedLocationId !== 'all') {
      list = list.filter(p => p.locationId === selectedLocationId)
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase()
      list = list.filter(p => p.name.toLowerCase().includes(q))
    }
    if (statusFilter !== 'All') {
      list = list.filter(p => p.status === statusFilter)
    }
    if (followUpFilter === 'due') {
      list = list.filter(p => p.nextFollowUpDate && p.nextFollowUpDate <= today)
    }
    if (levelFilter !== 'all') {
      list = list.filter(p => {
        if (!p.level) return false
        return p.level.split(',').map(l => l.trim()).includes(levelFilter)
      })
    }
    return list
  }, [partners, selectedLocationId, searchQuery, statusFilter, followUpFilter, levelFilter, today])

  // Active location for the add sheet
  const activeLocation = locations.find(l => l.id === selectedLocationId) ?? locations[0]

  if (accountId && accountId !== SEW_SMART_ACCOUNT_ID) return null

  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-100 px-4 pt-4 pb-3">
        <div className="flex items-center gap-3 mb-3">
          <button onClick={() => { if (bulkPrintMode) { setBulkPrintMode(false); setSelectedIds(new Set()) } else navigate('/mgmt-more') }} className="text-gray-500 hover:text-gray-700">
            <ArrowLeft size={20} />
          </button>
          <h1 className="text-lg font-bold text-gray-900 flex-1">
            {bulkPrintMode ? 'Select Retailers' : 'Retail Partnerships'}
          </h1>
          {!bulkPrintMode && (
            <>
              <button
                onClick={() => setBulkPrintMode(true)}
                className="flex items-center gap-1 text-gray-500 hover:text-gray-700 px-2 py-1.5 rounded-xl border border-gray-200 text-sm"
                title="Bulk Print"
              >
                <Printer size={16} />
              </button>
              <button
                onClick={() => setShowAddSheet(true)}
                className="flex items-center gap-1.5 bg-navy text-white px-3 py-2 rounded-xl text-sm font-medium"
              >
                <Plus size={16} />
                Add
              </button>
            </>
          )}
          {bulkPrintMode && (
            <button
              onClick={() => {
                const allVisible = filtered.every(p => selectedIds.has(p.id))
                if (allVisible) {
                  setSelectedIds(new Set())
                } else {
                  setSelectedIds(new Set(filtered.map(p => p.id)))
                }
              }}
              className="text-xs text-navy font-medium px-3 py-1.5 border border-navy rounded-xl"
            >
              {filtered.every(p => selectedIds.has(p.id)) ? 'Deselect All' : 'Select All'}
            </button>
          )}
        </div>

        {/* Location selector */}
        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
          <button
            onClick={() => setSelectedLocationId('all')}
            className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
              selectedLocationId === 'all'
                ? 'bg-navy text-white'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            All Locations
          </button>
          {locations.map(loc => (
            <button
              key={loc.id}
              onClick={() => setSelectedLocationId(loc.id)}
              className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                selectedLocationId === loc.id
                  ? 'bg-navy text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {loc.name}
            </button>
          ))}
        </div>
      </div>

      {/* Search + Filters */}
      <div className="px-4 py-3 space-y-2 bg-white border-b border-gray-100">
        {/* Search */}
        <div className="relative">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            ref={searchRef}
            className="w-full pl-9 pr-8 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-navy/20"
            placeholder="Search retailers…"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">
              <X size={14} />
            </button>
          )}
        </div>

        {/* Filter row */}
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          {/* Status filter */}
          <select
            className="flex-shrink-0 text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white text-gray-700 focus:outline-none"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as PartnerStatus | 'All')}
          >
            <option value="All">All Statuses</option>
            {STATUS_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
          </select>

          {/* Level filter — only shown if levels available */}
          {availableLevels.length > 0 && (
            <select
              className="flex-shrink-0 text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white text-gray-700 focus:outline-none"
              value={levelFilter}
              onChange={e => setLevelFilter(e.target.value)}
            >
              <option value="all">All Levels</option>
              {availableLevels.map(l => (
                <option key={l} value={l}>Level {l}</option>
              ))}
            </select>
          )}

          {/* Follow-up filter */}
          <button
            onClick={() => setFollowUpFilter(f => f === 'due' ? 'all' : 'due')}
            className={`flex-shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              followUpFilter === 'due'
                ? 'border-orange-300 bg-orange-50 text-orange-700'
                : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
            }`}
          >
            <AlertCircle size={12} />
            Due / Overdue
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {loading && (
          <div className="flex justify-center py-16">
            <div className="w-6 h-6 border-2 border-navy border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {error && !loading && (
          <LoadError onRetry={() => {
            setError(false)
            setLoading(true)
          }} />
        )}

        {!loading && !error && filtered.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center px-6">
            <Store size={32} className="text-gray-200 mb-3" />
            <p className="text-sm font-medium text-gray-500">
              {searchQuery || statusFilter !== 'All' || followUpFilter === 'due'
                ? 'No retailers match your filters'
                : 'No retailers yet'}
            </p>
            {!searchQuery && statusFilter === 'All' && followUpFilter === 'all' && (
              <p className="text-xs text-gray-400 mt-1">
                Tap <strong>Add</strong> to record your first retailer
              </p>
            )}
          </div>
        )}

        {!loading && !error && filtered.length > 0 && (
          <div className="px-4 py-4 space-y-2">
            <p className="text-xs text-gray-400 mb-3">
              {filtered.length} retailer{filtered.length !== 1 ? 's' : ''}
              {selectedLocationId !== 'all' && ` at ${locations.find(l => l.id === selectedLocationId)?.name}`}
            </p>
            {filtered.map(partner => {
              const overdue = isOverdue(partner.nextFollowUpDate)
              const dueToday = isDueToday(partner.nextFollowUpDate)
              const isSelected = selectedIds.has(partner.id)
              return (
                <button
                  key={partner.id}
                  onClick={() => {
                    if (bulkPrintMode) {
                      setSelectedIds(prev => {
                        const next = new Set(prev)
                        if (next.has(partner.id)) next.delete(partner.id)
                        else next.add(partner.id)
                        return next
                      })
                    } else {
                      navigate(`/mgmt-retail-partners/${partner.id}`)
                    }
                  }}
                  className={`w-full bg-white rounded-2xl shadow-sm px-4 py-4 text-left flex items-center gap-3 hover:bg-gray-50 transition-colors ${
                    bulkPrintMode && isSelected ? 'ring-2 ring-navy/40' : ''
                  }`}
                >
                  {bulkPrintMode && (
                    <div className="flex-shrink-0">
                      {isSelected
                        ? <CheckSquare size={20} className="text-navy" />
                        : <Square size={20} className="text-gray-300" />}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2 mb-1.5">
                      <p className="text-sm font-semibold text-gray-900 truncate">{partner.name}</p>
                      {!bulkPrintMode && (
                        <span className={`flex-shrink-0 text-xs font-medium px-2 py-0.5 rounded-full ${STATUS_COLORS[partner.status]}`}>
                          {partner.status}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-xs text-gray-400 mb-0.5">
                      <MapPin size={11} />
                      <span className="truncate">{partner.locationName}</span>
                      {partner.level && <span>· Level {partner.level}</span>}
                      {partner.shopNumber && <span>· {partner.shopNumber}</span>}
                    </div>
                    {partner.nearbyLandmark && (
                      <p className="text-xs text-gray-400 mb-0.5">Near {partner.nearbyLandmark}</p>
                    )}
                    {!bulkPrintMode && (
                      <div className="flex items-center gap-4 text-xs text-gray-400">
                        <span>Last visit: {fmtDate(partner.lastVisitDate)}</span>
                        {partner.nextFollowUpDate && (
                          <span className={`flex items-center gap-1 ${
                            overdue ? 'text-red-500 font-medium' : dueToday ? 'text-orange-500 font-medium' : ''
                          }`}>
                            {(overdue || dueToday) && <AlertCircle size={11} />}
                            <Calendar size={11} />
                            {overdue ? 'Overdue: ' : dueToday ? 'Due today: ' : 'Follow-up: '}
                            {fmtDate(partner.nextFollowUpDate)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {!bulkPrintMode && <ChevronRight size={16} className="text-gray-300 flex-shrink-0" />}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Bulk Print Bottom Bar */}
      {bulkPrintMode && (
        <div className="bg-white border-t border-gray-100 px-4 py-3 safe-pb">
          <button
            disabled={selectedIds.size === 0}
            onClick={() => setShowBulkPrintDialog(true)}
            className="w-full bg-navy text-white rounded-xl py-3 text-sm font-semibold disabled:opacity-40 flex items-center justify-center gap-2"
          >
            <Printer size={16} />
            Print {selectedIds.size > 0 ? `${selectedIds.size} Retailer${selectedIds.size !== 1 ? 's' : ''}` : 'Selected'}
          </button>
        </div>
      )}

      {/* Bulk Print Dialog */}
      {showBulkPrintDialog && (
        <BulkPrintDialog
          retailers={partners.filter(p => selectedIds.has(p.id))}
          onClose={() => setShowBulkPrintDialog(false)}
          onDone={() => { setShowBulkPrintDialog(false); setBulkPrintMode(false); setSelectedIds(new Set()) }}
        />
      )}

      {/* Add Retailer Sheet */}
      {showAddSheet && activeLocation && (
        <AddEditRetailerSheet
          accountId={accountId!}
          locationId={selectedLocationId !== 'all' ? selectedLocationId : (activeLocation?.id ?? '')}
          locationName={selectedLocationId !== 'all'
            ? (locations.find(l => l.id === selectedLocationId)?.name ?? '')
            : (activeLocation?.name ?? '')}
          locations={locations}
          allPartners={partners}
          onClose={() => setShowAddSheet(false)}
        />
      )}
    </div>
  )
}
