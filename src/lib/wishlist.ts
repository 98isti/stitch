// Stitch — Wish List Request Service (Phase 2)
// All collections under accounts/{accountId}/

import {
  collection, doc, addDoc, getDocs, query, where, orderBy,
  serverTimestamp, writeBatch, limit, Timestamp, updateDoc,
} from 'firebase/firestore'
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage'
import { db, storage } from './firebase'
import type { SupplyItem, SupplyVariant, SupplyUnit, SupplyAttribute } from '../types/supply'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface WishListRequest {
  id: string
  accountId: string
  locationId: string
  locationName: string
  employeeId: string
  employeeName: string
  itemCount: number
  status: 'requested'
  submittedAt: any
  createdAt: any
}

export interface WishListRequestItem {
  id: string
  requestId: string
  accountId: string
  locationId: string

  // Catalogue references (null for custom items)
  itemId?: string
  variantId?: string

  // Snapshot at time of submission — preserved forever
  snapshot: {
    name: string
    displayName: string       // e.g. "DB×1 – 90/14 – Ballpoint"
    imageUrl?: string
    attributeLabels?: Record<string, string>  // human-readable: { "Colour": "Black" }
    unitName: string
    unitAbbreviation?: string
    packSize?: number
  }

  quantity: number
  notes?: string
  isUrgent: boolean
  isCustom: boolean
  customPhotoUrl?: string
  customPhotoPath?: string

  status: 'requested'
  submittedAt: any
  submittedById: string
  submittedByName: string
  createdAt: any
}

// ─── Draft item (held in localStorage before submission) ──────────────────────

export interface DraftItem {
  draftId: string             // client-side UUID for list operations
  itemId?: string
  variantId?: string
  snapshot: WishListRequestItem['snapshot']
  quantity: number
  notes?: string
  isUrgent: boolean
  isCustom: boolean
  customPhotoDataUrl?: string  // base64 for preview only; re-uploaded on submit
  customPhotoFile?: File       // transient, not persisted in localStorage
}

// ─── Draft persistence ────────────────────────────────────────────────────────

function draftKey(accountId: string, locationId: string) {
  return `supply_draft_${accountId}_${locationId}`
}

export function loadDraft(accountId: string, locationId: string): DraftItem[] {
  try {
    const raw = localStorage.getItem(draftKey(accountId, locationId))
    if (!raw) return []
    return JSON.parse(raw) as DraftItem[]
  } catch { return [] }
}

export function saveDraft(accountId: string, locationId: string, items: DraftItem[]) {
  // Strip non-serialisable File objects before persisting
  const safe = items.map(({ customPhotoFile: _f, ...rest }) => rest)
  localStorage.setItem(draftKey(accountId, locationId), JSON.stringify(safe))
}

export function clearDraft(accountId: string, locationId: string) {
  localStorage.removeItem(draftKey(accountId, locationId))
}

// ─── Build a DraftItem from a catalogue selection ─────────────────────────────

export function buildDraftItem(
  item: SupplyItem,
  variant: SupplyVariant | null,
  unit: SupplyUnit,
  attributes: SupplyAttribute[],
  quantity: number,
  notes?: string,
  // User's attribute selections when no variant exists (manual size/colour inputs)
  selectedAttrs?: Record<string, string | number>,
): DraftItem {
  const relevantAttrs = attributes.filter(a => item.attributeIds.includes(a.id))

  let displayName = item.name
  let attributeLabels: Record<string, string> = {}

  if (variant) {
    displayName = variant.displayName
    for (const attr of relevantAttrs) {
      const val = variant.attributeValues[attr.id]
      if (val === undefined) continue
      if (attr.inputType === 'select' || attr.inputType === 'colour') {
        const opt = attr.options.find(o => o.id === String(val))
        if (opt) attributeLabels[attr.name] = opt.label
      } else {
        attributeLabels[attr.name] = String(val) + (attr.unit ? ` ${attr.unit}` : '')
      }
    }
  } else if (selectedAttrs && Object.keys(selectedAttrs).length > 0) {
    // No variant but user selected attributes (e.g. manual size/width for items without
    // pre-seeded variants). Build attributeLabels from selectedAttrs so the snapshot
    // preserves the user's selection in the draft and management review.
    for (const attr of relevantAttrs) {
      const val = selectedAttrs[attr.id]
      if (val === undefined || val === '') continue
      // For select/colour: look up the option label (if options exist)
      if ((attr.inputType === 'select' || attr.inputType === 'colour') && attr.options.length > 0) {
        const opt = attr.options.find(o => o.id === String(val))
        attributeLabels[attr.name] = opt ? opt.label : String(val)
      } else {
        // number or manual text: use the raw value
        attributeLabels[attr.name] = String(val) + (attr.unit ? ` ${attr.unit}` : '')
      }
    }
    // Build a composite display name from attribute labels
    const parts = Object.values(attributeLabels)
    if (parts.length > 0) displayName = `${item.name} – ${parts.join(', ')}`
  }

  return {
    draftId: crypto.randomUUID(),
    itemId: item.id,
    variantId: variant?.id,
    snapshot: {
      name: item.name,
      displayName,
      imageUrl: variant?.imageUrl || item.imageUrl,
      attributeLabels,
      unitName: unit.name,
      unitAbbreviation: unit.abbreviation,
      packSize: variant?.packSize ?? item.packSize,
    },
    quantity,
    notes,
    isUrgent: false,
    isCustom: false,
  }
}

