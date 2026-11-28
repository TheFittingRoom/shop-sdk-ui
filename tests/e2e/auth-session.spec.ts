import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { bootSdk } from './helpers/boot'
import { quickViewBoot } from './helpers/try-on'
import { TEST_DEMO_USER_PROFILE, TEST_EMAIL, TEST_SESSION_TOKEN, TEST_UID, TEST_USER_PROFILE } from './fixtures/seed'

// Accounts and sessions are the backend's own since SDK 6 (WEB-109): a
// session token in localStorage, the profile from GET /v1/me.

const SESSION_KEY = 'tfr:session:v1'
const watermark = (page: Page) => page.getByTestId('demo-watermark')
const storedSession = (page: Page) => page.evaluate((key) => window.localStorage.getItem(key), SESSION_KEY)

async function openQuickView(page: Page) {
  await page.getByRole('button', { name: /quick view/i }).click()
}

test('a stored session the backend no longer accepts is forgotten at load', async ({ page }) => {
  await page.addInitScript((key) => window.localStorage.setItem(key, 'tfr_s_revoked'), SESSION_KEY)
  await bootSdk(page, { loggedIn: false, ...quickViewBoot() })
  await openQuickView(page)
  await expect(page.getByRole('button', { name: 'Try it now, scan later' })).toBeVisible()
  expect(await storedSession(page)).toBeNull()
})

test('a 401 from the API signs the shopper out', async ({ page }) => {
  const boot = quickViewBoot()
  await bootSdk(page, {
    ...boot,
    apiOverrides: {
      ...boot.apiOverrides,
      sizeRecommendation: (route) => route.fulfill({ status: 401, json: { error: 'unauthorized' } }),
    },
  })
  expect(await storedSession(page)).toBe(TEST_SESSION_TOKEN)
  await openQuickView(page)
  await expect(page.getByRole('button', { name: 'Try it now, scan later' })).toBeVisible()
  expect(await storedSession(page)).toBeNull()
})

test('signing out ends the session on the backend and forgets it here', async ({ page }) => {
  const accounts = await bootSdk(page, quickViewBoot())
  await openQuickView(page)
  await page.getByRole('dialog').getByText('Sign out').click()
  await expect.poll(() => accounts.signOuts).toEqual([TEST_SESSION_TOKEN])
  expect(await storedSession(page)).toBeNull()
})

test('signing in keeps the session for the next page', async ({ page }) => {
  await bootSdk(page, {
    loggedIn: false,
    ...quickViewBoot(),
    accounts: [{ uid: 'uid-2', email: 'second@example.com', token: 'tfr_s_second', profile: TEST_USER_PROFILE }],
  })
  await openQuickView(page)
  await page.getByText('Sign in.', { exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('Email').fill('second@example.com')
  await dialog.getByPlaceholder('Password').fill('a-password')
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect.poll(() => storedSession(page)).toBe('tfr_s_second')
})

test('a wrong password says so and signs nobody in', async ({ page }) => {
  await bootSdk(page, { loggedIn: false, ...quickViewBoot() })
  await openQuickView(page)
  await page.getByText('Sign in.', { exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('Email').fill('nobody@example.com')
  await dialog.getByPlaceholder('Password').fill('a-password')
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(dialog.getByText('Incorrect email or password.')).toBeVisible()
  expect(await storedSession(page)).toBeNull()
})

test('forgot password asks the backend to email a reset link', async ({ page }) => {
  const accounts = await bootSdk(page, { loggedIn: false, ...quickViewBoot() })
  await openQuickView(page)
  await page.getByText('Sign in.', { exact: true }).click()
  await page.getByText('Forgot password?').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('Email').fill(TEST_EMAIL)
  await dialog.getByRole('button', { name: 'Send link' }).click()
  await expect(dialog.getByText('Link sent! Please check your email.')).toBeVisible()
  expect(accounts.passwordResets).toEqual([TEST_EMAIL])
})

test('while the avatar renders, the profile is polled until it is ready', async ({ page }) => {
  const accounts = await bootSdk(page, {
    profile: { ...TEST_DEMO_USER_PROFILE, avatar_status: 'PENDING' },
    ...quickViewBoot(),
  })
  await openQuickView(page)
  await expect(watermark(page)).toBeVisible()

  // The render finishes on the backend; nothing tells the SDK but its poll.
  accounts.setProfile(TEST_UID, TEST_USER_PROFILE)
  await expect(watermark(page)).toHaveCount(0, { timeout: 8000 })

  // Ready: the polling stops.
  const requests = accounts.meRequests
  await page.waitForTimeout(6000)
  expect(accounts.meRequests).toBe(requests)
})

test('without a render in progress, the profile is not polled', async ({ page }) => {
  const accounts = await bootSdk(page, { profile: TEST_DEMO_USER_PROFILE, ...quickViewBoot() })
  const requests = accounts.meRequests
  await page.waitForTimeout(6000)
  expect(accounts.meRequests).toBe(requests)
})

test('coming back to the tab fetches the profile again', async ({ page }) => {
  const accounts = await bootSdk(page, { profile: TEST_DEMO_USER_PROFILE, ...quickViewBoot() })
  await openQuickView(page)
  await expect(watermark(page)).toBeVisible()

  // Scanned in the app meanwhile; back on the storefront.
  accounts.setProfile(TEST_UID, TEST_USER_PROFILE)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(watermark(page)).toHaveCount(0)
})

test('signing out in another tab signs this one out', async ({ page, context }) => {
  await bootSdk(page, quickViewBoot())
  await openQuickView(page)
  await expect(page.getByRole('dialog').getByText('Sign out')).toBeVisible()

  const other = await context.newPage()
  await other.goto('/tests/e2e/fixtures/host.html')
  await other.evaluate((key) => window.localStorage.removeItem(key), SESSION_KEY)
  await expect(page.getByRole('button', { name: 'Try it now, scan later' })).toBeVisible()
})

test('signing in in another tab signs this one in', async ({ page, context }) => {
  const accounts = await bootSdk(page, { loggedIn: false, ...quickViewBoot() })
  await openQuickView(page)
  await expect(page.getByRole('button', { name: 'Try it now, scan later' })).toBeVisible()

  // The other tab signs in: the backend has the session, and the token lands
  // in the shared localStorage.
  accounts.startSession(TEST_SESSION_TOKEN, TEST_UID)
  const other = await context.newPage()
  await other.goto('/tests/e2e/fixtures/host.html')
  await other.evaluate(({ key, token }) => window.localStorage.setItem(key, token), {
    key: SESSION_KEY,
    token: TEST_SESSION_TOKEN,
  })
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as { __TFR_TEST_AUTH__: { getAuthUser(): { uid: string } | null } }
          ).__TFR_TEST_AUTH__.getAuthUser()?.uid ?? null,
      ),
    )
    .toBe(TEST_UID)
})

test("a product the brand has no style for is looked up once, and isn't asked about again", async ({ page }) => {
  const accounts = await bootSdk(page, { ...quickViewBoot(), styles: [] })
  await openQuickView(page)
  await page.waitForTimeout(500)
  const lookups = accounts.styleLookups
  expect(lookups).toBeGreaterThan(0)
  await page.keyboard.press('Escape')
  await openQuickView(page)
  await page.waitForTimeout(500)
  expect(accounts.styleLookups, 'the miss is cached').toBe(lookups)
})
