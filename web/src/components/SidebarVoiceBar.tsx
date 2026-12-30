import { HeadphoneOff, Headphones, Mic, MicOff, PhoneOff, Power } from 'lucide-react';
import { isSelfMicMuted, useApp } from '../lib/store';
import { leaveVoice, logout, toggleDeafen, toggleMic, toggleMute } from '../lib/actions';
import { cn } from '../lib/utils';

export function SidebarVoiceBar() {
  const me = useApp((state) => state.me);
  const voice = useApp((state) => state.voice);
  const micMuted = useApp((state) => isSelfMicMuted(state));

  if (!me) return null;

  const inVoice = Boolean(voice.channelId);
  const label = inVoice
    ? micMuted
      ? 'Включить микрофон'
      : 'Выключить микрофон'
    : micMuted
      ? 'Микрофон выключен'
      : 'Микрофон включён';

  return (
    <div className="flex shrink-0 items-center gap-1.5 border-t border-line bg-panel2 px-2 py-2">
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
  );
}
