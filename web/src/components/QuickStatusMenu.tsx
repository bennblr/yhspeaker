import { useEffect, useState } from 'react';
import { Loader2, Power, Settings2, X } from 'lucide-react';
import { logout, saveStatus } from '../lib/actions';
import {
  STATUS_EMOJIS,
  STATUS_PRESETS,
  statusLabel,
  useActiveStatus,
} from '../lib/status';
import { cn } from '../lib/utils';
import { useApp } from '../lib/store';

export function QuickStatusMenu({
  open,
  onClose,
  onCustomize,
}: {
  open: boolean;
  onClose: () => void;
  onCustomize: () => void;
}) {
  const me = useApp((state) => state.me);
  const active = useActiveStatus(me?.status);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const keyHandler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const pointerHandler = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-quick-status-root]')) return;
      onClose();
    };
    window.addEventListener('keydown', keyHandler);
    document.addEventListener('pointerdown', pointerHandler, true);
    return () => {
      window.removeEventListener('keydown', keyHandler);
      document.removeEventListener('pointerdown', pointerHandler, true);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (open) setSaving(false);
  }, [open]);

  if (!open) return null;

  async function apply(emoji: string, text: string): Promise<void> {
    if (saving) return;
    setSaving(true);
    const result = await saveStatus({ emoji, text });
    setSaving(false);
    if (result.ok) onClose();
  }

  return (
    <>
      <div className="absolute right-0 top-full z-[56] mt-2 w-[min(320px,calc(100vw-16px))] animate-rise overflow-hidden rounded-xl border border-line bg-panel2 shadow-panel">
        <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-slate-100">
              {me?.displayName ?? 'Профиль'}
            </p>
            <p className="truncate text-[10px] text-muted">
              {active ? statusLabel(active) : 'Без статуса · выберите смайлик'}
            </p>
          </div>
          {active && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void apply('', '')}
              className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium text-muted transition hover:bg-white/[0.06] hover:text-danger disabled:opacity-50"
              title="Снять статус"
            >
              <X className="h-3 w-3" />
              Снять
            </button>
          )}
        </div>

        <div className="max-h-[min(64vh,440px)] overflow-y-auto p-3">
          <div className="grid grid-cols-6 gap-1">
            {STATUS_EMOJIS.slice(0, 24).map((emoji) => (
              <button
                key={emoji}
                type="button"
                disabled={saving}
                onClick={() => void apply(emoji, '')}
                className={cn(
                  'grid h-8 place-items-center rounded-lg text-base transition hover:bg-white/[0.07] disabled:opacity-50',
                  active?.emoji === emoji && !active.text && 'bg-accent/20 ring-1 ring-accent/60',
                )}
                aria-label={`Статус ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>

          <div className="mt-3 border-t border-line pt-3">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
              Быстрые статусы
            </span>
            <div className="mt-1.5 grid grid-cols-2 gap-1">
              {STATUS_PRESETS.slice(0, 8).map((preset) => (
                <button
                  key={`${preset.emoji}-${preset.text}`}
                  type="button"
                  disabled={saving}
                  onClick={() => void apply(preset.emoji, preset.text)}
                  className={cn(
                    'flex min-w-0 items-center gap-1.5 rounded-lg border border-transparent px-2 py-1.5 text-left text-[11px] text-slate-200 transition hover:border-line hover:bg-white/[0.05] disabled:opacity-50',
                    active?.emoji === preset.emoji &&
                      active?.text === preset.text &&
                      'border-accent/40 bg-accent/10',
                  )}
                >
                  <span className="shrink-0 text-sm leading-none">{preset.emoji}</span>
                  <span className="truncate">{preset.text}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onCustomize}
          className="flex w-full items-center gap-2 border-t border-line px-3 py-2.5 text-left text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.05] hover:text-slate-100"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
          ) : (
            <Settings2 className="h-3.5 w-3.5 text-muted" />
          )}
          Свой статус, смайлик и срок сброса…
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            logout();
          }}
          className="flex w-full items-center gap-2 border-t border-line px-3 py-2.5 text-left text-[11px] font-medium text-slate-300 transition hover:bg-danger/10 hover:text-danger"
        >
          <Power className="h-3.5 w-3.5" />
          Выйти из аккаунта
        </button>
      </div>
    </>
  );
}
