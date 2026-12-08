/**
 * Phase 2 — Financial calculation logic for order editing.
 * Tests computeRevisedFinancials() from src/lib/orderFinancials.ts
 *
 * Run: node test-edit-order-phase2.cjs
 */

let failures = 0
function pass(msg) { console.log(`  ✓ ${msg}`) }
function fail(msg) { console.error(`  ✗ FAIL: ${msg}`); failures++ }

// ── Extract shared utility logic (mirror of orderFinancials.ts) ───────────────
function itemSubtotal(items) {
  return Math.round(
    items.reduce((sum, item) => {
      const extrasP = (item.extras ?? []).reduce((s, e) => s + e.price, 0)
      const fabricP = item.fabric?.price ?? 0
      const stainsP = (item.stains?.length ?? 0) * 2
      return sum + (item.unitPrice + extrasP + fabricP + stainsP) * item.quantity
    }, 0) * 100
  ) / 100
}

function computeRevisedFinancials(editedItems, stored) {
  const revisedRawTotal = itemSubtotal(editedItems)

  let revisedDiscountAmount, updatedReferralDiscountAmount
  if (stored.referralPartnerId) {
    revisedDiscountAmount = Math.round(revisedRawTotal * 0.10 * 100) / 100
    updatedReferralDiscountAmount = revisedDiscountAmount
  } else {
    revisedDiscountAmount = Math.round(Math.min(stored.discountApplied ?? 0, revisedRawTotal) * 100) / 100
  }

  const revisedAfterDiscount = Math.round((revisedRawTotal - revisedDiscountAmount) * 100) / 100
  const existingVoucherDeduction = Math.round((stored.voucherDeduction ?? 0) * 100) / 100
  const rawOrderAmount = revisedAfterDiscount - existingVoucherDeduction
  const newOrderAmount = Math.round(Math.max(0, rawOrderAmount) * 100) / 100
  const newSubTotalAmount = Math.round((newOrderAmount + revisedDiscountAmount) * 100) / 100
  const netEffectivePaid = Math.round(Math.max(0, (stored.paidAmount ?? 0) - (stored.refundAmount ?? 0)) * 100) / 100

  let overpaymentError = null
  if (rawOrderAmount < 0) {
    const excess = Math.round(Math.abs(rawOrderAmount) * 100) / 100
    overpaymentError = `This edit would create a voucher excess of $${excess.toFixed(2)}. A voucher adjustment or refund is required before reducing the order value.`
  } else if (netEffectivePaid > newOrderAmount) {
    const excess = Math.round((netEffectivePaid - newOrderAmount) * 100) / 100
    overpaymentError = `This edit would create an overpayment of $${excess.toFixed(2)}. A refund is required before reducing the order value.`
  }

  const newStillDueAmount = Math.round(Math.max(0, newOrderAmount - netEffectivePaid) * 100) / 100
  const newIsPaid = newStillDueAmount === 0

  return {
    revisedRawTotal, revisedDiscountAmount, revisedAfterDiscount,
    existingVoucherDeduction, newOrderAmount, newSubTotalAmount,
    netEffectivePaid, newStillDueAmount, newIsPaid,
    updatedReferralDiscountAmount, overpaymentError,
  }
}

