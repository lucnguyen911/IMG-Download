import assert from 'node:assert/strict';
import { DownloadManager } from '../src/background/download-manager';
import { DEFAULT_SETTINGS } from '../src/core/constants';

export async function runDownloadPathTests() {
  const previousChrome = globalThis.chrome;
  const previousSetTimeout = globalThis.setTimeout;
  const files: string[] = [];
  const project = { id: 'Album', name: 'Album', nextCounter: 7, duplicateRecords: {}, createdAt: 1, lastUsedAt: 1 };
  const state = {
    settings: { ...DEFAULT_SETTINGS, captureMode: true },
    currentProjectId: null as string | null,
    projects: { Album: project },
    pendingDownloads: {},
  };
  const jpeg = 'data:image/jpeg;base64,AA==';
  try {
    globalThis.setTimeout = ((fn: () => void, ms: number) => {
      const timer = previousSetTimeout(fn, ms);
      timer.unref();
      return timer;
    }) as typeof setTimeout;
    globalThis.chrome = {
      storage: { local: {
        get: async () => structuredClone(state),
        set: async (updates: object) => { Object.assign(state, structuredClone(updates)); },
      } },
      runtime: {
        id: 'test',
        getURL: (path: string) => path,
        getContexts: async () => [{}],
        sendMessage: async () => ({ success: true, blobUrl: jpeg, width: 10, height: 10 }),
      },
      offscreen: {},
      tabs: {
        query: async () => [{ windowId: 1 }],
        captureVisibleTab: async () => jpeg,
      },
      downloads: {
        download: async ({ filename, conflictAction }: chrome.downloads.DownloadOptions) => {
          assert.equal(conflictAction, 'uniquify');
          files.push(filename!);
          return files.length;
        },
        search: async () => [{ state: 'complete' }],
      },
    } as unknown as typeof chrome;

    for (const [projectId, prefix, start] of [[null, '', 1], ['Album', 'Album/', 7]] as const) {
      state.currentProjectId = projectId;
      const manager = new DownloadManager();
      for (const mode of ['sequential', 'project-sequential', 'original'] as const) {
        state.settings.namingMode = mode;
        const url = jpeg + mode;
        const result = await manager.handleDownload({ type: 'DOWNLOAD_IMAGE', url });
        const number = String(start + ['sequential', 'project-sequential', 'original'].indexOf(mode)).padStart(3, '0');
        assert.equal(result.success, true);
        const stem = mode === 'project-sequential' && projectId ? 'Album-' + number : number;
        assert.equal(files.at(-1), prefix + stem + '.jpg');
        assert.equal((await manager.handleDownload({ type: 'DOWNLOAD_IMAGE', url })).status, 'duplicate_success');
      }
      assert.equal((await manager.handleScreenshot()).success, true);
      assert.equal(files.at(-1), prefix + 'shot_' + String(start + 3).padStart(3, '0') + '.jpg');
      assert.equal((await manager.handleRegionScreenshot()).success, true);
      assert.equal(files.at(-1), prefix + 'shot_' + String(start + 4).padStart(3, '0') + '.jpg');
    }
    assert.equal(state.projects.Album.nextCounter, 12);
    state.currentProjectId = 'missing-legacy-project';
    assert.equal((await new DownloadManager().handleScreenshot()).filename, 'shot_006.jpg');
    console.log('PASS: Downloads root, existing project folder, all naming modes, both screenshots, duplicates and legacy state');
  } finally {
    globalThis.chrome = previousChrome;
    globalThis.setTimeout = previousSetTimeout;
  }
}