export function buildCustomDraftItem(
  name: string,
  quantity: number,
  notes?: string,
  photoDataUrl?: string,
): DraftItem {
  return {
    draftId: crypto.randomUUID(),
    snapshot: {
      name,
      displayName: name,
      unitName: 'units',
    },
    quantity,
    notes,
    isUrgent: false,
    isCustom: true,
    customPhotoDataUrl: photoDataUrl,
  }
}

// ─── Submit ───────────────────────────────────────────────────────────────────

export interface SubmitPayload {
  accountId: string
  locationId: string
  locationName: string
  employeeId: string
  employeeName: string
  items: DraftItem[]
}

export async function submitWishList(payload: SubmitPayload): Promise<string> {
  const { accountId, locationId, locationName, employeeId, employeeName, items } = payload

  // 1. Create the parent request doc
  const requestCol = collection(db, `accounts/${accountId}/supplyRequests`)
  const requestRef = await addDoc(requestCol, {
    accountId,
    locationId,
    locationName,
    employeeId,
    employeeName,
    itemCount: items.length,
    status: 'requested',
    submittedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  })
  const requestId = requestRef.id

  // 2. Upload custom photos and write item docs in a batch
  const itemCol = collection(db, `accounts/${accountId}/supplyRequestItems`)
  const now = serverTimestamp()

  const BATCH_SIZE = 400
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const batch = writeBatch(db)
    for (const draftItem of items.slice(i, i + BATCH_SIZE)) {
      let customPhotoUrl: string | undefined
      let customPhotoPath: string | undefined

      if (draftItem.isCustom && draftItem.customPhotoFile) {
        customPhotoPath = `accounts/${accountId}/supply/requests/${requestId}/custom-${draftItem.draftId}.jpg`
        const storageRef = ref(storage, customPhotoPath)
        await uploadBytes(storageRef, draftItem.customPhotoFile, { contentType: 'image/jpeg' })
        customPhotoUrl = await getDownloadURL(storageRef)
      }

      const { draftId: _d, customPhotoFile: _f, customPhotoDataUrl: _p, ...rest } = draftItem
      // Strip undefined — Firestore rejects undefined field values
      const clean = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
      if (clean.snapshot && typeof clean.snapshot === 'object') {
        clean.snapshot = Object.fromEntries(Object.entries(clean.snapshot as object).filter(([, v]) => v !== undefined)) as any
      }
      const itemDoc = doc(itemCol)
      batch.set(itemDoc, {
        ...clean,
        requestId,
        accountId,
        locationId,
        locationName,
        ...(customPhotoUrl !== undefined && { customPhotoUrl }),
        ...(customPhotoPath !== undefined && { customPhotoPath }),
        status: 'requested',
        submittedAt: now,
        submittedById: employeeId,
        submittedByName: employeeName,
        createdAt: now,
      })
    }
    await batch.commit()
  }

  return requestId
}

// ─── Read ─────────────────────────────────────────────────────────────────────

