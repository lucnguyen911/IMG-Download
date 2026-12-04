import { sanitizeProjectName } from '../src/core/sanitizer';
import { DEFAULT_SETTINGS } from '../src/core/constants';
import { ProjectData, RootStorageState, ExtensionSettings } from '../src/types';

export async function runProjectManagementTests() {
  console.log('--- Running Project Management & Mutation Tests ---');

  // Test 1: Project Name Sanitization & Validation
  const validName1 = sanitizeProjectName('XM025');
  if (validName1 !== 'XM025') throw new Error(`Expected XM025, got ${validName1}`);

  const validName2 = sanitizeProjectName('Tesla / 4680 : Battery');
  if (validName2 !== 'Tesla _ 4680 _ Battery') throw new Error(`Expected Tesla _ 4680 _ Battery, got ${validName2}`);

  const emptyName = sanitizeProjectName('   /// : * ? " < > |   ');
  if (emptyName !== 'Project') throw new Error(`Expected Project for fallback name, got ${emptyName}`);

  // Test 2: Simulating Authoritative Project Creation
  const mockState: RootStorageState = {
    settings: { ...DEFAULT_SETTINGS },
    currentProjectId: null,
    projects: {},
    recentProjectIds: [],
    pendingDownloads: {},
  };

  function createProject(name: string): { success: boolean; project?: ProjectData; error?: string; existed?: boolean } {
    const cleanName = sanitizeProjectName(name);
    if (!cleanName) {
      return { success: false, error: 'INVALID_NAME' };
    }

    const existing = mockState.projects[cleanName];
    if (existing) {
      mockState.currentProjectId = cleanName;
      existing.lastUsedAt = Date.now();
      return { success: true, project: existing, existed: true };
    }

    const newProj: ProjectData = {
      id: cleanName,
      name: cleanName,
      nextCounter: 1,
      duplicateRecords: {},
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    };

    mockState.projects[cleanName] = newProj;
    mockState.currentProjectId = cleanName;
    mockState.recentProjectIds.unshift(cleanName);
    return { success: true, project: newProj };
  }

  // Create Project A
  const resA = createProject('XM025');
  if (!resA.success || !resA.project || resA.project.id !== 'XM025') {
    throw new Error('Failed to create project XM025');
  }
  if (mockState.currentProjectId !== 'XM025') {
    throw new Error('currentProjectId should be XM025');
  }

  // Create Project B
  const resB = createProject('Tesla 4680');
  if (!resB.success || !resB.project || resB.project.id !== 'Tesla 4680') {
    throw new Error('Failed to create project Tesla 4680');
  }
  if ((mockState.currentProjectId as string | null) !== 'Tesla 4680') {
    throw new Error('currentProjectId should be Tesla 4680');
  }

  // Test 3: Duplicate Project Creation should NOT overwrite existing project counter/data
  const xmProj = mockState.projects['XM025'];
  if (!xmProj) throw new Error('XM025 missing in state');
  xmProj.nextCounter = 42;

  const resDup = createProject('XM025');
  if (!resDup.success || !resDup.existed || resDup.project?.nextCounter !== 42) {
    throw new Error('Duplicate project creation modified or failed to preserve existing counter!');
  }
  if ((mockState.currentProjectId as string | null) !== 'XM025') {
    throw new Error('Duplicate project creation should switch active project to existing XM025');
  }

  // Test 4: Project Selection
  function selectProject(projectId: string): { success: boolean; project?: ProjectData; error?: string } {
    const target = mockState.projects[projectId];
    if (!target) return { success: false, error: 'PROJECT_NOT_FOUND' };
    mockState.currentProjectId = projectId;
    target.lastUsedAt = Date.now();
    return { success: true, project: target };
  }

  const selRes = selectProject('Tesla 4680');
  if (!selRes.success || (mockState.currentProjectId as string | null) !== 'Tesla 4680') {
    throw new Error('Failed to select Tesla 4680');
  }

  const invalidSel = selectProject('NonExistent');
  if (invalidSel.success || invalidSel.error !== 'PROJECT_NOT_FOUND') {
    throw new Error('Selecting non-existent project should fail');
  }

  // Test 5: Counter Editing Validation
  function setCounter(projectId: string, nextCounter: number): { success: boolean; error?: string } {
    if (!projectId || typeof nextCounter !== 'number' || isNaN(nextCounter) || nextCounter < 1 || !Number.isInteger(nextCounter)) {
      return { success: false, error: 'INVALID_COUNTER_VALUE' };
    }
    const target = mockState.projects[projectId];
    if (!target) return { success: false, error: 'PROJECT_NOT_FOUND' };
    target.nextCounter = nextCounter;
    return { success: true };
  }

  if (setCounter('XM025', 0).success) throw new Error('Counter 0 must be rejected');
  if (setCounter('XM025', -5).success) throw new Error('Negative counter must be rejected');
  if (setCounter('XM025', 3.14).success) throw new Error('Float counter must be rejected');
  if (setCounter('XM025', NaN).success) throw new Error('NaN counter must be rejected');

  const validCounterRes = setCounter('XM025', 100);
  if (!validCounterRes.success || mockState.projects['XM025']?.nextCounter !== 100) {
    throw new Error('Valid counter 100 should succeed');
  }

  // Test 6: Settings Update Isolation (Preserves projects & counters)
  function updateSettings(partial: Partial<ExtensionSettings>) {
    mockState.settings = { ...mockState.settings, ...partial };
  }

  updateSettings({ captureMode: true, namingMode: 'project-sequential', preventDuplicates: false });
  if (mockState.settings.captureMode !== true) throw new Error('Capture mode not updated');
  if (mockState.settings.namingMode !== 'project-sequential') throw new Error('Naming mode not updated');
  if (mockState.projects['XM025']?.nextCounter !== 100) throw new Error('Settings update must not corrupt counter');
  if (mockState.projects['Tesla 4680']?.nextCounter !== 1) throw new Error('Settings update must not corrupt counter');

  console.log('✓ All Project Management & Mutation tests passed!');
}
