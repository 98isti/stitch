// Stitch — Supply Catalogue Types (Phase 1)
// All collections live under accounts/{accountId}/ in Firestore.
// accountId === Firebase Auth user UID of the account owner.
// Schema version: 1

import type { Timestamp } from 'firebase/firestore'

// ─── Quantity Units ───────────────────────────────────────────────────────────

export interface SupplyUnit {
  id: string
  name: string              // e.g. "Cones", "Packs", "Metres", "Pieces"
  abbreviation?: string     // e.g. "cns", "pcs", "m"
  allowDecimal: boolean     // whether fractional quantities are valid for this unit
  sortOrder: number
  isActive: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
}

// ─── Attribute Definitions ────────────────────────────────────────────────────

export type AttributeInputType = 'select' | 'text' | 'number' | 'colour'

export interface AttributeOption {
  id: string        // stable identifier — never changes even if label changes
  label: string
  colourHex?: string  // for colour input type
  isActive: boolean   // deactivate rather than delete
  sortOrder: number
}

export interface SupplyAttribute {
  id: string
  name: string              // e.g. "Thread Colour", "Needle Size"
  key: string               // ⚠️ IMMUTABLE slug — set once, never changed e.g. "thread_colour"
  inputType: AttributeInputType
  unit?: string             // for number type, e.g. "mm", "gsm"
  options: AttributeOption[]  // for 'select' and 'colour' types
  isRequired: boolean       // default requirement (can be overridden per product)
  sortOrder: number
  isActive: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
}

// ─── Categories ───────────────────────────────────────────────────────────────

export interface SupplyCategory {
  id: string
  name: string
  description?: string
  iconEmoji?: string
  sortOrder: number
  isActive: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
}

export interface SupplySubcategory {
  id: string
  name: string
  categoryId: string
  description?: string
  sortOrder: number
  isActive: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
}

// ─── Product Attribute Config (per-product overrides) ─────────────────────────

// Stored inside supplyItems as a map keyed by attributeId
export interface ProductAttributeConfig {
  allowedOptionIds?: string[]  // subset of the attribute's options; absent/null = all active options
  isRequired: boolean          // override the attribute's default
  sortOrder: number            // display order for this product's attributes
}

// ─── Products ─────────────────────────────────────────────────────────────────

export interface SupplyItem {
  id: string
  name: string
  description?: string
  categoryId: string
  subCategoryId?: string
  imageUrl?: string
  imageStoragePath?: string   // path in Firebase Storage, used for deletion

  // Attribute configuration
  attributeIds: string[]      // which attributes apply to this product (ordered)
  attributeConfigs: {         // per-product attribute configuration
    [attributeId: string]: ProductAttributeConfig
  }

  // Quantity
  unitId: string              // reference to supplyUnits
  packSize?: number           // e.g. 10 (10 needles per pack)

  // Location availability
  availableAtAll: boolean     // default: true — available at all locations
  restrictedToLocationIds: string[]  // used only when availableAtAll = false

  // Machine compatibility (data only — no UI in Phase 1)
  machineCompatibility?: {
    modelIds: string[]        // future references to machine model docs
    notes?: string
  }

  isActive: boolean
  sortOrder: number
  schemaVersion: 1
  createdAt: Timestamp
  updatedAt: Timestamp
}

// ─── Product Variations ───────────────────────────────────────────────────────

export interface SupplyVariant {
  id: string
  itemId: string              // parent supplyItem

  displayName: string         // e.g. "DB×1 – 90/14 – Ballpoint"
  sku?: string

  // Attribute values — keyed by attributeId, value is option ID (for select/colour)
  // or string/number for text/number types.
  // Always store option IDs, never labels — labels may change.
  attributeValues: {
    [attributeId: string]: string | number
  }

  imageUrl?: string
  imageStoragePath?: string

  // Quantity overrides (inherits from parent item if absent)
  unitId?: string
  packSize?: number

  // Location availability — must always be a subset of parent item's availability.
  // When a parent's restrictedToLocationIds changes, variants are validated and
  // updated if necessary.
  additionalLocationRestrictionIds?: string[]  // further restricts beyond parent

  // Machine compatibility (data only — no UI in Phase 1)
  machineCompatibility?: {
    modelIds: string[]
    overridesParent: boolean  // false = extends parent's list; true = replaces it
    notes?: string
  }

  isActive: boolean
  sortOrder: number
  createdAt: Timestamp
  updatedAt: Timestamp
}

// ─── Helper types ─────────────────────────────────────────────────────────────

// Variation builder — a proposed combination before saving
export interface VariantProposal {
  attributeValues: { [attributeId: string]: string | number }
  displayName: string
  isValid: boolean          // user can exclude invalid combos
  existingVariantId?: string  // set if this combination already exists
}

// Catalogue firestore paths
export const SUPPLY_PATHS = {
  units: (accountId: string) => `accounts/${accountId}/supplyUnits`,
  attributes: (accountId: string) => `accounts/${accountId}/supplyAttributes`,
  categories: (accountId: string) => `accounts/${accountId}/supplyCategories`,
  subcategories: (accountId: string) => `accounts/${accountId}/supplySubcategories`,
  items: (accountId: string) => `accounts/${accountId}/supplyItems`,
  variants: (accountId: string) => `accounts/${accountId}/supplyVariants`,
} as const
