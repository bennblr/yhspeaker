import { useApp } from './store';
import { api } from './api';
import { getSocket, disconnectSocket } from './socket';
import { voice } from './voice';
import { desktop } from './desktop';
import { openScreenSharePicker } from './screenPicker';
import type { ScreenQualityId } from './screenShare';
import { forgetPushOnLogout } from './push';
import { forgetFcmOnLogout } from './mobile';
import type { MicSettings } from './settings';
import {
  hasPermission,
  type BroadcastGroup,
  type Channel,
  type DmCandidate,
  type ActivityItem,
  type NotificationPrefs,
  type OnlineUser,
  type PingResult,
  type ThreadSummary,
  type UserStatus,
} from '@tsds/shared';

type AppSnapshot = ReturnType<typeof useApp.getState>;

// Права вещания и группы слушателей относятся к голосовому серверу,
// даже если сейчас открыт другой сервер.
export function canBroadcastNow(state: AppSnapshot = useApp.getState()): boolean {
  return state.voiceContext?.serverId
    ? state.voiceContext.canBroadcast
    : hasPermission(state.me, state.roles, 'broadcast');
}

export function broadcastGroupsNow(state: AppSnapshot = useApp.getState()): BroadcastGroup[] {
  return state.voiceContext?.serverId ? state.voiceContext.groups : state.broadcastGroups;
}

export function toast(type: 'ok' | 'error' | 'info', text: string): void {
  useApp.getState().pushToast(type, text);
}

export function saveStatus(input: {
  emoji: string;
  text: string;
  expiresAt?: number | null;
}): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const socket = getSocket();
    if (!socket?.connected) {
      const error = 'Нет соединения с сервером';
      toast('error', error);
      resolve({ ok: false, error });
      return;
    }
    socket.emit(
      'status:set',
      {
        emoji: input.emoji.trim(),
        text: input.text.replace(/\s+/g, ' ').trim(),
        expiresAt: input.expiresAt ?? null,
      },
      (result) => {
        if (!result.ok) {
          const error = result.error ?? 'Не удалось сохранить статус';
          toast('error', error);
          resolve({ ok: false, error });
          return;
        }
        const state = useApp.getState();
        if (state.me) {
          state.setMe({ ...state.me, status: result.status as UserStatus | undefined });
        }
        resolve({ ok: true });
      },
    );
  });
}

export function loginWithToken(token: string): void {
  useApp.getState().setToken(token);
}

export function logout(): void {
  void api.logout().catch(() => undefined);
  forgetPushOnLogout(useApp.getState().token);
  forgetFcmOnLogout(useApp.getState().token);
  getSocket()?.disconnect();
  disconnectSocket();
  voice.reset();
  useApp.getState().logoutLocal();
}

function requiresPassword(channel: Channel): boolean {
  const state = useApp.getState();
  if (!channel.passwordProtected) return false;
  if (state.me?.role === 'admin') return false;
  return !state.unlockedChannels.includes(channel.id);
}

export function selectChannel(channelId: string): void {
  const state = useApp.getState();
  const channel = state.channels.find((item) => item.id === channelId);
  if (channel && requiresPassword(channel)) {
    state.setChannelLock({ channelId, channelName: channel.name, action: 'select' });
    return;
  }
  state.setActiveChannel(channelId);
}

export async function joinVoice(channelId: string): Promise<void> {
  const state = useApp.getState();
  const channel = state.channels.find((item) => item.id === channelId);
  if (channel && requiresPassword(channel)) {
    state.setChannelLock({ channelId, channelName: channel.name, action: 'join' });
    return;
  }
  state.setActiveChannel(channelId);
  await voice.join(channelId);
}

export function leaveVoice(): void {
  voice.leave();
}

export function canDragUser(user: OnlineUser): boolean {
  const state = useApp.getState();
  if (!user.channelId) return false;
  return user.id === state.me?.id || hasPermission(state.me, state.roles, 'moderate');
}

export function moveUserToChannel(user: OnlineUser, channel: Channel): void {
  const state = useApp.getState();
  if (channel.type !== 'voice' || !user.channelId || user.channelId === channel.id) return;
  if (user.id === state.me?.id) {
    void joinVoice(channel.id);
    return;
  }
  if (!hasPermission(state.me, state.roles, 'moderate')) {
    toast('error', 'Недостаточно прав для перемещения участников');
    return;
  }
  const socket = getSocket();
  if (!socket?.connected) {
    toast('error', 'Нет соединения с сервером');
    return;
  }
  socket.emit(
    'mod:moveUser',
    { userId: user.id, sessionId: user.sessionId, channelId: channel.id },
    (result) => {
      if (!result.ok) toast('error', result.error ?? 'Не удалось переместить участника');
      else toast('ok', `${user.displayName} → «${channel.name}»`);
    },
  );
}

