import { ExtensionSettings, RootStorageState } from '../types';

export const DEFAULT_SETTINGS: ExtensionSettings = {
  captureMode: false,
  highestResolution: true,
  cssBackgroundImages: false,
  preventDuplicates: true,
  hoverHighlight: true,
  toastNotifications: true,
  altClickDownload: true,
  namingMode: 'sequential',
  autoConvertToJpeg: false,
};

export const INITIAL_STORAGE_STATE: RootStorageState = {
  settings: DEFAULT_SETTINGS,
  currentProjectId: null,
  projects: {},
  recentProjectIds: [],
  pendingDownloads: {},
};

export const SUPPORTED_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.avif',
  '.gif',
] as const;

export type SupportedExtension = (typeof SUPPORTED_EXTENSIONS)[number];

export const SUPPORTED_MIME_MAP: Record<string, SupportedExtension> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/gif': '.gif',
};

export const PATH_LIMITS = {
  MAX_PROJECT_NAME_LENGTH: 50,
  MAX_FILENAME_STEM_LENGTH: 60,
  MAX_RELATIVE_PATH_LENGTH: 120,
  MAX_RECENT_PROJECTS: 10,
} as const;

export const STORAGE_KEYS = {
  SETTINGS: 'settings',
  CURRENT_PROJECT_ID: 'currentProjectId',
  PROJECTS: 'projects',
  RECENT_PROJECT_IDS: 'recentProjectIds',
  UNASSIGNED_DOWNLOADS: 'unassignedDownloads',
  PENDING_DOWNLOADS: 'pendingDownloads',
} as const;

export const COMMANDS = {
  TOGGLE_CAPTURE_MODE: 'toggle-capture-mode',
} as const;