export async function getShopRequestItems(
  accountId: string,
  locationId: string,
  limitN = 50,
): Promise<WishListRequestItem[]> {
  // Index situation:
  //   The ideal query is where(locationId) + orderBy(submittedAt DESC) + limit(N).
  //   The required composite index [locationId ASC, submittedAt DESC] is defined in
  //   firestore.indexes.json but is NOT deployed to the shared Firebase project.
  //   Adding orderBy without that index throws 'failed-precondition' at runtime.
  //
  // Safe approach (no Firestore index required):
  //   Single equality filter on locationId — uses the auto-index, never throws.
  //   NO server-side limit: applying limit() before orderBy returns arbitrary docs,
  //   so a new request submitted when >limitN docs exist may not be in the result.
  //   Instead: load ALL docs for the shop, sort client-side, then slice limitN.
  //   For a staff-side shop history (realistic: tens to low hundreds of items)
  //   this is bounded and correct.
  //
  //   Legacy missing timestamp: items without submittedAt sort to seconds=0 (oldest).
  //   Shop isolation: locationId equality filter + accountId in Firestore path ensures
  //   no cross-shop or cross-tenant reads.
  const snap = await getDocs(query(
    collection(db, `accounts/${accountId}/supplyRequestItems`),
    where('locationId', '==', locationId),
    // No limit() here — see note above. limitN applied after sort.
  ))
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() } as WishListRequestItem))
    .sort((a, b) => {
      const ta = (a.submittedAt as any)?.seconds ?? 0
      const tb = (b.submittedAt as any)?.seconds ?? 0
      return tb - ta  // newest first
    })
    .slice(0, limitN)  // take newest limitN after sort
}

export async function getRecentRequestItems(
  accountId: string,
  locationId: string,
  limitN = 20,
): Promise<WishListRequestItem[]> {
  // Same index-avoidance strategy as getShopRequestItems:
  // Single equality filter only — isCustom filtered client-side.
  // Same no-server-limit approach as getShopRequestItems — see that function's note.
  // isCustom filter applied client-side. limitN applied after sort.
  const snap = await getDocs(query(
    collection(db, `accounts/${accountId}/supplyRequestItems`),
    where('locationId', '==', locationId),
  ))
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() } as WishListRequestItem))
    .filter(item => !item.isCustom)
    .sort((a, b) => {
      const ta = (a.submittedAt as any)?.seconds ?? 0
      const tb = (b.submittedAt as any)?.seconds ?? 0
      return tb - ta
    })
    .slice(0, limitN)
}

// Check for outstanding (requested) items for the same product at this shop
export async function getOutstandingForVariant(
  accountId: string,
  locationId: string,
  itemId: string,
  variantId?: string,
): Promise<WishListRequestItem[]> {
  const q = variantId
    ? query(
        collection(db, `accounts/${accountId}/supplyRequestItems`),
        where('locationId', '==', locationId),
        where('variantId', '==', variantId),
        where('status', '==', 'requested'),
      )
    : query(
        collection(db, `accounts/${accountId}/supplyRequestItems`),
        where('locationId', '==', locationId),
        where('itemId', '==', itemId),
        where('status', '==', 'requested'),
      )
  const snap = await getDocs(q)
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as WishListRequestItem))
}

// ─── Phase 3 — Management types ───────────────────────────────────────────────

export type RequestStatus = 'requested' | 'approved' | 'ready_to_send' | 'on_the_way' | 'received' | 'on_hold' | 'rejected'

// Valid status transitions (management-initiated)
const VALID_TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  requested:     ['approved', 'rejected', 'on_hold'],
  approved:      ['ready_to_send', 'on_the_way', 'rejected', 'on_hold'],
  ready_to_send: ['on_the_way', 'approved'],
  on_the_way:    ['received', 'ready_to_send'],
  on_hold:       ['approved', 'rejected', 'requested'],
  rejected:      ['requested'],
  received:      [],
}

export function canTransition(from: RequestStatus, to: RequestStatus): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false
}

export interface StatusHistoryEntry {
  status: RequestStatus
  by: string        // Firebase Auth UID (account owner)
  byName: string    // display name from management session
  at: any           // Timestamp
  comment?: string
}

export interface ManagementAction {
  status: RequestStatus
  approvedQuantity?: number    // only for 'approved'
  comment?: string
  rejectionReason?: string     // required for 'rejected'
  reviewedByName: string
}

// ─── Simple two-step completion ──────────────────────────────────────────────

