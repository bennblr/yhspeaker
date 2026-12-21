'use strict';

const card = document.getElementById('card');
const icon = document.getElementById('icon');
const titleEl = document.getElementById('title');
const bodyEl = document.getElementById('body');
const progress = document.getElementById('progress');

function iconFor(type) {
  if (type === 'mention') return { text: '@', cls: 'mention' };
  if (type === 'channel') return { text: '#', cls: 'channel' };
  return { text: '✉', cls: 'dm' };
}

card.addEventListener('click', () => {
  window.toast.click();
});

window.toast.onShow((payload) => {
  const meta = iconFor(payload.type);
  icon.textContent = meta.text;
  icon.className = `icon ${meta.cls}`;
  titleEl.textContent = typeof payload.title === 'string' ? payload.title : 'Новое сообщение';
  bodyEl.textContent = typeof payload.body === 'string' ? payload.body : '';

  // Перезапускаем анимацию появления и полосы оставшегося времени.
  card.style.animation = 'none';
  void card.offsetWidth;
  card.style.animation = '';
  const duration = Number(payload.duration) > 0 ? Number(payload.duration) : 6500;
  progress.style.animation = 'none';
  void progress.offsetWidth;
  progress.style.animation = `shrink ${duration}ms linear forwards`;
});
