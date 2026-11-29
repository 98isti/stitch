// Stitch — Wish List Phase 4: Fulfilment Service
// All writes use Firestore transactions to ensure atomic quantity updates.
// Fulfilment events are stored in a subcollection to avoid document size limits
// and to prevent concurrent overwrites.

import {
  collection, doc, getDocs, runTransaction,
  query, orderBy, serverTimestamp, getDoc,
} from 'firebase/firestore'
import { db } from './firebase'
import type { RequestStatus } from './wishlist'

// ─── Types ────────────────────────────────────────────────────────────────────

export type FulfilmentEventType = 'ready_to_send' | 'dispatched' | 'received' | 'correction'

export interface FulfilmentEvent {
  id: string
  itemId: string
  accountId: string
  locationId: string
  type: FulfilmentEventType
  quantity: number          // quantity involved in this event
  by: string               // Firebase Auth UID
  byName: string           // display name
  at: any                  // Timestamp
  notes?: string
  correctionReason?: string  // required for type='correction'
  correctedEventId?: string  // the event being corrected
}

// Extended item fields added in Phase 4
export interface FulfilmentItemFields {
  totalDispatchedQty: number  // sum of all 'dispatched' events
  totalReceivedQty: number    // sum of all 'received' events
  dispatchedAt?: any          // timestamp of first dispatch
  lastDispatchNotes?: string
  lastReceiptNotes?: string
}

// Computed display values
export function computeFulfilment(item: {
  quantity: number
  approvedQuantity?: number
  totalDispatchedQty?: number
  totalReceivedQty?: number
}) {
  const approved = item.approvedQuantity ?? item.quantity
  const dispatched = item.totalDispatchedQty ?? 0
  const received = item.totalReceivedQty ?? 0
  return {
    approved,
    dispatched,
    received,
    remainingToDispatch: Math.max(0, approved - dispatched),
    awaitingReceipt: Math.max(0, dispatched - received),
    isFullyReceived: received >= approved,
    isFullyDispatched: dispatched >= approved,
  }
}

// ─── Status transition table (Phase 4 extensions) ─────────────────────────────
// Management transitions (requires auth.uid === accountId)
export const MANAGEMENT_TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  requested: ['approved', 'rejected', 'on_hold'],
  approved:  ['ready_to_send', 'on_the_way', 'rejected', 'on_hold'],
  ready_to_send: ['on_the_way', 'approved'],   // can revert if not dispatched
  on_the_way: ['received', 'ready_to_send'],   // only after full receipt
  on_hold: ['approved', 'rejected', 'requested'],
  rejected: ['requested'],
  received: [],  // terminal — only correction can reverse
} as Record<RequestStatus, RequestStatus[]>

// Staff transitions (receipt only)
export const STAFF_TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  on_the_way: ['received'],
} as Record<RequestStatus, RequestStatus[]>

function eventsPath(accountId: string, itemId: string) {
  return `accounts/${accountId}/supplyRequestItems/${itemId}/fulfilmentEvents`
}

function itemPath(accountId: string, itemId: string) {
  return doc(db, `accounts/${accountId}/supplyRequestItems`, itemId)
}

// ─── Mark Ready to Send ───────────────────────────────────────────────────────

export async function markReadyToSend(
  accountId: string,
  itemId: string,
  locationId: string,
  byId: string,
  byName: string,
  notes?: string,
): Promise<void> {
  const itemRef = itemPath(accountId, itemId)

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(itemRef)
    if (!snap.exists()) throw new Error('Item not found')
    if (!['approved', 'on_hold'].includes(snap.data().status)) {
      throw new Error(`Cannot mark ready_to_send from status: ${snap.data().status}`)
    }

    const eventRef = doc(collection(db, eventsPath(accountId, itemId)))
    tx.set(eventRef, {
      itemId, accountId, locationId,
      type: 'ready_to_send',
      quantity: 0,  // no quantity change — just status
      by: byId, byName,
      notes: notes ?? null,
      at: serverTimestamp(),
    })
    tx.update(itemRef, {
      status: 'ready_to_send',
      updatedAt: serverTimestamp(),
      reviewedBy: byId,
      reviewedByName: byName,
      reviewedAt: serverTimestamp(),
      statusHistory: [...(snap.data().statusHistory ?? []), { status: 'ready_to_send', by: byId, byName, at: serverTimestamp(), notes }],
    })
  })
}

// ─── Dispatch ─────────────────────────────────────────────────────────────────

export async function dispatchItem(
  accountId: string,
  itemId: string,
  locationId: string,
  dispatchQty: number,
  byId: string,
  byName: string,
  notes?: string,
): Promise<void> {
  if (dispatchQty <= 0) throw new Error('Dispatch quantity must be greater than zero')
  const itemRef = itemPath(accountId, itemId)

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(itemRef)
    if (!snap.exists()) throw new Error('Item not found')
    const data = snap.data()

    if (!['approved', 'ready_to_send', 'on_the_way'].includes(data.status)) {
      throw new Error(`Cannot dispatch from status: ${data.status}`)
    }

    const approved = data.approvedQuantity ?? data.quantity
    const currentDispatched = data.totalDispatchedQty ?? 0
    const newTotal = currentDispatched + dispatchQty

    if (newTotal > approved) {
      throw new Error(`Dispatch quantity (${newTotal}) would exceed approved quantity (${approved})`)
    }

    const isFirst = currentDispatched === 0

    const eventRef = doc(collection(db, eventsPath(accountId, itemId)))
    tx.set(eventRef, {
      itemId, accountId, locationId,
      type: 'dispatched',
      quantity: dispatchQty,
      by: byId, byName,
      notes: notes ?? null,
      at: serverTimestamp(),
    })

    tx.update(itemRef, {
      status: 'on_the_way',
      totalDispatchedQty: newTotal,
      ...(isFirst ? { dispatchedAt: serverTimestamp() } : {}),
      lastDispatchNotes: notes ?? null,
      updatedAt: serverTimestamp(),
      reviewedBy: byId,
      reviewedByName: byName,
      reviewedAt: serverTimestamp(),
      statusHistory: [...(data.statusHistory ?? []), { status: 'on_the_way', by: byId, byName, at: serverTimestamp(), notes }],
    })
  })
}

