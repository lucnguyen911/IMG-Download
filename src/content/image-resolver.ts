/**
 * Format-Agnostic Image Source & Max Resolution Resolver for One Click Image Grabber
 * Event-target driven extraction of downloadable image sources from DOM elements.
 * Supports format-agnostic ranking (AVIF, WebP, PNG, JPG, GIF), responsive <picture><source>,
 * CSS image-set, lazy attributes, video poster/frames, and bounded dimension probing.
 */

import { isGoogleImagesPage } from './google-images';
import { isEligibleCaptureImage } from './image-filter';
import type { ImageCandidate } from '../types';
export type { ImageCandidate };

export interface ResolvedImageTarget {
  url: string;
  element: HTMLElement;
  isBackground: boolean;
  altText?: string;
  candidateTrace?: ImageCandidate[];
  selectedCandidate?: ImageCandidate;
}

export interface SrcsetCandidate {
  url: string;
  descriptorType: 'w' | 'x' | 'none';
  value: number;
}

// Lazy loading image attributes commonly found on modern websites
const LAZY_SRCSET_ATTRIBUTES = ['data-srcset', 'data-lazy-srcset'];
const LAZY_SRC_ATTRIBUTES = [
  'data-high-res-src',
  'data-full-url',
  'data-zoom-image',
  'data-original',
  'data-lazy-src',
  'data-src',
  'data-url',
];

// Allowed protocols for downloaded images
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'data:', 'blob:']);

/**
 * Gets the current document base URI safely (with fallback in non-DOM environments).
 */
function getDocumentBaseUri(): string {
  if (typeof document !== 'undefined' && document.baseURI) {
    return document.baseURI;
  }
  return 'http://localhost/';
}

/**
 * Validates whether a URL has an allowed protocol.
 */
export function isAllowedImageProtocol(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('data:image/') || trimmed.startsWith('blob:')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed, getDocumentBaseUri());
    return ALLOWED_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * Resolves a potentially relative URL into an absolute URL string safely.
 */
