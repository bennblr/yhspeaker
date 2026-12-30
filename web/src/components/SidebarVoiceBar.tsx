import { useState } from 'react';
import { createPortal } from 'react-dom';
import { HeadphoneOff, Headphones, Mic, MicOff, PhoneOff, Power } from 'lucide-react';
import { Avatar } from './Avatar';
import { LabelBadge } from './LabelBadge';
import { StatusAvatarBadge } from './StatusBadge';
import { StatusModal } from './StatusModal';
import { isSelfMicMuted, useApp } from '../lib/store';
import { leaveVoice, logout, toggleDeafen, toggleMic, toggleMute } from '../lib/actions';
import { statusLabel, useActiveStatus } from '../lib/status';
import { roleLabel } from '../lib/roles';
import { cn } from '../lib/utils';

export function SidebarVoiceBar() {
  const me = useApp((state) => state.me);
  const roles = useApp((state) => state.roles);
  const voice = useApp((state) => state.voice);
  const connection = useApp((state) => state.connection);
  const micMuted = useApp((state) => isSelfMicMuted(state));
  const [statusOpen, setStatusOpen] = useState(false);

  if (!me) return null;

  const inVoice = Boolean(voice.channelId);
  const active = useActiveStatus(me.status);
  const label = inVoice
    ? micMuted
      ? 'Включить микрофон'
      : 'Выключить микрофон'
    : micMuted
      ? 'Микрофон выключен'
      : 'Микрофон включён';

  return (
    <>
      <div className="shrink-0 border-t border-line bg-panel2">
        <button
          type="button"
          onClick={() => setStatusOpen(true)}
          className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition hover:bg-white/[0.04]"
          title="Изменить статус"
        >
          <div className="relative shrink-0">
            <Avatar id={me.id} name={me.displayName} size="sm" speaking={voice.pttActive} />
            <span
              className={cn(
                'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-panel2',
                connection === 'online'
                  ? 'bg-ok'
                  : connection === 'connecting'
                    ? 'bg-warn'
                    : 'bg-danger',
              )}
            />
            <StatusAvatarBadge status={me.status} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-slate-100">
                {me.displayName}
              </span>
              <LabelBadge label={me.label} />
            </div>
            <div className="flex items-center gap-1 truncate text-[10px]">
              {active ? (
                <span className="truncate text-slate-300" title={statusLabel(active)}>
                  {statusLabel(active)}
                </span>
              ) : (
                <span className="truncate uppercase tracking-wider text-muted">
                  {roleLabel(me, roles)}
                </span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {micMuted && (
              <span title={inVoice ? 'Микрофон выключен' : 'Микрофон выключен'}>
                <MicOff className="h-3.5 w-3.5 text-danger" />
              </span>
            )}
            {voice.deafened && (
              <span title="Звук выключен">
                <HeadphoneOff className="h-3.5 w-3.5 text-danger" />
              </span>
            )}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5 px-2 pb-2">
          <button
            type="button"
            onClick={() => (inVoice ? void toggleMic() : toggleMute())}
            title={label}
            aria-label={label}
            className={cn(
              'flex h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border px-2 text-xs font-semibold transition',
              micMuted
                ? 'border-danger/30 bg-danger/10 text-danger hover:bg-danger/15'
                : 'border-ok/25 bg-ok/10 text-ok hover:bg-ok/15',
            )}
          >
            {micMuted ? (
              <MicOff className="h-4 w-4 shrink-0" />
            ) : (
              <Mic className="h-4 w-4 shrink-0" />
            )}
            <span className="truncate">{micMuted ? 'Микрофон выкл.' : 'Микрофон'}</span>
          </button>
          <button
            type="button"
            onClick={toggleDeafen}
            title={voice.deafened ? 'Включить звук' : 'Выключить звук'}
            aria-label={voice.deafened ? 'Включить звук' : 'Выключить звук'}
            aria-pressed={!voice.deafened}
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition',
              voice.deafened
                ? 'border-danger/30 bg-danger/10 text-danger hover:bg-danger/15'
                : 'border-ok/25 bg-ok/10 text-ok hover:bg-ok/15',
            )}
          >
            {voice.deafened ? (
              <HeadphoneOff className="h-4 w-4" />
            ) : (
              <Headphones className="h-4 w-4" />
            )}
          </button>
          {inVoice && (
            <button
              type="button"
              onClick={leaveVoice}
              title="Отключиться от голосового канала"
              aria-label="Отключиться от голосового канала"
              className="icon-btn h-9 w-9 shrink-0 rounded-lg border border-danger/25 bg-danger/10 text-danger hover:bg-danger/20 hover:text-danger"
            >
              <PhoneOff className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={logout}
            title="Отключиться от сервера"
            aria-label="Отключиться от сервера"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-panel/60 text-muted transition hover:border-danger/30 hover:bg-danger/10 hover:text-danger"
          >
            <Power className="h-4 w-4" />
          </button>
        </div>
      </div>
      {createPortal(
        <StatusModal open={statusOpen} onClose={() => setStatusOpen(false)} />,
        document.body,
      )}
    </>
  );
}
