/**
 * Google Images Search Adapter for One Click Image Grabber
 * Handles stabilization-window high-resolution preview detection and capture on Google Image search results.
 */

/**
 * Checks if the current webpage is a Google Images search result page.
 */
export function isGoogleImagesPage(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const href = window.location.href;
  const isGoogleDomain =
    /google\.[a-z.]+\/search/i.test(href) ||
    /127\.0\.0\.1(:\d+)?\/search/i.test(href) ||
    /localhost(:\d+)?\/search/i.test(href);
  const isImageSearchParam =
    /[?&]tbm=isch\b/i.test(href) ||
    /[?&]udm=2\b/i.test(href) ||
    /#.*[?&]tbm=isch\b/i.test(href) ||
    /#.*[?&]udm=2\b/i.test(href);

  return isGoogleDomain && isImageSearchParam;
}

/**
 * Checks if an image is a Google search result thumbnail in the grid.
 */
export function isGoogleSearchThumbnail(target: HTMLElement): boolean {
  if (!target) return false;
  const img = (target.tagName === 'IMG'
    ? target
    : typeof target.querySelector === 'function'
    ? target.querySelector('img')
    : null) as HTMLImageElement | null;
  if (!img) return false;

  // If inside an anchor pointing directly to an image file, it's a direct photo link
  const parentAnchor =
    typeof img.closest === 'function' ? (img.closest('a') as HTMLAnchorElement | null) : null;
  if (
    parentAnchor &&
    parentAnchor.href &&
    /\.(jpg|jpeg|png|webp|avif|gif)(\?.*)?$/i.test(parentAnchor.href)
  ) {
    return false;
  }

  // Check if inside standard Google image search grid wrappers
  const inGrid =
    typeof img.closest === 'function' &&
    img.closest(
      '[data-ri], [data-id], div[jsname="N51dpb"], div[jsname="r5dnbe"], div[jsname="gEbPec"], c-wiz'
    ) !== null;

  const src = img.currentSrc || img.src || '';
  const isThumbnailSrc =
    src.includes('encrypted-tbn0.gstatic.com') ||
    src.startsWith('data:image/');

  return inGrid || isThumbnailSrc;
}

/**
 * Checks if an element is an already-open large preview in Google Images.
 */
export function isGoogleLargePreview(target: HTMLElement): boolean {
  if (!target) return false;
  const img = (target.tagName === 'IMG'
    ? target
    : typeof target.querySelector === 'function'
    ? target.querySelector('img')
    : null) as HTMLImageElement | null;
  if (!img) return false;

  const inGrid =
    typeof img.closest === 'function' &&
    img.closest('[data-ri], div[jsname="N51dpb"], div[jsname="r5dnbe"], div[jsname="gEbPec"]') !== null;

  // If inside grid, it is NOT an open large preview panel
  if (inGrid) {
    return false;
  }

  // Inside preview container and has large intrinsic/rendered dimensions
  const inPreviewContainer =
    typeof img.closest === 'function' &&
    img.closest('div[jsname="figiqf"], div[jsname="b3S7nd"], div[jsname="kn3ccd"], c-wiz[jsrenderer="r8hydd"], div[role="dialog"]') !== null;
  const isLarge = (img.naturalWidth >= 350 && img.naturalHeight >= 250) || (img.width >= 350 && img.height >= 250);

  return inPreviewContainer && isLarge;
}

export interface GoogleCaptureSession {
  sessionId: number;
  clickedThumbnailUrl: string;
  clickedThumbnailNaturalWidth: number;
  clickedThumbnailNaturalHeight: number;
  clickedThumbnailRenderedArea: number;
  thumbnailArea: number;
  startedAt: number;
  bestCandidateUrl: string | null;
  bestCandidateArea: number;
  bestCandidateChangedAt: number;
}

import { hasValidExtensionContext } from '../core/runtime-safety';

/**
 * Manages observation, candidate ranking by intrinsic area, and stabilization-window capture
 * when a user clicks a Google Images search thumbnail.
 */
export class GoogleImageCaptureManager {
  private activeSessionId = 0;
  private activeCleanup: (() => void) | null = null;

