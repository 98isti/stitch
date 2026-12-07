/**
 * Referral Flyer PDF Generator
 *
 * Uses the master PDF template (public/referral-master.pdf):
 *   Page 1: 3 identical flyer FRONTS stacked vertically on A4
 *   Page 2: 3 identical flyer BACKS stacked vertically on A4
 *
 * Overlays QR code, retailer name, location and referral code onto each
 * front page copy in the blank zone between "10% OFF" and the logo.
 *
 * Output page sequence: front, back, front, back… (correct for double-sided print)
 */

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import QRCode from 'qrcode'

// ─── Page / layout constants ─────────────────────────────────────────────────

const PAGE_HEIGHT = 842.25  // A4 portrait in points

/**
 * Distance from the top of one flyer strip to the top of the next.
 * 3 equal strips on A4: 842.25 / 3 ≈ 280.75pt each.
 */
const FLYER_STEP = 281

/**
 * Horizontal centre of the blank zone, aligned under the "10% OFF" heading.
 * Pixel analysis of master PDF: red text spans x≈130–250pt, centre ≈ 190pt.
 * Right boundary (clothing images) starts at x≈270pt.
 */
const CENTER_X = 216.5

/**
 * Layout positions within each flyer strip.
 * y_local is measured from the TOP of each strip (increases downward).
 *
 * Safe blank zone (confirmed by pixel scan of master PDF):
 *   y_local 66–165pt
 *   · "10% OFF" red text ends at y_local ≈ 62pt
 *   · Sewing machine / accessory art starts at y_local ≈ 166pt
 *
 * Vertical stack (top → bottom):
 *   "Alterations & Dry Cleaning" subtitle  → y_local 68pt
 *   QR code 58pt × 58pt (~20.5 mm)         → y_local 76–134pt
 *   Retailer name                           → y_local 140pt
 *   Location                                → y_local 149pt
 *   Referral code                           → y_local 157pt
 */
const ALT_TEXT_LOCAL_Y = 78     // moved down 10pt to clear red heading
const QR_LOCAL_Y_TOP   = 86     // moved down 10pt; bottom stays at 134pt
const QR_SIZE          = 48    // pt ≈ 17 mm (reduced; bottom edge unchanged at y_local 134)
const NAME_LOCAL_Y     = 140
const LOC_LOCAL_Y      = 149
const CODE_LOCAL_Y     = 157

/** Max pixel-width for auto-shrinking retailer name text */
const MAX_TEXT_WIDTH = 110

// ─── Coordinate helpers ───────────────────────────────────────────────────────

/** Convert y_local (from TOP of strip) to pdf-lib y (from BOTTOM of page). */
function toPdfY(localY: number, flyerIndex: number): number {
  return PAGE_HEIGHT - (localY + flyerIndex * FLYER_STEP)
}

/** Compute left-edge x so that text is centred at CENTER_X. */
function centeredX(
  text: string,
  fontSize: number,
  font: { widthOfTextAtSize(t: string, s: number): number }
): number {
  return CENTER_X - font.widthOfTextAtSize(text, fontSize) / 2
}

// ─── Public types ─────────────────────────────────────────────────────────────

export interface FlyerRetailer {
  name: string
  locationName: string
  referralCode: string
}

// ─── Main generator ───────────────────────────────────────────────────────────

/**
 * Generate a referral flyer PDF.
 *
 * @param retailers        One or more retailers; each gets their own section.
 * @param sheetsPerRetailer  Number of A4 sheets per retailer (default 5 → 15 flyers).
 * @returns  Uint8Array of the final PDF bytes.
 */