export function toggleMute(): void {
  voice.setMuted(!useApp.getState().voice.muted);
}

export function toggleWhisper(): void {
  voice.toggleWhisper();
}

export function toggleDeafen(): void {
  voice.setDeafened(!useApp.getState().voice.deafened);
}

export async function toggleMic(): Promise<void> {
  const state = useApp.getState();
  if (!state.voice.channelId) {
    toast('info', 'Сначала войдите в голосовой канал');
    return;
  }
  if (!state.voice.micReady) {
    const ok = await voice.enableMic();
    if (!ok) return;
    voice.setMuted(false);
  }
  // В режиме push-to-talk кнопку нельзя удерживать: клик фиксирует передачу,
  // повторный клик выключает. Иначе кнопка выглядела бы нерабочей.
  if (useApp.getState().settings.mode === 'ptt') {
    voice.setPtt(!useApp.getState().voice.pttActive);
    return;
  }
  voice.setMuted(!useApp.getState().voice.muted);
}

export interface BroadcastState {
  all: boolean;
  groupIds: string[];
  // Приоритетное вещание: слушатели слышат только вещающего.
  priority: boolean;
}

export function setBroadcastTargets(targets: BroadcastState, successText?: string): void {
  const state = useApp.getState();
  const socket = getSocket();
  if (!socket) return;
  if (!canBroadcastNow(state)) {
    toast('error', 'Недостаточно прав для вещания во все каналы');
    return;
  }
  if (!state.voice.channelId) {
    toast('info', 'Сначала войдите в голосовой канал');
    return;
  }
  socket.emit('voice:setBroadcast', targets, (result) => {
    if (!result.ok) {
      toast('error', result.error ?? 'Не удалось переключить вещание');
      return;
    }
    if (successText) toast('ok', successText);
  });
}

function broadcastWord(priority: boolean): string {
  return priority ? 'Приоритетное вещание' : 'Вещание';
}

export function toggleBroadcastAll(priority: boolean): void {
  const state = useApp.getState();
  const me = state.me;
  if (!me) return;
  // Повторное нажатие той же клавиши выключает цель; клавиша другого режима
  // переключает вещание между обычным и приоритетным.
  const active = me.broadcastAll && me.broadcastPriority === priority;
  const all = !active;
  const groupIds = me.broadcastGroupIds;
  let message: string;
  if (all) message = `${broadcastWord(priority)} включено во все голосовые каналы`;
  else if (groupIds.length > 0) message = 'Вещание во все каналы выключено, группы остались';
  else message = 'Вещание остановлено';
  setBroadcastTargets({ all, groupIds, priority }, message);
}

export function toggleBroadcastGroup(groupId: string, priority: boolean): void {
  const state = useApp.getState();
  const me = state.me;
  if (!me) return;
  const group = broadcastGroupsNow(state).find((item) => item.id === groupId);
  if (!group) return;
  const active = me.broadcastGroupIds.includes(groupId) && me.broadcastPriority === priority;
  const groupIds = active
    ? me.broadcastGroupIds.filter((id) => id !== groupId)
    : [...me.broadcastGroupIds, groupId];
  let message: string;
  if (!active) message = `${broadcastWord(priority)} включено для группы «${group.name}»`;
  else if (me.broadcastAll || groupIds.length > 0) message = `Группа «${group.name}» убрана из вещания`;
  else message = 'Вещание остановлено';
  setBroadcastTargets({ all: me.broadcastAll, groupIds, priority }, message);
}

export function stopBroadcast(): void {
  heldBroadcastTargets.clear();
  broadcastHold = null;
  const me = useApp.getState().me;
  if (!me) return;
  setBroadcastTargets({ all: false, groupIds: [], priority: false }, 'Вещание остановлено');
}

export function setBroadcastSound(enabled: boolean): void {
  const socket = getSocket();
  if (!socket) return;
  socket.emit('voice:setBroadcastSound', { enabled }, (result) => {
    if (!result.ok) toast('error', result.error ?? 'Не удалось переключить звук вещания');
  });
}

// Режим удержания: запоминаем состояние до нажатия и возвращаем его,
// когда все удерживаемые клавиши отпущены.
let broadcastHold: BroadcastState | null = null;
const heldBroadcastTargets = new Set<string>();

function holdKey(target: string, priority: boolean): string {
  return priority ? `priority:${target}` : target;
}

