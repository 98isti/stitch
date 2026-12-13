/**
 * Gift Card PDF Generator
 *
 * Generates a single-page A5-landscape branded $50 Sew Smart gift card PDF.
 * Uses pdf-lib + qrcode (already in the project; no new dependencies).
 *
 * Layout (A5 landscape: 595 × 420 pt):
 *   - Green header band: "GIFT CARD" + amount
 *   - Sew Smart brand name + subtitle
 *   - QR code embedding STITCH-VOUCHER:{code} (scannable at POS)
 *   - Voucher code as human-readable text below QR
 *   - Recipient (partner name), issue date, expiry date
 *   - Footer: "Redeem in-store at any Sew Smart location"
 */

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import QRCode from 'qrcode'

const PAGE_W = 595   // A5 landscape width  (pt)
const PAGE_H = 420   // A5 landscape height (pt)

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
  const page = doc.addPage([PAGE_W, PAGE_H])

  const fontBold   = await doc.embedFont(StandardFonts.HelveticaBold)
  const fontReg    = await doc.embedFont(StandardFonts.Helvetica)
  const fontMono   = await doc.embedFont(StandardFonts.CourierBold)

  // ── Colours ────────────────────────────────────────────────────────────────
  const darkGreen   = rgb(0.07, 0.38, 0.22)   // #124461 → green brand
  const lightGreen  = rgb(0.90, 0.97, 0.93)   // very light green background
  const nearBlack   = rgb(0.10, 0.10, 0.10)
  const midGrey     = rgb(0.45, 0.45, 0.45)
  const white       = rgb(1, 1, 1)

  // ── Background ─────────────────────────────────────────────────────────────
  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: lightGreen })

  // ── Header band ────────────────────────────────────────────────────────────
  const HEADER_H = 80
  page.drawRectangle({ x: 0, y: PAGE_H - HEADER_H, width: PAGE_W, height: HEADER_H, color: darkGreen })

  // "SEW SMART" in header
  const brandText = 'SEW SMART'
  const brandSize = 28
  const brandW    = fontBold.widthOfTextAtSize(brandText, brandSize)
  page.drawText(brandText, {
    x: PAGE_W / 2 - brandW / 2,
    y: PAGE_H - 42,
    size: brandSize,
    font: fontBold,
    color: white,
  })

  // "Alterations & Dry Cleaning" subtitle in header
  const subText = 'Alterations & Dry Cleaning'
  const subSize = 10
  const subW    = fontReg.widthOfTextAtSize(subText, subSize)
  page.drawText(subText, {
    x: PAGE_W / 2 - subW / 2,
    y: PAGE_H - HEADER_H + 12,
    size: subSize,
    font: fontReg,
    color: rgb(0.80, 0.95, 0.85),
  })

  // ── "GIFT CARD" label (right side of header) ───────────────────────────────
  const gcText = 'GIFT CARD'
  const gcSize = 11
  page.drawText(gcText, {
    x: PAGE_W - 90,
    y: PAGE_H - 42,
    size: gcSize,
    font: fontBold,
    color: rgb(0.80, 0.95, 0.85),
  })

  // ── Amount (large, centre-right) ──────────────────────────────────────────
  const amtText = `$${amount}`
  const amtSize = 72
  const amtW    = fontBold.widthOfTextAtSize(amtText, amtSize)
  const amtX    = PAGE_W * 0.68   // right panel
  const amtY    = PAGE_H - HEADER_H - 90
  page.drawText(amtText, {
    x: amtX - amtW / 2,
    y: amtY,
    size: amtSize,
    font: fontBold,
    color: darkGreen,
  })

  // ── QR code (left panel) ──────────────────────────────────────────────────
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

  const QR_SIZE = 110
  const QR_X    = 60
  const QR_Y    = PAGE_H - HEADER_H - QR_SIZE - 30
  page.drawImage(qrImage, { x: QR_X, y: QR_Y, width: QR_SIZE, height: QR_SIZE })

  // Voucher code as mono text below QR
  const codeText = voucherCode
  const codeSize = 10
  const codeW    = fontMono.widthOfTextAtSize(codeText, codeSize)
  page.drawText(codeText, {
    x: QR_X + QR_SIZE / 2 - codeW / 2,
    y: QR_Y - 16,
    size: codeSize,
    font: fontMono,
    color: nearBlack,
  })

  // "Scan or enter code at POS" label
  const scanHint = 'Scan or enter code at POS'
  const scanHintSize = 7.5
  const scanHintW = fontReg.widthOfTextAtSize(scanHint, scanHintSize)
  page.drawText(scanHint, {
    x: QR_X + QR_SIZE / 2 - scanHintW / 2,
    y: QR_Y - 27,
    size: scanHintSize,
    font: fontReg,
    color: midGrey,
  })

  // ── Recipient, dates (right of QR, below amount) ───────────────────────────
  const infoX = PAGE_W * 0.46
  const infoStartY = amtY - 10

  const rows: [string, string][] = [
    ['Issued to:', recipientName],
    ['Issue date:', fmtDate(issueDate)],
    ['Expiry date:', fmtDate(expiryDate)],
  ]

  rows.forEach(([label, value], i) => {
    const rowY = infoStartY - i * 22
    page.drawText(label, { x: infoX, y: rowY, size: 8.5, font: fontReg, color: midGrey })
    // Truncate recipient name if too long
    let displayValue = value
    while (fontBold.widthOfTextAtSize(displayValue, 10) > PAGE_W - infoX - 30 && displayValue.length > 8) {
      displayValue = displayValue.slice(0, -1)
    }
    if (displayValue !== value) displayValue += '…'
    page.drawText(displayValue, { x: infoX, y: rowY - 11, size: 10, font: fontBold, color: nearBlack })
  })

  // ── Divider ────────────────────────────────────────────────────────────────
  page.drawLine({
    start: { x: 30, y: 60 },
    end: { x: PAGE_W - 30, y: 60 },
    thickness: 0.5,
    color: rgb(0.75, 0.75, 0.75),
  })

  // ── Footer ─────────────────────────────────────────────────────────────────
  const footerText = 'Redeemable in-store at any Sew Smart location. Not transferable. No cash value.'
  const footerSize = 7
  const footerW    = fontReg.widthOfTextAtSize(footerText, footerSize)
  page.drawText(footerText, {
    x: PAGE_W / 2 - footerW / 2,
    y: 42,
    size: footerSize,
    font: fontReg,
    color: midGrey,
  })

  // Terms line
  const termsText = `Valid until ${fmtDate(expiryDate)}. Present in-store to redeem. Subject to Sew Smart terms and conditions.`
  const termsW    = fontReg.widthOfTextAtSize(termsText, 6.5)
  page.drawText(termsText, {
    x: PAGE_W / 2 - termsW / 2,
    y: 32,
    size: 6.5,
    font: fontReg,
    color: rgb(0.65, 0.65, 0.65),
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
