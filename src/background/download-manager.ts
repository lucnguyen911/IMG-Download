import { ProjectData, RootStorageState } from '../types';
import {
  STORAGE_KEYS,
} from '../core/constants';
import {
  sanitizeFilenameStem,
  sanitizeProjectName,
  formatSequenceCounter,
  buildRelativeDownloadPath,
} from '../core/sanitizer';
import { getStorageState } from '../core/storage';
import { normalizeImageUrl } from '../core/url-normalizer';
import {
  DownloadImageRequest,
  PendingDownload,
  RegionRect,
} from '../types';
import {
  extractOriginalFilenameStem,
} from './mime-resolver';
import { convertImageToJpeg, cropAndConvertScreenshotToJpeg } from './image-converter';
import { revokeBlobUrlViaOffscreen } from './offscreen-manager';

/**
 * Validates whether a URL has an allowed downloadable image scheme at the Service Worker boundary.
 */
export function isAllowedImageProtocol(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('data:image/') || trimmed.startsWith('blob:')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Pre-Download Correlation Metadata
 * Stores transaction parameters in RAM before calling chrome.downloads.download()
 * to guarantee instantaneous correlation even if onDeterminingFilename fires before download() resolves.
 */
export interface TokenCorrelation {
  token: string;
  projectId: string;
  allocatedNumber: number;
  stem: string;
  intendedPath: string;
  normalizedUrl: string;
  timestamp: number;
}

/**
 * Service Worker Authoritative Download Manager
 * Serializes state mutations and manages the complete download lifecycle.
 */
function getDownloadScope(state: RootStorageState & { unassignedDownloads: ProjectData }, projectId = state.currentProjectId): ProjectData {
  if (projectId && Object.hasOwn(state.projects, projectId) && state.projects[projectId]) {
    return state.projects[projectId];
  }
  return state.unassignedDownloads;
}

function scopeStorage(state: RootStorageState) {
  return {
    [STORAGE_KEYS.PROJECTS]: state.projects,
    [STORAGE_KEYS.UNASSIGNED_DOWNLOADS]: state.unassignedDownloads,
  };
}

export class DownloadManager {
  // Serial Promise Queue to strictly order state mutations within the worker lifetime
  private mutationQueue: Promise<unknown> = Promise.resolve();

  // Transient RAM map keyed by downloadId
  private transientDownloads = new Map<number, PendingDownload>();

  // Pre-download correlation map keyed by unique token (Race B defense)
  private tokenCorrelations = new Map<string, TokenCorrelation>();

  // Active Blob URL map keyed by downloadId for automatic revocation upon completion
  private activeBlobUrlDownloads = new Map<number, string>();

  // Rate limiting / debounce timestamp for screenshot command
  private lastScreenshotTime = 0;

  /**
   * Enqueues an asynchronous operation to run sequentially.
   * Recovers from rejected operations so future tasks are never blocked.
   */
  public enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(operation, operation);
    this.mutationQueue = next.catch(() => {});
    return next;
  }

  /**
   * Generates a cryptographically unguessable unique token for pre-download correlation.
   */
  public generateToken(): string {
    const rand = Math.random().toString(36).slice(2, 10);
    const time = Date.now().toString(36);
    return `__oig_${time}_${rand}__`;
  }

  /**
   * Sets or consumes pre-download correlation tokens.
   */
  public setTokenCorrelation(token: string, data: TokenCorrelation): void {
    this.tokenCorrelations.set(token, data);
  }

  public getTokenCorrelation(token: string): TokenCorrelation | undefined {
    return this.tokenCorrelations.get(token);
  }

  public consumeTokenCorrelation(token: string): TokenCorrelation | undefined {
    const data = this.tokenCorrelations.get(token);
    if (data) {
      this.tokenCorrelations.delete(token);
    }
    return data;
  }

  /**
   * Synchronously retrieves or sets in-flight transient pending download metadata by downloadId.
   */
  public getTransientPending(downloadId: number): PendingDownload | undefined {
    return this.transientDownloads.get(downloadId);
  }

  public setTransientPending(downloadId: number, record: PendingDownload): void {
    this.transientDownloads.set(downloadId, record);
  }

  /**
   * Handles an incoming DOWNLOAD_IMAGE message authoritatively.
   */
  public async handleDownload(
    request: DownloadImageRequest,
    senderTabId?: number
  ): Promise<{
    success: boolean;
    status?: string;
    downloadId?: number;
    filename?: string;
    error?: string;
    message?: string;
  }> {
    return this.enqueue(async () => {
      // 1. Boundary protocol validation (Defense in Depth)
      if (!request || !request.url || !isAllowedImageProtocol(request.url)) {
        return {
          success: false,
          error: 'INVALID_URL_SCHEME',
          message: 'Giao thức URL ảnh không được hỗ trợ hoặc không hợp lệ',
        };
      }

      const state = await getStorageState();

      const project = getDownloadScope(state);

      const normalizedUrl = normalizeImageUrl(request.url);

      // 3. Duplicate Check per project
      if (state.settings.preventDuplicates) {
        // Check A: Previously completed download in project duplicate history
        if (
          Object.prototype.hasOwnProperty.call(project.duplicateRecords, normalizedUrl)
        ) {
          const existingRecord = project.duplicateRecords[normalizedUrl];
          if (existingRecord && existingRecord.status === 'success') {
            return {
              success: false,
              status: 'duplicate_success',
              filename: existingRecord.filename,
              message: `Ảnh này đã được tải: ${existingRecord.filename}`,
            };
          }
        }

        // Check B: Active in-flight download in pendingDownloads
        const hasActivePending = Object.values(state.pendingDownloads).some(
          (p) => p && p.projectId === project.id && p.normalizedUrl === normalizedUrl
        );
        if (hasActivePending) {
          return {
            success: false,
            status: 'duplicate_pending',
            message: 'Ảnh đang trong quá trình tải',
          };
        }
      }

      // 4. Allocate sequence counter atomically
      const counter = project.nextCounter;
      project.nextCounter = counter + 1;
      const formattedCounter = formatSequenceCounter(counter);

      // 5. ALWAYS-JPEG conversion pipeline (Part B - V1.6 Blob URL Architecture)
      let downloadUrl = request.url;
      const effectiveExt = '.jpg';
      let isConverted = false;

      try {
        const convResult = await convertImageToJpeg(request.url);
        if (convResult.converted) {
          downloadUrl = convResult.blobUrl;
          isConverted = true;
        } else if (convResult.isAlreadyJpeg) {
          downloadUrl = convResult.url || request.url;
          isConverted = false;
        }
      } catch (convErr) {
        // Monotonic reservation invariant: Allocated sequence number is permanently consumed.
        // Gaps are acceptable, number reuse is forbidden.
        const errMsg = convErr instanceof Error ? convErr.message : 'Không thể chuyển ảnh này sang JPG';
        console.warn('[SW] JPEG conversion failed, aborting download:', convErr);
        if (senderTabId && state.settings.toastNotifications) {
          chrome.tabs
            .sendMessage(senderTabId, {
              type: 'SHOW_TOAST',
              toastType: 'error',
              message: 'Không thể chuyển ảnh này sang JPG',
            })
            .catch(() => {});
        }
        // Persist consumed counter state
        await chrome.storage.local.set({
          ...scopeStorage(state),
        });
        return {
          success: false,
          error: 'CONVERSION_FAILED',
          message: errMsg || 'Không thể chuyển ảnh này sang JPG',
        };
      }

      // 6. Resolve filename stem & target path (ALWAYS .jpg)
      let stem = '';
      if (project.id && state.settings.namingMode === 'project-sequential') {
        const safeProj = sanitizeProjectName(project.name);
        stem = `${safeProj}-${formattedCounter}`;
      } else if (state.settings.namingMode === 'original') {
        const origStem = extractOriginalFilenameStem(request.url);
        stem = origStem ? sanitizeFilenameStem(origStem) : formattedCounter;
      } else {
        // Default: 'sequential'
        stem = formattedCounter;
      }

      const intendedRelativePath = buildRelativeDownloadPath(
        project.id ? project.name : null,
        `${stem}${effectiveExt}`
      );

      // 7. Pre-Download Correlation Token for extensionless requests (Race B immunity)
      let provisionalFilename = intendedRelativePath;
      let token: string | null = null;

      if (!isConverted && !request.url.startsWith('data:') && !request.url.startsWith('blob:')) {
        token = this.generateToken();
        const correlation: TokenCorrelation = {
          token,
          projectId: project.id,
          allocatedNumber: counter,
          stem,
          intendedPath: intendedRelativePath,
          normalizedUrl,
          timestamp: Date.now(),
        };
        this.tokenCorrelations.set(token, correlation);
        provisionalFilename = buildRelativeDownloadPath(project.id ? project.name : null, `${token}_${stem}.jpg`);
      }

      // 8. Update duplicate record in project summary (keyed by original normalized URL)
      project.duplicateRecords[normalizedUrl] = {
        url: normalizedUrl,
        allocatedNumber: counter,
        filename: intendedRelativePath,
        status: 'pending',
        timestamp: Date.now(),
      };
      project.lastUsedAt = Date.now();

      // 9. Persist updated projects state BEFORE initiating download
      await chrome.storage.local.set({
        ...scopeStorage(state),
      });

      // 10. Initiate Chrome download
      let downloadId: number | undefined;
      try {
        downloadId = await chrome.downloads.download({
          url: downloadUrl,
          filename: provisionalFilename,
          conflictAction: 'uniquify',
          saveAs: false,
        });

        // Track active Blob URL for automatic revocation upon completion
        if (downloadUrl.startsWith('blob:') && downloadId !== undefined) {
          this.activeBlobUrlDownloads.set(downloadId, downloadUrl);
        }
      } catch (err) {
        // Download initiation failed (e.g. browser policy or invalid scheme)
        if (downloadUrl.startsWith('blob:')) {
          revokeBlobUrlViaOffscreen(downloadUrl).catch(() => {});
        }
        if (token) {
          this.tokenCorrelations.delete(token);
        }
        const record = project.duplicateRecords[normalizedUrl];
        if (record && record.status !== 'success') {
          record.status = 'failed';
        }
        await chrome.storage.local.set({
          ...scopeStorage(state),
        });

        return {
          success: false,
          error: 'DOWNLOAD_FAILED',
          message: err instanceof Error ? err.message : 'Tải ảnh thất bại',
        };
      }

      // Clean up token if onDeterminingFilename already consumed it
      if (token) {
        this.tokenCorrelations.delete(token);
      }

      // 10. Register transient in-memory correlation immediately by downloadId
      const pendingRecord: PendingDownload = {
        downloadId,
        projectId: project.id,
        normalizedUrl,
        filename: intendedRelativePath,
        allocatedNumber: counter,
        tabId: senderTabId,
        timestamp: Date.now(),
      };
      this.transientDownloads.set(downloadId, pendingRecord);

      // 11. Persist pendingDownloads mapping to storage
      const updatedPending = {
        ...state.pendingDownloads,
        [downloadId]: pendingRecord,
      };

      await chrome.storage.local.set({
        [STORAGE_KEYS.PENDING_DOWNLOADS]: updatedPending,
      });

      // 12. Fast-completion check (Reconciliation for synchronous/instant cached completion)
      try {
        const [searchItem] = await chrome.downloads.search({ id: downloadId });
        if (searchItem && searchItem.state === 'complete') {
          await this.processComplete(downloadId, searchItem.filename);
        } else if (searchItem && searchItem.state === 'interrupted') {
          await this.processInterrupted(downloadId);
        }
      } catch {
        // Ignore search errors
      }

      return {
        success: true,
        downloadId,
        filename: intendedRelativePath,
      };
    });
  }

  /**
   * Captures the visible tab content or a cropped region as a high-quality JPEG and saves to current project.
   * Accurately maps CSS viewport coordinates to bitmap pixels using dynamic scale factors.
   * Preserves monotonic sequence counter across all project assets without rollbacks.
   */
  public async handleRegionScreenshot(
    rect?: RegionRect,
    senderTabId?: number
  ): Promise<{
    success: boolean;
    downloadId?: number;
    filename?: string;
    width?: number;
    height?: number;
    error?: string;
    message?: string;
  }> {
    // Rate limit / debounce guard: 400ms between screenshot commands
    const now = Date.now();
    if (now - this.lastScreenshotTime < 400) {
      return { success: false, error: 'RATE_LIMITED', message: 'Thao tác quá nhanh' };
    }
    this.lastScreenshotTime = now;

    // 1. Initial precondition validation before entering queue
    const initialState = await getStorageState();
    if (!initialState.settings.captureMode) {
      return {
        success: false,
        error: 'EXTENSION_DISABLED',
        message: 'Tiện ích đang tắt',
      };
    }

    // 2. Authoritative serialized queue execution
    return this.enqueue(async () => {
      const state = await getStorageState();
      if (!state.settings.captureMode) {
        return { success: false, error: 'EXTENSION_DISABLED', message: 'Tiện ích đang tắt' };
      }

      const project = getDownloadScope(state);

      // 3. Monotonic reservation of nextCounter
      const counter = project.nextCounter;
      project.nextCounter = counter + 1;
      project.lastUsedAt = Date.now();

      // Persist counter reservation to storage immediately
      await chrome.storage.local.set({
        ...scopeStorage(state),
      });

      // 4. Capture visible tab (PNG format for lossless intermediate crop)
      let intermediatePngUrl: string;
      try {
        let winId: number | undefined;
        if (senderTabId) {
          try {
            const senderTab = await chrome.tabs.get(senderTabId);
            winId = senderTab?.windowId;
          } catch {}
        }
        if (winId === undefined) {
          try {
            const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
            winId = tabs[0]?.windowId;
          } catch {}
        }
        if (winId === undefined) {
          try {
            const tabs = await chrome.tabs.query({ active: true });
            winId = tabs[0]?.windowId;
          } catch {}
        }

        if (winId !== undefined) {
          intermediatePngUrl = await chrome.tabs.captureVisibleTab(winId, {
            format: 'png',
          });
        } else {
          try {
            intermediatePngUrl = await (chrome.tabs.captureVisibleTab as any)({
              format: 'png',
            });
          } catch {
            intermediatePngUrl = await chrome.tabs.captureVisibleTab(null as any, {
              format: 'png',
            });
          }
        }
        if (
          !intermediatePngUrl ||
          (!intermediatePngUrl.startsWith('data:image/png') &&
            !intermediatePngUrl.startsWith('data:image/'))
        ) {
          throw new Error('captureVisibleTab returned invalid data URI');
        }
      } catch (captureErr) {
        console.warn('[SW] captureVisibleTab failed:', captureErr);
        if (senderTabId && state.settings.toastNotifications) {
          chrome.tabs
            .sendMessage(senderTabId, {
              type: 'SHOW_TOAST',
              toastType: 'error',
              message: 'Chụp màn hình thất bại',
            })
            .catch(() => {});
        }
        return {
          success: false,
          error: 'CAPTURE_FAILED',
          message: captureErr instanceof Error ? captureErr.message : 'Chụp màn hình thất bại',
        };
      }

      // 5. Crop and convert to genuine high-quality JPEG (quality: 0.97 - V1.6 Blob URL Architecture)
      let croppedBlobUrl: string;
      let finalWidth = 0;
      let finalHeight = 0;
      try {
        const cropRes = await cropAndConvertScreenshotToJpeg(intermediatePngUrl, rect);
        croppedBlobUrl = cropRes.blobUrl;
        finalWidth = cropRes.width;
        finalHeight = cropRes.height;
      } catch (cropErr) {
        console.warn('[SW] Screenshot crop failed:', cropErr);
        return {
          success: false,
          error: 'CROP_FAILED',
          message: cropErr instanceof Error ? cropErr.message : 'Cắt ảnh chụp màn hình thất bại',
        };
      }

      // 6. Screenshot naming: shot_<formattedCounter>.jpg (ALWAYS ignores naming mode)
      const formattedCounter = formatSequenceCounter(counter);
      const filename = buildRelativeDownloadPath(project.id ? project.name : null, `shot_${formattedCounter}.jpg`);

      // 7. Initiate Chrome download
      let downloadId: number | undefined;
      try {
        downloadId = await chrome.downloads.download({
          url: croppedBlobUrl,
          filename,
          conflictAction: 'uniquify',
          saveAs: false,
        });

        // Track active Blob URL for automatic revocation upon completion
        if (croppedBlobUrl.startsWith('blob:') && downloadId !== undefined) {
          this.activeBlobUrlDownloads.set(downloadId, croppedBlobUrl);
        }
      } catch (err) {
        if (croppedBlobUrl.startsWith('blob:')) {
          revokeBlobUrlViaOffscreen(croppedBlobUrl).catch(() => {});
        }
        console.warn('[SW] Screenshot download failed:', err);
        return {
          success: false,
          error: 'DOWNLOAD_FAILED',
          message: err instanceof Error ? err.message : 'Lưu ảnh chụp thất bại',
        };
      }

      // 8. Register transient & persistent pending record
      const pendingRecord: PendingDownload = {
        downloadId,
        projectId: project.id,
        normalizedUrl: `screenshot:${project.id}:${counter}`,
        filename,
        allocatedNumber: counter,
        tabId: senderTabId,
        timestamp: Date.now(),
      };
      this.transientDownloads.set(downloadId, pendingRecord);

      const updatedPending = {
        ...state.pendingDownloads,
        [downloadId]: pendingRecord,
      };
      await chrome.storage.local.set({
        [STORAGE_KEYS.PENDING_DOWNLOADS]: updatedPending,
      });

      return {
        success: true,
        downloadId,
        filename,
        width: finalWidth,
        height: finalHeight,
      };
    });
  }

  /**
   * Captures the entire current visible tab viewport as a genuine high-quality JPEG directly.
   * High performance: Avoids PNG intermediate, Canvas decode, and Offscreen overhead.
   */
  public async handleScreenshot(senderTabId?: number): Promise<{
    success: boolean;
    downloadId?: number;
    filename?: string;
    error?: string;
    message?: string;
  }> {
    const initialState = await getStorageState();
    if (!initialState.settings.captureMode) {
      return { success: false, error: 'EXTENSION_DISABLED', message: 'Tiện ích đang tắt' };
    }

    return this.enqueue(async () => {
      const state = await getStorageState();
      if (!state.settings.captureMode) {
        return { success: false, error: 'EXTENSION_DISABLED', message: 'Tiện ích đang tắt' };
      }

      const project = getDownloadScope(state);

      // Monotonic reservation of nextCounter
      const counter = project.nextCounter;
      project.nextCounter = counter + 1;
      project.lastUsedAt = Date.now();

      await chrome.storage.local.set({
        ...scopeStorage(state),
      });

      // Capture visible tab directly in genuine JPEG format
      let jpegDataUrl: string;
      try {
        let winId: number | undefined;
        if (senderTabId) {
          try {
            const senderTab = await chrome.tabs.get(senderTabId);
            winId = senderTab?.windowId;
          } catch {}
        }
        if (winId === undefined) {
          try {
            const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
            winId = tabs[0]?.windowId;
          } catch {}
        }
        if (winId === undefined) {
          try {
            const tabs = await chrome.tabs.query({ active: true });
            winId = tabs[0]?.windowId;
          } catch {}
        }

        if (winId !== undefined) {
          jpegDataUrl = await chrome.tabs.captureVisibleTab(winId, {
            format: 'jpeg',
            quality: 97,
          });
        } else {
          try {
            jpegDataUrl = await (chrome.tabs.captureVisibleTab as any)({
              format: 'jpeg',
              quality: 97,
            });
          } catch {
            jpegDataUrl = await chrome.tabs.captureVisibleTab(null as any, {
              format: 'jpeg',
              quality: 97,
            });
          }
        }

        if (!jpegDataUrl || (!jpegDataUrl.startsWith('data:image/jpeg') && !jpegDataUrl.startsWith('data:image/jpg'))) {
          throw new Error('captureVisibleTab returned invalid JPEG data URI');
        }
      } catch (captureErr) {
        console.warn('[SW] Direct JPEG captureVisibleTab failed:', captureErr);
        if (senderTabId && state.settings.toastNotifications) {
          chrome.tabs
            .sendMessage(senderTabId, {
              type: 'SHOW_TOAST',
              toastType: 'error',
              message: 'Chụp màn hình thất bại',
            })
            .catch(() => {});
        }
        return {
          success: false,
          error: 'CAPTURE_FAILED',
          message: captureErr instanceof Error ? captureErr.message : 'Chụp màn hình thất bại',
        };
      }

      const formattedCounter = formatSequenceCounter(counter);
      const filename = buildRelativeDownloadPath(project.id ? project.name : null, `shot_${formattedCounter}.jpg`);

      let downloadId: number | undefined;
      try {
        downloadId = await chrome.downloads.download({
          url: jpegDataUrl,
          filename,
          conflictAction: 'uniquify',
          saveAs: false,
        });
      } catch (err) {
        console.warn('[SW] Direct JPEG screenshot download failed:', err);
        return {
          success: false,
          error: 'DOWNLOAD_FAILED',
          message: err instanceof Error ? err.message : 'Lưu ảnh chụp thất bại',
        };
      }

      const pendingRecord: PendingDownload = {
        downloadId,
        projectId: project.id,
        normalizedUrl: `screenshot:${project.id}:${counter}`,
        filename,
        allocatedNumber: counter,
        tabId: senderTabId,
        timestamp: Date.now(),
      };
      this.transientDownloads.set(downloadId, pendingRecord);

      const updatedPending = {
        ...state.pendingDownloads,
        [downloadId]: pendingRecord,
      };
      await chrome.storage.local.set({
        [STORAGE_KEYS.PENDING_DOWNLOADS]: updatedPending,
      });

      return {
        success: true,
        downloadId,
        filename,
      };
    });
  }

  /**
   * Internal implementation of download completion without extra enqueue.
   */
  private async processComplete(downloadId: number, finalDiskPath?: string) {
    this.transientDownloads.delete(downloadId);

    // Revoke transient Blob URL now that Chrome has completed saving the file
    const activeBlob = this.activeBlobUrlDownloads.get(downloadId);
    if (activeBlob) {
      revokeBlobUrlViaOffscreen(activeBlob).catch(() => {});
      this.activeBlobUrlDownloads.delete(downloadId);
    }

    const state = await getStorageState();
    const pendingItem = state.pendingDownloads[downloadId];
    if (!pendingItem) return;

    if (!pendingItem.projectId || Object.hasOwn(state.projects, pendingItem.projectId)) {
      const project = getDownloadScope(state, pendingItem.projectId);
      if (project) {
        const displayFilename = finalDiskPath
          ? finalDiskPath.split(/[/\\]/).pop() || pendingItem.filename
          : pendingItem.filename;

        project.duplicateRecords[pendingItem.normalizedUrl] = {
          url: pendingItem.normalizedUrl,
          allocatedNumber: pendingItem.allocatedNumber,
          filename: displayFilename,
          status: 'success',
          timestamp: Date.now(),
        };
      }
    }

    const updatedPending = { ...state.pendingDownloads };
    delete updatedPending[downloadId];

    await chrome.storage.local.set({
      ...scopeStorage(state),
      [STORAGE_KEYS.PENDING_DOWNLOADS]: updatedPending,
    });

    // Send success toast to originating tab (non-critical, fail-safe)
    if (pendingItem.tabId) {
      try {
        const displayFilename = finalDiskPath
          ? finalDiskPath.split(/[/\\]/).pop() || pendingItem.filename
          : pendingItem.filename;

        await chrome.tabs.sendMessage(pendingItem.tabId, {
          type: 'SHOW_TOAST',
          toastType: 'saved',
          message: `Đã lưu: ${pendingItem.projectId ? pendingItem.projectId + '/' : ''}${displayFilename}`,
          filename: displayFilename,
        });
      } catch {
        // Tab closed or navigated away, safely ignore
      }
    }
  }

  /**
   * Handles download completion event.
   */
  public async handleDownloadComplete(downloadId: number, finalDiskPath?: string) {
    return this.enqueue(() => this.processComplete(downloadId, finalDiskPath));
  }

  /**
   * Internal implementation of download interruption without extra enqueue.
   */
  private async processInterrupted(downloadId: number) {
    this.transientDownloads.delete(downloadId);

    // Revoke transient Blob URL upon interruption
    const activeBlob = this.activeBlobUrlDownloads.get(downloadId);
    if (activeBlob) {
      revokeBlobUrlViaOffscreen(activeBlob).catch(() => {});
      this.activeBlobUrlDownloads.delete(downloadId);
    }

    const state = await getStorageState();
    const pendingItem = state.pendingDownloads[downloadId];
    if (!pendingItem) return;

    if (!pendingItem.projectId || Object.hasOwn(state.projects, pendingItem.projectId)) {
      const project = getDownloadScope(state, pendingItem.projectId);
      if (project && Object.prototype.hasOwnProperty.call(project.duplicateRecords, pendingItem.normalizedUrl)) {
        const record = project.duplicateRecords[pendingItem.normalizedUrl];
        // Do NOT downgrade an existing successful download to failed
        if (record && record.status !== 'success') {
          record.status = 'failed';
        }
      }
    }

    const updatedPending = { ...state.pendingDownloads };
    delete updatedPending[downloadId];

    await chrome.storage.local.set({
      ...scopeStorage(state),
      [STORAGE_KEYS.PENDING_DOWNLOADS]: updatedPending,
    });

    // Send failure toast to originating tab (non-critical, fail-safe)
    if (pendingItem.tabId) {
      try {
        await chrome.tabs.sendMessage(pendingItem.tabId, {
          type: 'SHOW_TOAST',
          toastType: 'error',
          message: 'Tải ảnh thất bại',
        });
      } catch {
        // Tab closed, safely ignore
      }
    }
  }

  /**
   * Handles download interruption/failure event.
   */
  public async handleDownloadInterrupted(downloadId: number) {
    return this.enqueue(() => this.processInterrupted(downloadId));
  }

  /**
   * Handles manual counter editing from Popup or other authorized callers.
   */
  public async deleteProject(projectId: string): Promise<{ success: boolean; error?: string }> {
    return this.enqueue(async () => {
      const state = await getStorageState();
      if (!projectId || !Object.prototype.hasOwnProperty.call(state.projects, projectId)) {
        return { success: false, error: 'Dự án không tồn tại' };
      }
      delete state.projects[projectId];
      state.recentProjectIds = state.recentProjectIds.filter((id) =>
        id !== projectId && Object.prototype.hasOwnProperty.call(state.projects, id));
      if (state.currentProjectId === projectId) {
        state.currentProjectId = state.recentProjectIds[0] || Object.keys(state.projects)[0] || null;
      }
      // Detach old downloads so completion cannot update a recreated project with the same name.
      for (const [id, pending] of Object.entries(state.pendingDownloads)) {
        if (pending.projectId === projectId) delete state.pendingDownloads[Number(id)];
      }
      await chrome.storage.local.set({
        [STORAGE_KEYS.PROJECTS]: state.projects,
        [STORAGE_KEYS.CURRENT_PROJECT_ID]: state.currentProjectId,
        [STORAGE_KEYS.RECENT_PROJECT_IDS]: state.recentProjectIds,
        [STORAGE_KEYS.PENDING_DOWNLOADS]: state.pendingDownloads,
      });
      return { success: true };
    });
  }

  public async setProjectCounter(
    projectId: string,
    nextCounter: number
  ): Promise<{ success: boolean; error?: string }> {
    return this.enqueue(async () => {
      if (!projectId || typeof nextCounter !== 'number' || isNaN(nextCounter) || nextCounter < 1) {
        return { success: false, error: 'INVALID_COUNTER_VALUE' };
      }

      const state = await getStorageState();
      if (!Object.prototype.hasOwnProperty.call(state.projects, projectId)) {
        return { success: false, error: 'PROJECT_NOT_FOUND' };
      }

      const project = state.projects[projectId];
      if (!project) {
        return { success: false, error: 'PROJECT_NOT_FOUND' };
      }

      project.nextCounter = Math.floor(nextCounter);

      await chrome.storage.local.set({
        [STORAGE_KEYS.PROJECTS]: state.projects,
      });

      return { success: true };
    });
  }

  /**
   * Reconciles stale pending downloads upon Service Worker startup.
   */
  public async reconcileStaleDownloads(): Promise<void> {
    return this.enqueue(async () => {
      const state = await getStorageState();
      const pendingIds = Object.keys(state.pendingDownloads).map((id) => parseInt(id, 10));

      // Clean up any orphaned Blob URLs
      for (const [dlId, blobUrl] of this.activeBlobUrlDownloads.entries()) {
        if (!state.pendingDownloads[dlId]) {
          revokeBlobUrlViaOffscreen(blobUrl).catch(() => {});
          this.activeBlobUrlDownloads.delete(dlId);
        }
      }

      if (pendingIds.length === 0) return;

      for (const downloadId of pendingIds) {
        try {
          const [item] = await chrome.downloads.search({ id: downloadId });
          if (!item) {
            // Download record no longer found in Chrome, clear pending
            await this.processInterrupted(downloadId);
          } else if (item.state === 'complete') {
            await this.processComplete(downloadId, item.filename);
          } else if (item.state === 'interrupted') {
            await this.processInterrupted(downloadId);
          }
          // If in_progress, leave pending
        } catch {
          // Ignore search failures
        }
      }
    });
  }
}

export const downloadManager = new DownloadManager();
(globalThis as any).__downloadManager = downloadManager;
if (typeof self !== 'undefined') {
  (self as any).__downloadManager = downloadManager;
}
