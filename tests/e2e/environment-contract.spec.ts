import { expect, test, type ConsoleMessage } from '@playwright/test'
import { EnvName, getConfig } from '../../src/lib/config'
import { TEST_BRAND_ID, TEST_CURRENT_PRODUCT } from './fixtures/seed'

// Each backend writes frames to one environment's store, and its frame paths
// are only found there, so the (API host, asset paths) pairing is a contract,
// not a preference. The deployed hosts still read the old store's dev bucket;
// the local stack uses the new store's layout (public/static for the SDK's
// images, public/generated for frames; WEB-123). Add a row when a backend
// changes (the new infrastructure's environments, WEB-109/WEB-123).
interface AssetPaths {
  asset: string
  frames: string
}
const OLD_STORE_DEV: AssetPaths = { asset: '/tfr-assets-dev/shop-sdk/assets/v5', frames: '/tfr-assets-dev' }
const SUPPORTED: Record<string, AssetPaths> = {
  'tfr.dev.thefittingroom.xyz': OLD_STORE_DEV,
  'tfr-synteq.thefittingroom.xyz': OLD_STORE_DEV,
  'localhost:8080': { asset: '/public/static/sdk/v5', frames: '/public/generated' },
}

// Profiles that refuse to initialise because no backend serves them yet.
// Removing one from here puts it under the SUPPORTED table.
const UNAVAILABLE: EnvName[] = [EnvName.PRODUCTION]

for (const env of Object.values(EnvName)) {
  if (UNAVAILABLE.includes(env)) {
    test(`${env} has no backend yet and is rejected by getConfig`, () => {
      expect(() => getConfig(env)).toThrow('not available yet')
    })
    continue
  }

  test(`${env} pairs its API host with the store paths it writes to`, () => {
    const config = getConfig(env)
    const host = new URL(config.api.baseUrl).host
    expect(Object.keys(SUPPORTED), `${host} is not a supported backend`).toContain(host)

    const { asset, frames } = SUPPORTED[host]
    expect(new URL(config.asset.baseUrl).pathname).toBe(asset)
    expect(new URL(config.frames.baseUrl).pathname).toBe(frames)
  })
}

// The SDK logs failures as console.error(message, { error }); the Error inside
// the data object only comes through by evaluating the argument handle.
async function loggedErrorText(msg: ConsoleMessage): Promise<string> {
  const parts = await Promise.all(
    msg.args().map((arg) =>
      arg.evaluate((value) => {
        const nested = (value as { error?: unknown } | null)?.error
        const err = value instanceof Error ? value : nested
        return err instanceof Error ? err.message : String(value)
      }),
    ),
  )
  return parts.join(' ')
}

test('init with environment "demo" (the retired demo server) is refused', async ({ page }) => {
  const logged: Promise<string>[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      logged.push(loggedErrorText(msg))
    }
  })

  await page.addInitScript(
    ({ brandId, currentProduct }) => {
      ;(window as unknown as { __TFR_TEST_CONFIG__: unknown }).__TFR_TEST_CONFIG__ = {
        brandId,
        currentProduct,
        environment: 'demo',
        testHooks: {},
      }
    },
    { brandId: TEST_BRAND_ID, currentProduct: TEST_CURRENT_PRODUCT },
  )
  await page.goto('/tests/e2e/fixtures/host.html')

  await page.waitForFunction(
    () => {
      const w = window as unknown as { __TFR_TEST_INIT_OK__?: boolean; __TFR_TEST_INIT_ERROR__?: string }
      return w.__TFR_TEST_INIT_OK__ !== undefined || w.__TFR_TEST_INIT_ERROR__ !== undefined
    },
    undefined,
    { timeout: 10_000 },
  )

  const initOk = await page.evaluate(
    () => (window as unknown as { __TFR_TEST_INIT_OK__?: boolean }).__TFR_TEST_INIT_OK__,
  )
  expect(initOk).toBe(false)
  expect((await Promise.all(logged)).join('\n')).toContain('Invalid environment "demo"')
})

test('init with environment "production" fails instead of using another environment\'s backend', async ({ page }) => {
  const logged: Promise<string>[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      logged.push(loggedErrorText(msg))
    }
  })

  await page.addInitScript(
    ({ brandId, currentProduct }) => {
      ;(window as unknown as { __TFR_TEST_CONFIG__: unknown }).__TFR_TEST_CONFIG__ = {
        brandId,
        currentProduct,
        environment: 'production',
        testHooks: {},
      }
    },
    { brandId: TEST_BRAND_ID, currentProduct: TEST_CURRENT_PRODUCT },
  )
  await page.goto('/tests/e2e/fixtures/host.html')

  await page.waitForFunction(
    () => {
      const w = window as unknown as { __TFR_TEST_INIT_OK__?: boolean; __TFR_TEST_INIT_ERROR__?: string }
      return w.__TFR_TEST_INIT_OK__ !== undefined || w.__TFR_TEST_INIT_ERROR__ !== undefined
    },
    undefined,
    { timeout: 10_000 },
  )

  const initOk = await page.evaluate(
    () => (window as unknown as { __TFR_TEST_INIT_OK__?: boolean }).__TFR_TEST_INIT_OK__,
  )
  expect(initOk).toBe(false)
  expect((await Promise.all(logged)).join('\n')).toContain('"production" is not available yet')
})
