import { create } from 'zustand';
import type {
  BroadcastGroup,
  Channel,
  ChatMessage,
  ClientConfig,
  DirectMessage,
  DmConversation,
  DmParticipant,
  InitState,
  MentionList,
  OnlineUser,
  NotificationPrefs,
  Role,
  CustomChannelSection,
  ServerKind,
  ServerSummary,
  SidebarDensity,
  ThemeMode,
  UserSidebarPrefs,
  VoiceContext,
} from '@tsds/shared';
import { DEFAULT_NOTIFICATION_PREFS, DEFAULT_USER_SIDEBAR_PREFS, USER_SIDEBAR_PREFS_VERSION } from '@tsds/shared';
import { loadSettings, saveSettings, MAX_USER_VOLUME, type MicSettings } from './settings';
import { getSocket } from './socket';
import { applyTheme, loadTheme, saveTheme } from './theme';
import {
  DEFAULT_SCREEN_QUALITY,
  type ScreenAudioSource,
  type ScreenQualityId,
} from './screenShare';
import {
  CHANNEL_CHAT_DEFAULT_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  clampChannelChatWidth,
  clampSidebarWidth,
  defaultSidebarPrefs,
  hasSidebarCustomization,
  loadSidebarPrefs,
  normalizeSidebarPrefs,
  saveSidebarPrefs,
} from './sidebarPrefs';
import { isMessageMentionFor } from './mentions';

export type ToastType = 'ok' | 'error' | 'info';
export type SidebarFilter = 'all' | 'unread' | 'favorites' | 'mentions';

const SIDEBAR_FILTER_KEY = 'la2speak.sidebarFilter';

function loadSidebarFilter(): SidebarFilter {
  try {
    const value = localStorage.getItem(SIDEBAR_FILTER_KEY);
    return value === 'unread' || value === 'favorites' || value === 'mentions' ? value : 'all';
  } catch {
    return 'all';
  }
}

export interface Toast {
  id: number;
  type: ToastType;
  text: string;
}

export interface VoiceState {
  channelId: string | null;
  connecting: boolean;
  muted: boolean;
  deafened: boolean;
  pttActive: boolean;
  whisperActive: boolean;
  micReady: boolean;
  localScreen: MediaStream | null;
  // Звук демонстрации экрана: есть ли аудиодорожка и передаётся ли она сейчас.
  screenAudioAvailable: boolean;
  screenAudioEnabled: boolean;
  // Откуда взят звук показа: системный звук или конкретное окно.
  screenAudioSource: ScreenAudioSource | null;
  // Выбранное качество трансляции экрана.
  screenQuality: ScreenQualityId;
  // Трансляция звука приложения без видео.
  audioShareActive: boolean;
  audioShareEnabled: boolean;
  audioShareLabel: string;
  audioShareSource: ScreenAudioSource | null;
  // Ключи — идентификаторы подключений: у одного аккаунта может быть несколько устройств.
  remoteScreens: Record<string, MediaStream>;
  viewerSessionId: string | null;
}

export interface ChannelLock {
  channelId: string;
  channelName: string;
  action: 'select' | 'join';
}

export interface AppState {
  token: string | null;
  me: OnlineUser | null;
  users: OnlineUser[];
  channels: Channel[];
  broadcastGroups: BroadcastGroup[];
  // Личные списки участников текущего сервера.
  mentionLists: MentionList[];
  roles: Role[];
  config: ClientConfig | null;
  // Серверы, доступные аккаунту, и тот, который открыт в этом окне.
  servers: ServerSummary[];
  serverId: string | null;
  serverName: string | null;
  serverKind: ServerKind;
  // Голосовой контекст подключения: канал, сервер и права вещания могут
  // относиться к другому серверу, чем открытый сейчас.
  voiceContext: VoiceContext | null;
  connection: 'connecting' | 'online' | 'offline';
  activeChannelId: string | null;
  unlockedChannels: string[];
  channelLock: ChannelLock | null;
  messages: Record<string, ChatMessage[]>;
  // Всего сохранённых сообщений в канале: приходит с сервера, дальше считаем локально.
  messageCounts: Record<string, number>;
  unread: Record<string, number>;
  mentionUnread: Record<string, number>;
  // Личные настройки вида сайдбара: свёрнутые разделы, порядок и ширина.
  sidebarCollapsed: Record<string, boolean>;
  channelOrder: string[];
  sidebarWidth: number;
  chatWidth: number;
  sidebarHidden: boolean;
  sidebarDensity: SidebarDensity;
  favoriteChannels: string[];
  favoriteDms: string[];
  mutedChannels: string[];
  customSections: CustomChannelSection[];
  sidebarFilter: SidebarFilter;
  theme: ThemeMode;
  // Корень обсуждения, открытого в панели справа.
  openThreadId: string | null;
  // Личные чаты: сообщения по идентификатору собеседника и список переписок.
  dmMessages: Record<string, DirectMessage[]>;
  dmConversations: DmConversation[];
  dmPeer: DmParticipant | null;
  dmUnread: Record<string, number>;
  // Открыт ли экран личных чатов (список и переписка) вместо канала.
  dmOpen: boolean;
  // Настройки уведомлений аккаунта: личные, упоминания, все сообщения каналов.
  notifications: NotificationPrefs;
  speaking: string[];
  // Сырой список говорящих всего сервера: нужен оверлею, чтобы подсвечивать
  // вещающих из другого канала. Основной интерфейс использует отфильтрованный.
  speakingAll: string[];
  // Сессии вещателей, которых слышно именно этому участнику (от сервера).
  audibleBroadcasters: string[];
  localMuted: string[];
  // Индивидуальная громкость собеседников: множитель 0–2 к общему уровню.
  userVolumes: Record<string, number>;
  settings: MicSettings;
  voice: VoiceState;
  toasts: Toast[];

