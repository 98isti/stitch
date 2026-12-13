// Stitch — Supply Catalogue Firestore Service (Phase 1)
// All reads/writes are scoped to accounts/{accountId}/ — no cross-account access.

import {
  collection, doc, getDocs, getDoc, addDoc, updateDoc,
  serverTimestamp, query, orderBy, where, writeBatch,
} from 'firebase/firestore'
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage'
import { db, storage } from './firebase'
import type {
  SupplyUnit, SupplyAttribute, SupplyCategory, SupplySubcategory,
  SupplyItem, SupplyVariant,
} from '../types/supply'
import { SUPPLY_PATHS } from '../types/supply'

// ─── Slugify helper (for attribute key) ───────────────────────────────────────

export function slugify(str: string): string {
  return str.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 60)
}

// ─── Units ────────────────────────────────────────────────────────────────────

export async function getUnits(accountId: string): Promise<SupplyUnit[]> {
  const snap = await getDocs(query(
    collection(db, SUPPLY_PATHS.units(accountId)),
    orderBy('sortOrder')
  ))
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as SupplyUnit)).sort((a,b) => a.name.localeCompare(b.name))
}

export async function saveUnit(accountId: string, data: Partial<SupplyUnit>, id?: string): Promise<string> {
  const col = collection(db, SUPPLY_PATHS.units(accountId))
  if (id) {
    await updateDoc(doc(col, id), { ...data, updatedAt: serverTimestamp() })
    return id
  }
  const ref = await addDoc(col, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
  return ref.id
}

export async function toggleUnit(accountId: string, id: string, isActive: boolean) {
  await updateDoc(doc(db, SUPPLY_PATHS.units(accountId), id), { isActive, updatedAt: serverTimestamp() })
}

// ─── Attributes ───────────────────────────────────────────────────────────────

export async function getAttributes(accountId: string): Promise<SupplyAttribute[]> {
  const snap = await getDocs(query(
    collection(db, SUPPLY_PATHS.attributes(accountId)),
    orderBy('sortOrder')
  ))
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as SupplyAttribute)).sort((a,b) => a.name.localeCompare(b.name))
}

export async function saveAttribute(
  accountId: string,
  data: Partial<SupplyAttribute>,
  id?: string
): Promise<string> {
  const col = collection(db, SUPPLY_PATHS.attributes(accountId))
  if (id) {
    // key is IMMUTABLE — never update it
    const { key: _key, ...safeData } = data as any
    await updateDoc(doc(col, id), { ...safeData, updatedAt: serverTimestamp() })
    return id
  }
  // On create, auto-generate key from name and lock it
  const key = slugify(data.name ?? '')
  const ref = await addDoc(col, { ...data, key, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
  return ref.id
}

export async function toggleAttribute(accountId: string, id: string, isActive: boolean) {
  await updateDoc(doc(db, SUPPLY_PATHS.attributes(accountId), id), { isActive, updatedAt: serverTimestamp() })
}

// ─── Categories ───────────────────────────────────────────────────────────────

export async function getCategories(accountId: string): Promise<SupplyCategory[]> {
  const snap = await getDocs(query(
    collection(db, SUPPLY_PATHS.categories(accountId)),
    orderBy('sortOrder')
  ))
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as SupplyCategory)).sort((a,b) => a.name.localeCompare(b.name))
}

export async function saveCategory(accountId: string, data: Partial<SupplyCategory>, id?: string): Promise<string> {
  const col = collection(db, SUPPLY_PATHS.categories(accountId))
  if (id) {
    await updateDoc(doc(col, id), { ...data, updatedAt: serverTimestamp() })
    return id
  }
  const ref = await addDoc(col, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
  return ref.id
}

export async function getSubcategories(accountId: string, categoryId?: string): Promise<SupplySubcategory[]> {
  const q = categoryId
    ? query(collection(db, SUPPLY_PATHS.subcategories(accountId)), where('categoryId', '==', categoryId), orderBy('sortOrder'))
    : query(collection(db, SUPPLY_PATHS.subcategories(accountId)), orderBy('sortOrder'))
  const snap = await getDocs(q)
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as SupplySubcategory))
}

