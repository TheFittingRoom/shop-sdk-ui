import type { SignUp as SignUpRequest } from '@/api/gen/requests'
import type { AuthSession, Me } from '@/api/gen/responses'
import { getLogger } from '@/lib/logger'
import { getStaticData } from '@/lib/store'

// Accounts and sessions are the backend's own (WEB-109; Firebase until SDK 6).
// Signing in gets an opaque session token, kept in localStorage per storefront
// origin and sent as a bearer token. The shopper's profile is GET /v1/me.

// AuthUser is who is signed in.
export interface AuthUser {
  uid: string
  email: string
}

// UserProfile is GET /v1/me: profile, avatar status and the latest avatar's
// frames.
export type UserProfile = Me

export type SignUpParams = SignUpRequest

// AuthError is a failed account call, with the HTTP status and the backend's
// message, so a form can tell "email exists" (409) from a bad password (401).
export class AuthError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'AuthError'
    this.status = status
  }
}

export interface IAuthManager {
  // Listeners are called at once with the current value, then on every change.
  addAuthStateChangeListener(callback: (authUser: AuthUser | null) => void): () => void
  removeAuthStateChangeListener(callback: (authUser: AuthUser | null) => void): void
  addUserProfileChangeListener(callback: (userProfile: UserProfile | null) => void): () => void
  removeUserProfileChangeListener(callback: (userProfile: UserProfile | null) => void): void
  getAuthUser(): AuthUser | null
  // The session token. Throws when signed out.
  getAuthToken(): Promise<string>
  getUserProfile(): Promise<UserProfile | null>
  // Fetches GET /v1/me again and publishes it.
  refreshProfile(): Promise<void>
  // Publishes a profile the caller already has (PATCH /v1/me answers with it).
  setUserProfile(profile: UserProfile): void
  login(email: string, password: string): Promise<AuthUser>
  signUp(params: SignUpParams): Promise<AuthUser>
  logout(): Promise<void>
  sendPasswordResetEmail(email: string): Promise<void>
  // The backend refused the session (401): it was signed out elsewhere, or
  // revoked by a password change. Forget it.
  handleUnauthorized(): void
}

// SESSION_KEY holds the session token. One per storefront origin, as
// localStorage is; versioned so a change of format starts clean.
export const SESSION_KEY = 'tfr:session:v1'

// AVATAR_PENDING_POLL_MS: while the shopper's avatar is rendering, GET /v1/me
// is polled this often to learn when it is ready (there are no push
// notifications: those would go through Firebase). The render takes 10-15 s
// on sim-vis's current generator (tfr-backend config, simvis
// avatar_http_timeout_seconds), so 5 s finds it within a few seconds of
// finishing, for 2-3 requests per render.
export const AVATAR_PENDING_POLL_MS = 5000

const logger = getLogger('auth')

function readToken(): string | null {
  try {
    return window.localStorage.getItem(SESSION_KEY)
  } catch {
    return null
  }
}

function writeToken(token: string | null) {
  try {
    if (token) {
      window.localStorage.setItem(SESSION_KEY, token)
    } else {
      window.localStorage.removeItem(SESSION_KEY)
    }
  } catch (error) {
    logger.logWarn('Could not store the session', { error })
  }
}