  setToken: (token: string | null) => void;
  applyInit: (state: InitState) => void;
  setMe: (me: OnlineUser) => void;
  applyUsers: (users: OnlineUser[]) => void;
  applyChannels: (channels: Channel[]) => void;
  setBroadcastGroups: (groups: BroadcastGroup[]) => void;
  setMentionLists: (lists: MentionList[]) => void;
  setRoles: (roles: Role[]) => void;
  setServers: (servers: ServerSummary[]) => void;
  setVoiceContext: (context: VoiceContext | null) => void;
  setConnection: (connection: AppState['connection']) => void;
  setActiveChannel: (channelId: string) => void;
  markChannelUnlocked: (channelId: string) => void;
  setChannelLock: (lock: ChannelLock | null) => void;
  clearChannelUnlocks: () => void;
  setMessages: (channelId: string, messages: ChatMessage[]) => void;
  addMessage: (message: ChatMessage) => void;
  removeMessage: (channelId: string, messageId: string) => void;
  toggleSidebarSection: (section: string) => void;
  collapseAllSections: () => void;
  moveChannel: (
    sourceId: string,
    targetId: string,
    after: boolean,
    targetSectionId?: string | null,
  ) => void;
  assignChannelToSection: (channelId: string, sectionId: string | null) => void;
  setSidebarWidth: (width: number) => void;
  setChatWidth: (width: number) => void;
  setSidebarHidden: (hidden: boolean) => void;
  setSidebarDensity: (density: SidebarDensity) => void;
  setSidebarFilter: (filter: SidebarFilter) => void;
  applySidebarPrefs: (prefs: UserSidebarPrefs) => void;
  toggleFavoriteChannel: (channelId: string) => void;
  toggleFavoriteDm: (peerId: string) => void;
  reorderFavorite: (
    kind: 'channel' | 'dm',
    sourceId: string,
    targetId: string,
    after: boolean,
  ) => void;
  toggleMuteChannel: (channelId: string) => void;
  markChannelRead: (channelId: string) => void;
  markChannelUnread: (channelId: string) => void;
  markAllRead: () => void;
  createSection: (name: string) => string | null;
  renameSection: (sectionId: string, name: string) => void;
  deleteSection: (sectionId: string) => void;
  applyChatUpdate: (message: ChatMessage) => void;
  applyDmUpdate: (message: DirectMessage) => void;
  setOpenThreadId: (messageId: string | null) => void;
  setTheme: (theme: ThemeMode) => void;
  clearMentions: (channelId: string) => void;
  clearAllMentions: () => void;
  setDmConversations: (conversations: DmConversation[]) => void;
  setDmMessages: (peerId: string, messages: DirectMessage[]) => void;
  setDmPeer: (peer: DmParticipant | null) => void;
  addDmMessage: (message: DirectMessage) => void;
  openDm: (peer: DmParticipant | null) => void;
  closeDm: () => void;
  markDmRead: (peerId: string) => void;
  setNotifications: (patch: Partial<NotificationPrefs>) => void;
  setSpeaking: (userIds: string[]) => void;
  setSpeakingAll: (userIds: string[]) => void;
  setAudibleBroadcasters: (userIds: string[]) => void;
  toggleLocalMute: (userId: string) => void;
  setUserVolume: (userId: string, volume: number) => void;
  setSettings: (patch: Partial<MicSettings>) => void;
  patchVoice: (patch: Partial<VoiceState>) => void;
  setLocalScreen: (stream: MediaStream | null) => void;
  setRemoteScreen: (sessionId: string, stream: MediaStream | null) => void;
  setViewer: (sessionId: string | null) => void;
  pushToast: (type: ToastType, text: string) => void;
  dismissToast: (id: number) => void;
  logoutLocal: () => void;
}

const lastChannel = localStorage.getItem('la2speak.lastChannel');
const LOCAL_MUTED_KEY = 'la2speak.localMuted';
const USER_VOLUMES_KEY = 'la2speak.userVolumes';
let toastSeq = 0;

