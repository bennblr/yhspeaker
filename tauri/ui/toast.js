'use strict';

const invoke = window.__TAURI__.core.invoke;
const listen = window.__TAURI__.event.listen;

const card = document.getElementById('card');
const icon = document.getElementById('icon');
const titleEl = document.getElementById('title');
const bodyEl = document.getElementById('body');
const progress = document.getElementById('progress');

let lastKey = '';

progress.addEventListener('animationend', () => {
  lastKey = '';
});

function iconFor(type) {
  if (type === 'mention') return { text: '@', cls: 'mention' };
  if (type === 'channel') return { text: '#', cls: 'channel' };
  return { text: '✉', cls: 'dm' };
}

function render(payload, duration) {
  if (!payload) return;
  const title = typeof payload.title === 'string' ? payload.title : 'Новое сообщение';
  const body = typeof payload.body === 'string' ? payload.body : '';
  const key = `${payload.type || 'dm'}\n${title}\n${body}`;
  if (key === lastKey) return;
  lastKey = key;

  const meta = iconFor(payload.type);
  icon.textContent = meta.text;
  icon.className = `icon ${meta.cls}`;
  titleEl.textContent = title;
  bodyEl.textContent = body;

  card.style.animation = 'none';
  void card.offsetWidth;
  card.style.animation = '';
  const ms = Number(duration) > 0 ? Number(duration) : 6500;
  progress.style.animation = 'none';
  void progress.offsetWidth;
  progress.style.animation = `shrink ${ms}ms linear forwards`;
}

card.addEventListener('click', () => {
  void invoke('toast_clicked');
});

async function boot() {
  await listen('toast:show', (event) => {
    const data = event.payload || {};
    render(data.payload, data.duration);
  });
  try {
    const snapshot = await invoke('toast_snapshot');
    if (snapshot && snapshot.payload) render(snapshot.payload, snapshot.duration);
  } catch {
    /* мост недоступен */
  }
}

void boot();
