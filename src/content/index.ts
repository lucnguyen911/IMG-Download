import { STORAGE_KEYS } from '../core/constants';
import {
  handleContextInvalidated,
  hasValidExtensionContext,
  isContextInvalidated,
  isExtensionContextInvalidated,
  onContextInvalidated,
  safeSendMessage,
} from '../core/runtime-safety';
import { getStorageState } from '../core/storage';
import {
  RootStorageState,
  ToastType,
  UserSettings,
} from '../types';
import {
  googleCaptureManager,
  isGoogleImagesPage,
  isGoogleLargePreview,
  isGoogleSearchThumbnail,
} from './google-images';
import { isEligibleCaptureImage } from './image-filter';
import {
  finalizeMediaTier2Async,
  findTargetImageElement,
  generateMediaSignature,
  preResolveMediaTier1,
  PreResolvedMedia,
  ResolvedImageTarget,
  resolveImageTarget,
  resolveImageTargetAsync,
} from './image-resolver';
import { createOverlayUI, OverlayUIController } from './overlay-ui';
import { regionSelector } from './region-selector';

const CACHE_TTL_MS = 4000;
const DRAG_THRESHOLD_PX = 6;

/**
 * Content Script Controller for One Click Image Grabber
 * Handles event-driven image resolution, Alt+Click capturing, hover overlays,
 * and graceful teardown on extension context invalidation.
 */
class ContentScriptController {
  private overlayUI: OverlayUIController;
  private settings: UserSettings = {
    captureMode: false,
    namingMode: 'sequential',
    highestResolution: true,
    preventDuplicates: true,
    cssBackgroundImages: false,
    hoverHighlight: true,
    toastNotifications: true,
    altClickDownload: true,
    autoConvertToJpeg: false,
  };
  private currentProjectId: string | null = null;
  private nextCounter: number | null = null;
  private hoveredElement: HTMLElement | null = null;
  private currentPointerTarget: HTMLElement | null = null;
  private isAltPressed = false;
  private lastPrewarmTime = 0;
  private lastEligibleHoveredMedia: HTMLElement | null = null;
  private lastPointerDownResolved: ResolvedImageTarget | null = null;
  private activeProbingSessionId = 0;

  // Pre-resolution cache
  private preResolvedMap = new WeakMap<HTMLElement, PreResolvedMedia>();

  // Pointerdown drag tracking
  private pointerDownX = 0;
  private pointerDownY = 0;
  private isPointerDownWithAlt = false;
  private isDragging = false;

  constructor() {
    this.overlayUI = createOverlayUI();
    onContextInvalidated(() => this.teardown());
  }

  public async init() {
    if (!hasValidExtensionContext() || isContextInvalidated()) {
      return;
    }

    this.bindStorageListener();
    this.bindRuntimeMessages();
    this.bindDOMEvents();
    await this.loadInitialState();
  }

  private async loadInitialState() {
    if (!hasValidExtensionContext() || isContextInvalidated()) {
      return;
    }

    try {
      const state = await getStorageState();
      this.updateStateFromStorage(state);
    } catch (err) {
      if (!isExtensionContextInvalidated(err)) {
        console.warn('[ContentScript] Failed to load initial state:', err);
      }
    }
  }

  private updateStateFromStorage(state: Partial<RootStorageState>) {
    if (isContextInvalidated()) {
      return;
    }

    if (state.settings) {
      this.settings = { ...this.settings, ...state.settings };
    }
    if (state.currentProjectId !== undefined) {
      this.currentProjectId = state.currentProjectId;
    }
    if (state.projects && this.currentProjectId) {
      const proj = state.projects[this.currentProjectId];
      this.nextCounter = proj ? proj.nextCounter : null;
    } else {
      this.nextCounter = null;
    }

    if (!this.settings.captureMode || !this.settings.hoverHighlight || !this.isAltPressed) {
      this.hoveredElement = null;
      this.overlayUI.hideHoverOverlay();
    }
  }

