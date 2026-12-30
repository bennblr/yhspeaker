import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, MessageSquare, Send, Shield, ShieldCheck } from 'lucide-react';
import { activeStatus, type DirectMessage, type DmParticipant } from '@tsds/shared';
import { Avatar } from './Avatar';
import { ChatText } from './ChatText';
import { LabelBadge } from './LabelBadge';
import { StatusEmoji, StatusText } from './StatusBadge';
import { TopBarActions } from './TopBarActions';
import { MessageReactions, ReactionButton } from './Reactions';
import { useApp } from '../lib/store';
import {
  closeDirectChat,
  closeDmScreen,
  loadDmHistory,
  sendDirectMessage,
  toggleDmReaction,
} from '../lib/actions';
import { loadDraft, saveDraft, clearDraft } from '../lib/drafts';
import { cn, formatDate, formatTime } from '../lib/utils';

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

const GROUP_GAP = 5 * 60 * 1000;
const EMPTY_MESSAGES: DirectMessage[] = [];

function draftKey(peerId: string): string {
  return `la2speak.draft.dm.${peerId}`;
}

export function DirectChat({
  peer,
  onOpenSettings,
  onOpenAdmin,
}: {
  peer: DmParticipant;
  onOpenSettings: () => void;
  onOpenAdmin: () => void;
}) {
  const messages = useApp((state) => state.dmMessages[peer.id] ?? EMPTY_MESSAGES);
  const me = useApp((state) => state.me);
  const livePeer = useApp((state) => state.users.find((user) => user.id === peer.id));
  const status = livePeer ? livePeer.status : peer.status;
  const [text, setText] = useState(() => loadDraft(draftKey(peer.id)));
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);

  useEffect(() => {
    setText(loadDraft(draftKey(peer.id)));
    stickToBottom.current = true;
    loadDmHistory(peer.id);
    requestAnimationFrame(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, [peer.id]);

  useEffect(() => {
    if (!stickToBottom.current) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string }>).detail;
      if (detail?.key === draftKey(peer.id)) setText('');
    };
    window.addEventListener('la2speak:draft-cleared', handler);
    return () => window.removeEventListener('la2speak:draft-cleared', handler);
  }, [peer.id]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = '0px';
    input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
  }, [text]);

  function submit(): void {
    const value = text.trim();
    if (!value) return;
    sendDirectMessage(peer.id, value);
    setText('');
    clearDraft(draftKey(peer.id));
    stickToBottom.current = true;
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg">
      <header className="relative z-30 flex h-14 shrink-0 items-center gap-3 border-b border-line bg-panel/40 px-3 sm:px-4">
        <button
          type="button"
          className="icon-btn md:hidden"
          onClick={closeDirectChat}
          aria-label="К списку чатов"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <Avatar id={peer.id} name={peer.displayName} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h1 className="truncate text-sm font-semibold text-slate-100">{peer.displayName}</h1>
            <StatusEmoji status={status} className="text-[13px]" />
            <LabelBadge label={peer.label} />
            {peer.role === 'admin' && <Shield className="h-3 w-3 shrink-0 text-accent" />}
            {peer.role === 'moderator' && (
              <ShieldCheck className="h-3 w-3 shrink-0 text-ok" />
            )}
          </div>
          {activeStatus(status) ? (
            <StatusText status={status} className="block text-[11px] text-slate-300" />
          ) : (
            <p className="truncate text-[11px] text-muted">Личные сообщения</p>
          )}
        </div>
        <div className="hidden shrink-0 items-center gap-2 md:flex">
          <button
            type="button"
            className="btn-ghost h-8 px-3 text-xs"
            onClick={closeDmScreen}
          >
            К каналу
          </button>
          <TopBarActions onOpenSettings={onOpenSettings} onOpenAdmin={onOpenAdmin} />
        </div>
      </header>

      <div
        ref={listRef}
        onScroll={() => {
          const el = listRef.current;
          if (!el) return;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-6"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-panel2">
              <MessageSquare className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-slate-300">Начните переписку</p>
            <p className="max-w-[280px] text-xs leading-relaxed">
              Сообщения в личном чате видите только вы и {peer.displayName}.
            </p>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-3xl">
            {messages.map((message, index) => {
              const previous = messages[index - 1];
              const next = messages[index + 1];
              const newDay = !previous || !sameDay(previous.ts, message.ts);
              const grouped =
                !newDay &&
                previous !== undefined &&
                previous.from.id === message.from.id &&
                message.ts - previous.ts < GROUP_GAP;
              const lastInGroup =
                next === undefined ||
                !sameDay(next.ts, message.ts) ||
                next.from.id !== message.from.id ||
                next.ts - message.ts >= GROUP_GAP;
              const own = message.from.id === me?.id;
              return (
                <div key={message.id} data-dm-message-id={message.id}>
                  {newDay && (
                    <div className="my-4 flex justify-center">
                      <span className="rounded-full border border-line bg-panel2 px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
                        {formatDate(message.ts)}
                      </span>
                    </div>
                  )}
                  <div
                    className={cn(
                      'group/msg flex items-end gap-2',
                      own ? 'justify-end' : 'justify-start',
                      grouped ? 'mt-0.5' : newDay ? 'mt-1' : 'mt-2.5',
                    )}
                  >
                    {!own && (
                      <div className="w-8 shrink-0">
                        {lastInGroup && (
                          <Avatar
                            id={message.from.id}
                            name={message.from.displayName}
                            size="sm"
                          />
                        )}
                      </div>
                    )}
                    <div
                      className={cn(
                        'relative min-w-0 max-w-[82%] px-3 py-1.5 text-sm leading-relaxed shadow-sm sm:max-w-[70%]',
                        own
                          ? 'rounded-2xl border border-accent/40 bg-accent/85 text-white'
                          : 'rounded-2xl border border-line bg-panel2 text-slate-100',
                        own && lastInGroup ? 'rounded-br-md' : '',
                        !own && lastInGroup ? 'rounded-bl-md' : '',
                      )}
                    >
                      <div className="absolute -top-3 right-0 z-10 opacity-0 transition group-hover/msg:opacity-100">
                        <ReactionButton
                          className="rounded-md border border-line bg-panel2 shadow-panel"
                          onToggle={(emoji) => toggleDmReaction(peer.id, message.id, emoji)}
                        />
                      </div>
                      {!own && !grouped && (
                        <div className="mb-0.5 flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              'text-[12px] font-semibold',
                              message.from.role === 'admin'
                                ? 'text-accent'
                                : message.from.role === 'moderator'
                                  ? 'text-ok'
                                  : message.from.role === 'guest'
                                    ? 'text-amber-300'
                                    : 'text-slate-100',
                            )}
                          >
                            {message.from.displayName}
                          </span>
                          <StatusEmoji status={status} className="text-[12px]" />
                          <LabelBadge label={message.from.label} />
                        </div>
                      )}
                      <div className="flex flex-wrap items-end gap-x-2">
                        <ChatText
                          text={message.text}
                          className={cn('min-w-0', own ? 'text-white' : 'text-slate-200')}
                          mentionClassName={own ? 'bg-white/20 text-white' : undefined}
                        />
                        <span
                          className={cn(
                            'ml-auto shrink-0 select-none self-end whitespace-nowrap text-[10px]',
                            own ? 'text-white/65' : 'text-muted',
                          )}
                        >
                          {formatTime(message.ts)}
                        </span>
                      </div>
                      <MessageReactions
                        reactions={message.reactions}
                        meId={me?.id}
                        onToggle={(emoji) => toggleDmReaction(peer.id, message.id, emoji)}
                        className="mt-1"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="border-t border-line p-3">
        <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-line bg-panel2 px-3 py-2 focus-within:border-accent/60">
          <textarea
            ref={inputRef}
            value={text}
            onChange={(event) => {
              const value = event.target.value;
              setText(value);
              saveDraft(draftKey(peer.id), value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder={`Сообщение для ${peer.displayName}`}
            className="max-h-[140px] min-h-[24px] flex-1 resize-none bg-transparent py-0.5 text-sm text-slate-100 placeholder:text-muted/70 outline-none"
          />
          <button
            type="button"
            onClick={submit}
            disabled={!text.trim()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-white transition hover:bg-accent/85 disabled:opacity-40"
            title="Отправить (Enter)"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
        <p className="mx-auto mt-1.5 max-w-3xl px-1 text-[10px] text-muted/70">
          Enter — отправить · Shift + Enter — новая строка
        </p>
      </div>
    </div>
  );
}
