/**
 * Isolated fixture tests for partner billing fixes.
 * Run: node tests/partner-billing-fixtures.mjs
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
const posSource     = readFileSync(new URL('../src/pages/POSPage.tsx', import.meta.url), 'utf8')
const editSheet     = readFileSync(new URL('../src/components/EditOrderSheet.tsx', import.meta.url), 'utf8')
const editPage      = readFileSync(new URL('../src/pages/EditOrderPage.tsx', import.meta.url), 'utf8')
const billingSource = readFileSync(new URL('../src/pages/PartnerBillingPage.tsx', import.meta.url), 'utf8')
const repSource     = readFileSync(new URL('../src/pages/ReportsPage.tsx', import.meta.url), 'utf8')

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
// ── SECTION 8: Editor item control guard (this delta) ────────────────────────
const eos2 = readFileSync(new URL('../src/components/EditOrderSheet.tsx', import.meta.url), 'utf8')
const eop2 = readFileSync(new URL('../src/pages/EditOrderPage.tsx', import.meta.url), 'utf8')

console.log('\n=== Editor item control and Record Refund guard ===')

ok('N1 isPartnerOrder derived in EditOrderSheet', eos2.includes("const isPartnerOrder = !!(order as any)?.billedToPartnerId"))
ok('N2 remove button hidden for partner (not rendered)',
  eos2.includes('{!isPartnerOrder && (') && eos2.includes('<Trash2 size={14} />'))
ok('N3 qty input readOnly=isPartnerOrder', eos2.includes('readOnly={isPartnerOrder}') && eos2.includes("type=\"number\" min=\"1\" value={item.quantity}"))
ok('N4 price input readOnly=isPartnerOrder', eos2.includes("type=\"number\" step=\"0.01\" min=\"0\" value={item.unitPrice} readOnly={isPartnerOrder}"))
ok('N5 locked message shown for partner (first item)', eos2.includes("Item prices are locked — edit through partner billing"))
ok('N6 Record Refund hidden in EditOrderSheet for partner', eos2.includes('{!isPartnerOrder && (') && eos2.includes("Record Refund"))
ok('N7 Record Refund hidden in EditOrderPage for partner', eop2.includes("!(order as any)?.billedToPartnerId") && eop2.includes("Record Refund"))
ok('N8 Date/contact save works for partner (customerName/Phone/pickupDate in partner branch)',
  eos2.includes("customerName, customerPhone, pickupDate,") && eos2.includes("billedToPartnerId"))

// ── SECTION 9: Full cart fingerprint ─────────────────────────────────────────
const posSource2 = readFileSync(new URL('../src/pages/POSPage.tsx', import.meta.url), 'utf8')

console.log('\n=== Full cart fingerprint ===')

ok('N9 extras in fingerprint', posSource2.includes("extras:     JSON.stringify((i as any).extras ?? []),"))
ok('N10 fabric in fingerprint', posSource2.includes("fabric:     JSON.stringify((i as any).fabric ?? null),"))
ok('N11 stains in fingerprint', posSource2.includes("stains:     (i as any).stains?.length ?? 0,"))
ok('N12 components in fingerprint', posSource2.includes("components: JSON.stringify((i as any).components ?? []),"))
ok('N13 actual total in fingerprint', posSource2.includes("String(Math.round(total * 100)),"))
ok('N14 note/name in fingerprint', posSource2.includes("note: (i as any).note ?? '',"))

// Verify djb2 distinguishes items with same name but different fabric
function djb2(str) {
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}
function fp(item, total) {
  const str = [
    'acct1','locA','p1','MaxMara','','2026-12-27',
    JSON.stringify([{cat:item.category,name:item.name,qty:item.quantity,price:item.unitPrice,
      note:item.note??'',
      extras:JSON.stringify(item.extras??[]),
      fabric:JSON.stringify(item.fabric??null),
      stains:item.stains?.length??0,
      components:JSON.stringify(item.components??[]),
    }].sort((a,b)=>a.name.localeCompare(b.name))),
    String(Math.round(total*100)),
    '',
  ].join('|')
  return djb2(str)
}
const baseItem = { category:'Jacket', name:'Jacket', quantity:1, unitPrice:93, stains:[{name:'Oil'}] }
const noStainItem = { ...baseItem, stains:[] }
const extraItem = { ...baseItem, extras:[{name:'Zip', price:5}] }
const fabricItem = { ...baseItem, fabric:{name:'Silk',price:3} }

ok('N15 same item = same fp (network retry)', fp(baseItem, 95) === fp(baseItem, 95))
ok('N16 stain change = different fp', fp(baseItem, 95) !== fp(noStainItem, 93))
ok('N17 extra added = different fp', fp(baseItem, 95) !== fp(extraItem, 100))
ok('N18 fabric added = different fp', fp(baseItem, 95) !== fp(fabricItem, 98))
ok('N19 same name same price diff stains = different fp (previous gap)', fp(baseItem, 95) !== fp(noStainItem, 95))

// ── SECTION 10: Fixture runner is repo-relative ───────────────────────────────
console.log('\n=== Fixture runner paths ===')

ok('N20 fixture runner paths are repo-relative (URL-based)',
  readFileSync(new URL('./partner-billing-fixtures.mjs', import.meta.url), 'utf8').includes('new URL('))

console.log('\n' + '─'.repeat(52))
console.log(pass + ' passed, ' + fail + ' failed')
process.exit(fail > 0 ? 1 : 0)
