import { useState } from 'react';
import {
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  PhoneOff,
  Power,
  Settings,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { LabelBadge } from './LabelBadge';
import { StatusAvatarBadge } from './StatusBadge';
import { QuickStatusMenu } from './QuickStatusMenu';
import { StatusModal } from './StatusModal';
import { isSelfMicMuted, useApp } from '../lib/store';
import { cn } from '../lib/utils';
import { primaryRole, roleLabel, useIsStaff } from '../lib/roles';
import { leaveVoice, logout, toggleDeafen, toggleMute, toggleMic } from '../lib/actions';
import { statusLabel, useActiveStatus } from '../lib/status';

function TipButton({
  label,
  active,
  danger,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="group relative">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={cn(
          'icon-btn relative h-8 w-8',
          active && 'icon-btn-active',
          danger && 'text-danger hover:text-danger',
          disabled && 'cursor-not-allowed opacity-40 hover:bg-transparent',
        )}
        aria-label={label}
      >
        {children}
      </button>
      <span className="tooltip">{label}</span>
    </div>
  );
}

export function UserBar({
  onOpenSettings,
  onOpenAdmin,
}: {
  onOpenSettings: () => void;
  onOpenAdmin: () => void;
}) {
  const me = useApp((state) => state.me);
  const roles = useApp((state) => state.roles);
  const voice = useApp((state) => state.voice);
  const settings = useApp((state) => state.settings);
  const micMuted = useApp((state) => isSelfMicMuted(state));
  const connection = useApp((state) => state.connection);
  const isStaff = useIsStaff();
  const [menuOpen, setMenuOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const status = useActiveStatus(me?.status);

  if (!me) return null;

  const inVoice = Boolean(voice.channelId);
  const primary = primaryRole(me, roles);
  const roleText = roleLabel(me, roles);

  return (
    <>
    <div
      data-quick-status-root
      className="relative flex min-w-0 items-center gap-1 border-t border-line bg-[#0d1017] px-2 py-2"
    >
      <button
        type="button"
        onClick={() => setMenuOpen((value) => !value)}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-0.5 py-0.5 text-left transition hover:bg-white/[0.04]"
        title="Статус"
        aria-expanded={menuOpen}
        aria-haspopup="menu"
      >
      <div className="relative shrink-0">
        <Avatar id={me.id} name={me.displayName} size="sm" speaking={voice.pttActive} />
        <span
          className={cn(
            'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[#0d1017]',
            connection === 'online' ? 'bg-ok' : connection === 'connecting' ? 'bg-warn' : 'bg-danger',
          )}
        />
        <StatusAvatarBadge status={me.status} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span
            className="truncate text-[13px] font-semibold text-slate-100"
            style={primary ? { color: primary.color } : undefined}
          >
            {me.displayName}
          </span>
          <LabelBadge label={me.label} />
          {me.role === 'admin' && <Shield className="h-3 w-3 shrink-0 text-accent" />}
          {me.role === 'moderator' && (
            <ShieldCheck className="h-3 w-3 shrink-0 text-ok" />
          )}
        </div>
        {status ? (
          <div className="flex items-center gap-1 truncate text-[11px] text-slate-300" title={statusLabel(status)}>
            <span className="truncate">{statusLabel(status)}</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 truncate text-[10px] uppercase tracking-wider text-muted">
            {primary && me.role === 'member' && (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: primary.color }}
              />
            )}
            {me.serverMuted ? 'микрофон отключён админом' : roleText}
          </div>
        )}
      </div>
      </button>

      <div className="flex shrink-0 items-center gap-0">
        <TipButton
          label={
            inVoice
              ? micMuted
                ? 'Включить микрофон'
                : 'Выключить микрофон'
              : micMuted
                ? 'Микрофон выключен'
                : 'Микрофон включён'
          }
          active={inVoice && !micMuted}
          danger={micMuted}
          onClick={() => (inVoice ? void toggleMic() : toggleMute())}
        >
          {micMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </TipButton>

        <TipButton
          label={voice.deafened ? 'Включить звук' : 'Выключить звук'}
          active={!voice.deafened}
          danger={voice.deafened}
          onClick={toggleDeafen}
        >
          {voice.deafened ? (
            <HeadphoneOff className="h-4 w-4" />
          ) : (
            <Headphones className="h-4 w-4" />
          )}
        </TipButton>

        {inVoice && (
          <TipButton label="Отключиться от голосового канала" danger onClick={leaveVoice}>
            <PhoneOff className="h-4 w-4" />
          </TipButton>
        )}

        {isStaff && (
          <TipButton label="Управление сервером" onClick={onOpenAdmin}>
            <Shield className="h-4 w-4" />
          </TipButton>
        )}

        <TipButton label="Настройки" onClick={onOpenSettings}>
          <Settings className="h-4 w-4" />
        </TipButton>

        <TipButton label="Выйти" onClick={logout}>
          <Power className="h-4 w-4" />
        </TipButton>
      </div>
      <QuickStatusMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onCustomize={() => {
          setMenuOpen(false);
          setStatusOpen(true);
        }}
      />
    </div>
    <StatusModal open={statusOpen} onClose={() => setStatusOpen(false)} />
    </>
  );
}
