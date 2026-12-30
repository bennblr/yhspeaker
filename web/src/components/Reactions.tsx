import { useEffect, useRef, useState } from 'react';
import { SmilePlus } from 'lucide-react';
import type { MessageReaction } from '@tsds/shared';
import { cn } from '../lib/utils';

export const QUICK_REACTIONS = ['👍', '❤️', '🔥', '😂', '🎉', '👀'];

export function MessageReactions({
  reactions,
  meId,
  onToggle,
  className,
}: {
  reactions?: MessageReaction[];
  meId: string | undefined;
  onToggle: (emoji: string) => void;
  className?: string;
}) {
  if (!reactions || reactions.length === 0) return null;
  return (
    <div className={cn('mt-1.5 flex flex-wrap items-center gap-1', className)}>
      {reactions.map((reaction) => {
        const mine = Boolean(meId && reaction.userIds.includes(meId));
        return (
          <button
            key={reaction.emoji}
            type="button"
            onClick={() => onToggle(reaction.emoji)}
            title={
              mine
                ? 'Убрать вашу реакцию'
                : `Реакция ${reaction.emoji} · ${reaction.userIds.length}`
            }
            className={cn(
              'flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] transition',
              mine
                ? 'border-accent/50 bg-accent/15 text-slate-100'
                : 'border-line bg-panel2/60 text-slate-300 hover:border-accent/40',
            )}
          >
            <span className="text-[13px] leading-none">{reaction.emoji}</span>
            <span className="font-semibold leading-none">{reaction.userIds.length}</span>
          </button>
        );
      })}
    </div>
  );
}

export function ReactionButton({
  onToggle,
  className,
}: {
  onToggle: (emoji: string) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const down = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <div ref={ref} className={cn('relative', className)}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="rounded-md p-1 text-muted transition hover:bg-panel3 hover:text-slate-100"
        title="Добавить реакцию"
        aria-label="Добавить реакцию"
        aria-expanded={open}
      >
        <SmilePlus className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div className="absolute bottom-full right-0 z-40 mb-1 flex items-center gap-0.5 rounded-xl border border-line bg-panel p-1 shadow-panel animate-rise">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => {
                onToggle(emoji);
                setOpen(false);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-base transition hover:bg-panel3"
              title={`Реакция ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
