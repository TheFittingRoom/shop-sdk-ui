export interface Config {
  api: {
    baseUrl: string
    // Client-side abort timeout (ms) for the synchronous VTO request, which
    // blocks while the backend renders. Guards against a hung backend.
    vtoTimeoutMs: number
    // Delay (ms) before speculative VTO prefetch requests start, measured from
    // when the selected outfit is posted. A shopper still clicking through
    // sizes doesn't trigger a prefetch render after every pick. 0 = start with
    // the selection. Only takes effect when features.vtoPrefetch is true.
    vtoPrefetchDelayMs: number
    // avatarTimeoutMs: number
  }
  asset: {
    baseUrl: string
  }
  frames: {
    baseUrl: string
  }
  links: {
    appAppleStoreUrl: string
    appGooglePlayUrl: string
    // Linked from the sign-up checkbox, as the mobile app links them.
    termsOfServiceUrl: string
    privacyPolicyUrl: string
  }
  build: {
    version: string
    commitHash: string
  }
  features: {
    // When true, the SDK speculatively pre-fetches VTO compositions for
    // sizes/colors/outfits the user hasn't selected yet (the non-priority
    // requests). The priority request for the actively-selected item
    // always fires regardless. Off while debugging to keep request
    // traffic minimal.
    vtoPrefetch: boolean
  }
}

export enum EnvName {
  DEVELOPMENT = 'development',
  // No production backend exists yet. Kept in the enum so init() reaches
  // getConfig's error for it instead of reporting an invalid name.
  PRODUCTION = 'production',
  // The local-deployment Docker stack running on the developer's host.
  LOCAL = 'local',
}

const SHARED_CONFIG = {
  links: {
    // No country in the path, so it opens each shopper's own storefront.
    appAppleStoreUrl: 'https://apps.apple.com/app/id1577417373',
    // The app's new package id (was com.thefittingroom.marketplace, now
    // delisted).
    appGooglePlayUrl: 'https://play.google.com/store/apps/details?id=com.thefittingroom.app',
    termsOfServiceUrl: 'https://www.thefittingroom.tech/terms-of-service',
    privacyPolicyUrl: 'https://www.thefittingroom.tech/privacy-policy',
  },
  build: {
    version: `${process.env.BUILD_VERSION}`,
    commitHash: `${process.env.BUILD_COMMIT_HASH}`,
    date: `${process.env.BUILD_DATE}`,
  },
} as const

// The environments of the new infrastructure (dev, staging, production;
// WEB-109) have no hostnames yet: add them here when they do, with the API,
// the assets and the frames bases of each (WEB-123). Until then `development`
// is the current shared dev backend, which goes away with the old
// infrastructure.
const CONFIGS: Record<Exclude<EnvName, EnvName.PRODUCTION>, Config> = {
  [EnvName.DEVELOPMENT]: {
    api: {
      baseUrl: 'https://tfr.dev.thefittingroom.xyz',
      vtoTimeoutMs: 120000,
      vtoPrefetchDelayMs: 3000,
    },
    // Browser-facing reads of the old store's tfr-assets-dev bucket, addressed
    // path-style, so the bucket name is part of the base. Anonymous GET is
    // allowed; listing is not. At the move to the new infrastructure
    // (WEB-123) these become the public proxy's public/static/sdk/v5 and
    // public/generated, the layout the local profile already uses.
    asset: {
      baseUrl: 'https://objects.infra.thefittingroom.xyz/tfr-assets-dev/shop-sdk/assets/v5',
    },
    frames: {
      baseUrl: 'https://objects.infra.thefittingroom.xyz/tfr-assets-dev',
    },
    features: {
      vtoPrefetch: true,
    },
    ...SHARED_CONFIG,
  },
  [EnvName.LOCAL]: {
    api: {
      baseUrl: 'http://localhost:8080',
      vtoTimeoutMs: 120000,
      vtoPrefetchDelayMs: 3000,
    },
    asset: {
      baseUrl: 'http://localhost:9000/public/static/sdk/v5',
    },
    frames: {
      baseUrl: 'http://localhost:9000/public/generated',
    },
    features: {
      vtoPrefetch: true,
    },
    ...SHARED_CONFIG,
  },
}

export const getConfig = (envName: EnvName): Config => {
  if (envName === EnvName.PRODUCTION) {
    throw new Error('Environment "production" is not available yet; use "development"')
  }
  return CONFIGS[envName]
}
