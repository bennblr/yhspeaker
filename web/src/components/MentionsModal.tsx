import { useEffect, useMemo, useState } from 'react';
import {
  AtSign,
  Hash,
  Lock,
  MessageSquare,
  RefreshCw,
  Reply,
  SmilePlus,
  Volume2,
} from 'lucide-react';
import type { ActivityItem } from '@tsds/shared';
import { Modal } from './Modal';
import { Avatar } from './Avatar';
import { ChatText } from './ChatText';
import { useApp } from '../lib/store';
import { loadActivity, openThread, selectChannel } from '../lib/actions';
import { focusMessage } from '../lib/scrollToMessage';
import { cn, formatDate, formatTime } from '../lib/utils';

type ActivityTab = 'all' | 'mention' | 'reaction' | 'reply';

function dayLabel(ts: number): string {
  const now = new Date();
  const date = new Date(ts);
  if (date.toDateString() === now.toDateString()) return 'сегодня';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'вчера';
  return formatDate(ts);
}

function activityTitle(item: ActivityItem): string {
  if (item.type === 'reaction') {
    return `${item.actorName ?? 'Кто-то'} отреагировал ${item.emoji ?? '👍'}`;
  }
  if (item.type === 'reply') {
    return `${item.actorName ?? item.message.displayName} ответил в обсуждении`;
  }
  return `${item.actorName ?? item.message.displayName} упомянул вас`;
}

