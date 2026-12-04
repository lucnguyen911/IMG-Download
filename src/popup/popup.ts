import { STORAGE_KEYS } from '../core/constants';
import { ensureContentScript } from '../core/content-connection';
import { getStorageState } from '../core/storage';
import { NamingMode, RootStorageState, UserSettings } from '../types';

/**
 * Controller for the Popup Extension View.
 * Handles Capture Mode toggle, Project Creation/Selection, Next Counter Editing, and Settings.
 */
export class PopupController {
  private captureToggle: HTMLButtonElement;
  private captureText: HTMLSpanElement;
  private projectSelect: HTMLSelectElement;
  private btnShowNewProject: HTMLButtonElement;
  private newProjectForm: HTMLDivElement;
  private newProjectName: HTMLInputElement;
  private btnCreateProject: HTMLButtonElement;
  private btnCancelProject: HTMLButtonElement;
  private projectErrorMsg: HTMLDivElement;
  private nextCounterInput: HTMLInputElement;
  private btnSaveCounter: HTMLButtonElement;
  private counterMsg: HTMLDivElement;
  private namingModeSelect: HTMLSelectElement;
  private settingHighestRes: HTMLInputElement;
  private settingPreventDuplicates: HTMLInputElement;
  private settingCssBg: HTMLInputElement;
  private settingHoverHighlight: HTMLInputElement;
  private settingToastNotifications: HTMLInputElement;

  private currentStorageState: RootStorageState | null = null;
  // Serial promise queue to prevent lost updates on rapid setting toggles
  private settingsQueue: Promise<void> = Promise.resolve();

  constructor() {
    this.captureToggle = document.getElementById('capture-mode-toggle') as HTMLButtonElement;
    this.captureText = document.getElementById('capture-mode-text') as HTMLSpanElement;
    this.projectSelect = document.getElementById('project-select') as HTMLSelectElement;
    this.btnShowNewProject = document.getElementById('btn-show-new-project') as HTMLButtonElement;
    this.newProjectForm = document.getElementById('new-project-form') as HTMLDivElement;
    this.newProjectName = document.getElementById('new-project-name') as HTMLInputElement;
    this.btnCreateProject = document.getElementById('btn-create-project') as HTMLButtonElement;
    this.btnCancelProject = document.getElementById('btn-cancel-project') as HTMLButtonElement;
    this.projectErrorMsg = document.getElementById('project-error-msg') as HTMLDivElement;
    this.nextCounterInput = document.getElementById('next-counter-input') as HTMLInputElement;
    this.btnSaveCounter = document.getElementById('btn-save-counter') as HTMLButtonElement;
    this.counterMsg = document.getElementById('counter-msg') as HTMLDivElement;
    this.namingModeSelect = document.getElementById('naming-mode-select') as HTMLSelectElement;
    this.settingHighestRes = document.getElementById('setting-highest-res') as HTMLInputElement;
    this.settingPreventDuplicates = document.getElementById('setting-prevent-duplicates') as HTMLInputElement;
    this.settingCssBg = document.getElementById('setting-css-bg') as HTMLInputElement;
    this.settingHoverHighlight = document.getElementById('setting-hover-highlight') as HTMLInputElement;
    this.settingToastNotifications = document.getElementById('setting-toast-notifications') as HTMLInputElement;
  }

  public async init() {
    this.bindEvents();
    this.bindStorageListener();
    await this.refreshState();
    await Promise.all([this.refreshShortcuts(), this.connectCurrentPage()]);
  }

  private async refreshShortcuts() {
    const status = document.getElementById('shortcut-status');
    try {
      const commands = await chrome.commands.getAll();
      let missing = false;
      for (const element of document.querySelectorAll<HTMLElement>('[data-command]')) {
        const command = commands.find((item) => item.name === element.dataset.command);
        element.textContent = command?.shortcut || 'Chưa được gán';
        if (!command?.shortcut) missing = true;
      }
      if (status) status.textContent = missing
        ? 'Có phím chưa được gán, có thể do trùng với tiện ích khác. Hãy gán lại trong cài đặt phím tắt.'
        : 'Đóng bảng này rồi dùng phím tắt trên trang web. Nếu không phản hồi, thử đổi tổ hợp phím.';
    } catch {
      if (status) status.textContent = 'Không đọc được phím tắt. Hãy kiểm tra trong cài đặt Chrome.';
    }
  }

