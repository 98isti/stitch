// Stitch — Wish List Request Service (Phase 2)
// All collections under accounts/{accountId}/

import {
  collection, doc, addDoc, getDocs, query, where, orderBy,
  serverTimestamp, writeBatch, limit,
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
      const itemDoc = doc(itemCol)
      batch.set(itemDoc, {
        ...rest,
        requestId,
        accountId,
        locationId,
        customPhotoUrl,
        customPhotoPath,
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
  const snap = await getDocs(query(
    collection(db, `accounts/${accountId}/supplyRequestItems`),
    where('locationId', '==', locationId),
    orderBy('submittedAt', 'desc'),
    limit(limitN),
  ))
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as WishListRequestItem))
}

export async function getRecentRequestItems(
  accountId: string,
  locationId: string,
  limitN = 20,
): Promise<WishListRequestItem[]> {
  const snap = await getDocs(query(
    collection(db, `accounts/${accountId}/supplyRequestItems`),
    where('locationId', '==', locationId),
    where('isCustom', '==', false),
    orderBy('submittedAt', 'desc'),
    limit(limitN),
  ))
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as WishListRequestItem))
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
