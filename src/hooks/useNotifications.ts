// Stitch — Notification Hook (Phase 5)
// Manages real-time Firestore listeners with proper cleanup.
// Automatically combines management, location, and employee notifications.

import { useState, useEffect } from 'react'
import {
  subscribeManagementNotifications,
  subscribeLocationNotifications,
  subscribeEmployeeNotifications,
} from '../lib/notifications'
import { unreadCount } from '../types/notification'
import type { StitchNotification } from '../types/notification'

interface UseManagementNotificationsResult {
  notifications: StitchNotification[]
  unread: number
  loading: boolean
}

// For management layout — listens to management-type notifications
export function useManagementNotifications(
  accountId: string | null,
  userId: string | null,  // Firebase Auth UID
): UseManagementNotificationsResult {
  const [notifications, setNotifications] = useState<StitchNotification[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!accountId || !userId) { setLoading(false); return }
    const unsub = subscribeManagementNotifications(accountId, (notifs) => {
      setNotifications(notifs)
      setLoading(false)
    })
    return unsub
  }, [accountId, userId])

  return {
    notifications,
    unread: userId ? unreadCount(notifications, userId) : 0,
    loading,
  }
}

interface UsePOSNotificationsResult {
  locationNotifications: StitchNotification[]
  employeeNotifications: StitchNotification[]
  locationUnread: number
  employeeUnread: number
  loading: boolean
}

// For POS layout — listens to location + employee notifications
export function usePOSNotifications(
  accountId: string | null,
  locationId: string | null,
  staffId: string | null,  // current PIN-logged-in employee session ID
): UsePOSNotificationsResult {
  const [locationNotifs, setLocationNotifs] = useState<StitchNotification[]>([])
  const [employeeNotifs, setEmployeeNotifs] = useState<StitchNotification[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!accountId || !locationId) { setLoading(false); return }
    const unsub = subscribeLocationNotifications(accountId, locationId, (notifs) => {
      setLocationNotifs(notifs)
      setLoading(false)
    })
    return unsub
  }, [accountId, locationId])

  useEffect(() => {
    if (!accountId || !staffId) { setEmployeeNotifs([]); return }
    // Only listen for employee notifications when a specific employee is logged in via PIN
    const unsub = subscribeEmployeeNotifications(accountId, staffId, setEmployeeNotifs)
    return unsub
  }, [accountId, staffId])

  return {
    locationNotifications: locationNotifs,
    employeeNotifications: employeeNotifs,
    // Location uses locationId as the read marker
    locationUnread: locationId ? unreadCount(locationNotifs, locationId) : 0,
    // Employee uses staffId as the read marker — only if currently logged in
    employeeUnread: staffId ? unreadCount(employeeNotifs, staffId) : 0,
    loading,
  }
}
