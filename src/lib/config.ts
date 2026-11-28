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
  STAGING = 'staging',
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

// The new infrastructure's environments (WEB-123). Each one's hosts are
// <service>.<env>.thefittingroom.tech, and its files host serves the object
// store from its root, so public paths keep their public/ prefix, as on the
// local stack: the SDK's images under public/static/sdk/v5, frames under
// public/generated. An environment's frames are only in its own store, so its
// API and files hosts must name the same environment.
type DeployedEnvLetter = 'd' | 's' | 'p'

const deployedConfig = (env: DeployedEnvLetter): Config => ({
  api: {
    baseUrl: `https://api.${env}.thefittingroom.tech`,
    vtoTimeoutMs: 120000,
    vtoPrefetchDelayMs: 3000,
  },
  asset: {
    baseUrl: `https://files.${env}.thefittingroom.tech/public/static/sdk/v5`,
  },
  frames: {
    baseUrl: `https://files.${env}.thefittingroom.tech/public/generated`,
  },
  features: {
    vtoPrefetch: true,
  },
  ...SHARED_CONFIG,
})

const CONFIGS: Record<EnvName, Config> = {
  [EnvName.DEVELOPMENT]: deployedConfig('d'),
  [EnvName.STAGING]: deployedConfig('s'),
  [EnvName.PRODUCTION]: deployedConfig('p'),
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

export const getConfig = (envName: EnvName): Config => CONFIGS[envName]
