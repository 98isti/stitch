/**
 * Firebase Admin helper for E2E tests.
 * Used to: (a) read Firestore assertions, (b) reset test data between runs.
 * Never writes to production accounts.
 */
import { execSync } from 'child_process'
import * as path from 'path'

const KEY_PATH = path.resolve('/data/.openclaw/workspace/stitch-firebase-key.json')
const IDS_PATH = path.resolve('/tmp/stitch-test-ids.json')

export interface TestIds {
  uid: string
  accountId: string
  testEmail: string
  testPass: string
  locA: string
  locAName: string
  locB: string
  locBName: string
  ownerStaffId: string
  pin: string
}

export function getTestIds(): TestIds {
  return JSON.parse(require('fs').readFileSync(IDS_PATH, 'utf8'))
}

/** Read a Firestore document via admin SDK, returns parsed JSON. */
export function firestoreGet(path: string): Record<string, unknown> {
  const script = `
const admin = require('/data/.openclaw/workspace/node_modules/firebase-admin')
if (!admin.apps.length) admin.initializeApp()
const db = admin.firestore()
db.doc('${path}').get().then(s => { console.log(JSON.stringify(s.data() ?? null)); process.exit(0) }).catch(e => { console.error(e.message); process.exit(1) })
`
  const result = execSync(`GOOGLE_APPLICATION_CREDENTIALS=${KEY_PATH} node -e "${script.replace(/"/g, '\\"').replace(/\n/g, ' ')}"`, { timeout: 10000 }).toString().trim()
  return JSON.parse(result)
}

/** Query a Firestore collection, returns array of {id, data} */
export function firestoreQuery(collPath: string, field: string, op: string, value: string): Array<{ id: string; data: Record<string, unknown> }> {
  const script = `
const admin = require('/data/.openclaw/workspace/node_modules/firebase-admin')
if (!admin.apps.length) admin.initializeApp()
const db = admin.firestore()
db.collection('${collPath}').where('${field}', '${op}', '${value}').get()
  .then(s => { console.log(JSON.stringify(s.docs.map(d => ({id: d.id, data: d.data()})))); process.exit(0) })
  .catch(e => { console.error(e.message); process.exit(1) })
`
  const result = execSync(`GOOGLE_APPLICATION_CREDENTIALS=${KEY_PATH} node -e "${script.replace(/"/g, '\\"').replace(/\n/g, ' ')}"`, { timeout: 10000 }).toString().trim()
  return JSON.parse(result)
}