/**
 * Mark a supply request item as Complete (sent to shop).
 * Sets status to 'received' — the existing terminal state for a fulfilled item.
 * Idempotent: safe to call on an already-'received' item (write is a no-op in effect).
 * Never creates new records or external dispatch; account+shop-scoped via Firestore path.
 */
export async function markItemComplete(
  accountId: string,
  itemId: string,
  markedByName: string,
): Promise<void> {
  const ref = doc(db, `accounts/${accountId}/supplyRequestItems`, itemId)
  await updateDoc(ref, {
    status: 'received' as RequestStatus,
    markedCompleteAt: serverTimestamp(),
    markedCompleteByName: markedByName,
    // Preserve any existing approval/dispatch history by not touching statusHistory —
    // existing audit trail is kept intact.
  })
}

// ─── Management actions ─────────────────────────────────────────────────────────

import { runTransaction } from 'firebase/firestore'

export async function applyManagementAction(
  accountId: string,
  itemId: string,
  action: ManagementAction,
  currentUserId: string,
): Promise<void> {
  const itemRef = doc(db, `accounts/${accountId}/supplyRequestItems`, itemId)

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(itemRef)
    if (!snap.exists()) throw new Error('Request item not found')
    const data = snap.data()
    const currentStatus = data.status as RequestStatus

    if (!canTransition(currentStatus, action.status)) {
      throw new Error(`Cannot transition from ${currentStatus} to ${action.status}`)
    }

    // Build history entry without undefined fields — Firestore rejects undefined
    // inside arrays (e.g. comment is optional and must be omitted when blank).
    const historyEntry: StatusHistoryEntry = {
      status: action.status,
      by: currentUserId,
      byName: action.reviewedByName,
      at: Timestamp.now(),  // serverTimestamp() not allowed inside arrays
      ...(action.comment ? { comment: action.comment } : {}),
    }

    const update: Record<string, any> = {
      status: action.status,
      reviewedBy: currentUserId,
      reviewedByName: action.reviewedByName,
      reviewedAt: serverTimestamp(),
      comment: action.comment ?? null,
      rejectionReason: action.status === 'rejected' ? (action.rejectionReason ?? null) : null,
      statusHistory: [...(data.statusHistory ?? []), historyEntry],
      updatedAt: serverTimestamp(),
    }

    if (action.status === 'approved') {
      update.approvedQuantity = action.approvedQuantity ?? data.quantity
    } else {
      update.approvedQuantity = null
    }

    tx.update(itemRef, update)
  })
}

export async function bulkApprove(
  accountId: string,
  itemIds: string[],
  reviewedByName: string,
  currentUserId: string,
): Promise<{ succeeded: number; skipped: number }> {
  let succeeded = 0; let skipped = 0
  for (const itemId of itemIds) {
    try {
      await applyManagementAction(accountId, itemId,
        { status: 'approved', reviewedByName }, currentUserId)
      succeeded++
    } catch { skipped++ }
  }
  return { succeeded, skipped }
}

export async function bulkHold(
  accountId: string,
  itemIds: string[],
  reviewedByName: string,
  currentUserId: string,
): Promise<{ succeeded: number; skipped: number }> {
  let succeeded = 0; let skipped = 0
  for (const itemId of itemIds) {
    try {
      await applyManagementAction(accountId, itemId,
        { status: 'on_hold', reviewedByName }, currentUserId)
      succeeded++
    } catch { skipped++ }
  }
  return { succeeded, skipped }
}

// ─── Management queries ───────────────────────────────────────────────────────

export async function getAllRequestItems(
  accountId: string,
  filters: { locationId?: string; status?: RequestStatus; isUrgent?: boolean } = {},
  limitN = 100,
): Promise<WishListRequestItem[]> {
  let q = query(
    collection(db, `accounts/${accountId}/supplyRequestItems`),
    orderBy('submittedAt', 'desc'),
    limit(limitN),
  )
  if (filters.status) q = query(collection(db, `accounts/${accountId}/supplyRequestItems`), where('status', '==', filters.status), orderBy('submittedAt', 'desc'), limit(limitN))
  if (filters.locationId) q = query(collection(db, `accounts/${accountId}/supplyRequestItems`), where('locationId', '==', filters.locationId), orderBy('submittedAt', 'desc'), limit(limitN))
  if (filters.isUrgent) q = query(collection(db, `accounts/${accountId}/supplyRequestItems`), where('isUrgent', '==', true), orderBy('submittedAt', 'desc'), limit(limitN))
  const snap = await getDocs(q)
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as WishListRequestItem))
}

