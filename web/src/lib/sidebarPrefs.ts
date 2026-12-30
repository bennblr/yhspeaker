export type SidebarSection = 'dm' | 'voice' | 'text';

export const SIDEBAR_DEFAULT_WIDTH = 272;
export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 420;

export interface SidebarPrefs {
  collapsed: Record<SidebarSection, boolean>;
  // Личный порядок каналов: серверный порядок остаётся общим, а здесь — только для аккаунта.
  order: string[];
  width: number;
}

const SECTIONS: SidebarSection[] = ['dm', 'voice', 'text'];

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
}

export function defaultSidebarPrefs(): SidebarPrefs {
  return {
    collapsed: { dm: false, voice: false, text: false },
    order: [],
    width: SIDEBAR_DEFAULT_WIDTH,
  };
}

function storageKey(userId: string | undefined): string {
  return `la2speak.sidebar.${userId ?? 'anonymous'}`;
}

function isSection(value: string): value is SidebarSection {
  return (SECTIONS as string[]).includes(value);
}

export function loadSidebarPrefs(userId: string | undefined): SidebarPrefs {
  const prefs = defaultSidebarPrefs();
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(userId)) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return prefs;
    const source = raw as { collapsed?: unknown; order?: unknown; width?: unknown };
    if (source.collapsed && typeof source.collapsed === 'object') {
      for (const [key, value] of Object.entries(source.collapsed as Record<string, unknown>)) {
        if (isSection(key) && typeof value === 'boolean') prefs.collapsed[key] = value;
      }
    }
    if (Array.isArray(source.order)) {
      prefs.order = [
        ...new Set(source.order.filter((id): id is string => typeof id === 'string' && Boolean(id))),
      ];
    }
    if (typeof source.width === 'number' && Number.isFinite(source.width)) {
      prefs.width = clampSidebarWidth(source.width);
    }
  } catch {
    return defaultSidebarPrefs();
  }
  return prefs;
}

export function saveSidebarPrefs(userId: string | undefined, prefs: SidebarPrefs): void {
  try {
    localStorage.setItem(
      storageKey(userId),
      JSON.stringify({ ...prefs, width: clampSidebarWidth(prefs.width) }),
    );
  } catch {
    /* storage unavailable */
  }
}