  private bindStorageListener() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) {
      return;
    }

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !hasValidExtensionContext() || isContextInvalidated()) {
        return;
      }

      const partial: Partial<RootStorageState> = {};
      const settingsChange = changes[STORAGE_KEYS.SETTINGS];
      if (settingsChange) {
        partial.settings = settingsChange.newValue;
      }
      const projectChange = changes[STORAGE_KEYS.CURRENT_PROJECT_ID];
      if (projectChange) {
        partial.currentProjectId = projectChange.newValue;
      }
      const projectsChange = changes[STORAGE_KEYS.PROJECTS];
      if (projectsChange) {
        partial.projects = projectsChange.newValue;
      }

      this.updateStateFromStorage(partial);
    });
  }

  private bindRuntimeMessages() {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.onMessage) {
      return;
    }

    chrome.runtime.onMessage.addListener((message: any, _sender, sendResponse) => {
      if (!hasValidExtensionContext() || isContextInvalidated()) {
        return;
      }

      if (message?.type === 'OIG_PING') {
        sendResponse({ ready: true });
        return;
      }

      if (message && message.type === 'START_REGION_SCREENSHOT') {
        if (this.hoveredElement) {
          this.hoveredElement = null;
          this.overlayUI.hideHoverOverlay();
        }
        regionSelector.start((rect) => {
          void safeSendMessage({
            type: 'REGION_SCREENSHOT_SELECTED',
            rect,
          }).catch((err) => {
            if (!isExtensionContextInvalidated(err)) {
              console.warn('[Content] Region screenshot selection error:', err);
            }
          });
        });
        return;
      }

      if (message && message.type === 'SHOW_TOAST') {
        if (!this.settings.toastNotifications) return;

        let mappedType: ToastType = 'info';
        if (message.toastType === 'saved') mappedType = 'success';
        else if (message.toastType === 'duplicate') mappedType = 'warning';
        else if (message.toastType === 'error') mappedType = 'error';

        this.overlayUI.showToast(mappedType, message.message, message.filename);
      }
    });
  }

  /**
   * Tier 1: Passive DOM Pre-Resolution (Cheap, synchronous, 0 network requests).
   */
  private preResolveElementTier1(element: HTMLElement): PreResolvedMedia {
    const currentSig = generateMediaSignature(element);
    const existing = this.preResolvedMap.get(element);
    if (existing && existing.targetSignature === currentSig && Date.now() - existing.resolvedAt < CACHE_TTL_MS) {
      return existing;
    }

    const preResolved = preResolveMediaTier1(element, {
      highestResolution: this.settings.highestResolution,
    });
    this.preResolvedMap.set(element, preResolved);
    return preResolved;
  }

  /**
   * Tier 2: Asynchronously finalizes candidate probing on Alt-hover or pointerdown.
   */
  private headStartTier2(element: HTMLElement) {
    if (!this.settings.captureMode || isContextInvalidated()) return;

    if (isGoogleImagesPage() && isGoogleSearchThumbnail(element) && !isGoogleLargePreview(element)) {
      return;
    }

    const preResolved = this.preResolveElementTier1(element);
    if (!preResolved.finalizedCandidate && !preResolved.probingPromise) {
      const sessionId = ++this.activeProbingSessionId;
      finalizeMediaTier2Async(preResolved, () => this.activeProbingSessionId === sessionId).catch(() => {});
    }
  }

  private prewarmServiceWorker(element?: HTMLElement) {
    if (!hasValidExtensionContext() || isContextInvalidated() || !this.settings.captureMode || !this.isAltPressed) return;

    const now = Date.now();
    if (now - this.lastPrewarmTime > 2000) {
      this.lastPrewarmTime = now;

      let needsConversion = false;
      if (element) {
        const isVideo = element.tagName === 'VIDEO';
        const preResolved = this.preResolvedMap.get(element);
        const url = preResolved?.finalizedCandidate?.url || (element as HTMLImageElement).currentSrc || (element as HTMLImageElement).src || '';
        const isKnownJpg = Boolean(url.match(/\.(jpe?g)(\?.*)?$/i)) && !url.includes('format=avif') && !url.includes('format=webp');
        needsConversion = isVideo || !isKnownJpg;
      }

      void safeSendMessage({ type: 'PREPARE_CAPTURE', needsConversion }).catch(() => {});
    }
  }

  private updateHoverState(target: EventTarget | null) {
    if (isContextInvalidated() || !this.settings.captureMode || !this.settings.hoverHighlight || !this.isAltPressed) {
      if (this.hoveredElement) {
        this.hoveredElement = null;
        this.overlayUI.hideHoverOverlay();
      }
      return;
    }

    const resolved = resolveImageTarget(target, {
      highestResolution: this.settings.highestResolution,
      cssBackgroundImages: this.settings.cssBackgroundImages,
    });

    if (resolved) {
      this.hoveredElement = resolved.element;
      this.overlayUI.showHoverOverlay(resolved.element, this.nextCounter);

      // Prewarm Service Worker & start Tier-2 resolution ahead of click
      if (resolved.element instanceof HTMLElement) {
        this.lastEligibleHoveredMedia = resolved.element;
        this.headStartTier2(resolved.element);
        this.prewarmServiceWorker(resolved.element);
      }
    } else {
      if (this.hoveredElement) {
        this.hoveredElement = null;
        this.overlayUI.hideHoverOverlay();
      }
    }
  }

  private bindDOMEvents() {
    // 1. Pointerdown: Head-start Tier 2 resolution before click fires & set up drag protection
    document.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        if (isContextInvalidated() || !hasValidExtensionContext()) return;

        this.currentPointerTarget = e.target as HTMLElement;
        this.isAltPressed = e.altKey;

        if (e.altKey && e.button === 0 && this.settings.captureMode) {
          this.isPointerDownWithAlt = true;
          this.isDragging = false;
          this.pointerDownX = e.clientX;
          this.pointerDownY = e.clientY;

          const resolved = resolveImageTarget(this.currentPointerTarget, {
            highestResolution: this.settings.highestResolution,
            cssBackgroundImages: this.settings.cssBackgroundImages,
          });
          this.lastPointerDownResolved = resolved;

          if (resolved && resolved.element instanceof HTMLElement) {
            this.lastEligibleHoveredMedia = resolved.element;
            this.headStartTier2(resolved.element);
            this.prewarmServiceWorker(resolved.element);
          }
        } else {
          this.isPointerDownWithAlt = false;
        }
      },
      true
    );

    // 2. Mouseover: Passive Tier 1 DOM pre-resolution (Deduplicated, 0 network, 0 Image probes)
    document.addEventListener(
      'mouseover',
      (e: MouseEvent) => {
        if (isContextInvalidated() || !hasValidExtensionContext()) return;

        this.currentPointerTarget = e.target as HTMLElement;
        this.isAltPressed = e.altKey;

        const mediaEl = findTargetImageElement(e.target);
        if (mediaEl && isEligibleCaptureImage(mediaEl, { isGoogleImages: isGoogleImagesPage() })) {
          this.lastEligibleHoveredMedia = mediaEl;
          // Synchronous Tier 1 DOM metadata only
          this.preResolveElementTier1(mediaEl);

          if (this.isAltPressed) {
            this.headStartTier2(mediaEl);
            this.prewarmServiceWorker(mediaEl);
          }
        } else {
          this.lastEligibleHoveredMedia = null;
        }

        this.updateHoverState(e.target);
      },
      true
    );

    // 3. Mousemove & Pointermove: Drag distance detection & hover updates
    document.addEventListener(
      'mousemove',
      (e: MouseEvent) => {
        if (isContextInvalidated() || !hasValidExtensionContext()) return;

        this.currentPointerTarget = e.target as HTMLElement;

        if (this.isPointerDownWithAlt) {
          const dist = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
          if (dist > DRAG_THRESHOLD_PX) {
            this.isDragging = true;
          }
        }

        if (this.isAltPressed !== e.altKey) {
          this.isAltPressed = e.altKey;
          if (this.isAltPressed && this.lastEligibleHoveredMedia) {
            this.headStartTier2(this.lastEligibleHoveredMedia);
            this.prewarmServiceWorker(this.lastEligibleHoveredMedia);
          }
          this.updateHoverState(e.target);
        }
      },
      true
    );

    // 4. Mouseout handler
    document.addEventListener(
      'mouseout',
      (e: MouseEvent) => {
        if (isContextInvalidated() || !this.hoveredElement) return;

        const related = e.relatedTarget as Node | null;
        if (!related || !this.hoveredElement.contains(related)) {
          this.hoveredElement = null;
          this.overlayUI.hideHoverOverlay();
        }
      },
      true
    );

    // 5. Keyboard State Tracking (Alt Keydown / Keyup / Window Blur)
    // Note: Screenshot shortcuts (Alt+S, Alt+Shift+S) are handled EXCLUSIVELY via chrome.commands.
    window.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        if (isContextInvalidated() || !hasValidExtensionContext()) return;

        if (e.key === 'Alt' || e.altKey) {
          if (!this.isAltPressed) {
            this.isAltPressed = true;
            if (this.lastEligibleHoveredMedia) {
              this.headStartTier2(this.lastEligibleHoveredMedia);
              this.prewarmServiceWorker(this.lastEligibleHoveredMedia);
            }
            this.updateHoverState(this.currentPointerTarget);
          }
        }
      },
      true
    );

    window.addEventListener(
      'keyup',
      (e: KeyboardEvent) => {
        if (isContextInvalidated()) return;

        if (e.key === 'Alt' || !e.altKey) {
          this.isAltPressed = false;
          this.isPointerDownWithAlt = false;
          this.activeProbingSessionId++;
          if (this.hoveredElement) {
            this.hoveredElement = null;
            this.overlayUI.hideHoverOverlay();
          }
        }
      },
      true
    );

    window.addEventListener('blur', () => {
      this.isAltPressed = false;
      this.isPointerDownWithAlt = false;
      this.isDragging = false;
      this.activeProbingSessionId++;
      if (this.hoveredElement) {
        this.hoveredElement = null;
        this.overlayUI.hideHoverOverlay();
      }
    });

    // 6. Click handler (Capture Phase: Top priority interception for ALT + CLICK only)
    window.addEventListener(
      'click',
      async (e: MouseEvent) => {
        if (isContextInvalidated() || !hasValidExtensionContext()) {
          return;
        }

        // Drag protection: If user dragged mouse > 6px, ignore capture
        if (this.isDragging) {
          this.isPointerDownWithAlt = false;
          this.isDragging = false;
          return;
        }

        const isEligibleAltClick =
          this.settings.captureMode &&
          e.altKey &&
          e.button === 0 &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.shiftKey;

        if (!isEligibleAltClick) {
          // Plain left-click or extension disabled: ALWAYS pass through completely!
          return;
        }

        const target = e.target;
        // Fast-Path: Check if pointerdown already resolved this target
        let syncResolved: ResolvedImageTarget | null = null;
        if (
          this.lastPointerDownResolved &&
          (this.lastPointerDownResolved.element === target ||
            (target instanceof Node && this.lastPointerDownResolved.element.contains(target)))
        ) {
          syncResolved = this.lastPointerDownResolved;
        } else {
          syncResolved = resolveImageTarget(target, {
            highestResolution: this.settings.highestResolution,
            cssBackgroundImages: this.settings.cssBackgroundImages,
          });
        }

        if (!syncResolved) {
          return;
        }

        // Special handling for Google Images search grid thumbnails
        const isGoogle = isGoogleImagesPage();
        if (
          isGoogle &&
          syncResolved.element instanceof HTMLImageElement &&
          isGoogleSearchThumbnail(syncResolved.element) &&
          !isGoogleLargePreview(syncResolved.element)
        ) {
          googleCaptureManager.startCapture(
            syncResolved.element,
            (highResUrl) => {
              void safeSendMessage({
                type: 'DOWNLOAD_IMAGE',
                url: highResUrl,
                elementInfo: {
                  isBackground: false,
                  altText: (syncResolved?.element as HTMLImageElement)?.alt,
                },
              }).catch((err) => {
                if (!isExtensionContextInvalidated(err)) {
                  console.warn('[Content] Download failed:', err);
                }
              });
            },
            () => {
              if (this.settings.toastNotifications && !isContextInvalidated()) {
                this.overlayUI.showToast('warning', 'Không tìm thấy ảnh chất lượng cao hơn');
              }
            }
          );
          return;
        }

        // Standard downloadable image targeted: suppress normal page link/Alt-click behavior
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const mediaEl = syncResolved.element;

        // Check pre-resolved cache for instant dispatch
        const preResolved = this.preResolvedMap.get(mediaEl);
        if (preResolved && preResolved.finalizedCandidate) {
          // Instant Warm Fast Path
          const sendRes = await safeSendMessage({
            type: 'DOWNLOAD_IMAGE',
            url: preResolved.finalizedCandidate.url,
            elementInfo: {
              isBackground: syncResolved.isBackground,
              altText: syncResolved.altText,
            },
          });
          if (!sendRes.ok) return;
          return;
        }

        // If probing is currently running, await it
        if (preResolved && preResolved.probingPromise) {
          try {
            const finalized = await preResolved.probingPromise;
            const finalUrl = finalized?.url || syncResolved.url;
            const sendRes = await safeSendMessage({
              type: 'DOWNLOAD_IMAGE',
              url: finalUrl,
              elementInfo: {
                isBackground: syncResolved.isBackground,
                altText: syncResolved.altText,
              },
            });
            if (!sendRes.ok) return;
            return;
          } catch (err) {
            if (isExtensionContextInvalidated(err)) {
              handleContextInvalidated();
              return;
            }
          }
        }

        // Cold Fallback Path: Asynchronously resolve
        try {
          const resolved = await resolveImageTargetAsync(
            target,
            {
              highestResolution: this.settings.highestResolution,
              cssBackgroundImages: this.settings.cssBackgroundImages,
            },
            preResolved
          );
          const targetUrl = resolved?.url || syncResolved.url;
          const sendRes = await safeSendMessage({
            type: 'DOWNLOAD_IMAGE',
            url: targetUrl,
            elementInfo: {
              isBackground: resolved?.isBackground ?? syncResolved.isBackground,
              altText: resolved?.altText ?? syncResolved.altText,
            },
          });
          if (!sendRes.ok) return;
        } catch (err) {
          if (isExtensionContextInvalidated(err)) {
            handleContextInvalidated();
            return; // STOP! Never execute fallback after context invalidation!
          }

          console.warn('[Content] Async resolution failed, using fallback:', err);
          void safeSendMessage({
            type: 'DOWNLOAD_IMAGE',
            url: syncResolved.url,
            elementInfo: {
              isBackground: syncResolved.isBackground,
              altText: syncResolved.altText,
            },
          }).catch(() => {});
        }
      },
      true
    );
  }

  /**
   * Idempotent Teardown: Cleans transient visual and observation state safely
   * when the extension context is invalidated (e.g. extension reloaded).
   */
  private teardown(): void {
    this.hoveredElement = null;
    this.isAltPressed = false;
    this.isPointerDownWithAlt = false;
    this.isDragging = false;

    try {
      this.overlayUI.hideHoverOverlay();
      this.overlayUI.destroy();
    } catch {}

    try {
      googleCaptureManager.cancel();
    } catch {}

    try {
      regionSelector.cancel();
    } catch {}

    this.preResolvedMap = new WeakMap();
  }
}

// Instantiate and initialize safely
const contentScope = globalThis as typeof globalThis & { __oigContentStarted?: boolean };
if (!contentScope.__oigContentStarted) {
  contentScope.__oigContentStarted = true;
  const controller = new ContentScriptController();
  controller.init().catch((err) => {
    if (!isExtensionContextInvalidated(err)) {
      console.error('[ContentScript] Initialization error:', err);
    }
  });
}