  /**
   * Starts a bounded capture session with stabilization window (~700ms) and overall timeout (4s).
   */
  public startCapture(
    thumbnailImg: HTMLImageElement,
    onFoundLargeCandidate: (url: string) => void,
    onTimeout: () => void,
    optionsOrTimeout?:
      | number
      | {
          stabilizationMs?: number;
          overallTimeoutMs?: number;
        }
  ): void {
    if (!hasValidExtensionContext()) {
      return;
    }

    // 1. Cancel previous session if any
    this.cancel();

    const sessionId = ++this.activeSessionId;
    const stabilizationMs =
      typeof optionsOrTimeout === 'object' && optionsOrTimeout?.stabilizationMs
        ? optionsOrTimeout.stabilizationMs
        : 750;
    const overallTimeoutMs =
      typeof optionsOrTimeout === 'number'
        ? optionsOrTimeout
        : typeof optionsOrTimeout === 'object' && optionsOrTimeout?.overallTimeoutMs
        ? optionsOrTimeout.overallTimeoutMs
        : 4000;

    // 2. Record baseline from clicked thumbnail
    const clickedThumbnailUrl = thumbnailImg.currentSrc || thumbnailImg.src || '';
    const clickedThumbnailNaturalWidth = thumbnailImg.naturalWidth || 0;
    const clickedThumbnailNaturalHeight = thumbnailImg.naturalHeight || 0;
    let clickedThumbnailRenderedArea = 0;

    if (typeof thumbnailImg.getBoundingClientRect === 'function') {
      try {
        const r = thumbnailImg.getBoundingClientRect();
        clickedThumbnailRenderedArea = r.width * r.height;
      } catch {}
    }

    const naturalArea = clickedThumbnailNaturalWidth * clickedThumbnailNaturalHeight;
    const thumbnailArea = naturalArea > 0 ? naturalArea : (clickedThumbnailRenderedArea > 0 ? clickedThumbnailRenderedArea : 14400);

    const session: GoogleCaptureSession = {
      sessionId,
      clickedThumbnailUrl,
      clickedThumbnailNaturalWidth,
      clickedThumbnailNaturalHeight,
      clickedThumbnailRenderedArea,
      thumbnailArea,
      startedAt: Date.now(),
      bestCandidateUrl: null,
      bestCandidateArea: thumbnailArea,
      bestCandidateChangedAt: Date.now(),
    };

    let stabilizationTimer: ReturnType<typeof setTimeout> | null = null;
    let overallTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    let observer: MutationObserver | null = null;

    const cleanup = () => {
      if (stabilizationTimer) clearTimeout(stabilizationTimer);
      if (overallTimeoutTimer) clearTimeout(overallTimeoutTimer);
      if (pollInterval) clearInterval(pollInterval);
      if (observer) observer.disconnect();
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('load', loadListener, true);
      }
      if (this.activeSessionId === sessionId) {
        this.activeCleanup = null;
      }
    };

    this.activeCleanup = cleanup;

    const commitBestCandidate = () => {
      if (sessionId !== this.activeSessionId) return;
      if (session.bestCandidateUrl) {
        const finalUrl = session.bestCandidateUrl;
        cleanup();
        onFoundLargeCandidate(finalUrl);
      } else {
        cleanup();
        onTimeout();
      }
    };

    const scheduleStabilization = (customDelayMs?: number) => {
      if (stabilizationTimer) clearTimeout(stabilizationTimer);
      const delay = customDelayMs ?? stabilizationMs;
      stabilizationTimer = setTimeout(() => {
        if (sessionId !== this.activeSessionId) return;
        commitBestCandidate();
      }, delay);
    };

