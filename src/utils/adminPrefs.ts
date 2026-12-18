import type { AdminSectionId } from '../components/admin/AdminOverviewPanel';

const ADMIN_PREFS_STORAGE_KEY = 'nostaldern_admin_prefs_v1';

export interface AdminWorkspacePrefs {
  activeTab: AdminSectionId;
  sidebarCollapsed: boolean;
  dppExePath: string;
  rawRootFolder: string;
}

const VALID_ADMIN_TABS = new Set<AdminSectionId>([
  'overview',
  'chat',
  'ai_studio',
  'photos',
  'promos',
  'pricing',
  'site',
  'seasons',
  'schedule',
  'kanban',
  'gallery_raw',
  'qr_bank',
  'system_update',
]);

export const DEFAULT_DPP_EXE_PATH =
  'C:\\Program Files\\Canon\\Digital Photo Professional 4\\DPP4.exe';

export const DEFAULT_ADMIN_PREFS: AdminWorkspacePrefs = {
  activeTab: 'overview',
  sidebarCollapsed: false,
  dppExePath: DEFAULT_DPP_EXE_PATH,
  rawRootFolder: '',
};

export function loadAdminPrefs(): AdminWorkspacePrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_ADMIN_PREFS };
  try {
    const raw = window.localStorage.getItem(ADMIN_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ADMIN_PREFS };
    const parsed = JSON.parse(raw) as Partial<AdminWorkspacePrefs>;
    const activeTab =
      typeof parsed.activeTab === 'string' &&
      VALID_ADMIN_TABS.has(parsed.activeTab as AdminSectionId)
        ? (parsed.activeTab as AdminSectionId)
        : DEFAULT_ADMIN_PREFS.activeTab;

    return {
      activeTab,
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
      dppExePath:
        typeof parsed.dppExePath === 'string' && parsed.dppExePath.trim()
          ? parsed.dppExePath.trim().slice(0, 260)
          : DEFAULT_DPP_EXE_PATH,
      rawRootFolder:
        typeof parsed.rawRootFolder === 'string'
          ? parsed.rawRootFolder.trim().slice(0, 260)
          : '',
    };
  } catch {
    return { ...DEFAULT_ADMIN_PREFS };
  }
}

export function saveAdminPrefs(patch: Partial<AdminWorkspacePrefs>): AdminWorkspacePrefs {
  const current = loadAdminPrefs();
  const next: AdminWorkspacePrefs = {
    activeTab:
      patch.activeTab && VALID_ADMIN_TABS.has(patch.activeTab)
        ? patch.activeTab
        : current.activeTab,
    sidebarCollapsed:
      typeof patch.sidebarCollapsed === 'boolean'
        ? patch.sidebarCollapsed
        : current.sidebarCollapsed,
    dppExePath:
      typeof patch.dppExePath === 'string'
        ? patch.dppExePath.trim().slice(0, 260) || DEFAULT_DPP_EXE_PATH
        : current.dppExePath,
    rawRootFolder:
      typeof patch.rawRootFolder === 'string'
        ? patch.rawRootFolder.trim().slice(0, 260)
        : current.rawRootFolder,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ADMIN_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota issues
    }
  }
  return next;
}
