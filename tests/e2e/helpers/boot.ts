import type { Page } from '@playwright/test'
import {
  FakeAccounts,
  installApiMocks,
  type ApiMockOverrides,
  type TestAccount,
  type TestProfile,
  type TestStyle,
} from '../mocks/api'
import {
  TEST_BRAND_ID,
  TEST_CURRENT_PRODUCT,
  TEST_EMAIL,
  TEST_SESSION_TOKEN,
  TEST_UID,
  TEST_USER_PROFILE,
} from '../fixtures/seed'

// The SDK's session key (src/lib/auth.ts SESSION_KEY).
const SESSION_KEY = 'tfr:session:v1'

export interface BootSdkOptions {
  // Override pieces of the default test config. Anything not specified gets
  // the happy-path defaults from fixtures/seed.ts.
  brandId?: number
  currentProduct?: typeof TEST_CURRENT_PRODUCT | null
  // Extra products resolvable through the merchant `productLookup` callback,
  // beyond `currentProduct`. Needed whenever a test has fitting-room items for
  // products other than the one "being viewed" — e.g. two selectable rail
  // cards. host.html already merges these into its lookup catalog.
  productCatalog?: (typeof TEST_CURRENT_PRODUCT)[]
  loggedIn?: boolean // default true: the standard test user, signed in
  // The signed-in user's profile; default TEST_USER_PROFILE (has an avatar).
  profile?: TestProfile
  // Further accounts the sign-in form can sign in to. An account without a
  // profile has none (GET /v1/me 404) until the test sets one.
  accounts?: TestAccount[]
  apiOverrides?: ApiMockOverrides
  // Styles the backend's lookup (GET /v1/brands/:id/styles?external_id=)
  // finds, by brand_id and external_id. See fixtures/seed.ts for ready-made
  // shapes (e.g. TEST_SEEDED_STYLE).
  styles?: TestStyle[]
  // Help popups (src/lib/help-tips.ts) are marked seen before boot unless this
  // is true: they sit over the controls other specs click. help-tips.spec.ts
  // opts in.
  helpTips?: boolean
}

// Every HelpTipId in src/lib/help-tips.ts.
const ALL_HELP_TIPS = [
  'fitting_room_icon',
  'add_to_fitting_room',
  'fitting_room_card',
  'fitting_room_try_it_on',
  'avatar_rotate',
  'sheet_swipe_up',
  'sheet_expand_item',
  'try_on_back',
  'detail_expand_item',
]

/**
 * Boot the SDK in the test host fixture with sensible defaults. Returns once
 * `init(...)` has resolved (signalled by the `tfr:test:init-complete` event
 * the host fixture dispatches).
 */
export async function bootSdk(page: Page, options: BootSdkOptions = {}): Promise<FakeAccounts> {
  const {
    brandId = TEST_BRAND_ID,
    currentProduct = TEST_CURRENT_PRODUCT,
    productCatalog,
    loggedIn = true,
    profile = TEST_USER_PROFILE,
    apiOverrides,
    styles,
    accounts,
    helpTips = false,
  } = options

  const backend = new FakeAccounts()
  backend.addAccount({ uid: TEST_UID, email: TEST_EMAIL, token: TEST_SESSION_TOKEN, profile }, loggedIn)
  for (const account of accounts ?? []) {
    backend.addAccount(account)
  }
  backend.styles = styles ?? []
  await installApiMocks(page, apiOverrides, backend)

  if (loggedIn) {
    await page.addInitScript(
      ({ key, token }) => {
        window.localStorage.setItem(key, token)
      },
      { key: SESSION_KEY, token: TEST_SESSION_TOKEN },
    )
  }

  if (!helpTips) {
    await page.addInitScript((ids) => {
      window.localStorage.setItem('tfr:help-tips:v1', JSON.stringify(Object.fromEntries(ids.map((id) => [id, true]))))
    }, ALL_HELP_TIPS)
  }

  // Build the test config and stash it on `window` BEFORE the page's inline
  // script runs. The fixture HTML reads `__TFR_TEST_CONFIG__` and threads it
  // into `init({ ..., testHooks })`.
  await page.addInitScript(
    ({ brandId, currentProduct, productCatalog }) => {
      ;(window as unknown as { __TFR_TEST_CONFIG__: unknown }).__TFR_TEST_CONFIG__ = {
        brandId,
        // local (localhost:8080), so a request a test forgot to mock goes
        // nowhere real. It used to be the demo server's, retired 2026-11.
        environment: 'local',
        currentProduct,
        productCatalog,
        testHooks: {},
      }
    },
    { brandId, currentProduct, productCatalog: productCatalog ?? null },
  )

  await page.goto('/tests/e2e/fixtures/host.html')

  // The fixture dispatches `tfr:test:init-complete` once init() resolves.
  await page.waitForFunction(
    () => (window as unknown as { __TFR_TEST_INIT_OK__?: boolean }).__TFR_TEST_INIT_OK__ === true,
    undefined,
    {
      timeout: 10_000,
    },
  )
  return backend
}

// The auth manager the host page exposes (fixtures/host.html), for changes
// made while an overlay stays open.
interface TestAuth {
  login(email: string, password: string): Promise<unknown>
  refreshProfile(): Promise<void>
}

// signInWithoutClosing signs in as another account the way the sign-in form
// would, without the form.
export function signInWithoutClosing(page: Page, email: string) {
  return page.evaluate(async (email) => {
    await (window as unknown as { __TFR_TEST_AUTH__: TestAuth }).__TFR_TEST_AUTH__.login(email, 'password')
  }, email)
}

// setProfile changes what GET /v1/me answers for uid, and has the SDK fetch it
// (as its poll, or the tab becoming visible, would).
export async function setProfile(page: Page, backend: FakeAccounts, uid: string, profile: TestProfile) {
  backend.setProfile(uid, profile)
  await page.evaluate(async () => {
    await (window as unknown as { __TFR_TEST_AUTH__: TestAuth }).__TFR_TEST_AUTH__.refreshProfile()
  })
}
