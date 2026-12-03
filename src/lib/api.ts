import type {
  ColorwaySizeAsset,
  DemoAvatar,
  Me,
  MeasurementLocationFit as GenMeasurementLocationFit,
  Size,
  Style,
  SizeFit as GenSizeFit,
  SizeFitRecommendation as GenSizeFitRecommendation,
  StyleCategory,
  StyleCategoryGroup,
  VtoCompositionResponse,
} from '@/api/gen/responses'
import type { UserProfile } from '@/lib/auth'
import { getAuthManager } from '@/lib/auth'
import { getStaticData, useMainStore } from '@/lib/store'
import type { DemoGender } from '@/lib/user-avatar'
import { AvatarKeyTracker, avatarKey } from '@/lib/user-avatar'

export enum FitClassification {
  FORM_FITTING = 'form_fitting',
  SLIM_FIT = 'slim_fit',
  REGULAR_FIT = 'regular_fit',
  RELAXED_FIT = 'relaxed_fit',
  OVERSIZED_FIT = 'oversized_fit',
}

export enum MeasurementLocation {
  NECK_BASE = 'neck_base',
  ACROSS_SHOULDER = 'across_shoulder',
  CENTER_BACK_NECK_TO_WRIST = 'cb_neck_to_wrist',
  SLEEVE_LENGTH_FROM_SHOULDER_POINT = 'sleeve_length_from_shoulder_point',
  BUST = 'bust',
  WAIST = 'waist',
  LOW_WAIST = 'low_waist',
  LOW_HIP = 'low_hip',
  HIGH_HIP = 'high_hip',
  THIGH = 'thigh',
  INSEAM = 'inseam',
  HSP_TO_LOW_HIP = 'hsp_to_low_hip',
  HSP_TO_CROTCH = 'hsp_to_crotch',
  LOW_HIP_BOTTOMS = 'low_hip_bottoms',
  HIGH_HIP_BOTTOMS = 'high_hip_bottoms',
}

export enum Fit {
  TOO_TIGHT = 'too_tight',
  TIGHT = 'tight',
  SLIGHTLY_TIGHT = 'slightly_tight',
  PERFECT_FIT = 'perfect_fit',
  SLIGHTLY_LOOSE = 'slightly_loose',
  LOOSE = 'loose',
  OVERSIZED = 'oversized',
  TOO_SHORT = 'too_short',
  SHORT = 'short',
  SLIGHTLY_SHORT = 'slightly_short',
  SLIGHTLY_LONG = 'slightly_long',
  LONG = 'long',
  TOO_LONG = 'too_long',
}

export interface MeasurementLocationFit extends GenMeasurementLocationFit {
  measurement_location: MeasurementLocation
  fit: Fit
}

export interface SizeFit extends GenSizeFit {
  measurement_location_fits: MeasurementLocationFit[]
}

export interface SizeFitRecommendation extends GenSizeFitRecommendation {
  fit_classification: FitClassification
  fits: SizeFit[]
}

export type { ColorwaySizeAsset, Size }

let baseUrl: string
let responseCache: { [key: string]: unknown } = {}

export function _init() {
  const { config } = getStaticData()
  baseUrl = config.api.baseUrl

  updateVtoOwner(useMainStore.getState().userProfile)
  useMainStore.subscribe((state, prevState) => {
    if (state.userIsLoggedIn !== prevState.userIsLoggedIn) {
      clearApiCache()
    }
    updateVtoOwner(state.userProfile)
  })
}

export function clearApiCache() {
  responseCache = {}
}

interface ApiRequestParams {
  useCache?: boolean
  useToken?: boolean
  method: RequestInit['method']
  endpoint: string
  body?: Record<string, unknown>
  // Abort the request after this many ms. Used by long-running synchronous
  // endpoints (VTO) so a hung backend doesn't leave the request pending
  // forever. Omitted = no client-side timeout (browser default).
  timeoutMs?: number
}

// ApiError is a failed API call, with its HTTP status: a 404 can mean "none"
// to the caller, and a 401 has already signed the shopper out.
export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function execApiRequest<T>(params: ApiRequestParams): Promise<T> {
  const authManager = getAuthManager()
  const { useCache, useToken, method, endpoint, body, timeoutMs } = params

  const url = `${baseUrl}${endpoint}`

  if (useCache && responseCache[url]) {
    return responseCache[url] as T
  }

  const options: RequestInit = {
    method,
    headers: { 'Content-Type': 'application/json' },
  }
  if (useToken) {
    const token = await authManager.getAuthToken()
    options.headers = {
      ...options.headers,
      Authorization: `Bearer ${token}`,
    }
  }
  if (body) {
    options.body = JSON.stringify(body)
  }

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined
  if (timeoutMs && timeoutMs > 0) {
    const controller = new AbortController()
    options.signal = controller.signal
    timeoutHandle = setTimeout(() => controller.abort(), timeoutMs)
  }

  let response: Response
  try {
    response = await fetch(url, options)
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle)
    }
  }

  if (!response.ok) {
    // The backend no longer accepts the session (signed out elsewhere, or a
    // password change ended it): the shopper is signed out here too.
    if (response.status === 401 && useToken) {
      authManager.handleUnauthorized()
    }
    // Surface the backend's error message (helpers.Error returns
    // `{"error": "..."}`) so callers can show something meaningful.
    let detail = ''
    try {
      const errBody = await response.json()
      if (errBody && typeof errBody.error === 'string') {
        detail = errBody.error
      }
    } catch {
      // Body absent or not JSON — fall back to the status code.
    }
    throw new ApiError(response.status, detail || `API request failed with status ${response.status}`)
  }
  let data: T
  if (response.status === 204) {
    data = { noResponse: true } as T
  } else {
    data = (await response.json()) as T
  }

  if (useCache) {
    responseCache[url] = data
  }

  return data
}

