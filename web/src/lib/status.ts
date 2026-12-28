import { useEffect, useState } from 'react';
import { activeStatus, type UserStatus } from '@tsds/shared';

export type StatusDuration = 'none' | '30m' | '1h' | '4h' | 'today';

export const STATUS_DURATIONS: { key: StatusDuration; label: string; ms?: number }[] = [
  { key: 'none', label: 'Не сбрасывать' },
  { key: '30m', label: '30 минут', ms: 30 * 60 * 1000 },
  { key: '1h', label: '1 час', ms: 60 * 60 * 1000 },
  { key: '4h', label: '4 часа', ms: 4 * 60 * 60 * 1000 },
  { key: 'today', label: 'До конца дня' },
];

export function expiresAtFor(duration: StatusDuration, now = Date.now()): number | undefined {
  if (duration === 'none') return undefined;
  if (duration === 'today') {
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    return end.getTime();
  }
  const ms = STATUS_DURATIONS.find((item) => item.key === duration)?.ms;
  return ms ? now + ms : undefined;
}

export const STATUS_PRESETS: { emoji: string; text: string }[] = [
  { emoji: '📅', text: 'На встрече' },
  { emoji: '🎧', text: 'В наушниках' },
  { emoji: '🏠', text: 'Работаю из дома' },
  { emoji: '🤒', text: 'Болею' },
  { emoji: '🌴', text: 'В отпуске' },
  { emoji: '🍽️', text: 'Обедаю' },
  { emoji: '📚', text: 'Учусь' },
  { emoji: '✈️', text: 'В отъезде' },
  { emoji: '🧠', text: 'Сосредоточился' },
  { emoji: '🌙', text: 'Отошёл' },
];

export const STATUS_EMOJIS = [
  '😀', '😎', '🤔', '😴', '🤒', '🥳', '😅', '🙃',
  '🙌', '👍', '👏', '🤝', '❤️', '🔥', '✅', '⭐',
  '🎧', '🎮', '💻', '📱', '📚', '📝', '📅', '🔔',
  '☕', '🍽️', '🍕', '🏠', '🚗', '✈️', '🌴', '🏖️',
  '🚀', '🧠', '💪', '🎯', '🛠️', '🔇', '⏰', '🌙',
];

export function statusLabel(status: UserStatus): string {
  return `${status.emoji} ${status.text}`.trim();
}

export function statusExpiryLabel(expiresAt: number): string {
  const date = new Date(expiresAt);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Сбросится сегодня в ${time}`;
  const day = date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  return `Сбросится ${day} в ${time}`;
}

// Статус с истечением срока: сами снимаем его с экрана, когда время вышло,
// не дожидаясь следующего обновления списка участников.
export function useActiveStatus(status?: UserStatus | null): UserStatus | undefined {
  const [now, setNow] = useState(() => Date.now());
  const expiresAt = status?.expiresAt;
  useEffect(() => {
    if (!status || !expiresAt) return undefined;
    const delay = expiresAt - Date.now();
    if (delay <= 0) return undefined;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(delay + 50, 2_000_000_000),
    );
    return () => window.clearTimeout(timer);
  }, [status, expiresAt, now]);
  return activeStatus(status, now);
}
