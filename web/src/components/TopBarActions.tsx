import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Settings, Shield } from 'lucide-react';
import { Avatar } from './Avatar';
import { QuickStatusMenu } from './QuickStatusMenu';
import { StatusModal } from './StatusModal';
import { StatusAvatarBadge } from './StatusBadge';
import { useApp } from '../lib/store';
import { useIsStaff } from '../lib/roles';
import { cn } from '../lib/utils';

export function TopBarActions({
  onOpenSettings,
  onOpenAdmin,
}: {
  onOpenSettings: () => void;
  onOpenAdmin: () => void;
}) {
  const me = useApp((state) => state.me);
  const connection = useApp((state) => state.connection);
  const isStaff = useIsStaff();
  const [menuOpen, setMenuOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);

  if (!me) return null;

  return (
    <>
      <div className="flex shrink-0 items-center gap-0.5">
        {isStaff && (
          <button
            type="button"
            className="icon-btn h-9 w-9"
            onClick={onOpenAdmin}
            title="Управление сервером"
            aria-label="Управление сервером"
          >
            <Shield className="h-[18px] w-[18px]" />
          </button>
        )}
        <button
          type="button"
          className="icon-btn h-9 w-9"
          onClick={onOpenSettings}
          title="Настройки"
          aria-label="Настройки"
        >
          <Settings className="h-[18px] w-[18px]" />
        </button>
        <div data-quick-status-root className="relative ml-1">
          <button
            type="button"
            onClick={() => setMenuOpen((value) => !value)}
            className={cn(
              'relative flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/[0.06]',
              menuOpen && 'bg-white/[0.06]',
            )}
            title="Профиль и статус"
            aria-label="Профиль и статус"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
          >
            <span className="relative">
              <Avatar id={me.id} name={me.displayName} size="sm" />
              <span
                className={cn(
                  'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-bg',
                  connection === 'online'
                    ? 'bg-ok'
                    : connection === 'connecting'
                      ? 'bg-warn'
                      : 'bg-danger',
                )}
              />
              <StatusAvatarBadge status={me.status} />
            </span>
          </button>
          <QuickStatusMenu
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            onCustomize={() => {
              setMenuOpen(false);
              setStatusOpen(true);
            }}
          />
        </div>
      </div>
      {createPortal(
        <StatusModal open={statusOpen} onClose={() => setStatusOpen(false)} />,
        document.body,
      )}
    </>
  );
}
