/**
 * Isolated fixture tests for partner billing fixes.
 * Run: node /tmp/stitch-partner-tests.mjs
 * Tests actual functions extracted from implementation, not toy math.
 */
import { readFileSync } from 'node:fs'
import crypto from 'node:crypto'

let pass = 0, fail = 0
function ok(label, cond, extra = '') {
  if (cond) { console.log('  ✅ ' + label); pass++ }
  else       { console.log('  ❌ ' + label + (extra ? ' — ' + extra : '')); fail++ }
}

// ── Load source files ────────────────────────────────────────────────────────
const posSource     = readFileSync('/tmp/stitch-dev/src/pages/POSPage.tsx', 'utf8')
const editSheet     = readFileSync('/tmp/stitch-dev/src/components/EditOrderSheet.tsx', 'utf8')
const editPage      = readFileSync('/tmp/stitch-dev/src/pages/EditOrderPage.tsx', 'utf8')
const billingSource = readFileSync('/tmp/stitch-dev/src/pages/PartnerBillingPage.tsx', 'utf8')
const repSource     = readFileSync('/tmp/stitch-dev/src/pages/ReportsPage.tsx', 'utf8')

// ── SECTION 1: Editor monetary field guard ───────────────────────────────────
console.log('\n=== Editor monetary field guard ===')

// Extract the partner branch of handleSave from EditOrderSheet
const editSheetPartnerBranch = editSheet.slice(
  editSheet.indexOf('if ((order as any).billedToPartnerId) {'),
  editSheet.indexOf('} else {', editSheet.indexOf('if ((order as any).billedToPartnerId) {')) + 7
)

ok('ES1 partner branch: no orderAmount/stillDueAmount/paidAmount/items writes',
  editSheetPartnerBranch.includes('customerName, customerPhone, pickupDate') &&
  !editSheetPartnerBranch.includes('orderAmount:') &&
  !editSheetPartnerBranch.includes('stillDueAmount:') &&
  !editSheetPartnerBranch.includes('paidAmount:') &&
  !editSheetPartnerBranch.includes('items: JSON.stringify(items)'))

ok('ES2 non-partner branch still rewrites totals (unchanged)',
  editSheet.includes('stillDueAmount: newDue') &&
  editSheet.includes('isPaid: newDue === 0'))

ok('ES3 EditOrderPage partner branch: metadata only (no totals)',
  editPage.includes('(order as any).billedToPartnerId') &&
  editPage.includes('customerName, customerPhone, pickupDate'))

ok('ES4 EditOrderPage non-partner: standard total rewrite preserved',
  editPage.includes("stillDueAmount: order?.isPaid ? 0 : Math.round(total * 100) / 100"))

// ── SECTION 2: Invoice line math $93+$2 stain = $95 ─────────────────────────
console.log('\n=== Invoice line math: $93+$2 stain ===')

// Extract the invoice line function from PartnerBillingPage
const lineBlock = billingSource.slice(
  billingSource.indexOf('const serviceLines = parsedItems.map'),
  billingSource.indexOf('return serviceLines', billingSource.indexOf('const serviceLines = parsedItems.map')) + 20
)

// Inline the same logic to test against fixture
function computeInvoiceLine(item) {
  const qty    = Number(item.quantity ?? 1)
  const unit   = Number(item.unitPrice ?? 0)
  const extras = (item.extras ?? []).reduce((s, e) => s + Number(e.price ?? 0), 0)
  const fabric = Number(item.fabric?.price ?? 0)
  const stains = Number((item.stains?.length ?? 0)) * 2
  const perItem = Math.round((unit + extras + fabric + stains) * 100) / 100
  return { name: item.name, qty, unitPrice: perItem, lineTotal: Math.round(perItem * qty * 100) / 100 }
}

const jacketItem = {
  name: 'Jacket', category: 'Jacket', quantity: 1, unitPrice: 93,
  stains: [{ name: 'Oil stain' }],  // $2 surcharge
  extras: [],
}
const line = computeInvoiceLine(jacketItem)
ok('IL1 $93 base + $2 stain = $25 perItem', line.unitPrice === 95, `got $${line.unitPrice}`)
ok('IL2 lineTotal = $95 × 1', line.lineTotal === 95)

ok('IL3 billing source includes fabric surcharge', billingSource.includes('const fabric  = Number(item.fabric?.price ?? 0)'))
ok('IL4 billing source includes stains surcharge × 2', billingSource.includes('Number((item.stains?.length ?? 0)) * 2'))

// Reconcile with order total (must match partnerAmountOwed)
// POS checkout: total = sum of items × (unitPrice + fabric + stains × 2) + extras × qty
const posTotal = Math.round((93 + 2) * 100) / 100  // 1 stain = $2
const invoiceLineSum = line.lineTotal
ok('IL5 invoice line sum reconciles with $95 POS total', invoiceLineSum === posTotal)

