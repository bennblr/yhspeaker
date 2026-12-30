import { createContext, useContext, useMemo, useState, type DragEvent } from 'react';
import {
  Briefcase,
  ChevronRight,
  GripVertical,
  Hash,
  HeadphoneOff,
  Headphones,
  Lock,
  MessageCircle,
  MicOff,
  MonitorUp,
  Plus,
  Radio,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  AtSign,
  Search,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { activeStatus, hasPermission, type Channel, type OnlineUser } from '@tsds/shared';
import { Avatar } from './Avatar';
import { LabelBadge } from './LabelBadge';
import { StatusEmoji } from './StatusBadge';
import { OnlineModal } from './OnlineModal';
import { UserBar } from './UserBar';
import { UserMenu } from './UserMenu';
import { useApp } from '../lib/store';
import { cn, serverLabel } from '../lib/utils';
import {
  canDragUser,
  joinVoice,
  moveUserToChannel,
  openDmScreen,
  selectChannel,
} from '../lib/actions';
import { primaryRole, roleLabel } from '../lib/roles';
import { statusLabel } from '../lib/status';
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, clampSidebarWidth } from '../lib/sidebarPrefs';

interface DragState {
  user: OnlineUser | null;
  overChannelId: string | null;
  start: (event: DragEvent, user: OnlineUser) => void;
  end: () => void;
  setOver: (channelId: string | null) => void;
}

const DragContext = createContext<DragState | null>(null);

interface ChannelDragState {
  activeId: string | null;
  overId: string | null;
  after: boolean;
  start: (event: DragEvent<HTMLElement>, channel: Channel) => void;
  end: () => void;
  over: (event: DragEvent<HTMLElement>, channel: Channel) => void;
  leave: (event: DragEvent<HTMLElement>) => void;
  drop: (event: DragEvent<HTMLElement>, channel: Channel) => boolean;
}

const CHANNEL_DRAG_TYPE = 'application/x-tsds-channel';

function ParticipantRow({ user, speaking }: { user: OnlineUser; speaking: boolean }) {
  const me = useApp((state) => state.me);
  const roles = useApp((state) => state.roles);
  const localMuted = useApp((state) => state.localMuted.includes(user.id));
  const volume = useApp((state) => state.userVolumes[user.id] ?? 1);
  const toggleLocalMute = useApp((state) => state.toggleLocalMute);
  const primary = user.role === 'member' ? primaryRole(user, roles) : null;
  const status = activeStatus(user.status);
  const drag = useContext(DragContext);
  const draggable = drag !== null && canDragUser(user);
  const dragging = drag?.user?.sessionId === user.sessionId;
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const isSelf = me?.id === user.id;
  const canModerate = hasPermission(me, roles, 'moderate');

  return (
    <div
      draggable={draggable}
      onDragStart={draggable ? (event) => drag.start(event, user) : undefined}
      onDragEnd={draggable ? drag.end : undefined}
      className={cn(
        'flex items-center gap-2 rounded-md py-1 pl-[30px] pr-2 text-[12px] text-slate-400 transition hover:bg-white/[0.03]',
        draggable && 'cursor-grab active:cursor-grabbing',
        dragging && 'opacity-40',
      )}
      title={`${user.displayName}${status ? ` — ${statusLabel(status)}` : ''}${user.label ? ` (${user.label})` : ''} · ${roleLabel(user, roles)}${user.broadcasting ? ' — вещает' : ''}${draggable ? ' · перетащите в другой канал' : ''}`}
    >
      <Avatar id={user.id} name={user.displayName} size="xs" speaking={speaking} />
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          speaking && 'text-ok',
          localMuted && 'line-through opacity-60',
        )}
        style={!speaking && primary ? { color: primary.color } : undefined}
      >
        {user.displayName}
      </span>
      <StatusEmoji status={user.status} className="text-[11px]" />
      {!isSelf && (
        <>
          <button
            type="button"
            className={cn(
              'shrink-0 rounded p-0.5 text-muted opacity-60 transition hover:bg-white/[0.06] hover:text-slate-200 hover:opacity-100',
              localMuted && 'text-danger opacity-100',
            )}
            title={localMuted ? 'Включить звук участника у себя' : 'Заглушить участника у себя'}
            onClick={() => toggleLocalMute(user.id)}
          >
            {localMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
          </button>
          <button
            type="button"
            className={cn(
              'shrink-0 rounded p-0.5 text-muted opacity-60 transition hover:bg-white/[0.06] hover:text-slate-200 hover:opacity-100',
              volume !== 1 && 'text-accent opacity-100',
            )}
            title="Громкость и действия"
            onClick={(event) => setMenuAnchor(event.currentTarget)}
          >
            <SlidersHorizontal className="h-3 w-3" />
          </button>
        </>
      )}
      <LabelBadge label={user.label} />
      {user.role === 'admin' && (
        <span title="Администратор" className="shrink-0">
          <Shield className="h-3 w-3 text-accent" />
        </span>
      )}
      {user.role === 'moderator' && (
        <span title="Модератор" className="shrink-0">
          <ShieldCheck className="h-3 w-3 text-ok" />
        </span>
      )}
      {primary && (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: primary.color }}
        />
      )}
      <span className="flex items-center gap-1">
        {volume !== 1 && (
          <span
            className="text-[9px] font-semibold text-accent"
            title={`Ваша громкость: ${Math.round(volume * 100)}%`}
          >
            {Math.round(volume * 100)}%
          </span>
        )}
        {user.broadcasting && <Radio className="h-3 w-3 text-ok" />}
        {user.screenSharing && <MonitorUp className="h-3 w-3 text-accent" />}
        {user.audioSharing && (
          <span title="Транслирует звук приложения">
            <Volume2 className="h-3 w-3 text-accent" />
          </span>
        )}
        {user.deafened && <HeadphoneOff className="h-3 w-3 text-danger/80" />}
        {(user.muted || user.serverMuted) && (
          <MicOff className={cn('h-3 w-3', user.serverMuted ? 'text-danger' : 'text-muted')} />
        )}
      </span>
      {menuAnchor && (
        <UserMenu
          user={user}
          anchor={menuAnchor}
          canModerate={canModerate}
          onClose={() => setMenuAnchor(null)}
        />
      )}
    </div>
  );
}

