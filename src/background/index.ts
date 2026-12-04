import { STORAGE_KEYS } from '../core/constants';
import { ensureContentScript } from '../core/content-connection';
import { sanitizeProjectName } from '../core/sanitizer';
import { getStorageState, initializeStorage } from '../core/storage';
import { ExtensionMessage, ProjectData } from '../types';
import { downloadManager } from './download-manager';
import { resolveExtensionFromMime } from './mime-resolver';
import { ensureOffscreenDocument } from './offscreen-manager';

// Expose downloadManager internally on globalThis for robust inspection and testing
(globalThis as any).__downloadManager = downloadManager;

// 1. Initialize storage and reconcile on install/startup
chrome.runtime.onInstalled.addListener(async (details) => {
  console.log('[One Click Image Grabber] Installed/updated:', details.reason);
  await initializeStorage();
});

// Reconcile any in-flight downloads after service worker restart/wake
downloadManager.reconcileStaleDownloads().catch((err) => {
  console.error('[One Click Image Grabber] Failed to reconcile stale downloads:', err);
});

// 2. Runtime Message Router
chrome.runtime.onMessage.addListener(
  (
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: unknown) => void
  ) => {
    if (!message || typeof message !== 'object') return false;

    if (message.type === 'DOWNLOAD_IMAGE') {
      const tabId = sender.tab?.id;
      downloadManager
        .handleDownload(message, tabId)
        .then((res) => sendResponse(res))
        .catch((err) => {
          sendResponse({
            success: false,
            error: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Lỗi nội bộ',
          });
        });
      return true; // Keep channel open for async response
    }

    if (message.type === 'PREPARE_CAPTURE') {
      if (message.needsConversion) {
        ensureOffscreenDocument().catch(() => {});
      }
      sendResponse({ success: true, ready: true });
      return false;
    }

    if (message.type === 'REGION_SCREENSHOT_SELECTED') {
      const tabId = sender.tab?.id;
      downloadManager
        .handleRegionScreenshot(message.rect, tabId)
        .then((res) => sendResponse(res))
        .catch((err) => {
          sendResponse({
            success: false,
            error: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Lỗi chụp màn hình',
          });
        });
      return true;
    }

    if (message.type === 'CAPTURE_REGION_SCREENSHOT') {
      const tabId = sender.tab?.id;
      downloadManager
        .handleRegionScreenshot(message.rect, tabId)
        .then((res) => sendResponse(res))
        .catch((err) => {
          sendResponse({
            success: false,
            error: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Lỗi chụp màn hình',
          });
        });
      return true;
    }

    if (message.type === 'CAPTURE_SCREENSHOT') {
      const tabId = sender.tab?.id;
      downloadManager
        .handleScreenshot(tabId)
        .then((res) => sendResponse(res))
        .catch((err) => {
          sendResponse({
            success: false,
            error: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Lỗi chụp màn hình',
          });
        });
      return true;
    }

    if (message.type === 'DELETE_PROJECT') {
      downloadManager.deleteProject(message.projectId)
        .then(sendResponse)
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;
    }

    if (message.type === 'SET_PROJECT_COUNTER') {
      downloadManager
        .setProjectCounter(message.projectId, message.nextCounter)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;
    }

    if (message.type === 'CREATE_PROJECT') {
      downloadManager
        .enqueue(async () => {
          const cleanName = sanitizeProjectName(message.name);
          if (!cleanName) {
            return {
              success: false,
              error: 'INVALID_NAME',
              message: 'Tên dự án không được để trống',
            };
          }

          const state = await getStorageState();
          const projectId = cleanName;

          // If project already exists with this sanitized ID, do NOT overwrite it! Select it instead.
          if (Object.prototype.hasOwnProperty.call(state.projects, projectId)) {
            state.currentProjectId = projectId;
            const existingProj = state.projects[projectId];
            if (existingProj) {
              existingProj.lastUsedAt = Date.now();
            }
            if (!state.recentProjectIds.includes(projectId)) {
              state.recentProjectIds.unshift(projectId);
              state.recentProjectIds = state.recentProjectIds.slice(0, 10);
            }
            await chrome.storage.local.set({
              [STORAGE_KEYS.PROJECTS]: state.projects,
              [STORAGE_KEYS.CURRENT_PROJECT_ID]: state.currentProjectId,
              [STORAGE_KEYS.RECENT_PROJECT_IDS]: state.recentProjectIds,
            });
            return {
              success: true,
              project: state.projects[projectId],
              existed: true,
            };
          }

          const newProject: ProjectData = {
            id: projectId,
            name: cleanName,
            nextCounter: 1,
            duplicateRecords: {},
            createdAt: Date.now(),
            lastUsedAt: Date.now(),
          };

          state.projects[projectId] = newProject;
          state.currentProjectId = projectId;
          if (!state.recentProjectIds.includes(projectId)) {
            state.recentProjectIds.unshift(projectId);
            state.recentProjectIds = state.recentProjectIds.slice(0, 10);
          }

          await chrome.storage.local.set({
            [STORAGE_KEYS.PROJECTS]: state.projects,
            [STORAGE_KEYS.CURRENT_PROJECT_ID]: state.currentProjectId,
            [STORAGE_KEYS.RECENT_PROJECT_IDS]: state.recentProjectIds,
          });

          return { success: true, project: newProject };
        })
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;
    }

    if (message.type === 'SELECT_PROJECT') {
      downloadManager
        .enqueue(async () => {
          const state = await getStorageState();
          if (!message.projectId) {
            await chrome.storage.local.set({ [STORAGE_KEYS.CURRENT_PROJECT_ID]: null });
            return { success: true };
          }
          if (Object.prototype.hasOwnProperty.call(state.projects, message.projectId)) {
            const targetProj = state.projects[message.projectId];
            if (targetProj) {
              state.currentProjectId = message.projectId;
              targetProj.lastUsedAt = Date.now();
              if (!state.recentProjectIds.includes(message.projectId)) {
                state.recentProjectIds.unshift(message.projectId);
                state.recentProjectIds = state.recentProjectIds.slice(0, 10);
              }
              await chrome.storage.local.set({
                [STORAGE_KEYS.PROJECTS]: state.projects,
                [STORAGE_KEYS.CURRENT_PROJECT_ID]: state.currentProjectId,
                [STORAGE_KEYS.RECENT_PROJECT_IDS]: state.recentProjectIds,
              });
              return { success: true, project: targetProj };
            }
          }
          return { success: false, error: 'PROJECT_NOT_FOUND', message: 'Dự án không tồn tại' };
        })
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;
    }

    return false;
  }
);