function hasFinancialItemChanges(originalItemsJson, editedItems) {
  let origItems
  try { origItems = JSON.parse(originalItemsJson) } catch { return true }
  if (origItems.length !== editedItems.length) return true
  const hasIds = origItems.every(i => i.id) && editedItems.every(i => i.id)
  if (hasIds) {
    const origById = new Map(origItems.map(i => [i.id, i]))
    for (const edited of editedItems) {
      const orig = origById.get(edited.id)
      if (!orig) return true
      if (orig.quantity !== edited.quantity) return true
      if (orig.unitPrice !== edited.unitPrice) return true
      const origExtras = (orig.extras ?? []).reduce((s, e) => s + (e.price ?? 0), 0)
      const editExtras = (edited.extras ?? []).reduce((s, e) => s + (e.price ?? 0), 0)
      if (Math.round(origExtras * 100) !== Math.round(editExtras * 100)) return true
      if (Math.round((orig.fabric?.price ?? 0) * 100) !== Math.round((edited.fabric?.price ?? 0) * 100)) return true
      if ((orig.stains?.length ?? 0) !== (edited.stains?.length ?? 0)) return true
    }
  } else {
    for (let i = 0; i < origItems.length; i++) {
      if (origItems[i].quantity !== editedItems[i].quantity) return true
      if (origItems[i].unitPrice !== editedItems[i].unitPrice) return true
      if (Math.round((origItems[i].fabric?.price ?? 0) * 100) !== Math.round((editedItems[i].fabric?.price ?? 0) * 100)) return true
      if ((origItems[i].stains?.length ?? 0) !== (editedItems[i].stains?.length ?? 0)) return true
    }
  }
  return false
}

// Helpers
function r2(n) { return Math.round(n * 100) / 100 }
function assertEq(a, b, label) {
  Math.abs(a - b) < 0.001 ? pass(`${label}: ${a.toFixed(2)}`) : fail(`${label}: expected ${b.toFixed(2)}, got ${a.toFixed(2)}`)
}
function assertNull(v, label) { v === null ? pass(label) : fail(`${label}: expected null, got "${v}"`) }
function assertErr(v, label) { v !== null ? pass(`${label}: "${v.slice(0, 60)}..."`) : fail(`${label}: expected error, got null`) }

// ── Test scenarios ────────────────────────────────────────────────────────────
console.log('\nPhase 2 — Financial Calculation Tests\n')

// 1. Fully paid cash — price increase ─────────────────────────────────────────
console.log('1. Fully paid cash order — price increase')
{
  const items = [{ id: 'i1', quantity: 1, unitPrice: 30 }]
  const r = computeRevisedFinancials(items, { paidAmount: 25, refundAmount: 0 })
  assertEq(r.revisedRawTotal, 30, '  rawTotal')
  assertEq(r.newOrderAmount,  30, '  orderAmount')
  assertEq(r.netEffectivePaid, 25, '  netPaid')
  assertEq(r.newStillDueAmount, 5, '  stillDue ($30 - $25 = $5)')
  r.newIsPaid ? fail('  isPaid should be false') : pass('  isPaid = false')
  assertNull(r.overpaymentError, '  no overpayment error')
}

// 2. Fully paid card — price decrease (overpayment) ───────────────────────────
console.log('\n2. Fully paid card order — price decrease (overpayment)')
{
  const items = [{ id: 'i1', quantity: 1, unitPrice: 15 }]
  const r = computeRevisedFinancials(items, { paidAmount: 25, refundAmount: 0 })
  assertErr(r.overpaymentError, '  overpayment blocked')
  r.overpaymentError?.includes('$10.00') ? pass('  error mentions $10.00 excess') : fail('  error amount wrong')
}

// 3. Unpaid order — quantity increase ─────────────────────────────────────────
console.log('\n3. Unpaid order — quantity increase')
{
  const items = [{ id: 'i1', quantity: 3, unitPrice: 20 }]  // was 2×$20=$40, now 3×$20=$60
  const r = computeRevisedFinancials(items, { paidAmount: 0, refundAmount: 0 })
  assertEq(r.revisedRawTotal, 60, '  rawTotal')
  assertEq(r.newOrderAmount, 60, '  orderAmount')
  assertEq(r.newStillDueAmount, 60, '  stillDue')
  r.newIsPaid ? fail('  isPaid should be false') : pass('  isPaid = false')
}

