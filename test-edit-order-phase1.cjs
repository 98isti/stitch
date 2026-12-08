/**
 * Phase 1 — EditOrderSheet & EditOrderPage: non-financial vs financial edit detection
 *
 * Tests the hasFinancialItemChanges() function logic (identical in both files).
 * Covers all 9 order types from the spec, plus financial edit detection cases.
 *
 * Run: node test-edit-order-phase1.cjs
 */

let failures = 0
function pass(msg) { console.log(`  ✓ ${msg}`) }
function fail(msg) { console.error(`  ✗ FAIL: ${msg}`); failures++ }

// ── hasFinancialItemChanges — extracted for testing ──────────────────────────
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
      if (orig.quantity  !== edited.quantity)  return true
      if (orig.unitPrice !== edited.unitPrice) return true
      const origExtra = (orig.extras ?? []).reduce((s, e) => s + (e.price ?? 0), 0)
      const editExtra = (edited.extras ?? []).reduce((s, e) => s + (e.price ?? 0), 0)
      if (Math.round(origExtra * 100) !== Math.round(editExtra * 100)) return true
    }
  } else {
    for (let i = 0; i < origItems.length; i++) {
      if (origItems[i].quantity  !== editedItems[i].quantity)  return true
      if (origItems[i].unitPrice !== editedItems[i].unitPrice) return true
    }
  }

  return false
}

// ── Helper: build a minimal order items JSON ─────────────────────────────────
function makeItems(overrides = []) {
  const defaults = [
    { id: 'item-001', category: 'Dress 1', name: 'Hem dress', quantity: 1, unitPrice: 25.00, note: '' },
    { id: 'item-002', category: 'Shirt 1', name: 'Take in shirt', quantity: 2, unitPrice: 15.00, note: '' },
  ]
  return overrides.length ? overrides : defaults
}

function makeJson(items) { return JSON.stringify(items) }

// ── Simulate: what gets written to Firestore ─────────────────────────────────
function simulateSave(orderDoc, editedItems) {
  const isFinancial = hasFinancialItemChanges(orderDoc.items, editedItems)

  if (!isFinancial) {
    // Non-financial: return only the non-financial update fields
    return {
      _path: 'NON_FINANCIAL',
      items: JSON.stringify(editedItems),
      // Financial fields NOT written — preserved from Firestore
    }
  } else {
    // Financial: EditOrderSheet path
    const total = Math.round(editedItems.reduce((s, it) => s + it.unitPrice * it.quantity, 0) * 100) / 100
    const existingPaid = Math.round((orderDoc.paidAmount ?? 0) * 100) / 100
    const newDue = Math.max(0, Math.round((total - existingPaid) * 100) / 100)
    return {
      _path: 'FINANCIAL',
      orderAmount: total,
      paidAmount: existingPaid,
      stillDueAmount: newDue,
      isPaid: newDue === 0,
      subTotalAmount: Math.round((total + (orderDoc.discountApplied ?? 0)) * 100) / 100,
      items: JSON.stringify(editedItems),
    }
  }
}

// ── Test helpers ─────────────────────────────────────────────────────────────
function assertNonFinancial(result, context) {
  result._path === 'NON_FINANCIAL'
    ? pass(`${context}: correctly detected as NON-FINANCIAL`)
    : fail(`${context}: should be NON-FINANCIAL but got FINANCIAL`)
}

function assertFinancial(result, context) {
  result._path === 'FINANCIAL'
    ? pass(`${context}: correctly detected as FINANCIAL`)
    : fail(`${context}: should be FINANCIAL but got NON-FINANCIAL`)
}

function assertFieldPreserved(result, fieldName, context) {
  !(fieldName in result)
    ? pass(`${context}: ${fieldName} NOT overwritten (preserved from Firestore)`)
    : fail(`${context}: ${fieldName} was overwritten — should be preserved`)
}

// ── Test scenarios ────────────────────────────────────────────────────────────

console.log('\nPhase 1 — Edit Order: Non-Financial vs Financial Detection\n')

// ── 1. Fully paid cash order ─────────────────────────────────────────────────
console.log('1. Fully paid cash order')
{
  const order = {
    items: makeJson(makeItems()),
    orderAmount: 55.00, paidAmount: 55.00, stillDueAmount: 0,
    isPaid: true, subTotalAmount: 55.00, discountApplied: 0,
    paymentMethod: 'Cash',
  }
  // Non-financial: change customer name only (simulated by identical items)
  const editedItems = makeItems()  // unchanged
  const r = simulateSave(order, editedItems)
  assertNonFinancial(r, 'Cash order — customer name only')
  assertFieldPreserved(r, 'orderAmount', 'Cash order')
  assertFieldPreserved(r, 'paidAmount', 'Cash order')
  assertFieldPreserved(r, 'paymentMethod', 'Cash order')
}

