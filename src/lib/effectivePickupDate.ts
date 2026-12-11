/**
 * Returns the effective (display/filter) pickup date for an order.
 *
 * Strategy:
 *  - After this fix: when a redo is created, `pickupDate` is updated to the
 *    new date and `originalPickupDate` preserves the old value. So `pickupDate`
 *    IS the effective date for new redo records.
 *  - For legacy redo records (created before this fix): `pickupDate` still
 *    holds the old date and `redoPickupDate` holds the new one. Fall back to
 *    `redoPickupDate` when it differs, so those records are shown on the right
 *    day without a production data migration.
 *
 * Usage: replace `order.pickupDate` with `effectivePickupDate(order)` in any
 * consumer that groups, filters, or displays pickup dates.
 */
export function effectivePickupDate(order: {
  pickupDate?: string
  redoPickupDate?: string
}): string {
  // For legacy redo records: redoPickupDate holds the new date; pickupDate is stale.
  // For new redo records (and all non-redo orders): pickupDate is already correct.
  if (order.redoPickupDate && order.redoPickupDate !== order.pickupDate) {
    return order.redoPickupDate
  }
  return order.pickupDate ?? ''
}