export class AuthManager implements IAuthManager {
  private readonly baseUrl: string
  private token: string | null = null
  private authUser: AuthUser | null = null
  private userProfile: UserProfile | null = null
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private readonly authStateChangeListeners: Set<(authUser: AuthUser | null) => void> = new Set()
  private readonly userProfileChangeListeners: Set<(userProfile: UserProfile | null) => void> = new Set()

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl
  }

  // restore signs in with a stored session, if there is one and the backend
  // still accepts it. Called once by _init before listeners attach, so the
  // first state they see is the real one (no flash of "signed out").
  async restore(): Promise<void> {
    const token = readToken()
    if (!token) {
      return
    }
    this.token = token
    try {
      const me = await this.fetchMe()
      this.setSignedIn(token, me, false)
    } catch (error) {
      if (!(error instanceof AuthError && error.status === 401)) {
        logger.logWarn('Could not restore the session; signed out for now', { error })
      }
      this.token = null
      if (error instanceof AuthError && error.status === 401) {
        writeToken(null)
      }
    }
  }

  // Another tab signed in or out: follow it.
  watchOtherTabs() {
    window.addEventListener('storage', (event) => {
      if (event.key !== SESSION_KEY || event.newValue === this.token) {
        return
      }
      if (!event.newValue) {
        this.setSignedOut()
        return
      }
      const token = event.newValue
      this.token = token
      this.fetchMe()
        .then((me) => this.setSignedIn(token, me, false))
        .catch((error) => logger.logWarn('Could not follow a sign-in from another tab', { error }))
    })
    // A shopper who scanned in the app comes back to the storefront: their
    // new avatar shows without a reload.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.token) {
        void this.refreshProfile()
      }
    })
  }

  addAuthStateChangeListener(callback: (authUser: AuthUser | null) => void): () => void {
    this.authStateChangeListeners.add(callback)
    callback(this.authUser)
    return () => {
      this.authStateChangeListeners.delete(callback)
    }
  }

  removeAuthStateChangeListener(callback: (authUser: AuthUser | null) => void): void {
    this.authStateChangeListeners.delete(callback)
  }

  addUserProfileChangeListener(callback: (userProfile: UserProfile | null) => void): () => void {
    this.userProfileChangeListeners.add(callback)
    callback(this.userProfile)
    return () => {
      this.userProfileChangeListeners.delete(callback)
    }
  }

  removeUserProfileChangeListener(callback: (userProfile: UserProfile | null) => void): void {
    this.userProfileChangeListeners.delete(callback)
  }

  getAuthUser(): AuthUser | null {
    return this.authUser
  }

  async getAuthToken(): Promise<string> {
    if (!this.token) {
      throw new Error('No authenticated user')
    }
    return this.token
  }

  async getUserProfile(): Promise<UserProfile | null> {
    return this.userProfile
  }

  async refreshProfile(): Promise<void> {
    if (!this.token) {
      return
    }
    try {
      this.setUserProfile(await this.fetchMe())
    } catch (error) {
      if (error instanceof AuthError && error.status === 401) {
        this.handleUnauthorized()
        return
      }
      logger.logWarn('Could not refresh the profile', { error })
      this.schedulePoll()
    }
  }

  setUserProfile(profile: UserProfile): void {
    this.userProfile = profile
    this.userProfileChangeListeners.forEach((callback) => callback(profile))
    this.schedulePoll()
  }

  async login(email: string, password: string): Promise<AuthUser> {
    const session = await this.post<AuthSession>('/v1/auth/sign-in', { email, password })
    this.setSignedIn(session.token, session.user, true)
    return this.authUser as AuthUser
  }

  async signUp(params: SignUpParams): Promise<AuthUser> {
    const session = await this.post<AuthSession>('/v1/auth/sign-up', params)
    this.setSignedIn(session.token, session.user, true)
    return this.authUser as AuthUser
  }

  async logout(): Promise<void> {
    const token = this.token
    this.setSignedOut()
    if (token) {
      // Ends the session on the backend too. Signed out here either way.
      try {
        await this.request('POST', '/v1/auth/sign-out', undefined, token)
      } catch (error) {
        logger.logWarn('Sign-out request failed', { error })
      }
    }
  }

  async sendPasswordResetEmail(email: string): Promise<void> {
    // Always 202: the answer doesn't say whether the email has an account. The
    // link opens the company website's reset page.
    await this.post('/v1/auth/password-reset', { email })
  }

  handleUnauthorized(): void {
    if (this.token) {
      logger.logInfo('The session is no longer valid; signed out')
      this.setSignedOut()
    }
  }

  private setSignedIn(token: string, me: Me, store: boolean) {
    this.token = token
    if (store) {
      writeToken(token)
    }
    this.authUser = { uid: me.id, email: me.email }
    this.authStateChangeListeners.forEach((callback) => callback(this.authUser))
    this.setUserProfile(me)
  }

  private setSignedOut() {
    this.clearPoll()
    this.token = null
    writeToken(null)
    const wasSignedIn = this.authUser !== null
    this.authUser = null
    this.userProfile = null
    if (wasSignedIn) {
      this.authStateChangeListeners.forEach((callback) => callback(null))
      this.userProfileChangeListeners.forEach((callback) => callback(null))
    }
  }

  // schedulePoll polls GET /v1/me while the avatar is rendering, and stops
  // otherwise.
  private schedulePoll() {
    this.clearPoll()
    if (this.token && this.userProfile?.avatar_status === 'PENDING') {
      this.pollTimer = setTimeout(() => {
        this.pollTimer = null
        void this.refreshProfile()
      }, AVATAR_PENDING_POLL_MS)
    }
  }

  private clearPoll() {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer)
      this.pollTimer = null
    }
  }

  private fetchMe(): Promise<Me> {
    return this.request<Me>('GET', '/v1/me', undefined, this.token)
  }

  private post<T>(endpoint: string, body: unknown): Promise<T> {
    return this.request<T>('POST', endpoint, body, null)
  }

  private async request<T>(method: string, endpoint: string, body: unknown, token: string | null): Promise<T> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token) {
      headers.Authorization = `Bearer ${token}`
    }
    const response = await fetch(`${this.baseUrl}${endpoint}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) {
      let message = `request failed with status ${response.status}`
      try {
        const data = await response.json()
        if (data && typeof data.error === 'string') {
          message = data.error
        }
      } catch {
        // No JSON body.
      }
      throw new AuthError(response.status, message)
    }
    if (response.status === 202 || response.status === 204) {
      return undefined as T
    }
    return (await response.json()) as T
  }
}

let authManager: AuthManager | null = null

export function getAuthManager(): IAuthManager {
  if (!authManager) {
    throw new Error('Auth not initialized. Call _init first.')
  }
  return authManager
}

export async function _init() {
  const { config, testHooks } = getStaticData()
  authManager = new AuthManager(config.api.baseUrl)
  await authManager.restore()
  authManager.watchOtherTabs()
  // Test-only: hands the auth manager to the e2e host page, so a test can
  // sign in or refresh the profile while an overlay stays open.
  testHooks?.onAuth?.(authManager)
}