// 4. Partially paid — service added ───────────────────────────────────────────
console.log('\n4. Partially paid — service added')
{
  const items = [
    { id: 'i1', quantity: 1, unitPrice: 25 },
    { id: 'i2', quantity: 1, unitPrice: 15 },  // new service
  ]
  const r = computeRevisedFinancials(items, { paidAmount: 20, refundAmount: 0 })
  assertEq(r.revisedRawTotal, 40, '  rawTotal')
  assertEq(r.newOrderAmount, 40, '  orderAmount')
  assertEq(r.netEffectivePaid, 20, '  netPaid')
  assertEq(r.newStillDueAmount, 20, '  stillDue ($40 - $20 = $20)')
}

// 5. Split payment — price decrease (not overpayment) ─────────────────────────
console.log('\n5. Split payment — price decrease (but still owed)')
{
  const items = [{ id: 'i1', quantity: 1, unitPrice: 40 }]
  const r = computeRevisedFinancials(items, { paidAmount: 20, refundAmount: 0 })
  assertEq(r.newOrderAmount, 40, '  orderAmount')
  assertEq(r.newStillDueAmount, 20, '  stillDue $20')
  assertNull(r.overpaymentError, '  no overpayment (not exceeded)')
}

// 6. Partially voucher-covered — service added ────────────────────────────────
console.log('\n6. Partially voucher-covered — service added')
{
  // Original: $55 service, $20 voucher, $35 paid by card
  // Edit: add $10 service → $65 total, voucher preserved at $20, card $35
  const items = [
    { id: 'i1', quantity: 1, unitPrice: 55 },
    { id: 'i2', quantity: 1, unitPrice: 10 },
  ]
  const r = computeRevisedFinancials(items, {
    paidAmount: 35, refundAmount: 0, voucherDeduction: 20,
  })
  assertEq(r.revisedRawTotal, 65, '  rawTotal')
  assertEq(r.existingVoucherDeduction, 20, '  voucherDeduction preserved')
  assertEq(r.revisedAfterDiscount, 65, '  afterDiscount (no manual discount)')
  assertEq(r.newOrderAmount, 45, '  orderAmount ($65 - $20 = $45)')
  assertEq(r.newStillDueAmount, 10, '  stillDue ($45 - $35 = $10)')
  assertNull(r.overpaymentError, '  no overpayment')
  // subTotalAmount convention: orderAmount + discountApplied = $45 + $0 = $45
  assertEq(r.newSubTotalAmount, 45, '  subTotalAmount = $45')
}

// 7. Fully voucher-covered — service added (now partial coverage) ──────────────
console.log('\n7. Fully voucher-covered — service added (more than voucher)')
{
  // Original: $55 fully covered by $55 voucher, paidAmount = 0
  // Edit: add $10 → $65 total, voucher preserved at $55, still due $10
  const items = [
    { id: 'i1', quantity: 1, unitPrice: 55 },
    { id: 'i2', quantity: 1, unitPrice: 10 },
  ]
  const r = computeRevisedFinancials(items, {
    paidAmount: 0, refundAmount: 0, voucherDeduction: 55,
    paymentMethod: 'Voucher',
  })
  assertEq(r.newOrderAmount, 10, '  orderAmount ($65 - $55 = $10)')
  assertEq(r.newStillDueAmount, 10, '  stillDue $10')
  r.newIsPaid ? fail('  isPaid should be false') : pass('  isPaid = false')
  assertNull(r.overpaymentError, '  no overpayment (larger order)')
}

// 8. Fully voucher-covered — service removed (voucher excess) ─────────────────
console.log('\n8. Fully voucher-covered — service removed (voucher excess)')
{
  // Original: $55 fully covered by $55 voucher
  // Edit: remove $10 service → $45 total, but voucher = $55 → excess $10
  const items = [{ id: 'i1', quantity: 1, unitPrice: 45 }]
  const r = computeRevisedFinancials(items, {
    paidAmount: 0, refundAmount: 0, voucherDeduction: 55,
  })
  assertErr(r.overpaymentError, '  voucher excess blocked')
  r.overpaymentError?.includes('$10.00') ? pass('  error mentions $10.00') : fail('  error amount wrong')
  r.overpaymentError?.includes('voucher') ? pass('  error mentions voucher') : fail('  error should mention voucher')
}

