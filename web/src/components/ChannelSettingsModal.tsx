import { useEffect, useMemo, useState } from 'react';
import { Lock, Trash2, Users } from 'lucide-react';
import type { Channel } from '@tsds/shared';
import { Modal } from './Modal';
import { Avatar } from './Avatar';
import { useApp } from '../lib/store';
import { useCan } from '../lib/roles';
import { getSocket } from '../lib/socket';
import { toast } from '../lib/actions';
import { cn } from '../lib/utils';

export function ChannelSettingsModal({
  channel,
  onClose,
}: {
  channel: Channel | null;
  onClose: () => void;
}) {
  const canManage = useCan('channels');
  const users = useApp((state) => state.users);
  const [name, setName] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!channel) return;
    setName(channel.name);
    setIsPrivate(Boolean(channel.private));
    setMemberIds(channel.memberIds ?? []);
    setPassword('');
  }, [channel]);

  const accounts = useMemo(() => {
    const seen = new Set<string>();
    const list: { id: string; displayName: string; label?: string }[] = [];
    if (canManage) {
      for (const user of users) {
        if (seen.has(user.id)) continue;
        seen.add(user.id);
        list.push({ id: user.id, displayName: user.displayName, label: user.label });
      }
    }
    for (const id of memberIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const online = users.find((user) => user.id === id);
      list.push(
        online
          ? { id, displayName: online.displayName, label: online.label }
          : { id, displayName: 'Участник', label: undefined },
      );
    }
    return list.sort((left, right) => left.displayName.localeCompare(right.displayName, 'ru'));
  }, [canManage, users, memberIds]);

  if (!channel) return null;

  function toggleMember(id: string): void {
    setMemberIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  function save(): void {
    if (!channel || !canManage) return;
    const trimmed = name.trim();
    if (trimmed.length < 1) {
      toast('error', 'Введите название канала');
      return;
    }
    const socket = getSocket();
    if (!socket?.connected) {
      toast('error', 'Нет соединения с сервером');
      return;
    }
    setBusy(true);
    socket.emit(
      'admin:updateChannel',
      {
        channelId: channel.id,
        name: trimmed,
        ...(password.trim() ? { password: password.trim() } : {}),
        private: isPrivate,
        memberIds: isPrivate ? memberIds : [],
        visibleRoles: channel.visibleRoles,
        visibleRoleIds: channel.visibleRoleIds,
      },
      (result) => {
        setBusy(false);
        if (!result.ok) {
          toast('error', result.error ?? 'Не удалось сохранить канал');
          return;
        }
        toast('ok', 'Канал обновлён');
        onClose();
      },
    );
  }

  function remove(): void {
    if (!channel || !canManage) return;
    if (!window.confirm(`Удалить канал «${channel.name}»? Сообщения канала будут потеряны.`)) return;
    const socket = getSocket();
    if (!socket?.connected) {
      toast('error', 'Нет соединения с сервером');
      return;
    }
    setBusy(true);
    socket.emit('admin:deleteChannel', { channelId: channel.id }, (result) => {
      setBusy(false);
      if (!result.ok) {
        toast('error', result.error ?? 'Не удалось удалить канал');
        return;
      }
      toast('ok', `Канал «${channel.name}» удалён`);
      onClose();
    });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={canManage ? 'Настройки канала' : 'Участники канала'}
      subtitle={channel.name}
      width="max-w-lg"
      footer={
        <div className="flex items-center justify-between gap-2">
          {canManage ? (
            <button
              type="button"
              className="btn-danger h-8 px-3 text-xs"
              onClick={remove}
              disabled={busy || channel.guest}
              title={channel.guest ? 'Гостевой канал не удаляется' : undefined}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Удалить канал
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className="btn-ghost h-8 px-3 text-xs" onClick={onClose}>
              {canManage ? 'Отмена' : 'Закрыть'}
            </button>
            {canManage && (
              <button
                type="button"
                className="btn-primary h-8 px-3 text-xs"
                onClick={save}
                disabled={busy}
              >
                Сохранить
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {canManage ? (
          <>
            <div>
              <label className="label">Название</label>
              <input
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={60}
              />
            </div>
            <div>
              <label className="label">Новый пароль канала</label>
              <input
                className="input"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Оставьте пустым, чтобы не менять"
                autoComplete="new-password"
              />
            </div>
            <div className="rounded-xl border border-line bg-panel/40 p-3">
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-sm text-slate-200">
                  <Lock className="h-4 w-4 text-amber-400" />
                  Закрытый канал
                </span>
                <input
                  type="checkbox"
                  checked={isPrivate}
                  onChange={(event) => setIsPrivate(event.target.checked)}
                  className="h-4 w-4 accent-[rgb(var(--color-accent))]"
                />
              </label>
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                Закрытый канал видят только выбранные участники и администраторы.
              </p>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2 text-[11px] text-amber-300">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            Изменять канал могут только администраторы с правом управления каналами.
          </div>
        )}

        {(isPrivate || channel.private) && (
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="label mb-0 flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" />
                Участники закрытого канала
              </span>
              <span className="text-[10px] text-muted">Выбрано: {memberIds.length}</span>
            </div>
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-line bg-panel/40 p-1.5">
              {accounts.map((account) => {
                const selected = memberIds.includes(account.id);
                return (
                  <button
                    key={account.id}
                    type="button"
                    disabled={!canManage}
                    onClick={() => toggleMember(account.id)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition',
                      selected ? 'bg-accent/15 text-slate-100' : 'text-slate-300 hover:bg-panel3',
                      !canManage && 'cursor-default',
                    )}
                  >
                    <Avatar id={account.id} name={account.displayName} size="xs" />
                    <span className="min-w-0 flex-1 truncate">{account.displayName}</span>
                    {account.label && (
                      <span className="shrink-0 rounded bg-panel3 px-1.5 py-0.5 text-[9px] font-semibold text-muted">
                        {account.label}
                      </span>
                    )}
                    {canManage && (
                      <span
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px]',
                          selected
                            ? 'border-accent bg-accent text-white'
                            : 'border-line bg-panel2',
                        )}
                      >
                        {selected ? '✓' : ''}
                      </span>
                    )}
                  </button>
                );
              })}
              {accounts.length === 0 && (
                <p className="px-2 py-3 text-center text-[11px] text-muted">
                  Нет данных об участниках.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
