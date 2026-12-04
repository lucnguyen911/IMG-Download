/**
 * Core type definitions and contracts for One Click Image Grabber
 */

export type NamingMode = 'sequential' | 'project-sequential' | 'original';

export type DuplicateStatus = 'pending' | 'success' | 'failed';

export type ToastType = 'info' | 'success' | 'warning' | 'error';

export interface ExtensionSettings {
  captureMode: boolean;
  highestResolution: boolean;
  cssBackgroundImages: boolean;
  preventDuplicates: boolean;
  hoverHighlight: boolean;
  toastNotifications: boolean;
  altClickDownload: boolean;
  namingMode: NamingMode;
  autoConvertToJpeg?: boolean;
}

export type UserSettings = ExtensionSettings;

export interface ImageCandidate {
  url: string;
  sourceType:
    | 'currentSrc'
    | 'src'
    | 'srcset'
    | 'picture-source'
    | 'lazy'
    | 'css'
    | 'anchor'
    | 'poster'
    | 'video-frame';
  widthDescriptor?: number;
  densityDescriptor?: number;
  naturalWidth?: number;
  naturalHeight?: number;
  media?: string;
  mimeHint?: string;
  pixelArea?: number;
}

export interface ResolvedCaptureCandidate {
  url: string;
  originalFilenameHint?: string;
  sourceType?: string;
  width?: number;
  height?: number;
  resolvedAt: number;
  resolverVersion: number;
  isBackground?: boolean;
  altText?: string;
}

export interface DuplicateRecord {
  url: string;
  allocatedNumber: number;
  filename: string;
  status: DuplicateStatus;
  timestamp: number;
}

export interface ProjectData {
  id: string;
  name: string;
  nextCounter: number;
  duplicateRecords: Record<string, DuplicateRecord>;
  createdAt: number;
  lastUsedAt: number;
}

export interface PendingDownload {
  downloadId: number;
  projectId: string;
  normalizedUrl: string;
  filename: string;
  allocatedNumber: number;
  tabId?: number;
  timestamp: number;
}

export interface RootStorageState {
  settings: ExtensionSettings;
  currentProjectId: string | null;
  projects: Record<string, ProjectData>;
  recentProjectIds: string[];
  pendingDownloads: Record<number, PendingDownload>;
  unassignedDownloads?: ProjectData;
}

export interface RegionRect {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

// Runtime messaging contracts
export interface DownloadImageRequest {
  type: 'DOWNLOAD_IMAGE';
  url: string;
  elementInfo?: {
    isBackground?: boolean;
    altText?: string;
  };
}

export interface PrepareCaptureRequest {
  type: 'PREPARE_CAPTURE';
  needsConversion?: boolean;
}

export interface StartRegionScreenshotMessage {
  type: 'START_REGION_SCREENSHOT';
}

export interface RegionScreenshotSelectedRequest {
  type: 'REGION_SCREENSHOT_SELECTED';
  rect: RegionRect;
}

export interface CaptureRegionScreenshotRequest {
  type: 'CAPTURE_REGION_SCREENSHOT';
  rect?: RegionRect;
}

export interface CaptureScreenshotRequest {
  type: 'CAPTURE_SCREENSHOT';
}

export interface CreateProjectRequest {
  type: 'CREATE_PROJECT';
  name: string;
}

export interface SelectProjectRequest {
  type: 'SELECT_PROJECT';
  projectId: string;
}

export interface SetProjectCounterRequest {
  type: 'SET_PROJECT_COUNTER';
  projectId: string;
  nextCounter: number;
}

export interface ToggleCaptureModeRequest {
  type: 'TOGGLE_CAPTURE_MODE';
  enabled?: boolean;
}

export interface DeleteProjectRequest {
  type: 'DELETE_PROJECT';
  projectId: string;
}

export interface ShowToastMessage {
  type: 'SHOW_TOAST';
  toastType: 'saved' | 'duplicate' | 'error' | 'info' | 'warning';
  message: string;
  filename?: string;
}

export type ExtensionMessage =
  | DownloadImageRequest
  | PrepareCaptureRequest
  | StartRegionScreenshotMessage
  | RegionScreenshotSelectedRequest
  | CaptureRegionScreenshotRequest
  | CaptureScreenshotRequest
  | CreateProjectRequest
  | SelectProjectRequest
  | SetProjectCounterRequest
  | DeleteProjectRequest
  | ToggleCaptureModeRequest
  | ShowToastMessage;

