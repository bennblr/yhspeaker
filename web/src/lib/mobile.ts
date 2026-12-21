import { api } from './api';
import { describeDevice } from './device';

// Мост в мобильное приложение (Android/iOS). Нативный слой добавляет объект
// La2speakAndroid до загрузки страницы и пересылает события через
// window.__la2speakNative. В обычном браузере объекта нет — модуль превращается
// в заглушку.

export type PushPlatform = 'android' | 'ios';

export interface MobileCallState {
  inCall: boolean;
  on: boolean;
  muted: boolean;
  broadcasting: boolean;
  channelName: string;
}

export type MobileEvent =
  | { type: 'mic-toggle' }
  | { type: 'voice-leave' }
  | { type: 'open-dm'; userId: string }
  | { type: 'open-channel'; channelId: string; serverId?: string }
  | { type: 'push-token'; token: string; platform?: PushPlatform }
  | { type: 'resume' }
  | { type: 'pause' }
  | { type: 'network'; online: boolean };

interface AndroidBridge {
  postMessage: (json: string) => void;
}

export interface MobileNotifyPayload {
  kind: 'dm' | 'mention' | 'channel';
  title: string;
  body: string;
  userId?: string;
  channelId?: string;
  serverId?: string;
}

export interface MobileBridge {
  isMobile: true;
  platform: string;
  /** Сообщает службе, что звонок идёт: она держит микрофон и wakelock. */
  setCallState: (state: MobileCallState) => void;
  ready: () => void;
  requestNotifications: () => void;
  requestBatteryOptimization: () => void;
  requestPushToken: () => void;
  notify: (payload: MobileNotifyPayload) => void;
  openExternal: (url: string) => void;
  onEvent: (listener: (event: MobileEvent) => void) => () => void;
}

const FCM_TOKEN_KEY = 'la2speak.fcm.token';
const PUSH_PLATFORM_KEY = 'la2speak.push.platform';

declare global {
  interface Window {
    La2speakAndroid?: AndroidBridge;
    La2speakPlatform?: string;
    __la2speakNative?: (event: MobileEvent) => void;
    __la2speakNativeQueue?: MobileEvent[];
  }
}

function currentPlatform(): PushPlatform {
  return typeof window !== 'undefined' && window.La2speakPlatform === 'ios' ? 'ios' : 'android';
}

const listeners = new Set<(event: MobileEvent) => void>();

function dispatch(event: MobileEvent): void {
  for (const listener of listeners) listener(event);
}

if (typeof window !== 'undefined') {
  const queued = window.__la2speakNativeQueue;
  window.__la2speakNative = dispatch;
  if (Array.isArray(queued)) {
    for (const event of queued.splice(0, queued.length)) dispatch(event);
  }
}

function send(command: Record<string, unknown>): void {
  try {
    window.La2speakAndroid?.postMessage(JSON.stringify(command));
  } catch {
    /* мост недоступен — страница открыта в обычном браузере */
  }
}

export const mobile: MobileBridge | null =
  typeof window !== 'undefined' && window.La2speakAndroid
    ? {
        isMobile: true,
        platform: currentPlatform(),
        setCallState: (state) => send({ type: 'call-state', state }),
        ready: () => send({ type: 'ready' }),
        requestNotifications: () => send({ type: 'request-notifications' }),
        requestBatteryOptimization: () => send({ type: 'request-battery-optimization' }),
        requestPushToken: () => send({ type: 'request-push-token' }),
        notify: (payload) => send({ type: 'notify', ...payload }),
        openExternal: (url) => send({ type: 'open-url', url }),
        onEvent: (listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      }
    : null;

export function rememberFcmToken(token: string, platform: PushPlatform = currentPlatform()): void {
  try {
    localStorage.setItem(FCM_TOKEN_KEY, token);
    localStorage.setItem(PUSH_PLATFORM_KEY, platform);
  } catch {
    /* хранилище может быть отключено */
  }
}

export function storedFcmToken(): string | null {
  try {
    return localStorage.getItem(FCM_TOKEN_KEY);
  } catch {
    return null;
  }
}

function storedPushPlatform(): PushPlatform | null {
  try {
    const value = localStorage.getItem(PUSH_PLATFORM_KEY);
    return value === 'ios' || value === 'android' ? value : null;
  } catch {
    return null;
  }
}

// Токен FCM/APNs выдаёт нативная платформа, он одинаков для установки
// приложения. Сервер привязывает его к аккаунту, чтобы отправлять личные
// сообщения через Firebase (Android) или APNs (iOS).
export async function syncFcmToken(
  apiToken: string,
  fcmToken: string,
  platform: PushPlatform = storedPushPlatform() ?? currentPlatform(),
): Promise<void> {
  if (!fcmToken) return;
  rememberFcmToken(fcmToken, platform);
  try {
    if (platform === 'ios') {
      await api.pushApns(apiToken, fcmToken, describeDevice().name);
    } else {
      await api.pushFcm(apiToken, fcmToken, describeDevice().name);
    }
  } catch {
    /* сервер может быть без Firebase/APNs или без сети — повторим при следующем входе */
  }
}

export async function syncStoredFcmToken(apiToken: string): Promise<void> {
  if (!mobile) return;
  const stored = storedFcmToken();
  if (stored) {
    await syncFcmToken(apiToken, stored, storedPushPlatform() ?? currentPlatform());
    return;
  }
  mobile.requestPushToken();
}

// Выход из аккаунта не должен оставлять уведомления прежнего пользователя.
export function forgetFcmOnLogout(apiToken: string | null): void {
  const token = storedFcmToken();
  const platform = storedPushPlatform() ?? currentPlatform();
  try {
    localStorage.removeItem(FCM_TOKEN_KEY);
    localStorage.removeItem(PUSH_PLATFORM_KEY);
  } catch {
    /* ignore */
  }
  if (!mobile || !apiToken || !token) return;
  const removal =
    platform === 'ios' ? api.pushApnsRemove(apiToken, token) : api.pushFcmRemove(apiToken, token);
  void removal.catch(() => undefined);
}