function sidebarPrefsOfState(state: AppState): UserSidebarPrefs {
  return {
    version: USER_SIDEBAR_PREFS_VERSION,
    collapsed: { ...state.sidebarCollapsed },
    order: [...state.channelOrder],
    width: state.sidebarWidth,
    chatWidth: state.chatWidth,
    favorites: [...state.favoriteChannels],
    favoriteDms: [...state.favoriteDms],
    mutedChannels: [...state.mutedChannels],
    hidden: state.sidebarHidden,
    density: state.sidebarDensity,
    sections: state.customSections.map((section) => ({
      ...section,
      channelIds: [...section.channelIds],
    })),
  };
}

function sidebarFieldsOfPrefs(prefs: UserSidebarPrefs): Partial<AppState> {
  return {
    sidebarCollapsed: { ...prefs.collapsed },
    channelOrder: [...prefs.order],
    sidebarWidth: prefs.width,
    chatWidth: prefs.chatWidth,
    favoriteChannels: [...prefs.favorites],
    favoriteDms: [...prefs.favoriteDms],
    mutedChannels: [...prefs.mutedChannels],
    sidebarHidden: prefs.hidden,
    sidebarDensity: prefs.density,
    customSections: prefs.sections.map((section) => ({
      ...section,
      channelIds: [...section.channelIds],
    })),
  };
}

function commitSidebarPrefs(
  set: (partial: Partial<AppState>) => void,
  get: () => AppState,
  partial: Partial<UserSidebarPrefs>,
): void {
  const state = get();
  const next = normalizeSidebarPrefs({ ...sidebarPrefsOfState(state), ...partial });
  saveSidebarPrefs(state.me?.id, next);
  set(sidebarFieldsOfPrefs(next));
  const socket = getSocket();
  if (socket?.connected) socket.emit('sidebar:set', next);
}

function sectionIdOf(sections: CustomChannelSection[], channelId: string): string | null {
  return sections.find((section) => section.channelIds.includes(channelId))?.id ?? null;
}

const initialTheme = loadTheme();
applyTheme(initialTheme);

function loadLocalMuted(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_MUTED_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function loadUserVolumes(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(USER_VOLUMES_KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const volumes: Record<string, number> = {};
    for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
      const volume = Number(value);
      if (!id || !Number.isFinite(volume) || volume === 1) continue;
      volumes[id] = Math.max(0, Math.min(MAX_USER_VOLUME, volume));
    }
    return volumes;
  } catch {
    return {};
  }
}

function orderedChannelIds(channels: Channel[], order: string[]): string[] {
  const known = new Set(channels.map((channel) => channel.id));
  const result = order.filter((id) => known.has(id));
  const seen = new Set(result);
  for (const channel of channels) {
    if (!seen.has(channel.id)) result.push(channel.id);
  }
  return result;
}

function canOpenChannel(channel: Channel, unlocked: string[], isAdmin: boolean): boolean {
  return !channel.passwordProtected || isAdmin || unlocked.includes(channel.id);
}

function pickDefaultChannel(
  channels: Channel[],
  current: string | null,
  unlocked: string[],
  isAdmin: boolean,
): string | null {
  const available = channels.filter((channel) => canOpenChannel(channel, unlocked, isAdmin));
  if (current && available.some((channel) => channel.id === current)) return current;
  const saved = localStorage.getItem('la2speak.lastChannel');
  if (saved && available.some((channel) => channel.id === saved)) return saved;
  return available.find((channel) => channel.type === 'text')?.id ?? available[0]?.id ?? null;
}

