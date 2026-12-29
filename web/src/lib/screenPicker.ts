import { useSyncExternalStore } from 'react';

export type ScreenSharePickerMode = 'screen' | 'audio';

let open = false;
let mode: ScreenSharePickerMode = 'screen';
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function openScreenSharePicker(nextMode: ScreenSharePickerMode = 'screen'): void {
  if (open && mode === nextMode) return;
  open = true;
  mode = nextMode;
  emit();
}

export function closeScreenSharePicker(): void {
  if (!open) return;
  open = false;
  mode = 'screen';
  emit();
}

export function useScreenSharePickerOpen(): boolean {
  return useSyncExternalStore(subscribe, () => open, () => false);
}

export function useScreenSharePickerMode(): ScreenSharePickerMode {
  return useSyncExternalStore(subscribe, () => mode, () => 'screen');
}
