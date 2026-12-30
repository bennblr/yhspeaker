export type DraftKind = 'channel' | 'dm';

export interface DraftEntry {
  key: string;
  kind: DraftKind;
  targetId: string;
  text: string;
  ts: number;
}

const META_KEY = 'la2speak.draftMeta';
const CHANNEL_PREFIX = 'la2speak.draft.channel.';
const DM_PREFIX = 'la2speak.draft.dm.';
const listeners = new Set<() => void>();
let snapshot: DraftEntry[] = [];
let loaded = false;

function readMeta(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(META_KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return raw as Record<string, number>;
  } catch {
    return {};
  }
}

function writeMeta(meta: Record<string, number>): void {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    /* storage unavailable */
  }
}

function compute(): DraftEntry[] {
  const meta = readMeta();
  const entries: DraftEntry[] = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key) continue;
      const kind: DraftKind | null = key.startsWith(CHANNEL_PREFIX)
        ? 'channel'
        : key.startsWith(DM_PREFIX)
          ? 'dm'
          : null;
      if (!kind) continue;
      const text = localStorage.getItem(key) ?? '';
      if (!text.trim()) continue;
      const prefix = kind === 'channel' ? CHANNEL_PREFIX : DM_PREFIX;
      const targetId = key.slice(prefix.length);
      if (!targetId) continue;
      entries.push({
        key,
        kind,
        targetId,
        text,
        ts: typeof meta[key] === 'number' ? meta[key] : 0,
      });
    }
  } catch {
    /* storage unavailable */
  }
  return entries.sort((left, right) => right.ts - left.ts);
}

function notify(): void {
  loaded = true;
  snapshot = compute();
  for (const listener of listeners) listener();
}

function ensure(): void {
  if (!loaded) {
    loaded = true;
    snapshot = compute();
  }
}

export function subscribeDrafts(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith('la2speak.draft')) notify();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function getDraftsSnapshot(): DraftEntry[] {
  ensure();
  return snapshot;
}

export function loadDraft(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

export function saveDraft(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    const meta = readMeta();
    if (value) meta[key] = Date.now();
    else delete meta[key];
    writeMeta(meta);
  } catch {
    /* storage unavailable */
  }
  notify();
}

export function clearDraft(key: string): void {
  try {
    localStorage.removeItem(key);
    const meta = readMeta();
    delete meta[key];
    writeMeta(meta);
  } catch {
    /* storage unavailable */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('la2speak:draft-cleared', { detail: { key } }));
  }
  notify();
}

export function removeDraft(entry: DraftEntry): void {
  clearDraft(entry.key);
}