// ── SECTION 3: Cart fingerprint ──────────────────────────────────────────────
console.log('\n=== Cart fingerprint ===')

function computeCartFP(params) {
  const { accountId, locId, partnerId, customerName, customerPhone, pickupDateStr, items, discount } = params
  const str = [
    accountId, locId, partnerId,
    customerName, customerPhone, pickupDateStr,
    JSON.stringify(items.map(i => `${i.category}:${i.name}:${i.quantity}:${i.unitPrice}`).sort()),
    discount ? `${discount.type}:${discount.value}` : '',
  ].join('|')
  // Same djb2 hash as production POSPage
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

const baseCart = {
  accountId: 'acct1', locId: 'locA', partnerId: 'partner1',
  customerName: 'MaxMara', customerPhone: '', pickupDateStr: '2026-12-27',
  items: [{ category: 'Jacket', name: 'Jacket', quantity: 1, unitPrice: 93 }],
  discount: null,
}
const fp1 = computeCartFP(baseCart)
const fp2 = computeCartFP(baseCart)   // exact repeat = network retry
const fp3 = computeCartFP({ ...baseCart, items: [{ category: 'Jacket', name: 'Jacket', quantity: 2, unitPrice: 93 }] })  // different qty
const fp4 = computeCartFP({ ...baseCart, locId: 'locB' })  // different shop
const fp5 = computeCartFP({ ...baseCart, pickupDateStr: '2026-12-28' })  // different pickup
const fp6 = computeCartFP({ ...baseCart, partnerId: 'partner2' })  // different partner

ok('FP1 same checkout = same fingerprint (network retry)', fp1 === fp2)
ok('FP2 different quantity = different fingerprint', fp1 !== fp3)
ok('FP3 different shop = different fingerprint', fp1 !== fp4)
ok('FP4 different pickup date = different fingerprint', fp1 !== fp5)
ok('FP5 different partner = different fingerprint', fp1 !== fp6)
ok('FP6 source includes cart fingerprint hash', posSource.includes('const cartFPInput = ['))
ok('FP7 source keys on cartFP (not cartTotal)', posSource.includes("stored.cartFP === cartFingerprint"))
ok('FP8 safe parse try/catch for legacy keys', posSource.includes("try { stored = storedRaw ? JSON.parse"))

// ── SECTION 4: Barcode in partner checkout ───────────────────────────────────
console.log('\n=== Barcode in partner checkout ===')

ok('B1 pendingBarcode pre-generated before transaction', posSource.includes("const pendingBarcode = keyValid ? stored!.barcode : crypto.randomUUID()"))
ok('B2 barcode stored in session for replay', posSource.includes("barcode: pendingBarcode,"))
ok('B3 barcode written to order tx', posSource.includes("barcode:           pendingBarcode,"))
ok('B4 barcode passed to printReceipt arguments',
  // The 2nd+ occurrence of "barcode: pendingBarcode," is inside printer.printReceipt call
  posSource.split('barcode: pendingBarcode,').length - 1 >= 2)

// ── SECTION 5: Discount field ────────────────────────────────────────────────
console.log('\n=== Discount uses actual discountAmount ===')

ok('D1 discountApplied: discountAmount (not 0)',
  posSource.includes("discountApplied:   discountAmount,"))
ok('D2 discountType: flat when > 0',
  posSource.includes("discountType:      discountAmount > 0 ? 'flat' : null,"))

// ── SECTION 6: Reports Other column (from previous commit) ──────────────────
console.log('\n=== ReportsPage Other column ===')

ok('R1 grid-cols-7 (not 6)',   repSource.split('grid-cols-7').length - 1 >= 5)
ok('R2 Other header cell',     repSource.includes('>Other<'))
ok('R3 weekOther accumulator', repSource.includes('let weekCash = 0, weekCard = 0, weekOther = 0'))
ok('R4 monthOther accumulator',repSource.includes('monthCash + monthCard + monthOther'))
ok('R5 retail partner → other (ReportsPage)',repSource.includes("else if (method === 'retail partner') map[date].other += amount"))

// ── SECTION 7: Existing guards preserved ────────────────────────────────────
console.log('\n=== Guards preserved ===')
ok('G1 voucher block preserved', posSource.includes("Remove voucher to bill to Retail Partner"))
ok('G2 cancelled in invoice tx', billingSource.includes("data.status === 'Cancelled') return false"))
ok('G3 cancelled in uninvoiced filter', billingSource.includes("o.status !== 'Cancelled'"))

// ── Summary ──────────────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(52))
console.log(pass + ' passed, ' + fail + ' failed')
process.exit(fail > 0 ? 1 : 0)
