import { useEffect, useState, useMemo } from 'react'
import { collection, getDocs, updateDoc, doc, serverTimestamp } from 'firebase/firestore'
import { db } from '../lib/firebase'
import { withRetry } from '../lib/withRetry'
import LoadError from '../components/LoadError'
import { useAuth } from '../context/AuthContext'
import { useStaff } from '../context/StaffContext'
import { useLocations } from '../hooks/useLocations'
import { ChevronLeft, RefreshCw, CheckCircle, XCircle } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { getAuth } from 'firebase/auth'

interface LeaveRequest {
  id: string
  employeeId: string
  employeeName: string
  locationId: string
  locationName: string
  startDate: string   // YYYY-MM-DD
  endDate: string     // YYYY-MM-DD
  status: 'pending' | 'approved' | 'denied'
  createdAt?: { seconds: number }
  actionBy?: string   // name/email of manager who approved or denied
  actionAt?: { seconds: number }
}

function formatDisplay(s: string): string {
  const [y, m, day] = s.split('-')
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  return `${parseInt(day)} ${months[parseInt(m) - 1]} ${y}`
}

function dayCount(start: string, end: string): number {
  const s = new Date(start), e = new Date(end)
  return Math.round((e.getTime() - s.getTime()) / 86400000) + 1
}