// ─── Confirm Receipt ─────────────────────────────────────────────────────────

export async function confirmReceipt(
  accountId: string,
  itemId: string,
  locationId: string,
  receiveQty: number,
  byId: string,     // employee session ID (not Firebase UID)
  byName: string,
  notes?: string,
): Promise<void> {
  if (receiveQty <= 0) throw new Error('Receipt quantity must be greater than zero')
  const itemRef = itemPath(accountId, itemId)

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(itemRef)
    if (!snap.exists()) throw new Error('Item not found')
    const data = snap.data()

    if (data.status !== 'on_the_way') {
      throw new Error(`Cannot confirm receipt from status: ${data.status}`)
    }

    const dispatched = data.totalDispatchedQty ?? 0
    const currentReceived = data.totalReceivedQty ?? 0
    const awaitingReceipt = dispatched - currentReceived
    const newTotal = currentReceived + receiveQty

    if (receiveQty > awaitingReceipt) {
      throw new Error(`Receipt quantity (${receiveQty}) exceeds quantity awaiting receipt (${awaitingReceipt})`)
    }

    const approved = data.approvedQuantity ?? data.quantity
    const isFullyReceived = newTotal >= approved

    const eventRef = doc(collection(db, eventsPath(accountId, itemId)))
    tx.set(eventRef, {
      itemId, accountId, locationId,
      type: 'received',
      quantity: receiveQty,
      by: byId, byName,
      notes: notes ?? null,
      at: serverTimestamp(),
    })

    tx.update(itemRef, {
      totalReceivedQty: newTotal,
      lastReceiptNotes: notes ?? null,
      updatedAt: serverTimestamp(),
      ...(isFullyReceived ? {
        status: 'received',
        statusHistory: [...(data.statusHistory ?? []), { status: 'received', by: byId, byName, at: serverTimestamp(), notes }],
      } : {}),
    })
  })
}

// ─── Bulk dispatch ────────────────────────────────────────────────────────────

export async function bulkDispatch(
  accountId: string,
  itemIds: string[],
  locationId: string,
  byId: string,
  byName: string,
  notes?: string,
): Promise<{ succeeded: number; skipped: number; errors: string[] }> {
  let succeeded = 0; let skipped = 0; const errors: string[] = []
  for (const itemId of itemIds) {
    try {
      const itemRef = itemPath(accountId, itemId)
      const snap = await getDoc(itemRef)
      // Use dispatch with remaining qty
      const data = snap.exists() ? snap.data() : null
      if (!data) { skipped++; continue }
      const { remainingToDispatch } = computeFulfilment({
        quantity: data.quantity,
        approvedQuantity: data.approvedQuantity,
        totalDispatchedQty: data.totalDispatchedQty ?? 0,
        totalReceivedQty: data.totalReceivedQty ?? 0,
      })
      if (remainingToDispatch <= 0) { skipped++; continue }
      await dispatchItem(accountId, itemId, locationId, remainingToDispatch, byId, byName, notes)
      succeeded++
    } catch (e: any) { errors.push(e.message); skipped++ }
  }
  return { succeeded, skipped, errors }
}

// ─── Bulk receipt ─────────────────────────────────────────────────────────────

export async function bulkConfirmReceipt(
  accountId: string,
  items: { itemId: string; qty: number }[],
  locationId: string,
  byId: string,
  byName: string,
  notes?: string,
): Promise<{ succeeded: number; skipped: number }> {
  let succeeded = 0; let skipped = 0
  for (const { itemId, qty } of items) {
    try {
      await confirmReceipt(accountId, itemId, locationId, qty, byId, byName, notes)
      succeeded++
    } catch { skipped++ }
  }
  return { succeeded, skipped }
}

// ─── Management correction ────────────────────────────────────────────────────

export async function addCorrection(
  accountId: string,
  itemId: string,
  locationId: string,
  adjustment: number,  // positive = add, negative = subtract
  type: 'dispatched' | 'received',
  reason: string,
  correctedEventId: string,
  byId: string,
  byName: string,
): Promise<void> {
  if (!reason.trim()) throw new Error('A reason is required for corrections')
  const itemRef = itemPath(accountId, itemId)

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(itemRef)
    if (!snap.exists()) throw new Error('Item not found')
    const data = snap.data()

    const field = type === 'dispatched' ? 'totalDispatchedQty' : 'totalReceivedQty'
    const current = data[field] ?? 0
    const newValue = Math.max(0, current + adjustment)

    const eventRef = doc(collection(db, eventsPath(accountId, itemId)))
    tx.set(eventRef, {
      itemId, accountId, locationId,
      type: 'correction',
      quantity: adjustment,
      by: byId, byName,
      correctionReason: reason,
      correctedEventId,
      at: serverTimestamp(),
    })

    tx.update(itemRef, {
      [field]: newValue,
      updatedAt: serverTimestamp(),
    })
  })
}

// ─── Read fulfilment history ──────────────────────────────────────────────────

export async function getFulfilmentEvents(
  accountId: string,
  itemId: string,
): Promise<FulfilmentEvent[]> {
  const snap = await getDocs(query(
    collection(db, eventsPath(accountId, itemId)),
    orderBy('at', 'asc'),
  ))
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as FulfilmentEvent))
}