export async function saveSubcategory(accountId: string, data: Partial<SupplySubcategory>, id?: string): Promise<string> {
  const col = collection(db, SUPPLY_PATHS.subcategories(accountId))
  if (id) {
    await updateDoc(doc(col, id), { ...data, updatedAt: serverTimestamp() })
    return id
  }
  const ref = await addDoc(col, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
  return ref.id
}

// ─── Products ─────────────────────────────────────────────────────────────────

export async function getItems(accountId: string, categoryId?: string): Promise<SupplyItem[]> {
  const q = categoryId
    ? query(collection(db, SUPPLY_PATHS.items(accountId)), where('categoryId', '==', categoryId), orderBy('sortOrder'))
    : query(collection(db, SUPPLY_PATHS.items(accountId)), orderBy('sortOrder'))
  const snap = await getDocs(q)
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as SupplyItem))
}

export async function getItem(accountId: string, itemId: string): Promise<SupplyItem | null> {
  const snap = await getDoc(doc(db, SUPPLY_PATHS.items(accountId), itemId))
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as SupplyItem) : null
}

export async function saveItem(accountId: string, data: Partial<SupplyItem>, id?: string): Promise<string> {
  const col = collection(db, SUPPLY_PATHS.items(accountId))
  if (id) {
    await updateDoc(doc(col, id), { ...data, updatedAt: serverTimestamp() })
    return id
  }
  const ref = await addDoc(col, {
    ...data,
    attributeIds: data.attributeIds ?? [],
    attributeConfigs: data.attributeConfigs ?? {},
    availableAtAll: data.availableAtAll ?? true,
    restrictedToLocationIds: data.restrictedToLocationIds ?? [],
    isActive: data.isActive ?? true,
    sortOrder: data.sortOrder ?? 0,
    schemaVersion: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  return ref.id
}

export async function duplicateItem(accountId: string, itemId: string): Promise<string> {
  const item = await getItem(accountId, itemId)
  if (!item) throw new Error('Item not found')
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = item
  return saveItem(accountId, { ...rest, name: `${rest.name} (Copy)`, isActive: false })
}

export async function toggleItem(accountId: string, id: string, isActive: boolean) {
  await updateDoc(doc(db, SUPPLY_PATHS.items(accountId), id), { isActive, updatedAt: serverTimestamp() })
}

// ─── Variants ─────────────────────────────────────────────────────────────────

export async function getVariants(accountId: string, itemId: string): Promise<SupplyVariant[]> {
  // NOTE: do NOT add orderBy('sortOrder') here.
  // The existing composite index is [itemId, isActive, sortOrder] — it does NOT
  // serve a query of where(itemId) + orderBy(sortOrder) (isActive must be in the
  // filter too). Without the matching index Firestore throws a failed-precondition
  // error which the caller silently swallows, leaving variants empty and
  // matchedVariant = null — causing the wrong snapshot to be saved.
  // Sort client-side instead: single-field equality on itemId uses the auto-index.
  const snap = await getDocs(query(
    collection(db, SUPPLY_PATHS.variants(accountId)),
    where('itemId', '==', itemId)
  ))
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() } as SupplyVariant))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
}

