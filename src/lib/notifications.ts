// Stitch — Notification Service (Phase 5)
// Notification doc ID === sourceEventId for natural write-idempotency.
// setDoc with {merge:true} ensures duplicate events never create duplicate docs.

import {
  collection, doc, setDoc, updateDoc, getDocs,
  query, orderBy, where, limit, onSnapshot,
  serverTimestamp, arrayUnion,
} from 'firebase/firestore'
import { db } from './firebase'
import type { StitchNotification, NotificationType, NotificationRecipientType, NotificationPriority, NotificationFeature } from '../types/notification'

function notifCol(accountId: string) {
  return collection(db, `accounts/${accountId}/notifications`)
}

// ─── Create (idempotent via doc ID = sourceEventId) ──────────────────────────

export interface CreateNotificationPayload {
  accountId: string
  type: NotificationType
  feature: NotificationFeature
  priority: NotificationPriority
  recipientType: NotificationRecipientType
  recipientLocationId?: string
  recipientEmployeeId?: string
  title: string
  description: string
  linkPath?: string
  relatedId?: string
  locationId?: string
  locationName?: string
  sourceEventId: string  // unique per business event — becomes the doc ID
}

export async function createNotification(payload: CreateNotificationPayload): Promise<void> {
  const { accountId, sourceEventId, ...rest } = payload
  const docRef = doc(notifCol(accountId), sourceEventId)
  // setDoc with merge:true is idempotent — repeated calls for same sourceEventId are no-ops
  await setDoc(docRef, {
    ...rest,
    accountId,
    sourceEventId,
    readBy: [],
    createdAt: serverTimestamp(),
  }, { merge: true })
}

// ─── Convenience wrappers ─────────────────────────────────────────────────────

// Management notification (all managers for this account)
export async function notifyManagement(
  accountId: string,
  type: NotificationType,
  title: string,
  description: string,
  sourceEventId: string,
  opts: { relatedId?: string; locationId?: string; locationName?: string; linkPath?: string; priority?: NotificationPriority } = {},
) {
  await createNotification({
    accountId, type,
    feature: type.startsWith('wish_list') ? 'wish_list' : 'leave_request',
    priority: opts.priority ?? 'normal',
    recipientType: 'management',
    title, description, sourceEventId,
    linkPath: opts.linkPath ?? '/mgmt-requests',
    ...opts,
  })
}

// Location notification (shared for all staff at a shop)
export async function notifyLocation(
  accountId: string,
  locationId: string,
  locationName: string,
  type: NotificationType,
  title: string,
  description: string,
  sourceEventId: string,
  opts: { relatedId?: string; linkPath?: string; priority?: NotificationPriority } = {},
) {
  await createNotification({
    accountId, type,
    feature: type.startsWith('wish_list') ? 'wish_list' : 'leave_request',
    priority: opts.priority ?? 'normal',
    recipientType: 'location',
    recipientLocationId: locationId,
    locationId, locationName,
    title, description, sourceEventId,
    linkPath: opts.linkPath ?? '/wish-list',
    ...opts,
  })
}

// Employee notification (private — only visible to matching employee)
export async function notifyEmployee(
  accountId: string,
  employeeId: string,
  type: NotificationType,
  title: string,
  description: string,
  sourceEventId: string,
  opts: { relatedId?: string; locationId?: string; locationName?: string; linkPath?: string } = {},
) {
  await createNotification({
    accountId, type,
    feature: 'leave_request',
    priority: 'normal',
    recipientType: 'employee',
    recipientEmployeeId: employeeId,
    title, description, sourceEventId,
    linkPath: opts.linkPath ?? '/leave',
    ...opts,
  })
}

// ─── Read ─────────────────────────────────────────────────────────────────────

// Management: query management notifications for this account
export async function getManagementNotifications(
  accountId: string,
  limitN = 50,
): Promise<StitchNotification[]> {
  const snap = await getDocs(query(
    notifCol(accountId),
    where('recipientType', '==', 'management'),
    limit(limitN),
  ))
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as StitchNotification)).sort((a,b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0))
}

