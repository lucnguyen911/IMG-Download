/**
 * Image Eligibility & UI Icon Filter for One Click Image Grabber
 * Filters out small interface icons, toolbar graphics, and decorative elements before capture.
 * Ensures eligibility runs strictly before Max-Source candidate collection.
 */

export interface EligibilityOptions {
  isGoogleImages?: boolean;
}

/**
 * Determines whether an element is an eligible image for capture and downloading.
 * Rejects small UI icons (such as keyboard icons, tiny buttons, search icons, toolbar graphics)
 * while preserving valid content thumbnails and large photos.
 */
export function isEligibleCaptureImage(
  element: unknown,
  options?: EligibilityOptions
): boolean {
  if (!element || typeof element !== 'object') {
    return false;
  }

  const el = element as {
    tagName?: string;
    currentSrc?: string;
    src?: string;
    naturalWidth?: number;
    naturalHeight?: number;
    width?: number;
    height?: number;
    className?: string;
    id?: string;
    getBoundingClientRect?: () => { width: number; height: number };
    closest?: (selector: string) => unknown;
    getAttribute?: (attr: string) => string | null;
  };

  // If element is an IMG tag
  if (el.tagName === 'IMG') {
    // 1. Google Images search thumbnails are ALWAYS eligible (excluding Google UI icons)
    if (options?.isGoogleImages) {
      const src = el.currentSrc || el.src || '';
      // Exclude obvious Google UI icons (voice, keyboard, tools, lens icon)
      if (
        src.includes('google.com/images/branding') ||
        src.includes('gstatic.com/ui') ||
        src.includes('keyboard') ||
        src.includes('magnifying')
      ) {
        return false;
      }
      // Search result thumbnails typically have rendered dimensions >= 50px
      if (typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect();
        if (rect.width >= 50 && rect.height >= 50) {
          return true;
        }
      }
      // Or if marked by Google data attributes
      if (typeof el.getAttribute === 'function' && (el.getAttribute('data-ri') !== null || el.getAttribute('jsname') !== null)) {
        return true;
      }
    }

    const nw = el.naturalWidth || 0;
    const nh = el.naturalHeight || 0;

    let rect = { width: 0, height: 0 };
    if (typeof el.getBoundingClientRect === 'function') {
      try {
        rect = el.getBoundingClientRect();
      } catch {
        // If detached or mock, ignore
      }
    }

    let attrWidth = 0;
    let attrHeight = 0;
    if (typeof el.getAttribute === 'function') {
      const rawW = el.getAttribute('width');
      const rawH = el.getAttribute('height');
      if (rawW) attrWidth = parseInt(rawW, 10) || 0;
      if (rawH) attrHeight = parseInt(rawH, 10) || 0;
    }

    // 2. Reject tiny intrinsic images (e.g. 16x16, 20x20, 24x24, up to 48x48 icons)
    if (nw > 0 && nh > 0 && nw <= 48 && nh <= 48) {
      return false;
    }

    // 3. Reject tiny rendered boxes (e.g. <= 48px on screen, such as 20x20 with 2x 40x40 srcset)
    if (rect.width > 0 && rect.height > 0 && rect.width <= 48 && rect.height <= 48) {
      return false;
    }

    // 4. Reject tiny explicit HTML attribute dimensions (e.g. <img width="20" height="20" />)
    if (attrWidth > 0 && attrHeight > 0 && attrWidth <= 48 && attrHeight <= 48) {
      return false;
    }

    // 5. Reject small icons embedded inside interactive or UI controls (buttons, toolbars, tabs, nav)
    const interactiveContainer = typeof el.closest === 'function'
      ? el.closest('button, [role="button"], [role="toolbar"], [role="menuitem"], [role="tab"], input[type="button"], input[type="submit"]')
      : null;

    if (interactiveContainer) {
      if (
        (nw > 0 && nw <= 96) ||
        (rect.width > 0 && rect.width <= 64) ||
        (attrWidth > 0 && attrWidth <= 64)
      ) {
        return false;
      }
    }

    // 6. Reject toolbar / UI decorative images
    const uiContainer = typeof el.closest === 'function'
      ? el.closest('[role="toolbar"], .toolbar, .nav-bar, .header-icons, .ui-controls')
      : null;
    if (uiContainer) {
      if (
        (nw > 0 && nw <= 64) ||
        (rect.width > 0 && rect.width <= 48) ||
        (attrWidth > 0 && attrWidth <= 48)
      ) {
        return false;
      }
    }

    // 7. Reject small decorative icons explicitly marked with aria-hidden or role="presentation"
    if (typeof el.getAttribute === 'function') {
      const ariaHidden = el.getAttribute('aria-hidden') === 'true';
      const rolePresentation = el.getAttribute('role') === 'presentation';
      if (ariaHidden || rolePresentation) {
        if (
          (nw > 0 && nw <= 64) ||
          (rect.width > 0 && rect.width <= 48) ||
          (attrWidth > 0 && attrWidth <= 48)
        ) {
          return false;
        }
      }
    }

    // 8. Obvious icon naming indicators when dimensions are small (<= 64px)
    const classStr = (typeof el.className === 'string' ? el.className : '').toLowerCase();
    const idStr = (typeof el.id === 'string' ? el.id : '').toLowerCase();
    const isIconClass = classStr.includes('icon') || classStr.includes('favicon') || idStr.includes('icon');
    if (isIconClass) {
      if (
        (nw > 0 && nw <= 64) ||
        (rect.width > 0 && rect.width <= 64) ||
        (attrWidth > 0 && attrWidth <= 64)
      ) {
        return false;
      }
    }

    return true;
  }

  return true;
}