export function MentionsModal({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate?: () => void;
}) {
  const channels = useApp((state) => state.channels);
  const mentionUnread = useApp((state) => state.mentionUnread);
  const clearMentions = useApp((state) => state.clearMentions);
  const clearAllMentions = useApp((state) => state.clearAllMentions);
  const [tab, setTab] = useState<ActivityTab>('all');
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    loadActivity((loaded) => {
      setItems(loaded);
      setLoading(false);
    });
  }, [open, reloadTick]);

  const counts = useMemo(
    () => ({
      all: items.length,
      mention: items.filter((item) => item.type === 'mention').length,
      reaction: items.filter((item) => item.type === 'reaction').length,
      reply: items.filter((item) => item.type === 'reply').length,
    }),
    [items],
  );

  const visible = useMemo(() => {
    if (tab === 'all') return items;
    return items.filter((item) => item.type === tab);
  }, [items, tab]);

  const channelById = useMemo(
    () => new Map(channels.map((channel) => [channel.id, channel])),
    [channels],
  );

  const mentionUnreadTotal = Object.values(mentionUnread).reduce(
    (sum, value) => sum + value,
    0,
  );

  function openItem(item: ActivityItem): void {
    const hasUnread = Boolean(mentionUnread[item.channelId]);
    if (hasUnread) clearMentions(item.channelId);
    if (item.message.parentId || item.type === 'reply') {
      const rootId = item.root?.id ?? item.message.parentId ?? item.message.id;
      openThread(item.channelId, rootId);
    } else {
      selectChannel(item.channelId);
      focusMessage(item.message.id);
    }
    onClose();
    onNavigate?.();
  }

  const tabs: { id: ActivityTab; label: string; count: number; icon: typeof AtSign }[] = [
    { id: 'all', label: 'Все', count: counts.all, icon: MessageSquare },
    { id: 'mention', label: 'Упоминания', count: counts.mention, icon: AtSign },
    { id: 'reaction', label: 'Реакции', count: counts.reaction, icon: SmilePlus },
    { id: 'reply', label: 'Ответы', count: counts.reply, icon: Reply },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Центр активности"
      subtitle={
        items.length > 0
          ? `Упоминания, реакции и ответы · ${items.length}`
          : 'Упоминания, реакции и ответы на ваши сообщения'
      }
      width="max-w-2xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] leading-relaxed text-muted">
            События загружаются с сервера по доступным вам каналам.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-ghost h-8 shrink-0 px-3 text-xs"
              onClick={() => setReloadTick((value) => value + 1)}
              disabled={loading}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              Обновить
            </button>
            <button
              type="button"
              className="btn-ghost h-8 shrink-0 px-3 text-xs"
              onClick={clearAllMentions}
              disabled={mentionUnreadTotal === 0}
            >
              Отметить упоминания прочитанными
            </button>
          </div>
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap gap-1.5">
        {tabs.map((entry) => {
          const Icon = entry.icon;
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              className={cn(
                'flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition',
                tab === entry.id
                  ? 'border-accent/50 bg-accent/15 text-slate-100'
                  : 'border-line bg-panel/40 text-muted hover:bg-panel3 hover:text-slate-200',
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {entry.label}
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
                  tab === entry.id ? 'bg-accent/25 text-slate-100' : 'bg-panel3 text-muted',
                )}
              >
                {entry.count}
              </span>
            </button>
          );
        })}
      </div>

      {loading && visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center text-muted">
          <RefreshCw className="h-5 w-5 animate-spin" />
          <p className="text-xs">Загружаем события…</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center text-muted">
          {tab === 'reaction' ? (
            <SmilePlus className="h-5 w-5" />
          ) : tab === 'reply' ? (
            <Reply className="h-5 w-5" />
          ) : (
            <AtSign className="h-5 w-5" />
          )}
          <p className="text-xs font-medium text-slate-300">
            {tab === 'reaction'
              ? 'Реакций на ваши сообщения пока нет'
              : tab === 'reply'
                ? 'Ответов на ваши сообщения пока нет'
                : tab === 'mention'
                  ? 'Упоминаний пока нет'
                  : 'Пока нет активности'}
          </p>
          <p className="max-w-[300px] text-[11px] leading-relaxed">
            {tab === 'reaction'
              ? 'Когда кто-то поставит эмодзи на ваше сообщение, оно появится здесь.'
              : tab === 'reply'
                ? 'Ответы в ветках обсуждений и на ваши сообщения появятся здесь.'
                : 'Упоминания, реакции и ответы на ваши сообщения появятся здесь.'}
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          {visible.map((item) => {
            const channel = channelById.get(item.channelId);
            const channelName = item.channelName || channel?.name || 'Канал';
            const Icon = item.channelPrivate
              ? Lock
              : item.channelType === 'voice'
                ? Volume2
                : Hash;
            const hasUnread = item.type === 'mention' && Boolean(mentionUnread[item.channelId]);
            const authorName = item.actorName ?? item.message.displayName;
            const authorId = item.type === 'mention' ? item.message.userId : item.message.userId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openItem(item)}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition',
                  hasUnread
                    ? 'border-amber-400/25 bg-amber-400/[0.05] hover:bg-amber-400/[0.09]'
                    : 'border-line bg-panel/40 hover:bg-white/[0.04]',
                )}
              >
                {item.type === 'reaction' ? (
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-panel3 text-base">
                    {item.emoji ?? '👍'}
                  </span>
                ) : (
                  <Avatar id={authorId} name={authorName} size="sm" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-xs font-semibold text-slate-100">
                      {activityTitle(item)}
                    </span>
                    <span className="flex items-center gap-1 text-[10px] text-muted">
                      <Icon className="h-3 w-3 shrink-0" />
                      {channelName}
                    </span>
                    <span className="ml-auto shrink-0 text-[10px] text-muted">
                      {dayLabel(item.ts)}, {formatTime(item.ts)}
                    </span>
                  </div>
                  {item.root && item.type !== 'mention' && (
                    <div className="mt-1.5 rounded-lg border-l-2 border-line bg-panel/50 px-2 py-1">
                      <div className="text-[10px] font-semibold text-muted">
                        {item.root.displayName}
                      </div>
                      <ChatText
                        text={item.root.text}
                        className="text-[11.5px] text-slate-400"
                      />
                    </div>
                  )}
                  <ChatText
                    text={item.message.text}
                    className="mt-1 text-[12.5px] text-slate-300"
                  />
                  {(item.type === 'reply' || item.message.parentId) && (
                    <div className="mt-1 flex items-center gap-1 text-[10px] font-medium text-accent">
                      <Reply className="h-3 w-3" />
                      Открыть обсуждение
                    </div>
                  )}
                </div>
                {hasUnread && (
                  <span
                    className="mt-1 h-2 w-2 shrink-0 rounded-full bg-amber-400"
                    title="Новое упоминание"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