// Location: query location notifications for a specific shop
export async function getLocationNotifications(
  accountId: string,
  locationId: string,
  limitN = 50,
): Promise<StitchNotification[]> {
  const snap = await getDocs(query(
    notifCol(accountId),
    where('recipientType', '==', 'location'),
    where('recipientLocationId', '==', locationId),
    limit(limitN),
  ))
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as StitchNotification)).sort((a,b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0))
}

// Employee: query private notifications for a specific employee
export async function getEmployeeNotifications(
  accountId: string,
  employeeId: string,
  limitN = 20,
): Promise<StitchNotification[]> {
  const snap = await getDocs(query(
    notifCol(accountId),
    where('recipientType', '==', 'employee'),
    where('recipientEmployeeId', '==', employeeId),
    limit(limitN),
  ))
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as StitchNotification)).sort((a,b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0))
}

// ─── Real-time listeners ───────────────────────────────────────────────────────

export function subscribeManagementNotifications(
  accountId: string,
  callback: (notifications: StitchNotification[]) => void,
  limitN = 50,
): () => void {
  const q = query(
    notifCol(accountId),
    where('recipientType', '==', 'management'),
    limit(limitN),
  )
  return onSnapshot(q, snap => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() } as StitchNotification)).sort((a,b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)))
  })
}

export function subscribeLocationNotifications(
  accountId: string,
  locationId: string,
  callback: (notifications: StitchNotification[]) => void,
  limitN = 50,
): () => void {
  const q = query(
    notifCol(accountId),
    where('recipientType', '==', 'location'),
    where('recipientLocationId', '==', locationId),
    limit(limitN),
  )
  return onSnapshot(q, snap => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() } as StitchNotification)).sort((a,b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)))
  })
}

export function subscribeEmployeeNotifications(
  accountId: string,
  employeeId: string,
  callback: (notifications: StitchNotification[]) => void,
  limitN = 20,
): () => void {
  const q = query(
    notifCol(accountId),
    where('recipientType', '==', 'employee'),
    where('recipientEmployeeId', '==', employeeId),
    limit(limitN),
  )
  return onSnapshot(q, snap => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() } as StitchNotification)).sort((a,b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)))
  })
}

// ─── Mark read ───────────────────────────────────────────────────────────────

// Management: add userId to readBy array
export async function markReadManagement(
  accountId: string,
  notificationId: string,
  userId: string,
): Promise<void> {
  await updateDoc(doc(notifCol(accountId), notificationId), {
    readBy: arrayUnion(userId),
  })
}

// Location/employee: add 'read' marker to readBy
export async function markReadShared(
  accountId: string,
  notificationId: string,
  markerId: string,  // 'location' or employeeId
): Promise<void> {
  await updateDoc(doc(notifCol(accountId), notificationId), {
    readBy: arrayUnion(markerId),
  })
}

// Mark all as read for management
export async function markAllReadManagement(
  accountId: string,
  userId: string,
  notifications: StitchNotification[],
): Promise<void> {
  const unread = notifications.filter(n => !n.readBy.includes(userId))
  for (const n of unread) {
    await markReadManagement(accountId, n.id, userId)
  }
}

// Mark all as read for location
export async function markAllReadLocation(
  accountId: string,
  locationId: string,
  notifications: StitchNotification[],
): Promise<void> {
  const unread = notifications.filter(n => !n.readBy.includes(locationId))
  for (const n of unread) {
    await markReadShared(accountId, n.id, locationId)
  }
}

// Mark all as read for employee
export async function markAllReadEmployee(
  accountId: string,
  employeeId: string,
  notifications: StitchNotification[],
): Promise<void> {
  const unread = notifications.filter(n => !n.readBy.includes(employeeId))
  for (const n of unread) {
    await markReadShared(accountId, n.id, employeeId)
  }
}
