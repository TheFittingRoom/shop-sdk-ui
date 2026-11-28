import type { IAuthManager } from '@/lib/auth'

/**
 * Test-only data hatch. Production callers MUST NOT set `InitParams.testHooks`.
 *
 * The e2e suite runs the real SDK against REST mocks (Playwright's page.route,
 * tests/e2e/mocks/api.ts); nothing here swaps an implementation.
 *
 * `device` overrides view.ts's Bowser/touch-based DeviceLayout detection, so
 * tests (or `?tfr-test-device=…` on the theme URL) can force a layout without
 * spoofing user-agent and touch capability.
 * `onAuth` receives the auth manager once it is set up, so the host page can
 * sign in or refresh the profile while widgets stay mounted.
 */
export interface TestHooks {
  // `layout` is a string union of the DeviceLayout enum values; using a string
  // type here avoids a cycle (TestHooks → DeviceLayout → ... → TestHooks via
  // store.ts). view.ts casts to DeviceLayout at the use site.
  device?: {
    layout: 'mobile-portrait' | 'mobile-landscape' | 'tablet-portrait' | 'tablet-landscape' | 'desktop'
    // Defaults to `layout.startsWith('mobile')` when omitted.
    isMobileDevice?: boolean
  }
  onAuth?: (auth: IAuthManager) => void
}
