import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { X, Check, Bell } from 'lucide-react'
import type { StitchNotification } from '../types/notification'
import { NOTIFICATION_ICONS, isReadByUser } from '../types/notification'
import {
  markReadManagement, markReadShared,
  markAllReadManagement, markAllReadLocation, markAllReadEmployee,
} from '../lib/notifications'

type Tab = 'all' | 'unread'
type ViewerType = 'management' | 'location' | 'employee'

interface Props {
  notifications: StitchNotification[]
  viewerId: string         // Firebase Auth UID (management) | locationId (location) | staffId (employee)
  viewerType: ViewerType
  accountId: string
  onClose: () => void
  // Extra employee notifications shown together (POS only)
  employeeNotifications?: StitchNotification[]
  employeeId?: string
}

function formatRelativeTime(ts: any): string {
  if (!ts?.toDate) return '—'
  const diff = Date.now() - new Date(ts.toDate()).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return new Date(ts.toDate()).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })
}

export default function NotificationCentre({
  notifications, viewerId, viewerType, accountId, onClose,
  employeeNotifications = [], employeeId,
}: Props) {
  const navigate = useNavigate()
  const [tab, setTab] = useState<Tab>('all')
  const [markingAll, setMarkingAll] = useState(false)

  // Combine location + employee notifications for POS
  const allNotifs = viewerType === 'location'
    ? [...notifications, ...employeeNotifications].sort((a, b) =>
        ((b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)))
    : notifications

  const unreadNotifs = allNotifs.filter(n => {
    if (viewerType === 'employee' && employeeId) return !isReadByUser(n, employeeId)
    if (n.recipientType === 'employee' && employeeId) return !isReadByUser(n, employeeId)
    return !isReadByUser(n, viewerId)
  })

  const displayed = tab === 'unread' ? unreadNotifs : allNotifs

  async function handleMarkRead(notif: StitchNotification) {
    if (viewerType === 'management') {
      await markReadManagement(accountId, notif.id, viewerId)
    } else if (notif.recipientType === 'employee' && employeeId) {
      await markReadShared(accountId, notif.id, employeeId)
    } else {
      await markReadShared(accountId, notif.id, viewerId)
    }

    // Navigate to linked content
    if (notif.linkPath) {
      onClose()
      navigate(notif.linkPath)
    }
  }

  async function handleMarkAll() {
    setMarkingAll(true)
    try {
      if (viewerType === 'management') {
        await markAllReadManagement(accountId, viewerId, notifications)
      } else if (viewerType === 'location') {
        await markAllReadLocation(accountId, viewerId, notifications)
        if (employeeId) await markAllReadEmployee(accountId, employeeId, employeeNotifications)
      } else if (employeeId) {
        await markAllReadEmployee(accountId, employeeId, notifications)
      }
    } catch (e) { console.error(e) }
    setMarkingAll(false)
  }

  function isRead(notif: StitchNotification): boolean {
    if (notif.recipientType === 'employee' && employeeId) return isReadByUser(notif, employeeId)
    return isReadByUser(notif, viewerId)
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-end sm:items-center sm:justify-end">
      <div className="bg-white w-full sm:w-96 sm:mr-4 sm:mb-4 rounded-t-2xl sm:rounded-2xl max-h-[85vh] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-gray-100 flex-shrink-0">
          <div>
            <h2 className="font-bold text-gray-900 text-lg">Notifications</h2>
            {unreadNotifs.length > 0 && (
              <p className="text-xs text-gray-400">{unreadNotifs.length} unread</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {unreadNotifs.length > 0 && (
              <button onClick={handleMarkAll} disabled={markingAll}
                className="text-xs text-navy font-semibold disabled:opacity-40 flex items-center gap-1">
                <Check size={12} /> Mark all read
              </button>
            )}
            <button onClick={onClose} className="p-2 text-gray-400"><X size={20} /></button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-100 flex-shrink-0">
          <button onClick={() => setTab('all')}
            className={`flex-1 py-2.5 text-sm font-semibold transition-colors ${tab === 'all' ? 'text-navy border-b-2 border-navy' : 'text-gray-400'}`}>
            All ({allNotifs.length})
          </button>
          <button onClick={() => setTab('unread')}
            className={`flex-1 py-2.5 text-sm font-semibold transition-colors ${tab === 'unread' ? 'text-navy border-b-2 border-navy' : 'text-gray-400'}`}>
            Unread ({unreadNotifs.length})
          </button>
        </div>

        {/* Notifications list */}
        <div className="flex-1 overflow-y-auto">
          {displayed.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <Bell size={36} className="text-gray-200 mb-3" />
              <p className="text-sm text-gray-400">
                {tab === 'unread' ? 'All caught up! No unread notifications.' : 'No notifications yet.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-gray-50">
              {displayed.map(notif => {
                const read = isRead(notif)
                return (
                  <button key={notif.id} onClick={() => handleMarkRead(notif)}
                    className={`w-full text-left px-5 py-4 hover:bg-gray-50 transition-colors ${read ? 'opacity-70' : ''}`}>
                    <div className="flex items-start gap-3">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-xl flex-shrink-0 ${
                        notif.priority === 'urgent' ? 'bg-orange-100' : 'bg-gray-100'
                      }`}>
                        {NOTIFICATION_ICONS[notif.type] ?? '📢'}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <p className={`text-sm font-semibold text-gray-900 ${!read ? 'font-bold' : ''}`}>
                            {notif.title}
                          </p>
                          {!read && (
                            <span className="w-2 h-2 bg-blue-500 rounded-full flex-shrink-0 mt-1.5" />
                          )}
                        </div>
                        <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">{notif.description}</p>
                        <div className="flex items-center gap-2 mt-1.5">
                          {notif.locationName && (
                            <span className="text-xs text-gray-400">{notif.locationName}</span>
                          )}
                          {notif.priority === 'urgent' && (
                            <span className="text-xs text-orange-500 font-semibold">⚡ Urgent</span>
                          )}
                          <span className="text-xs text-gray-300">{formatRelativeTime(notif.createdAt)}</span>
                        </div>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Employee privacy note on POS */}
        {viewerType === 'location' && !employeeId && (
          <div className="px-5 py-3 border-t border-gray-100 flex-shrink-0">
            <p className="text-xs text-gray-400 text-center">Personal notifications are shown after you sign in.</p>
          </div>
        )}
      </div>
    </div>
  )
}
