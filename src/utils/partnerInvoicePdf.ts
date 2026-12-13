/**
 * partnerInvoicePdf.ts — Tax invoice PDF for retail partner billing.
 *
 * Layout: A4 portrait (595 × 842 pt). Tax invoice format.
 * Reuses pdf-lib (already in the project for gift cards and referral flyers).
 *
 * Content:
 *   - TAX INVOICE heading
 *   - Invoice number, issue date, due date (30 days)
 *   - Sender (Sew Smart) details + ABN (from settings or fallback)
 *   - Recipient (partner) name + billing address
 *   - Line items: order ref / date / description / qty / unit price / amount
 *   - Ex-GST subtotal, GST (10%), total (AUD inclusive)
 *   - Payment instructions / reference
 *
 * No hardcoded real data. All content from parameters.
 * Stable content on repeat download (same input → same PDF, aside from pdf-lib non-determinism in IDs).
 */

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

// ── Page constants ────────────────────────────────────────────────────────────
const A4_W = 595
const A4_H = 842
const MARGIN = 48
const COL_W = A4_W - MARGIN * 2

export interface InvoiceLineItem {
  orderRef: string        // e.g. "KRG 101"
  date: string            // YYYY-MM-DD
  description: string     // e.g. "Trousers — Hem"
  quantity: number        // actual service quantity (qty>1 for multi-piece)
  unitPriceIncGST: number // per-unit price inc GST
  lineTotalIncGST: number // quantity × unitPriceIncGST (exact, no rounding accumulation)
}

export interface InvoiceData {
  invoiceNumber: string
  billingPeriod?: string    // 'YYYY-MM' — the month this invoice covers
  issueDate: string         // YYYY-MM-DD
  dueDate: string           // YYYY-MM-DD (issue + 30d)
  // Sender (Sew Smart)
  senderName: string        // "Sew Smart Alterations"
  senderABN: string         // from settings or placeholder
  senderAddress?: string
  senderEmail?: string
  // Recipient (partner)
  partnerName: string
  partnerAddress?: string
  // Line items
  items: InvoiceLineItem[]
  // Payment instructions
  paymentInstructions?: string  // e.g. "BSB: 062-000  Acc: 1234567  Ref: [invoice number]"
}

function fmt(n: number): string {
  return n.toFixed(2)
}

function fmtDate(iso: string): string {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  return `${parseInt(d)} ${months[parseInt(m) - 1]} ${y}`
}

