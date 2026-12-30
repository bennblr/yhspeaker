import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Hash,
  Headphones,
  Lock,
  LogOut,
  PhoneCall,
  Users,
  Volume2,
} from 'lucide-react';
import type { Channel } from '@tsds/shared';
import { Avatar } from './Avatar';
import { Chat } from './Chat';
import { TopBarActions } from './TopBarActions';
import { BroadcastBanner, VoiceStage } from './VoiceStage';
import { useApp } from '../lib/store';
import { joinVoice, leaveVoice } from '../lib/actions';
import { desktop } from '../lib/desktop';
import { cn } from '../lib/utils';

interface DesktopInfo {
  available: boolean;
  size: number;
}

function isDesktopBrowser(): boolean {
  if (desktop || typeof window === 'undefined') return false;
  if (!/Windows/i.test(navigator.userAgent)) return false;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function DesktopDownloadBanner() {
  const [enabled] = useState(isDesktopBrowser);
  const [info, setInfo] = useState<DesktopInfo | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void fetch('/api/desktop')
      .then((response) => (response.ok ? (response.json() as Promise<DesktopInfo>) : null))
      .then((data) => {
        if (!cancelled && data?.available) setInfo(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  if (!enabled || !info) return null;
  const sizeMb = Math.max(1, Math.round(info.size / (1024 * 1024)));

  return (
    <div className="hidden items-center justify-between gap-3 border-b border-line bg-accent/[0.06] px-3 py-2 md:flex md:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        <Download className="h-4 w-4 shrink-0 text-accent" />
        <p className="min-w-0 text-xs text-slate-300">
          <span className="font-semibold text-slate-100">Приложение для Windows</span>
          <span className="text-muted">
            {' '}
            · глобальные горячие клавиши и работа в фоне · {sizeMb} МБ
          </span>
        </p>
      </div>
      <a className="btn-primary h-8 shrink-0 px-3 text-xs" href="/download/windows" download>
        Скачать .exe
      </a>
    </div>
  );
}

export function ChannelView({
  channel,
  onOpenSettings,
  onOpenAdmin,
}: {
  channel: Channel;
  onOpenSettings: () => void;
  onOpenAdmin: () => void;
}) {
  const users = useApp((state) => state.users);
  const serverKind = useApp((state) => state.serverKind);
  const voiceChannelId = useApp((state) => state.voice.channelId);
  const connected = voiceChannelId === channel.id;
  const inChannel = users.filter((user) => user.channelId === channel.id);
  const isVoice = channel.type === 'voice';
  const isWorkChat = serverKind === 'work' && channel.type === 'text';
  const conferenceActive = isWorkChat && inChannel.length > 0;
  const Icon = channel.private ? Lock : isWorkChat ? Headphones : isVoice ? Volume2 : Hash;
  const [chatExpanded, setChatExpanded] = useState(false);
  const privateMembers = channel.memberIds?.length ?? 0;
  const headerSubtitle = channel.private
    ? `Закрытый ${isVoice ? 'голосовой канал' : isWorkChat ? 'чат' : 'канал'} · участников: ${privateMembers}${connected ? ' · вы подключены' : ''}`
    : isVoice
      ? connected
        ? `Голос подключён · ${inChannel.length} в канале`
        : `${inChannel.length} в канале`
      : isWorkChat
        ? connected || conferenceActive
          ? `Конференция · участников: ${inChannel.length}`
          : 'Чат · голос включается только по кнопке'
        : 'Текстовый канал';

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg">
      <header className="hidden h-16 shrink-0 items-center justify-between gap-4 border-b border-line bg-panel/50 px-4 backdrop-blur sm:px-5 md:flex">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-panel2 text-muted">
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <h1 className="truncate text-sm font-semibold text-slate-100">{channel.name}</h1>
              {channel.private && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
                  <Lock className="h-2.5 w-2.5" />
                  Закрытый
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-muted">{headerSubtitle}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isVoice ? (
            connected ? (
              <button className="btn-ghost h-8 px-3 text-xs" onClick={leaveVoice}>
                <LogOut className="h-3.5 w-3.5" />
                Отключиться
              </button>
            ) : (
              <span className="hidden items-center gap-1.5 rounded-full border border-line bg-panel2 px-3 py-1.5 text-[11px] text-muted lg:flex">
                <span className="h-1.5 w-1.5 rounded-full bg-muted/60" />
                вы не в голосовом канале
              </span>
            )
          ) : isWorkChat ? (
            connected ? (
              <button className="btn-ghost h-8 px-3 text-xs" onClick={leaveVoice}>
                <LogOut className="h-3.5 w-3.5" />
                Отключиться
              </button>
            ) : (
              <span className="hidden items-center gap-1.5 rounded-full border border-line bg-panel2 px-3 py-1.5 text-[11px] text-muted lg:flex">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    conferenceActive ? 'bg-ok' : 'bg-muted/60',
                  )}
                />
                {conferenceActive ? 'идёт конференция' : 'голос выключен'}
              </span>
            )
          ) : (
            <span className="hidden items-center gap-1.5 rounded-full border border-line bg-panel2 px-3 py-1.5 text-[11px] text-muted lg:flex">
              <Users className="h-3.5 w-3.5" />
              {users.length} в сети
            </span>
          )}
          <TopBarActions onOpenSettings={onOpenSettings} onOpenAdmin={onOpenAdmin} />
        </div>
      </header>

      <BroadcastBanner />
      <DesktopDownloadBanner />

      {isVoice ? (
        <div className={cn('flex min-h-0 flex-1 flex-col lg:flex-row')}>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <VoiceStage channel={channel} />
          </div>
          <button
            type="button"
            onClick={() => setChatExpanded(true)}
            aria-label="Открыть чат канала на весь экран"
            className="flex shrink-0 items-center gap-2 border-t border-line bg-panel/60 px-4 py-3 text-xs font-semibold text-slate-300 transition hover:bg-panel2 lg:hidden"
          >
            <Hash className="h-3.5 w-3.5 text-muted" />
            Чат канала
            <span className="ml-auto flex items-center gap-1 text-[11px] font-medium text-muted">
              Открыть
              <ChevronUp className="h-3.5 w-3.5" />
            </span>
          </button>
          <div
            className={cn(
              'flex min-h-0 flex-col border-line lg:static lg:h-auto lg:w-[360px] lg:shrink-0 lg:border-l lg:border-t-0',
              chatExpanded
                ? 'fixed inset-0 z-40 bg-bg lg:bg-panel/40'
                : 'hidden bg-panel/40 lg:flex',
            )}
          >
            <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
              <Hash className="h-3.5 w-3.5 text-muted" />
              <span className="text-xs font-semibold text-slate-300">Чат канала</span>
              <button
                type="button"
                onClick={() => setChatExpanded(false)}
                aria-label="Свернуть чат"
                className="icon-btn ml-auto h-8 w-8 lg:hidden"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>
            <Chat channelId={channel.id} placeholder={`Сообщение в «${channel.name}»`} />
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {isWorkChat &&
            (connected ? (
              <div className="max-h-[48vh] shrink-0 overflow-y-auto border-b border-line bg-panel/25">
                <VoiceStage channel={channel} conference />
              </div>
            ) : (
              <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line bg-panel/40 px-3 py-2.5 sm:px-5">
                <span
                  className={cn(
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border',
                    conferenceActive
                      ? 'border-ok/30 bg-ok/10 text-ok'
                      : 'border-line bg-panel2 text-muted',
                  )}
                >
                  <Headphones className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-100">
                    {conferenceActive
                      ? `Идёт конференция · участников: ${inChannel.length}`
                      : 'Конференция в чате'}
                  </div>
                  <div className="text-[11px] text-muted">
                    {conferenceActive
                      ? 'Присоединитесь, чтобы слышать участников'
                      : 'Голос не включается автоматически — запустите при необходимости'}
                  </div>
                </div>
                {conferenceActive && (
                  <div className="hidden items-center -space-x-1.5 sm:flex">
                    {inChannel.slice(0, 4).map((user) => (
                      <Avatar key={user.sessionId} id={user.id} name={user.displayName} size="xs" />
                    ))}
                    {inChannel.length > 4 && (
                      <span className="flex h-6 min-w-6 items-center justify-center rounded-full border border-line bg-panel2 px-1.5 text-[10px] font-semibold text-muted">
                        +{inChannel.length - 4}
                      </span>
                    )}
                  </div>
                )}
                <button
                  className={cn('h-8 shrink-0 px-3 text-xs', conferenceActive ? 'btn-primary' : 'btn-ghost')}
                  onClick={() => void joinVoice(channel.id)}
                >
                  {conferenceActive ? (
                    <PhoneCall className="h-3.5 w-3.5" />
                  ) : (
                    <Headphones className="h-3.5 w-3.5" />
                  )}
                  {conferenceActive ? 'Присоединиться' : 'Начать конференцию'}
                </button>
              </div>
            ))}
          <Chat
            channelId={channel.id}
            placeholder={`Сообщение в #${channel.name}`}
          />
        </div>
      )}
    </div>
  );
}
