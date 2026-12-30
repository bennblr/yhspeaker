import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, MessageSquare, Send, Shield, ShieldCheck, Trash2 } from 'lucide-react';
import type { ChatMessage } from '@tsds/shared';
import { Avatar } from './Avatar';
import { ChatText } from './ChatText';
import { LabelBadge } from './LabelBadge';
import { StatusEmoji } from './StatusBadge';
import { useApp } from '../lib/store';
import { sendChatMessage } from '../lib/actions';
import { getSocket } from '../lib/socket';
import { useCan } from '../lib/roles';
import { loadDraft, saveDraft, clearDraft } from '../lib/drafts';
import { cn, formatDate, formatTime } from '../lib/utils';

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

const EMPTY_MESSAGES: ChatMessage[] = [];

function draftKey(channelId: string): string {
  return `la2speak.draft.channel.${channelId}`;
}

function findMention(value: string, caret: number): { start: number; query: string } | null {
  const before = value.slice(0, caret);
  const match = /(^|[^\p{L}\p{N}_])@([\p{L}\p{N}_.-]*)$/u.exec(before);
  if (!match) return null;
  const query = match[2];
  return { start: before.length - query.length - 1, query };
}

export function Chat({ channelId, placeholder }: { channelId: string; placeholder?: string }) {
  const messages = useApp((state) => state.messages[channelId] ?? EMPTY_MESSAGES);
  const users = useApp((state) => state.users);
  const meId = useApp((state) => state.me?.id);
  const [text, setText] = useState(() => loadDraft(draftKey(channelId)));
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [showJump, setShowJump] = useState(false);
  const [dividerBeforeId, setDividerBeforeId] = useState<string | null>(null);
  const [newCount, setNewCount] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);
  const lastMessageIdRef = useRef<string | null>(null);
  const canModerate = useCan('moderate');
  const isGuest = useApp((state) => state.me?.isGuest ?? false);

  const mentionCandidates = useMemo(() => {
    if (!mention) return [];
    const needle = mention.query.toLowerCase();
    const seen = new Set<string>();
    const result: typeof users = [];
    for (const user of users) {
      if (user.id === meId || seen.has(user.id)) continue;
      seen.add(user.id);
      if (
        needle &&
        !user.username.toLowerCase().includes(needle) &&
        !user.displayName.toLowerCase().includes(needle)
      ) {
        continue;
      }
      result.push(user);
      if (result.length >= 8) break;
    }
    return result;
  }, [mention, users, meId]);

  function scrollToBottom(smooth = false): void {
    const el = listRef.current;
    if (!el) return;
    if (smooth) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    else el.scrollTop = el.scrollHeight;
  }

  function updateMention(value: string, caret: number): void {
    const next = findMention(value, caret);
    setMention(next);
    if (next) setMentionIndex(0);
  }

  function changeText(value: string): void {
    setText(value);
    saveDraft(draftKey(channelId), value);
    const input = inputRef.current;
    const caret = input?.selectionStart ?? value.length;
    updateMention(value, caret);
  }

  function insertMention(user: { username: string; displayName: string }): void {
    if (!mention) return;
    const input = inputRef.current;
    const caret = input?.selectionStart ?? text.length;
    if (caret < mention.start) {
      setMention(null);
      return;
    }
    const handle = user.username?.trim() || user.displayName.replace(/\s+/g, '');
    const inserted = `@${handle} `;
    const next = `${text.slice(0, mention.start)}${inserted}${text.slice(caret)}`;
    setText(next);
    saveDraft(draftKey(channelId), next);
    setMention(null);
    const position = mention.start + inserted.length;
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(position, position);
    });
  }

  useEffect(() => {
    setText(loadDraft(draftKey(channelId)));
    setMention(null);
    stickToBottom.current = true;
    setShowJump(false);
    setDividerBeforeId(null);
    setNewCount(0);
    lastMessageIdRef.current = messages[messages.length - 1]?.id ?? null;
    requestAnimationFrame(() => scrollToBottom());
  }, [channelId]);

  useEffect(() => {
    const previousLastId = lastMessageIdRef.current;
    const lastId = messages[messages.length - 1]?.id ?? null;
    lastMessageIdRef.current = lastId;
    if (!lastId || !previousLastId || lastId === previousLastId) {
      if (stickToBottom.current) scrollToBottom();
      return;
    }
    if (stickToBottom.current) {
      scrollToBottom();
      return;
    }
    const previousIndex = messages.findIndex((message) => message.id === previousLastId);
    const firstNew = previousIndex >= 0 ? messages[previousIndex + 1] : undefined;
    const added = previousIndex >= 0 ? messages.length - previousIndex - 1 : 1;
    if (firstNew) setDividerBeforeId((current) => current ?? firstNew.id);
    setNewCount((current) => current + Math.max(1, added));
  }, [messages]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = '0px';
    input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
  }, [text]);

  function jumpToBottom(): void {
    stickToBottom.current = true;
    setShowJump(false);
    setDividerBeforeId(null);
    setNewCount(0);
    scrollToBottom(true);
  }

  function submit() {
    const value = text.trim();
    if (!value) return;
    sendChatMessage(channelId, value);
    setText('');
    setMention(null);
    clearDraft(draftKey(channelId));
    stickToBottom.current = true;
    setDividerBeforeId(null);
    setNewCount(0);
    setShowJump(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function deleteMessage(message: ChatMessage) {
    if (!canModerate) return;
    if (!window.confirm('Удалить это сообщение?')) return;
    getSocket()?.emit('admin:deleteMessage', {
      channelId: message.channelId,
      messageId: message.id,
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={listRef}
          onScroll={() => {
            const el = listRef.current;
            if (!el) return;
            const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
            stickToBottom.current = nearBottom;
            setShowJump(!nearBottom);
            if (nearBottom) {
              setDividerBeforeId(null);
              setNewCount(0);
            }
          }}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
        >
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-panel2">
                <MessageSquare className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium text-slate-300">
                {isGuest ? 'История чата скрыта' : 'Здесь пока тихо'}
              </p>
              <p className="max-w-[260px] text-xs leading-relaxed">
                {isGuest
                  ? 'История станет доступна после того, как модератор примет вас на сервере. Сообщения, отправленные при вас, вы видите.'
                  : 'Напишите первое сообщение — его увидят все участники сервера.'}
              </p>
            </div>
          ) : (
            <div className="space-y-0.5">
              {messages.map((message, index) => {
                const previous = messages[index - 1];
                const newDay = !previous || !sameDay(previous.ts, message.ts);
                const grouped =
                  !newDay &&
                  previous &&
                  previous.userId === message.userId &&
                  message.ts - previous.ts < 5 * 60 * 1000;
                return (
                  <div key={message.id} data-message-id={message.id}>
                    {newDay && (
                      <div className="my-3 flex items-center gap-3">
                        <div className="h-px flex-1 bg-line" />
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                          {formatDate(message.ts)}
                        </span>
                        <div className="h-px flex-1 bg-line" />
                      </div>
                    )}
                    {dividerBeforeId === message.id && (
                      <div className="my-2 flex items-center gap-3">
                        <div className="h-px flex-1 bg-accent/40" />
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-accent">
                          Новые сообщения
                        </span>
                        <div className="h-px flex-1 bg-accent/40" />
                      </div>
                    )}
                    <div
                      className={cn(
                        'group relative flex gap-3 rounded-lg px-2 py-1 transition hover:bg-white/[0.025]',
                        grouped ? 'mt-0' : 'mt-2',
                      )}
                    >
                      {grouped ? (
                        <div className="w-8 shrink-0 pt-1 text-right text-[10px] text-transparent group-hover:text-muted">
                          {formatTime(message.ts)}
                        </div>
                      ) : (
                        <Avatar id={message.userId} name={message.displayName} size="sm" />
                      )}
                      <div className="min-w-0 flex-1">
                        {!grouped && (
                          <div className="mb-0.5 flex flex-wrap items-baseline gap-2">
                            <span
                              className={cn(
                                'text-[13px] font-semibold',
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
                              className="text-[12px]"
                            />
                            <LabelBadge label={message.label} />
                            {message.role === 'admin' && (
                              <span className="flex items-center gap-1 rounded bg-accent/15 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider text-accent">
                                <Shield className="h-2.5 w-2.5" />
                                админ
                              </span>
                            )}
                            {message.role === 'moderator' && (
                              <span className="flex items-center gap-1 rounded bg-ok/15 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider text-ok">
                                <ShieldCheck className="h-2.5 w-2.5" />
                                модер
                              </span>
                            )}
                            {message.role === 'guest' && (
                              <span className="rounded bg-amber-400/10 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
                                гость
                              </span>
                            )}
                            <span className="text-[10px] text-muted">{formatTime(message.ts)}</span>
                          </div>
                        )}
                        <ChatText text={message.text} />
                      </div>
                      {canModerate && (
                        <button
                          onClick={() => deleteMessage(message)}
                          className="absolute right-2 top-1.5 rounded-md p-1 text-muted opacity-0 transition hover:bg-danger/15 hover:text-danger group-hover:opacity-100"
                          title="Удалить сообщение"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {(showJump || newCount > 0) && (
          <button
            type="button"
            onClick={jumpToBottom}
            className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-panel2/95 px-3 py-1.5 text-[11px] font-medium text-slate-200 shadow-panel backdrop-blur transition hover:border-accent/50 hover:text-slate-100"
          >
            <ChevronDown className="h-3.5 w-3.5" />
            {newCount > 0 ? `Новые сообщения · ${newCount}` : 'Вниз'}
          </button>
        )}
      </div>

      <div className="relative border-t border-line p-3">
        {mention && mentionCandidates.length > 0 && (
          <div className="absolute bottom-full left-3 right-3 z-30 mb-1 max-h-56 overflow-y-auto rounded-xl border border-line bg-panel2 p-1 shadow-panel">
            {mentionCandidates.map((user, index) => (
              <button
                key={user.id}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => insertMention(user)}
                onMouseEnter={() => setMentionIndex(index)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition',
                  index === mentionIndex ? 'bg-accent/15' : 'hover:bg-white/[0.04]',
                )}
              >
                <Avatar id={user.id} name={user.displayName} size="xs" />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-100">
                  {user.displayName}
                </span>
                <span className="shrink-0 truncate text-[10px] text-muted">
                  @{user.username}
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2 rounded-xl border border-line bg-panel2 px-3 py-2 focus-within:border-accent/60">
          <textarea
            ref={inputRef}
            value={text}
            onChange={(event) => changeText(event.target.value)}
            onKeyDown={(event) => {
              if (mention && mentionCandidates.length > 0) {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setMentionIndex((index) => (index + 1) % mentionCandidates.length);
                  return;
                }
                if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setMentionIndex(
                    (index) => (index - 1 + mentionCandidates.length) % mentionCandidates.length,
                  );
                  return;
                }
                if (event.key === 'Enter' || event.key === 'Tab') {
                  event.preventDefault();
                  insertMention(mentionCandidates[mentionIndex] ?? mentionCandidates[0]);
                  return;
                }
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setMention(null);
                  return;
                }
              }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            onSelect={(event) => {
              if (!mention) return;
              const input = event.currentTarget;
              updateMention(input.value, input.selectionStart ?? input.value.length);
            }}
            onKeyUp={(event) => {
              if (!mention) return;
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
                const input = event.currentTarget;
                updateMention(input.value, input.selectionStart ?? input.value.length);
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder={placeholder ?? 'Написать сообщение'}
            className="max-h-[140px] min-h-[24px] flex-1 resize-none bg-transparent py-0.5 text-sm text-slate-100 placeholder:text-muted/70 outline-none"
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
          Enter — отправить · Shift + Enter — новая строка · @ — упомянуть участника
        </p>
      </div>
    </div>
  );
}