export function resolveAbsoluteUrl(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return isAllowedImageProtocol(trimmed) ? trimmed : null;
  }
  try {
    const resolved = new URL(trimmed, getDocumentBaseUri()).href;
    return isAllowedImageProtocol(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

/**
 * Robustly parses a srcset string into a list of candidates.
 */
export function parseSrcset(srcset: string): SrcsetCandidate[] {
  if (!srcset || typeof srcset !== 'string') return [];

  const candidates: SrcsetCandidate[] = [];
  const len = srcset.length;
  let pos = 0;

  while (pos < len) {
    // 1. Skip leading whitespace and commas
    while (
      pos < len &&
      (srcset[pos] === ' ' ||
        srcset[pos] === '\t' ||
        srcset[pos] === '\n' ||
        srcset[pos] === '\r' ||
        srcset[pos] === ',')
    ) {
      pos++;
    }
    if (pos >= len) break;

    // 2. Scan URL
    const urlStart = pos;

    while (pos < len) {
      const char = srcset[pos];
      if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
        break;
      }
      if (char === ',') {
        const nextChar = pos + 1 < len ? srcset[pos + 1] : '';
        if (nextChar === ' ' || nextChar === '\t' || nextChar === '\n' || nextChar === '\r') {
          break;
        }
      }
      pos++;
    }

    const rawUrl = srcset.slice(urlStart, pos).trim();
    if (!rawUrl) continue;

    // 3. Skip whitespace before descriptor
    while (
      pos < len &&
      (srcset[pos] === ' ' || srcset[pos] === '\t' || srcset[pos] === '\n' || srcset[pos] === '\r')
    ) {
      pos++;
    }

    // 4. Scan descriptor (e.g. "1000w", "2x") if present
    let descriptorType: 'w' | 'x' | 'none' = 'none';
    let value = 1;

    if (pos < len && srcset[pos] !== ',') {
      const descStart = pos;
      while (
        pos < len &&
        srcset[pos] !== ',' &&
        srcset[pos] !== ' ' &&
        srcset[pos] !== '\t' &&
        srcset[pos] !== '\n' &&
        srcset[pos] !== '\r'
      ) {
        pos++;
      }
      const desc = srcset.slice(descStart, pos).trim();
      if (desc.endsWith('w')) {
        const parsedVal = parseFloat(desc.slice(0, -1));
        if (!isNaN(parsedVal) && parsedVal > 0) {
          descriptorType = 'w';
          value = parsedVal;
        }
      } else if (desc.endsWith('x')) {
        const parsedVal = parseFloat(desc.slice(0, -1));
        if (!isNaN(parsedVal) && parsedVal > 0) {
          descriptorType = 'x';
          value = parsedVal;
        }
      }
    }

    candidates.push({
      url: rawUrl,
      descriptorType,
      value,
    });
  }

  return candidates;
}

/**
 * Parses CSS image-set(...) and -webkit-image-set(...) values.
 */
export function parseImageSet(imageSetValue: string): SrcsetCandidate[] {
  if (!imageSetValue || typeof imageSetValue !== 'string') return [];

  const candidates: SrcsetCandidate[] = [];
  // Match url(...) or quoted string followed by optional descriptor (e.g. 1x, 2x, 600w)
  const regex = /(?:url\((?:['"]?)(.+?)(?:['"]?)\)|['"]([^'"]+)['"])\s*(?:type\([^)]+\))?\s*(\d+(?:\.\d+)?)(x|w)?/gi;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(imageSetValue)) !== null) {
    const rawUrl = match[1] || match[2];
    const val = parseFloat(match[3] || '1');
    const unit = (match[4] || 'x').toLowerCase();

    if (rawUrl) {
      candidates.push({
        url: rawUrl,
        descriptorType: unit === 'w' ? 'w' : 'x',
        value: isNaN(val) ? 1 : val,
      });
    }
  }

  return candidates;
}

/**
 * Parses dimension hints from image URLs (e.g. _2048x1280.avif, ?w=2048, ?width=2048, _2048.jpg).
 */
export function extractUrlDimensionHint(url: string): { width?: number; height?: number } | null {
  if (!url || typeof url !== 'string') return null;

  // 1. Match explicit dimensions like 2048x1280 or 1920x1080
  const dimMatch = url.match(/[_\-/.@](\d{3,5})x(\d{3,5})[_\-/.?]/i);
  if (dimMatch && dimMatch[1] && dimMatch[2]) {
    const width = parseInt(dimMatch[1], 10);
    const height = parseInt(dimMatch[2], 10);
    if (width > 0 && height > 0) {
      return { width, height };
    }
  }

  // 2. Match query params like ?w=2048, ?width=2048, ?size=2048
  try {
    const parsed = new URL(url, 'http://localhost/');
    const wParam = parsed.searchParams.get('w') || parsed.searchParams.get('width') || parsed.searchParams.get('size');
    const hParam = parsed.searchParams.get('h') || parsed.searchParams.get('height');
    if (wParam) {
      const width = parseInt(wParam, 10);
      const height = hParam ? parseInt(hParam, 10) : undefined;
      if (width > 0) {
        return { width, height };
      }
    }
  } catch {
    // Ignore URL parse failures
  }

  // 3. Match single width descriptor in filename e.g. _2048.avif or -2048w.jpg
  const singleMatch = url.match(/[_\-/.@](\d{3,5})(?:w|px)?[_\-/.?]/i);
  if (singleMatch && singleMatch[1]) {
    const width = parseInt(singleMatch[1], 10);
    if (width >= 200) {
      return { width };
    }
  }

  return null;
}

/**
 * Selects the candidate with the highest resolution descriptor from parsed srcset.
 */
export function selectHighestResolutionCandidate(candidates: SrcsetCandidate[]): string | null {
  if (!candidates || candidates.length === 0) return null;

  let best: SrcsetCandidate | null = null;
  let highestScore = -1;

  for (const c of candidates) {
    let score = 0;
    if (c.descriptorType === 'w') {
      score = c.value * 1000;
    } else if (c.descriptorType === 'x') {
      score = c.value * 1000000;
    } else {
      score = 500;
    }

    if (score > highestScore) {
      highestScore = score;
      best = c;
    }
  }

  return best ? resolveAbsoluteUrl(best.url) : null;
}

/**
 * Collects all source candidates belonging to the target media component.
 * Inspects <img>, <picture><source>, CSS image-set, lazy attributes, and direct <a> links.
 */
export function collectMediaCandidates(
  element: HTMLElement,
  _options: { highestResolution: boolean }
): ImageCandidate[] {
  const candidates: ImageCandidate[] = [];
  const seenUrls = new Set<string>();

  const addCandidate = (candidate: ImageCandidate) => {
    const resolved = resolveAbsoluteUrl(candidate.url);
    if (!resolved || seenUrls.has(resolved)) return;
    seenUrls.add(resolved);

    // Extract dimension hints from URL if not already specified
    if (!candidate.widthDescriptor && !candidate.naturalWidth) {
      const hint = extractUrlDimensionHint(resolved);
      if (hint && hint.width) {
        candidate.widthDescriptor = hint.width;
        if (hint.height) {
          candidate.pixelArea = hint.width * hint.height;
        }
      }
    }

    candidates.push({
      ...candidate,
      url: resolved,
    });
  };

  // 1. Direct parent <a href="..."> if pointing to an image
  const parentAnchor = typeof element.closest === 'function' ? element.closest('a') : null;
  if (parentAnchor && parentAnchor.href) {
    const href = parentAnchor.href.trim();
    if (/\.(jpe?g|png|webp|avif|gif)(\?.*)?$/i.test(href)) {
      addCandidate({
        url: href,
        sourceType: 'anchor',
      });
    }
  }

  // 2. Target is <video> or contains <video>
  const isVideo =
    (typeof HTMLVideoElement !== 'undefined' && element instanceof HTMLVideoElement) ||
    element?.tagName === 'VIDEO';
  if (isVideo) {
    const video = element as HTMLVideoElement;
    if (video.poster) {
      addCandidate({
        url: video.poster,
        sourceType: 'poster',
      });
    }
    const posterAttr =
      typeof video.getAttribute === 'function'
        ? video.getAttribute('data-poster') || video.getAttribute('data-src-poster')
        : undefined;
    if (posterAttr) {
      addCandidate({
        url: posterAttr,
        sourceType: 'poster',
      });
    }
    return candidates;
  }

  // 3. Inspect <picture> container
  const parentPicture = typeof element.closest === 'function' ? element.closest('picture') : null;
  if (parentPicture && typeof parentPicture.querySelectorAll === 'function') {
    const sources = parentPicture.querySelectorAll('source');
    sources.forEach((srcElem) => {
      const typeAttr = srcElem.getAttribute('type') || undefined;
      const mediaAttr = srcElem.getAttribute('media') || undefined;

      // Inspect srcset & lazy srcset
      const srcset =
        srcElem.getAttribute('srcset') ||
        srcElem.getAttribute('data-srcset') ||
        srcElem.getAttribute('data-lazy-srcset');
      if (srcset) {
        const parsed = parseSrcset(srcset);
        for (const c of parsed) {
          addCandidate({
            url: c.url,
            sourceType: 'picture-source',
            widthDescriptor: c.descriptorType === 'w' ? c.value : undefined,
            densityDescriptor: c.descriptorType === 'x' ? c.value : undefined,
            media: mediaAttr,
            mimeHint: typeAttr,
          });
        }
      }

      // Inspect direct src / data-src on <source>
      const directSrc = srcElem.getAttribute('src') || srcElem.getAttribute('data-src');
      if (directSrc) {
        addCandidate({
          url: directSrc,
          sourceType: 'picture-source',
          media: mediaAttr,
          mimeHint: typeAttr,
        });
      }
    });
  }

  // 4. Inspect <img> element
  const isImg =
    (typeof HTMLImageElement !== 'undefined' && element instanceof HTMLImageElement) ||
    element?.tagName === 'IMG' ||
    (element && ((element as any).currentSrc !== undefined || typeof (element as any).getAttribute === 'function'));

  if (isImg) {
    const img = element as HTMLImageElement;

    // Actual rendered natural dimensions
    if (img.naturalWidth && img.naturalHeight && img.naturalWidth > 0 && img.naturalHeight > 0) {
      if (img.currentSrc) {
        addCandidate({
          url: img.currentSrc,
          sourceType: 'currentSrc',
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          pixelArea: img.naturalWidth * img.naturalHeight,
        });
      }
      if (img.src) {
        addCandidate({
          url: img.src,
          sourceType: 'src',
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          pixelArea: img.naturalWidth * img.naturalHeight,
        });
      }
    } else {
      if (img.currentSrc) {
        addCandidate({
          url: img.currentSrc,
          sourceType: 'currentSrc',
        });
      }
      const srcAttr = typeof img.getAttribute === 'function' ? img.getAttribute('src') : img.src;
      if (srcAttr) {
        addCandidate({
          url: srcAttr,
          sourceType: 'src',
        });
      }
    }

    // Standard srcset
    const srcset = (typeof img.getAttribute === 'function' ? img.getAttribute('srcset') : null) || img.srcset;
    if (srcset) {
      const parsed = parseSrcset(srcset);
      for (const c of parsed) {
        addCandidate({
          url: c.url,
          sourceType: 'srcset',
          widthDescriptor: c.descriptorType === 'w' ? c.value : undefined,
          densityDescriptor: c.descriptorType === 'x' ? c.value : undefined,
        });
      }
    }

    // Lazy srcset attributes
    for (const attr of LAZY_SRCSET_ATTRIBUTES) {
      const lazySrcset = typeof img.getAttribute === 'function' ? img.getAttribute(attr) : null;
      if (lazySrcset) {
        const parsed = parseSrcset(lazySrcset);
        for (const c of parsed) {
          addCandidate({
            url: c.url,
            sourceType: 'lazy',
            widthDescriptor: c.descriptorType === 'w' ? c.value : undefined,
            densityDescriptor: c.descriptorType === 'x' ? c.value : undefined,
          });
        }
      }
    }

    // Lazy high-res src attributes
    for (const attr of LAZY_SRC_ATTRIBUTES) {
      const lazySrc = typeof img.getAttribute === 'function' ? img.getAttribute(attr) : null;
      if (lazySrc) {
        addCandidate({
          url: lazySrc,
          sourceType: 'lazy',
        });
      }
    }
  }

  // 5. CSS background & image-set inspection
  try {
    const computedStyle = window.getComputedStyle(element);
    const bgImage = computedStyle.backgroundImage;
    if (bgImage && bgImage !== 'none') {
      if (bgImage.includes('image-set(')) {
        const parsedSet = parseImageSet(bgImage);
        for (const c of parsedSet) {
          addCandidate({
            url: c.url,
            sourceType: 'css',
            widthDescriptor: c.descriptorType === 'w' ? c.value : undefined,
            densityDescriptor: c.descriptorType === 'x' ? c.value : undefined,
          });
        }
      } else if (!bgImage.includes('gradient(') && !bgImage.includes('cross-fade(')) {
        const match = bgImage.match(/^url\((?:["']?)(.+?)(?:["']?)\)$/i);
        if (match && match[1]) {
          addCandidate({
            url: match[1].trim(),
            sourceType: 'css',
          });
        }
      }
    }
  } catch {
    // getComputedStyle fallback
  }

  return candidates;
}

/**
 * Finds a decisive candidate from explicit HTML/CSS metadata (e.g. 2048w, high density, explicit URL hints).
 * If a decisive winner is found, 100% of network dimension probes are skipped!
 */
export function findDecisiveCandidate(candidates: ImageCandidate[]): ImageCandidate | null {
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0] || null;

  // 1. Direct photo link in parent <a>
  const anchor = candidates.find((c) => c.sourceType === 'anchor');
  if (anchor) return anchor;

  // 2. Explicit width descriptors in srcset / picture sources (e.g. 2048w vs 1024w vs 640w)
  const withWidthDesc = candidates.filter((c) => c.widthDescriptor && c.widthDescriptor > 0);
  if (withWidthDesc.length > 0) {
    const sortedWidth = [...withWidthDesc].sort((a, b) => (b.widthDescriptor || 0) - (a.widthDescriptor || 0));
    const top = sortedWidth[0];
    if (top) {
      return top; // Top width descriptor in standard srcset is decisive by web specification
    }
  }

  // 3. Explicit density descriptors (e.g. 3x vs 2x vs 1x)
  const withDensity = candidates.filter((c) => c.densityDescriptor && c.densityDescriptor > 0);
  if (withDensity.length > 0) {
    const sortedDensity = [...withDensity].sort((a, b) => (b.densityDescriptor || 0) - (a.densityDescriptor || 0));
    const top = sortedDensity[0];
    if (top) {
      return top;
    }
  }

  // 4. Candidates with known natural dimensions or pixelArea
  const withDimensions = candidates.filter(
    (c) =>
      (c.naturalWidth && c.naturalWidth > 0) ||
      (c.pixelArea && c.pixelArea > 0)
  );

  if (withDimensions.length > 0) {
    const sorted = [...withDimensions].sort((a, b) => {
      const scoreA = (a.naturalWidth && a.naturalHeight) ? a.naturalWidth * a.naturalHeight : (a.pixelArea || 0);
      const scoreB = (b.naturalWidth && b.naturalHeight) ? b.naturalWidth * b.naturalHeight : (b.pixelArea || 0);
      return scoreB - scoreA;
    });

    const top = sorted[0];
    const second = sorted[1];
    if (top) {
      const topScore = (top.naturalWidth && top.naturalHeight) ? top.naturalWidth * top.naturalHeight : (top.pixelArea || 0);
      const secondScore = second ? ((second.naturalWidth && second.naturalHeight) ? second.naturalWidth * second.naturalHeight : (second.pixelArea || 0)) : 0;

      if (!second || topScore >= secondScore * 1.25) {
        return top;
      }
    }
  }

  return null;
}

/**
 * Bounded parallel dimension probing for unresolved candidates (max 4 probes, soft budget ~180ms, hard ceiling ~500ms).
 * Incorporates session token protection to discard stale probe results.
 */
export async function probeCandidateDimensions(
  candidates: ImageCandidate[],
  maxProbes = 4,
  softBudgetMs = 180,
  hardBudgetMs = 500,
  isSessionActive?: () => boolean
): Promise<void> {
  if (typeof Image === 'undefined' || !candidates || candidates.length === 0) return;

  // If decisive candidate already exists without probing, return immediately
  if (findDecisiveCandidate(candidates)) return;

  // Pre-rank unresolved candidates before taking top 4
  const unresolved = candidates.filter((c) => !c.naturalWidth && !c.pixelArea && !c.widthDescriptor);
  const ranked = preRankUnresolvedCandidates(unresolved);
  const toProbe = ranked.slice(0, maxProbes);

  if (toProbe.length === 0) return;

  const probePromises = toProbe.map((candidate) => {
    return new Promise<void>((resolve) => {
      const img = new Image();
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(hardTimer);
        img.onload = null;
        img.onerror = null;
        resolve();
      };

      const hardTimer = setTimeout(finish, hardBudgetMs);

      img.onload = () => {
        if (isSessionActive && !isSessionActive()) {
          finish();
          return;
        }
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          candidate.naturalWidth = img.naturalWidth;
          candidate.naturalHeight = img.naturalHeight;
          candidate.pixelArea = img.naturalWidth * img.naturalHeight;
        }
        finish();
      };

      img.onerror = () => finish();
      img.src = candidate.url;
    });
  });

  // Soft budget race: allow dominant candidates to complete fast without waiting for slow ones
  const softBudgetPromise = new Promise<void>((resolve) => {
    setTimeout(resolve, softBudgetMs);
  });

  await Promise.race([Promise.allSettled(probePromises), softBudgetPromise]);

  // If candidate is decisively unbeatable after soft budget, return early; otherwise await remaining
  const currentBest = rankCandidates(candidates);
  const isUnbeatable = currentBest && (
    (currentBest.naturalWidth && currentBest.naturalWidth >= 2048) ||
    (currentBest.pixelArea && currentBest.pixelArea >= 4000000)
  );

  if (!isUnbeatable) {
    // Await all pending probes until completion or hard ceiling
    await Promise.allSettled(probePromises);
  }
}

/**
 * Pre-ranks unresolved candidates based on semantic descriptors and conservative URL hints.
 * Strictly format-agnostic (AVIF, WebP, PNG, JPG have zero format bias).
 */
export function preRankUnresolvedCandidates(candidates: ImageCandidate[]): ImageCandidate[] {
  return [...candidates].sort((a, b) => {
    // 1. Source type priority (picture-source > lazy/srcset > direct src)
    const typePriority: Record<string, number> = {
      'anchor': 100,
      'picture-source': 80,
      'lazy': 70,
      'srcset': 60,
      'src': 50,
      'currentSrc': 40,
      'css': 30,
      'poster': 20,
      'video-frame': 10,
    };
    const prioA = typePriority[a.sourceType] || 0;
    const prioB = typePriority[b.sourceType] || 0;
    if (prioA !== prioB) {
      return prioB - prioA;
    }

    // 2. Conservative URL dimension hints
    const hintA = extractUrlDimensionHint(a.url)?.width || 0;
    const hintB = extractUrlDimensionHint(b.url)?.width || 0;
    if (hintA !== hintB) {
      return hintB - hintA;
    }

    return 0;
  });
}

/**
 * Pre-resolved media cache item structure.
 */
export interface PreResolvedMedia {
  element: HTMLElement;
  candidates: ImageCandidate[];
  decisiveCandidate?: ImageCandidate;
  finalizedCandidate?: ImageCandidate;
  targetSignature: string;
  resolvedAt: number;
  finalizedAt?: number;
  probingPromise?: Promise<ImageCandidate | null>;
  sessionId?: number;
}

/**
 * Generates a fast signature string representing the media element's current DOM attributes.
 */
export function generateMediaSignature(element: HTMLElement): string {
  const src = element.getAttribute('src') || (element as HTMLImageElement).src || '';
  const srcset = element.getAttribute('srcset') || (element as HTMLImageElement).srcset || '';
  const currentSrc = (element as HTMLImageElement).currentSrc || '';
  const poster = element.getAttribute('poster') || (element as HTMLVideoElement).poster || '';
  let pictureSig = '';
  const picture = typeof element.closest === 'function' ? element.closest('picture') : null;
  if (picture) {
    const sources = picture.querySelectorAll('source');
    for (const s of sources) {
      pictureSig += `|${s.getAttribute('srcset') || s.srcset || ''};${s.getAttribute('media') || s.media || ''};${s.getAttribute('type') || ''}`;
    }
  }
  return `${src}|${srcset}|${currentSrc}|${poster}${pictureSig}`;
}

/**
 * Synchronous Tier 1 DOM Pre-Resolution.
 * Inspects DOM attributes, calculates cheap metadata, and identifies decisive winners in 0ms (0 network probes).
 */
export function preResolveMediaTier1(
  element: HTMLElement,
  options: { highestResolution: boolean }
): PreResolvedMedia {
  const targetSignature = generateMediaSignature(element);
  const candidates = collectMediaCandidates(element, options);
  const decisive = options.highestResolution ? findDecisiveCandidate(candidates) : (candidates[0] || null);

  return {
    element,
    candidates,
    decisiveCandidate: decisive || undefined,
    finalizedCandidate: decisive || undefined,
    targetSignature,
    resolvedAt: Date.now(),
    finalizedAt: decisive ? Date.now() : undefined,
  };
}

/**
 * Asynchronous Tier 2 Finalization.
 * Completes bounded parallel probing on ambiguous candidates if not already decisive.
 */
export function finalizeMediaTier2Async(
  preResolved: PreResolvedMedia,
  isSessionActive?: () => boolean
): Promise<ImageCandidate | null> {
  if (preResolved.finalizedCandidate) {
    return Promise.resolve(preResolved.finalizedCandidate);
  }

  if (preResolved.probingPromise) {
    return preResolved.probingPromise;
  }

  preResolved.probingPromise = (async () => {
    await probeCandidateDimensions(preResolved.candidates, 4, 180, 500, isSessionActive);
    const best = rankCandidates(preResolved.candidates);
    preResolved.finalizedCandidate = best || undefined;
    preResolved.finalizedAt = Date.now();
    return best;
  })();

  return preResolved.probingPromise;
}

/**
 * Ranks candidates strictly by quality / pixel information in a format-agnostic manner.
 * Format (AVIF, WebP, PNG, JPG, GIF) has zero ranking bonus or penalty.
 */
export function rankCandidates(candidates: ImageCandidate[]): ImageCandidate | null {
  if (!candidates || candidates.length === 0) return null;

  let best: ImageCandidate | null = null;
  let highestScore = -1;

  for (const c of candidates) {
    let score = 0;

    // 1. Reliable actual natural dimensions (pixelArea)
    if (c.naturalWidth && c.naturalHeight && c.naturalWidth > 0 && c.naturalHeight > 0) {
      score = c.naturalWidth * c.naturalHeight;
    } else if (c.pixelArea && c.pixelArea > 0) {
      score = c.pixelArea;
    } else if (c.sourceType === 'anchor') {
      // Direct high-res link in parent <a> (e.g. gallery photo link)
      score = 5000000;
    } else if (c.widthDescriptor && c.widthDescriptor > 0) {
      // 2. Explicit srcset / image-set width descriptor (estimate 16:10 aspect ratio)
      score = c.widthDescriptor * Math.round(c.widthDescriptor * 0.65);
    } else if (c.densityDescriptor && c.densityDescriptor > 0) {
      // 3. Density descriptor (2x, 3x)
      score = c.densityDescriptor * 1000000;
    } else {
      // 4. Conservative URL hint as fallback score
      const hint = extractUrlDimensionHint(c.url)?.width;
      if (hint) {
        score = hint * Math.round(hint * 0.65);
      } else {
        // Base score
        score = 500;
      }
    }

    if (score > highestScore) {
      highestScore = score;
      best = c;
    }
  }

  return best;
}

/**
 * Resolves the highest quality or default image URL from an HTMLImageElement asynchronously.
 */
export async function resolveImageElementSourceAsync(
  img: HTMLImageElement,
  highestResolution: boolean,
  cachedPreResolved?: PreResolvedMedia
): Promise<{ url: string | null; selectedCandidate?: ImageCandidate; allCandidates?: ImageCandidate[] }> {
  if (!img) return { url: null };

  if (!highestResolution) {
    const url = img.currentSrc ? resolveAbsoluteUrl(img.currentSrc) : resolveAbsoluteUrl(img.src);
    return { url };
  }

  // 1. Check cached pre-resolution
  const currentSig = generateMediaSignature(img);
  let preResolved = cachedPreResolved;
  if (!preResolved || preResolved.targetSignature !== currentSig || Date.now() - preResolved.resolvedAt > 5000) {
    preResolved = preResolveMediaTier1(img, { highestResolution: true });
  }

  if (preResolved.decisiveCandidate) {
    return {
      url: preResolved.decisiveCandidate.url,
      selectedCandidate: preResolved.decisiveCandidate,
      allCandidates: preResolved.candidates,
    };
  }

  // 2. Tier 2 finalization
  const bestCandidate = await finalizeMediaTier2Async(preResolved);
  if (bestCandidate) {
    return {
      url: bestCandidate.url,
      selectedCandidate: bestCandidate,
      allCandidates: preResolved.candidates,
    };
  }

  const defaultUrl = img.currentSrc || img.src;
  return { url: resolveAbsoluteUrl(defaultUrl) };
}

/**
 * Synchronous resolver for hover outlines and quick lookups.
 */
export function resolveImageElementSource(
  img: HTMLImageElement,
  highestResolution: boolean
): string | null {
  if (!img) return null;

  if (highestResolution) {
    const candidates = collectMediaCandidates(img, { highestResolution: true });
    const best = rankCandidates(candidates);
    if (best) return best.url;
  }

  if (img.currentSrc) {
    const resolved = resolveAbsoluteUrl(img.currentSrc);
    if (resolved) return resolved;
  }

  const src = img.getAttribute('src') || img.src;
  if (src) {
    const resolved = resolveAbsoluteUrl(src);
    if (resolved) return resolved;
  }

  for (const attr of LAZY_SRC_ATTRIBUTES) {
    const lazySrc = img.getAttribute(attr);
    if (lazySrc) {
      const resolved = resolveAbsoluteUrl(lazySrc);
      if (resolved) return resolved;
    }
  }

  return null;
}

/**
 * Extracts single url(...) from an element's computed CSS background-image.
 */
export function resolveCssBackgroundImage(
  element: HTMLElement
): string | null {
  try {
    const computedStyle = window.getComputedStyle(element);
    const bgImage = computedStyle.backgroundImage;

    if (!bgImage || bgImage === 'none') {
      return null;
    }

    if (
      bgImage.includes('gradient(') ||
      bgImage.includes('cross-fade(')
    ) {
      return null;
    }

    if (bgImage.includes('image-set(')) {
      const parsed = parseImageSet(bgImage);
      const best = selectHighestResolutionCandidate(parsed);
      if (best) return best;
    }

    const match = bgImage.match(/^url\((?:["']?)(.+?)(?:["']?)\)$/i);
    if (match && match[1]) {
      const rawUrl = match[1].trim();
      return resolveAbsoluteUrl(rawUrl);
    }
  } catch {
    // getComputedStyle fallback
  }

  return null;
}

/**
 * Finds target image or video element from an interaction event target.
 */
export function findTargetImageElement(
  target: EventTarget | null
): HTMLElement | null {
  if (!target || typeof target !== 'object') {
    return null;
  }

  // 1. Direct IMG element
  if (typeof HTMLImageElement !== 'undefined' && target instanceof HTMLImageElement) {
    return target;
  }
  if ((target as HTMLElement).tagName === 'IMG') {
    return target as HTMLElement;
  }

  // 2. Direct VIDEO element
  if (typeof HTMLVideoElement !== 'undefined' && target instanceof HTMLVideoElement) {
    return target;
  }
  if ((target as HTMLElement).tagName === 'VIDEO') {
    return target as HTMLElement;
  }

  // 3. Interactive button container check
  if (
    typeof (target as HTMLElement).closest === 'function' &&
    (target as HTMLElement).closest('button, [role="button"], input[type="button"], input[type="submit"]')
  ) {
    return null;
  }

  // 4. Inside <picture> element
  const pictureParent = typeof (target as HTMLElement).closest === 'function'
    ? (target as HTMLElement).closest('picture')
    : null;
  if (pictureParent) {
    const pictureImg = pictureParent.querySelector('img');
    if (pictureImg) {
      return pictureImg;
    }
  }

  // 5. Child image or video within small wrapper or <a> tag
  const isAnchor = typeof HTMLAnchorElement !== 'undefined' && target instanceof HTMLAnchorElement;
  const childCount = (target as HTMLElement).childElementCount ?? 0;
  if (isAnchor || childCount <= 3) {
    if (typeof (target as HTMLElement).querySelector === 'function') {
      const childImg = (target as HTMLElement).querySelector('img');
      if (childImg) {
        return childImg;
      }
      const childVideo = (target as HTMLElement).querySelector('video');
      if (childVideo) {
        return childVideo;
      }
    }
  }

  return null;
}

/**
 * Captures the current visible frame of an in-page <video> element as a high-quality JPEG Data URI.
 */
export function captureVideoCurrentFrame(video: HTMLVideoElement): string | null {
  try {
    const width = video.videoWidth || video.clientWidth;
    const height = video.videoHeight || video.clientHeight;
    if (width <= 0 || height <= 0) return null;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(video, 0, 0, width, height);

    return canvas.toDataURL('image/jpeg', 0.97);
  } catch (err) {
    console.warn('[Resolver] Failed to capture video frame:', err);
    return null;
  }
}

/**
 * Async resolution entry point:
 * Identifies and selects the highest-resolution downloadable image source.
 */
export async function resolveImageTargetAsync(
  target: EventTarget | null,
  options: {
    highestResolution: boolean;
    cssBackgroundImages: boolean;
  },
  cachedPreResolved?: PreResolvedMedia
): Promise<ResolvedImageTarget | null> {
  if (!(target instanceof HTMLElement)) {
    return null;
  }

  const mediaElement = findTargetImageElement(target);
  if (mediaElement) {
    // 1. Handle HTMLVideoElement
    if (typeof HTMLVideoElement !== 'undefined' && mediaElement instanceof HTMLVideoElement) {
      const video = mediaElement;
      // Check poster first
      if (video.poster) {
        const resolvedPoster = resolveAbsoluteUrl(video.poster);
        if (resolvedPoster) {
          return {
            url: resolvedPoster,
            element: video,
            isBackground: false,
            altText: video.title || undefined,
          };
        }
      }
      // If no poster or poster invalid, capture current visible frame at native resolution
      const frameDataUrl = captureVideoCurrentFrame(video);
      if (frameDataUrl) {
        return {
          url: frameDataUrl,
          element: video,
          isBackground: false,
          altText: video.title || undefined,
        };
      }
    }

    // 2. Handle HTMLImageElement
    if (typeof HTMLImageElement !== 'undefined' && mediaElement instanceof HTMLImageElement) {
      const isGoogle = isGoogleImagesPage();
      if (!isEligibleCaptureImage(mediaElement, { isGoogleImages: isGoogle })) {
        return null;
      }

      const res = await resolveImageElementSourceAsync(mediaElement, options.highestResolution, cachedPreResolved);
      if (res.url) {
        return {
          url: res.url,
          element: mediaElement,
          isBackground: false,
          altText: mediaElement.alt || undefined,
          candidateTrace: res.allCandidates,
          selectedCandidate: res.selectedCandidate,
        };
      }
    }
  }

  // 3. CSS Background Image
  if (options.cssBackgroundImages) {
    const bgUrl = resolveCssBackgroundImage(target);
    if (bgUrl) {
      return {
        url: bgUrl,
        element: target,
        isBackground: true,
      };
    }
  }

  return null;
}

/**
 * Synchronous resolution entry point for hover overlays.
 */
export function resolveImageTarget(
  target: EventTarget | null,
  options: {
    highestResolution: boolean;
    cssBackgroundImages: boolean;
  }
): ResolvedImageTarget | null {
  if (!(target instanceof HTMLElement)) {
    return null;
  }

  const mediaElement = findTargetImageElement(target);
  if (mediaElement) {
    if (typeof HTMLVideoElement !== 'undefined' && mediaElement instanceof HTMLVideoElement) {
      const video = mediaElement;
      if (video.poster) {
        const resolvedPoster = resolveAbsoluteUrl(video.poster);
        if (resolvedPoster) {
          return {
            url: resolvedPoster,
            element: video,
            isBackground: false,
            altText: video.title || undefined,
          };
        }
      }
      return {
        url: 'data:image/jpeg;base64,VIDEO_FRAME',
        element: video,
        isBackground: false,
        altText: video.title || undefined,
      };
    }

    if (typeof HTMLImageElement !== 'undefined' && mediaElement instanceof HTMLImageElement) {
      const isGoogle = isGoogleImagesPage();
      if (!isEligibleCaptureImage(mediaElement, { isGoogleImages: isGoogle })) {
        return null;
      }

      const url = resolveImageElementSource(mediaElement, options.highestResolution);
      if (url) {
        return {
          url,
          element: mediaElement,
          isBackground: false,
          altText: mediaElement.alt || undefined,
        };
      }
    }
  }

  if (options.cssBackgroundImages) {
    const bgUrl = resolveCssBackgroundImage(target);
    if (bgUrl) {
      return {
        url: bgUrl,
        element: target,
        isBackground: true,
      };
    }
  }

  return null;
}