function CompactParticipants({ users, speaking }: { users: OnlineUser[]; speaking: Set<string> }) {
  const me = useApp((state) => state.me);
  const roles = useApp((state) => state.roles);
  const localMutedIds = useApp((state) => state.localMuted);
  const userVolumes = useApp((state) => state.userVolumes);
  const toggleLocalMute = useApp((state) => state.toggleLocalMute);
  const drag = useContext(DragContext);
  const [menu, setMenu] = useState<{ user: OnlineUser; anchor: HTMLElement } | null>(null);
  const canModerate = hasPermission(me, roles, 'moderate');

  return (
    <div className="flex flex-wrap gap-1 px-2 pb-1.5 pt-0.5">
      {users.map((user) => {
        const primary = user.role === 'member' ? primaryRole(user, roles) : null;
        const status = activeStatus(user.status);
        const isSpeaking = speaking.has(user.sessionId);
        const localMuted = localMutedIds.includes(user.id);
        const volume = userVolumes[user.id] ?? 1;
        const draggable = drag !== null && canDragUser(user);
        const dragging = drag?.user?.sessionId === user.sessionId;
        return (
          <span
            key={user.sessionId}
            draggable={draggable}
            onDragStart={draggable ? (event) => drag.start(event, user) : undefined}
            onDragEnd={draggable ? drag.end : undefined}
            title={`${user.displayName}${status ? ` — ${statusLabel(status)}` : ''}${user.label ? ` (${user.label})` : ''} · ${roleLabel(user, roles)}${user.broadcasting ? ' — вещает' : ''}`}
            className={cn(
              'flex min-w-0 max-w-full items-center gap-1 rounded-md bg-panel2/70 py-0.5 pl-0.5 pr-1.5 text-[11px] text-slate-300',
              draggable && 'cursor-grab active:cursor-grabbing',
              dragging && 'opacity-40',
            )}
          >
            <Avatar id={user.id} name={user.displayName} size="xs" speaking={isSpeaking} />
            <span
              className={cn(
                'max-w-[120px] truncate',
                isSpeaking && 'text-ok',
                localMuted && 'line-through opacity-60',
              )}
              style={!isSpeaking && primary ? { color: primary.color } : undefined}
            >
              {user.displayName}
            </span>
            <StatusEmoji status={user.status} className="text-[11px]" />
            {me?.id !== user.id && (
              <>
                <button
                  type="button"
                  className={cn(
                    'shrink-0 rounded p-0.5 text-muted transition hover:bg-white/[0.06] hover:text-slate-200',
                    localMuted && 'text-danger',
                  )}
                  title={localMuted ? 'Включить звук участника у себя' : 'Заглушить участника у себя'}
                  onClick={() => toggleLocalMute(user.id)}
                >
                  {localMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                </button>
                <button
                  type="button"
                  className={cn(
                    'shrink-0 rounded p-0.5 text-muted transition hover:bg-white/[0.06] hover:text-slate-200',
                    volume !== 1 && 'text-accent',
                  )}
                  title="Громкость и действия"
                  onClick={(event) => setMenu({ user, anchor: event.currentTarget })}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                </button>
              </>
            )}
            <LabelBadge label={user.label} />
            {volume !== 1 && (
              <span
                className="shrink-0 text-[9px] font-semibold text-accent"
                title={`Ваша громкость: ${Math.round(volume * 100)}%`}
              >
                {Math.round(volume * 100)}%
              </span>
            )}
            {user.broadcasting && <Radio className="h-3 w-3 shrink-0 text-ok" />}
            {user.screenSharing && <MonitorUp className="h-3 w-3 shrink-0 text-accent" />}
            {user.audioSharing && (
              <span title="Транслирует звук приложения">
                <Volume2 className="h-3 w-3 shrink-0 text-accent" />
              </span>
            )}
            {user.deafened && <HeadphoneOff className="h-3 w-3 shrink-0 text-danger/80" />}
            {(user.muted || user.serverMuted) && (
              <MicOff
                className={cn('h-3 w-3 shrink-0', user.serverMuted ? 'text-danger' : 'text-muted')}
              />
            )}
          </span>
        );
      })}
      {menu && (
        <UserMenu
          user={menu.user}
          anchor={menu.anchor}
          canModerate={canModerate}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

function ChannelRow({
  channel,
  users,
  speaking,
  unread,
  mentions,
  messageCount,
  connected,
  active,
  channelDrag,
  onClick,
  workChat = false,
}: {
  channel: Channel;
  users: OnlineUser[];
  speaking: Set<string>;
  unread: number;
  mentions: number;
  messageCount: number;
  connected: boolean;
  active: boolean;
  channelDrag: ChannelDragState;
  onClick: () => void;
  workChat?: boolean;
}) {
  const Icon = channel.private ? Lock : channel.type === 'voice' ? Volume2 : Hash;
  const conferenceChat = workChat && channel.type === 'text';
  const drag = useContext(DragContext);
  const acceptsDrop = Boolean(
    drag?.user && channel.type === 'voice' && drag.user.channelId !== channel.id,
  );
  const dropActive = acceptsDrop && drag?.overChannelId === channel.id;
  const dragging = channelDrag.activeId === channel.id;
  const dropBefore = channelDrag.overId === channel.id && !channelDrag.after;
  const dropAfter = channelDrag.overId === channel.id && channelDrag.after;

  return (
    <div
      className={cn(dragging && 'opacity-40')}
      onDragOver={(event) => {
        if (channelDrag.activeId) {
          channelDrag.over(event, channel);
          return;
        }
        if (!acceptsDrop) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        drag?.setOver(channel.id);
      }}
      onDragLeave={(event) => {
        if (channelDrag.activeId) channelDrag.leave(event);
        else if (acceptsDrop) drag?.setOver(null);
      }}
      onDrop={(event) => {
        if (channelDrag.activeId && channelDrag.drop(event, channel)) return;
        if (!acceptsDrop) return;
        event.preventDefault();
        drag?.setOver(null);
        if (drag?.user) moveUserToChannel(drag.user, channel);
        drag?.end();
      }}
    >
      <div className="relative">
        {dropBefore && (
          <span className="pointer-events-none absolute inset-x-1 top-0 z-10 h-0.5 rounded-full bg-accent" />
        )}
        <button
          type="button"
          draggable
          onDragStart={(event) => channelDrag.start(event, channel)}
          onDragEnd={channelDrag.end}
          onClick={onClick}
          title={
            channel.private
              ? 'Закрытый канал · перетащите, чтобы изменить порядок'
              : 'Перетащите, чтобы изменить порядок'
          }
          className={cn(
            'sidebar-item group',
            active && 'sidebar-item-active',
            (channel.type === 'voice' || conferenceChat) && connected && 'text-slate-100',
            dropActive && 'bg-accent/15 ring-1 ring-inset ring-accent/60',
          )}
        >
          <GripVertical
            className="h-3 w-3 shrink-0 text-muted/35 transition group-hover:text-muted/80"
            aria-hidden
          />
          <Icon
            className={cn(
              'h-4 w-4 shrink-0',
              (channel.type === 'voice' || conferenceChat) && connected ? 'text-ok' : 'text-muted',
            )}
          />
          <span className="min-w-0 flex-1 truncate">{channel.name}</span>
          {channel.passwordProtected && (
            <span className="shrink-0 text-muted" title="Канал защищён паролем">
              <Lock className="h-3 w-3" />
            </span>
          )}
          {(channel.type === 'voice' || conferenceChat) && connected && (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ok" />
          )}
          {conferenceChat && users.length > 0 && (
            <span
              className="flex shrink-0 items-center gap-1 rounded-full bg-ok/15 px-1.5 py-0.5 text-[10px] font-semibold text-ok"
              title={`Конференция: участников ${users.length}`}
            >
              <Headphones className="h-3 w-3" />
              {users.length}
            </span>
          )}
          {channel.type === 'voice' && (
            <span
              className="shrink-0 text-[10px] font-semibold text-muted"
              title={`Участников: ${users.length}`}
            >
              {users.length}
            </span>
          )}
          {channel.type === 'text' && (!conferenceChat || users.length === 0) && (
            <span
              className="shrink-0 text-[10px] font-semibold text-muted/80"
              title={`Сообщений: ${messageCount}`}
            >
              {messageCount > 999 ? '999+' : messageCount}
            </span>
          )}
          {mentions > 0 && (
            <span
              className="shrink-0 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300"
              title={`Упоминаний: ${mentions}`}
            >
              @{mentions > 9 ? '9+' : mentions}
            </span>
          )}
          {channel.type === 'text' && unread > 0 && (
            <span className="shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
          {channel.type === 'voice' && !connected && users.length > 0 && (
            <span className="hidden items-center gap-1 text-[10px] text-muted group-hover:flex">
              войти
            </span>
          )}
        </button>
        {dropAfter && (
          <span className="pointer-events-none absolute inset-x-1 bottom-0 z-10 h-0.5 rounded-full bg-accent" />
        )}
      </div>
      {channel.type === 'voice' && users.length > 0 && (
        <>
          <div className="mb-1 hidden space-y-0.5 md:block">
            {users.map((user) => (
              <ParticipantRow
                key={user.sessionId}
                user={user}
                speaking={speaking.has(user.sessionId)}
              />
            ))}
          </div>
          <div className="md:hidden">
            <CompactParticipants users={users} speaking={speaking} />
          </div>
        </>
      )}
    </div>
  );
}

function SectionTitle({
  children,
  collapsed,
  onToggle,
  onAdd,
  addTitle = 'Создать канал',
}: {
  children: string;
  collapsed: boolean;
  onToggle: () => void;
  onAdd?: () => void;
  addTitle?: string;
}) {
  return (
    <div className="flex items-center justify-between px-2 pb-1 pt-3">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        title={collapsed ? 'Развернуть раздел' : 'Свернуть раздел'}
        className="group/section flex min-w-0 items-center gap-1 rounded px-0.5 py-0.5"
      >
        <ChevronRight
          className={cn(
            'h-3 w-3 shrink-0 text-muted/70 transition-transform group-hover/section:text-slate-200',
            !collapsed && 'rotate-90',
          )}
        />
        <span className="truncate text-[10px] font-bold uppercase tracking-[0.16em] text-muted/80 transition group-hover/section:text-slate-200">
          {children}
        </span>
      </button>
      {onAdd && (
        <button
          type="button"
          onClick={onAdd}
          className="rounded p-1 text-muted transition hover:bg-panel3 hover:text-slate-100"
          title={addTitle}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function Sidebar({
  onOpenSettings,
  onOpenAdmin,
  onOpenSearch,
  onOpenMentions,
  onNavigate,
}: {
  onOpenSettings: () => void;
  onOpenAdmin: () => void;
  onOpenSearch: () => void;
  onOpenMentions: () => void;
  onNavigate?: () => void;
}) {
  const me = useApp((state) => state.me);
  const roles = useApp((state) => state.roles);
  const users = useApp((state) => state.users);
  const channels = useApp((state) => state.channels);
  const config = useApp((state) => state.config);
  const serverName = useApp((state) => state.serverName);
  const serverKind = useApp((state) => state.serverKind);
  const activeChannelId = useApp((state) => state.activeChannelId);
  const unread = useApp((state) => state.unread);
  const mentionUnread = useApp((state) => state.mentionUnread);
  const sidebarWidth = useApp((state) => state.sidebarWidth);
  const setSidebarWidth = useApp((state) => state.setSidebarWidth);
  const messageCounts = useApp((state) => state.messageCounts);
  const sidebarCollapsed = useApp((state) => state.sidebarCollapsed);
  const channelOrder = useApp((state) => state.channelOrder);
  const dmOpen = useApp((state) => state.dmOpen);
  const dmUnread = useApp((state) => state.dmUnread);
  const dmUnreadTotal = Object.values(dmUnread).reduce((sum, value) => sum + value, 0);
  const speaking = useApp((state) => state.speaking);
  const voiceChannelId = useApp((state) => state.voice.channelId);
  const connection = useApp((state) => state.connection);
  const toggleSidebarSection = useApp((state) => state.toggleSidebarSection);
  const moveChannel = useApp((state) => state.moveChannel);

  const speakingSet = new Set(speaking);
  const orderedChannels = useMemo(() => {
    const rank = new Map(channelOrder.map((id, index) => [id, index]));
    return [...channels].sort((a, b) => {
      const left = rank.get(a.id);
      const right = rank.get(b.id);
      if (left === undefined && right === undefined) return 0;
      if (left === undefined) return 1;
      if (right === undefined) return -1;
      return left - right;
    });
  }, [channels, channelOrder]);
  const isWorkServer = serverKind === 'work';
  const voiceChannels = orderedChannels.filter((channel) => channel.type === 'voice');
  const textChannels = orderedChannels.filter((channel) => channel.type === 'text');
  const canManageChannels = hasPermission(me, roles, 'channels');

  const [dragUser, setDragUser] = useState<OnlineUser | null>(null);
  const [overChannelId, setOverChannelId] = useState<string | null>(null);
  const [onlineOpen, setOnlineOpen] = useState(false);
  const [dragChannel, setDragChannel] = useState<{ id: string; type: Channel['type'] } | null>(
    null,
  );
  const [channelDrop, setChannelDrop] = useState<{ id: string; after: boolean } | null>(null);
  const [resizeWidth, setResizeWidth] = useState<number | null>(null);
  const mentionsTotal = Object.values(mentionUnread).reduce((sum, value) => sum + value, 0);
  const currentWidth = resizeWidth ?? sidebarWidth;
  const dragState = useMemo<DragState>(
    () => ({
      user: dragUser,
      overChannelId,
      start: (event, user) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', user.id);
        setDragUser(user);
        setOverChannelId(null);
      },
      end: () => {
        setDragUser(null);
        setOverChannelId(null);
      },
      setOver: setOverChannelId,
    }),
    [dragUser, overChannelId],
  );
  const channelDrag = useMemo<ChannelDragState>(
    () => ({
      activeId: dragChannel?.id ?? null,
      overId: channelDrop?.id ?? null,
      after: channelDrop?.after ?? false,
      start: (event, channel) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(CHANNEL_DRAG_TYPE, channel.id);
        setDragChannel({ id: channel.id, type: channel.type });
        setChannelDrop(null);
      },
      end: () => {
        setDragChannel(null);
        setChannelDrop(null);
      },
      over: (event, channel) => {
        if (!dragChannel || dragChannel.id === channel.id || dragChannel.type !== channel.type) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const rect = event.currentTarget.getBoundingClientRect();
        const after = event.clientY > rect.top + rect.height / 2;
        setChannelDrop((prev) =>
          prev?.id === channel.id && prev.after === after ? prev : { id: channel.id, after },
        );
      },
      leave: (event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setChannelDrop(null);
      },
      drop: (event, channel) => {
        if (!dragChannel || dragChannel.id === channel.id || dragChannel.type !== channel.type) {
          return false;
        }
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        const after = event.clientY > rect.top + rect.height / 2;
        moveChannel(dragChannel.id, channel.id, after);
        setDragChannel(null);
        setChannelDrop(null);
        return true;
      },
    }),
    [dragChannel, channelDrop, moveChannel],
  );

  function startResize(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const body = document.body;
    const previousCursor = body.style.cursor;
    const previousSelect = body.style.userSelect;
    body.style.cursor = 'col-resize';
    body.style.userSelect = 'none';
    const nextWidth = (clientX: number) => clampSidebarWidth(startWidth + clientX - startX);
    const move = (moveEvent: PointerEvent) => setResizeWidth(nextWidth(moveEvent.clientX));
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancel);
      body.style.cursor = previousCursor;
      body.style.userSelect = previousSelect;
    };
    const finish = (upEvent: PointerEvent) => {
      cleanup();
      setResizeWidth(null);
      setSidebarWidth(nextWidth(upEvent.clientX));
    };
    const cancel = () => {
      cleanup();
      setResizeWidth(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
  }

  function handleChannel(channel: Channel) {
    if (!isWorkServer && channel.type === 'voice' && voiceChannelId !== channel.id) {
      void joinVoice(channel.id);
    } else {
      selectChannel(channel.id);
    }
    onNavigate?.();
  }

  return (
    <aside
      className={cn(
        'relative flex shrink-0 flex-col border-r border-line bg-panel',
        resizeWidth !== null && 'select-none',
      )}
      style={{ width: currentWidth, maxWidth: 'calc(100vw - 68px)' }}
    >
      <div className="flex h-16 items-center gap-3 border-b border-line px-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-accent2 shadow-glow">
          <Radio className="h-5 w-5 text-white" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-bold tracking-wide text-white">
              {serverName ?? serverLabel(config?.serverName)}
            </span>
            {isWorkServer && (
              <span title="Рабочий сервер" className="shrink-0 text-muted">
                <Briefcase className="h-3.5 w-3.5" />
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setOnlineOpen(true)}
            disabled={connection !== 'online'}
            title={connection === 'online' ? 'Показать, кто в сети' : undefined}
            className={cn(
              'flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-muted transition',
              connection === 'online' && 'hover:text-slate-100',
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                connection === 'online'
                  ? 'bg-ok'
                  : connection === 'connecting'
                    ? 'bg-warn animate-pulse-soft'
                    : 'bg-danger',
              )}
            />
            {connection === 'online'
              ? `${users.length} в сети`
              : connection === 'connecting'
                ? 'подключение'
                : 'нет связи'}
          </button>
        </div>
        <button
          type="button"
          className="icon-btn h-8 w-8 shrink-0"
          onClick={() => setOnlineOpen(true)}
          disabled={connection !== 'online'}
          title="Кто в сети"
          aria-label="Кто в сети"
        >
          <Users className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-3">
        <button
          type="button"
          onClick={() => {
            onOpenSearch();
            onNavigate?.();
          }}
          className="sidebar-item mt-2 w-full"
          title="Поиск по каналам, людям и сообщениям (Ctrl+F)"
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">Поиск</span>
          <kbd className="hidden shrink-0 rounded border border-line bg-panel2 px-1.5 py-0.5 text-[9px] font-semibold text-muted sm:inline">
            Ctrl F
          </kbd>
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenMentions();
            onNavigate?.();
          }}
          className="sidebar-item mb-1 mt-0.5 w-full"
          title="Сообщения с упоминанием вас"
        >
          <AtSign className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">Упоминания</span>
          {mentionsTotal > 0 && (
            <span className="shrink-0 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold leading-none text-amber-300">
              {mentionsTotal > 99 ? '99+' : mentionsTotal}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            openDmScreen();
            onNavigate?.();
          }}
          className={cn(
            'sidebar-item mb-1 mt-0.5 w-full',
            dmOpen && 'sidebar-item-active',
          )}
          title="Личные чаты"
        >
          <MessageCircle className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">Личные чаты</span>
          {dmUnreadTotal > 0 && (
            <span className="shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
              {dmUnreadTotal > 99 ? '99+' : dmUnreadTotal}
            </span>
          )}
        </button>
        <DragContext.Provider value={dragState}>
        {!isWorkServer && (
          <>
            <SectionTitle
              collapsed={sidebarCollapsed.voice}
              onToggle={() => toggleSidebarSection('voice')}
              onAdd={canManageChannels ? onOpenAdmin : undefined}
            >
              Голосовые каналы
            </SectionTitle>
            {!sidebarCollapsed.voice && (
              <div className="space-y-0.5">
                {voiceChannels.map((channel) => {
                  const inChannel = users.filter((user) => user.channelId === channel.id);
                  return (
                    <ChannelRow
                      key={channel.id}
                      channel={channel}
                      users={inChannel}
                      speaking={speakingSet}
                      unread={0}
                      mentions={0}
                      messageCount={0}
                      connected={voiceChannelId === channel.id}
                      active={!dmOpen && activeChannelId === channel.id}
                      channelDrag={channelDrag}
                      onClick={() => handleChannel(channel)}
                    />
                  );
                })}
              </div>
            )}
          </>
        )}

        <SectionTitle
          collapsed={sidebarCollapsed.text}
          onToggle={() => toggleSidebarSection('text')}
          onAdd={canManageChannels ? onOpenAdmin : undefined}
        >
          {isWorkServer ? 'Чаты' : 'Текстовые каналы'}
        </SectionTitle>
        {!sidebarCollapsed.text && (
          <div className="space-y-0.5">
            {textChannels.map((channel) => {
              const inConference = isWorkServer
                ? users.filter((user) => user.channelId === channel.id)
                : [];
              return (
                <ChannelRow
                  key={channel.id}
                  channel={channel}
                  users={inConference}
                  speaking={speakingSet}
                  unread={unread[channel.id] ?? 0}
                  mentions={mentionUnread[channel.id] ?? 0}
                  messageCount={messageCounts[channel.id] ?? 0}
                  connected={isWorkServer && voiceChannelId === channel.id}
                  active={!dmOpen && activeChannelId === channel.id}
                  channelDrag={channelDrag}
                  onClick={() => handleChannel(channel)}
                  workChat={isWorkServer}
                />
              );
            })}
          </div>
        )}

        {(isWorkServer ? textChannels.length === 0 : channels.length === 0) && (
          <p className="px-2 py-6 text-center text-xs text-muted">
            {isWorkServer
              ? 'Чатов пока нет. Администратор может создать их в панели управления.'
              : 'Каналов пока нет. Администратор может создать их в панели управления.'}
          </p>
        )}
        </DragContext.Provider>
      </div>

      <UserBar onOpenSettings={onOpenSettings} onOpenAdmin={onOpenAdmin} />
      <OnlineModal
        open={onlineOpen}
        onClose={() => setOnlineOpen(false)}
        onNavigate={onNavigate}
      />
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Изменить ширину списка каналов"
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        aria-valuenow={Math.round(currentWidth)}
        tabIndex={0}
        onPointerDown={startResize}
        onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            setSidebarWidth(currentWidth - 16);
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            setSidebarWidth(currentWidth + 16);
          } else if (event.key === 'Home') {
            event.preventDefault();
            setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
          }
        }}
        title="Потяните, чтобы изменить ширину · двойной клик — вернуть по умолчанию"
        className={cn(
          'group absolute -right-[3px] top-0 bottom-0 z-20 hidden w-[6px] cursor-col-resize touch-none outline-none md:block',
          resizeWidth !== null && 'bg-accent/20',
        )}
      >
        <span className="pointer-events-none absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 bg-transparent transition group-hover:bg-accent/60 group-focus-visible:bg-accent/60" />
      </div>
    </aside>
  );
}
