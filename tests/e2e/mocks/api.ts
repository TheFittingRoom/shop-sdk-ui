import type { Page, Route } from '@playwright/test'
import type { SignUp } from '../../../src/api/gen/requests'
import type { Me } from '../../../src/api/gen/responses'
import {
  EMPTY_SIZE_RECOMMENDATION,
  EMPTY_STYLE_CATEGORIES,
  EMPTY_STYLE_CATEGORY_GROUPS,
  TEST_VTO_COMPOSITION,
  testDemoAvatar,
} from '../fixtures/seed'

// Per-test override hooks. Each receives the matched Route — call .fulfill /
// .abort / .continue as needed. Omit a key to use the default fixture.
export interface ApiMockOverrides {
  sizeRecommendation?: (route: Route) => Promise<void> | void
  styleCategories?: (route: Route) => Promise<void> | void
  styleCategoryGroups?: (route: Route) => Promise<void> | void
  vtoComposition?: (route: Route) => Promise<void> | void
  // POST /v1/auth/sign-up and PATCH /v1/me. Default: FakeAccounts answers.
  signUp?: (route: Route) => Promise<void> | void
  patchMe?: (route: Route) => Promise<void> | void
  // GET /v1/demo-avatars/:gender. Default: testDemoAvatar(gender).
  demoAvatar?: (route: Route) => Promise<void> | void
  frames?: (route: Route) => Promise<void> | void
}

// 1x1 transparent PNG. Frame requests (avatar + VTO) hit `applyFrameBaseUrl`
// which prepends `config.frames.baseUrl` — so the catch-all matches any host
// once the path suffix is .png/.jpg/etc.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

/**
 * Install REST-API mocks on the page. Routes are matched by path-suffix
 * regex so they work regardless of which `config.api.baseUrl` (demo / local /
 * dev / prod) the SDK is configured against.
 *
 * Order matters: more specific routes are registered first. Playwright tries
 * the most recently added route first when multiple match.
 */
export async function installApiMocks(
  page: Page,
  overrides: ApiMockOverrides = {},
  accounts: FakeAccounts = new FakeAccounts(),
): Promise<void> {
  await accounts.install(page, overrides)

  await page.route(/\/v1\/styles\/\d+\/recommendation$/, (route) => {
    if (overrides.sizeRecommendation) {
      return overrides.sizeRecommendation(route)
    }
    return route.fulfill({ json: EMPTY_SIZE_RECOMMENDATION })
  })

  await page.route(/\/v1\/style-categories$/, (route) => {
    if (overrides.styleCategories) {
      return overrides.styleCategories(route)
    }
    return route.fulfill({ json: EMPTY_STYLE_CATEGORIES })
  })

  await page.route(/\/v1\/style-category-groups$/, (route) => {
    if (overrides.styleCategoryGroups) {
      return overrides.styleCategoryGroups(route)
    }
    return route.fulfill({ json: EMPTY_STYLE_CATEGORY_GROUPS })
  })

  await page.route(/\/v1\/vto-compositions$/, (route) => {
    if (overrides.vtoComposition) {
      return overrides.vtoComposition(route)
    }
    return route.fulfill({ json: TEST_VTO_COMPOSITION })
  })

  await page.route(/\/v1\/demo-avatars\/[^/]+$/, (route) => {
    if (overrides.demoAvatar) {
      return overrides.demoAvatar(route)
    }
    const gender = route.request().url().split('/').pop() ?? ''
    return route.fulfill({ json: testDemoAvatar(gender) })
  })

  // Videos (the landing screen's intro video): an empty body is enough, the
  // tests only check what is requested and shown.
  await page.route(/\.mp4(\?.*)?$/i, (route) => route.fulfill({ contentType: 'video/mp4', body: '' }))

  // Catch-all for frame images. Must come last so the more specific REST
  // routes above take precedence.
  await page.route(/\.(png|jpg|jpeg|webp)(\?.*)?$/i, (route) => {
    if (overrides.frames) {
      return overrides.frames(route)
    }
    return route.fulfill({ contentType: 'image/png', body: PNG_1X1 })
  })
}

// ---------------------------------------------------------------------------
// FakeAccounts: the backend's accounts and sessions, as Playwright routes
// (WEB-109). The SDK under test is the real one; this answers what tfr-backend
// would: sign-in, sign-up, sign-out, password reset, GET and PATCH /v1/me, and
// the style lookup. A test changes what the backend holds (a new avatar, say)
// with setProfile, then makes the SDK fetch it (refreshProfile in boot.ts).
// ---------------------------------------------------------------------------

// A profile as a test writes it; id and email come from the account.
export type TestProfile = Omit<Me, 'id' | 'email' | 'role' | 'created_at'> & Partial<Pick<Me, 'role' | 'created_at'>>

// A style as a test seeds it: what the SDK reads, which the lookup matches on
// brand_id and external_id.
export interface TestStyle {
  brand_id: number
  external_id: string
  [field: string]: unknown
}

export interface TestAccount {
  uid: string
  email: string
  // The session token the account gets when it signs in.
  token: string
  // GET /v1/me for the account. An account without one answers 404 there
  // until the test sets it.
  profile?: TestProfile
}

function bearer(route: Route): string {
  const header = route.request().headers().authorization ?? ''
  return header.replace(/^Bearer /, '')
}