// 3. Keyboard Commands: Alt+Shift+D (Toggle), Alt+Shift+S (Region Screenshot)
chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-capture-mode') {
    downloadManager
      .enqueue(async () => {
        const state = await getStorageState();
        const newMode = !state.settings.captureMode;
        await chrome.storage.local.set({
          [STORAGE_KEYS.SETTINGS]: {
            ...state.settings,
            captureMode: newMode,
          },
        });
        console.log('[One Click Image Grabber] Capture mode toggled via shortcut command:', newMode);
      })
      .catch((err) => {
        console.error('[One Click Image Grabber] Shortcut toggle error:', err);
      });
  } else if (command === 'capture-project-screenshot') {
    // Acquire active tab id for full visible tab screenshot
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, async (tabs) => {
      const activeTab = tabs[0];
      if (!activeTab?.id) return;

      const state = await getStorageState();
      if (!state.settings.captureMode) {
        return; // Tiện ích TẮT -> không làm gì
      }

      downloadManager.handleScreenshot(activeTab.id).catch((err) => {
        console.warn('[SW] Full visible tab screenshot capture error:', err);
      });
    });
  } else if (command === 'capture-region-screenshot') {
    // Acquire active tab id for context & user toast feedback
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, async (tabs) => {
      const activeTab = tabs[0];
      if (!activeTab?.id) return;

      const state = await getStorageState();
      if (!state.settings.captureMode) {
        return; // Tiện ích TẮT -> không làm gì
      }

      // Existing tabs may not have a content script after install/update.
      try {
        await ensureContentScript(activeTab.id);
        await chrome.tabs.sendMessage(activeTab.id, { type: 'START_REGION_SCREENSHOT' });
      } catch (err) {
        console.warn('[SW] Could not send START_REGION_SCREENSHOT to active tab:', err);
        await chrome.action.setBadgeText({ tabId: activeTab.id, text: '!' });
        await chrome.action.setTitle({ tabId: activeTab.id, title: 'Không thể chụp vùng trên trang này. Hãy mở một trang web http/https và thử lại.' });
      }
    });
  }
});

