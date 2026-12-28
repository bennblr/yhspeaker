import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { MAX_STATUS_TEXT, type UserStatus } from '@tsds/shared';
import { Modal } from './Modal';
import { useApp } from '../lib/store';
import { getSocket } from '../lib/socket';
import { toast } from '../lib/actions';
import {
  STATUS_DURATIONS,
  STATUS_EMOJIS,
  STATUS_PRESETS,
  expiresAtFor,
  statusExpiryLabel,
  statusLabel,
  useActiveStatus,
  type StatusDuration,
} from '../lib/status';
import { cn } from '../lib/utils';

export function StatusModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useApp((state) => state.me);
  const active = useActiveStatus(me?.status);
  const [emoji, setEmoji] = useState('');
  const [text, setText] = useState('');
  const [duration, setDuration] = useState<StatusDuration>('none');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEmoji(active?.emoji ?? '');
    setText(active?.text ?? '');
    setDuration('none');
    setSaving(false);
  }, [open]);

  function save(nextEmoji: string, nextText: string, nextDuration: StatusDuration): void {
    const socket = getSocket();
    if (!socket?.connected) {
      toast('error', 'Нет соединения с сервером');
      return;
    }
    const cleanEmoji = nextEmoji.trim();
    const cleanText = nextText.replace(/\s+/g, ' ').trim();
    setSaving(true);
    socket.emit(
      'status:set',
      {
        emoji: cleanEmoji,
        text: cleanText,
        expiresAt: expiresAtFor(nextDuration) ?? null,
      },
      (result) => {
        setSaving(false);
        if (!result.ok) {
          toast('error', result.error ?? 'Не удалось сохранить статус');
          return;
        }
        const state = useApp.getState();
        if (state.me) {
          state.setMe({ ...state.me, status: result.status as UserStatus | undefined });
        }
        onClose();
      },
    );
  }

  function saveCustom(): void {
    if (saving) return;
    if (!emoji.trim() && !text.trim()) return;
    save(emoji, text, duration);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Статус"
      subtitle="Смайлик и короткая подпись — участники увидят статус рядом с вашим ником"
      width="max-w-md"
    >
      {active && (
        <div className="mb-4 flex items-center gap-2.5 rounded-xl border border-accent/25 bg-accent/10 px-3 py-2.5">
          <span className="text-lg leading-none">{active.emoji || '💬'}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-slate-100">
              {active.text || 'Только смайлик'}
            </p>
            <p className="mt-0.5 flex items-center gap-1 text-[10px] text-muted">
              <Clock className="h-3 w-3 shrink-0" />
              {active.expiresAt
                ? statusExpiryLabel(active.expiresAt)
                : 'Не сбрасывается автоматически'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => save('', '', 'none')}
            disabled={saving}
            className="btn-ghost h-7 shrink-0 px-2.5 text-[11px] text-danger hover:text-danger"
          >
            Очистить
          </button>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
            Быстрый выбор
          </span>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          {STATUS_PRESETS.map((preset) => (
            <button
              key={`${preset.emoji}-${preset.text}`}
              type="button"
              disabled={saving}
              onClick={() => {
                setEmoji(preset.emoji);
                setText(preset.text);
                save(preset.emoji, preset.text, duration);
              }}
              className="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-panel/50 px-2.5 py-2 text-left text-xs text-slate-200 transition hover:border-accent/40 hover:bg-white/[0.05] disabled:opacity-50"
            >
              <span className="text-base leading-none">{preset.emoji}</span>
              <span className="truncate">{preset.text}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
          Свой статус
        </span>
        <div className="mt-2 grid max-h-32 grid-cols-8 gap-1 overflow-y-auto rounded-xl border border-line bg-panel/50 p-1.5 sm:grid-cols-10">
          {STATUS_EMOJIS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setEmoji((current) => (current === item ? '' : item))}
              className={cn(
                'grid h-8 place-items-center rounded-lg text-base transition hover:bg-white/[0.06]',
                emoji === item && 'bg-accent/20 ring-1 ring-accent/60',
              )}
              aria-label={`Смайлик ${item}`}
            >
              {item}
            </button>
          ))}
        </div>
        <div className="mt-2 flex items-center gap-2">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-panel text-base">
            {emoji || '🙂'}
          </span>
          <input
            className="input h-9 text-xs"
            value={text}
            maxLength={MAX_STATUS_TEXT}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                saveCustom();
              }
            }}
            placeholder="Например: на созвоне, отвечу позже"
          />
        </div>
        <div className="mt-3">
          <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
            Сбрасывать
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {STATUS_DURATIONS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setDuration(item.key)}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] transition',
                  duration === item.key
                    ? 'border-accent/60 bg-accent/15 text-slate-100'
                    : 'border-line bg-panel/40 text-muted hover:text-slate-200',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] text-muted">
            {[emoji, text.trim()].filter(Boolean).join(' ') ? (
              <span className="truncate text-slate-300">
                {statusLabel({ emoji, text: text.trim() })}
              </span>
            ) : (
              'Выберите смайлик или добавьте текст'
            )}
          </span>
          <button
            type="button"
            className="btn-primary h-9 shrink-0 px-4 text-xs"
            disabled={saving || (!emoji && !text.trim())}
            onClick={saveCustom}
          >
            {saving ? 'Сохраняем…' : 'Установить статус'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
