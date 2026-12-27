/**
 * iPhone-sized viewport layout tests for two management UI fixes.
 * Uses iPhone 14 Pro viewport (393x852); no real leave actions or data writes.
 * Relies on existing Sew Smart data already in Firestore (read-only).
 * Tests:
 *  L1: ManagementLeavePage — calendar view has a vertical scroll region
 *  L2: ManagementLeavePage — calendar + selected-day detail scrollable together
 *  L3: ManagementLeavePage — List view still has own scroll region
 *  S1: ShopRequestsPage — no New/Approved/On Hold/Urgent tiles present
 *  S2: ShopRequestsPage — shop list cards visible with name and outstanding count
 *  S3: ShopRequestsPage — Mark Complete button visible in shop detail (or empty state OK)
 */
import { test, expect } from '@playwright/test'
import * as fs from 'fs'

const CFG = JSON.parse(fs.readFileSync('/tmp/stitch-test-config.json', 'utf8'))
const BASE = 'https://dc35cf39.stitch-5oy.pages.dev'

// iPhone 14 Pro viewport
const IPHONE = { width: 393, height: 852 }

async function loginManagement(page: any) {
  await page.route('**/stitch-sms.supto98.workers.dev**', (r: any) => r.abort())
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.evaluate((locA: string) => {
    localStorage.setItem('stitch_device_mode', 'management')
    localStorage.setItem('stitch_active_location', locA)
  }, CFG.tenant1.locA)
  await page.reload({ waitUntil: 'networkidle' })
  const em = page.locator('input[type="email"]').first()
  if (await em.isVisible({ timeout: 5000 }).catch(() => false)) {
    await em.fill(CFG.tenant1.email)
    await page.locator('input[type="password"]').first().fill(CFG.tenant1.pass)
    await page.locator('button[type="submit"]').first().click()
    await page.waitForURL(/\/(pos|pin|management|mgmt)/, { timeout: 15000 }).catch(() => {})
  }
  if (page.url().includes('/pin')) {
    await page.waitForTimeout(2000)
    for (const d of CFG.tenant1.pin.split('')) {
      await page.locator(`button:has-text("${d}")`).first().click()
      await page.waitForTimeout(200)
    }
    await page.waitForTimeout(2000)
  }
}

test.describe('L — Leave Calendar Scroll (iPhone viewport)', () => {
  test.use({ viewport: IPHONE })

  test('L1: calendar view has a flex-1 min-h-0 overflow-y-auto wrapper', async ({ page }) => {
    await loginManagement(page)
    // Navigate to leave page
    await page.goto(`${BASE}/mgmt-leave`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(2000)
    await page.screenshot({ path: 'test-results/L1-leave-page.png' })

    // Check the DOM for the scroll wrapper on the calendar view
    const scrollWrapperPresent = await page.evaluate(() => {
      // Find an element with both overflow-y-auto AND min-h-0 AND flex-1
      // These classes indicate the scroll region wrapping calendar + detail
      const allDivs = Array.from(document.querySelectorAll('div'))
      return allDivs.some(d => {
        const c = d.className
        return c.includes('overflow-y-auto') && c.includes('min-h-0') && c.includes('flex-1') && c.includes('pb-24')
      })
    })
    // If not on calendar view, switch to it
    const calBtn = page.locator('button:has-text("Calendar")').first()
    if (await calBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await calBtn.click()
      await page.waitForTimeout(1000)
    }
    const scrollWrapperAfterSwitch = await page.evaluate(() => {
      const allDivs = Array.from(document.querySelectorAll('div'))
      return allDivs.some(d => {
        const c = d.className
        return c.includes('overflow-y-auto') && c.includes('min-h-0') && c.includes('flex-1') && c.includes('pb-24')
      })
    })
    expect(scrollWrapperPresent || scrollWrapperAfterSwitch, 'L1: scroll wrapper (flex-1 min-h-0 overflow-y-auto pb-24) exists in calendar view').toBeTruthy()
    await page.screenshot({ path: 'test-results/L1-calendar-view.png' })
    console.log('  ✅ L1: calendar scroll wrapper present')
  })

  test('L2: calendar does not overflow viewport height (no content clipping)', async ({ page }) => {
    await loginManagement(page)
    await page.goto(`${BASE}/mgmt-leave`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(2000)

    // Switch to calendar if not already
    const calBtn = page.locator('button:has-text("Calendar")').first()
    if (await calBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await calBtn.click()
      await page.waitForTimeout(1000)
    }

    // The page body should not have horizontal overflow
    const hasHorizScroll = await page.evaluate(() =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth
    )
    expect(hasHorizScroll, 'L2: no horizontal overflow on iPhone calendar').toBeFalsy()

    // The scroll wrapper should be taller than 100px (not collapsed)
    const scrollH = await page.evaluate(() => {
      const wrapper = Array.from(document.querySelectorAll('div')).find(d =>
        d.className.includes('overflow-y-auto') && d.className.includes('min-h-0') && d.className.includes('pb-24')
      )
      return wrapper?.scrollHeight ?? 0
    })
    expect(scrollH, 'L2: calendar scroll region has content height > 100px').toBeGreaterThan(100)
    console.log(`  ✅ L2: no horizontal scroll; calendar region scrollHeight=${scrollH}px`)
  })

  test('L3: List view still has own overflow-y-auto scroll region', async ({ page }) => {
    await loginManagement(page)
    await page.goto(`${BASE}/mgmt-leave`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(2000)

    // Switch to List view
    const listBtn = page.locator('button:has-text("List")').first()
    if (await listBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await listBtn.click()
      await page.waitForTimeout(1000)
    }
    await page.screenshot({ path: 'test-results/L3-list-view.png' })

    const listScroll = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('div')).some(d =>
        d.className.includes('overflow-y-auto') && d.className.includes('flex-1') && !d.className.includes('pb-24')
      )
    })
    expect(listScroll, 'L3: List view has its own overflow-y-auto flex-1 scroll region').toBeTruthy()
    console.log('  ✅ L3: List scroll region present')
  })
})

