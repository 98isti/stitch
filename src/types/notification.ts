// Stitch — Universal Notification Types (Phase 5)
// Notification doc ID === sourceEventId for natural write-idempotency.
// All notifications scoped to accounts/{accountId}/notifications/{id}.

import type { Timestamp } from 'firebase/firestore'

export type NotificationRecipientType = 'management' | 'location' | 'employee'
export type NotificationPriority = 'normal' | 'urgent'
export type NotificationFeature = 'wish_list' | 'leave_request' | 'system'
export type NotificationType =
  // Wish List — management
  | 'wish_list_submitted'
  | 'wish_list_urgent'
  | 'wish_list_receipt_confirmed'
  | 'wish_list_receipt_issue'
  // Wish List — location
  | 'wish_list_approved'
  | 'wish_list_rejected'
  | 'wish_list_dispatched'
  // Leave — management
  | 'leave_submitted'
  | 'leave_cancelled'
  // Leave — employee
  | 'leave_approved'
  | 'leave_rejected'

export interface StitchNotification {
  id: string                        // === sourceEventId
  accountId: string

  type: NotificationType
  feature: NotificationFeature
  priority: NotificationPriority

  // Recipient targeting
  recipientType: NotificationRecipientType
  recipientLocationId?: string      // for 'location' type
  recipientEmployeeId?: string      // for 'employee' type

  // Content
  title: string
  description: string

  // Navigation — where to go when tapped
  linkPath?: string                 // e.g. '/mgmt-requests' or '/wish-list'
  relatedId?: string               // e.g. requestId, leaveRequestId

  // Metadata
  locationId?: string
  locationName?: string
  sourceEventId: string            // idempotency key (= doc ID)
  createdAt: Timestamp

  // Read tracking
  // management: array of Firebase Auth UIDs who have read it
  // location: single-element ['read'] when read by anyone at the shop
  // employee: single-element ['read'] when read by the employee
  readBy: string[]
}

// ─── Helper: has the current user read this notification? ────────────────────

export function isReadByUser(
  notification: StitchNotification,
  userId: string,  // Firebase Auth UID (management) or staffId (employee) or 'location'
): boolean {
  return notification.readBy.includes(userId)
}

export function unreadCount(notifications: StitchNotification[], userId: string): number {
  return notifications.filter(n => !isReadByUser(n, userId)).length
}

// ─── Notification icon mapping ───────────────────────────────────────────────

export const NOTIFICATION_ICONS: Record<NotificationType, string> = {
  wish_list_submitted:        '📋',
  wish_list_urgent:           '⚡',
  wish_list_receipt_confirmed:'✅',
  wish_list_receipt_issue:    '⚠️',
  wish_list_approved:         '✅',
  wish_list_rejected:         '❌',
  wish_list_dispatched:       '📦',
  leave_submitted:            '🌴',
  leave_cancelled:            '↩️',
  leave_approved:             '✅',
  leave_rejected:             '❌',
}