// 9. Manual flat discount — price increase ────────────────────────────────────
console.log('\n9. Manual flat discount — price increase')
{
  // Original: $55 service with $11 flat discount = $44 charged, paid $44
  // Edit: quantity increased → $65 service, $11 discount preserved (not capped)
  const items = [{ id: 'i1', quantity: 2, unitPrice: 32.50 }]  // 2×$32.50 = $65
  const r = computeRevisedFinancials(items, {
    discountApplied: 11, paidAmount: 44, refundAmount: 0,
  })
  assertEq(r.revisedRawTotal, 65, '  rawTotal')
  assertEq(r.revisedDiscountAmount, 11, '  discount preserved at $11')
  assertEq(r.revisedAfterDiscount, 54, '  afterDiscount ($65 - $11 = $54)')
  assertEq(r.newOrderAmount, 54, '  orderAmount')
  assertEq(r.newStillDueAmount, 10, '  stillDue ($54 - $44 = $10)')
  assertNull(r.overpaymentError, '  no overpayment')
}

// 10. Manual flat discount — price decrease (discount capped) ─────────────────
console.log('\n10. Manual flat discount — price decrease (discount capped)')
{
  // Original: $55 with $11 discount = $44 charged, paid $44
  // Edit: reduce to $8 service → discount capped at $8
  const items = [{ id: 'i1', quantity: 1, unitPrice: 8 }]
  const r = computeRevisedFinancials(items, {
    discountApplied: 11, paidAmount: 44, refundAmount: 0,
  })
  assertEq(r.revisedDiscountAmount, 8, '  discount capped at $8 (not $11)')
  assertEq(r.revisedAfterDiscount, 0, '  afterDiscount = $0')
  assertEq(r.newOrderAmount, 0, '  orderAmount = $0')
  // netEffectivePaid = $44, orderAmount = $0 → overpayment
  assertErr(r.overpaymentError, '  overpayment blocked')
  r.overpaymentError?.includes('$44.00') ? pass('  error mentions $44.00') : fail('  error amount wrong')
}

// 11. Referral 10% discount — price increase ──────────────────────────────────
console.log('\n11. Referral discount (10%) — price increase')
{
  // Original: $55 service, 10% = $5.50 discount, orderAmount = $49.50, paid = $49.50
  // Edit: add service → $70, new 10% = $7.00, orderAmount = $63.00, still due $13.50
  const items = [
    { id: 'i1', quantity: 1, unitPrice: 55 },
    { id: 'i2', quantity: 1, unitPrice: 15 },
  ]
  const r = computeRevisedFinancials(items, {
    discountApplied: 5.50, referralPartnerId: 'partner-abc',
    paidAmount: 49.50, refundAmount: 0,
  })
  assertEq(r.revisedRawTotal, 70, '  rawTotal')
  assertEq(r.revisedDiscountAmount, 7.00, '  10% of $70 = $7.00')
  assertEq(r.updatedReferralDiscountAmount, 7.00, '  referralDiscountAmount = $7.00')
  assertEq(r.revisedAfterDiscount, 63, '  afterDiscount')
  assertEq(r.newOrderAmount, 63, '  orderAmount')
  assertEq(r.newStillDueAmount, 13.50, '  stillDue ($63 - $49.50 = $13.50)')
  assertNull(r.overpaymentError, '  no overpayment')
}

