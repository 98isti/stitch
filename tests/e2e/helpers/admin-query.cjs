#!/usr/bin/env node
/**
 * Admin helper called as: node admin-query.cjs <action> <args...>
 * Actions:
 *   query <collection> <field> <op> <value>
 *   get <docPath>
 * Writes JSON to stdout.
 */
const admin = require('/data/.openclaw/workspace/node_modules/firebase-admin')
if (!admin.apps.length) admin.initializeApp()
const db = admin.firestore()

const [,, action, ...args] = process.argv

async function main() {
  if (action === 'query') {
    const [coll, field, op, value] = args
    const snap = await db.collection(coll).where(field, op, value).get()
    const result = snap.docs.map(d => ({ id: d.id, ...d.data() }))
    console.log(JSON.stringify(result))
  } else if (action === 'get') {
    const [docPath] = args
    const snap = await db.doc(docPath).get()
    console.log(JSON.stringify(snap.exists ? snap.data() : null))
  } else {
    console.error('Unknown action:', action)
    process.exit(1)
  }
}

main().then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1) })