export function startBroadcastHold(target: string, priority: boolean): void {
  const state = useApp.getState();
  const me = state.me;
  if (!me || !state.voice.channelId) return;
  if (!canBroadcastNow(state)) return;
  const key = holdKey(target, priority);
  if (heldBroadcastTargets.has(key)) return;
  if (heldBroadcastTargets.size === 0) {
    broadcastHold = {
      all: me.broadcastAll,
      groupIds: [...me.broadcastGroupIds],
      priority: me.broadcastPriority,
    };
  }
  heldBroadcastTargets.add(key);
  if (target === 'all') {
    setBroadcastTargets({ all: true, groupIds: [...me.broadcastGroupIds], priority });
    return;
  }
  setBroadcastTargets({
    all: me.broadcastAll,
    groupIds: me.broadcastGroupIds.includes(target)
      ? [...me.broadcastGroupIds]
      : [...me.broadcastGroupIds, target],
    priority,
  });
}

export function endBroadcastHold(target: string, priority: boolean): void {
  if (!heldBroadcastTargets.delete(holdKey(target, priority))) return;
  if (heldBroadcastTargets.size > 0) return;
  releaseBroadcastHolds();
}

export function releaseBroadcastHolds(): void {
  if (heldBroadcastTargets.size === 0 && !broadcastHold) return;
  heldBroadcastTargets.clear();
  const snapshot = broadcastHold;
  broadcastHold = null;
  if (!snapshot || !useApp.getState().voice.channelId) return;
  setBroadcastTargets(snapshot);
}

export function toggleScreenShare(): void {
  if (useApp.getState().voice.localScreen) {
    void voice.stopScreenShare();
    return;
  }
  // В браузере и в приложении с собственным выбором источника сначала
  // показываем настройки: качество и звук (выкл / система / выбранное окно).
  const hasNativePicker = Boolean(desktop?.getScreenSources && desktop.selectScreenSource);
  if (!desktop?.isDesktop || hasNativePicker) {
    openScreenSharePicker('screen');
    return;
  }
  void voice.startScreenShare();
}

export function toggleAudioShare(): void {
  const state = useApp.getState().voice;
  if (state.audioShareActive) {
    void voice.stopAudioShare();
    return;
  }
  if (!state.channelId) {
    toast('error', 'Сначала войдите в голосовой канал');
    return;
  }
  openScreenSharePicker('audio');
}

export function toggleAudioShareSound(): void {
  const state = useApp.getState().voice;
  if (!state.audioShareActive) return;
  voice.setAudioShareEnabled(!state.audioShareEnabled);
}

export function setScreenQuality(quality: ScreenQualityId): void {
  voice.setScreenQuality(quality);
}

export function toggleScreenAudio(): void {
  const state = useApp.getState().voice;
  if (!state.localScreen || !state.screenAudioAvailable) return;
  voice.setScreenAudioEnabled(!state.screenAudioEnabled);
}

export function refreshDmConversations(): void {
  const socket = getSocket();
  if (!socket?.connected) return;
  socket.emit('dm:list', (result) => {
    if (result.ok && result.conversations) {
      useApp.getState().setDmConversations(result.conversations);
    }
  });
}

export function loadDmParticipants(onLoaded: (participants: DmCandidate[]) => void): void {
  const socket = getSocket();
  if (!socket?.connected) {
    onLoaded([]);
    return;
  }
  socket.emit('dm:participants', (result) => {
    onLoaded(result.ok ? (result.participants ?? []) : []);
  });
}

export function loadDmHistory(peerId: string): void {
  const socket = getSocket();
  if (!socket?.connected) return;
  socket.emit('dm:history', { userId: peerId }, (result) => {
    if (!result.ok) {
      toast('error', result.error ?? 'Не удалось загрузить личную переписку');
      return;
    }
    useApp.getState().setDmMessages(peerId, result.messages ?? []);
  });
}

export function openDirectChat(
  peer: Pick<OnlineUser, 'id' | 'displayName' | 'label' | 'role'>,
): void {
  const participant = {
    id: peer.id,
    displayName: peer.displayName,
    label: peer.label,
    role: peer.role,
  };
  useApp.getState().openDm(participant);
  markDmRead(peer.id);
  loadDmHistory(peer.id);
}

// Возврат из переписки к списку чатов на телефоне: экран личных чатов остаётся открыт.
export function closeDirectChat(): void {
  useApp.getState().setDmPeer(null);
}

export function openDmScreen(): void {
  useApp.getState().openDm(null);
  refreshDmConversations();
}

export function closeDmScreen(): void {
  useApp.getState().closeDm();
}

export function markDmRead(peerId: string): void {
  useApp.getState().markDmRead(peerId);
  const socket = getSocket();
  if (socket?.connected) socket.emit('dm:read', { userId: peerId });
}

