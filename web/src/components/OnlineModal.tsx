import { useEffect, useMemo, useState } from 'react';
import { BellRing, MessageCircle, MonitorUp, Radio, Shield, ShieldCheck, Volume2 } from 'lucide-react';
import type { OnlineUser } from '@tsds/shared';
import { Modal } from './Modal';
import { Avatar } from './Avatar';
import { LabelBadge } from './LabelBadge';
import { StatusEmoji, StatusText } from './StatusBadge';
import { DeviceBadge } from './DeviceBadge';
import { useApp } from '../lib/store';
import { openDirectChat, pingOnline } from '../lib/actions';
import { roleColor, roleLabel } from '../lib/roles';

function onlineCountLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} участник в сети`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} участника в сети`;
  }
  return `${count} участников в сети`;
}

interface OnlineAccount {
  id: string;
  user: OnlineUser;
  sessions: OnlineUser[];
}

export function OnlineModal({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate?: () => void;
}) {
  const users = useApp((state) => state.users);
  const me = useApp((state) => state.me);
  const roles = useApp((state) => state.roles);
  const channels = useApp((state) => state.channels);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = window.setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  // Один аккаунт может быть в сети с нескольких устройств: показываем его
  // одной строкой, а устройства и каналы — списком внутри строки.
  const accounts = useMemo<OnlineAccount[]>(() => {
    const map = new Map<string, OnlineUser[]>();
    for (const user of users) {
      const list = map.get(user.id);
      if (list) list.push(user);
      else map.set(user.id, [user]);
    }
    return [...map.entries()]
      .map(([id, sessions]) => ({ id, user: sessions[0], sessions }))
      .sort((left, right) => {
        if (left.id === me?.id) return -1;
        if (right.id === me?.id) return 1;
        return left.user.displayName.localeCompare(right.user.displayName, 'ru');
      });
  }, [users, me?.id]);

  const channelName = (channelId: string | null): string | null => {
    if (!channelId) return null;
    return channels.find((channel) => channel.id === channelId)?.name ?? 'в канале';
  };

  const startPing = () => {
    pingOnline((result) => {
      if (!result.ok) return;
      setCooldown(Math.max(1, Math.ceil((result.cooldownMs ?? 15000) / 1000)));
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Кто в сети"
      subtitle={onlineCountLabel(accounts.length)}
      footer={
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] leading-relaxed text-muted">
            Звуковой сигнал услышат все, кто сейчас в сети на этом сервере.
          </p>
          <button
            type="button"
            className="btn-primary h-9 shrink-0 gap-2 px-4 text-xs"
            disabled={cooldown > 0}
            onClick={startPing}
          >
            <BellRing className="h-4 w-4" />
            {cooldown > 0 ? `Повторить через ${cooldown} с` : 'Подать звуковой сигнал'}
          </button>
        </div>
      }
    >
      {accounts.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted">Сейчас никого нет в сети.</p>
      ) : (
        <div className="space-y-2">
          {accounts.map(({ id, user, sessions }) => {
            const color = roleColor(user, roles);
            const isSelf = id === me?.id;
            return (
              <div
                key={id}
                className="flex items-start gap-3 rounded-xl border border-line bg-panel/40 px-3 py-2.5"
              >
                <Avatar id={user.id} name={user.displayName} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className="truncate text-sm font-semibold text-slate-100"
                      style={color ? { color } : undefined}
                    >
                      {user.displayName}
                    </span>
                    <StatusEmoji status={user.status} className="text-[13px]" />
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
                    {isSelf && (
                      <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-accent">
                        вы
                      </span>
                    )}
                  </div>
                  <StatusText status={user.status} className="mt-0.5 block text-xs text-slate-300" />
                  <div className="mt-0.5 text-[10px] uppercase tracking-wider text-muted">
                    {roleLabel(user, roles)}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {sessions.map((session) => {
                      const channel = channelName(session.channelId);
                      return (
                        <span
                          key={session.sessionId}
                          className="flex max-w-full items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-slate-300"
                        >
                          <DeviceBadge
                            device={session.device}
                            deviceName={session.deviceName}
                            compact
                          />
                          <span className="max-w-[120px] truncate">
                            {channel ? `«${channel}»` : 'без канала'}
                          </span>
                          {session.broadcasting && (
                            <span title="Вещает" className="shrink-0">
                              <Radio className="h-3 w-3 text-ok" />
                            </span>
                          )}
                          {session.screenSharing && (
                            <span title="Демонстрирует экран" className="shrink-0">
                              <MonitorUp className="h-3 w-3 text-accent" />
                            </span>
                          )}
                          {session.audioSharing && (
                            <span title="Транслирует звук приложения" className="shrink-0">
                              <Volume2 className="h-3 w-3 text-accent" />
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
                {!isSelf && (
                  <button
                    type="button"
                    className="icon-btn h-8 w-8 shrink-0"
                    title="Написать в личные сообщения"
                    aria-label="Написать в личные сообщения"
                    onClick={() => {
                      openDirectChat(user);
                      onClose();
                      onNavigate?.();
                    }}
                  >
                    <MessageCircle className="h-4 w-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
