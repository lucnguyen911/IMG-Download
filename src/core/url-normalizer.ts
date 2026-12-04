/**
 * Conservative URL normalizer for duplicate image detection.
 * Only strips known marketing / analytics tracking query parameters.
 * Preserves all resource-significant parameters (dimensions, format, version, token, etc.).
 */

const TRACKING_PARAM_PREFIXES = ['utm_'];
const EXACT_TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'msclkid',
  '_ga',
  '_gl',
  'mc_eid',
  'yclid',
  'dclid',
  'igshid',
]);

/**
 * Checks if a query parameter key is a known tracking parameter.
 */
export function isTrackingParameter(key: string): boolean {
  const lowerKey = key.toLowerCase();
  if (EXACT_TRACKING_PARAMS.has(lowerKey)) {
    return true;
  }
  for (const prefix of TRACKING_PARAM_PREFIXES) {
    if (lowerKey.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes an image URL for per-project duplicate checking.
 * - Strips tracking query parameters (utm_*, fbclid, gclid, etc.)
 * - Strips hash/anchor fragment
 * - Sorts remaining search parameters deterministically
 * - Returns trimmed string for data: or blob: URIs
 */
export function normalizeImageUrl(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return '';
  }

  const trimmed = rawUrl.trim();

  // Data URIs or Blob URIs: return as-is (minus trailing whitespace)
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);

    // 1. Remove hash fragment
    parsed.hash = '';

    // 2. Filter query parameters
    const keysToRemove: string[] = [];
    for (const key of parsed.searchParams.keys()) {
      if (isTrackingParameter(key)) {
        keysToRemove.push(key);
      }
    }

    for (const key of keysToRemove) {
      parsed.searchParams.delete(key);
    }

    // 3. Sort remaining query parameters for deterministic string comparison
    parsed.searchParams.sort();

    return parsed.toString();
  } catch {
    // If URL constructor fails, fallback to sanitized raw string without fragment
    return trimmed.split('#')[0] || trimmed;
  }
}
