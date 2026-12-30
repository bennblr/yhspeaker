import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  BellOff,
  CheckCheck,
  FolderInput,
  Link2,
  Lock,
  Mail,
  Pencil,
  Settings2,
  Star,
  StarOff,
  Trash2,
} from 'lucide-react';
import type { Channel } from '@tsds/shared';
import { useApp } from '../lib/store';
import { getSocket } from '../lib/socket';
import { useCan } from '../lib/roles';
import { selectChannel, toast } from '../lib/actions';
import { cn } from '../lib/utils';

interface MenuItemProps {
  icon: typeof Star;
  label: string;
  onSelect: () => void;
  danger?: boolean;
  active?: boolean;
}

function MenuItem({ icon: Icon, label, onSelect, danger, active }: MenuItemProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition',
        danger
          ? 'text-red-400 hover:bg-red-500/10'
          : active
            ? 'text-accent hover:bg-panel3'
            : 'text-slate-200 hover:bg-panel3',
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

export function ChannelContextMenu({
  channel,
  x,
  y,
  onClose,
  onOpenSettings,
}: {
  channel: Channel;
  x: number;
  y: number;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const favoriteChannels = useApp((state) => state.favoriteChannels);
  const mutedChannels = useApp((state) => state.mutedChannels);
  const customSections = useApp((state) => state.customSections);
  const toggleFavoriteChannel = useApp((state) => state.toggleFavoriteChannel);
  const toggleMuteChannel = useApp((state) => state.toggleMuteChannel);
  const markChannelRead = useApp((state) => state.markChannelRead);
  const markChannelUnread = useApp((state) => state.markChannelUnread);
  const assignChannelToSection = useApp((state) => state.assignChannelToSection);
  const canManage = useCan('channels');

  const menuWidth = 232;
  const menuHeight = Math.min(470, window.innerHeight - 16);
  const left = Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - menuHeight - 8));

  useEffect(() => {
    const close = () => onClose();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-channel-context-menu]')) return;
      onClose();
    };
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [onClose]);

  const isFavorite = favoriteChannels.includes(channel.id);
  const isMuted = mutedChannels.includes(channel.id);
  const currentSection = customSections.find((section) => section.channelIds.includes(channel.id));

  function renameChannel(): void {
    if (!canManage) return;
    const next = window.prompt('Новое название канала', channel.name);
    onClose();
    const trimmed = next?.trim();
    if (!trimmed || trimmed === channel.name) return;
    if (trimmed.length > 60) {
      toast('error', 'Название канала слишком длинное');
      return;
    }
    const socket = getSocket();
    if (!socket?.connected) {
      toast('error', 'Нет соединения с сервером');
      return;
    }
    socket.emit(
      'admin:updateChannel',
      {
        channelId: channel.id,
        name: trimmed,
        private: Boolean(channel.private),
        memberIds: channel.memberIds ?? [],
        visibleRoles: channel.visibleRoles,
        visibleRoleIds: channel.visibleRoleIds,
      },
      (result) => {
        if (!result.ok) {
          toast('error', result.error ?? 'Не удалось переименовать канал');
          return;
        }
        toast('ok', 'Канал переименован');
      },
    );
  }

  function deleteChannel(): void {
    if (!canManage || channel.guest) return;
    if (!window.confirm(`Удалить канал «${channel.name}»? Сообщения канала будут потеряны.`)) {
      return;
    }
    onClose();
    const socket = getSocket();
    if (!socket?.connected) {
      toast('error', 'Нет соединения с сервером');
      return;
    }
    socket.emit('admin:deleteChannel', { channelId: channel.id }, (result) => {
      if (!result.ok) {
        toast('error', result.error ?? 'Не удалось удалить канал');
        return;
      }
      toast('ok', `Канал «${channel.name}» удалён`);
    });
  }

  function copyLink(): void {
    const url = `${window.location.origin}/?channel=${encodeURIComponent(channel.id)}`;
    const done = () => {
      toast('ok', 'Ссылка на канал скопирована');
      onClose();
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(() => {
        window.prompt('Ссылка на канал', url);
        onClose();
      });
    } else {
      window.prompt('Ссылка на канал', url);
      onClose();
    }
  }

  return createPortal(
    <div
      data-channel-context-menu
      className="fixed z-[80] w-[232px] overflow-y-auto rounded-xl border border-line bg-panel p-1.5 shadow-panel animate-rise"
      style={{ left, top, maxHeight: menuHeight }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="flex items-center gap-2 px-2.5 pb-2 pt-1">
        {channel.private ? (
          <Lock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        ) : (
          <span className="text-xs font-semibold text-muted">#</span>
        )}
        <span className="truncate text-xs font-semibold text-slate-100">{channel.name}</span>
      </div>
      <div className="my-1 h-px bg-line" />
      <MenuItem
        icon={isFavorite ? StarOff : Star}
        label={isFavorite ? 'Убрать из избранного' : 'В избранное'}
        active={isFavorite}
        onSelect={() => {
          toggleFavoriteChannel(channel.id);
          onClose();
        }}
      />
      <MenuItem
        icon={isMuted ? Bell : BellOff}
        label={isMuted ? 'Включить уведомления' : 'Отключить уведомления'}
        active={isMuted}
        onSelect={() => {
          toggleMuteChannel(channel.id);
          onClose();
        }}
      />
      <MenuItem
        icon={CheckCheck}
        label="Отметить прочитанным"
        onSelect={() => {
          markChannelRead(channel.id);
          onClose();
        }}
      />
      <MenuItem
        icon={Mail}
        label="Отметить непрочитанным"
        onSelect={() => {
          markChannelUnread(channel.id);
          onClose();
        }}
      />
      <MenuItem icon={Link2} label="Копировать ссылку" onSelect={copyLink} />

      {canManage && (
        <MenuItem
          icon={Pencil}
          label="Переименовать"
          onSelect={renameChannel}
        />
      )}

      {(channel.private || canManage) && (
        <MenuItem
          icon={Settings2}
          label={canManage ? 'Участники и настройки' : 'Участники канала'}
          onSelect={() => {
            onClose();
            onOpenSettings();
          }}
        />
      )}

      {canManage && !channel.guest && (
        <MenuItem
          icon={Trash2}
          label="Удалить канал"
          danger
          onSelect={deleteChannel}
        />
      )}

      {customSections.length > 0 && (
        <>
          <div className="my-1 h-px bg-line" />
          <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
            <FolderInput className="h-3 w-3" />
            Раздел
          </div>
          {customSections.map((section) => (
            <MenuItem
              key={section.id}
              icon={FolderInput}
              label={section.name}
              active={currentSection?.id === section.id}
              onSelect={() => {
                assignChannelToSection(channel.id, section.id);
                onClose();
              }}
            />
          ))}
          {currentSection && (
            <MenuItem
              icon={FolderInput}
              label="Без раздела"
              active={false}
              onSelect={() => {
                assignChannelToSection(channel.id, null);
                onClose();
              }}
            />
          )}
        </>
      )}

      {channel.type === 'text' && (
        <>
          <div className="my-1 h-px bg-line" />
          <div className="px-2 pb-1 pt-0.5 text-[10px] text-muted">
            Канал
          </div>
          <button
            type="button"
            onClick={() => {
              selectChannel(channel.id);
              onClose();
            }}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:bg-panel3"
          >
            Открыть канал
          </button>
        </>
      )}
      <div className="my-1 h-px bg-line" />
      <p className="px-2.5 pb-1 pt-0.5 text-[10px] leading-relaxed text-muted">
        Правый клик или долгое нажатие открывают это меню.
      </p>
    </div>,
    document.body,
  );
}
