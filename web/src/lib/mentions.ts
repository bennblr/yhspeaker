import { mentionsAllMembers } from '@tsds/shared';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isMentionedFor(
  text: string,
  user: { username?: string; displayName?: string; role?: string } | null | undefined,
): boolean {
  if (!text || !user) return false;
  if (user.role !== 'guest' && mentionsAllMembers(text)) return true;
  for (const raw of [user.username, user.displayName]) {
    const name = raw?.trim();
    if (!name) continue;
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}_])@${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}_])`,
      'iu',
    );
    if (pattern.test(text)) return true;
  }
  return false;
}

export function isMessageMentionFor(
  message: { text: string; mentionUserIds?: string[] } | null | undefined,
  user: { id?: string; username?: string; displayName?: string; role?: string } | null | undefined,
): boolean {
  if (!message || !user) return false;
  if (message.mentionUserIds !== undefined) {
    return Boolean(user.id && message.mentionUserIds.includes(user.id));
  }
  return isMentionedFor(message.text, user);
}