export async function generatePartnerInvoicePdf(data: InvoiceData): Promise<Uint8Array> {
  const doc  = await PDFDocument.create()
  const page = doc.addPage([A4_W, A4_H])

  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const reg  = await doc.embedFont(StandardFonts.Helvetica)

  const navy     = rgb(0.07, 0.11, 0.37)
  const nearBlack = rgb(0.1, 0.1, 0.1)
  const midGrey  = rgb(0.45, 0.45, 0.45)
  const lightGrey = rgb(0.85, 0.85, 0.85)
  const white    = rgb(1, 1, 1)

  let y = A4_H - MARGIN

  function text(str: string, x: number, yPos: number, { size = 10, font = reg, color = nearBlack } = {}) {
    page.drawText(str, { x, y: yPos, size, font, color })
  }

  function hline(yPos: number, thickness = 0.5, color = lightGrey) {
    page.drawLine({ start: { x: MARGIN, y: yPos }, end: { x: A4_W - MARGIN, y: yPos }, thickness, color })
  }

  // ── Header band ──────────────────────────────────────────────────────────────
  page.drawRectangle({ x: 0, y: A4_H - 72, width: A4_W, height: 72, color: navy })
  text('TAX INVOICE', MARGIN, A4_H - 32, { size: 24, font: bold, color: white })
  text(data.senderName, MARGIN, A4_H - 52, { size: 11, font: reg, color: rgb(0.78, 0.84, 1) })

  // Invoice details (top right)
  const billingLabel = data.billingPeriod
    ? (() => {
        const [by, bm] = data.billingPeriod.split('-')
        const months = ['January','February','March','April','May','June','July','August','September','October','November','December']
        return `${months[parseInt(bm)-1]} ${by}`
      })()
    : ''
  const invoiceLines = [
    [`Invoice No: ${data.invoiceNumber}`, 14, bold, white],
    ...(billingLabel ? [[`Period:      ${billingLabel}`, 10, reg, rgb(0.78, 0.84, 1)]] : []),
    [`Issue date:  ${fmtDate(data.issueDate)}`, 10, reg, rgb(0.78, 0.84, 1)],
    [`Due date:    ${fmtDate(data.dueDate)}`,   10, reg, rgb(0.78, 0.84, 1)],
  ] as const
  const detailX = A4_W - MARGIN - 180
  text(invoiceLines[0][0] as string, detailX, A4_H - 28, { size: invoiceLines[0][1] as number, font: invoiceLines[0][2] as any, color: invoiceLines[0][3] as any })
  text(invoiceLines[1][0] as string, detailX, A4_H - 44, { size: invoiceLines[1][1] as number, font: invoiceLines[1][2] as any, color: invoiceLines[1][3] as any })
  text(invoiceLines[2][0] as string, detailX, A4_H - 56, { size: invoiceLines[2][1] as number, font: invoiceLines[2][2] as any, color: invoiceLines[2][3] as any })

  y = A4_H - 92

  // ── Sender / Recipient ────────────────────────────────────────────────────────
  const halfW = COL_W / 2 - 12
  text('FROM', MARGIN, y, { size: 8, font: bold, color: midGrey })
  text('TO', MARGIN + halfW + 24, y, { size: 8, font: bold, color: midGrey })
  y -= 14

  text(data.senderName,      MARGIN, y, { size: 10, font: bold })
  text(data.partnerName,     MARGIN + halfW + 24, y, { size: 10, font: bold })
  y -= 13

  if (data.senderABN) {
    text(`ABN: ${data.senderABN}`, MARGIN, y, { size: 9, color: midGrey })
    y -= 12
  }
  if (data.senderAddress) {
    text(data.senderAddress, MARGIN, y, { size: 9, color: midGrey }); y -= 12
  }
  if (data.senderEmail) {
    text(data.senderEmail, MARGIN, y, { size: 9, color: midGrey }); y -= 12
  }

  if (data.partnerAddress) {
    // Reset y to after recipient header
    let ry = A4_H - 92 - 14 - 13
    const addrLines = data.partnerAddress.split('\n')
    for (const line of addrLines) {
      text(line, MARGIN + halfW + 24, ry, { size: 9, color: midGrey }); ry -= 12
    }
  }

  y -= 10
  hline(y)
  y -= 16

  // ── Table header ─────────────────────────────────────────────────────────────
  const cols = {
    ref:   { x: MARGIN,       w: 70 },
    date:  { x: MARGIN + 70,  w: 70 },
    desc:  { x: MARGIN + 140, w: 200 },
    qty:   { x: MARGIN + 340, w: 40 },
    price: { x: MARGIN + 380, w: 65 },
    amt:   { x: MARGIN + 445, w: 58 },
  }

  page.drawRectangle({ x: MARGIN, y: y - 4, width: COL_W, height: 18, color: rgb(0.95, 0.96, 1) })
  for (const [key, col] of Object.entries(cols)) {
    const labels: Record<string, string> = { ref:'Order Ref', date:'Date', desc:'Description', qty:'Qty', price:'Unit Price', amt:'Amount (AUD)' }
    const align = ['qty','price','amt'].includes(key) ? 'right' : 'left'
    const label = labels[key]
    const lx = align === 'right' ? col.x + col.w - reg.widthOfTextAtSize(label, 7.5) : col.x + 2
    text(label, lx, y, { size: 7.5, font: bold, color: navy })
  }
  y -= 18

  // ── Line items ────────────────────────────────────────────────────────────────
  const GST_RATE = 0.1

  for (const item of data.items) {
    hline(y + 12, 0.3, rgb(0.9, 0.9, 0.9))
    const exGST = item.unitPriceIncGST / (1 + GST_RATE)

    function cellText(str: string, col: { x: number; w: number }, rightAlign = false) {
        let display = str
      while (reg.widthOfTextAtSize(display, 9) > col.w - 4 && display.length > 4) {
        display = display.slice(0, -1)
      }
      if (display !== str) display += '…'
      const tx = rightAlign ? col.x + col.w - reg.widthOfTextAtSize(display, 9) - 2 : col.x + 2
      text(display, tx, y, { size: 9 })
    }

    cellText(item.orderRef, cols.ref)
    cellText(fmtDate(item.date), cols.date)
    cellText(item.description, cols.desc)
    cellText(String(item.quantity), cols.qty, true)
    cellText(`$${fmt(exGST)}`, cols.price, true)
    // Amount column = lineTotalIncGST (qty × unitPrice), not unitPrice alone
    cellText(`$${fmt(item.lineTotalIncGST)}`, cols.amt, true)
    y -= 18
  }

  y -= 4
  hline(y)
  y -= 18

  // ── Totals ────────────────────────────────────────────────────────────────────
  // Total = sum of lineTotals (qty × unit price), using saved values for exact reconciliation
  const totalIncGST  = data.items.reduce((s, i) => s + i.lineTotalIncGST, 0)
  const totalExGST   = totalIncGST / (1 + GST_RATE)
  const gst          = totalIncGST - totalExGST
  const totX         = MARGIN + 300

  function totalRow(label: string, value: string, isBold = false) {
    text(label, totX, y, { size: 9.5, font: isBold ? bold : reg, color: isBold ? nearBlack : midGrey })
    const vw = (isBold ? bold : reg).widthOfTextAtSize(value, 9.5)
    text(value, A4_W - MARGIN - vw, y, { size: 9.5, font: isBold ? bold : reg })
    y -= 15
  }

  totalRow('Subtotal (ex GST)', `$${fmt(totalExGST)}`)
  totalRow('GST (10%)', `$${fmt(gst)}`)
  hline(y + 10, 0.5, navy)
  y -= 4
  totalRow(`TOTAL DUE (AUD)`, `$${fmt(totalIncGST)}`, true)

  // ── Payment instructions ──────────────────────────────────────────────────────
  y -= 16
  hline(y)
  y -= 16

  text('Payment Instructions', MARGIN, y, { size: 10, font: bold })
  y -= 14

  const instructions = data.paymentInstructions || `Please pay by ${fmtDate(data.dueDate)}.\nReference: ${data.invoiceNumber}`
  for (const line of instructions.split('\n')) {
    text(line, MARGIN, y, { size: 9, color: midGrey }); y -= 12
  }

  // ── Footer ─────────────────────────────────────────────────────────────────────
  const footerText = `${data.invoiceNumber} · Generated by Stitch · Not a valid tax invoice without payment pending`
  const fw = reg.widthOfTextAtSize(footerText, 7)
  text(footerText, A4_W / 2 - fw / 2, 28, { size: 7, color: rgb(0.7, 0.7, 0.7) })

  return doc.save()
}

/** Download the invoice PDF in the browser */
export function downloadInvoicePdf(bytes: Uint8Array, invoiceNumber: string) {
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = url
  a.download = `${invoiceNumber}.pdf`
  a.click()
  URL.revokeObjectURL(url)
}