export function updateNotificationPrefs(patch: Partial<NotificationPrefs>): void {
  const state = useApp.getState();
  const previous = state.notifications;
  state.setNotifications(patch);
  const socket = getSocket();
  if (!socket?.connected) return;
  socket.emit('notify:set', patch, (result) => {
    if (result.ok && result.notifications) {
      useApp.getState().setNotifications(result.notifications);
      return;
    }
    useApp.getState().setNotifications(previous);
    toast('error', result.error ?? 'Не удалось сохранить настройки уведомлений');
  });
}

export function pingOnline(onResult?: (result: PingResult) => void): void {
  const socket = getSocket();
  if (!socket?.connected) {
    toast('error', 'Нет соединения с сервером');
    onResult?.({ ok: false });
    return;
  }
  socket.emit('presence:ping', (result) => {
    if (!result.ok) toast('error', result.error ?? 'Не удалось подать сигнал');
    onResult?.(result);
  });
}

export function sendDirectMessage(peerId: string, text: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const socket = getSocket();
  if (!socket?.connected) {
    toast('error', 'Нет соединения с сервером');
    return;
  }
  socket.emit('dm:send', { toUserId: peerId, text: trimmed }, (result) => {
    if (!result.ok) toast('error', result.error ?? 'Сообщение не отправлено');
  });
}

export function sendChatMessage(channelId: string, text: string, parentId?: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const socket = getSocket();
  if (!socket?.connected) {
    toast('error', 'Нет соединения с сервером');
    return;
  }
  socket.emit(
    'chat:send',
    { channelId, text: trimmed, ...(parentId ? { parentId } : {}) },
    (result) => {
      if (!result.ok) toast('error', result.error ?? 'Сообщение не отправлено');
    },
  );
}

export function toggleChatReaction(channelId: string, messageId: string, emoji: string): void {
  const socket = getSocket();
  if (!socket?.connected) {
    toast('error', 'Нет соединения с сервером');
    return;
  }
  socket.emit('chat:react', { channelId, messageId, emoji }, (result) => {
    if (!result.ok) toast('error', result.error ?? 'Не удалось изменить реакцию');
  });
}

export function toggleDmReaction(peerId: string, messageId: string, emoji: string): void {
  const socket = getSocket();
  if (!socket?.connected) {
    toast('error', 'Нет соединения с сервером');
    return;
  }
  socket.emit('dm:react', { peerId, messageId, emoji }, (result) => {
    if (!result.ok) toast('error', result.error ?? 'Не удалось изменить реакцию');
  });
}

export function loadActivity(onLoaded: (items: ActivityItem[]) => void): void {
  const socket = getSocket();
  if (!socket?.connected) {
    onLoaded([]);
    return;
  }
  socket.emit('activity:list', (result) => {
    onLoaded(result.ok ? (result.items ?? []) : []);
  });
}

export function loadThreads(onLoaded: (threads: ThreadSummary[]) => void): void {
  const socket = getSocket();
  if (!socket?.connected) {
    onLoaded([]);
    return;
  }
  socket.emit('threads:list', (result) => {
    onLoaded(result.ok ? (result.threads ?? []) : []);
  });
}

export function markThreadRead(messageId: string): void {
  const socket = getSocket();
  if (socket?.connected) socket.emit('thread:read', { messageId });
}

export function openThread(channelId: string, messageId: string): void {
  selectChannel(channelId);
  useApp.getState().setOpenThreadId(messageId);
  markThreadRead(messageId);
}

export function markAllRead(): void {
  const state = useApp.getState();
  state.markAllRead();
  const socket = getSocket();
  if (!socket?.connected) return;
  for (const conversation of state.dmConversations) {
    socket.emit('dm:read', { userId: conversation.peer.id });
  }
}

let settingsTimer: number | undefined;

export function updateSettings(patch: Partial<MicSettings>): void {
  useApp.getState().setSettings(patch);
  window.clearTimeout(settingsTimer);
  settingsTimer = window.setTimeout(() => {
    void voice.applySettings(useApp.getState().settings);
  }, 250);
}

export function openScreenViewer(sessionId: string): void {
  const state = useApp.getState();
  const previous = state.voice.viewerSessionId;
  if (previous && previous !== sessionId) voice.unwatchScreen(previous);
  state.setViewer(sessionId);
  voice.watchScreen(sessionId);
}

export function closeScreenViewer(): void {
  const state = useApp.getState();
  const viewer = state.voice.viewerSessionId;
  if (viewer) voice.unwatchScreen(viewer);
  state.setViewer(null);
}