// 4. onDeterminingFilename: Determine final filename for downloads
chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
  // CRITICAL: Only handle downloads initiated by this extension
  if (downloadItem.byExtensionId !== chrome.runtime.id) {
    return false;
  }

  // 1. Check for Pre-Download Correlation Token (100% immune to Race B)
  const tokenMatch = downloadItem.filename.match(/__oig_[a-zA-Z0-9_]+__/);
  if (tokenMatch) {
    const token = tokenMatch[0];
    const correlation = downloadManager.consumeTokenCorrelation(token);
    if (correlation) {
      const detectedExt = resolveExtensionFromMime(downloadItem.mime);
      const finalPath = detectedExt && !/\.[a-zA-Z0-9]{3,4}$/.test(correlation.intendedPath)
        ? `${correlation.intendedPath}${detectedExt}`
        : correlation.intendedPath;

      // Register transient pending download immediately for upcoming download onChanged events
      downloadManager.setTransientPending(downloadItem.id, {
        downloadId: downloadItem.id,
        projectId: correlation.projectId,
        normalizedUrl: correlation.normalizedUrl,
        filename: finalPath,
        allocatedNumber: correlation.allocatedNumber,
        timestamp: Date.now(),
      });

      suggest({
        filename: finalPath,
        conflictAction: 'uniquify',
      });
      return false; // Handled synchronously from RAM!
    }
  }

  // 2. Check transient in-memory map by downloadId (Race A)
  const transientPending = downloadManager.getTransientPending(downloadItem.id);
  if (transientPending) {
    const detectedExt = resolveExtensionFromMime(downloadItem.mime);
    let finalPath = transientPending.filename;
    if (detectedExt) {
      const hasExtension = /\.[a-zA-Z0-9]{3,4}$/.test(finalPath);
      if (!hasExtension) {
        finalPath = `${finalPath}${detectedExt}`;
      }
    }
    suggest({
      filename: finalPath,
      conflictAction: 'uniquify',
    });
    return false; // Handled synchronously from RAM!
  }

  // 3. Known extension pass-through (if extension already present)
  if (/\.[a-zA-Z0-9]{3,4}$/.test(downloadItem.filename)) {
    suggest({
      filename: downloadItem.filename,
      conflictAction: 'uniquify',
    });
    return false;
  }

  // 4. Fallback to persistent storage
  getStorageState()
    .then((state) => {
      const pending = state.pendingDownloads[downloadItem.id];
      const basePath = pending ? pending.filename : downloadItem.filename;
      const detectedExt = resolveExtensionFromMime(downloadItem.mime);

      let finalPath = basePath;
      if (detectedExt) {
        const hasExtension = /\.[a-zA-Z0-9]{3,4}$/.test(finalPath);
        if (!hasExtension) {
          finalPath = `${finalPath}${detectedExt}`;
        }
      }

      suggest({
        filename: finalPath,
        conflictAction: 'uniquify',
      });
    })
    .catch(() => {
      suggest({
        filename: downloadItem.filename,
        conflictAction: 'uniquify',
      });
    });

  return true; // Async suggest
});

// 5. onChanged: Handle completion and failure states
chrome.downloads.onChanged.addListener((delta) => {
  if (!delta || typeof delta.id !== 'number') return;

  if (delta.state) {
    if (delta.state.current === 'complete') {
      downloadManager.handleDownloadComplete(delta.id).catch((err) => {
        console.error('[One Click Image Grabber] Complete handler error:', err);
      });
    } else if (delta.state.current === 'interrupted') {
      downloadManager.handleDownloadInterrupted(delta.id).catch((err) => {
        console.error('[One Click Image Grabber] Interrupted handler error:', err);
      });
    }
  }
});

console.log('[One Click Image Grabber] Service Worker fully initialized');