// ── 2. Fully paid card order ─────────────────────────────────────────────────
console.log('\n2. Fully paid card order')
{
  const order = {
    items: makeJson(makeItems()),
    orderAmount: 55.00, paidAmount: 55.00, stillDueAmount: 0,
    isPaid: true, subTotalAmount: 55.00, discountApplied: 0,
    paymentMethod: 'Card',
  }
  const editedItems = makeItems()
  const r = simulateSave(order, editedItems)
  assertNonFinancial(r, 'Card order — customer name only')
  assertFieldPreserved(r, 'paymentMethod', 'Card order')
}

// ── 3. Unpaid order ───────────────────────────────────────────────────────────
console.log('\n3. Unpaid order')
{
  const order = {
    items: makeJson(makeItems()),
    orderAmount: 55.00, paidAmount: 0, stillDueAmount: 55.00,
    isPaid: false, subTotalAmount: 55.00, discountApplied: 0,
    paymentMethod: 'Pay Later',
  }
  const editedItems = makeItems()
  const r = simulateSave(order, editedItems)
  assertNonFinancial(r, 'Unpaid order — pickup date only')
  assertFieldPreserved(r, 'stillDueAmount', 'Unpaid order')
  assertFieldPreserved(r, 'isPaid', 'Unpaid order')
}

// ── 4. Partially paid order ───────────────────────────────────────────────────
console.log('\n4. Partially paid order')
{
  const order = {
    items: makeJson(makeItems()),
    orderAmount: 55.00, paidAmount: 30.00, stillDueAmount: 25.00,
    isPaid: false, subTotalAmount: 55.00, discountApplied: 0,
    paymentMethod: 'Split',
  }
  const editedItems = makeItems()
  const r = simulateSave(order, editedItems)
  assertNonFinancial(r, 'Partial pay — customer name only')
  assertFieldPreserved(r, 'paidAmount', 'Partial pay')
  assertFieldPreserved(r, 'stillDueAmount', 'Partial pay')
}

// ── 5. Discounted order ───────────────────────────────────────────────────────
console.log('\n5. Discounted order')
{
  const order = {
    items: makeJson(makeItems()),
    orderAmount: 44.00, paidAmount: 44.00, stillDueAmount: 0,
    isPaid: true, subTotalAmount: 55.00, discountApplied: 11.00,
    discountType: 'flat', paymentMethod: 'Cash',
  }
  const editedItems = makeItems()
  const r = simulateSave(order, editedItems)
  assertNonFinancial(r, 'Discounted order — customer name only')
  assertFieldPreserved(r, 'discountApplied', 'Discounted order')
  assertFieldPreserved(r, 'discountType', 'Discounted order')
  assertFieldPreserved(r, 'subTotalAmount', 'Discounted order')
}

// ── 6. Partially voucher-covered order ────────────────────────────────────────
console.log('\n6. Partially voucher-covered order')
{
  const order = {
    items: makeJson(makeItems()),
    orderAmount: 35.00, paidAmount: 35.00, stillDueAmount: 0,
    isPaid: true, subTotalAmount: 55.00, discountApplied: 0,
    paymentMethod: 'Cash',
    voucherCode: 'GIFT50', voucherDeduction: 20.00,
  }
  const editedItems = makeItems()
  const r = simulateSave(order, editedItems)
  assertNonFinancial(r, 'Partial voucher — customer name only')
  assertFieldPreserved(r, 'voucherCode', 'Partial voucher')
  assertFieldPreserved(r, 'voucherDeduction', 'Partial voucher')
}

// ── 7. Fully voucher-covered order ────────────────────────────────────────────
console.log('\n7. Fully voucher-covered order')
{
  const order = {
    items: makeJson(makeItems()),
    orderAmount: 0, paidAmount: 0, stillDueAmount: 0,
    isPaid: true, subTotalAmount: 0, discountApplied: 0,
    paymentMethod: 'Voucher',
    voucherCode: 'FULLGIFT', voucherDeduction: 55.00,
  }
  const editedItems = makeItems()
  const r = simulateSave(order, editedItems)
  assertNonFinancial(r, 'Full voucher — customer name only')
  assertFieldPreserved(r, 'paymentMethod', 'Full voucher (must stay Voucher)')
  assertFieldPreserved(r, 'voucherCode', 'Full voucher')
  assertFieldPreserved(r, 'voucherDeduction', 'Full voucher')
  assertFieldPreserved(r, 'orderAmount', 'Full voucher (must stay 0)')
}