export default function ManagementLeavePage() {
  const { accountId } = useAuth()
  const { staff } = useStaff()
  const { locations } = useLocations(accountId)
  const navigate = useNavigate()

  const [requests, setRequests] = useState<LeaveRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [actioningId, setActioningId] = useState<string | null>(null)
  const [selectedLocationId, setSelectedLocationId] = useState('all')
  const [selectedStatus, setSelectedStatus] = useState<'pending' | 'approved' | 'denied' | 'all'>('pending')

  async function load() {
    if (!accountId) return
    setLoading(true)
    const snap = await withRetry(() => getDocs(collection(db, 'accounts', accountId, 'leaveRequests'))).catch(() => null)
    if (snap) setRequests(snap.docs.map(d => ({ id: d.id, ...d.data() } as LeaveRequest)))
    setLoading(false)
  }

  useEffect(() => { load() }, [accountId])

    // Manager identity resolution — priority order:
  //  1. staff?.name from StaffContext (PIN-verified, account-bound, role-checked,
  //     stored in sessionStorage by StaffPinPage — not editable by the user).
  //     Available when the manager used the POS PIN flow before accessing management.
  //  2. Firebase Auth currentUser.displayName (the owner's Firebase profile name).
  //  3. Firebase Auth currentUser.email (falls back to the shared business email;
  //     used when management is accessed directly without a PIN session).
  //  4. 'Manager' — final fallback when no identity is available.
  //
  // This never uses user-entered text, localStorage, or cross-account data.
  // The staff object is loaded from accounts/{accountId}/staff and verified by pinHash;
  // it cannot be faked by an unauthenticated or wrong-account session.
  function getManagerName(): string {
    if (staff?.name) return staff.name  // individual, PIN-verified
    const user = getAuth().currentUser
    return user?.displayName || user?.email || 'Manager'
  }

  async function handleAction(req: LeaveRequest, action: 'approved' | 'denied') {
    if (!accountId) return
    setActioningId(req.id)
    try {
      const managerName = getManagerName()
      await updateDoc(doc(db, 'accounts', accountId, 'leaveRequests', req.id), {
        status: action,
        actionBy: managerName,
        // actionById: persists the staff Firestore ID when available, for future cross-reference.
        // Not written when staff is null (direct-access session) to avoid nullifying the field.
        ...(staff?.id ? { actionById: staff.id } : {}),
        actionAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      setRequests(prev => prev.map(r =>
        r.id === req.id ? { ...r, status: action, actionBy: getManagerName() } : r
      ))
    } catch (e) {
      console.error('Action failed:', e)
    }
    setActioningId(null)
  }

  // Filter
  const filtered = useMemo(() => {
    return requests.filter(r => {
      const locMatch = selectedLocationId === 'all' || r.locationId === selectedLocationId
      const statusMatch = selectedStatus === 'all' || r.status === selectedStatus
      return locMatch && statusMatch
    }).sort((a, b) => {
      // Pending first, then by createdAt desc
      if (a.status === 'pending' && b.status !== 'pending') return -1
      if (b.status === 'pending' && a.status !== 'pending') return 1
      return (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)
    })
  }, [requests, selectedLocationId, selectedStatus])

  const pendingCount = requests.filter(r => r.status === 'pending').length

  // ── Calendar state ────────────────────────────────────────────────────────
  const today = new Date()
  const [calYear,  setCalYear]  = useState(today.getFullYear())
  const [calMonth, setCalMonth] = useState(today.getMonth()) // 0-based
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [view, setView] = useState<'calendar' | 'list'>('list')

  // Build dot map: 'YYYY-MM-DD' -> Set of statuses (pending, approved)
  const dotMap = useMemo(() => {
    const map: Record<string, Set<string>> = {}
    requests.forEach(r => {
      if (r.status === 'denied') return
      if (selectedLocationId !== 'all' && r.locationId !== selectedLocationId) return
      const s = new Date(r.startDate), e = new Date(r.endDate)
      for (let d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
        const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
        if (!map[key]) map[key] = new Set()
        map[key].add(r.status)
      }
    })
    return map
  }, [requests, selectedLocationId])

  const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December']
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate()
  const offset = (new Date(calYear, calMonth, 1).getDay() + 6) % 7 // Mon-first

  function prevMonth() {
    if (calMonth === 0) { setCalYear(y => y - 1); setCalMonth(11) }
    else setCalMonth(m => m - 1)
  }
  function nextMonth() {
    if (calMonth === 11) { setCalYear(y => y + 1); setCalMonth(0) }
    else setCalMonth(m => m + 1)
  }

  return (
    <div className="flex flex-col h-full bg-gray-100">
      {/* Header */}
      <div className="flex items-center justify-between px-4 pt-5 pb-3 bg-white border-b border-gray-100 flex-shrink-0">
        <button
          onClick={() => navigate('/mgmt-more')}
          className="w-10 h-10 flex items-center justify-center rounded-full bg-gray-100 border border-gray-200"
        >
          <ChevronLeft size={20} className="text-gray-600" />
        </button>
        <div className="text-center">
          <h1 className="text-lg font-bold text-gray-900">Leave Requests</h1>
          {pendingCount > 0 && (
            <span className="text-xs text-orange-500 font-semibold">{pendingCount} pending</span>
          )}
        </div>
        <button onClick={load} className="w-10 h-10 flex items-center justify-center rounded-full bg-gray-100 border border-gray-200">
          <RefreshCw size={16} className="text-gray-500" />
        </button>
      </div>

      {/* Filters */}
      <div className="flex gap-2 px-4 py-3 flex-shrink-0 bg-white border-b border-gray-100">
        {/* Location */}
        <select
          value={selectedLocationId}
          onChange={e => setSelectedLocationId(e.target.value)}
          className="flex-1 text-sm font-semibold text-blue-500 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 outline-none"
        >
          <option value="all">All Locations</option>
          {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>

        {/* Status */}
        <select
          value={selectedStatus}
          onChange={e => setSelectedStatus(e.target.value as typeof selectedStatus)}
          className="flex-1 text-sm font-semibold text-blue-500 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 outline-none"
        >
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="denied">Denied</option>
          <option value="all">All</option>
        </select>
      </div>

      {/* Tab switcher */}
      <div className="flex bg-gray-100 mx-4 mt-3 mb-1 rounded-xl p-1 flex-shrink-0">
        <button
          onClick={() => setView('list')}
          className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-all ${
            view === 'list' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
          }`}
        >
          List {pendingCount > 0 && view !== 'list' ? `(${pendingCount})` : ''}
        </button>
        <button
          onClick={() => setView('calendar')}
          className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-all ${
            view === 'calendar' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
          }`}
        >
          Calendar
        </button>
      </div>

      {/* Calendar view: single scrollable region containing calendar + date detail.
           flex-1 min-h-0 consumes space after fixed header/filter/toggle bars;
           overflow-y-auto enables vertical scrolling on iPhone;
           pb-24 clears the fixed bottom nav (safe-area covered). */}
      {view === 'calendar' && <div className="flex-1 min-h-0 overflow-y-auto pb-24">
        <div className="bg-white border-b border-gray-100 px-4 pt-3 pb-4">
        {/* Month nav */}
        <div className="flex items-center justify-between mb-3">
          <button onClick={prevMonth} className="w-7 h-7 flex items-center justify-center rounded-full bg-gray-100 text-gray-600 text-sm font-bold">‹</button>
          <span className="text-sm font-semibold text-gray-800">{MONTH_NAMES[calMonth]} {calYear}</span>
          <button onClick={nextMonth} className="w-7 h-7 flex items-center justify-center rounded-full bg-gray-100 text-gray-600 text-sm font-bold">›</button>
        </div>
        {/* Day-of-week headers */}
        <div className="grid grid-cols-7 mb-1">
          {['M','T','W','T','F','S','S'].map((d, i) => (
            <div key={i} className="text-center text-xs text-gray-400 font-medium py-1">{d}</div>
          ))}
        </div>
        {/* Day cells */}
        <div className="grid grid-cols-7 gap-y-1">
          {/* Empty offset cells */}
          {Array.from({ length: offset }).map((_, i) => <div key={`e${i}`} />)}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const day = i + 1
            const key = `${calYear}-${String(calMonth+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`
            const dots = dotMap[key]
            const isToday = calYear === today.getFullYear() && calMonth === today.getMonth() && day === today.getDate()
            return (
              <button key={day} onClick={() => setSelectedDate(dots ? key : null)} className="flex flex-col items-center py-0.5 w-full">
                <span className={`w-7 h-7 flex items-center justify-center rounded-full text-xs font-medium ${
                  selectedDate === key ? 'bg-blue-600 text-white' :
                  isToday ? 'bg-gray-800 text-white' : 'text-gray-700'
                }`}>{day}</span>
                {dots && (
                  <div className="flex gap-0.5 mt-0.5">
                    {dots.has('pending')  && <div className="w-1.5 h-1.5 rounded-full bg-orange-400" />}
                    {dots.has('approved') && <div className="w-1.5 h-1.5 rounded-full bg-green-400" />}
                  </div>
                )}
              </button>
            )
          })}
        </div>
        {/* Legend */}
        <div className="flex gap-4 justify-center mt-3">
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-orange-400" />
            <span className="text-xs text-gray-400">Pending</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-green-400" />
            <span className="text-xs text-gray-400">Approved</span>
          </div>
        </div>
      </div>

        {/* Date detail — inside the same scrollable region as the calendar */}
        {selectedDate && (() => {
        const dayRequests = requests.filter(r => {
          if (selectedLocationId !== 'all' && r.locationId !== selectedLocationId) return false
          return r.startDate <= selectedDate && r.endDate >= selectedDate && r.status !== 'denied'
        })
        return (
          <div className="bg-white border-b border-gray-200 px-4 py-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-bold text-gray-800">{formatDisplay(selectedDate)}</span>
              <button onClick={() => setSelectedDate(null)} className="text-xs text-gray-400 font-medium">✕ Close</button>
            </div>
            {dayRequests.length === 0 ? (
              <p className="text-xs text-gray-400">No leave requests for this day.</p>
            ) : (
              <div className="space-y-2">
                {dayRequests.map(req => (
                  <div key={req.id} className="flex items-center justify-between bg-gray-50 rounded-xl px-3 py-2.5">
                    <div>
                      <p className="text-sm font-semibold text-gray-900">{req.employeeName}</p>
                      <p className="text-xs text-gray-400">{req.locationName} · {formatDisplay(req.startDate)}{req.startDate !== req.endDate ? ` → ${formatDisplay(req.endDate)}` : ''}</p>
                    </div>
                    {req.status === 'pending' ? (
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => handleAction(req, 'denied')}
                          disabled={actioningId === req.id}
                          className="px-3 py-1.5 rounded-lg border border-red-200 text-red-600 text-xs font-semibold disabled:opacity-40"
                        >Deny</button>
                        <button
                          onClick={() => handleAction(req, 'approved')}
                          disabled={actioningId === req.id}
                          className="px-3 py-1.5 rounded-lg bg-green-500 text-white text-xs font-semibold disabled:opacity-40"
                        >Approve</button>
                      </div>
                    ) : (
                      <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-green-100 text-green-700">Approved</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
        })()}
      </div>}

      {/* List — only shown in list view */}
      {view === 'list' && <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {loading ? (
          <div className="flex items-center justify-center h-32">
            <div className="w-6 h-6 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : error ? (
          <LoadError onRetry={() => { setError(false); setLoading(true); load() }} />
        ) : filtered.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 text-center shadow-sm border border-gray-200">
            <p className="text-gray-400 text-sm">
              {selectedStatus === 'pending' ? 'No pending leave requests 🎉' : 'No leave requests found'}
            </p>
          </div>
        ) : (
          filtered.map(req => (
            <div key={req.id} className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
              {/* Status stripe */}
              <div className={`h-1 w-full ${
                req.status === 'pending' ? 'bg-orange-400' :
                req.status === 'approved' ? 'bg-green-400' : 'bg-red-400'
              }`} />

              <div className="p-4">
                {/* Employee + location */}
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <p className="text-base font-bold text-gray-900">{req.employeeName}</p>
                    <p className="text-xs text-gray-400">{req.locationName}</p>
                  </div>
                  <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                    req.status === 'pending'  ? 'bg-orange-100 text-orange-600' :
                    req.status === 'approved' ? 'bg-green-100 text-green-700' :
                    'bg-red-100 text-red-600'
                  }`}>
                    {req.status === 'pending' ? 'Pending' : req.status === 'approved' ? 'Approved' : 'Denied'}
                  </span>
                </div>

                {/* Dates */}
                <div className="bg-gray-50 rounded-xl px-3 py-2.5 mb-3">
                  <p className="text-sm font-medium text-gray-800">
                    {req.startDate === req.endDate
                      ? formatDisplay(req.startDate)
                      : `${formatDisplay(req.startDate)} → ${formatDisplay(req.endDate)}`}
                  </p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {dayCount(req.startDate, req.endDate)} {dayCount(req.startDate, req.endDate) === 1 ? 'day' : 'days'}
                  </p>
                </div>

                {/* Who actioned */}
                {req.status !== 'pending' && (
                  <p className="text-xs text-gray-400 mb-3">
                    {req.status === 'approved' ? '✅ Approved' : '❌ Denied'} by{' '}
                    {req.actionBy || <span className="italic">person not recorded</span>}
                  </p>
                )}

                {/* Approve / Deny buttons — pending only */}
                {req.status === 'pending' && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleAction(req, 'denied')}
                      disabled={actioningId === req.id}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-red-200 text-red-600 text-sm font-semibold hover:bg-red-50 active:bg-red-100 transition-colors disabled:opacity-40"
                    >
                      <XCircle size={16} />
                      Deny
                    </button>
                    <button
                      onClick={() => handleAction(req, 'approved')}
                      disabled={actioningId === req.id}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-green-500 text-white text-sm font-semibold hover:bg-green-600 active:bg-green-700 transition-colors disabled:opacity-40"
                    >
                      <CheckCircle size={16} />
                      Approve
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>}
    </div>
  )
}
