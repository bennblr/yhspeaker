export function focusMessage(messageId: string): void {
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(messageId)
      : messageId.replace(/"/g, '\\"');
  let attempts = 0;
  const attempt = () => {
    const el = document.querySelector<HTMLElement>(`[data-message-id="${escaped}"]`);
    if (el) {
      el.scrollIntoView({ block: 'center' });
      el.classList.add('bg-accent/10', 'ring-1', 'ring-accent/40');
      window.setTimeout(() => {
        el.classList.remove('bg-accent/10', 'ring-1', 'ring-accent/40');
      }, 1400);
      return;
    }
    attempts += 1;
    if (attempts < 12) window.setTimeout(attempt, 90);
  };
  window.setTimeout(attempt, 80);
}