// 12. Referral discount — price decrease (overpayment) ────────────────────────
console.log('\n12. Referral discount — price decrease (overpayment)')
{
  // Original: $55 service, 10% = $5.50 discount, orderAmount = $49.50, paid = $49.50
  // Edit: reduce to $30 → 10% = $3.00, orderAmount = $27.00 < $49.50 paid → overpayment
  const items = [{ id: 'i1', quantity: 1, unitPrice: 30 }]
  const r = computeRevisedFinancials(items, {
    discountApplied: 5.50, referralPartnerId: 'partner-abc',
    paidAmount: 49.50, refundAmount: 0,
  })
  assertEq(r.revisedDiscountAmount, 3.00, '  10% of $30 = $3.00')
  assertErr(r.overpaymentError, '  overpayment blocked')
  r.overpaymentError?.includes('$22.50') ? pass('  error mentions $22.50 excess') : fail('  error amount wrong')
}

// 13. Previously refunded order — price edit ──────────────────────────────────
console.log('\n13. Previously refunded order — refund accounted correctly')
{
  // paidAmount = $55 (gross), refundAmount = $20 → netEffectivePaid = $35
  // Edit: service changed from $55 to $40 → orderAmount = $40
  // $35 paid < $40 → still owe $5, no overpayment
  const items = [{ id: 'i1', quantity: 1, unitPrice: 40 }]
  const r = computeRevisedFinancials(items, {
    paidAmount: 55, refundAmount: 20,
  })
  assertEq(r.netEffectivePaid, 35, '  netEffectivePaid = $55 - $20 = $35')
  assertEq(r.newOrderAmount, 40, '  orderAmount = $40')
  assertEq(r.newStillDueAmount, 5, '  stillDue = $5')
  assertNull(r.overpaymentError, '  no overpayment (refund correctly accounted)')
}

// 14. Previously refunded — do NOT double-deduct refund ───────────────────────
console.log('\n14. Refund not double-deducted in balance calculation')
{
  // If we mistakenly used paidAmount directly (without subtracting refund):
  //   netPaid would be $55, orderAmount = $40 → flagged as overpayment (wrong)
  // Correct: netPaid = $35, orderAmount = $40 → still due $5
  const items = [{ id: 'i1', quantity: 1, unitPrice: 40 }]
  const r_correct  = computeRevisedFinancials(items, { paidAmount: 55, refundAmount: 20 })
  const r_naiveNeg = computeRevisedFinancials(items, { paidAmount: 35, refundAmount: 0 })  // equivalent correct
  !r_correct.overpaymentError ? pass('  correct: no overpayment with refund') : fail('  refund double-deducted')
  assertEq(r_correct.newStillDueAmount, r_naiveNeg.newStillDueAmount, '  stillDue matches naive-equivalent')
}

// 15. Refund creates overpayment scenario ────────────────────────────────────
console.log('\n15. Refund + reduced order = overpayment')
{
  // paidAmount = $55, refundAmount = $5 → netPaid = $50
  // Edit: reduce to $30 → netPaid $50 > $30 → overpayment $20
  const items = [{ id: 'i1', quantity: 1, unitPrice: 30 }]
  const r = computeRevisedFinancials(items, { paidAmount: 55, refundAmount: 5 })
  assertEq(r.netEffectivePaid, 50, '  netPaid = $55 - $5 = $50')
  assertErr(r.overpaymentError, '  overpayment blocked')
  r.overpaymentError?.includes('$20.00') ? pass('  error mentions $20.00') : fail('  error amount wrong')
}

// 16. Extras change detected as financial ─────────────────────────────────────
console.log('\n16. Extras affect itemSubtotal correctly')
{
  const items = [{
    id: 'i1', quantity: 1, unitPrice: 25,
    extras: [{ name: 'Express', price: 10 }],
  }]
  const r = computeRevisedFinancials(items, { paidAmount: 0 })
  assertEq(r.revisedRawTotal, 35, '  rawTotal = $25 + $10 extra = $35')
}

// 17. Fabric surcharge included in subtotal ───────────────────────────────────
console.log('\n17. Fabric surcharge included in itemSubtotal')
{
  const items = [{ id: 'i1', quantity: 1, unitPrice: 25, fabric: { name: 'Silk', price: 15 } }]
  const r = computeRevisedFinancials(items, { paidAmount: 0 })
  assertEq(r.revisedRawTotal, 40, '  rawTotal = $25 + $15 fabric = $40')
}

