import { useMemo } from 'react';
import { AtSign, Hash, Lock, Volume2 } from 'lucide-react';
import type { Channel, ChatMessage } from '@tsds/shared';
import { Modal } from './Modal';
import { Avatar } from './Avatar';
import { ChatText } from './ChatText';
import { useApp } from '../lib/store';
import { selectChannel } from '../lib/actions';
import { isMentionedFor } from '../lib/mentions';
import { focusMessage } from '../lib/scrollToMessage';
import { cn, formatDate, formatTime } from '../lib/utils';

interface MentionEntry {
  channel: Channel;
  message: ChatMessage;
}

function dayLabel(ts: number): string {
  const now = new Date();
  const date = new Date(ts);
  if (date.toDateString() === now.toDateString()) return 'сегодня';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'вчера';
  return formatDate(ts);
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
  const me = useApp((state) => state.me);
  const channels = useApp((state) => state.channels);
  const messages = useApp((state) => state.messages);
  const mentionUnread = useApp((state) => state.mentionUnread);
  const clearMentions = useApp((state) => state.clearMentions);
  const clearAllMentions = useApp((state) => state.clearAllMentions);

  const mentions = useMemo<MentionEntry[]>(() => {
    if (!me) return [];
    const byId = new Map(channels.map((channel) => [channel.id, channel]));
    const list: MentionEntry[] = [];
    for (const [channelId, items] of Object.entries(messages)) {
      const channel = byId.get(channelId);
      if (!channel) continue;
      for (const message of items) {
        if (message.userId === me.id) continue;
        if (!isMentionedFor(message.text, me)) continue;
        list.push({ channel, message });
      }
    }
    return list.sort((left, right) => right.message.ts - left.message.ts).slice(0, 120);
  }, [channels, messages, me]);

  const unreadTotal = Object.values(mentionUnread).reduce((sum, value) => sum + value, 0);

  function openMention(entry: MentionEntry): void {
    if (mentionUnread[entry.channel.id]) clearMentions(entry.channel.id);
    selectChannel(entry.channel.id);
    onClose();
    onNavigate?.();
    focusMessage(entry.message.id);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Упоминания"
      subtitle={
        mentions.length > 0
          ? `Сообщения, где вас упомянули · ${mentions.length}`
          : 'Сообщения, где вас упомянули'
      }
      width="max-w-xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] leading-relaxed text-muted">
            Показаны сообщения, полученные с момента открытия приложения.
          </p>
          <button
            type="button"
            className="btn-ghost h-8 shrink-0 px-3 text-xs"
            onClick={clearAllMentions}
            disabled={unreadTotal === 0}
          >
            Отметить все прочитанными
          </button>
        </div>
      }
    >
      {mentions.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center text-muted">
          <AtSign className="h-5 w-5" />
          <p className="text-xs font-medium text-slate-300">Упоминаний пока нет</p>
          <p className="max-w-[280px] text-[11px] leading-relaxed">
            Когда кто-то напишет <span className="font-medium text-slate-300">@ваш_ник</span> в
            канале, сообщение появится здесь.
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          {mentions.map((entry) => {
            const { channel, message } = entry;
            const hasUnread = Boolean(mentionUnread[channel.id]);
            const Icon = channel.private ? Lock : channel.type === 'voice' ? Volume2 : Hash;
            return (
              <button
                key={`${channel.id}-${message.id}`}
                type="button"
                onClick={() => openMention(entry)}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition',
                  hasUnread
                    ? 'border-amber-400/25 bg-amber-400/[0.05] hover:bg-amber-400/[0.09]'
                    : 'border-line bg-panel/40 hover:bg-white/[0.04]',
                )}
              >
                <Avatar id={message.userId} name={message.displayName} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-xs font-semibold text-slate-100">
                      {message.displayName}
                    </span>
                    <span className="flex items-center gap-1 text-[10px] text-muted">
                      <Icon className="h-3 w-3 shrink-0" />
                      {channel.name}
                    </span>
                    <span className="ml-auto shrink-0 text-[10px] text-muted">
                      {dayLabel(message.ts)}, {formatTime(message.ts)}
                    </span>
                  </div>
                  <ChatText
                    text={message.text}
                    className="mt-1 text-[12.5px] text-slate-300"
                  />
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
