import type { Size } from '@/lib/api'

export function getSizeLabelFromSize(size: Size): string | null {
  if (size.label) {
    return size.label
  }
  return size.size_value?.name ?? null
}

// Frame paths from the backend are bare (user-…/avatar-…/frames/…); older
// ones were full URLs pointing at the environment they were generated in. At
// the point of use we strip the host (if present) and prepend the configured
// base for the current environment.
export function applyFrameBaseUrl(url: string, baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  if (/^https?:\/\//i.test(url)) {
    const parsed = new URL(url)
    return `${cleanBase}${parsed.pathname}${parsed.search}${parsed.hash}`
  }
  return `${cleanBase}${url.startsWith('/') ? '' : '/'}${url}`
}