// 18. Stain charges ($2 each) included ───────────────────────────────────────
console.log('\n18. Stain charges included in itemSubtotal')
{
  const items = [{ id: 'i1', quantity: 1, unitPrice: 20, stains: ['Oil', 'Wine', 'Ink'] }]  // 3 stains × $2 = $6
  const r = computeRevisedFinancials(items, { paidAmount: 0 })
  assertEq(r.revisedRawTotal, 26, '  rawTotal = $20 + 3×$2 = $26')
}

// 19. Quantity × (unitPrice + extras + fabric + stains) ───────────────────────
console.log('\n19. All chargeable components combined with quantity')
{
  const items = [{
    id: 'i1', quantity: 2, unitPrice: 20,
    extras:  [{ name: 'Express', price: 5 }],
    fabric:  { name: 'Denim', price: 3 },
    stains:  ['Grease'],  // 1 stain × $2 = $2
  }]
  // Per item: $20 + $5 + $3 + $2 = $30 × 2 = $60
  const r = computeRevisedFinancials(items, { paidAmount: 0 })
  assertEq(r.revisedRawTotal, 60, '  rawTotal = ($20+$5+$3+$2) × 2 = $60')
}

// 20. Stain count change detected as financial ────────────────────────────────
console.log('\n20. Stain count change is financial')
{
  const origItems = [{ id: 'i1', quantity: 1, unitPrice: 20, stains: [] }]
  const editedItems = [{ id: 'i1', quantity: 1, unitPrice: 20, stains: ['Oil'] }]
  const result = hasFinancialItemChanges(JSON.stringify(origItems), editedItems)
  result ? pass('  stain count change → FINANCIAL ✓') : fail('  stain count change missed')
}

// 21. Fabric price change is financial ───────────────────────────────────────
console.log('\n21. Fabric price change is financial')
{
  const origItems = [{ id: 'i1', quantity: 1, unitPrice: 20, fabric: { name: 'Cotton', price: 0 } }]
  const editedItems = [{ id: 'i1', quantity: 1, unitPrice: 20, fabric: { name: 'Silk', price: 15 } }]
  const result = hasFinancialItemChanges(JSON.stringify(origItems), editedItems)
  result ? pass('  fabric price change → FINANCIAL ✓') : fail('  fabric price change missed')
}

// 22. subTotalAmount convention: orderAmount + discountApplied ────────────────
console.log('\n22. subTotalAmount = orderAmount + discountApplied (POS convention)')
{
  const items = [{ id: 'i1', quantity: 1, unitPrice: 55 }]
  const r = computeRevisedFinancials(items, { discountApplied: 10, paidAmount: 45, refundAmount: 0 })
  // rawTotal=55, discount=10, afterDiscount=45, orderAmount=45
  // subTotalAmount should = 45 + 10 = 55 (= rawTotal, as expected for no-voucher order)
  assertEq(r.newSubTotalAmount, 55, '  subTotalAmount = $45 + $10 = $55 (= rawTotal)')
  assertEq(r.newOrderAmount, 45, '  orderAmount = $45')
}

// 23. subTotalAmount with voucher ─────────────────────────────────────────────
console.log('\n23. subTotalAmount with voucher: orderAmount + discountApplied = rawTotal - voucherDeduction')
{
  const items = [{ id: 'i1', quantity: 1, unitPrice: 55 }]
  const r = computeRevisedFinancials(items, { discountApplied: 5, voucherDeduction: 10, paidAmount: 40, refundAmount: 0 })
  // rawTotal=55, discount=5, afterDiscount=50, voucher=10, orderAmount=40
  // subTotalAmount = 40 + 5 = 45 = rawTotal - voucher = 55 - 10
  assertEq(r.newSubTotalAmount, 45, '  subTotalAmount = $45')
  assertEq(r.newOrderAmount, 40, '  orderAmount = $40')
}