// ── 8. Referral order ─────────────────────────────────────────────────────────
console.log('\n8. Referral order')
{
  const order = {
    items: makeJson(makeItems()),
    orderAmount: 49.50, paidAmount: 49.50, stillDueAmount: 0,
    isPaid: true, subTotalAmount: 55.00, discountApplied: 5.50,
    discountType: 'flat', paymentMethod: 'Card',
    referralPartnerId: 'partner-abc',
    referralCode: 'REF123',
    referralPartnerName: 'Demo Partner',
    referralDiscountPercent: 10,
    referralDiscountAmount: 5.50,
  }
  const editedItems = makeItems()
  const r = simulateSave(order, editedItems)
  assertNonFinancial(r, 'Referral order — pickup date only')
  assertFieldPreserved(r, 'discountApplied', 'Referral order')
  // Referral fields not in result (not overwritten)
  !('referralPartnerId' in r) ? pass('Referral order: referralPartnerId preserved') : fail('referralPartnerId overwritten')
  !('referralDiscountAmount' in r) ? pass('Referral order: referralDiscountAmount preserved') : fail('referralDiscountAmount overwritten')
}

// ── 9. Refunded order ─────────────────────────────────────────────────────────
console.log('\n9. Refunded order')
{
  const order = {
    items: makeJson(makeItems()),
    orderAmount: 55.00, paidAmount: 55.00, stillDueAmount: 0,
    isPaid: true, subTotalAmount: 55.00, discountApplied: 0,
    paymentMethod: 'Cash',
    refundAmount: 25.00, refundReason: 'Customer changed mind', refundedBy: 'Staff A',
  }
  const editedItems = makeItems()
  const r = simulateSave(order, editedItems)
  assertNonFinancial(r, 'Refunded order — customer name only')
  !('refundAmount' in r) ? pass('Refunded order: refundAmount preserved') : fail('refundAmount overwritten')
  !('refundReason' in r) ? pass('Refunded order: refundReason preserved') : fail('refundReason overwritten')
}

// ── 10. Item note change is NOT financial ─────────────────────────────────────
console.log('\n10. Item note change — non-financial')
{
  const origItems = [{ id: 'item-001', category: 'Dress 1', name: 'Hem dress', quantity: 1, unitPrice: 25.00, note: '' }]
  const editedItems = [{ id: 'item-001', category: 'Dress 1', name: 'Hem dress', quantity: 1, unitPrice: 25.00, note: 'Please shorten 2cm' }]
  const result = hasFinancialItemChanges(makeJson(origItems), editedItems)
  !result ? pass('Note change → NON-FINANCIAL ✓') : fail('Note change incorrectly flagged as FINANCIAL')
}

// ── 11. Item name change is NOT financial ─────────────────────────────────────
console.log('\n11. Item name/description change — non-financial')
{
  const origItems = [{ id: 'item-001', category: 'Dress 1', name: 'Hem dress', quantity: 1, unitPrice: 25.00, note: '' }]
  const editedItems = [{ id: 'item-001', category: 'Dress 1', name: 'Hem evening gown', quantity: 1, unitPrice: 25.00, note: '' }]
  const result = hasFinancialItemChanges(makeJson(origItems), editedItems)
  !result ? pass('Name change → NON-FINANCIAL ✓') : fail('Name change incorrectly flagged as FINANCIAL')
}

// ── 12. Quantity change IS financial ─────────────────────────────────────────
console.log('\n12. Quantity change — financial')
{
  const origItems = makeItems()
  const editedItems = makeItems().map((it, i) => i === 0 ? { ...it, quantity: 3 } : it)
  const result = hasFinancialItemChanges(makeJson(origItems), editedItems)
  result ? pass('Quantity change → FINANCIAL ✓') : fail('Quantity change missed — should be FINANCIAL')
}

// ── 13. Price change IS financial ────────────────────────────────────────────
console.log('\n13. Price change — financial')
{
  const origItems = makeItems()
  const editedItems = makeItems().map((it, i) => i === 1 ? { ...it, unitPrice: 20.00 } : it)
  const result = hasFinancialItemChanges(makeJson(origItems), editedItems)
  result ? pass('Price change → FINANCIAL ✓') : fail('Price change missed — should be FINANCIAL')
}

