/**
 * Shared financial utilities for order editing.
 *
 * Used by EditOrderSheet and EditOrderPage to ensure both screens
 * use identical calculation logic.
 */

// ── Item type (superset of both edit-screen OrderItem types) ─────────────────

export interface FinancialItem {
  id?: string
  quantity: number
  unitPrice: number
  extras?: Array<{ price: number }>
  fabric?: { price: number }
  stains?: string[]
}

// ── Item subtotal ─────────────────────────────────────────────────────────────

/**
 * POS-compatible service subtotal: mirrors POSPage rawTotal formula.
 *   sum of (unitPrice + extras + fabric + stains×$2) × quantity
 * Currency-safe (no floating-point drift).
 */
export function itemSubtotal(items: FinancialItem[]): number {
  return (
    Math.round(
      items.reduce((sum, item) => {
        const extrasP = (item.extras ?? []).reduce((s, e) => s + e.price, 0)
        const fabricP = item.fabric?.price ?? 0
        const stainsP = (item.stains?.length ?? 0) * 2
        return sum + (item.unitPrice + extrasP + fabricP + stainsP) * item.quantity
      }, 0) * 100
    ) / 100
  )
}

// ── Financial change detection ────────────────────────────────────────────────

/**
 * Returns true when item changes affect financial totals.
 *
 * Financial (triggers recalculation):
 *   items added or removed, quantity, unitPrice, extras total,
 *   fabric price, stain count changed.
 *
 * Non-financial (never triggers recalculation):
 *   note, name, colour, components (physical pieces, no price).
 */
export function hasFinancialItemChanges(
  originalItemsJson: string,
  editedItems: FinancialItem[]
): boolean {
  let origItems: Array<any>
  try { origItems = JSON.parse(originalItemsJson) } catch { return true }

  if (origItems.length !== editedItems.length) return true

  const hasIds = origItems.every((i: any) => i.id) && editedItems.every(i => i.id)

  if (hasIds) {
    const origById = new Map(origItems.map((i: any) => [i.id, i]))
    for (const edited of editedItems) {
      const orig = origById.get(edited.id!)
      if (!orig) return true  // item replaced with a different service

      if (orig.quantity  !== edited.quantity)  return true
      if (orig.unitPrice !== edited.unitPrice) return true

      // Chargeable extras
      const origExtras = (orig.extras ?? []).reduce((s: number, e: any) => s + (e.price ?? 0), 0)
      const editExtras = (edited.extras ?? []).reduce((s: number, e: any) => s + (e.price ?? 0), 0)
      if (Math.round(origExtras * 100) !== Math.round(editExtras * 100)) return true

      // Fabric surcharge
      const origFabric = orig.fabric?.price ?? 0
      const editFabric = edited.fabric?.price ?? 0
      if (Math.round(origFabric * 100) !== Math.round(editFabric * 100)) return true

      // Stain treatments ($2 each)
      if ((orig.stains?.length ?? 0) !== (edited.stains?.length ?? 0)) return true
    }
  } else {
    // Fallback for old orders without item IDs — compare by index
    for (let i = 0; i < origItems.length; i++) {
      const orig = origItems[i]
      const edited = editedItems[i]
      if (orig.quantity  !== edited.quantity)  return true
      if (orig.unitPrice !== edited.unitPrice) return true
      const origFabric = orig.fabric?.price ?? 0
      const editFabric = edited.fabric?.price ?? 0
      if (Math.round(origFabric * 100) !== Math.round(editFabric * 100)) return true
      if ((orig.stains?.length ?? 0) !== (edited.stains?.length ?? 0)) return true
    }
  }

  return false
}

// ── Revised financials ────────────────────────────────────────────────────────

export interface StoredOrderFinancials {
  discountApplied?: number
  discountType?: string | null
  voucherDeduction?: number
  referralPartnerId?: string
  paidAmount: number
  refundAmount?: number
}

export interface RevisedFinancials {
  revisedRawTotal: number           // sum of item effective prices (before all deductions)
  revisedDiscountAmount: number     // updated discount amount
  revisedAfterDiscount: number      // rawTotal − discount
  existingVoucherDeduction: number  // preserved from stored order
  newOrderAmount: number            // afterDiscount − voucherDeduction (≥ 0)
  newSubTotalAmount: number         // orderAmount + discountAmount (POS convention)
  netEffectivePaid: number          // paidAmount − refundAmount (net cash/card received)
  newStillDueAmount: number         // max(0, orderAmount − netEffectivePaid)
  newIsPaid: boolean
  updatedReferralDiscountAmount?: number  // set only for referral orders
  overpaymentError: string | null   // non-null → block the save with this message
}

