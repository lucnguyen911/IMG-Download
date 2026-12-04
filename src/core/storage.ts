import {
  DEFAULT_SETTINGS,
  INITIAL_STORAGE_STATE,
  STORAGE_KEYS,
} from './constants';
import {
  hasValidExtensionContext,
  isExtensionContextInvalidated,
  handleContextInvalidated,
} from './runtime-safety';
import {
  ExtensionSettings,
  ProjectData,
  RootStorageState,
} from '../types';

function emptyDownloadScope(): ProjectData {
  return { id: "", name: "", nextCounter: 1, duplicateRecords: {}, createdAt: 0, lastUsedAt: 0 };
}

/**
 * Reads the complete RootStorageState from chrome.storage.local safely.
 * If the extension context is invalidated, returns a safe default state without throwing.
 */
export async function getStorageState(): Promise<RootStorageState & { unassignedDownloads: ProjectData }> {
  if (!hasValidExtensionContext()) {
    handleContextInvalidated();
    return { ...INITIAL_STORAGE_STATE, unassignedDownloads: emptyDownloadScope() };
  }

  try {
    const data = await chrome.storage.local.get(null);

    const settings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      ...(data[STORAGE_KEYS.SETTINGS] || {}),
    };

    const currentProjectId: string | null =
      typeof data[STORAGE_KEYS.CURRENT_PROJECT_ID] === 'string'
        ? data[STORAGE_KEYS.CURRENT_PROJECT_ID]
        : null;

    const projects: Record<string, ProjectData> =
      data[STORAGE_KEYS.PROJECTS] && typeof data[STORAGE_KEYS.PROJECTS] === 'object'
        ? data[STORAGE_KEYS.PROJECTS]
        : {};

    const recentProjectIds: string[] = Array.isArray(
      data[STORAGE_KEYS.RECENT_PROJECT_IDS]
    )
      ? data[STORAGE_KEYS.RECENT_PROJECT_IDS]
      : [];

    const pendingDownloads =
      data[STORAGE_KEYS.PENDING_DOWNLOADS] &&
      typeof data[STORAGE_KEYS.PENDING_DOWNLOADS] === 'object'
        ? data[STORAGE_KEYS.PENDING_DOWNLOADS]
        : {};

    return {
      settings,
      currentProjectId,
      projects,
      recentProjectIds,
      pendingDownloads,
      unassignedDownloads: data[STORAGE_KEYS.UNASSIGNED_DOWNLOADS] ?? emptyDownloadScope(),
    };
  } catch (err) {
    if (isExtensionContextInvalidated(err)) {
      handleContextInvalidated();
      return { ...INITIAL_STORAGE_STATE, unassignedDownloads: emptyDownloadScope() };
    }
    throw err;
  }
}

/**
 * Initializes storage state upon extension installation or first run.
 * Preserves any existing user projects or settings.
 */
export async function initializeStorage(): Promise<RootStorageState & { unassignedDownloads: ProjectData }> {
  if (!hasValidExtensionContext()) {
    handleContextInvalidated();
    return { ...INITIAL_STORAGE_STATE, unassignedDownloads: emptyDownloadScope() };
  }

  try {
    const existing = await chrome.storage.local.get(null);

    const updates: Partial<Record<string, unknown>> = {};

    if (!existing[STORAGE_KEYS.SETTINGS]) {
      updates[STORAGE_KEYS.SETTINGS] = INITIAL_STORAGE_STATE.settings;
    }

    if (existing[STORAGE_KEYS.CURRENT_PROJECT_ID] === undefined) {
      updates[STORAGE_KEYS.CURRENT_PROJECT_ID] = INITIAL_STORAGE_STATE.currentProjectId;
    }

    if (!existing[STORAGE_KEYS.PROJECTS]) {
      updates[STORAGE_KEYS.PROJECTS] = INITIAL_STORAGE_STATE.projects;
    }

    if (!existing[STORAGE_KEYS.RECENT_PROJECT_IDS]) {
      updates[STORAGE_KEYS.RECENT_PROJECT_IDS] = INITIAL_STORAGE_STATE.recentProjectIds;
    }

    if (!existing[STORAGE_KEYS.PENDING_DOWNLOADS]) {
      updates[STORAGE_KEYS.PENDING_DOWNLOADS] = INITIAL_STORAGE_STATE.pendingDownloads;
    }

    if (Object.keys(updates).length > 0) {
      await chrome.storage.local.set(updates);
    }

    return getStorageState();
  } catch (err) {
    if (isExtensionContextInvalidated(err)) {
      handleContextInvalidated();
      return { ...INITIAL_STORAGE_STATE, unassignedDownloads: emptyDownloadScope() };
    }
    throw err;
  }
}

/**
 * Retrieves the current active ProjectData, or null if none is selected.
 */
export async function getCurrentProject(): Promise<ProjectData | null> {
  const state = await getStorageState();
  if (!state.currentProjectId) {
    return null;
  }
  return state.projects[state.currentProjectId] ?? null;
}

/**
 * Retrieves extension settings.
 */
export async function getSettings(): Promise<ExtensionSettings> {
  const state = await getStorageState();
  return state.settings;
}

/**
 * Updates extension settings partially and persists to storage.
 */
export async function updateSettings(
  partial: Partial<ExtensionSettings>
): Promise<ExtensionSettings> {
  if (!hasValidExtensionContext()) {
    handleContextInvalidated();
    return { ...DEFAULT_SETTINGS, ...partial };
  }

  try {
    const current = await getSettings();
    const updated: ExtensionSettings = {
      ...current,
      ...partial,
    };

    await chrome.storage.local.set({
      [STORAGE_KEYS.SETTINGS]: updated,
    });

    return updated;
  } catch (err) {
    if (isExtensionContextInvalidated(err)) {
      handleContextInvalidated();
      return { ...DEFAULT_SETTINGS, ...partial };
    }
    throw err;
  }
}