export const useApp = create<AppState>((set, get) => ({
  token: localStorage.getItem('la2speak.token'),
  me: null,
  users: [],
  channels: [],
  broadcastGroups: [],
  mentionLists: [],
  roles: [],
  config: null,
  servers: [],
  serverId: null,
  serverName: null,
  serverKind: 'gaming',
  voiceContext: null,
  connection: 'connecting',
  activeChannelId: lastChannel,
  unlockedChannels: [],
  channelLock: null,
  messages: {},
  messageCounts: {},
  unread: {},
  mentionUnread: {},
  sidebarCollapsed: defaultSidebarPrefs().collapsed,
  channelOrder: [],
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  chatWidth: CHANNEL_CHAT_DEFAULT_WIDTH,
  sidebarHidden: false,
  sidebarDensity: DEFAULT_USER_SIDEBAR_PREFS.density,
  favoriteChannels: [],
  favoriteDms: [],
  mutedChannels: [],
  customSections: [],
  sidebarFilter: loadSidebarFilter(),
  theme: initialTheme,
  openThreadId: null,
  dmMessages: {},
  dmConversations: [],
  dmPeer: null,
  dmUnread: {},
  dmOpen: false,
  notifications: { ...DEFAULT_NOTIFICATION_PREFS },
  speaking: [],
  speakingAll: [],
  audibleBroadcasters: [],
  localMuted: loadLocalMuted(),
  userVolumes: loadUserVolumes(),
  settings: loadSettings(),
  voice: {
    channelId: null,
    connecting: false,
    muted: false,
    deafened: false,
    pttActive: false,
    whisperActive: false,
    micReady: false,
    localScreen: null,
    screenAudioAvailable: false,
    screenAudioEnabled: false,
    screenAudioSource: null,
    screenQuality: DEFAULT_SCREEN_QUALITY,
    audioShareActive: false,
    audioShareEnabled: false,
    audioShareLabel: '',
    audioShareSource: null,
    remoteScreens: {},
    viewerSessionId: null,
  },
  toasts: [],

  setToken: (token) => {
    if (token) localStorage.setItem('la2speak.token', token);
    else localStorage.removeItem('la2speak.token');
    set({ token });
  },

  applyInit: (state) => {
    const previous = get();
    const serverId = state.server?.id ?? null;
    const serverChanged = previous.serverId !== null && previous.serverId !== serverId;
    const current = serverChanged ? null : previous.activeChannelId;
    const unlockedChannels: string[] = [];
    const activeChannelId = pickDefaultChannel(
      state.channels,
      current,
      unlockedChannels,
      state.me.role === 'admin',
    );
    if (activeChannelId) localStorage.setItem('la2speak.lastChannel', activeChannelId);
    const me = state.users.find((user) => user.sessionId === state.me.sessionId) ?? state.me;
    const localPrefs = loadSidebarPrefs(me.id);
    const remoteRaw = state.sidebarPrefs;
    const remotePrefs = remoteRaw ? normalizeSidebarPrefs(remoteRaw) : null;
    const preferLocal =
      !remotePrefs ||
      (!hasSidebarCustomization(remotePrefs) && hasSidebarCustomization(localPrefs));
    const prefs = preferLocal ? localPrefs : (remotePrefs ?? localPrefs);
    saveSidebarPrefs(me.id, prefs);
    if (preferLocal && remotePrefs && hasSidebarCustomization(localPrefs)) {
      queueMicrotask(() => {
        const socket = getSocket();
        if (socket?.connected) socket.emit('sidebar:set', prefs);
      });
    }
    set({
      me,
      users: state.users,
      channels: state.channels,
      broadcastGroups: state.broadcastGroups ?? [],
      mentionLists: state.mentionLists ?? [],
      roles: state.roles ?? [],
      config: state.config,
      servers: state.servers ?? [],
      serverId,
      serverName: state.server?.name ?? null,
      serverKind: state.server?.kind ?? 'gaming',
      voiceContext:
        state.voiceContext !== undefined ? state.voiceContext : previous.voiceContext,
      connection: 'online',
      activeChannelId,
      unlockedChannels,
      channelLock: null,
      messageCounts: state.messageCounts ?? {},
      notifications: { ...DEFAULT_NOTIFICATION_PREFS, ...(state.notifications ?? {}) },
      ...sidebarFieldsOfPrefs(prefs),
      openThreadId: serverChanged ? null : previous.openThreadId,
      ...(serverChanged
        ? {
            unread: {},
            mentionUnread: {},
            dmOpen: false,
            dmPeer: null,
            dmUnread: {},
            speaking: [],
            speakingAll: [],
            ...(previous.voice.channelId ? {} : { audibleBroadcasters: [] }),
          }
        : {}),
    });
  },

  setMe: (me) => set({ me }),

  applyUsers: (users) => {
    const me = get().me;
    set({
      users,
      me: me ? (users.find((user) => user.sessionId === me.sessionId) ?? me) : null,
    });
  },

  applyChannels: (channels) => {
    const state = get();
    const unlockedChannels = state.unlockedChannels.filter((id) =>
      channels.some((channel) => channel.id === id),
    );
    const active = pickDefaultChannel(
      channels,
      state.activeChannelId,
      unlockedChannels,
      state.me?.role === 'admin',
    );
    if (active) localStorage.setItem('la2speak.lastChannel', active);
    const known = new Set(channels.map((channel) => channel.id));
    const messageCounts = Object.fromEntries(
      Object.entries(state.messageCounts).filter(([id]) => known.has(id)),
    );
    const messages = Object.fromEntries(
      Object.entries(state.messages).filter(([id]) => known.has(id)),
    );
    const unread = Object.fromEntries(
      Object.entries(state.unread).filter(([id]) => known.has(id)),
    );
    const channelOrder = state.channelOrder.filter((id) => known.has(id));
    const mentionUnread = Object.fromEntries(
      Object.entries(state.mentionUnread).filter(([id]) => known.has(id)),
    );
    const favoriteChannels = state.favoriteChannels.filter((id) => known.has(id));
    const mutedChannels = state.mutedChannels.filter((id) => known.has(id));
    const customSections = state.customSections.map((section) => ({
      ...section,
      channelIds: section.channelIds.filter((id) => known.has(id)),
    }));
    const changed =
      channelOrder.length !== state.channelOrder.length ||
      favoriteChannels.length !== state.favoriteChannels.length ||
      mutedChannels.length !== state.mutedChannels.length ||
      customSections.some(
        (section, index) =>
          section.channelIds.length !== (state.customSections[index]?.channelIds.length ?? 0),
      );
    if (changed) {
      const nextPrefs = normalizeSidebarPrefs({
        ...sidebarPrefsOfState(state),
        order: channelOrder,
        favorites: favoriteChannels,
        mutedChannels,
        sections: customSections,
      });
      saveSidebarPrefs(state.me?.id, nextPrefs);
      queueMicrotask(() => {
        const socket = getSocket();
        if (socket?.connected) socket.emit('sidebar:set', nextPrefs);
      });
    }
    set({
      channels,
      activeChannelId: active,
      unlockedChannels,
      messageCounts,
      messages,
      unread,
      mentionUnread,
      channelOrder,
      favoriteChannels,
      mutedChannels,
      customSections,
    });
  },

  setBroadcastGroups: (broadcastGroups) => set({ broadcastGroups }),

  setMentionLists: (mentionLists) => set({ mentionLists }),

  setRoles: (roles) => set({ roles }),

  setServers: (servers) => set({ servers }),

  setVoiceContext: (voiceContext) => set({ voiceContext }),

  setConnection: (connection) => set({ connection }),

  setActiveChannel: (channelId) => {
    localStorage.setItem('la2speak.lastChannel', channelId);
    set((state) => ({
      activeChannelId: channelId,
      unread: { ...state.unread, [channelId]: 0 },
      mentionUnread: { ...state.mentionUnread, [channelId]: 0 },
      dmPeer: null,
      dmOpen: false,
      openThreadId: null,
    }));
  },

  markChannelUnlocked: (channelId) => {
    set((state) => ({
      unlockedChannels: state.unlockedChannels.includes(channelId)
        ? state.unlockedChannels
        : [...state.unlockedChannels, channelId],
    }));
  },

  setChannelLock: (channelLock) => set({ channelLock }),

  clearChannelUnlocks: () => set({ unlockedChannels: [], channelLock: null }),

  setMessages: (channelId, messages) => {
    set((state) => ({
      messages: { ...state.messages, [channelId]: messages },
      // Старый сервер мог не прислать счётчики: тогда опираемся на загруженную историю.
      messageCounts:
        state.messageCounts[channelId] === undefined
          ? { ...state.messageCounts, [channelId]: messages.length }
          : state.messageCounts,
    }));
  },

  addMessage: (message) => {
    const state = get();
    const list = state.messages[message.channelId] ?? [];
    if (list.some((item) => item.id === message.id)) return;
    const next = [...list, message].slice(-300);
    const isActive = state.activeChannelId === message.channelId;
    const mentionsMe =
      !isActive &&
      message.userId !== state.me?.id &&
      isMessageMentionFor(message, state.me);
    set({
      messages: { ...state.messages, [message.channelId]: next },
      messageCounts: {
        ...state.messageCounts,
        [message.channelId]: (state.messageCounts[message.channelId] ?? list.length) + 1,
      },
      unread: isActive
        ? state.unread
        : { ...state.unread, [message.channelId]: (state.unread[message.channelId] ?? 0) + 1 },
      mentionUnread: mentionsMe
        ? {
            ...state.mentionUnread,
            [message.channelId]: (state.mentionUnread[message.channelId] ?? 0) + 1,
          }
        : state.mentionUnread,
    });
  },

  removeMessage: (channelId, messageId) => {
    const state = get();
    const list = state.messages[channelId];
    if (!list) return;
    const removed = list.filter(
      (message) => message.id === messageId || message.parentId === messageId,
    );
    if (removed.length === 0) return;
    const remaining = list.filter(
      (message) => message.id !== messageId && message.parentId !== messageId,
    );
    const count = state.messageCounts[channelId];
    const messageCounts =
      count === undefined
        ? state.messageCounts
        : {
            ...state.messageCounts,
            [channelId]: Math.max(0, count - removed.length),
          };
    set({
      messages: { ...state.messages, [channelId]: remaining },
      messageCounts,
      openThreadId: state.openThreadId === messageId ? null : state.openThreadId,
    });
  },

  applyChatUpdate: (message) => {
    const state = get();
    const list = state.messages[message.channelId];
    if (!list?.some((item) => item.id === message.id)) return;
    set({
      messages: {
        ...state.messages,
        [message.channelId]: list.map((item) => (item.id === message.id ? message : item)),
      },
    });
  },

  applyDmUpdate: (message) => {
    const state = get();
    const meId = state.me?.id;
    if (!meId) return;
    const peer = message.from.id === meId ? message.to : message.from;
    const list = state.dmMessages[peer.id];
    set({
      ...(list
        ? {
            dmMessages: {
              ...state.dmMessages,
              [peer.id]: list.map((item) => (item.id === message.id ? message : item)),
            },
          }
        : {}),
      dmConversations: state.dmConversations.map((conversation) =>
        conversation.peer.id === peer.id && conversation.last.id === message.id
          ? { ...conversation, last: message }
          : conversation,
      ),
    });
  },

  toggleSidebarSection: (section) => {
    const state = get();
    commitSidebarPrefs(set, get, {
      collapsed: {
        ...state.sidebarCollapsed,
        [section]: !state.sidebarCollapsed[section],
      },
    });
  },

  collapseAllSections: () => {
    const state = get();
    const keys = [
      'dm',
      'favorites',
      'drafts',
      'voice',
      'text',
      ...state.customSections.map((section) => section.id),
    ];
    const allCollapsed = keys.every((key) => state.sidebarCollapsed[key]);
    commitSidebarPrefs(set, get, {
      collapsed: {
        ...state.sidebarCollapsed,
        ...Object.fromEntries(keys.map((key) => [key, !allCollapsed])),
      },
    });
  },

  moveChannel: (sourceId, targetId, after, explicitTargetSection) => {
    const state = get();
    const source = state.channels.find((channel) => channel.id === sourceId);
    const target = state.channels.find((channel) => channel.id === targetId);
    if (!source || !target || sourceId === targetId) return;
    const sourceSection = sectionIdOf(state.customSections, sourceId);
    const targetSection =
      explicitTargetSection === undefined
        ? sectionIdOf(state.customSections, targetId)
        : explicitTargetSection;
    // В обычных разделах голосовые и текстовые каналы не смешиваются.
    if (sourceSection === null && targetSection === null && source.type !== target.type) return;
    const ids = orderedChannelIds(state.channels, state.channelOrder);
    const from = ids.indexOf(sourceId);
    if (from === -1) return;
    ids.splice(from, 1);
    const to = ids.indexOf(targetId);
    if (to === -1) return;
    ids.splice(after ? to + 1 : to, 0, sourceId);
    let sections = state.customSections;
    if (sourceSection !== targetSection) {
      sections = state.customSections.map((section) => ({
        ...section,
        channelIds:
          section.id === sourceSection
            ? section.channelIds.filter((id) => id !== sourceId)
            : section.id === targetSection
              ? [...section.channelIds.filter((id) => id !== sourceId), sourceId]
              : section.channelIds,
      }));
    }
    commitSidebarPrefs(set, get, { order: ids, sections });
  },

  assignChannelToSection: (channelId, sectionId) => {
    const state = get();
    if (!state.channels.some((channel) => channel.id === channelId)) return;
    if (sectionId && !state.customSections.some((section) => section.id === sectionId)) return;
    const current = sectionIdOf(state.customSections, channelId);
    if (current === sectionId) return;
    const sections = state.customSections.map((section) => ({
      ...section,
      channelIds:
        section.id === sectionId
          ? [...section.channelIds.filter((id) => id !== channelId), channelId]
          : section.channelIds.filter((id) => id !== channelId),
    }));
    commitSidebarPrefs(set, get, { sections });
  },

  setSidebarWidth: (width) => {
    const next = clampSidebarWidth(width);
    if (next === get().sidebarWidth) return;
    commitSidebarPrefs(set, get, { width: next });
  },

  setChatWidth: (width) => {
    const next = clampChannelChatWidth(width);
    if (next === get().chatWidth) return;
    commitSidebarPrefs(set, get, { chatWidth: next });
  },

  setSidebarHidden: (hidden) => {
    if (hidden === get().sidebarHidden) return;
    commitSidebarPrefs(set, get, { hidden });
  },

  setSidebarDensity: (density) => {
    if (density === get().sidebarDensity) return;
    commitSidebarPrefs(set, get, { density });
  },

  setSidebarFilter: (filter) => {
    try {
      localStorage.setItem(SIDEBAR_FILTER_KEY, filter);
    } catch {
      /* storage unavailable */
    }
    set({ sidebarFilter: filter });
  },

  applySidebarPrefs: (prefs) => {
    const state = get();
    const normalized = normalizeSidebarPrefs(prefs);
    saveSidebarPrefs(state.me?.id, normalized);
    set(sidebarFieldsOfPrefs(normalized));
  },

  toggleFavoriteChannel: (channelId) => {
    const state = get();
    if (!state.channels.some((channel) => channel.id === channelId)) return;
    const exists = state.favoriteChannels.includes(channelId);
    commitSidebarPrefs(set, get, {
      favorites: exists
        ? state.favoriteChannels.filter((id) => id !== channelId)
        : [...state.favoriteChannels, channelId],
    });
  },

  toggleFavoriteDm: (peerId) => {
    const state = get();
    const exists = state.favoriteDms.includes(peerId);
    commitSidebarPrefs(set, get, {
      favoriteDms: exists
        ? state.favoriteDms.filter((id) => id !== peerId)
        : [...state.favoriteDms, peerId],
    });
  },

  reorderFavorite: (kind, sourceId, targetId, after) => {
    const state = get();
    const list = kind === 'channel' ? [...state.favoriteChannels] : [...state.favoriteDms];
    if (sourceId === targetId) return;
    const from = list.indexOf(sourceId);
    const to = list.indexOf(targetId);
    if (from === -1 || to === -1) return;
    list.splice(from, 1);
    const targetIndex = list.indexOf(targetId);
    list.splice(after ? targetIndex + 1 : targetIndex, 0, sourceId);
    commitSidebarPrefs(set, get, kind === 'channel' ? { favorites: list } : { favoriteDms: list });
  },

  toggleMuteChannel: (channelId) => {
    const state = get();
    const exists = state.mutedChannels.includes(channelId);
    commitSidebarPrefs(set, get, {
      mutedChannels: exists
        ? state.mutedChannels.filter((id) => id !== channelId)
        : [...state.mutedChannels, channelId],
    });
  },

  markChannelRead: (channelId) => {
    const state = get();
    if (!state.unread[channelId] && !state.mentionUnread[channelId]) return;
    set({
      unread: { ...state.unread, [channelId]: 0 },
      mentionUnread: { ...state.mentionUnread, [channelId]: 0 },
    });
  },

  markChannelUnread: (channelId) => {
    const state = get();
    const muted = state.mutedChannels.includes(channelId);
    set({
      unread: { ...state.unread, [channelId]: Math.max(1, state.unread[channelId] ?? 0) },
      mentionUnread: muted ? state.mentionUnread : state.mentionUnread,
    });
  },

  markAllRead: () => {
    set((state) => ({
      unread: {},
      mentionUnread: {},
      dmUnread: {},
      dmConversations: state.dmConversations.map((conversation) => ({
        ...conversation,
        unread: 0,
      })),
    }));
  },

  createSection: (name) => {
    const trimmed = name.trim().slice(0, 60);
    if (!trimmed) return null;
    const state = get();
    const id = `sec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const sections = [...state.customSections, { id, name: trimmed, channelIds: [] }];
    commitSidebarPrefs(set, get, {
      sections,
      collapsed: { ...state.sidebarCollapsed, [id]: false },
    });
    return id;
  },

  renameSection: (sectionId, name) => {
    const trimmed = name.trim().slice(0, 60);
    if (!trimmed) return;
    const state = get();
    if (!state.customSections.some((section) => section.id === sectionId)) return;
    commitSidebarPrefs(set, get, {
      sections: state.customSections.map((section) =>
        section.id === sectionId ? { ...section, name: trimmed } : section,
      ),
    });
  },

  deleteSection: (sectionId) => {
    const state = get();
    if (!state.customSections.some((section) => section.id === sectionId)) return;
    commitSidebarPrefs(set, get, {
      sections: state.customSections.filter((section) => section.id !== sectionId),
    });
  },

  setOpenThreadId: (messageId) => set({ openThreadId: messageId }),

  setTheme: (theme) => {
    applyTheme(theme);
    saveTheme(theme);
    set({ theme });
  },

  clearMentions: (channelId) => {
    const state = get();
    if (!state.mentionUnread[channelId]) return;
    set({ mentionUnread: { ...state.mentionUnread, [channelId]: 0 } });
  },

  clearAllMentions: () => set({ mentionUnread: {} }),

  setDmConversations: (dmConversations) => {
    set((state) => {
      const dmUnread = { ...state.dmUnread };
      for (const conversation of dmConversations) {
        const viewing = state.dmOpen && state.dmPeer?.id === conversation.peer.id;
        if (viewing) dmUnread[conversation.peer.id] = 0;
        else if (typeof conversation.unread === 'number') {
          dmUnread[conversation.peer.id] = conversation.unread;
        }
      }
      return { dmConversations, dmUnread };
    });
  },

  setDmMessages: (peerId, messages) => {
    set((state) => ({
      dmMessages: { ...state.dmMessages, [peerId]: messages },
    }));
  },

  setDmPeer: (dmPeer) => {
    set((state) => ({
      dmPeer,
      dmUnread: dmPeer ? { ...state.dmUnread, [dmPeer.id]: 0 } : state.dmUnread,
    }));
  },

  openDm: (dmPeer) => {
    set((state) => ({
      dmOpen: true,
      dmPeer,
      dmUnread: dmPeer ? { ...state.dmUnread, [dmPeer.id]: 0 } : state.dmUnread,
    }));
  },

  closeDm: () => set({ dmOpen: false, dmPeer: null }),

  markDmRead: (peerId) => {
    set((state) => {
      if (!state.dmUnread[peerId]) return state;
      return { dmUnread: { ...state.dmUnread, [peerId]: 0 } };
    });
  },

  setNotifications: (patch) => {
    set((state) => ({ notifications: { ...state.notifications, ...patch } }));
  },

  addDmMessage: (message) => {
    const state = get();
    const meId = state.me?.id;
    if (!meId) return;
    const fromMe = message.from.id === meId;
    const peer = fromMe ? message.to : message.from;
    const list = state.dmMessages[peer.id] ?? [];
    if (list.some((item) => item.id === message.id)) return;
    const active = state.dmOpen && state.dmPeer?.id === peer.id;
    const previous = state.dmConversations.find((item) => item.peer.id === peer.id);
    set({
      dmMessages: { ...state.dmMessages, [peer.id]: [...list, message].slice(-300) },
      dmConversations: [
        {
          peer,
          last: message,
          count: previous ? (previous.count === undefined ? undefined : previous.count + 1) : 1,
          unread: active || fromMe ? 0 : (previous?.unread ?? 0) + 1,
        },
        ...state.dmConversations.filter((item) => item.peer.id !== peer.id),
      ],
      dmUnread:
        active || fromMe
          ? state.dmUnread
          : { ...state.dmUnread, [peer.id]: (state.dmUnread[peer.id] ?? 0) + 1 },
    });
  },

  setSpeaking: (userIds) => set({ speaking: userIds }),
  setSpeakingAll: (userIds) => set({ speakingAll: userIds }),
  setAudibleBroadcasters: (userIds) => set({ audibleBroadcasters: userIds }),

  toggleLocalMute: (userId) => {
    const state = get();
    const active = state.localMuted.includes(userId);
    const localMuted = active
      ? state.localMuted.filter((id) => id !== userId)
      : [...state.localMuted, userId];
    localStorage.setItem(LOCAL_MUTED_KEY, JSON.stringify(localMuted));
    set({ localMuted });
    state.pushToast(
      'info',
      active ? 'Звук участника снова включён' : 'Участник заглушён только у вас',
    );
  },

  setUserVolume: (userId, volume) => {
    const value = Number.isFinite(volume)
      ? Math.max(0, Math.min(MAX_USER_VOLUME, volume))
      : 1;
    const userVolumes = { ...get().userVolumes };
    if (Math.abs(value - 1) < 0.005) delete userVolumes[userId];
    else userVolumes[userId] = Math.round(value * 100) / 100;
    try {
      localStorage.setItem(USER_VOLUMES_KEY, JSON.stringify(userVolumes));
    } catch {
      /* storage unavailable */
    }
    set({ userVolumes });
  },

  setSettings: (patch) => {
    const next = { ...get().settings, ...patch };
    saveSettings(next);
    set({ settings: next });
  },

  patchVoice: (patch) => set((state) => ({ voice: { ...state.voice, ...patch } })),

  setLocalScreen: (stream) => set((state) => ({ voice: { ...state.voice, localScreen: stream } })),

  setRemoteScreen: (sessionId, stream) => {
    set((state) => {
      const remoteScreens = { ...state.voice.remoteScreens };
      if (stream) remoteScreens[sessionId] = stream;
      else delete remoteScreens[sessionId];
      return {
        voice: {
          ...state.voice,
          remoteScreens,
          viewerSessionId:
            !stream && state.voice.viewerSessionId === sessionId
              ? null
              : state.voice.viewerSessionId,
        },
      };
    });
  },

  setViewer: (sessionId) => set((state) => ({ voice: { ...state.voice, viewerSessionId: sessionId } })),

  pushToast: (type, text) => {
    const id = ++toastSeq;
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, type, text }] }));
    setTimeout(() => {
      useApp.setState((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
    }, 4500);
  },

  dismissToast: (id) => {
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },

  logoutLocal: () => {
    localStorage.removeItem('la2speak.token');
    set({
      token: null,
      me: null,
      users: [],
      channels: [],
      broadcastGroups: [],
      mentionLists: [],
      roles: [],
      config: null,
      servers: [],
      serverId: null,
      serverName: null,
      serverKind: 'gaming',
      voiceContext: null,
      connection: 'connecting',
      activeChannelId: null,
      unlockedChannels: [],
      channelLock: null,
      messages: {},
      messageCounts: {},
      unread: {},
      mentionUnread: {},
      sidebarCollapsed: defaultSidebarPrefs().collapsed,
      channelOrder: [],
      sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
      chatWidth: CHANNEL_CHAT_DEFAULT_WIDTH,
      sidebarHidden: false,
      sidebarDensity: DEFAULT_USER_SIDEBAR_PREFS.density,
      favoriteChannels: [],
      favoriteDms: [],
      mutedChannels: [],
      customSections: [],
      openThreadId: null,
      dmMessages: {},
      dmConversations: [],
      dmPeer: null,
      dmUnread: {},
      dmOpen: false,
      notifications: { ...DEFAULT_NOTIFICATION_PREFS },
      speaking: [],
      speakingAll: [],
      audibleBroadcasters: [],
      voice: {
        channelId: null,
        connecting: false,
        muted: false,
        deafened: false,
        pttActive: false,
        whisperActive: false,
        micReady: false,
        localScreen: null,
        screenAudioAvailable: false,
        screenAudioEnabled: false,
        screenAudioSource: null,
        screenQuality: DEFAULT_SCREEN_QUALITY,
        audioShareActive: false,
        audioShareEnabled: false,
        audioShareLabel: '',
        audioShareSource: null,
        remoteScreens: {},
        viewerSessionId: null,
      },
      toasts: [],
    });
  },
}));

export function isSelfMicMuted(state: Pick<AppState, 'me' | 'voice' | 'settings'>): boolean {
  if (!state.voice.channelId) return state.voice.muted || state.voice.deafened;
  return (
    Boolean(state.me?.serverMuted) ||
    state.voice.muted ||
    state.voice.deafened ||
    !state.voice.micReady ||
    (state.settings.mode === 'ptt' && !state.voice.pttActive && !state.voice.whisperActive)
  );
}

export function totalUnread(unread: Record<string, number>): number {
  return Object.values(unread).reduce((sum, value) => sum + value, 0);
}
