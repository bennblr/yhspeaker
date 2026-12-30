import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CornerDownLeft,
  Hash,
  Lock,
  MessageSquare,
  Search,
  Server,
  Volume2,
  X,
} from 'lucide-react';
import type { Channel, ChatMessage, DmConversation, OnlineUser, ServerSummary } from '@tsds/shared';
import { Avatar } from './Avatar';
import { useApp } from '../lib/store';
import { openDirectChat, selectChannel, toast } from '../lib/actions';
import { getSocket } from '../lib/socket';
import { cn } from '../lib/utils';
import { focusMessage } from '../lib/scrollToMessage';

type PaletteItem =
  | { kind: 'channel'; group: string; channel: Channel }
  | { kind: 'dm'; group: string; conversation: DmConversation }
  | { kind: 'person'; group: string; user: OnlineUser }
  | { kind: 'server'; group: string; server: ServerSummary }
  | { kind: 'message'; group: string; channel: Channel; message: ChatMessage };

function openServer(server: ServerSummary, currentServerId: string | null): void {
  if (server.id === currentServerId) return;
  const socket = getSocket();
  if (!socket?.connected) {
    toast('error', 'Нет соединения с сервером');
    return;
  }
  if (server.external) {
    const popup = window.open('', '_blank');
    socket.emit('server:enter', { serverId: server.id, domain: server.domain }, (result) => {
      if (!result.ok || !result.url) {
        popup?.close();
        toast('error', result.error ?? 'Не удалось открыть сервер');
        return;
      }
      if (popup) popup.location.href = result.url;
      else toast('info', `Ссылка на сервер: ${result.url}`);
    });
    return;
  }
  socket.emit('server:select', { serverId: server.id }, (result) => {
    if (!result.ok) toast('error', result.error ?? 'Не удалось открыть сервер');
  });
}

function channelSubtitle(channel: Channel): string {
  if (channel.private) return 'Закрытый канал';
  if (channel.type === 'voice') return 'Голосовой канал';
  return 'Текстовый канал';
}

function ItemIcon({ item }: { item: PaletteItem }) {
  if (item.kind === 'channel') {
    if (item.channel.private) return <Lock className="h-4 w-4" />;
    return item.channel.type === 'voice' ? (
      <Volume2 className="h-4 w-4" />
    ) : (
      <Hash className="h-4 w-4" />
    );
  }
  if (item.kind === 'dm') return <Avatar id={item.conversation.peer.id} name={item.conversation.peer.displayName} size="xs" />;
  if (item.kind === 'person') return <Avatar id={item.user.id} name={item.user.displayName} size="xs" />;
  if (item.kind === 'server') return <Server className="h-4 w-4" />;
  return <MessageSquare className="h-4 w-4" />;
}

function itemTitle(item: PaletteItem): string {
  if (item.kind === 'channel') return item.channel.name;
  if (item.kind === 'dm') return item.conversation.peer.displayName;
  if (item.kind === 'person') return item.user.displayName;
  if (item.kind === 'server') return item.server.name;
  return item.message.text.replace(/\s+/g, ' ').trim() || 'Сообщение';
}

function itemSubtitle(item: PaletteItem): string {
  if (item.kind === 'channel') return channelSubtitle(item.channel);
  if (item.kind === 'dm') return item.conversation.peer.label || 'Личные сообщения';
  if (item.kind === 'person') return `@${item.user.username} · в сети`;
  if (item.kind === 'server') return item.server.domain || (item.server.kind === 'work' ? 'Рабочий сервер' : 'Игровой сервер');
  return `${item.channel.name} · ${item.message.displayName}`;
}