export async function saveVariant(accountId: string, data: Partial<SupplyVariant>, id?: string): Promise<string> {
  const col = collection(db, SUPPLY_PATHS.variants(accountId))
  if (id) {
    await updateDoc(doc(col, id), { ...data, updatedAt: serverTimestamp() })
    return id
  }
  const ref = await addDoc(col, {
    ...data,
    isActive: data.isActive ?? true,
    sortOrder: data.sortOrder ?? 0,
    attributeValues: data.attributeValues ?? {},
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  return ref.id
}

export async function bulkSaveVariants(accountId: string, variants: Partial<SupplyVariant>[]): Promise<void> {
  const col = collection(db, SUPPLY_PATHS.variants(accountId))
  // Firestore batch max 500 ops
  const BATCH_SIZE = 400
  for (let i = 0; i < variants.length; i += BATCH_SIZE) {
    const batch = writeBatch(db)
    for (const v of variants.slice(i, i + BATCH_SIZE)) {
      const ref = doc(col)
      batch.set(ref, {
        ...v,
        isActive: v.isActive ?? true,
        sortOrder: v.sortOrder ?? 0,
        attributeValues: v.attributeValues ?? {},
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    }
    await batch.commit()
  }
}

export async function toggleVariant(accountId: string, id: string, isActive: boolean) {
  await updateDoc(doc(db, SUPPLY_PATHS.variants(accountId), id), { isActive, updatedAt: serverTimestamp() })
}

export async function bulkToggleVariants(accountId: string, ids: string[], isActive: boolean) {
  const col = collection(db, SUPPLY_PATHS.variants(accountId))
  const BATCH_SIZE = 400
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const batch = writeBatch(db)
    for (const id of ids.slice(i, i + BATCH_SIZE)) {
      batch.update(doc(col, id), { isActive, updatedAt: serverTimestamp() })
    }
    await batch.commit()
  }
}

// ─── Location availability enforcement ───────────────────────────────────────
// When a product's location restrictions change, ensure no variant remains
// available at a location that is now excluded from the parent.

export async function enforceVariantLocationRestrictions(
  accountId: string,
  itemId: string,
  newItem: Partial<SupplyItem>
): Promise<void> {
  if (newItem.availableAtAll) return  // all locations allowed — no restrictions to enforce
  const restrictedIds = new Set(newItem.restrictedToLocationIds ?? [])
  const variants = await getVariants(accountId, itemId)
  const col = collection(db, SUPPLY_PATHS.variants(accountId))
  const batch = writeBatch(db)
  let changed = false
  for (const v of variants) {
    if (!v.additionalLocationRestrictionIds?.length) continue
    const cleaned = v.additionalLocationRestrictionIds.filter(id => restrictedIds.has(id))
    if (cleaned.length !== v.additionalLocationRestrictionIds.length) {
      batch.update(doc(col, v.id), { additionalLocationRestrictionIds: cleaned, updatedAt: serverTimestamp() })
      changed = true
    }
  }
  if (changed) await batch.commit()
}

// ─── Images ───────────────────────────────────────────────────────────────────

export async function uploadSupplyImage(
  accountId: string,
  itemId: string,
  file: File,
  variantId?: string
): Promise<{ url: string; path: string }> {
  const path = variantId
    ? `accounts/${accountId}/supply/items/${itemId}/variants/${variantId}/variant.jpg`
    : `accounts/${accountId}/supply/items/${itemId}/product.jpg`

  // Compress client-side before upload (target ~200KB)
  const compressed = await compressImage(file, 800, 0.8)
  const storageRef = ref(storage, path)
  await uploadBytes(storageRef, compressed, { contentType: 'image/jpeg' })
  const url = await getDownloadURL(storageRef)
  return { url, path }
}

export async function deleteSupplyImage(storagePath: string): Promise<void> {
  try {
    await deleteObject(ref(storage, storagePath))
  } catch { /* ignore if already deleted */ }
}

async function compressImage(file: File, maxDim: number, quality: number): Promise<Blob> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
      canvas.toBlob(blob => resolve(blob ?? file), 'image/jpeg', quality)
    }
    img.src = URL.createObjectURL(file)
  })
}

// ─── Variation display name generator ────────────────────────────────────────

export function generateVariantDisplayName(
  attributeValues: { [attrId: string]: string | number },
  attributes: { id: string; name: string; options: { id: string; label: string }[] }[],
  itemName: string
): string {
  const parts: string[] = []
  for (const attr of attributes) {
    const val = attributeValues[attr.id]
    if (val === undefined || val === '') continue
    if (typeof val === 'string') {
      const opt = attr.options.find(o => o.id === val)
      if (opt) parts.push(opt.label)
    } else {
      parts.push(String(val))
    }
  }
  return parts.length > 0 ? parts.join(' – ') : itemName
}
