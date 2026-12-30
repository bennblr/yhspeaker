function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isMentionedFor(
  text: string,
  user: { username?: string; displayName?: string } | null | undefined,
): boolean {
  if (!text || !user) return false;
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
