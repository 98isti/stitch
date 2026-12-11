/**
 * Returns the effective (display/filter) pickup date for an order.
 *
 * Discriminator: `originalPickupDate`
 * ─────────────────────────────────────────────────────────────────────────────
 * NEW records (created/edited after this fix is deployed):
 *   - `originalPickupDate` is set when a redo happens.
 *   - `pickupDate` is kept current on every redo AND every manual edit.
 *   - `redoPickupDate` is preserved as a historical record (never deleted).
 *   - Rule: when `originalPickupDate` is present, trust `pickupDate` as the
 *     single authoritative effective date.
 *
 * LEGACY records (created before this fix):
 *   - `originalPickupDate` is absent.
 *   - `redoPickupDate` = new redo date; `pickupDate` = stale original.
 *   - Rule: when `originalPickupDate` is absent AND `redoPickupDate` differs
 *     from `pickupDate`, return `redoPickupDate`.
 *   - If a legacy redo record is subsequently edited via EditOrderSheet/Page,
 *     the edit path writes `originalPickupDate` (upgrading the record) so
 *     future calls for that record use the new-record rule above.
 *
 * Usage: replace `order.pickupDate` with `effectivePickupDate(order)` in any
 * consumer that groups, filters, or displays pickup dates.
 */
export function effectivePickupDate(order: {
  pickupDate?: string
  redoPickupDate?: string
  originalPickupDate?: string
}): string {
  // New records: originalPickupDate present → pickupDate is always authoritative.
  if (order.originalPickupDate !== undefined) {
    return order.pickupDate ?? ''
  }
  // Legacy redo records: redoPickupDate holds the effective date.
  if (order.redoPickupDate && order.redoPickupDate !== order.pickupDate) {
    return order.redoPickupDate
  }
  return order.pickupDate ?? ''
}
