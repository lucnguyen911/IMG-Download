import { PATH_LIMITS } from './constants';

// Characters forbidden in Windows filenames & path injection: < > : " / \ | ? * and control chars 0x00-0x1F, 0x7F
const ILLEGAL_CHARS_REGEX = /[<>:"/\\|?*\x00-\x1F\x7F]/g;
// Windows reserved filenames (case-insensitive)
const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

// JavaScript Object prototype property names that could cause prototype pollution or property collision
const JS_RESERVED_PROPERTIES = new Set([
  'CONSTRUCTOR',
  'TOSTRING',
  'VALUEOF',
  'HASOWNPROPERTY',
  'ISPROTOTYPEOF',
  'PROPERTYISENUMERABLE',
  'TOLOCALESTRING',
  '__PROTO__',
  'PROTOTYPE',
]);

/**
 * Sanitizes a project name to ensure it forms a single, safe relative directory name.
 * - Strips directory traversal (.. / \)
 * - Replaces illegal filesystem characters with '_'
 * - Trims leading and trailing spaces and dots
 * - Caps length to MAX_PROJECT_NAME_LENGTH (50 chars)
 * - Returns a fallback name if input resolves to empty string
 */
export function sanitizeProjectName(
  input: string,
  fallback = 'Project'
): string {
  if (!input || typeof input !== 'string') {
    return fallback;
  }

  // 1. Normalize unicode
  let clean = input.normalize('NFKC');

  // 2. Remove any path traversal tokens like ".."
  clean = clean.replace(/\.{2,}/g, '');

  // 3. Replace slashes, backslashes, colons, and illegal characters with '_'
  clean = clean.replace(ILLEGAL_CHARS_REGEX, '_');

  // 4. Collapse consecutive underscores
  clean = clean.replace(/_{2,}/g, '_');

  // 5. Trim leading and trailing spaces, dots, and underscores
  clean = clean.replace(/^[\s._]+|[\s._]+$/g, '');

  // 6. Enforce maximum length
  if (clean.length > PATH_LIMITS.MAX_PROJECT_NAME_LENGTH) {
    clean = clean.slice(0, PATH_LIMITS.MAX_PROJECT_NAME_LENGTH).replace(/[\s._]+$/, '');
  }

  // 7. Check for Windows reserved names and JavaScript prototype property names
  const upper = clean.toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(upper) || JS_RESERVED_PROPERTIES.has(upper)) {
    clean = `${clean}_`;
  }

  return clean.length > 0 ? clean : fallback;
}

/**
 * Sanitizes a filename stem (without extension).
 * Caps length to MAX_FILENAME_STEM_LENGTH (60 chars).
 */
export function sanitizeFilenameStem(
  input: string,
  fallback = 'image'
): string {
  if (!input || typeof input !== 'string') {
    return fallback;
  }

  let clean = input.normalize('NFKC');
  clean = clean.replace(/\.{2,}/g, '');
  clean = clean.replace(ILLEGAL_CHARS_REGEX, '_');
  clean = clean.replace(/_{2,}/g, '_');
  clean = clean.replace(/^[\s._]+|[\s._]+$/g, '');

  if (clean.length > PATH_LIMITS.MAX_FILENAME_STEM_LENGTH) {
    clean = clean.slice(0, PATH_LIMITS.MAX_FILENAME_STEM_LENGTH).replace(/[\s._]+$/, '');
  }

  const upper = clean.toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(upper) || JS_RESERVED_PROPERTIES.has(upper)) {
    clean = `${clean}_`;
  }

  return clean.length > 0 ? clean : fallback;
}

/**
 * Formats a sequence counter with minimum 3-digit zero padding (001, 002, 999, 1000).
 */
export function formatSequenceCounter(counter: number): string {
  const safeNum = Math.max(1, Math.floor(counter));
  return String(safeNum).padStart(3, '0');
}

/**
 * Constructs a sanitized relative download path: `${projectName}/${filename}`
 * Ensures forward slash separator and total length bounds.
 */
export function buildRelativeDownloadPath(
  projectName: string | null,
  filename: string
): string {
  const prefix = projectName === null ? "" : sanitizeProjectName(projectName) + "/";
  // Ensure filename does not contain path separators or traversal
  const cleanFilename = filename
    .replace(/[/\\]/g, '_')
    .replace(/\.{2,}/g, '')
    .replace(/^[\s._]+/, '');

  const relativePath = `${prefix}${cleanFilename}`;

  if (relativePath.length > PATH_LIMITS.MAX_RELATIVE_PATH_LENGTH) {
    // If over limit, truncate filename portion while keeping extension intact
    const extIndex = cleanFilename.lastIndexOf('.');
    const ext = extIndex !== -1 ? cleanFilename.slice(extIndex) : '';
    const namePart = extIndex !== -1 ? cleanFilename.slice(0, extIndex) : cleanFilename;

    const allowedNameLen = Math.max(
      10,
      PATH_LIMITS.MAX_RELATIVE_PATH_LENGTH - prefix.length - ext.length
    );
    const truncatedName = namePart.slice(0, allowedNameLen);
    return `${prefix}${truncatedName}${ext}`;
  }

  return relativePath;
}