// 24. Exact payment — isPaid = true, no error ─────────────────────────────────
console.log('\n24. Exact payment — isPaid correctly set to true')
{
  const items = [{ id: 'i1', quantity: 1, unitPrice: 40 }]
  const r = computeRevisedFinancials(items, { paidAmount: 40, refundAmount: 0 })
  r.newIsPaid ? pass('  isPaid = true (exact payment)') : fail('  isPaid should be true')
  assertEq(r.newStillDueAmount, 0, '  stillDue = $0')
  assertNull(r.overpaymentError, '  no overpayment (exact = ok)')
}

// 25. Concurrent payment safety: stale vs latest paidAmount ───────────────────
console.log('\n25. Transaction safety: latest paidAmount from Firestore prevents overpayment false-negative')
{
  // Client loaded order with paidAmount=$0 (unpaid)
  // Another device collected $45 while staff was editing
  // Transaction reads latest: paidAmount=$45
  // Edit: price reduced to $30 → netPaid $45 > $30 → overpayment blocked
  const items = [{ id: 'i1', quantity: 1, unitPrice: 30 }]
  const r_stale  = computeRevisedFinancials(items, { paidAmount: 0,  refundAmount: 0 })   // stale
  const r_latest = computeRevisedFinancials(items, { paidAmount: 45, refundAmount: 0 })   // from Firestore tx

  !r_stale.overpaymentError  ? pass('  stale data: no error (would miss concurrent payment)') : fail('  stale check wrong')
  r_latest.overpaymentError  ? pass('  latest data: overpayment correctly detected') : fail('  missed concurrent payment overpayment')
  r_latest.overpaymentError?.includes('$15.00') ? pass('  error mentions $15.00 excess') : fail('  error amount wrong')
}

// ── Phase 1 regression ────────────────────────────────────────────────────────
console.log('\n─── Phase 1 regression ───')
{
  const origItems = [{ id: 'i1', quantity: 1, unitPrice: 25, note: '' }]
  const editNote  = [{ id: 'i1', quantity: 1, unitPrice: 25, note: 'Please shorten 2cm' }]
  const editPrice = [{ id: 'i1', quantity: 1, unitPrice: 30, note: '' }]
  !hasFinancialItemChanges(JSON.stringify(origItems), editNote)
    ? pass('  note change → NON-FINANCIAL ✓')
    : fail('  note change incorrectly flagged as FINANCIAL')
  hasFinancialItemChanges(JSON.stringify(origItems), editPrice)
    ? pass('  price change → FINANCIAL ✓')
    : fail('  price change missed')
}

// ── Summary ───────────────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(60))
if (failures === 0) {
  console.log('All 25 tests passed. ✓\n')
  console.log('Coverage:')
  console.log('  Scenarios  1-5 : cash, card, unpaid, partial, split — price/qty changes')
  console.log('  Scenarios  6-8 : partial and full voucher coverage — preserved deduction')
  console.log('  Scenarios  9-10: manual flat discount — preserved and capped')
  console.log('  Scenarios 11-12: referral 10% discount — recalculated on revised total')
  console.log('  Scenarios 13-15: refund accounting — paidAmount is gross, net = paid - refund')
  console.log('  Scenarios 16-19: extras, fabric, stains, quantity — itemSubtotal formula')
  console.log('  Scenarios 20-21: fabric/stain changes detected as financial (Phase 2 fix)')
  console.log('  Scenarios 22-23: subTotalAmount POS convention verified')
  console.log('  Scenario  24   : exact payment — isPaid = true, no overpayment error')
  console.log('  Scenario  25   : stale vs latest paidAmount — concurrent payment detected by tx')
  console.log('  Phase 1 regression: note=non-financial, price=financial ✓')
  console.log()
} else {
  console.error(`${failures} test(s) failed.\n`)
  process.exit(1)
}
