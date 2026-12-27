/**
 * Test fixtures: dummy data for Firestore network interception.
 * None of this data exists in production. All IDs are synthetic.
 */

export const DUMMY_UID       = 'test-user-uid-00001'
export const DUMMY_ACCOUNT   = 'test-account-id-00001'
export const DUMMY_LOCATION_ID = 'test-location-sydney-001'
export const DUMMY_API_KEY   = 'AIzaSyAAaNV0reYr4sfT5XFtmEdhxQE_bZdcAcs'

// Two dummy orders: one recent, one older (outside recent 48h feed)
export const DUMMY_ORDERS = [
  {
    id: 'order-recent-001',
    orderNumberString: 'SYD-0001',
    orderNumber: 1,
    customerName: 'Fixture Customer A',
    customerPhone: '0400111222',
    mobileNumber: '0400111222',
    location: 'Sydney',
    locationId: DUMMY_LOCATION_ID,
    status: 'In progress',
    orderAmount: 95,
    paidAmount: 0,
    isPaid: false,
    paymentMethod: 'Pay on pickup',
    createdAt: { seconds: Math.floor(Date.now() / 1000) - 3600, nanoseconds: 0 },
    pickupDate: '2026-12-28',
    items: '[{"name":"Jacket","category":"Jacket","quantity":1,"unitPrice":95}]',
    openedAt: { seconds: Math.floor(Date.now() / 1000) - 3600, nanoseconds: 0 },
  },
  {
    id: 'order-older-001',
    orderNumberString: 'SYD-0002',
    orderNumber: 2,
    customerName: 'Fixture Customer B',
    customerPhone: '0400333444',
    mobileNumber: '0400333444',
    location: 'Sydney',
    locationId: DUMMY_LOCATION_ID,
    status: 'Picked Up',
    orderAmount: 50,
    paidAmount: 50,
    isPaid: true,
    paymentMethod: 'Card',
    createdAt: { seconds: Math.floor(Date.now() / 1000) - 86400 * 10, nanoseconds: 0 },
    pickupDate: '2026-12-20',
    items: '[{"name":"Trouser","category":"Trouser","quantity":1,"unitPrice":50}]',
    openedAt: { seconds: Math.floor(Date.now() / 1000) - 86400 * 10, nanoseconds: 0 },
  },
]

export const DUMMY_CUSTOMERS = [
  {
    id: 'cust-001',
    name: 'Fixture Customer A',
    phone: '0400111222',
    email: 'fixture-a@test.local',
    locationId: DUMMY_LOCATION_ID,
    createdAt: { seconds: Math.floor(Date.now() / 1000) - 86400 * 30, nanoseconds: 0 },
  },
]

// Firestore document wire format helper
function toFirestoreDoc(id: string, data: Record<string, unknown>, collPath: string) {
  const name = `projects/${DUMMY_ACCOUNT}/databases/(default)/documents/${collPath}/${id}`
  const fields: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(data)) {
    if (typeof v === 'string')       fields[k] = { stringValue: v }
    else if (typeof v === 'number')  fields[k] = { integerValue: String(v) }
    else if (typeof v === 'boolean') fields[k] = { booleanValue: v }
    else if (v && typeof v === 'object' && 'seconds' in (v as object))
      fields[k] = { timestampValue: new Date((v as {seconds:number}).seconds * 1000).toISOString() }
  }
  return { name, fields }
}

export function makeOrderDoc(order: typeof DUMMY_ORDERS[0]) {
  return toFirestoreDoc(order.id, order as unknown as Record<string,unknown>,
    `accounts/${DUMMY_ACCOUNT}/orders`)
}

export function makeCustomerDoc(cust: typeof DUMMY_CUSTOMERS[0]) {
  return toFirestoreDoc(cust.id, cust as unknown as Record<string,unknown>,
    `accounts/${DUMMY_ACCOUNT}/customers`)
}

/** Full account profile document (returned when app queries the account) */
export const DUMMY_ACCOUNT_DOC = {
  name: `projects/stitchapp-31192/databases/(default)/documents/accounts/${DUMMY_ACCOUNT}`,
  fields: {
    businessName: { stringValue: 'Test Alterations' },
    onboarded: { booleanValue: true },
  },
}

export const DUMMY_LOCATION_DOC = {
  name: `projects/stitchapp-31192/databases/(default)/documents/accounts/${DUMMY_ACCOUNT}/locations/${DUMMY_LOCATION_ID}`,
  fields: {
    name:     { stringValue: 'Sydney' },
    shopType: { stringValue: 'alterations' },
    id:       { stringValue: DUMMY_LOCATION_ID },
    orderPrefix: { stringValue: 'SYD' },
  },
}

/** Firestore list response for orders */
export function makeOrdersListResponse(orders = DUMMY_ORDERS) {
  return orders.map(o => ({
    document: makeOrderDoc(o),
    readTime: new Date().toISOString(),
  }))
}
