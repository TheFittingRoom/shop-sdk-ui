import type { Style } from '@/api/gen/responses'
import { getStyleByBrandExternalId } from '@/lib/api'

const recordCache: { [key: string]: Style | null } = {}
const styleLookups: { [key: string]: Promise<Style | null> } = {}

// getStyleByExternalId finds the style of the merchant product on this page
// (GET /v1/brands/:id/styles?external_id=…), or null when the brand has none
// for it. Cached for the page, misses included.
export async function getStyleByExternalId(brandId: number, externalId: string): Promise<Style | null> {
  const cacheKey = `getStyleByExternalId/${brandId}/${externalId}`
  if (cacheKey in recordCache) {
    return recordCache[cacheKey]
  }
  // Callers during a lookup share it rather than querying again.
  styleLookups[cacheKey] ??= getStyleByBrandExternalId(brandId, externalId)
    .then((record) => {
      // A product with no style is cached too, or every later lookup asks again.
      recordCache[cacheKey] = record
      return record
    })
    .finally(() => {
      delete styleLookups[cacheKey]
    })
  return styleLookups[cacheKey]
}