function badgeText(item: PaletteItem): string | null {
  if (item.kind === 'dm') return 'ЛС';
  if (item.kind === 'person') return null;
  if (item.kind === 'server') return 'Сервер';
  if (item.kind === 'message') return 'Сообщение';
  return null;
}

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const channels = useApp((state) => state.channels);
  const conversations = useApp((state) => state.dmConversations);
  const users = useApp((state) => state.users);
  const messages = useApp((state) => state.messages);
  const servers = useApp((state) => state.servers);
  const serverId = useApp((state) => state.serverId);
  const meId = useApp((state) => state.me?.id);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const needle = query.trim().toLowerCase();
    const result: PaletteItem[] = [];
    const match = (...values: (string | undefined)[]) =>
      !needle || values.some((value) => value?.toLowerCase().includes(needle));

    const channelItems: PaletteItem[] = channels
      .filter((channel) => match(channel.name))
      .slice(0, needle ? 8 : 12)
      .map((channel) => ({
        kind: 'channel',
        group: needle ? 'Каналы' : 'Каналы сервера',
        channel,
      }));
    result.push(...channelItems);

    const conversationItems: PaletteItem[] = conversations
      .filter((conversation) => match(conversation.peer.displayName, conversation.peer.label))
      .slice(0, needle ? 6 : 8)
      .map((conversation) => ({
        kind: 'dm',
        group: needle ? 'Личные чаты' : 'Недавние личные чаты',
        conversation,
      }));
    result.push(...conversationItems);

    if (needle) {
      const seen = new Set<string>();
      const personItems: PaletteItem[] = [];
      for (const user of users) {
        if (user.id === meId || seen.has(user.id)) continue;
        seen.add(user.id);
        if (!match(user.displayName, user.username)) continue;
        personItems.push({ kind: 'person', group: 'Участники в сети', user });
        if (personItems.length >= 8) break;
      }
      result.push(...personItems);
    }

    if (servers.length > 1) {
      const serverItems: PaletteItem[] = servers
        .filter((server) => server.id !== serverId && match(server.name, server.domain))
        .slice(0, needle ? 6 : 8)
        .map((server) => ({ kind: 'server', group: 'Серверы', server }));
      result.push(...serverItems);
    }

    if (needle) {
      const channelById = new Map(channels.map((channel) => [channel.id, channel]));
      const found: PaletteItem[] = [];
      const sorted = Object.entries(messages)
        .map(([channelId, list]) => ({ channel: channelById.get(channelId), list }))
        .filter((entry): entry is { channel: Channel; list: ChatMessage[] } => Boolean(entry.channel))
        .flatMap(({ channel, list }) => list.map((message) => ({ channel, message })))
        .filter(
          ({ message }) =>
            message.text.toLowerCase().includes(needle) ||
            message.displayName.toLowerCase().includes(needle),
        )
        .sort((left, right) => right.message.ts - left.message.ts)
        .slice(0, 10);
      for (const { channel, message } of sorted) {
        found.push({ kind: 'message', group: 'Сообщения', channel, message });
      }
      result.push(...found);
    }

    return result;
  }, [query, channels, conversations, users, servers, messages, serverId, meId]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open, items.length]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (items.length > 0) setActive((index) => (index + 1) % items.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (items.length > 0) setActive((index) => (index - 1 + items.length) % items.length);
        return;
      }
      if (event.key === 'Enter') {
        const item = items[active];
        if (!item) return;
        event.preventDefault();
        runItem(item);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, items, active, onClose]);

  function runItem(item: PaletteItem): void {
    onClose();
    if (item.kind === 'channel') {
      selectChannel(item.channel.id);
      return;
    }
    if (item.kind === 'dm') {
      openDirectChat(item.conversation.peer);
      return;
    }
    if (item.kind === 'person') {
      openDirectChat(item.user);
      return;
    }
    if (item.kind === 'server') {
      openServer(item.server, serverId);
      return;
    }
    selectChannel(item.channel.id);
    focusMessage(item.message.id);
  }

  if (!open) return null;

  let lastGroup = '';

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-black/65 px-3 pt-[10vh] backdrop-blur-sm sm:pt-[14vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Поиск"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[72vh] w-full max-w-xl animate-rise flex-col overflow-hidden rounded-2xl border border-line bg-panel2 shadow-panel">
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-3.5 py-3">
          <Search className="h-4 w-4 shrink-0 text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Каналы, люди, сообщения…"
            className="min-w-0 flex-1 bg-transparent text-sm text-slate-100 placeholder:text-muted/70 outline-none"
            aria-label="Запрос поиска"
          />
          <button
            type="button"
            className="icon-btn h-7 w-7 shrink-0"
            onClick={onClose}
            aria-label="Закрыть поиск"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5" role="listbox">
          {items.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
              <Search className="h-5 w-5 text-muted" />
              <p className="text-xs font-medium text-slate-300">Ничего не найдено</p>
              <p className="max-w-[260px] text-[11px] leading-relaxed text-muted">
                Попробуйте название канала, имя участника или часть сообщения.
              </p>
            </div>
          ) : (
            items.map((item, index) => {
              const group = item.group !== lastGroup ? item.group : null;
              lastGroup = item.group;
              const title = itemTitle(item);
              const subtitle = itemSubtitle(item);
              const badge = badgeText(item);
              const itemKey =
                item.kind === 'channel'
                  ? `channel-${item.channel.id}`
                  : item.kind === 'dm'
                    ? `dm-${item.conversation.peer.id}`
                    : item.kind === 'person'
                      ? `person-${item.user.id}`
                      : item.kind === 'server'
                        ? `server-${item.server.id}`
                        : `message-${item.message.id}`;
              return (
                <div key={itemKey}>
                  {group && (
                    <div className="px-2.5 pb-1 pt-2.5 text-[10px] font-bold uppercase tracking-[0.16em] text-muted/80">
                      {group}
                    </div>
                  )}
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    data-index={index}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => runItem(item)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition',
                      index === active ? 'bg-accent/15' : 'hover:bg-white/[0.04]',
                    )}
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-panel text-muted">
                      <ItemIcon item={item} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium text-slate-100">
                          {title}
                        </span>
                        {badge && (
                          <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted">
                            {badge}
                          </span>
                        )}
                      </span>
                      <span
                        className={cn(
                          'mt-0.5 block truncate text-[11px] text-muted',
                          item.kind === 'message' && 'italic',
                        )}
                      >
                        {subtitle}
                      </span>
                    </span>
                    {index === active && (
                      <CornerDownLeft className="hidden h-3.5 w-3.5 shrink-0 text-muted sm:block" />
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3 border-t border-line px-3.5 py-2 text-[10px] text-muted">
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-line bg-panel px-1 py-0.5">↑↓</kbd>
            выбрать
          </span>
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-line bg-panel px-1 py-0.5">Enter</kbd>
            открыть
          </span>
          <span className="ml-auto hidden items-center gap-1 sm:flex">
            <kbd className="rounded border border-line bg-panel px-1 py-0.5">Esc</kbd>
            закрыть
          </span>
        </div>
      </div>
    </div>
  );
}
