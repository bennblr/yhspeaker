import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, MessageCircle, Search, SquarePen, Star } from 'lucide-react';
import type { DmConversation } from '@tsds/shared';
import { Avatar } from './Avatar';
import { LabelBadge } from './LabelBadge';
import { StatusEmoji } from './StatusBadge';
import { DirectChat } from './DirectChat';
import { NewDmDialog } from './NewDmDialog';
import { TopBarActions } from './TopBarActions';
import { useApp } from '../lib/store';
import { closeDmScreen, openDirectChat } from '../lib/actions';
import { cn, formatTime } from '../lib/utils';

function isToday(ts: number): boolean {
  return new Date(ts).toDateString() === new Date().toDateString();
}

function isYesterday(ts: number): boolean {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return new Date(ts).toDateString() === yesterday.toDateString();
}

function listTime(ts: number | undefined): string {
  if (!ts) return '';
  if (isToday(ts)) return formatTime(ts);
  if (isYesterday(ts)) return 'вчера';
  const date = new Date(ts);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    ...(sameYear ? {} : { year: '2-digit' }),
  });
}

function ConversationRow({
  conversation,
  active,
  unread,
  online,
  meId,
}: {
  conversation: DmConversation;
  active: boolean;
  unread: number;
  online: boolean;
  meId: string | undefined;
}) {
  const { peer, last } = conversation;
  const favorite = useApp((state) => state.favoriteDms.includes(peer.id));
  const toggleFavoriteDm = useApp((state) => state.toggleFavoriteDm);
  const livePeer = useApp((state) => state.users.find((user) => user.id === peer.id));
  const status = livePeer ? livePeer.status : peer.status;
  const own = last?.from.id === meId;
  const preview = last ? `${own ? 'Вы: ' : ''}${last.text.replace(/\s+/g, ' ')}` : 'Нет сообщений';
  return (
    <div className="group relative">
    <button
      type="button"
      onClick={() => openDirectChat(peer)}
      className={cn(
        'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 pr-9 text-left transition',
        active ? 'bg-accent/15' : 'hover:bg-white/[0.04]',
      )}
    >
      <div className="relative shrink-0">
        <Avatar id={peer.id} name={peer.displayName} size="md" />
        <span
          className={cn(
            'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-panel',
            online ? 'bg-ok' : 'bg-slate-600',
          )}
          title={online ? 'В сети' : 'Не в сети'}
        />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold text-slate-100">
              {peer.displayName}
            </span>
            <StatusEmoji status={status} className="text-[12px]" />
            <LabelBadge label={peer.label} />
          </span>
          <span
            className={cn(
              'shrink-0 text-[10px]',
              unread > 0 ? 'font-semibold text-accent' : 'text-muted',
            )}
          >
            {listTime(last?.ts)}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-xs',
              unread > 0 ? 'text-slate-200' : 'text-muted',
            )}
          >
            {preview}
          </span>
          {unread > 0 && (
            <span className="shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </div>
      </div>
    </button>
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        toggleFavoriteDm(peer.id);
      }}
      className={cn(
        'absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg transition hover:bg-panel3',
        favorite
          ? 'text-amber-300 opacity-100'
          : 'text-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
      )}
      title={favorite ? 'Убрать из избранного' : 'В избранное'}
      aria-label={favorite ? 'Убрать из избранного' : 'Добавить в избранное'}
    >
      <Star className={cn('h-3.5 w-3.5', favorite && 'fill-current')} />
    </button>
    </div>
  );
}

export function DmWorkspace({
  onOpenSettings,
  onOpenAdmin,
}: {
  onOpenSettings: () => void;
  onOpenAdmin: () => void;
}) {
  const me = useApp((state) => state.me);
  const users = useApp((state) => state.users);
  const conversations = useApp((state) => state.dmConversations);
  const dmPeer = useApp((state) => state.dmPeer);
  const dmUnread = useApp((state) => state.dmUnread);
  const [query, setQuery] = useState('');
  const [newDmOpen, setNewDmOpen] = useState(false);

  // Экран открывается заново — сбрасываем строку поиска.
  useEffect(() => {
    return () => setQuery('');
  }, []);

  const onlineIds = useMemo(() => new Set(users.map((user) => user.id)), [users]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return conversations;
    return conversations.filter(
      (conversation) =>
        conversation.peer.displayName.toLowerCase().includes(needle) ||
        conversation.peer.label?.toLowerCase().includes(needle) ||
        conversation.last?.text.toLowerCase().includes(needle),
    );
  }, [conversations, query]);

  return (
    <div className="flex min-h-0 flex-1 bg-bg">
      <aside
        className={cn(
          'min-h-0 flex-col border-r border-line bg-panel/40 md:flex md:w-[336px] md:shrink-0',
          dmPeer ? 'hidden md:flex' : 'flex w-full flex-1',
        )}
      >
        <header className="flex h-16 shrink-0 items-center gap-2 border-b border-line px-3">
          <button
            type="button"
            className="icon-btn md:hidden"
            onClick={closeDmScreen}
            aria-label="Назад к каналам"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold text-slate-100">Личные чаты</h1>
            <p className="truncate text-[11px] text-muted">Только вы и собеседник</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setNewDmOpen(true)}
            title="Новый чат"
            aria-label="Новый чат"
          >
            <SquarePen className="h-4 w-4" />
          </button>
        </header>

        <div className="shrink-0 px-3 pt-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              className="input h-9 rounded-xl pl-9 text-xs"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Поиск по чатам"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {filtered.map((conversation) => {
            const unread =
              dmUnread[conversation.peer.id] ?? conversation.unread ?? 0;
            return (
              <ConversationRow
                key={conversation.peer.id}
                conversation={conversation}
                active={dmPeer?.id === conversation.peer.id}
                unread={unread}
                online={onlineIds.has(conversation.peer.id)}
                meId={me?.id}
              />
            );
          })}

          {filtered.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-panel2">
                <MessageCircle className="h-5 w-5 text-muted" />
              </div>
              <p className="text-xs leading-relaxed text-muted">
                {query.trim()
                  ? 'Ничего не нашли'
                  : 'Личных чатов пока нет. Начните переписку с любым участником сервера.'}
              </p>
              {!query.trim() && (
                <button
                  type="button"
                  className="btn-primary h-8 gap-1.5 px-3 text-xs"
                  onClick={() => setNewDmOpen(true)}
                >
                  <SquarePen className="h-3.5 w-3.5" />
                  Новый чат
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      <section
        className={cn(
          'relative min-h-0 min-w-0 flex-1 flex-col md:flex',
          dmPeer ? 'flex' : 'hidden',
        )}
      >
        {dmPeer ? (
          <DirectChat
            key={dmPeer.id}
            peer={dmPeer}
            onOpenSettings={onOpenSettings}
            onOpenAdmin={onOpenAdmin}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted">
            <div className="absolute right-3 top-3 z-30 hidden md:block">
              <TopBarActions onOpenSettings={onOpenSettings} onOpenAdmin={onOpenAdmin} />
            </div>
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-panel2">
              <MessageCircle className="h-6 w-6" />
            </div>
            <p className="text-sm font-medium text-slate-300">Выберите чат</p>
            <p className="max-w-[260px] text-xs leading-relaxed">
              Или нажмите на значок карандаша, чтобы написать новому собеседнику.
            </p>
          </div>
        )}
      </section>

      <NewDmDialog open={newDmOpen} onClose={() => setNewDmOpen(false)} />
    </div>
  );
}
