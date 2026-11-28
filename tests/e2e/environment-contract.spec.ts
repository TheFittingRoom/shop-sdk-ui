import { expect, test, type ConsoleMessage } from '@playwright/test'
import { EnvName, getConfig } from '../../src/lib/config'
import { TEST_BRAND_ID, TEST_CURRENT_PRODUCT } from './fixtures/seed'

// Each backend writes frames to its own environment's store, and its frame
// paths are only found there, so an environment's API, assets and frames
// bases are a contract, not a preference: the new infrastructure's hosts are
// <service>.<env>.thefittingroom.tech, and every store (local s3proxy
// included) serves the SDK's images under public/static/sdk/v5 and frames
// under public/generated (WEB-123). Pinned whole, so a host from another
// environment, or a path missing public/, fails here by name.
interface EnvUrls {
  api: string
  asset: string
  frames: string
}
const EXPECTED: Record<EnvName, EnvUrls> = {
  [EnvName.DEVELOPMENT]: {
    api: 'https://api.d.thefittingroom.tech',
    asset: 'https://files.d.thefittingroom.tech/public/static/sdk/v5',
    frames: 'https://files.d.thefittingroom.tech/public/generated',
  },
  [EnvName.STAGING]: {
    api: 'https://api.s.thefittingroom.tech',
    asset: 'https://files.s.thefittingroom.tech/public/static/sdk/v5',
    frames: 'https://files.s.thefittingroom.tech/public/generated',
  },
  [EnvName.PRODUCTION]: {
    api: 'https://api.p.thefittingroom.tech',
    asset: 'https://files.p.thefittingroom.tech/public/static/sdk/v5',
    frames: 'https://files.p.thefittingroom.tech/public/generated',
  },
  [EnvName.LOCAL]: {
    api: 'http://localhost:8080',
    asset: 'http://localhost:9000/public/static/sdk/v5',
    frames: 'http://localhost:9000/public/generated',
  },
}

for (const env of Object.values(EnvName)) {
  test(`${env} pairs its API with its own environment's store`, () => {
    const config = getConfig(env)
    expect({ api: config.api.baseUrl, asset: config.asset.baseUrl, frames: config.frames.baseUrl }).toEqual(
      EXPECTED[env],
    )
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