    const evaluateCandidate = (img: HTMLImageElement) => {
      if (sessionId !== this.activeSessionId) return;
      if (!img || img === thumbnailImg) return;

      const rawSrc = img.getAttribute('src') || img.currentSrc || img.src;
      if (!rawSrc || rawSrc.startsWith('chrome-extension:')) {
        return;
      }

      let resolvedSrc = rawSrc;
      try {
        resolvedSrc = new URL(
          rawSrc,
          typeof window !== 'undefined' ? window.location.href : 'http://localhost/'
        ).href;
      } catch {
        return;
      }

      // Do not accept the same low-quality thumbnail resource
      if (resolvedSrc === clickedThumbnailUrl) {
        return;
      }

      if (
        typeof window !== 'undefined' &&
        (resolvedSrc === window.location.href || resolvedSrc.includes('/search?'))
      ) {
        return;
      }

      // Filter out Google UI branding/logos/tool icons
      if (
        resolvedSrc.includes('google.com/images/branding') ||
        resolvedSrc.includes('gstatic.com/ui') ||
        resolvedSrc.includes('keyboard') ||
        resolvedSrc.includes('favicon') ||
        resolvedSrc.includes('lens') ||
        resolvedSrc.includes('voice')
      ) {
        return;
      }

      // 1. Identify context: Search grid thumbnail vs Preview container image
      const inGrid = Boolean(
        typeof img.closest === 'function' &&
        img.closest('[data-ri], div[jsname="N51dpb"], div[jsname="r5dnbe"], div[jsname="gEbPec"]')
      );
      const inPreviewContainer = Boolean(
        typeof img.closest === 'function' &&
        img.closest('div[jsname="figiqf"], div[jsname="b3S7nd"], div[jsname="kn3ccd"], c-wiz[jsrenderer="r8hydd"], div[role="dialog"], div[role="region"]')
      );

      // Other search grid thumbnails must NOT be considered preview candidates
      if (inGrid && !inPreviewContainer) {
        return;
      }

      // 2. Calculate Intrinsic Quality Area (naturalWidth * naturalHeight)
      const nw = img.naturalWidth || 0;
      const nh = img.naturalHeight || 0;
      let clientW = 0;
      let clientH = 0;

      if (typeof img.getBoundingClientRect === 'function') {
        try {
          const r = img.getBoundingClientRect();
          clientW = r.width;
          clientH = r.height;
        } catch {}
      }

      const effectiveW = Math.max(nw, img.width || 0, clientW);
      const effectiveH = Math.max(nh, img.height || 0, clientH);
      const candidateArea = (nw > 0 && nh > 0) ? (nw * nh) : (effectiveW * effectiveH);

      // Filter out small UI icons
      if (effectiveW <= 64 || effectiveH <= 64 || candidateArea <= 4096) {
        return;
      }

      // 3. Score candidate: genuine external full-res image vs temporary encrypted thumbnail / data: placeholder
      const isPlaceholder = resolvedSrc.includes('encrypted-tbn0.gstatic.com') || resolvedSrc.startsWith('data:image/');
      
      // If we already have a genuine external candidate, do not downgrade back to a placeholder
      if (isPlaceholder && session.bestCandidateUrl && !session.bestCandidateUrl.includes('encrypted-tbn0.gstatic.com') && !session.bestCandidateUrl.startsWith('data:image/')) {
        return;
      }

      // Candidate improvement criteria:
      // A) A genuine external image is ALWAYS preferred over an placeholder thumbnail
      // B) Higher intrinsic area
      const isCurrentBestPlaceholder = !session.bestCandidateUrl || session.bestCandidateUrl.includes('encrypted-tbn0.gstatic.com') || session.bestCandidateUrl.startsWith('data:image/');
      const isMaterialImprovement =
        (!isPlaceholder && isCurrentBestPlaceholder) ||
        (candidateArea > session.bestCandidateArea) ||
        (!session.bestCandidateUrl && (candidateArea >= session.thumbnailArea * 1.2 || effectiveW >= 250 || (inPreviewContainer && !isPlaceholder)));

      if (isMaterialImprovement) {
        session.bestCandidateArea = Math.max(candidateArea, session.bestCandidateArea);
        session.bestCandidateUrl = resolvedSrc;
        session.bestCandidateChangedAt = Date.now();

        // Adaptive settle: if original high-res image (> 600K px or width > 800) is loaded, settle in 280ms
        const isHighResOriginal = !isPlaceholder && (candidateArea >= 600000 || effectiveW >= 800 || nw >= 800);
        const adaptiveDelay = isHighResOriginal ? Math.min(280, stabilizationMs) : stabilizationMs;

        // Restart stabilization window timer
        scheduleStabilization(adaptiveDelay);
      }
    };

    // 3. Check currently existing DOM images
    const scanDomImages = () => {
      if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('img').forEach((el) => {
          if (typeof HTMLImageElement !== 'undefined' && el instanceof HTMLImageElement) {
            evaluateCandidate(el);
          } else if ((el as HTMLElement).tagName === 'IMG') {
            evaluateCandidate(el as HTMLImageElement);
          }
        });
      }
    };

    scanDomImages();

    // 4. Temporary MutationObserver on document.body during session
    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.body) {
      observer = new MutationObserver((mutations) => {
        if (sessionId !== this.activeSessionId) return;

        for (const mutation of mutations) {
          if (mutation.type === 'childList') {
            mutation.addedNodes.forEach((node) => {
              if (typeof HTMLImageElement !== 'undefined' && node instanceof HTMLImageElement) {
                evaluateCandidate(node);
              } else if (node instanceof HTMLElement) {
                node.querySelectorAll('img').forEach((img) => {
                  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
                    evaluateCandidate(img);
                  }
                });
              }
            });
          } else if (mutation.type === 'attributes') {
            if (typeof HTMLImageElement !== 'undefined' && mutation.target instanceof HTMLImageElement) {
              evaluateCandidate(mutation.target);
            }
          }
        }
      });

      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
      });
    }

    // 5. Interval scanner (every 100ms during bounded window)
    if (typeof setInterval !== 'undefined') {
      pollInterval = setInterval(() => {
        if (sessionId !== this.activeSessionId) return;
        scanDomImages();
      }, 100);
    }

    // 6. Listen to image 'load' events during the capture window
    const loadListener = (e: Event) => {
      if (typeof HTMLImageElement !== 'undefined' && e.target instanceof HTMLImageElement) {
        evaluateCandidate(e.target);
      }
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('load', loadListener, true);
    }

    // 7. Overall timeout fallback (~4000ms)
    overallTimeoutTimer = setTimeout(() => {
      if (sessionId !== this.activeSessionId) return;
      if (session.bestCandidateUrl && session.bestCandidateArea > session.thumbnailArea) {
        commitBestCandidate();
      } else {
        cleanup();
        onTimeout();
      }
    }, overallTimeoutMs);
  }

  /**
   * Immediately stops and cleans up active observation.
   */
  public cancel(): void {
    this.activeSessionId++;
    if (this.activeCleanup) {
      this.activeCleanup();
      this.activeCleanup = null;
    }
  }
}

export const googleCaptureManager = new GoogleImageCaptureManager();
