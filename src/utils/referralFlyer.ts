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

// ─── Page / layout constants (pdf-lib, y = 0 at page BOTTOM) ───────────────

const PAGE_HEIGHT = 842.25  // A4 in points

/**
 * Distance (points) from the top of one flyer strip to the top of the next.
 * Derived from fitz image analysis: backgrounds at y:0–282, 279–563, 560–844
 */
const FLYER_STEP = 281

/**
 * Overlay zone within each flyer strip, in "fitz-local" coords
 * (y measured from the TOP of that flyer strip).
 *
 * This zone sits between:
 *   - Bottom of "10% OFF" text  (fitz local y ≈ 71)
 *   - Top of Sew Smart logo     (fitz local y ≈ 157)
 * Total height: ~82 pts, width: 230 pts
 */
const ZONE_LOCAL_Y_TOP = 73    // from top of flyer strip
const ZONE_LOCAL_HEIGHT = 82
const ZONE_X = 57
const ZONE_WIDTH = 230

/** QR code dimensions and position (fitz-local) */
const QR_X = 62
const QR_LOCAL_Y_TOP = 76
const QR_SIZE = 75

/** Text positions (x start, fitz-local baselines for 10pt / 8pt / 10pt lines) */
const TEXT_X = 148
const TEXT_LINE1_LOCAL_Y = 92   // retailer name (10pt bold)
const TEXT_LINE2_LOCAL_Y = 106  // location (8pt regular)
const TEXT_LINE3_LOCAL_Y = 122  // referral code (10pt courier bold)

// ─── Coordinate conversion ──────────────────────────────────────────────────

/**
 * Convert fitz-local y (measured from top of a flyer strip, 0-indexed)
 * to pdf-lib y (from bottom of page).
 */
function toPdfY(fitzLocalY: number, flyerIndex: number): number {
  return PAGE_HEIGHT - (fitzLocalY + flyerIndex * FLYER_STEP)
}

// ─── Public types ────────────────────────────────────────────────────────────

export interface FlyerRetailer {
  name: string
  locationName: string
  referralCode: string
}

// ─── Main generator ──────────────────────────────────────────────────────────

/**
 * Generate a referral flyer PDF.
 *
 * @param retailers  One or more retailers to include (each gets their own section).
 * @param sheetsPerRetailer  Number of A4 sheets per retailer (default 5 → 15 flyers each).
 * @returns  Uint8Array of the final PDF bytes.
 */
export async function generateReferralPdf(
  retailers: FlyerRetailer[],
  sheetsPerRetailer: number = 5
): Promise<Uint8Array> {
  // 1. Load master PDF template
  const masterResponse = await fetch('/referral-master.pdf')
  if (!masterResponse.ok) throw new Error('Failed to load referral-master.pdf from /public')
  const masterBytes = new Uint8Array(await masterResponse.arrayBuffer())
  const masterPdf = await PDFDocument.load(masterBytes)

  // 2. Create the output PDF and embed standard fonts
  const out = await PDFDocument.create()
  const fontBold    = await out.embedFont(StandardFonts.HelveticaBold)
  const fontRegular = await out.embedFont(StandardFonts.Helvetica)
  const fontMono    = await out.embedFont(StandardFonts.CourierBold)

  const colorBrand = rgb(0.11, 0.05, 0.05)   // dark maroon – matches Sew Smart palette
  const colorText  = rgb(0.20, 0.15, 0.15)

  // 3. Per-retailer section
  for (const retailer of retailers) {
    // Generate QR code PNG bytes once per retailer
    const qrPayload = `STITCH-REF:${retailer.referralCode}`
    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 300,
      color: { dark: '#1C0D0D', light: '#FFFFFF' },
    })
    const qrBase64 = qrDataUrl.split(',')[1]
    const qrBytes  = Uint8Array.from(atob(qrBase64), c => c.charCodeAt(0))
    const qrImage  = await out.embedPng(qrBytes)

    // Truncate retailer name if it would overflow the text area
    const MAX_TEXT_WIDTH = 150
    let displayName = retailer.name
    while (
      displayName.length > 8 &&
      fontBold.widthOfTextAtSize(displayName, 10) > MAX_TEXT_WIDTH
    ) {
      displayName = displayName.slice(0, -1)
    }
    if (displayName !== retailer.name) displayName += '…'

    // 4. For each sheet: front (with overlay) + back (unchanged)
    for (let sheet = 0; sheet < sheetsPerRetailer; sheet++) {
      // ── FRONT PAGE ──────────────────────────────────────────────────────
      const [frontPage] = await out.copyPages(masterPdf, [0])
      out.addPage(frontPage)

      // Apply overlay to all 3 flyer positions on this front page
      for (let fi = 0; fi < 3; fi++) {
        // Semi-opaque white rect to ensure legibility over the cream background
        frontPage.drawRectangle({
          x: ZONE_X,
          y: toPdfY(ZONE_LOCAL_Y_TOP + ZONE_LOCAL_HEIGHT, fi),
          width: ZONE_WIDTH,
          height: ZONE_LOCAL_HEIGHT,
          color: rgb(1, 1, 1),
          opacity: 0.92,
        })

        // QR code
        frontPage.drawImage(qrImage, {
          x: QR_X,
          y: toPdfY(QR_LOCAL_Y_TOP + QR_SIZE, fi),
          width: QR_SIZE,
          height: QR_SIZE,
        })

        // Retailer name (bold)
        frontPage.drawText(displayName, {
          x: TEXT_X,
          y: toPdfY(TEXT_LINE1_LOCAL_Y, fi),
          size: 10,
          font: fontBold,
          color: colorBrand,
        })

        // Location
        frontPage.drawText(retailer.locationName, {
          x: TEXT_X,
          y: toPdfY(TEXT_LINE2_LOCAL_Y, fi),
          size: 8,
          font: fontRegular,
          color: colorText,
        })

        // Referral code (monospace bold for barcode-like appearance)
        frontPage.drawText(retailer.referralCode, {
          x: TEXT_X,
          y: toPdfY(TEXT_LINE3_LOCAL_Y, fi),
          size: 10,
          font: fontMono,
          color: colorBrand,
        })
      }

      // ── BACK PAGE (unchanged) ────────────────────────────────────────────
      const [backPage] = await out.copyPages(masterPdf, [1])
      out.addPage(backPage)
    }
  }

  return out.save()
}

// ─── Download / share helpers ────────────────────────────────────────────────

export async function downloadOrSharePdf(pdfBytes: Uint8Array, filename: string): Promise<void> {
  const blob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' })

  // Try native share on mobile (iOS Safari etc.)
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
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 15000)
}

export function getFlyerFilename(retailers: FlyerRetailer[]): string {
  if (retailers.length === 1) {
    const loc  = retailers[0].locationName.replace(/\s+/g, '').replace(/[^a-zA-Z0-9]/g, '')
    const name = retailers[0].name.replace(/\s+/g, '').replace(/[^a-zA-Z0-9]/g, '')
    return `SewSmart_${loc}_${name}.pdf`
  }
  const loc = (retailers[0]?.locationName ?? 'Chatswood').replace(/\s+/g, '').replace(/[^a-zA-Z0-9]/g, '')
  return `SewSmart_${loc}_ReferralFlyers.pdf`
}