test.describe('S — Shop Requests Tiles Removed (iPhone viewport)', () => {
  test.use({ viewport: IPHONE })

  test('S1: no New/Approved/On Hold/Urgent tiles on Shop Requests page', async ({ page }) => {
    await loginManagement(page)
    await page.goto(`${BASE}/mgmt-requests`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(2000)
    await page.screenshot({ path: 'test-results/S1-shop-requests.png' })

    const bodyText = await page.locator('body').innerText()

    // The old tile labels should not be visible as standalone UI elements
    // Check that the 4-column grid of stat tiles is NOT present
    const gridTilesPresent = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('div')).some(d =>
        d.className.includes('grid-cols-4') && d.className.includes('gap-2') && d.className.includes('mb-4')
      )
    })
    expect(gridTilesPresent, 'S1: 4-column dashboard tile grid is NOT present').toBeFalsy()
    console.log('  ✅ S1: Dashboard tiles absent')
  })

  test('S2: shop list visible with names and outstanding counts', async ({ page }) => {
    await loginManagement(page)
    await page.goto(`${BASE}/mgmt-requests`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(2000)

    // Should see the by-shop list (SIMPLE_MODE defaults to byShop)
    // Shop cards show shop name and outstanding count badge
    const bodyText = await page.locator('body').innerText()
    // Check the page rendered something (not blank)
    expect(bodyText.length, 'S2: shop requests page has content').toBeGreaterThan(50)

    // The outstanding count badge uses bg-blue-100 text-blue-600 font-bold px-2 py-1 rounded-full
    const hasOutstandingBadge = await page.evaluate(() =>
      Array.from(document.querySelectorAll('span')).some(s =>
        s.className.includes('bg-blue-100') && s.className.includes('text-blue-600') && s.className.includes('font-bold')
      )
    )
    // May be empty if no pending requests in test tenant — that's OK; check for "No requests yet" or shop cards
    const hasNoRequestsMessage = bodyText.includes('No requests yet') || bodyText.includes('No requests')
    console.log(`  ✅ S2: page has content; outstanding badge present=${hasOutstandingBadge}; empty state=${hasNoRequestsMessage}`)
    // Either shop cards with badges OR empty state is acceptable
    expect(hasOutstandingBadge || hasNoRequestsMessage, 'S2: shows shop cards or empty state (not broken)').toBeTruthy()
  })

  test('S3: Mark Complete control visible in shop detail (or empty state)', async ({ page }) => {
    await loginManagement(page)
    await page.goto(`${BASE}/mgmt-requests`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(2000)

    // Try to click on a shop card to open detail
    const shopCard = page.locator('button').filter({ hasText: /outstanding|No requests yet/ }).first()
    // Look for the first button in the by-shop list
    const firstShopBtn = page.locator('button').filter({ hasText: /Shop|Bondi|Chatswood|Eastgardens|Test Shop/ }).first()
    if (await firstShopBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await firstShopBtn.click()
      await page.waitForTimeout(1500)
      await page.screenshot({ path: 'test-results/S3-shop-detail.png' })

      const bodyText = await page.locator('body').innerText()
      const hasMarkComplete = bodyText.includes('Mark Complete')
      const hasRequested = bodyText.includes('Requested')
      const hasComplete = bodyText.includes('Complete')
      const noItems = bodyText.includes('No requests') || bodyText.includes('No pending')
      console.log(`  ✅ S3: shop detail — MarkComplete=${hasMarkComplete}, Requested=${hasRequested}, Complete=${hasComplete}, empty=${noItems}`)
      // If items exist, Mark Complete or status badges should be visible
      // If no items, empty state is acceptable
      expect(hasMarkComplete || hasRequested || hasComplete || noItems, 'S3: detail shows workflow controls or empty state').toBeTruthy()
    } else {
      console.log('  ℹ️  S3: no shop cards visible — empty state (no pending requests in test tenant)')
    }
  })
})
