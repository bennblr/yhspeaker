import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type ReactNode,
  type TouchEvent,
} from 'react';
import {
  AtSign,
  BellOff,
  Briefcase,
  CheckCheck,
  ChevronRight,
  ChevronsUp,
  CircleDot,
  FileText,
  FolderPlus,
  GripVertical,
  Hash,
  HeadphoneOff,
  Headphones,
  LayoutList,
  Lock,
  MessageCircle,
  MessageSquare,
  MicOff,
  MonitorUp,
  PanelLeftClose,
  Pencil,
  Plus,
  Radio,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  activeStatus,
  hasPermission,
  type Channel,
  type DmConversation,
  type DmParticipant,
  type OnlineUser,
} from '@tsds/shared';
import { Avatar } from './Avatar';
import { LabelBadge } from './LabelBadge';
import { StatusEmoji } from './StatusBadge';
import { OnlineModal } from './OnlineModal';
import { Modal } from './Modal';
import { SidebarVoiceBar } from './SidebarVoiceBar';
import { UserMenu } from './UserMenu';
import { ChannelContextMenu } from './ChannelContextMenu';
import { ChannelSettingsModal } from './ChannelSettingsModal';
import { useApp } from '../lib/store';
import { cn, serverLabel } from '../lib/utils';
import {
  canDragUser,
  joinVoice,
  markAllRead,
  moveUserToChannel,
  openDirectChat,
  openDmScreen,
  selectChannel,
  toast,
} from '../lib/actions';
import { primaryRole, roleLabel } from '../lib/roles';
import { statusLabel } from '../lib/status';
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
} from '../lib/sidebarPrefs';
import {
  getDraftsSnapshot,
  removeDraft,
  subscribeDrafts,
  type DraftEntry,
} from '../lib/drafts';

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
      <StatusEmoji status={user.status} className="text-[12px]" />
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
        {user.deafened && (
          <span title="Наушники выключены">
            <HeadphoneOff className="h-3 w-3 text-danger" />
          </span>
        )}
        {(user.muted || user.serverMuted) && (
          <span title={user.serverMuted ? 'Микрофон отключён администратором' : 'Микрофон выключен'}>
            <MicOff className="h-3 w-3 text-danger" />
          </span>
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
            <StatusEmoji status={user.status} className="text-[12px]" />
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
            {user.deafened && (
              <span title="Наушники выключены">
                <HeadphoneOff className="h-3 w-3 shrink-0 text-danger" />
              </span>
            )}
            {(user.muted || user.serverMuted) && (
              <span title={user.serverMuted ? 'Микрофон отключён администратором' : 'Микрофон выключен'}>
                <MicOff className="h-3 w-3 shrink-0 text-danger" />
              </span>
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
  rowDrag,
  favorite,
  muted,
  onClick,
  onOpenSettings,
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
  rowDrag?: ChannelDragState;
  favorite: boolean;
  muted: boolean;
  onClick: () => void;
  onOpenSettings: (channel: Channel) => void;
  workChat?: boolean;
}) {
  const Icon = channel.private ? Lock : channel.type === 'voice' ? Volume2 : Hash;
  const conferenceChat = workChat && channel.type === 'text';
  const drag = useContext(DragContext);
  const toggleFavoriteChannel = useApp((state) => state.toggleFavoriteChannel);
  const toggleMuteChannel = useApp((state) => state.toggleMuteChannel);
  const activeDrag = rowDrag ?? channelDrag;
  const acceptsDrop = Boolean(
    drag?.user && channel.type === 'voice' && drag.user.channelId !== channel.id,
  );
  const dropActive = acceptsDrop && drag?.overChannelId === channel.id;
  const dragging = activeDrag.activeId === channel.id;
  const dropBefore = activeDrag.overId === channel.id && !activeDrag.after;
  const dropAfter = activeDrag.overId === channel.id && activeDrag.after;

  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const suppressTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
      if (suppressTimer.current) window.clearTimeout(suppressTimer.current);
    },
    [],
  );

  function suppressNextClick(): void {
    suppressClick.current = true;
    if (suppressTimer.current) window.clearTimeout(suppressTimer.current);
    suppressTimer.current = window.setTimeout(() => {
      suppressClick.current = false;
    }, 450);
  }

  function clearLongPress(): void {
    if (longPressTimer.current) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  function handleTouchStart(event: TouchEvent<HTMLDivElement>): void {
    const touch = event.touches[0];
    if (!touch) return;
    touchStart.current = { x: touch.clientX, y: touch.clientY };
    suppressClick.current = false;
    clearLongPress();
    longPressTimer.current = window.setTimeout(() => {
      longPressTimer.current = null;
      suppressNextClick();
      setMenuPos({ x: touch.clientX, y: touch.clientY });
    }, 520);
  }

  function handleTouchMove(event: TouchEvent<HTMLDivElement>): void {
    const touch = event.touches[0];
    const start = touchStart.current;
    if (!touch || !start) return;
    if (Math.abs(touch.clientX - start.x) > 12 || Math.abs(touch.clientY - start.y) > 12) {
      clearLongPress();
    }
  }

  function handleTouchEnd(event: TouchEvent<HTMLDivElement>): void {
    clearLongPress();
    const start = touchStart.current;
    touchStart.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      suppressNextClick();
      if (dx < 0) {
        toggleFavoriteChannel(channel.id);
        toast(
          'info',
          favorite ? 'Канал убран из избранного' : 'Канал добавлен в избранное',
        );
      } else {
        toggleMuteChannel(channel.id);
        toast(
          'info',
          muted ? 'Уведомления канала включены' : 'Уведомления канала отключены',
        );
      }
    }
  }

  return (
    <div
      className={cn(dragging && 'opacity-40', muted && 'opacity-55')}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuPos({ x: event.clientX, y: event.clientY });
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        clearLongPress();
        touchStart.current = null;
      }}
      onDragOver={(event) => {
        if (activeDrag.activeId) {
          activeDrag.over(event, channel);
          return;
        }
        if (!acceptsDrop) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        drag?.setOver(channel.id);
      }}
      onDragLeave={(event) => {
        if (activeDrag.activeId) activeDrag.leave(event);
        else if (acceptsDrop) drag?.setOver(null);
      }}
      onDrop={(event) => {
        if (activeDrag.activeId && activeDrag.drop(event, channel)) {
          event.stopPropagation();
          return;
        }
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
          onDragStart={(event) => activeDrag.start(event, channel)}
          onDragEnd={activeDrag.end}
          onClick={() => {
            if (suppressClick.current) {
              suppressClick.current = false;
              return;
            }
            onClick();
          }}
          title={
            muted
              ? 'Уведомления отключены · ПКМ — меню канала'
              : channel.private
                ? 'Закрытый канал · перетащите, чтобы изменить порядок · ПКМ — меню'
                : 'Перетащите, чтобы изменить порядок · ПКМ — меню канала'
          }
          className={cn(
            'sidebar-item group group/item pr-6',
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
          {favorite && (
            <span title="В избранном" className="shrink-0">
              <Star className="h-3 w-3 fill-current text-amber-300" />
            </span>
          )}
          {muted && (
            <span title="Уведомления отключены" className="shrink-0 text-muted">
              <BellOff className="h-3 w-3" />
            </span>
          )}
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
          {!muted && mentions > 0 && (
            <span
              className="shrink-0 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300"
              title={`Упоминаний: ${mentions}`}
            >
              @{mentions > 9 ? '9+' : mentions}
            </span>
          )}
          {!muted && channel.type === 'text' && unread > 0 && (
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
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            setMenuPos({ x: rect.right - 220, y: rect.bottom + 4 });
          }}
          className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted opacity-0 transition hover:bg-panel2 hover:text-slate-100 group-hover/item:opacity-100 focus-visible:opacity-100 max-md:opacity-60"
          title="Действия с каналом"
          aria-label={`Действия с каналом ${channel.name}`}
        >
          <span className="text-base leading-none">⋯</span>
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
      {menuPos && (
        <ChannelContextMenu
          channel={channel}
          x={menuPos.x}
          y={menuPos.y}
          onClose={() => setMenuPos(null)}
          onOpenSettings={() => onOpenSettings(channel)}
        />
      )}
    </div>
  );
}

function SectionTitle({
  children,
  badge,
  badgeTone = 'muted',
  collapsed,
  onToggle,
  onOpen,
  openTitle = 'Открыть',
  onAdd,
  addTitle = 'Создать канал',
  onRename,
  onDelete,
}: {
  children: ReactNode;
  badge?: string | number;
  badgeTone?: 'muted' | 'accent';
  collapsed: boolean;
  onToggle: () => void;
  onOpen?: () => void;
  openTitle?: string;
  onAdd?: () => void;
  addTitle?: string;
  onRename?: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className="sidebar-section-title flex items-center justify-between px-2 pb-1 pt-3">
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
        {badge !== undefined && badge !== '' && badge !== 0 && (
          <span
            className={cn(
              'shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold leading-none',
              badgeTone === 'accent' ? 'bg-accent text-white' : 'bg-panel3 text-muted',
            )}
          >
            {badge}
          </span>
        )}
      </button>
      <div className="flex shrink-0 items-center gap-0.5">
        {onOpen && (
          <button
            type="button"
            onClick={onOpen}
            className="rounded p-1 text-muted transition hover:bg-panel3 hover:text-slate-100"
            title={openTitle}
            aria-label={openTitle}
          >
            <MessageCircle className="h-3.5 w-3.5" />
          </button>
        )}
        {onRename && (
          <button
            type="button"
            onClick={onRename}
            className="rounded p-1 text-muted transition hover:bg-panel3 hover:text-slate-100"
            title="Переименовать раздел"
          >
            <Pencil className="h-3 w-3" />
          </button>
        )}
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            className="rounded p-1 text-muted transition hover:bg-danger/15 hover:text-danger"
            title="Удалить раздел"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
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
    </div>
  );
}

function sameFilterIcon(filter: string): typeof AtSign {
  if (filter === 'unread') return CircleDot;
  if (filter === 'favorites') return Star;
  if (filter === 'mentions') return AtSign;
  return LayoutList;
}

export function Sidebar({
  onOpenAdmin,
  onOpenSearch,
  onOpenMentions,
  onOpenDiscussions,
  onHideSidebar,
  onNavigate,
}: {
  onOpenAdmin: () => void;
  onOpenSearch: () => void;
  onOpenMentions: () => void;
  onOpenDiscussions: () => void;
  onHideSidebar?: () => void;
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
  const dmPeer = useApp((state) => state.dmPeer);
  const dmConversations = useApp((state) => state.dmConversations);
  const dmUnread = useApp((state) => state.dmUnread);
  const dmUnreadTotal = Object.values(dmUnread).reduce((sum, value) => sum + value, 0);
  const speaking = useApp((state) => state.speaking);
  const voiceChannelId = useApp((state) => state.voice.channelId);
  const connection = useApp((state) => state.connection);
  const sidebarDensity = useApp((state) => state.sidebarDensity);
  const sidebarFilter = useApp((state) => state.sidebarFilter);
  const favoriteChannels = useApp((state) => state.favoriteChannels);
  const favoriteDms = useApp((state) => state.favoriteDms);
  const mutedChannels = useApp((state) => state.mutedChannels);
  const customSections = useApp((state) => state.customSections);
  const toggleSidebarSection = useApp((state) => state.toggleSidebarSection);
  const collapseAllSections = useApp((state) => state.collapseAllSections);
  const setSidebarFilter = useApp((state) => state.setSidebarFilter);
  const moveChannel = useApp((state) => state.moveChannel);
  const assignChannelToSection = useApp((state) => state.assignChannelToSection);
  const toggleFavoriteChannel = useApp((state) => state.toggleFavoriteChannel);
  const toggleFavoriteDm = useApp((state) => state.toggleFavoriteDm);
  const reorderFavorite = useApp((state) => state.reorderFavorite);
  const createSection = useApp((state) => state.createSection);
  const renameSection = useApp((state) => state.renameSection);
  const deleteSection = useApp((state) => state.deleteSection);

  const drafts = useSyncExternalStore(subscribeDrafts, getDraftsSnapshot);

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
  const canManageChannels = hasPermission(me, roles, 'channels');

  const [dragUser, setDragUser] = useState<OnlineUser | null>(null);
  const [overChannelId, setOverChannelId] = useState<string | null>(null);
  const [onlineOpen, setOnlineOpen] = useState(false);
  const [settingsChannel, setSettingsChannel] = useState<Channel | null>(null);
  const [sectionEditor, setSectionEditor] = useState<{ id: string | null } | null>(null);
  const [sectionName, setSectionName] = useState('');
  const [dragChannel, setDragChannel] = useState<{ id: string; type: Channel['type'] } | null>(
    null,
  );
  const [channelDrop, setChannelDrop] = useState<{ id: string; after: boolean } | null>(null);
  const [favDrag, setFavDrag] = useState<{ kind: 'channel' | 'dm'; id: string } | null>(null);
  const [favOver, setFavOver] = useState<{
    kind: 'channel' | 'dm';
    id: string;
    after: boolean;
  } | null>(null);
  const [resizeWidth, setResizeWidth] = useState<number | null>(null);

  const peerMap = useMemo(() => {
    const map = new Map<string, DmParticipant>();
    for (const conversation of dmConversations) map.set(conversation.peer.id, conversation.peer);
    for (const user of users) {
      if (!map.has(user.id)) {
        map.set(user.id, {
          id: user.id,
          displayName: user.displayName,
          label: user.label,
          status: user.status,
          role: user.role,
        });
      }
    }
    return map;
  }, [dmConversations, users]);

  function sectionOf(channelId: string): string | null {
    return customSections.find((section) => section.channelIds.includes(channelId))?.id ?? null;
  }

  const unreadChannels = orderedChannels.filter(
    (channel) =>
      channel.type === 'text' &&
      !mutedChannels.includes(channel.id) &&
      (unread[channel.id] ?? 0) > 0,
  );
  const unreadTotalFiltered = unreadChannels.reduce(
    (sum, channel) => sum + (unread[channel.id] ?? 0),
    0,
  );
  const mentionsTotal = Object.entries(mentionUnread).reduce(
    (sum, [channelId, value]) => (mutedChannels.includes(channelId) ? sum : sum + value),
    0,
  );
  const hasAnyUnread =
    Object.values(unread).some((value) => value > 0) ||
    Object.values(mentionUnread).some((value) => value > 0) ||
    dmUnreadTotal > 0;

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
        setFavDrag(null);
        setFavOver(null);
      },
      end: () => {
        setDragChannel(null);
        setChannelDrop(null);
      },
      over: (event, channel) => {
        if (!dragChannel || dragChannel.id === channel.id) return;
        const sourceSection = sectionOf(dragChannel.id);
        const targetSection = sectionOf(channel.id);
        if (
          sourceSection === null &&
          targetSection === null &&
          dragChannel.type !== channel.type
        ) {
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
        if (!dragChannel || dragChannel.id === channel.id) return false;
        const sourceSection = sectionOf(dragChannel.id);
        const targetSection = sectionOf(channel.id);
        if (
          sourceSection === null &&
          targetSection === null &&
          dragChannel.type !== channel.type
        ) {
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
    [dragChannel, channelDrop, moveChannel, customSections],
  );
  const favoriteChannelDrag = useMemo<ChannelDragState>(
    () => ({
      activeId: favDrag?.kind === 'channel' ? favDrag.id : null,
      overId: favOver?.kind === 'channel' ? favOver.id : null,
      after: favOver?.kind === 'channel' ? favOver.after : false,
      start: (event, channel) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(CHANNEL_DRAG_TYPE, channel.id);
        setFavDrag({ kind: 'channel', id: channel.id });
        setFavOver(null);
      },
      end: () => {
        setFavDrag(null);
        setFavOver(null);
      },
      over: (event, channel) => {
        if (favDrag?.kind !== 'channel' || favDrag.id === channel.id) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        const rect = event.currentTarget.getBoundingClientRect();
        const after = event.clientY > rect.top + rect.height / 2;
        setFavOver((prev) =>
          prev?.kind === 'channel' && prev.id === channel.id && prev.after === after
            ? prev
            : { kind: 'channel', id: channel.id, after },
        );
      },
      leave: (event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setFavOver((prev) => (prev?.kind === 'channel' ? null : prev));
      },
      drop: (event, channel) => {
        if (favDrag?.kind !== 'channel' || favDrag.id === channel.id) return false;
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        const after = event.clientY > rect.top + rect.height / 2;
        reorderFavorite('channel', favDrag.id, channel.id, after);
        setFavDrag(null);
        setFavOver(null);
        return true;
      },
    }),
    [favDrag, favOver, reorderFavorite],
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

  function matchesFilter(channel: Channel): boolean {
    if (sidebarFilter === 'all') return true;
    if (sidebarFilter === 'favorites') return favoriteChannels.includes(channel.id);
    if (sidebarFilter === 'unread') {
      return !mutedChannels.includes(channel.id) && (unread[channel.id] ?? 0) > 0;
    }
    if (sidebarFilter === 'mentions') {
      return !mutedChannels.includes(channel.id) && (mentionUnread[channel.id] ?? 0) > 0;
    }
    return true;
  }

  function hasUnreadMessages(channel: Channel): boolean {
    if (mutedChannels.includes(channel.id)) return false;
    return (unread[channel.id] ?? 0) > 0 || (mentionUnread[channel.id] ?? 0) > 0;
  }

  function dmUnreadCount(conversation: DmConversation): number {
    return dmUnread[conversation.peer.id] ?? conversation.unread ?? 0;
  }

  function renderChannelRow(channel: Channel, favoriteRow = false): ReactNode {
    const inChannel = users.filter((user) => user.channelId === channel.id);
    return (
      <ChannelRow
        key={channel.id}
        channel={channel}
        users={inChannel}
        speaking={speakingSet}
        unread={channel.type === 'text' ? (unread[channel.id] ?? 0) : 0}
        mentions={channel.type === 'text' ? (mentionUnread[channel.id] ?? 0) : 0}
        messageCount={messageCounts[channel.id] ?? 0}
        connected={
          isWorkServer ? voiceChannelId === channel.id : voiceChannelId === channel.id
        }
        active={!dmOpen && activeChannelId === channel.id}
        channelDrag={channelDrag}
        rowDrag={favoriteRow ? favoriteChannelDrag : undefined}
        favorite={favoriteChannels.includes(channel.id)}
        muted={mutedChannels.includes(channel.id)}
        onOpenSettings={(item) => setSettingsChannel(item)}
        onClick={() => handleChannel(channel)}
        workChat={isWorkServer}
      />
    );
  }

  function renderDmRow(conversation: DmConversation): ReactNode {
    const peer = conversation.peer;
    const live = users.find((user) => user.id === peer.id);
    const unreadCount = dmUnreadCount(conversation);
    const active = dmOpen && dmPeer?.id === peer.id;
    return (
      <button
        key={peer.id}
        type="button"
        onClick={() => {
          openDirectChat(peer);
          onNavigate?.();
        }}
        className={cn('sidebar-item w-full', active && 'sidebar-item-active')}
        title={`${peer.displayName} · личные сообщения`}
      >
        <Avatar id={peer.id} name={peer.displayName} size="xs" />
        <span className="min-w-0 flex-1 truncate">{peer.displayName}</span>
        <StatusEmoji status={live ? live.status : peer.status} className="text-[11px]" />
        <LabelBadge label={live?.label ?? peer.label} />
        {unreadCount > 0 && (
          <span className="shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>
    );
  }

  const favoriteChannelItems = favoriteChannels
    .map((id) => channels.find((channel) => channel.id === id))
    .filter((channel): channel is Channel => Boolean(channel));
  const favoriteDmItems = favoriteDms
    .map((id) => peerMap.get(id))
    .filter((peer): peer is DmParticipant => Boolean(peer));

  const defaultVoice = orderedChannels.filter(
    (channel) => channel.type === 'voice' && sectionOf(channel.id) === null,
  );
  const defaultText = orderedChannels.filter(
    (channel) => channel.type === 'text' && sectionOf(channel.id) === null,
  );
  const customSectionItems = customSections.map((section) => ({
    section,
    channels: section.channelIds
      .map((id) => channels.find((channel) => channel.id === id))
      .filter((channel): channel is Channel => Boolean(channel)),
  }));

  const filteredVoice = defaultVoice
    .filter((channel) => !(sidebarFilter === 'all' && favoriteChannels.includes(channel.id)))
    .filter(matchesFilter);
  const filteredText = defaultText
    .filter((channel) => !(sidebarFilter === 'all' && favoriteChannels.includes(channel.id)))
    .filter(matchesFilter);
  const unreadFilteredVoice = filteredVoice.filter(hasUnreadMessages);
  const unreadFilteredText = filteredText.filter(hasUnreadMessages);
  const dmCollapsed = sidebarCollapsed.dm !== false;
  const filteredDms = dmConversations.filter((conversation) => {
    if (sidebarFilter === 'all' || sidebarFilter === 'favorites') return true;
    if (sidebarFilter === 'unread' || sidebarFilter === 'mentions') {
      return dmUnreadCount(conversation) > 0;
    }
    return true;
  });
  const visibleDms = dmCollapsed
    ? filteredDms.filter((conversation) => dmUnreadCount(conversation) > 0)
    : filteredDms;
  const favoriteUnreadChannels = favoriteChannelItems.filter(hasUnreadMessages);
  const favoriteUnreadDms = favoriteDmItems.filter((peer) => (dmUnread[peer.id] ?? 0) > 0);
  const favoriteVisibleChannels = sidebarCollapsed.favorites
    ? favoriteUnreadChannels
    : favoriteChannelItems;
  const favoriteVisibleDms = sidebarCollapsed.favorites ? favoriteUnreadDms : favoriteDmItems;
  const showFavorites =
    sidebarFilter === 'favorites' ||
    (sidebarFilter === 'all' && (favoriteChannelItems.length > 0 || favoriteDmItems.length > 0));
  const showDrafts = sidebarFilter === 'all' && drafts.length > 0;
  const isFiltered = sidebarFilter !== 'all';

  function handleFavoritesDrop(event: DragEvent<HTMLDivElement>): void {
    if (event.defaultPrevented) return;
    if (!dragChannel) return;
    event.preventDefault();
    if (!favoriteChannels.includes(dragChannel.id)) {
      toggleFavoriteChannel(dragChannel.id);
    }
    setDragChannel(null);
    setChannelDrop(null);
  }

  function sectionDropHandlers(sectionId: string | null): {
    onDragOver: (event: DragEvent<HTMLDivElement>) => void;
    onDrop: (event: DragEvent<HTMLDivElement>) => void;
  } {
    return {
      onDragOver: (event) => {
        if (favDrag?.kind === 'channel') {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          return;
        }
        if (!dragChannel) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      },
      onDrop: (event) => {
        if (event.defaultPrevented) return;
        if (favDrag?.kind === 'channel') {
          event.preventDefault();
          const id = favDrag.id;
          setFavDrag(null);
          setFavOver(null);
          toggleFavoriteChannel(id);
          if (sectionId !== null) {
            const target = customSections.find((section) => section.id === sectionId);
            if (target && !target.channelIds.includes(id)) {
              assignChannelToSection(id, sectionId);
            }
          }
          return;
        }
        if (!dragChannel) return;
        event.preventDefault();
        const sourceSection = sectionOf(dragChannel.id);
        if (sectionId !== null) {
          const target = customSections.find((section) => section.id === sectionId);
          if (target && !target.channelIds.includes(dragChannel.id)) {
            assignChannelToSection(dragChannel.id, sectionId);
          }
        } else if (sourceSection !== null) {
          assignChannelToSection(dragChannel.id, null);
        }
        setDragChannel(null);
        setChannelDrop(null);
      },
    };
  }

  function openDraft(entry: DraftEntry): void {
    if (entry.kind === 'channel') {
      selectChannel(entry.targetId);
    } else {
      const peer =
        peerMap.get(entry.targetId) ??
        ({
          id: entry.targetId,
          displayName: 'Личный чат',
          role: 'member',
        } as DmParticipant);
      openDirectChat(peer);
    }
    onNavigate?.();
  }

  function openCreateSection(): void {
    setSectionName('');
    setSectionEditor({ id: null });
  }

  function openRenameSection(sectionId: string, currentName: string): void {
    setSectionName(currentName);
    setSectionEditor({ id: sectionId });
  }

  function closeSectionEditor(): void {
    setSectionEditor(null);
    setSectionName('');
  }

  function submitSection(): void {
    const trimmed = sectionName.trim();
    if (!trimmed || !sectionEditor) return;
    if (sectionEditor.id) {
      renameSection(sectionEditor.id, trimmed);
    } else {
      const id = createSection(trimmed);
      if (id) {
        setSidebarFilter('all');
        if (sidebarCollapsed[id]) toggleSidebarSection(id);
      }
    }
    closeSectionEditor();
  }

  function confirmDeleteSection(sectionId: string, name: string): void {
    if (
      window.confirm(
        `Удалить раздел «${name}»? Каналы вернутся в обычные разделы, настройки каналов сохранятся.`,
      )
    ) {
      deleteSection(sectionId);
    }
  }

  const filters: { id: typeof sidebarFilter; title: string }[] = [
    { id: 'all', title: 'Все каналы' },
    { id: 'unread', title: 'Непрочитанные' },
    { id: 'favorites', title: 'Избранное' },
    { id: 'mentions', title: 'Упоминания' },
  ];

  const noFilteredChannels =
    !showFavorites &&
    !showDrafts &&
    filteredVoice.length === 0 &&
    filteredText.length === 0 &&
    customSectionItems.every((item) => item.channels.filter(matchesFilter).length === 0);

  return (
    <aside
      className={cn(
        'relative flex flex-col border-r border-line bg-panel max-md:min-w-0 max-md:flex-1 md:shrink-0',
        sidebarDensity === 'compact' && 'sidebar-compact',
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
            <span className="truncate text-sm font-bold tracking-wide text-slate-100">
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
        {onHideSidebar && (
          <button
            type="button"
            className="icon-btn hidden h-8 w-8 shrink-0 md:inline-flex"
            onClick={onHideSidebar}
            title="Скрыть сайдбар"
            aria-label="Скрыть сайдбар"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
        {onNavigate && (
          <button
            type="button"
            className="icon-btn inline-flex h-8 w-8 shrink-0 md:hidden"
            onClick={onNavigate}
            title="Закрыть список каналов"
            aria-label="Закрыть список каналов"
          >
            <X className="h-4 w-4" />
          </button>
        )}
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
          className="sidebar-item mb-0.5 mt-0.5 w-full"
          title="Упоминания, реакции и ответы на ваши сообщения"
        >
          <AtSign className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">Активность</span>
          {mentionsTotal > 0 && (
            <span className="shrink-0 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold leading-none text-amber-300">
              {mentionsTotal > 99 ? '99+' : mentionsTotal}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenDiscussions();
            onNavigate?.();
          }}
          className="sidebar-item mb-1 mt-0.5 w-full"
          title="Обсуждения и ветки с ответами"
        >
          <MessageSquare className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">Обсуждения</span>
        </button>

        <div className="mt-1 flex items-center gap-1 px-0.5">
          {filters.map((filter) => {
            const Icon = sameFilterIcon(filter.id);
            const active = sidebarFilter === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                onClick={() => setSidebarFilter(filter.id)}
                title={filter.title}
                aria-pressed={active}
                className={cn(
                  'flex h-7 flex-1 items-center justify-center rounded-lg border transition',
                  active
                    ? 'border-accent/50 bg-accent/15 text-accent'
                    : 'border-line bg-panel/40 text-muted hover:bg-panel3 hover:text-slate-200',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            );
          })}
          <button
            type="button"
            onClick={markAllRead}
            disabled={!hasAnyUnread}
            title="Отметить всё прочитанным"
            aria-label="Отметить всё прочитанным"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-panel/40 text-muted transition hover:bg-panel3 hover:text-slate-200 disabled:opacity-35"
          >
            <CheckCheck className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={collapseAllSections}
            title="Свернуть или развернуть все разделы"
            aria-label="Свернуть или развернуть все разделы"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-panel/40 text-muted transition hover:bg-panel3 hover:text-slate-200"
          >
            <ChevronsUp className="h-3.5 w-3.5" />
          </button>
        </div>

        {unreadChannels.length > 2 && sidebarFilter !== 'unread' && (
          <button
            type="button"
            onClick={() => setSidebarFilter('unread')}
            className="sidebar-item mt-1.5 w-full border border-accent/25 bg-accent/[0.06] text-slate-200"
            title="Показать только непрочитанные каналы"
          >
            <CircleDot className="h-4 w-4 shrink-0 text-accent" />
            <span className="min-w-0 flex-1 truncate text-left">Непрочитанные</span>
            <span className="shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
              {unreadTotalFiltered > 99 ? '99+' : unreadTotalFiltered}
            </span>
          </button>
        )}

        <DragContext.Provider value={dragState}>
          {sidebarFilter !== 'favorites' && (
            <div
              onDragOver={(event) => {
                if (favDrag?.kind === 'dm') {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                }
              }}
              onDrop={(event) => {
                if (favDrag?.kind !== 'dm') return;
                event.preventDefault();
                const id = favDrag.id;
                setFavDrag(null);
                setFavOver(null);
                toggleFavoriteDm(id);
              }}
            >
              <SectionTitle
                collapsed={dmCollapsed}
                onToggle={() => toggleSidebarSection('dm')}
                badge={
                  dmUnreadTotal > 0 ? (dmUnreadTotal > 99 ? '99+' : dmUnreadTotal) : undefined
                }
                badgeTone="accent"
                onOpen={() => {
                  openDmScreen();
                  onNavigate?.();
                }}
                openTitle="Открыть личные чаты"
              >
                Личные чаты
              </SectionTitle>
              {visibleDms.length > 0 && (
                <div className="space-y-0.5">
                  {visibleDms.map((conversation) => renderDmRow(conversation))}
                </div>
              )}
              {!dmCollapsed && filteredDms.length === 0 && (
                <p className="px-2 py-2 text-[11px] text-muted">
                  {dmConversations.length === 0 ? 'Личных чатов пока нет' : 'Нет подходящих чатов'}
                </p>
              )}
            </div>
          )}

          {showFavorites && (
            <>
              <SectionTitle
                collapsed={Boolean(sidebarCollapsed.favorites)}
                onToggle={() => toggleSidebarSection('favorites')}
                badge={favoriteChannelItems.length + favoriteDmItems.length}
              >
                Избранное
              </SectionTitle>
              {(!sidebarCollapsed.favorites ||
                favoriteVisibleChannels.length > 0 ||
                favoriteVisibleDms.length > 0) && (
                <div
                  className="space-y-0.5 rounded-lg"
                  onDragOver={(event) => {
                    if (dragChannel) {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                    }
                  }}
                  onDrop={handleFavoritesDrop}
                >
                  {favoriteVisibleChannels.map((channel) => renderChannelRow(channel, true))}
                  {favoriteVisibleDms.map((peer) => {
                    const dragging = favDrag?.kind === 'dm' && favDrag.id === peer.id;
                    const dropBefore =
                      favOver?.kind === 'dm' &&
                      favOver.id === peer.id &&
                      favOver.after === false;
                    const dropAfter =
                      favOver?.kind === 'dm' && favOver.id === peer.id && favOver.after;
                    const active = dmOpen && dmPeer?.id === peer.id;
                    const peerUnread = dmUnread[peer.id] ?? 0;
                    const live = users.find((user) => user.id === peer.id);
                    return (
                      <div
                        key={peer.id}
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', peer.id);
                          setFavDrag({ kind: 'dm', id: peer.id });
                          setFavOver(null);
                        }}
                        onDragEnd={() => {
                          setFavDrag(null);
                          setFavOver(null);
                        }}
                        onDragOver={(event) => {
                          if (favDrag?.kind !== 'dm' || favDrag.id === peer.id) return;
                          event.preventDefault();
                          event.stopPropagation();
                          event.dataTransfer.dropEffect = 'move';
                          const rect = event.currentTarget.getBoundingClientRect();
                          const after = event.clientY > rect.top + rect.height / 2;
                          setFavOver((prev) =>
                            prev?.kind === 'dm' && prev.id === peer.id && prev.after === after
                              ? prev
                              : { kind: 'dm', id: peer.id, after },
                          );
                        }}
                        onDrop={(event) => {
                          if (favDrag?.kind !== 'dm' || favDrag.id === peer.id) return;
                          event.preventDefault();
                          event.stopPropagation();
                          const rect = event.currentTarget.getBoundingClientRect();
                          const after = event.clientY > rect.top + rect.height / 2;
                          reorderFavorite('dm', favDrag.id, peer.id, after);
                          setFavDrag(null);
                          setFavOver(null);
                        }}
                        className={cn('relative rounded-lg', dragging && 'opacity-40')}
                      >
                        {dropBefore && (
                          <span className="pointer-events-none absolute inset-x-1 top-0 z-10 h-0.5 rounded-full bg-accent" />
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            openDirectChat(peer);
                            onNavigate?.();
                          }}
                          className={cn(
                            'sidebar-item group pr-7',
                            active && 'sidebar-item-active',
                          )}
                          title={`${peer.displayName} · перетащите, чтобы изменить порядок`}
                        >
                          <GripVertical
                            className="h-3 w-3 shrink-0 text-muted/35 transition group-hover:text-muted/80"
                            aria-hidden
                          />
                          <Avatar id={peer.id} name={peer.displayName} size="xs" />
                          <span className="min-w-0 flex-1 truncate">{peer.displayName}</span>
                          <StatusEmoji
                            status={live ? live.status : peer.status}
                            className="text-[11px]"
                          />
                          <LabelBadge label={live?.label ?? peer.label} />
                          {peerUnread > 0 && (
                            <span className="shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">
                              {peerUnread > 99 ? '99+' : peerUnread}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleFavoriteDm(peer.id);
                          }}
                          className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-amber-300 transition hover:bg-panel2"
                          title="Убрать из избранного"
                          aria-label={`Убрать ${peer.displayName} из избранного`}
                        >
                          <Star className="h-3.5 w-3.5 fill-current" />
                        </button>
                        {dropAfter && (
                          <span className="pointer-events-none absolute inset-x-1 bottom-0 z-10 h-0.5 rounded-full bg-accent" />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {showDrafts && (
            <>
              <SectionTitle
                collapsed={Boolean(sidebarCollapsed.drafts)}
                onToggle={() => toggleSidebarSection('drafts')}
                badge={drafts.length}
              >
                Черновики
              </SectionTitle>
              {!sidebarCollapsed.drafts && (
                <div className="space-y-0.5">
                  {drafts.map((entry) => {
                    let label = 'Канал';
                    let Icon: typeof Hash = Hash;
                    if (entry.kind === 'channel') {
                      const channel = channels.find((item) => item.id === entry.targetId);
                      label = channel?.name ?? 'Канал';
                      Icon = channel?.private ? Lock : channel?.type === 'voice' ? Volume2 : Hash;
                    } else {
                      label = peerMap.get(entry.targetId)?.displayName ?? 'Личный чат';
                      Icon = MessageCircle;
                    }
                    const preview = entry.text.replace(/\s+/g, ' ').trim();
                    return (
                      <div
                        key={entry.key}
                        className="group relative"
                        draggable={false}
                        onDragStart={(event) => event.preventDefault()}
                      >
                        <button
                          type="button"
                          onClick={() => openDraft(entry)}
                          className="sidebar-item items-start pr-7"
                          title={`Открыть черновик · ${label}`}
                        >
                          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1 text-[12px] font-medium text-slate-200">
                              <Icon className="h-3 w-3 shrink-0 text-muted" />
                              <span className="truncate">{label}</span>
                            </span>
                            <span className="mt-0.5 line-clamp-2 block text-[11px] leading-snug text-muted">
                              {preview || 'Пустой черновик'}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            removeDraft(entry);
                          }}
                          className="absolute right-1 top-1.5 flex h-6 w-6 items-center justify-center rounded-md text-muted opacity-0 transition hover:bg-danger/15 hover:text-danger group-hover:opacity-100 focus-visible:opacity-100"
                          title="Удалить черновик"
                          aria-label={`Удалить черновик ${label}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {sidebarFilter === 'favorites' &&
            favoriteChannelItems.length === 0 &&
            favoriteDmItems.length === 0 && (
              <p className="px-2 py-8 text-center text-xs leading-relaxed text-muted">
                В избранном пока пусто. Нажмите ☆ в меню канала или на карточке личного чата,
                чтобы закрепить его здесь.
              </p>
            )}

          {sidebarFilter !== 'favorites' && !isWorkServer && (filteredVoice.length > 0 || (!isFiltered && defaultVoice.length === 0)) && (
            <div {...sectionDropHandlers(null)}>
              <SectionTitle
                collapsed={sidebarCollapsed.voice}
                onToggle={() => toggleSidebarSection('voice')}
                onAdd={canManageChannels ? onOpenAdmin : undefined}
              >
                Голосовые каналы
              </SectionTitle>
              {(!sidebarCollapsed.voice || unreadFilteredVoice.length > 0) && (
                <div className="space-y-0.5">
                  {(sidebarCollapsed.voice ? unreadFilteredVoice : filteredVoice).map((channel) =>
                    renderChannelRow(channel),
                  )}
                  {!sidebarCollapsed.voice && isFiltered && filteredVoice.length === 0 && (
                    <p className="px-2 py-2 text-[11px] text-muted">Нет подходящих каналов</p>
                  )}
                </div>
              )}
            </div>
          )}

          {sidebarFilter !== 'favorites' &&
            (isWorkServer || filteredText.length > 0 || (!isFiltered && defaultText.length === 0)) && (
              <div {...sectionDropHandlers(null)}>
                <SectionTitle
                  collapsed={sidebarCollapsed.text}
                  onToggle={() => toggleSidebarSection('text')}
                  onAdd={canManageChannels ? onOpenAdmin : undefined}
                >
                  {isWorkServer ? 'Чаты' : 'Текстовые каналы'}
                </SectionTitle>
                {(!sidebarCollapsed.text || unreadFilteredText.length > 0) && (
                  <div className="space-y-0.5">
                    {(sidebarCollapsed.text ? unreadFilteredText : filteredText).map((channel) =>
                      renderChannelRow(channel),
                    )}
                    {!sidebarCollapsed.text && isFiltered && filteredText.length === 0 && (
                      <p className="px-2 py-2 text-[11px] text-muted">Нет подходящих каналов</p>
                    )}
                  </div>
                )}
              </div>
            )}

          {sidebarFilter !== 'favorites' &&
            customSectionItems.map(({ section, channels: sectionChannels }) => {
              const regularChannels =
                sidebarFilter === 'all'
                  ? sectionChannels.filter((channel) => !favoriteChannels.includes(channel.id))
                  : sectionChannels;
              const filtered = regularChannels.filter(matchesFilter);
              if (!isFiltered && sectionChannels.length === 0) {
                // Пустой раздел всё равно показываем, чтобы в него можно было перетащить канал.
              } else if (filtered.length === 0) {
                return null;
              }
              const collapsed = Boolean(sidebarCollapsed[section.id]);
              const unread = filtered.filter(hasUnreadMessages);
              return (
                <div key={section.id} {...sectionDropHandlers(section.id)}>
                  <SectionTitle
                    collapsed={collapsed}
                    onToggle={() => toggleSidebarSection(section.id)}
                    badge={regularChannels.length}
                    onRename={() => openRenameSection(section.id, section.name)}
                    onDelete={() => confirmDeleteSection(section.id, section.name)}
                  >
                    {section.name}
                  </SectionTitle>
                  {(!collapsed || unread.length > 0) && (
                    <div className="space-y-0.5">
                      {(collapsed ? unread : filtered).map((channel) => renderChannelRow(channel))}
                      {!collapsed && filtered.length === 0 && (
                        <p className="rounded-lg border border-dashed border-line px-2 py-2 text-center text-[10px] leading-relaxed text-muted">
                          Перетащите сюда канал или выберите раздел в меню канала
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

          {sidebarFilter !== 'favorites' && noFilteredChannels && isFiltered && filteredDms.length === 0 && (
            <p className="px-2 py-8 text-center text-xs leading-relaxed text-muted">
              {sidebarFilter === 'unread'
                ? 'Нет непрочитанных каналов. Все сообщения прочитаны.'
                : 'Каналов с упоминаниями нет.'}
            </p>
          )}

          {sidebarFilter === 'all' &&
            (isWorkServer ? defaultText.length === 0 : channels.length === 0) &&
            customSections.length === 0 && (
              <p className="px-2 py-6 text-center text-xs text-muted">
                {isWorkServer
                  ? 'Чатов пока нет. Администратор может создать их в панели управления.'
                  : 'Каналов пока нет. Администратор может создать их в панели управления.'}
              </p>
            )}

          {sidebarFilter !== 'favorites' && (
            <button
              type="button"
              onClick={openCreateSection}
              className="sidebar-item mt-2 w-full border border-dashed border-line text-muted hover:border-accent/40 hover:text-slate-200"
              title="Создать свой раздел каналов"
            >
              <FolderPlus className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-left">Новый раздел</span>
            </button>
          )}
        </DragContext.Provider>
      </div>

      <Modal
        open={sectionEditor !== null}
        onClose={closeSectionEditor}
        title={sectionEditor?.id ? 'Переименовать раздел' : 'Новый раздел'}
        subtitle={
          sectionEditor?.id
            ? 'Введите новое название раздела каналов'
            : 'Раздел поможет собрать каналы в удобную группу'
        }
        width="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost h-9 px-4 text-xs" onClick={closeSectionEditor}>
              Отмена
            </button>
            <button
              type="button"
              className="btn-primary h-9 px-4 text-xs"
              onClick={submitSection}
              disabled={!sectionName.trim()}
            >
              {sectionEditor?.id ? 'Сохранить' : 'Создать раздел'}
            </button>
          </div>
        }
      >
        <label className="block">
          <span className="label">Название раздела</span>
          <input
            className="input"
            value={sectionName}
            onChange={(event) => setSectionName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                submitSection();
              }
            }}
            placeholder="Например, работа"
            maxLength={60}
            autoFocus
          />
        </label>
      </Modal>

      <SidebarVoiceBar />
      <OnlineModal
        open={onlineOpen}
        onClose={() => setOnlineOpen(false)}
        onNavigate={onNavigate}
      />
      {settingsChannel && (
        <ChannelSettingsModal
          channel={channels.find((channel) => channel.id === settingsChannel.id) ?? null}
          onClose={() => setSettingsChannel(null)}
        />
      )}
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
