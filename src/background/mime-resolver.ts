import { SUPPORTED_EXTENSIONS, SUPPORTED_MIME_MAP, SupportedExtension } from '../core/constants';

export interface ExtensionResolutionResult {
  isKnown: boolean;
  extension: SupportedExtension | null;
  provisionalStem?: string;
}

/**
 * Extracts a supported image extension from a URL path, if present.
 * Case-insensitive, ignores query strings and hash anchors.
 */
export function extractExtensionFromUrl(rawUrl: string): SupportedExtension | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  try {
    // 1. Check Data URI MIME
    if (rawUrl.startsWith('data:image/')) {
      const mimeMatch = rawUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);/i);
      if (mimeMatch && mimeMatch[1]) {
        const mime = mimeMatch[1].toLowerCase();
        const mapped = SUPPORTED_MIME_MAP[mime];
        return mapped || null;
      }
      return null;
    }

    // 2. Parse URL pathname
    const parsed = new URL(rawUrl, 'http://localhost');
    const pathname = parsed.pathname.toLowerCase();

    // Match supported extensions at end of pathname: .jpg, .jpeg, .png, .webp, .avif, .gif
    for (const ext of SUPPORTED_EXTENSIONS) {
      if (pathname.endsWith(ext)) {
        return ext === '.jpeg' ? '.jpg' : ext;
      }
    }
  } catch {
    // Malformed URL
  }

  return null;
}

/**
 * Resolves a supported extension from a MIME type header.
 */
export function resolveExtensionFromMime(mimeType: string | undefined): SupportedExtension | null {
  if (!mimeType || typeof mimeType !== 'string') return null;
  const normalizedMime = mimeType.split(';')[0]?.trim().toLowerCase();
  if (!normalizedMime) return null;
  return SUPPORTED_MIME_MAP[normalizedMime] || null;
}

/**
 * Extracts a safe original filename stem from a URL pathname.
 * Returns null if the URL has no meaningful name or is a generic endpoint (image.php, view, download, asset).
 */
const GENERIC_FILENAME_STEMS = new Set([
  'image',
  'img',
  'picture',
  'photo',
  'view',
  'download',
  'asset',
  'media',
  'get',
  'show',
  'file',
  'index',
]);

export function extractOriginalFilenameStem(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) return null;

  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    const segments = parsed.pathname.split('/').filter(Boolean);
    const lastSegment = segments[segments.length - 1];
    if (!lastSegment) return null;

    // Strip extension if present
    const dotIndex = lastSegment.lastIndexOf('.');
    const rawStem = dotIndex !== -1 ? lastSegment.slice(0, dotIndex) : lastSegment;
    const cleanStem = decodeURIComponent(rawStem).trim();

    if (!cleanStem || cleanStem.length === 0) return null;
    if (GENERIC_FILENAME_STEMS.has(cleanStem.toLowerCase())) return null;

    // Check if purely numeric or random hex UUID
    if (/^[0-9]+$/.test(cleanStem)) return null;

    return cleanStem;
  } catch {
    return null;
  }
}
