import type { UserStatus } from '@tsds/shared';
import { statusLabel, useActiveStatus } from '../lib/status';
import { cn } from '../lib/utils';

export function StatusEmoji({
  status,
  className,
}: {
  status?: UserStatus | null;
  className?: string;
}) {
  const active = useActiveStatus(status);
  if (!active) return null;
  const emoji = active.emoji || '💬';
  const title = active.text ? statusLabel(active) : 'Статус';
  return (
    <span
      className={cn('inline-block shrink-0 leading-none', className)}
      title={title}
      aria-label={title}
    >
      {emoji}
    </span>
  );
}

export function StatusText({
  status,
  className,
  withEmoji = true,
}: {
  status?: UserStatus | null;
  className?: string;
  withEmoji?: boolean;
}) {
  const active = useActiveStatus(status);
  if (!active) return null;
  const label = statusLabel(active);
  const display = withEmoji ? label : active.text;
  if (!display) return null;
  return (
    <span className={cn('truncate', className)} title={label}>
      {display}
    </span>
  );
}

export function StatusAvatarBadge({ status }: { status?: UserStatus | null }) {
  const active = useActiveStatus(status);
  if (!active) return null;
  const emoji = active.emoji || '💬';
  const label = active.text ? statusLabel(active) : 'Статус';
  return (
    <span
      className="pointer-events-none absolute -left-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full border border-[#0d1017] bg-panel2 px-0.5 text-[10px] leading-none shadow"
      title={label}
    >
      {emoji}
    </span>
  );
}