export async function getDashboardCounts(accountId: string): Promise<{
  newCount: number; approvedCount: number; onHoldCount: number; urgentCount: number
}> {
  const [newSnap, approvedSnap, holdSnap, urgentSnap] = await Promise.all([
    getDocs(query(collection(db, `accounts/${accountId}/supplyRequestItems`), where('status', '==', 'requested'))),
    getDocs(query(collection(db, `accounts/${accountId}/supplyRequestItems`), where('status', '==', 'approved'))),
    getDocs(query(collection(db, `accounts/${accountId}/supplyRequestItems`), where('status', '==', 'on_hold'))),
    getDocs(query(collection(db, `accounts/${accountId}/supplyRequestItems`), where('isUrgent', '==', true), where('status', 'in', ['requested', 'on_hold']))),
  ])
  return {
    newCount: newSnap.size,
    approvedCount: approvedSnap.size,
    onHoldCount: holdSnap.size,
    urgentCount: urgentSnap.size,
  }
}

// Combined purchasing list from approved items (grouped by variantId or itemId for catalogue items)
export interface PurchasingLineItem {
  itemId?: string
  variantId?: string
  displayName: string
  imageUrl?: string
  unitName: string
  unitAbbreviation?: string
  packSize?: number
  isCustom: boolean
  totalApprovedQuantity: number
  byLocation: { locationId: string; locationName: string; quantity: number; requestItemIds: string[] }[]
}

export async function getPurchasingList(accountId: string): Promise<PurchasingLineItem[]> {
  // Include items that are approved OR dispatched (but not fully received)
  // Only count the remaining quantity yet to be dispatched
  const snap = await getDocs(query(
    collection(db, `accounts/${accountId}/supplyRequestItems`),
    where('status', 'in', ['approved', 'ready_to_send', 'on_the_way']),
  ))
  const items = snap.docs.map(d => ({ id: d.id, ...d.data() } as WishListRequestItem & { id: string })  )

  // Group by stable key: custom items are never grouped (each is standalone)
  const groups = new Map<string, PurchasingLineItem>()

  for (const item of items) {
    // Only count remaining to dispatch (approved - already dispatched)
    const approved = (item as any).approvedQuantity ?? item.quantity
    const dispatched = (item as any).totalDispatchedQty ?? 0
    const qty = Math.max(0, approved - dispatched)
    if (qty <= 0) continue  // fully dispatched — skip from purchasing list

    if (item.isCustom) {
      // Custom items: never grouped — each is its own line
      const key = `custom_${item.id}`
      groups.set(key, {
        isCustom: true,
        displayName: item.snapshot.displayName,
        imageUrl: item.snapshot.imageUrl,
        unitName: item.snapshot.unitName,
        unitAbbreviation: item.snapshot.unitAbbreviation,
        packSize: item.snapshot.packSize,
        totalApprovedQuantity: qty,
        byLocation: [{ locationId: item.locationId, locationName: (item as any).locationName ?? item.locationId, quantity: qty, requestItemIds: [item.id] }],
      })
      continue
    }

    // Catalogue items: group by variantId (if present) else itemId
    const key = item.variantId ? `variant_${item.variantId}` : `item_${item.itemId}`
    if (!groups.has(key)) {
      groups.set(key, {
        itemId: item.itemId,
        variantId: item.variantId,
        displayName: item.snapshot.displayName,
        imageUrl: item.snapshot.imageUrl,
        unitName: item.snapshot.unitName,
        unitAbbreviation: item.snapshot.unitAbbreviation,
        packSize: item.snapshot.packSize,
        isCustom: false,
        totalApprovedQuantity: 0,
        byLocation: [],
      })
    }
    const group = groups.get(key)!
    group.totalApprovedQuantity += qty
    const locEntry = group.byLocation.find(l => l.locationId === item.locationId)
    if (locEntry) { locEntry.quantity += qty; locEntry.requestItemIds.push(item.id) }
    else group.byLocation.push({ locationId: item.locationId, locationName: (item as any).locationName ?? item.locationId, quantity: qty, requestItemIds: [item.id] })
  }

  return Array.from(groups.values()).sort((a, b) => a.displayName.localeCompare(b.displayName))
}
