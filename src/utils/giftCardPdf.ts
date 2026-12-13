/**
 * Gift Card PDF Generator
 *
 * Produces an A4 portrait page with one landscape strip in the upper third
 * (210 × 99 mm ≈ 595 × 281 pt — fits exactly to full A4 width at actual size).
 *
 * Print at 100 % (actual size, no scaling) on any printer.
 * Cut along the dashed line to separate the gift card from the blank lower area.
 *
 * The strip contains:
 *   - Dark-green header band: Sew Smart branding + "GIFT CARD" label
 *   - Large dollar amount (right panel)
 *   - QR code embedding STITCH-VOUCHER:{code} (left panel)
 *   - Voucher code as human-readable mono text
 *   - Recipient, issue date, expiry
 *   - Footer terms
 *
 * Reprint note: calling this function with an existing voucherCode generates
 * a new paper copy — it NEVER creates a new Firestore voucher. The Firestore
 * balance is shared across all printed copies of the same code.
 */

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import QRCode from 'qrcode'

// ── Page dimensions (A4 portrait) ────────────────────────────────────────────
const A4_W = 595   // pt ≈ 210 mm
const A4_H = 842   // pt ≈ 297 mm

// ── Gift card strip dimensions ────────────────────────────────────────────────
// Exactly 1/3 of A4 portrait height = 842 / 3 ≈ 280.6 pt ≈ 99 mm
const STRIP_W = A4_W
const STRIP_H = Math.round(A4_H / 3)   // 281 pt ≈ 99 mm

// Position the strip at the top of the A4 page (flush to top/sides)
const STRIP_Y = A4_H - STRIP_H         // y of strip bottom in pdf-lib coords (from page bottom)

export interface GiftCardData {
  voucherCode: string   // e.g. "SS-ABCD-XYZ"
  amount: number        // 50
  recipientName: string // partner shop name
  issueDate: string     // YYYY-MM-DD
  expiryDate: string    // YYYY-MM-DD
}

function fmtDate(iso: string): string {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  return `${parseInt(d)} ${months[parseInt(m) - 1]} ${y}`
}

