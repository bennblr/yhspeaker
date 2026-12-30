import { useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, Send, Trash2, X } from 'lucide-react';
import type { ChatMessage } from '@tsds/shared';
import { Avatar } from './Avatar';
import { ChatText } from './ChatText';
import { LabelBadge } from './LabelBadge';
import { StatusEmoji } from './StatusBadge';
import { MessageReactions, ReactionButton } from './Reactions';
import { useApp } from '../lib/store';
import {
  markThreadRead,
  sendChatMessage,
  toggleChatReaction,
} from '../lib/actions';
import { getSocket } from '../lib/socket';
import { useCan } from '../lib/roles';
import { cn, formatDate, formatTime } from '../lib/utils';

const EMPTY_MESSAGES: ChatMessage[] = [];

function ReplyRow({
  message,
  compact,
  meId,
  canModerate,
}: {
  message: ChatMessage;
  compact?: boolean;
  meId: string | undefined;
  canModerate: boolean;
}) {
  const users = useApp((state) => state.users);
  function remove(): void {
    if (!window.confirm('Удалить это сообщение?')) return;
    getSocket()?.emit('admin:deleteMessage', {
      channelId: message.channelId,
      messageId: message.id,
    });
  }
  return (
    <div
      className={cn(
        'group relative flex gap-2.5 rounded-lg px-2 py-1.5 transition hover:bg-white/[0.03]',
        !compact && 'bg-panel2/40',
      )}
    >
      <Avatar
        id={message.userId}
        name={message.displayName}
        size={compact ? 'xs' : 'sm'}
      />
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span
            className={cn(
              'text-[12px] font-semibold',
              message.role === 'admin'
                ? 'text-accent'
                : message.role === 'moderator'
                  ? 'text-ok'
                  : message.role === 'guest'
                    ? 'text-amber-300'
                    : 'text-slate-100',
            )}
          >
            {message.displayName}
          </span>
          <StatusEmoji
            status={users.find((user) => user.id === message.userId)?.status}
            className="text-[11px]"
          />
          <LabelBadge label={message.label} />
          <span className="text-[10px] text-muted">{formatTime(message.ts)}</span>
        </div>
        <ChatText text={message.text} />
        <MessageReactions
          reactions={message.reactions}
          meId={meId}
          onToggle={(emoji) =>
            toggleChatReaction(message.channelId, message.id, emoji)
          }
        />
      </div>
      <div className="absolute right-1.5 top-1 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
        <ReactionButton
          onToggle={(emoji) => toggleChatReaction(message.channelId, message.id, emoji)}
        />
        {canModerate && (
          <button
            type="button"
            onClick={remove}
            className="rounded-md p-1 text-muted transition hover:bg-danger/15 hover:text-danger"
            title="Удалить сообщение"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

export function ThreadPanel({
  channelId,
  rootId,
  onClose,
}: {
  channelId: string;
  rootId: string;
  onClose: () => void;
}) {
  const messages = useApp((state) => state.messages[channelId] ?? EMPTY_MESSAGES);
  const meId = useApp((state) => state.me?.id);
  const canModerate = useCan('moderate');
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const root = useMemo(() => messages.find((message) => message.id === rootId), [messages, rootId]);
  const replies = useMemo(
    () =>
      messages
        .filter((message) => message.parentId === rootId)
        .sort((left, right) => left.ts - right.ts),
    [messages, rootId],
  );

  useEffect(() => {
    markThreadRead(rootId);
  }, [rootId, replies.length]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight });
  }, [replies.length]);

  useEffect(() => {
    setText('');
  }, [rootId]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = '0px';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  }, [text]);

  if (!root) return null;

  function submit(): void {
    const value = text.trim();
    if (!value) return;
    sendChatMessage(channelId, value, rootId);
    setText('');
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function deleteRoot(): void {
    if (!canModerate || !root) return;
    if (!window.confirm('Удалить сообщение и все ответы в ветке?')) return;
    getSocket()?.emit('admin:deleteMessage', {
      channelId: root.channelId,
      messageId: root.id,
    });
  }

  return (
    <div className="absolute inset-y-0 right-0 z-40 flex w-full flex-col border-l border-line bg-panel shadow-panel sm:w-[400px]">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-accent" />
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Обсуждение</h3>
            <p className="text-[10px] text-muted">
              {replies.length > 0
                ? `Ответов: ${replies.length}`
                : 'Ответов пока нет — начните первым'}
            </p>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть обсуждение">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3">
        <div className="rounded-xl border border-line bg-panel2/60 p-2.5">
          <div className="flex items-start gap-2.5">
            <Avatar id={root.userId} name={root.displayName} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="mb-0.5 flex flex-wrap items-baseline gap-2">
                <span
                  className={cn(
                    'text-[13px] font-semibold',
                    root.role === 'admin'
                      ? 'text-accent'
                      : root.role === 'moderator'
                        ? 'text-ok'
                        : root.role === 'guest'
                          ? 'text-amber-300'
                          : 'text-slate-100',
                  )}
                >
                  {root.displayName}
                </span>
                <LabelBadge label={root.label} />
                <span className="text-[10px] text-muted">
                  {formatDate(root.ts)}, {formatTime(root.ts)}
                </span>
              </div>
              <ChatText text={root.text} />
              <MessageReactions
                reactions={root.reactions}
                meId={meId}
                onToggle={(emoji) => toggleChatReaction(channelId, root.id, emoji)}
              />
              <div className="mt-1.5 flex items-center gap-1">
                <ReactionButton
                  onToggle={(emoji) => toggleChatReaction(channelId, root.id, emoji)}
                />
                {canModerate && (
                  <button
                    type="button"
                    onClick={deleteRoot}
                    className="rounded-md p-1 text-muted transition hover:bg-danger/15 hover:text-danger"
                    title="Удалить ветку"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
          <div className="h-px flex-1 bg-line" />
          {replies.length > 0 ? `${replies.length} ответов` : 'Ответы'}
          <div className="h-px flex-1 bg-line" />
        </div>

        {replies.length === 0 ? (
          <p className="px-2 py-4 text-center text-[11px] leading-relaxed text-muted">
            Ответьте в этом обсуждении, чтобы продолжить разговор, не засоряя основной канал.
          </p>
        ) : (
          <div className="space-y-0.5">
            {replies.map((reply) => (
              <ReplyRow
                key={reply.id}
                message={reply}
                meId={meId}
                canModerate={canModerate}
              />
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-line p-3">
        <div className="flex items-end gap-2 rounded-xl border border-line bg-panel2 px-3 py-2 focus-within:border-accent/60">
          <textarea
            ref={inputRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder="Ответить в ветке…"
            className="max-h-[120px] min-h-[24px] flex-1 resize-none bg-transparent py-0.5 text-sm text-slate-100 placeholder:text-muted/70 outline-none"
          />
          <button
            type="button"
            onClick={submit}
            disabled={!text.trim()}
            className="icon-btn h-8 w-8 text-accent hover:bg-accent/15 disabled:opacity-40"
            title="Отправить (Enter)"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1.5 px-1 text-[10px] text-muted/70">
          Enter — отправить · Shift + Enter — новая строка
        </p>
      </div>
    </div>
  );
}