export async function getSizeRecommendation(styleId: number): Promise<SizeFitRecommendation> {
  return await execApiRequest<SizeFitRecommendation>({
    useCache: true,
    useToken: true,
    method: 'GET',
    endpoint: `/v1/styles/${styleId}/recommendation`,
  })
}

export async function getStyleCategories(): Promise<StyleCategory[]> {
  return await execApiRequest<StyleCategory[]>({
    useCache: true,
    useToken: true,
    method: 'GET',
    endpoint: '/v1/style-categories',
  })
}

export async function getStyleCategoryGroups(): Promise<StyleCategoryGroup[]> {
  return await execApiRequest<StyleCategoryGroup[]>({
    useCache: true,
    useToken: true,
    method: 'GET',
    endpoint: '/v1/style-category-groups',
  })
}

// getStyleByBrandExternalId finds a brand's style by the merchant's product
// id, or null when the brand has none (404). Shoppers see published styles
// only.
export async function getStyleByBrandExternalId(brandId: number, externalId: string): Promise<Style | null> {
  try {
    return await execApiRequest<Style>({
      useToken: true,
      method: 'GET',
      endpoint: `/v1/brands/${brandId}/styles?external_id=${encodeURIComponent(externalId)}`,
    })
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null
    }
    throw error
  }
}

// patchMeGender sets the signed-in user's gender, which picks their demo
// avatar (for accounts created without one, e.g. in the app). Answers with
// the updated profile.
export async function patchMeGender(gender: DemoGender): Promise<Me> {
  return await execApiRequest<Me>({
    useToken: true,
    method: 'PATCH',
    endpoint: '/v1/me',
    body: { gender },
  })
}

// getDemoAvatar returns the demo avatar lent to shoppers without one of their
// own: bare frame paths, like a user's avatar_frames.
export async function getDemoAvatar(gender: DemoGender): Promise<DemoAvatar> {
  return await execApiRequest<DemoAvatar>({
    useCache: true,
    useToken: true,
    method: 'GET',
    endpoint: `/v1/demo-avatars/${gender}`,
  })
}

export type VtoCompositionItem = {
  colorway_size_asset_id: number
  untucked?: boolean
}

// A VTO render (and a size recommendation) belongs to the signed-in user and
// the avatar it was computed on: their own latest one, or the demo avatar they
// borrow until they scan (see src/lib/user-avatar.ts). The owner generation
// moves on when the user or that avatar changes, and the caches of its results
// — the in-flight map below, useVtoRequests, the response cache, and the
// product data in the store (product.ts) — are scoped to it.
let vtoOwnerGeneration = 0
const avatarTracker = new AvatarKeyTracker()

function updateVtoOwner(profile: UserProfile | null) {
  const uid = getAuthManager().getAuthUser()?.uid ?? null
  if (avatarTracker.update(uid, avatarKey(profile, uid))) {
    vtoOwnerGeneration += 1
    clearApiCache()
  }
}

export function getVtoOwnerGeneration(): number {
  return vtoOwnerGeneration
}

// In-flight VTO requests keyed by owner + canonical composition key. A second
// identical requestVto() call while one is still in flight returns the
// existing promise instead of issuing another POST — a strong guarantee
// that the SDK never has duplicate in-flight VTO requests. Living in the
// API layer means the guarantee holds across every caller (both VTO
// overlays). The entry is removed once the request settles, so a later
// retry can re-issue.
//
// The owner is part of the key because a request still in flight when a
// shopper signs out, or replaces their avatar, must not be handed to the
// next owner.
const inFlightVtoRequests = new Map<string, Promise<VtoCompositionResponse>>()

// canonicalVtoKey builds a stable key from the request items, sorted by
// (colorway_size_asset_id, untucked) so submission order doesn't matter —
// the same ordering the backend hashes into the composition token.
function canonicalVtoKey(items: VtoCompositionItem[]): string {
  const normalized = items
    .map((i) => ({ csa: i.colorway_size_asset_id, untucked: !!i.untucked }))
    .sort((a, b) => a.csa - b.csa || Number(a.untucked) - Number(b.untucked))
  return JSON.stringify(normalized)
}

// requestVto dispatches a 1..MAX_OUTFIT_ITEMS-garment VTO composition. The endpoint is
// synchronous: the backend calls sim-vis inline and returns the rendered
// frame paths directly, so the resolved VtoCompositionResponse already
// carries `frames`. A render failure surfaces as a rejected promise
// (HTTP 500 → thrown Error with the backend's message).
//
// Identical concurrent calls are deduped: while a composition's request is
// in flight, callers share one promise and one POST.
export function requestVto(items: VtoCompositionItem[]): Promise<VtoCompositionResponse> {
  const key = `${vtoOwnerGeneration}|${canonicalVtoKey(items)}`
  const existing = inFlightVtoRequests.get(key)
  if (existing) {
    return existing
  }

  const promise = execApiRequest<VtoCompositionResponse>({
    useToken: true,
    method: 'POST',
    endpoint: '/v1/vto-compositions',
    body: { items },
    timeoutMs: getStaticData().config.api.vtoTimeoutMs,
  }).finally(() => {
    inFlightVtoRequests.delete(key)
  })
  inFlightVtoRequests.set(key, promise)
  return promise
}
