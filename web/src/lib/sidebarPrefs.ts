import type { CustomChannelSection, UserSidebarPrefs } from '@tsds/shared';
import { DEFAULT_USER_SIDEBAR_PREFS } from '@tsds/shared';

export type SidebarSection = string;
export type SidebarPrefs = UserSidebarPrefs;

export const SIDEBAR_DEFAULT_WIDTH = 272;
export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 420;

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
}

export function defaultSidebarPrefs(): SidebarPrefs {
  return {
    ...DEFAULT_USER_SIDEBAR_PREFS,
    collapsed: { ...DEFAULT_USER_SIDEBAR_PREFS.collapsed },
    order: [],
    favorites: [],
    favoriteDms: [],
    mutedChannels: [],
    sections: [],
  };
}

function storageKey(userId: string | undefined): string {
  return `la2speak.sidebar.${userId ?? 'anonymous'}`;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && Boolean(id)))];
}

function sections(value: unknown): CustomChannelSection[] {
  if (!Array.isArray(value)) return [];
  const result: CustomChannelSection[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, name, channelIds: strings(raw.channelIds) });
  }
  return result;
}

export function normalizeSidebarPrefs(
  raw: unknown,
  fallback: UserSidebarPrefs = defaultSidebarPrefs(),
): UserSidebarPrefs {
  const prefs = { ...fallback, collapsed: { ...fallback.collapsed } };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return prefs;
  const source = raw as Record<string, unknown>;
  if (source.collapsed && typeof source.collapsed === 'object' && !Array.isArray(source.collapsed)) {
    for (const [key, value] of Object.entries(source.collapsed as Record<string, unknown>)) {
      if (typeof value === 'boolean') prefs.collapsed[key] = value;
    }
  }
  if (Array.isArray(source.order)) prefs.order = strings(source.order);
  if (Array.isArray(source.favorites)) prefs.favorites = strings(source.favorites);
  if (Array.isArray(source.favoriteDms)) prefs.favoriteDms = strings(source.favoriteDms);
  if (Array.isArray(source.mutedChannels)) prefs.mutedChannels = strings(source.mutedChannels);
  if (typeof source.width === 'number' && Number.isFinite(source.width)) {
    prefs.width = clampSidebarWidth(source.width);
  }
  if (typeof source.hidden === 'boolean') prefs.hidden = source.hidden;
  prefs.density = source.density === 'compact' ? 'compact' : 'comfortable';
  if (Array.isArray(source.sections)) prefs.sections = sections(source.sections);
  return prefs;
}

export function hasSidebarCustomization(prefs: UserSidebarPrefs): boolean {
  return (
    prefs.order.length > 0 ||
    prefs.favorites.length > 0 ||
    prefs.favoriteDms.length > 0 ||
    prefs.mutedChannels.length > 0 ||
    prefs.sections.length > 0 ||
    prefs.hidden ||
    prefs.density === 'compact' ||
    prefs.width !== SIDEBAR_DEFAULT_WIDTH ||
    Object.values(prefs.collapsed).some(Boolean)
  );
}

export function loadSidebarPrefs(userId: string | undefined): SidebarPrefs {
  const prefs = defaultSidebarPrefs();
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(userId)) ?? 'null') as unknown;
    return normalizeSidebarPrefs(raw, prefs);
  } catch {
    return prefs;
  }
}

export function saveSidebarPrefs(userId: string | undefined, prefs: SidebarPrefs): void {
  try {
    const normalized = normalizeSidebarPrefs(prefs);
    localStorage.setItem(storageKey(userId), JSON.stringify(normalized));
  } catch {
    /* storage unavailable */
  }
}
