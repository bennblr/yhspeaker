import { useEffect, useMemo, useState } from 'react';
import {
  AtSign,
  Check,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import {
  BASE_ROLE_LABELS,
  MAX_MENTION_LIST_MEMBERS,
  MAX_MENTION_LISTS,
  isValidMentionListName,
  normalizeMentionListName,
  type MentionList,
  type MentionListsResult,
  type MentionMember,
} from '@tsds/shared';
import { Avatar } from './Avatar';
import { Modal } from './Modal';
import { useApp } from '../lib/store';
import { getSocket } from '../lib/socket';
import { cn } from '../lib/utils';

export function MentionListsManager({ active }: { active: boolean }) {
  const lists = useApp((state) => state.mentionLists);
  const setMentionLists = useApp((state) => state.setMentionLists);
  const meId = useApp((state) => state.me?.id);
  const serverId = useApp((state) => state.serverId);
  const [members, setMembers] = useState<MentionMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [memberQuery, setMemberQuery] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!active) return;
    setEditing(null);
    setError(null);
    const socket = getSocket();
    if (!socket?.connected) {
      setMembers([]);
      setError('Нет подключения к серверу');
      return;
    }
    setLoading(true);
    socket.emit('mentionList:members', (result) => {
      setLoading(false);
      if (result?.ok && result.members) {
        setMembers(result.members);
        setError(null);
      } else {
        setError(result?.error ?? 'Не удалось загрузить участников');
      }
    });
  }, [active, serverId]);

  const normalizedName = normalizeMentionListName(name);
  const nameValid = isValidMentionListName(normalizedName);
  const memberById = useMemo(
    () => new Map(members.map((member) => [member.id, member])),
    [members],
  );
  const filteredMembers = useMemo(() => {
    const needle = memberQuery.trim().toLowerCase();
    if (!needle) return members;
    return members.filter((member) => {
      const label = member.label?.toLowerCase() ?? '';
      return (
        member.displayName.toLowerCase().includes(needle) ||
        member.username.toLowerCase().includes(needle) ||
        label.includes(needle)
      );
    });
  }, [members, memberQuery]);

  function startCreate(): void {
    setEditing('new');
    setName('');
    setSelected(new Set());
    setMemberQuery('');
    setError(null);
  }

  function startEdit(list: MentionList): void {
    setEditing(list.id);
    setName(list.name);
    setSelected(new Set(list.memberIds));
    setMemberQuery('');
    setError(null);
  }

  function cancelEdit(): void {
    setEditing(null);
    setError(null);
  }

  function toggleMember(id: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_MENTION_LIST_MEMBERS) next.add(id);
      return next;
    });
  }

  function applyResult(result: MentionListsResult, fallback: string): void {
    setBusy(false);
    if (result?.ok) {
      if (result.lists) setMentionLists(result.lists);
      setEditing(null);
      setError(null);
    } else {
      setError(result?.error ?? fallback);
    }
  }

  function save(): void {
    const socket = getSocket();
    if (!socket?.connected) {
      setError('Нет подключения к серверу');
      return;
    }
    if (!nameValid) {
      setError(
        'Название списка: 2–32 символа, буквы, цифры, _, - и точка; слово all занято',
      );
      return;
    }
    const allowed = new Set(members.map((member) => member.id));
    const memberIds = [...selected].filter((id) => allowed.has(id));
    if (memberIds.length > MAX_MENTION_LIST_MEMBERS) {
      setError(`В списке может быть не больше ${MAX_MENTION_LIST_MEMBERS} участников`);
      return;
    }
    setBusy(true);
    setError(null);
    if (editing === 'new') {
      socket.emit(
        'mentionList:create',
        { name: normalizedName, memberIds },
        (result) => applyResult(result, 'Не удалось создать список'),
      );
    } else if (editing) {
      socket.emit(
        'mentionList:update',
        { id: editing, name: normalizedName, memberIds },
        (result) => applyResult(result, 'Не удалось сохранить список'),
      );
    }
  }

  function remove(list: MentionList): void {
    if (!window.confirm(`Удалить список «@${list.name}»?`)) return;
    const socket = getSocket();
    if (!socket?.connected) {
      setError('Нет подключения к серверу');
      return;
    }
    socket.emit('mentionList:delete', { id: list.id }, (result) =>
      applyResult(result, 'Не удалось удалить список'),
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-line bg-panel/60 p-3 text-[11px] leading-relaxed text-muted">
        <p className="flex items-start gap-2">
          <AtSign className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
          <span>
            <span className="font-semibold text-slate-200">@all</span> упоминает и уведомляет
            всех участников сервера.
          </span>
        </p>
        <p className="mt-1.5 pl-5">
          Личные списки видны только вам. Упоминание{' '}
          <span className="font-semibold text-slate-200">@имя_списка</span> отмечает и
          уведомляет всех участников из этого списка. Название состоит из букв, цифр, «_», «-»
          и точки, от 2 до 32 символов.
        </p>
      </div>

      {!editing && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-muted">
            Списков на сервере: {lists.length} из {MAX_MENTION_LISTS}
          </p>
          <button
            type="button"
            className="btn-primary h-8 gap-1.5 px-3 text-xs"
            onClick={startCreate}
            disabled={lists.length >= MAX_MENTION_LISTS}
          >
            <Plus className="h-3.5 w-3.5" />
            Новый список
          </button>
        </div>
      )}

      {editing && (
        <div className="space-y-3 rounded-xl border border-accent/30 bg-panel/70 p-3">
          <div>
            <label className="label">
              {editing === 'new' ? 'Название нового списка' : 'Название списка'}
            </label>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-accent">@</span>
              <input
                className="input"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError(null);
                }}
                placeholder="например, команда_альфа"
                maxLength={32}
                autoFocus
              />
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              {normalizedName ? (
                nameValid ? (
                  <>
                    В сообщении пишите{' '}
                    <span className="font-semibold text-slate-200">@{normalizedName}</span>
                  </>
                ) : (
                  <span className="text-warn">
                    Такое название нельзя использовать: нужно 2–32 символа, буквы, цифры, «_»,
                    «-» или точка; слово all занято.
                  </span>
                )
              ) : (
                'Название появится здесь как @токен для упоминания.'
              )}
            </p>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="label mb-0">
                Участники списка: {selected.size}
                {selected.size >= MAX_MENTION_LIST_MEMBERS
                  ? ` / ${MAX_MENTION_LIST_MEMBERS}`
                  : ''}
              </label>
              <input
                className="input h-7 w-40 text-xs"
                value={memberQuery}
                onChange={(event) => setMemberQuery(event.target.value)}
                placeholder="Поиск участника"
              />
            </div>
            {loading ? (
              <div className="flex items-center gap-2 py-3 text-xs text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Загружаем участников…
              </div>
            ) : members.length === 0 ? (
              <p className="py-2 text-xs text-muted">
                На сервере пока нет зарегистрированных участников.
              </p>
            ) : filteredMembers.length === 0 ? (
              <p className="py-2 text-xs text-muted">Участники не найдены.</p>
            ) : (
              <div className="max-h-64 space-y-0.5 overflow-y-auto rounded-lg border border-line bg-panel/50 p-1">
                {filteredMembers.map((member) => {
                  const checked = selected.has(member.id);
                  const limitReached =
                    !checked && selected.size >= MAX_MENTION_LIST_MEMBERS;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      onClick={() => toggleMember(member.id)}
                      disabled={limitReached}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition',
                        checked ? 'bg-accent/15' : 'hover:bg-white/[0.04]',
                        limitReached && 'cursor-not-allowed opacity-40',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                          checked
                            ? 'border-accent bg-accent text-panel'
                            : 'border-line bg-panel',
                        )}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                      <Avatar id={member.id} name={member.displayName} size="xs" />
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-100">
                        {member.displayName}
                        {member.id === meId && (
                          <span className="ml-1 text-[10px] font-normal text-muted">
                            это вы
                          </span>
                        )}
                      </span>
                      {member.label && (
                        <span className="shrink-0 rounded bg-panel3 px-1 py-0.5 text-[9px] text-muted">
                          {member.label}
                        </span>
                      )}
                      <span className="shrink-0 text-[10px] text-muted">
                        {BASE_ROLE_LABELS[member.role]}
                      </span>
                      <span
                        className={cn(
                          'h-1.5 w-1.5 shrink-0 rounded-full',
                          member.online ? 'bg-ok' : 'bg-muted/40',
                        )}
                        title={member.online ? 'В сети' : 'Не в сети'}
                      />
                      <span className="hidden shrink-0 truncate text-[10px] text-muted sm:block">
                        @{member.username}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error && <p className="text-[11px] text-danger">{error}</p>}

          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-primary h-8 gap-1.5 px-3 text-xs"
              onClick={save}
              disabled={busy || !nameValid}
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Сохранить список
            </button>
            <button
              type="button"
              className="btn-ghost h-8 px-3 text-xs"
              onClick={cancelEdit}
              disabled={busy}
            >
              Отмена
            </button>
          </div>
        </div>
      )}

      {error && !editing && <p className="text-[11px] text-danger">{error}</p>}

      {lists.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line px-4 py-6 text-center">
          <Users className="h-5 w-5 text-muted" />
          <p className="text-xs text-muted">
            Списков пока нет. Создайте список, чтобы одним @упоминанием собрать нужных людей.
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          {lists.map((list) => {
            const names = list.memberIds
              .map((id) => memberById.get(id)?.displayName)
              .filter((value): value is string => Boolean(value));
            return (
              <div
                key={list.id}
                className="flex items-center gap-3 rounded-xl border border-line bg-panel/60 px-3 py-2"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
                  <AtSign className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate text-sm font-semibold text-slate-100">
                      @{list.name}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted">
                      {list.memberIds.length}{' '}
                      {list.memberIds.length === 1
                        ? 'участник'
                        : list.memberIds.length < 5 && list.memberIds.length > 0
                          ? 'участника'
                          : 'участников'}
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-muted">
                    {names.length > 0 ? names.join(', ') : 'Список пуст — добавьте участников'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => startEdit(list)}
                  className="icon-btn h-7 w-7 text-muted hover:text-slate-100"
                  title="Изменить список"
                  aria-label="Изменить список"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => remove(list)}
                  className="icon-btn h-7 w-7 text-muted hover:bg-danger/15 hover:text-danger"
                  title="Удалить список"
                  aria-label="Удалить список"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MentionListsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Списки участников"
      subtitle="Личные списки для упоминаний на текущем сервере"
      width="max-w-2xl"
    >
      <MentionListsManager active={open} />
    </Modal>
  );
}