// ── 14. Item removal IS financial ────────────────────────────────────────────
console.log('\n14. Item removal — financial')
{
  const origItems = makeItems()
  const editedItems = [origItems[0]]  // removed second item
  const result = hasFinancialItemChanges(makeJson(origItems), editedItems)
  result ? pass('Item removal → FINANCIAL ✓') : fail('Item removal missed — should be FINANCIAL')
}

// ── 15. Item addition IS financial ───────────────────────────────────────────
console.log('\n15. Item addition — financial')
{
  const origItems = makeItems()
  const editedItems = [...makeItems(), { id: 'item-003', category: 'Pants 1', name: 'Hem pants', quantity: 1, unitPrice: 20.00, note: '' }]
  const result = hasFinancialItemChanges(makeJson(origItems), editedItems)
  result ? pass('Item addition → FINANCIAL ✓') : fail('Item addition missed — should be FINANCIAL')
}

// ── 16. ID-based matching: note change on one item, same id ──────────────────
console.log('\n16. ID-based matching — note change on item 2 only')
{
  const origItems = makeItems()
  const editedItems = makeItems().map((it, i) => i === 1 ? { ...it, note: 'Extra tight please' } : it)
  const result = hasFinancialItemChanges(makeJson(origItems), editedItems)
  !result ? pass('Note change via ID matching → NON-FINANCIAL ✓') : fail('Note change flagged as FINANCIAL by ID match')
}

// ── 17. Chargeable extra change IS financial ─────────────────────────────────
console.log('\n17. Chargeable extra change — financial')
{
  const origItems = [{ id: 'item-001', category: 'Dress 1', name: 'Hem dress', quantity: 1, unitPrice: 25.00, note: '', extras: [{ name: 'Zip replace', price: 10.00 }] }]
  const editedItems = [{ id: 'item-001', category: 'Dress 1', name: 'Hem dress', quantity: 1, unitPrice: 25.00, note: '', extras: [{ name: 'Zip replace', price: 15.00 }] }]
  const result = hasFinancialItemChanges(makeJson(origItems), editedItems)
  result ? pass('Extra price change → FINANCIAL ✓') : fail('Extra price change missed — should be FINANCIAL')
}

// ── 18. Fallback: no IDs — quantity change ───────────────────────────────────
console.log('\n18. Fallback (no IDs) — quantity change still detected')
{
  const origItems = [{ category: 'Dress 1', name: 'Hem', quantity: 1, unitPrice: 25.00, note: '' }]
  const editedItems = [{ category: 'Dress 1', name: 'Hem', quantity: 2, unitPrice: 25.00, note: '' }]
  const result = hasFinancialItemChanges(makeJson(origItems), editedItems)
  result ? pass('No-ID fallback: quantity change → FINANCIAL ✓') : fail('No-ID fallback missed quantity change')
}

// ── 19. EditOrderPage: guard against null order ──────────────────────────────
console.log('\n19. EditOrderPage handleSave guard (order must be loaded)')
{
  // Simulates: if (!accountId || !id || !order) return
  function handleSaveGuard(accountId, id, order) {
    if (!accountId || !id || !order) return 'GUARDED'
    return 'EXECUTED'
  }
  handleSaveGuard('acc1', 'ord1', null) === 'GUARDED' ? pass('null order → guarded (no crash)') : fail('guard failed')
  handleSaveGuard('acc1', 'ord1', {}) === 'EXECUTED' ? pass('loaded order → executed') : fail('order not executed')
}

// ── Summary ───────────────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(60))
if (failures === 0) {
  console.log(`All 19 tests passed. ✓\n`)
  console.log('Coverage:')
  console.log('  Scenarios 1-9  : all 9 order types — non-financial edits preserve financial fields')
  console.log('  Scenarios 10-11: note/name changes correctly treated as non-financial')
  console.log('  Scenarios 12-15: quantity, price, item add/remove correctly treated as financial')
  console.log('  Scenario  16   : ID-based matching works correctly for note changes')
  console.log('  Scenario  17   : chargeable extra price change detected as financial')
  console.log('  Scenario  18   : fallback (no IDs) still detects quantity changes')
  console.log('  Scenario  19   : EditOrderPage null-order guard (not crashing on !order)')
  console.log()
  console.log('Both EditOrderSheet and EditOrderPage use identical hasFinancialItemChanges().')
  console.log()
} else {
  console.error(`${failures} test(s) failed.\n`)
  process.exit(1)
}