export class FakeAccounts {
  private readonly accounts: TestAccount[] = []
  private readonly sessions = new Map<string, string>() // token → uid
  private readonly profiles = new Map<string, TestProfile>()
  // Request bodies, for assertions.
  readonly signUps: SignUp[] = []
  // Statuses the next sign-ups fail with, in order (e.g. [500]); empty means
  // they go through.
  signUpFailures: number[] = []
  signUpAttempts = 0
  readonly signOuts: string[] = []
  meRequests = 0
  styleLookups = 0
  readonly signIns: string[] = []
  readonly patches: Record<string, unknown>[] = []
  readonly passwordResets: string[] = []
  // A style lookup answers with the style whose brand_id and external_id
  // match, or 404. Seeds carry only the fields the SDK reads.
  styles: TestStyle[] = []

  addAccount(account: TestAccount, signedIn = false) {
    this.accounts.push(account)
    if (account.profile) {
      this.profiles.set(account.uid, account.profile)
    }
    if (signedIn) {
      this.sessions.set(account.token, account.uid)
    }
  }

  // startSession makes token a session of uid, as a sign-in elsewhere does.
  startSession(token: string, uid: string) {
    this.sessions.set(token, uid)
  }

  // endSession forgets a session, as signing out elsewhere or a password
  // change does: the backend answers 401 to it from then on.
  endSession(token: string) {
    this.sessions.delete(token)
  }

  setProfile(uid: string, profile: TestProfile) {
    this.profiles.set(uid, profile)
  }

  me(uid: string): Me | null {
    const profile = this.profiles.get(uid)
    const account = this.accounts.find((a) => a.uid === uid)
    if (!profile || !account) {
      return null
    }
    return { role: 'user', created_at: '2026-01-01T00:00:00Z', ...profile, id: uid, email: account.email }
  }

  private session(route: Route): string | null {
    const token = bearer(route)
    return this.sessions.get(token) ?? null
  }

  async install(page: Page, overrides: ApiMockOverrides) {
    await page.route(/\/v1\/auth\/sign-in$/, (route) => {
      const { email, password } = route.request().postDataJSON() as { email: string; password: string }
      this.signIns.push(email)
      const account = this.accounts.find((a) => a.email === email)
      if (!account || !password) {
        return route.fulfill({ status: 401, json: { error: 'invalid email or password' } })
      }
      this.sessions.set(account.token, account.uid)
      const user = this.me(account.uid)
      return route.fulfill({ json: { token: account.token, user } })
    })

    await page.route(/\/v1\/auth\/sign-up$/, (route) => {
      if (overrides.signUp) {
        return overrides.signUp(route)
      }
      this.signUpAttempts += 1
      const failure = this.signUpFailures.shift()
      if (failure) {
        return route.fulfill({ status: failure, json: { error: 'boom' } })
      }
      const body = route.request().postDataJSON() as SignUp
      this.signUps.push(body)
      if (this.accounts.some((a) => a.email === body.email)) {
        return route.fulfill({ status: 409, json: { error: 'email exists' } })
      }
      const uid = `signup-${body.email}`
      const account: TestAccount = { uid, email: body.email, token: `token-${uid}` }
      this.addAccount(account, true)
      this.profiles.set(uid, {
        brand_id: 0,
        full_name: body.full_name,
        job: '',
        gender: body.gender ?? '',
        avatar_status: 'NOT_CREATED',
        avatar_gender: '',
        avatar_frames: [],
        is_gte_18: body.is_gte_18,
        is_tos_accepted: body.is_tos_accepted,
      })
      return route.fulfill({ status: 201, json: { token: account.token, user: this.me(uid) } })
    })

    await page.route(/\/v1\/auth\/sign-out$/, (route) => {
      const token = bearer(route)
      this.signOuts.push(token)
      this.sessions.delete(token)
      return route.fulfill({ status: 204, body: '' })
    })

    await page.route(/\/v1\/auth\/password-reset$/, (route) => {
      this.passwordResets.push((route.request().postDataJSON() as { email: string }).email)
      return route.fulfill({ status: 202, body: '' })
    })

    await page.route(/\/v1\/me$/, (route) => {
      this.meRequests += 1
      const uid = this.session(route)
      if (!uid) {
        return route.fulfill({ status: 401, json: { error: 'unauthorized' } })
      }
      if (route.request().method() === 'PATCH') {
        if (overrides.patchMe) {
          return overrides.patchMe(route)
        }
        const patch = route.request().postDataJSON() as Record<string, unknown>
        this.patches.push(patch)
        const profile = this.profiles.get(uid)
        if (profile) {
          this.profiles.set(uid, { ...profile, ...patch })
        }
      }
      const me = this.me(uid)
      return me ? route.fulfill({ json: me }) : route.fulfill({ status: 404, json: { error: 'user not found' } })
    })

    await page.route(/\/v1\/brands\/\d+\/styles\?external_id=/, (route) => {
      this.styleLookups += 1
      const url = new URL(route.request().url())
      const brandId = Number(url.pathname.split('/')[3])
      const externalId = url.searchParams.get('external_id')
      const style = this.styles.find((s) => s.brand_id === brandId && s.external_id === externalId)
      return style ? route.fulfill({ json: style }) : route.fulfill({ status: 404, json: { error: 'style not found' } })
    })
  }
}