  private async connectCurrentPage() {
    const status = document.getElementById('page-status');
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined || !/^https?:\/\//i.test(tab.url || '')) {
        if (status) status.textContent = 'Alt + Click và chụp vùng cần một trang web http/https mà Chrome cho phép tiện ích truy cập.';
        return;
      }
      await ensureContentScript(tab.id);
      await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
      await chrome.action.setTitle({ tabId: tab.id, title: chrome.runtime.getManifest().name });
      if (status) status.textContent = '';
    } catch {
      if (status) status.textContent = 'Không kết nối được trang. Hãy kiểm tra quyền truy cập trang web của tiện ích và tải lại trang.';
    }
  }

  private async refreshState() {
    try {
      const state = await getStorageState();
      this.currentStorageState = state;
      this.render(state);
    } catch (err) {
      console.error('[Popup] Failed to read initial storage state:', err);
    }
  }

  private render(state: RootStorageState) {
    const hasProject = !!state.currentProjectId && !!state.projects[state.currentProjectId];
    (document.getElementById('btn-delete-project') as HTMLButtonElement).disabled = !hasProject;
    (document.getElementById('btn-reset-counter') as HTMLButtonElement).disabled = !hasProject;
    // 1. Capture Mode Toggle (Vietnamese BẬT / TẮT)
    const isCaptureOn = !!state.settings.captureMode;
    this.captureToggle.setAttribute('aria-checked', isCaptureOn ? 'true' : 'false');
    this.captureText.textContent = isCaptureOn ? 'BẬT' : 'TẮT';

    // 2. Project List & Selection
    this.projectSelect.replaceChildren(new Option('Không chọn dự án', ''));
    const projectKeys = Object.keys(state.projects);

    if (projectKeys.length === 0) {
      this.projectSelect.value = '';

      this.nextCounterInput.value = '1';
      this.nextCounterInput.disabled = true;
      this.btnSaveCounter.classList.add('hidden');
    } else {
      // Order: recent projects first, then remainder
      const orderedIds: string[] = [];
      for (const id of state.recentProjectIds) {
        if (
          Object.prototype.hasOwnProperty.call(state.projects, id) &&
          !orderedIds.includes(id)
        ) {
          orderedIds.push(id);
        }
      }
      for (const id of projectKeys) {
        if (!orderedIds.includes(id)) {
          orderedIds.push(id);
        }
      }

      for (const id of orderedIds) {
        if (!Object.prototype.hasOwnProperty.call(state.projects, id)) continue;
        const proj = state.projects[id];
        if (!proj) continue;
        const opt = document.createElement('option');
        opt.value = proj.id;
        opt.textContent = proj.name;
        this.projectSelect.appendChild(opt);
      }

      const activeId =
        state.currentProjectId &&
        Object.prototype.hasOwnProperty.call(state.projects, state.currentProjectId)
          ? state.currentProjectId
          : null;

      this.projectSelect.value = activeId || '';

      const currentProj =
        activeId && Object.prototype.hasOwnProperty.call(state.projects, activeId)
          ? state.projects[activeId]
          : null;
      if (currentProj) {
        this.nextCounterInput.value = String(currentProj.nextCounter);
        this.nextCounterInput.disabled = false;
      } else {
        this.nextCounterInput.value = '1';
        this.nextCounterInput.disabled = true;
      }
      this.btnSaveCounter.classList.add('hidden');
    }

    // 3. Advanced Settings
    this.namingModeSelect.value = state.settings.namingMode || 'sequential';
    this.settingHighestRes.checked = !!state.settings.highestResolution;
    this.settingPreventDuplicates.checked = !!state.settings.preventDuplicates;
    this.settingCssBg.checked = !!state.settings.cssBackgroundImages;
    this.settingHoverHighlight.checked = !!state.settings.hoverHighlight;
    this.settingToastNotifications.checked = !!state.settings.toastNotifications;
  }

  private bindEvents() {
    document.getElementById('configure-shortcuts')?.addEventListener('click', () => {
      void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    });
    // 1. Capture Mode Toggle
    this.captureToggle.addEventListener('click', async () => {
      try {
        const state = await getStorageState();
        const newMode = !state.settings.captureMode;
        await this.updateSettings({ captureMode: newMode });
      } catch (err) {
        console.error('[Popup] Failed to toggle capture mode:', err);
      }
    });

    // 2. New Project Form Visibility
    this.btnShowNewProject.addEventListener('click', () => {
      this.newProjectForm.classList.remove('hidden');
      this.projectErrorMsg.classList.add('hidden');
      this.newProjectName.value = '';
      this.newProjectName.focus();
    });

    this.btnCancelProject.addEventListener('click', () => {
      this.newProjectForm.classList.add('hidden');
      this.projectErrorMsg.classList.add('hidden');
      this.newProjectName.value = '';
    });

    // 3. Create Project Action
    const handleCreate = async () => {
      const rawName = this.newProjectName.value.trim();
      if (!rawName) {
        this.showProjectError('Vui lòng nhập tên dự án');
        return;
      }

      this.btnCreateProject.disabled = true;
      try {
        const res = (await chrome.runtime.sendMessage({
          type: 'CREATE_PROJECT',
          name: rawName,
        })) as { success: boolean; project?: unknown; error?: string; message?: string };

        if (res && res.success) {
          this.newProjectForm.classList.add('hidden');
          this.newProjectName.value = '';
          this.projectErrorMsg.classList.add('hidden');
        } else {
          this.showProjectError(res?.message || res?.error || 'Tạo dự án thất bại');
        }
      } catch (err) {
        this.showProjectError('Lỗi kết nối với tiến trình nền');
      } finally {
        this.btnCreateProject.disabled = false;
      }
    };

    this.btnCreateProject.addEventListener('click', handleCreate);
    this.newProjectName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleCreate();
      } else if (e.key === 'Escape') {
        this.btnCancelProject.click();
      }
    });

    // 4. Project Selector Change
    this.projectSelect.addEventListener('change', async () => {
      document.getElementById('delete-project-confirm')?.classList.add('hidden');
      document.getElementById('project-action-msg')?.classList.add('hidden');
      const selectedId = this.projectSelect.value;

      try {
        await chrome.runtime.sendMessage({
          type: 'SELECT_PROJECT',
          projectId: selectedId,
        });
      } catch (err) {
        console.error('[Popup] Failed to select project:', err);
      }
    });

    const deletePanel = document.getElementById('delete-project-confirm')!;
    const deleteButton = document.getElementById('btn-delete-project') as HTMLButtonElement;
    const confirmDelete = document.getElementById('btn-confirm-delete-project') as HTMLButtonElement;
    const projectMsg = document.getElementById('project-action-msg')!;
    let deleteProjectId: string | null = null;
    deleteButton.addEventListener('click', () => {
      const id = this.currentStorageState?.currentProjectId;
      const project = id ? this.currentStorageState?.projects[id] : undefined;
      if (!project) return;
      deleteProjectId = project.id;
      document.getElementById('delete-project-question')!.textContent = `Xoá dự án “${project.name}”?`;
      projectMsg.classList.add('hidden');
      deletePanel.classList.remove('hidden');
    });
    document.getElementById('btn-cancel-delete-project')!.addEventListener('click', () => {
      deleteProjectId = null;
      deletePanel.classList.add('hidden');
    });
    confirmDelete.addEventListener('click', async () => {
      if (!deleteProjectId) return;
      confirmDelete.disabled = true;
      try {
        const res = await chrome.runtime.sendMessage({ type: 'DELETE_PROJECT', projectId: deleteProjectId });
        if (!res?.success) throw new Error(res?.error || 'Xoá dự án thất bại');
        deletePanel.classList.add('hidden');
        deleteProjectId = null;
        await this.refreshState();
        this.counterMsg.classList.add('hidden');
        projectMsg.textContent = 'Đã xoá dự án. Ảnh đã tải vẫn được giữ trên máy.';
        projectMsg.className = 'msg-text success-text';
      } catch (err) {
        projectMsg.textContent = err instanceof Error ? err.message : 'Xoá dự án thất bại';
        projectMsg.className = 'msg-text error-text';
      } finally {
        confirmDelete.disabled = false;
      }
    });

    const resetButton = document.getElementById('btn-reset-counter') as HTMLButtonElement;
    resetButton.addEventListener('click', async () => {
      const projectId = this.currentStorageState?.currentProjectId;
      if (!projectId) return;
      resetButton.disabled = true;
      try {
        const res = await chrome.runtime.sendMessage({ type: 'SET_PROJECT_COUNTER', projectId, nextCounter: 1 });
        if (!res?.success) throw new Error(res?.error || 'Reset số thứ tự thất bại');
        await this.refreshState();
        this.showCounterMsg('Đã đặt STT về 1. Nếu tên ảnh trùng, Chrome sẽ thêm hậu tố để giữ ảnh cũ.');
      } catch (err) {
        this.showCounterMsg(err instanceof Error ? err.message : 'Reset số thứ tự thất bại', true);
      } finally {
        resetButton.disabled = !this.currentStorageState?.currentProjectId;
      }
    });

    // 5. Next Counter Edit & Save
    this.nextCounterInput.addEventListener('input', () => {
      this.btnSaveCounter.classList.remove('hidden');
      this.counterMsg.classList.add('hidden');
    });

    const handleSaveCounter = async () => {
      if (!this.currentStorageState?.currentProjectId) return;
      const currentProjId = this.currentStorageState.currentProjectId;

      const rawVal = this.nextCounterInput.value.trim();
      const numVal = parseInt(rawVal, 10);

      if (isNaN(numVal) || numVal < 1 || !Number.isInteger(numVal) || numVal > 999999) {
        this.showCounterMsg('Vui lòng nhập số nguyên dương hợp lệ (>= 1)', true);
        return;
      }

      this.btnSaveCounter.disabled = true;
      try {
        const res = (await chrome.runtime.sendMessage({
          type: 'SET_PROJECT_COUNTER',
          projectId: currentProjId,
          nextCounter: numVal,
        })) as { success: boolean; error?: string };

        if (res && res.success) {
          this.btnSaveCounter.classList.add('hidden');
          this.showCounterMsg('Đã cập nhật số thứ tự', false);
        } else {
          this.showCounterMsg(res?.error || 'Cập nhật số thứ tự thất bại', true);
        }
      } catch (err) {
        this.showCounterMsg('Lỗi kết nối với Service Worker', true);
      } finally {
        this.btnSaveCounter.disabled = false;
      }
    };

    this.btnSaveCounter.addEventListener('click', handleSaveCounter);
    this.nextCounterInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSaveCounter();
      }
    });

    // 6. Advanced Settings Handlers
    this.namingModeSelect.addEventListener('change', async () => {
      const mode = this.namingModeSelect.value as NamingMode;
      await this.updateSettings({ namingMode: mode });
    });

    this.settingHighestRes.addEventListener('change', async () => {
      await this.updateSettings({ highestResolution: this.settingHighestRes.checked });
    });

    this.settingPreventDuplicates.addEventListener('change', async () => {
      await this.updateSettings({ preventDuplicates: this.settingPreventDuplicates.checked });
    });

    this.settingCssBg.addEventListener('change', async () => {
      await this.updateSettings({ cssBackgroundImages: this.settingCssBg.checked });
    });

    this.settingHoverHighlight.addEventListener('change', async () => {
      await this.updateSettings({ hoverHighlight: this.settingHoverHighlight.checked });
    });

    this.settingToastNotifications.addEventListener('change', async () => {
      await this.updateSettings({ toastNotifications: this.settingToastNotifications.checked });
    });
  }

  private bindStorageListener() {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;

      const hasRelevantChange =
        changes[STORAGE_KEYS.PROJECTS] ||
        changes[STORAGE_KEYS.CURRENT_PROJECT_ID] ||
        changes[STORAGE_KEYS.SETTINGS] ||
        changes[STORAGE_KEYS.RECENT_PROJECT_IDS];

      if (hasRelevantChange) {
        this.refreshState();
      }
    });
  }

  private async updateSettings(partial: Partial<UserSettings>) {
    this.settingsQueue = this.settingsQueue.then(async () => {
      try {
        const state = await getStorageState();
        const updated: UserSettings = {
          ...state.settings,
          ...partial,
        };
        await chrome.storage.local.set({
          [STORAGE_KEYS.SETTINGS]: updated,
        });
      } catch (err) {
        console.error('[Popup] Failed to persist settings update:', err);
      }
    });
    return this.settingsQueue;
  }

  private showProjectError(msg: string) {
    this.projectErrorMsg.textContent = msg;
    this.projectErrorMsg.classList.remove('hidden');
  }

  private showCounterMsg(msg: string, isError = false) {
    this.counterMsg.textContent = msg;
    this.counterMsg.className = `msg-text ${isError ? 'error-text' : 'success-text'}`;
    this.counterMsg.classList.remove('hidden');
  }
}

// Auto-initialize when loaded in browser popup context
document.addEventListener('DOMContentLoaded', () => {
  const controller = new PopupController();
  controller.init().catch((err) => {
    console.error('[Popup] Initialization error:', err);
  });
});