/**
 * Compute revised financial fields for a financially-edited order.
 *
 * Rules (per Phase 2 spec):
 *
 * 1. Service subtotal: itemSubtotal() — identical to POS rawTotal formula
 * 2. Referral discount: recalculate 10% of revised raw total
 *    Ordinary discount: preserve stored flat amount, capped at revised raw total
 * 3. Voucher deduction: preserved exactly — no automatic top-up or restoration
 * 4. paidAmount: preserved — this function uses it read-only
 *    refundAmount: paidAmount is gross; net = paidAmount − refundAmount
 * 5. Overpayment: returns a non-null overpaymentError to block the write
 *    - Voucher excess: voucherDeduction > revisedAfterDiscount
 *    - Cash/card excess: netEffectivePaid > newOrderAmount
 */
export function computeRevisedFinancials(
  editedItems: FinancialItem[],
  stored: StoredOrderFinancials
): RevisedFinancials {
  // 1. Service subtotal
  const revisedRawTotal = itemSubtotal(editedItems)

  // 2. Discount
  let revisedDiscountAmount: number
  let updatedReferralDiscountAmount: number | undefined

  if (stored.referralPartnerId) {
    // Referral: recalculate 10% of revised service value
    revisedDiscountAmount = Math.round(revisedRawTotal * 0.10 * 100) / 100
    updatedReferralDiscountAmount = revisedDiscountAmount
  } else {
    // Ordinary flat discount: preserve, capped at revised total
    revisedDiscountAmount = Math.round(
      Math.min(stored.discountApplied ?? 0, revisedRawTotal) * 100
    ) / 100
  }

  // 3. After discount
  const revisedAfterDiscount = Math.round((revisedRawTotal - revisedDiscountAmount) * 100) / 100

  // 4. Voucher: preserved exactly
  const existingVoucherDeduction = Math.round((stored.voucherDeduction ?? 0) * 100) / 100

  // 5. Order amount (what the customer owes after all deductions)
  const rawOrderAmount = revisedAfterDiscount - existingVoucherDeduction
  const newOrderAmount = Math.round(Math.max(0, rawOrderAmount) * 100) / 100

  // 6. subTotalAmount — POS convention: orderAmount + discountAmount
  //    Equivalently: rawTotal − voucherDeduction
  const newSubTotalAmount = Math.round((newOrderAmount + revisedDiscountAmount) * 100) / 100

  // 7. Net effective cash/card payment (paidAmount is gross of refunds)
  const netEffectivePaid = Math.round(
    Math.max(0, (stored.paidAmount ?? 0) - (stored.refundAmount ?? 0)) * 100
  ) / 100

  // 8. Overpayment check — block edits that would create or increase excess
  let overpaymentError: string | null = null

  if (rawOrderAmount < 0) {
    // Voucher redeemed more than the revised service value after discount
    const excess = Math.round(Math.abs(rawOrderAmount) * 100) / 100
    overpaymentError =
      `This edit would create a voucher excess of $${excess.toFixed(2)}. ` +
      `A voucher adjustment or refund is required before reducing the order value.`
  } else if (netEffectivePaid > newOrderAmount) {
    // Cash/card payments exceed revised order amount
    const excess = Math.round((netEffectivePaid - newOrderAmount) * 100) / 100
    overpaymentError =
      `This edit would create an overpayment of $${excess.toFixed(2)}. ` +
      `A refund is required before reducing the order value.`
  }

  // 9. Outstanding balance
  const newStillDueAmount = Math.round(Math.max(0, newOrderAmount - netEffectivePaid) * 100) / 100
  const newIsPaid = newStillDueAmount === 0

  return {
    revisedRawTotal,
    revisedDiscountAmount,
    revisedAfterDiscount,
    existingVoucherDeduction,
    newOrderAmount,
    newSubTotalAmount,
    netEffectivePaid,
    newStillDueAmount,
    newIsPaid,
    updatedReferralDiscountAmount,
    overpaymentError,
  }
}