export async function generateGiftCardPdf(data: GiftCardData): Promise<Uint8Array> {
  const { voucherCode, amount, recipientName, issueDate, expiryDate } = data

  const doc  = await PDFDocument.create()
  const page = doc.addPage([A4_W, A4_H])

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold)
  const fontReg  = await doc.embedFont(StandardFonts.Helvetica)
  const fontMono = await doc.embedFont(StandardFonts.CourierBold)

  // ── Colours ─────────────────────────────────────────────────────────────────
  const darkGreen  = rgb(0.07, 0.38, 0.22)
  const lightGreen = rgb(0.91, 0.97, 0.93)
  const nearBlack  = rgb(0.10, 0.10, 0.10)
  const midGrey    = rgb(0.45, 0.45, 0.45)
  const white      = rgb(1, 1, 1)

  // ── Strip background ─────────────────────────────────────────────────────────
  page.drawRectangle({ x: 0, y: STRIP_Y, width: STRIP_W, height: STRIP_H, color: lightGreen })

  // ── Header band (top 56pt of strip) ─────────────────────────────────────────
  const HEADER_H = 56
  page.drawRectangle({
    x: 0, y: STRIP_Y + STRIP_H - HEADER_H,
    width: STRIP_W, height: HEADER_H,
    color: darkGreen,
  })

  // "SEW SMART" in header
  const brandText = 'SEW SMART'
  const brandSize = 22
  const brandW    = fontBold.widthOfTextAtSize(brandText, brandSize)
  page.drawText(brandText, {
    x: STRIP_W / 2 - brandW / 2,
    y: STRIP_Y + STRIP_H - 32,
    size: brandSize, font: fontBold, color: white,
  })

  // Subtitle in header
  const subText = 'Alterations & Dry Cleaning'
  const subSize = 8
  const subW    = fontReg.widthOfTextAtSize(subText, subSize)
  page.drawText(subText, {
    x: STRIP_W / 2 - subW / 2,
    y: STRIP_Y + STRIP_H - HEADER_H + 10,
    size: subSize, font: fontReg, color: rgb(0.80, 0.95, 0.85),
  })

  // "GIFT CARD" label (right of header)
  page.drawText('GIFT CARD', {
    x: STRIP_W - 90,
    y: STRIP_Y + STRIP_H - 32,
    size: 9, font: fontBold, color: rgb(0.80, 0.95, 0.85),
  })

  // ── Amount (right panel, large) ──────────────────────────────────────────────
  const amtText = `$${amount}`
  const amtSize = 60
  const amtW    = fontBold.widthOfTextAtSize(amtText, amtSize)
  const amtCX   = STRIP_W * 0.76   // right-panel centre
  const amtY    = STRIP_Y + STRIP_H - HEADER_H - 72
  page.drawText(amtText, {
    x: amtCX - amtW / 2,
    y: amtY,
    size: amtSize, font: fontBold, color: darkGreen,
  })

  // ── QR code (left panel) ────────────────────────────────────────────────────
  const qrPayload = `STITCH-VOUCHER:${voucherCode}`
  const qrDataUrl = await QRCode.toDataURL(qrPayload, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 300,
    color: { dark: '#000000', light: '#FFFFFF' },
  })
  const qrBase64  = qrDataUrl.split(',')[1]
  const qrBytes   = Uint8Array.from(atob(qrBase64), ch => ch.charCodeAt(0))
  const qrImage   = await doc.embedPng(qrBytes)

  const QR_SIZE = 90   // pt ≈ 32 mm
  const QR_X    = 36
  const QR_Y    = STRIP_Y + (STRIP_H - HEADER_H) / 2 - QR_SIZE / 2 + 4
  page.drawImage(qrImage, { x: QR_X, y: QR_Y, width: QR_SIZE, height: QR_SIZE })

  // Voucher code (mono) below QR
  const codeSize = 8.5
  const codeW    = fontMono.widthOfTextAtSize(voucherCode, codeSize)
  page.drawText(voucherCode, {
    x: QR_X + QR_SIZE / 2 - codeW / 2,
    y: QR_Y - 13,
    size: codeSize, font: fontMono, color: nearBlack,
  })

  // "Scan or enter code at POS"
  const hint = 'Scan or enter code at POS'
  const hintSize = 6.5
  const hintW = fontReg.widthOfTextAtSize(hint, hintSize)
  page.drawText(hint, {
    x: QR_X + QR_SIZE / 2 - hintW / 2,
    y: QR_Y - 23,
    size: hintSize, font: fontReg, color: midGrey,
  })

  // ── Recipient / dates (centre-right of body area) ───────────────────────────
  const infoX     = STRIP_W * 0.46
  const infoTopY  = STRIP_Y + STRIP_H - HEADER_H - 14

  const rows: [string, string][] = [
    ['Issued to:', recipientName],
    ['Issue date:', fmtDate(issueDate)],
    ['Expiry:', fmtDate(expiryDate)],
  ]
  rows.forEach(([label, value], i) => {
    const rowY = infoTopY - i * 20
    page.drawText(label, { x: infoX, y: rowY, size: 7.5, font: fontReg, color: midGrey })
    let v = value
    while (fontBold.widthOfTextAtSize(v, 9) > STRIP_W - infoX - 20 && v.length > 6) v = v.slice(0, -1)
    if (v !== value) v += '…'
    page.drawText(v, { x: infoX, y: rowY - 10, size: 9, font: fontBold, color: nearBlack })
  })

  // ── Footer line within strip ─────────────────────────────────────────────────
  page.drawLine({
    start: { x: 20, y: STRIP_Y + 24 }, end: { x: STRIP_W - 20, y: STRIP_Y + 24 },
    thickness: 0.4, color: rgb(0.75, 0.75, 0.75),
  })
  const footerText = `Redeemable in-store at any Sew Smart location. Valid until ${fmtDate(expiryDate)}. Not transferable.`
  const footerW = fontReg.widthOfTextAtSize(footerText, 6.5)
  page.drawText(footerText, {
    x: STRIP_W / 2 - footerW / 2, y: STRIP_Y + 11,
    size: 6.5, font: fontReg, color: midGrey,
  })

  // ── Cut line below strip ─────────────────────────────────────────────────────
  // Dashed line to guide cutting
  const CUT_Y = STRIP_Y - 8
  for (let x = 10; x < STRIP_W - 10; x += 12) {
    page.drawLine({
      start: { x, y: CUT_Y }, end: { x: Math.min(x + 7, STRIP_W - 10), y: CUT_Y },
      thickness: 0.6, color: rgb(0.65, 0.65, 0.65),
    })
  }
  // "✂ Cut here" label
  const cutLabel = '✂  Cut here'
  const cutW = fontReg.widthOfTextAtSize(cutLabel, 7)
  page.drawText(cutLabel, {
    x: STRIP_W / 2 - cutW / 2, y: CUT_Y - 10,
    size: 7, font: fontReg, color: rgb(0.60, 0.60, 0.60),
  })

  // ── Print instruction (small, below cut line) ────────────────────────────────
  const instrText = 'Print at 100% (actual size, no scaling) on A4 paper.'
  const instrW = fontReg.widthOfTextAtSize(instrText, 7)
  page.drawText(instrText, {
    x: STRIP_W / 2 - instrW / 2, y: CUT_Y - 25,
    size: 7, font: fontReg, color: rgb(0.70, 0.70, 0.70),
  })

  return doc.save()
}

/** Download the gift card PDF in the browser */
export function downloadGiftCardPdf(bytes: Uint8Array, voucherCode: string) {
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = url
  a.download = `sew-smart-gift-card-${voucherCode}.pdf`
  a.click()
  URL.revokeObjectURL(url)
}
