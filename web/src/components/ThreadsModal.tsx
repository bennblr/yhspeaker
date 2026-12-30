import { useEffect, useMemo, useState } from 'react';
import { Hash, Lock, MessageSquare, RefreshCw, Volume2 } from 'lucide-react';
import type { ThreadSummary } from '@tsds/shared';
import { Modal } from './Modal';
import { Avatar } from './Avatar';
import { ChatText } from './ChatText';
import { useApp } from '../lib/store';
import { loadThreads, openThread } from '../lib/actions';
import { cn, formatDate, formatTime } from '../lib/utils';

type ThreadFilter = 'all' | 'participating' | 'unread';

function dayLabel(ts: number): string {
  const now = new Date();
  const date = new Date(ts);
  if (date.toDateString() === now.toDateString()) return 'сегодня';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'вчера';
  return formatDate(ts);
}

export function ThreadsModal({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate?: () => void;
}) {
  const [items, setItems] = useState<ThreadSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<ThreadFilter>('all');

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    loadThreads((loaded) => {
      setItems(loaded);
      setLoading(false);
    });
  }, [open]);

  function refresh(): void {
    setLoading(true);
    loadThreads((loaded) => {
      setItems(loaded);
      setLoading(false);
    });
  }

  const counts = useMemo(
    () => ({
      all: items.length,
      participating: items.filter((item) => item.participated).length,
      unread: items.filter((item) => item.unread).length,
    }),
    [items],
  );

  const visible = useMemo(() => {
    if (filter === 'participating') return items.filter((item) => item.participated);
    if (filter === 'unread') return items.filter((item) => item.unread);
    return items;
  }, [items, filter]);

  function openItem(item: ThreadSummary): void {
    openThread(item.channelId, item.root.id);
    onClose();
    onNavigate?.();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Обсуждения"
      subtitle={
        items.length > 0
          ? `Ветки с ответами · ${items.length}`
          : 'Ответы на сообщения в каналах'
      }
      width="max-w-2xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] leading-relaxed text-muted">
            Ветка открывается справа от сообщения, ответы не загромождают основной канал.
          </p>
          <button
            type="button"
            className="btn-ghost h-8 shrink-0 px-3 text-xs"
            onClick={refresh}
            disabled={loading}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            Обновить
          </button>
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap gap-1.5">
        {(
          [
            ['all', 'Все', counts.all],
            ['participating', 'С моим участием', counts.participating],
            ['unread', 'Непрочитанные', counts.unread],
          ] as const
        ).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={cn(
              'flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition',
              filter === id
                ? 'border-accent/50 bg-accent/15 text-slate-100'
                : 'border-line bg-panel/40 text-muted hover:bg-panel3 hover:text-slate-200',
            )}
          >
            {label}
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
                filter === id ? 'bg-accent/25 text-slate-100' : 'bg-panel3 text-muted',
              )}
            >
              {count}
            </span>
          </button>
        ))}
      </div>

      {loading && visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center text-muted">
          <RefreshCw className="h-5 w-5 animate-spin" />
          <p className="text-xs">Загружаем обсуждения…</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center text-muted">
          <MessageSquare className="h-5 w-5" />
          <p className="text-xs font-medium text-slate-300">
            {filter === 'unread'
              ? 'Непрочитанных обсуждений нет'
              : filter === 'participating'
                ? 'Вы пока не участвуете в обсуждениях'
                : 'Обсуждений пока нет'}
          </p>
          <p className="max-w-[300px] text-[11px] leading-relaxed">
            Нажмите на сообщение в канале и выберите «Ответить», чтобы начать ветку.
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          {visible.map((item) => {
            const Icon = item.channelPrivate
              ? Lock
              : item.channelType === 'voice'
                ? Volume2
                : Hash;
            return (
              <button
                key={item.root.id}
                type="button"
                onClick={() => openItem(item)}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition',
                  item.unread
                    ? 'border-accent/35 bg-accent/[0.07] hover:bg-accent/[0.11]'
                    : 'border-line bg-panel/40 hover:bg-white/[0.04]',
                )}
              >
                <Avatar
                  id={item.root.userId}
                  name={item.root.displayName}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-xs font-semibold text-slate-100">
                      {item.root.displayName}
                    </span>
                    <span className="flex items-center gap-1 text-[10px] text-muted">
                      <Icon className="h-3 w-3 shrink-0" />
                      {item.channelName}
                    </span>
                    <span className="ml-auto shrink-0 text-[10px] text-muted">
                      {dayLabel(item.lastReplyTs)}, {formatTime(item.lastReplyTs)}
                    </span>
                  </div>
                  <ChatText
                    text={item.root.text}
                    className="mt-1 line-clamp-2 text-[12px] text-slate-300"
                  />
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-muted">
                    <span className="inline-flex items-center gap-1 rounded-full bg-panel3 px-2 py-0.5 font-medium text-slate-300">
                      <MessageSquare className="h-3 w-3" />
                      {item.replies.length}{' '}
                      {item.replies.length === 1
                        ? 'ответ'
                        : item.replies.length < 5
                          ? 'ответа'
                          : 'ответов'}
                    </span>
                    {item.participated && (
                      <span className="rounded-full bg-accent/15 px-2 py-0.5 font-medium text-accent">
                        Вы участвуете
                      </span>
                    )}
                    {item.unread && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 font-medium text-amber-300">
                        Есть новые ответы
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
