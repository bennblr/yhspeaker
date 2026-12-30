import { useMemo, useState } from 'react';
import {
  Briefcase,
  Check,
  Copy,
  ExternalLink,
  Gamepad2,
  Globe2,
  LogIn,
  Plus,
} from 'lucide-react';
import type { ServerKind, ServerSummary } from '@tsds/shared';
import { Modal } from './Modal';
import { useApp } from '../lib/store';
import { getSocket } from '../lib/socket';
import { toast } from '../lib/actions';
import { cn, initials } from '../lib/utils';

interface CreatedStandalone {
  name: string;
  domain: string;
  url: string;
}

// Рейл серверов слева от списка каналов: как в Discord, один аккаунт
// переключается между пространствами, создаёт свои и входит по ссылке.
const LINK_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])$/;

export function ServerRail() {
  const servers = useApp((state) => state.servers);
  const serverId = useApp((state) => state.serverId);
  const users = useApp((state) => state.users);
  const me = useApp((state) => state.me);
  const standaloneEnabled = useApp((state) => Boolean(state.config?.standaloneServers));
  const domainSuffix = useApp((state) => state.config?.serverDomainSuffix ?? '');
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ServerKind>('gaming');
  const [slug, setSlug] = useState('');
  const [created, setCreated] = useState<CreatedStandalone | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const current = useMemo<ServerSummary | null>(
    () => servers.find((server) => server.id === serverId) ?? null,
    [servers, serverId],
  );
  const canCreate = servers.some((server) => server.canCreate);
  const isGuest = Boolean(me?.isGuest);
  const slugValid = LINK_SLUG_RE.test(slug);
  const channelOnline = useMemo(
    () => users.filter((user) => Boolean(user.channelId)).length,
    [users],
  );

  function socketOrToast() {
    const socket = getSocket();
    if (!socket?.connected) {
      toast('error', 'Нет соединения с сервером');
      return null;
    }
    return socket;
  }

  // Переключение сервера не отключает от голоса: меняется только открытый
  // сервер. Чужие серверы платформы открываются в новой вкладке по SSO.
  function openServer(server: ServerSummary): void {
    if (!server.id || server.id === serverId) return;
    const socket = socketOrToast();
    if (!socket) return;
    if (server.external) {
      const popup = window.open('', '_blank');
      socket.emit(
        'server:enter',
        { serverId: server.id, domain: server.domain },
        (result) => {
          if (!result.ok || !result.url) {
            popup?.close();
            toast('error', result.error ?? 'Не удалось открыть сервер');
            return;
          }
          if (popup) popup.location.href = result.url;
          else toast('info', `Ссылка на сервер: ${result.url}`);
        },
      );
      return;
    }
    socket.emit('server:select', { serverId: server.id }, (result) => {
      if (!result.ok) toast('error', result.error ?? 'Не удалось открыть сервер');
    });
  }

  function openCreate(): void {
    setName('');
    setKind('gaming');
    setSlug('');
    setCreateOpen(true);
  }

  function changeSlug(raw: string): void {
    let value = raw.trim().toLowerCase().replace(/^https?:\/\//, '');
    if (domainSuffix && value.endsWith(`.${domainSuffix}`)) {
      value = value.slice(0, -(domainSuffix.length + 1));
    } else if (value.includes('.')) {
      value = value.split('.')[0];
    }
    setSlug(value.split('/')[0].replace(/[^a-z0-9-]/g, '').slice(0, 32));
  }

  function createServer(): void {
    const label = name.trim();
    if (label.length < 2) {
      toast('error', 'Название сервера: минимум 2 символа');
      return;
    }
    if (standaloneEnabled && !slugValid) {
      toast('error', 'Укажите ссылку сервера: 2–32 символа, латиница, цифры и дефис');
      return;
    }
    const socket = socketOrToast();
    if (!socket) return;
    setBusy(true);
    socket.emit(
      'server:create',
      {
        name: label,
        kind,
        standalone: standaloneEnabled,
        slug: standaloneEnabled ? slug : undefined,
      },
      (result) => {
        setBusy(false);
        if (!result.ok) {
          toast('error', result.error ?? 'Не удалось создать сервер');
          return;
        }
        setName('');
        setSlug('');
        setCreateOpen(false);
        if (result.domain) {
          setCreated({
            name: label,
            domain: result.domain,
            url: result.url ?? `https://${result.domain}`,
          });
        } else {
          toast('ok', `Сервер «${label}» создан`);
        }
      },
    );
  }

  function joinServer(): void {
    const invite = code.trim();
    if (!invite) {
      toast('error', 'Введите ссылку на сервер');
      return;
    }
    const socket = socketOrToast();
    if (!socket) return;
    setBusy(true);
    socket.emit('server:join', { code: invite }, (result) => {
      setBusy(false);
      if (!result.ok) {
        toast('error', result.error ?? 'Не удалось войти на сервер');
        return;
      }
      setCode('');
      setJoinOpen(false);
    });
  }

  async function copyLink(url: string, done: (value: boolean) => void): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      done(true);
      toast('ok', 'Ссылка на сервер скопирована');
      window.setTimeout(() => done(false), 1500);
    } catch {
      toast('info', `Ссылка на сервер: ${url}`);
    }
  }

  async function copyInvite(): Promise<void> {
    if (current?.domain) {
      await copyLink(`https://${current.domain}`, setLinkCopied);
      return;
    }
    if (!current?.inviteCode) return;
    try {
      await navigator.clipboard.writeText(current.inviteCode);
      setCopied(true);
      toast('ok', 'Код приглашения скопирован');
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast('info', `Код приглашения: ${current.inviteCode}`);
    }
  }

  return (
    <>
      <aside className="flex w-[68px] shrink-0 flex-col items-center gap-2 border-r border-line bg-bg py-3">
        <div
          title={`Сейчас в каналах: ${channelOnline}`}
          aria-label={`Сейчас в каналах: ${channelOnline}`}
          className="mb-1 flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-accent2 text-sm font-bold tabular-nums text-white shadow-glow"
        >
          {channelOnline > 99 ? '99+' : channelOnline}
        </div>
        <div className="flex w-full flex-1 flex-col items-center gap-2 overflow-y-auto px-1">
          {servers.map((server) => {
            const active = server.id === serverId;
            return (
              <button
                key={server.id}
                type="button"
                onClick={() => openServer(server)}
                title={`${server.name}${server.kind === 'work' ? ' · рабочий сервер' : ' · игровой сервер'}${server.tenantName ? ` · ${server.tenantName}` : ''}${server.domain ? ` · ${server.domain}` : ''} · участников: ${server.memberCount}${server.external ? ' · открыть в новой вкладке' : ''}`}
                className={cn(
                  'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-bold uppercase transition',
                  active
                    ? 'bg-gradient-to-br from-accent to-accent2 text-white shadow-glow'
                    : 'bg-panel2 text-slate-300 hover:bg-panel3 hover:text-slate-100',
                )}
              >
                <span
                  className={cn(
                    'absolute -left-[9px] w-1 rounded-r bg-accent transition-all',
                    active ? 'h-6 opacity-100' : 'h-1 opacity-0',
                  )}
                />
                {initials(server.name)}
                {server.kind === 'work' && (
                  <span className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full border border-bg bg-panel3 text-slate-200">
                    <Briefcase className="h-2.5 w-2.5" />
                  </span>
                )}
                {server.standalone && server.domain && (
                  <span className="absolute -right-0.5 -top-0.5 grid h-4 w-4 place-items-center rounded-full border border-bg bg-panel3 text-accent">
                    <Globe2 className="h-2.5 w-2.5" />
                  </span>
                )}
              </button>
            );
          })}
          {!isGuest && (
            <div className="mt-1 flex flex-col items-center gap-2 border-t border-line pt-2">
              {canCreate && (
                <button
                  type="button"
                  onClick={openCreate}
                  title="Создать сервер"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-dashed border-line text-muted transition hover:border-accent hover:text-slate-100"
                >
                  <Plus className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setJoinOpen(true)}
                title="Присоединиться по ссылке"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-solid border-line text-muted transition hover:border-accent hover:text-slate-100"
              >
                <LogIn className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
        {current?.domain ? (
          <button
            type="button"
            onClick={() => void copyInvite()}
            title={`Скопировать ссылку: https://${current.domain}`}
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-panel2 text-muted transition hover:text-slate-100"
          >
            {linkCopied ? <Check className="h-4 w-4 text-ok" /> : <Copy className="h-4 w-4" />}
          </button>
        ) : current?.inviteCode ? (
          <button
            type="button"
            onClick={() => void copyInvite()}
            title={`Скопировать код приглашения: ${current.inviteCode}`}
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-panel2 text-muted transition hover:text-slate-100"
          >
            {copied ? <Check className="h-4 w-4 text-ok" /> : <Copy className="h-4 w-4" />}
          </button>
        ) : null}
      </aside>

      <Modal
        open={createOpen}
        onClose={() => {
          if (busy) return;
          setCreateOpen(false);
        }}
        title="Новый сервер"
        subtitle="Отдельные каналы, роли и участники внутри вашего аккаунта"
        width="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn-ghost h-9 px-4 text-xs"
              onClick={() => setCreateOpen(false)}
              disabled={busy}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn-primary h-9 px-4 text-xs"
              onClick={createServer}
              disabled={busy || (standaloneEnabled && !slugValid)}
            >
              Создать
            </button>
          </div>
        }
      >
        <div className="mt-3">
          <span className="block text-xs font-medium text-muted">Тип сервера</span>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            {(
              [
                {
                  id: 'gaming',
                  label: 'Игровой',
                  description: 'Голосовые и текстовые каналы, трансляции и эфир',
                  icon: Gamepad2,
                },
                {
                  id: 'work',
                  label: 'Рабочий',
                  description: 'Чаты и конференции внутри них, без голосовых каналов',
                  icon: Briefcase,
                },
              ] as const
            ).map((option) => {
              const Icon = option.icon;
              const active = kind === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  disabled={busy}
                  onClick={() => setKind(option.id)}
                  className={cn(
                    'flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition',
                    active
                      ? 'border-accent/60 bg-accent/[0.08]'
                      : 'border-line bg-panel hover:border-line/80 hover:bg-panel3',
                  )}
                >
                  <span className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                    <Icon className={cn('h-4 w-4', active ? 'text-accent' : 'text-muted')} />
                    {option.label}
                  </span>
                  <span className="text-[10px] leading-snug text-muted">{option.description}</span>
                </button>
              );
            })}
          </div>
        </div>
        <label className="mt-3 block text-xs font-medium text-muted" htmlFor="server-name">
          Название
        </label>
        <input
          id="server-name"
          className="input mt-1"
          value={name}
          maxLength={40}
          placeholder={kind === 'work' ? 'Например, «Команда»' : 'Например, «Игровой сервер»'}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') createServer();
          }}
        />
        {standaloneEnabled && (
          <>
            <label className="mt-3 block text-xs font-medium text-muted" htmlFor="server-slug">
              Ссылка на сервер
            </label>
            <div className="mt-1 flex items-center rounded-lg border border-line bg-panel px-3 focus-within:border-accent">
              <span className="shrink-0 select-none font-mono text-xs text-muted">https://</span>
              <input
                id="server-slug"
                className="min-w-0 flex-1 bg-transparent py-2 font-mono text-sm text-slate-100 outline-none"
                value={slug}
                maxLength={32}
                placeholder="yh"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => changeSlug(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') createServer();
                }}
              />
              {domainSuffix && (
                <span className="shrink-0 select-none font-mono text-xs text-muted">
                  .{domainSuffix}
                </span>
              )}
            </div>
            {slug.length > 0 && !slugValid ? (
              <p className="mt-1.5 text-[11px] text-danger">
                Ссылка: 2–32 символа, латиница, цифры и дефис; не начинается и не заканчивается
                дефисом.
              </p>
            ) : (
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                Свой адрес с TLS-сертификатом. Он же служит приглашением: любой, кто откроет
                ссылку под своим аккаунтом, автоматически попадёт на сервер.
              </p>
            )}
          </>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          {kind === 'work'
            ? 'Вы станете администратором нового рабочего сервера. Внутри сразу появится чат «Общий»; голосового канала по умолчанию нет — конференцию можно запустить в любом чате.'
            : 'Вы станете администратором нового сервера. Внутри сразу появятся голосовой канал «Общий» и текстовый «Общий чат».'}
        </p>
      </Modal>

      <Modal
        open={Boolean(created)}
        onClose={() => setCreated(null)}
        title="Самостоятельный сервер создан"
        subtitle={created ? `«${created.name}» доступен по собственной ссылке` : undefined}
        width="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn-primary h-9 px-4 text-xs"
              onClick={() => setCreated(null)}
            >
              Готово
            </button>
          </div>
        }
      >
        {created && (
          <>
            <div className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] uppercase tracking-wide text-muted">Ссылка на сервер</p>
                <p className="truncate font-mono text-sm text-slate-100">{created.url}</p>
              </div>
              <button
                type="button"
                className="icon-btn h-8 w-8 shrink-0"
                title={linkCopied ? 'Скопировано' : 'Скопировать ссылку'}
                onClick={() => void copyLink(created.url, setLinkCopied)}
              >
                {linkCopied ? (
                  <Check className="h-4 w-4 text-ok" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
              <a
                className="icon-btn h-8 w-8 shrink-0"
                href={created.url}
                target="_blank"
                rel="noreferrer"
                title="Открыть в браузере"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">
              Сервер открывается по этой ссылке в браузере и в приложении. Аккаунт у вас общий:
              войдите тем же логином и паролем, а любой, кто откроет ссылку под своим аккаунтом,
              автоматически присоединится к серверу. Позже сервер можно переименовать или удалить
              в общей админке платформы.
            </p>
          </>
        )}
      </Modal>

      <Modal
        open={joinOpen}
        onClose={() => {
          if (busy) return;
          setJoinOpen(false);
        }}
        title="Присоединиться к серверу"
        subtitle={
          domainSuffix
            ? `Вставьте ссылку на сервер, например yh.${domainSuffix}`
            : 'Вставьте ссылку на сервер, которую дал администратор'
        }
        width="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn-ghost h-9 px-4 text-xs"
              onClick={() => setJoinOpen(false)}
              disabled={busy}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn-primary h-9 px-4 text-xs"
              onClick={joinServer}
              disabled={busy}
            >
              Войти
            </button>
          </div>
        }
      >
        <label className="block text-xs font-medium text-muted" htmlFor="server-invite">
          Ссылка на сервер
        </label>
        <input
          id="server-invite"
          className="input mt-1 font-mono"
          value={code}
          maxLength={256}
          placeholder={domainSuffix ? `https://yh.${domainSuffix}` : 'https://server.example.com'}
          onChange={(event) => setCode(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') joinServer();
          }}
        />
      </Modal>
    </>
  );
}