export async function generateReferralPdf(
  retailers: FlyerRetailer[],
  sheetsPerRetailer: number = 5
): Promise<Uint8Array> {
  // 1. Load master template
  const masterResponse = await fetch('/referral-master.pdf')
  if (!masterResponse.ok) throw new Error('Failed to load referral-master.pdf')
  const masterBytes = new Uint8Array(await masterResponse.arrayBuffer())
  const masterPdf   = await PDFDocument.load(masterBytes)

  // 2. Create output PDF and embed fonts
  const out = await PDFDocument.create()
  const fontBold    = await out.embedFont(StandardFonts.HelveticaBold)
  const fontRegular = await out.embedFont(StandardFonts.Helvetica)
  const fontMono    = await out.embedFont(StandardFonts.CourierBold)

  const colorBrand = rgb(0.11, 0.05, 0.05)   // dark maroon – Sew Smart palette
  const colorText  = rgb(0.25, 0.20, 0.20)   // soft dark for secondary text

  // 3. Per-retailer section
  for (const retailer of retailers) {
    // Generate QR PNG once per retailer
    const qrPayload = `STITCH-REF:${retailer.referralCode}`
    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 300,
      color: { dark: '#1C0D0D', light: '#FFFFFF' },
    })
    const qrBase64 = qrDataUrl.split(',')[1]
    const qrBytes  = Uint8Array.from(atob(qrBase64), ch => ch.charCodeAt(0))
    const qrImage  = await out.embedPng(qrBytes)

    // Auto-shrink retailer name if it would exceed the available width
    let displayName = retailer.name
    let nameSize    = 8.5
    while (nameSize > 5 && fontBold.widthOfTextAtSize(displayName, nameSize) > MAX_TEXT_WIDTH) {
      nameSize -= 0.25
    }

    // 4. Per-sheet: front (overlaid) + back (unchanged)
    for (let sheet = 0; sheet < sheetsPerRetailer; sheet++) {
      // ── FRONT PAGE ──────────────────────────────────────────────────────────
      const [frontPage] = await out.copyPages(masterPdf, [0])
      out.addPage(frontPage)

      for (let fi = 0; fi < 3; fi++) {
        // — "Alterations & Dry Cleaning" subtitle —
        const altText = 'Alterations & Dry Cleaning'
        const altSize = 7
        frontPage.drawText(altText, {
          x: centeredX(altText, altSize, fontRegular),
          y: toPdfY(ALT_TEXT_LOCAL_Y, fi),
          size: altSize,
          font: fontRegular,
          color: colorText,
        })

        // — QR code (centred horizontally) —
        frontPage.drawImage(qrImage, {
          x: CENTER_X - QR_SIZE / 2,
          y: toPdfY(QR_LOCAL_Y_TOP + QR_SIZE, fi),
          width: QR_SIZE,
          height: QR_SIZE,
        })

        // — Retailer name (bold, auto-shrunk) —
        frontPage.drawText(displayName, {
          x: centeredX(displayName, nameSize, fontBold),
          y: toPdfY(NAME_LOCAL_Y, fi),
          size: nameSize,
          font: fontBold,
          color: colorBrand,
        })

        // — Location —
        const locSize = 7
        frontPage.drawText(retailer.locationName, {
          x: centeredX(retailer.locationName, locSize, fontRegular),
          y: toPdfY(LOC_LOCAL_Y, fi),
          size: locSize,
          font: fontRegular,
          color: colorText,
        })

        // — Referral code (monospace) —
        const codeSize = 7.5
        frontPage.drawText(retailer.referralCode, {
          x: centeredX(retailer.referralCode, codeSize, fontMono),
          y: toPdfY(CODE_LOCAL_Y, fi),
          size: codeSize,
          font: fontMono,
          color: colorBrand,
        })
      }

      // ── BACK PAGE (unchanged) ────────────────────────────────────────────────
      const [backPage] = await out.copyPages(masterPdf, [1])
      out.addPage(backPage)
    }
  }

  return out.save()
}

// ─── Download / share helpers ─────────────────────────────────────────────────

export async function downloadOrSharePdf(pdfBytes: Uint8Array, filename: string): Promise<void> {
  const blob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' })

  // Native share on mobile (iOS Safari etc.)
  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      const file = new File([blob], filename, { type: 'application/pdf' })
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: filename })
        return
      }
    } catch {
      // fall through to download
    }
  }

  // Desktop / fallback: trigger download
  const url = URL.createObjectURL(blob)
  const a   = document.createElement('a')
  a.href     = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 15000)
}

export function getFlyerFilename(retailers: FlyerRetailer[]): string {
  if (retailers.length === 1) {
    const loc  = retailers[0].locationName.replace(/[^a-zA-Z0-9]/g, '')
    const name = retailers[0].name.replace(/[^a-zA-Z0-9]/g, '')
    return `SewSmart_${loc}_${name}.pdf`
  }
  const loc = (retailers[0]?.locationName ?? 'Chatswood').replace(/[^a-zA-Z0-9]/g, '')
  return `SewSmart_${loc}_ReferralFlyers.pdf`
}
