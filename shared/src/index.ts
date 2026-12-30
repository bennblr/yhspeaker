export const APP_VERSION = '1.0.0';
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_DISPLAY_NAME = 32;
export const MAX_LABEL_LENGTH = 20;
export const MAX_STATUS_TEXT = 100;
export const MAX_CHANNEL_NAME = 32;
export const MAX_GROUP_NAME = 40;
export const MAX_ROLE_NAME = 40;
export const MIN_VOICE_PARTICIPANTS = 1;
export const MAX_VOICE_PARTICIPANTS = 150;
export const MAX_MENTION_LIST_NAME = 32;
export const MAX_MENTION_LISTS = 20;
export const MAX_MENTION_LIST_MEMBERS = 500;
export const MENTION_ALL = 'all';

export function normalizeMentionListName(raw: string): string {
  return raw
    .trim()
    .replace(/^@+/, '')
    .replace(/\s+/g, '_')
    .slice(0, MAX_MENTION_LIST_NAME);
}

export function isValidMentionListName(name: string): boolean {
  if (!name || name.length < 2 || name.length > MAX_MENTION_LIST_NAME) return false;
  if (name.toLowerCase() === MENTION_ALL) return false;
  return /^[\p{L}\p{N}_](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_])?$/u.test(name);
}

export function mentionsAllMembers(text: string): boolean {
  return /(^|[^\p{L}\p{N}_])@all(?=$|[^\p{L}\p{N}_])/iu.test(text);
}

export type BaseRole = 'admin' | 'moderator' | 'member' | 'guest';
export const BASE_ROLES: BaseRole[] = ['guest', 'member', 'moderator', 'admin'];
export const BASE_ROLE_LABELS: Record<BaseRole, string> = {
  guest: 'Гость',
  member: 'Пользователь',
  moderator: 'Модератор',
  admin: 'Админ',
};
export type ChannelType = 'voice' | 'text';

// Игровой сервер — привычные голосовые и текстовые каналы. Рабочий — чаты
// как в Slack: голосовых каналов нет, конференции запускаются внутри чатов.
export type ServerKind = 'gaming' | 'work';
export type ProducerSource = 'mic' | 'screen';
export type MediaKind = 'audio' | 'video';

export type PermissionKey =
  | 'broadcast'
  | 'moderate'
  | 'channels'
  | 'roles'
  | 'groups'
  | 'invite'
  | 'createServer';

export interface RolePermissions {
  broadcast: boolean;
  moderate: boolean;
  channels: boolean;
  roles: boolean;
  groups: boolean;
  invite: boolean;
  // Право создавать собственные серверы. Выдаётся администратором,
  // поэтому новый сервер появляется только по приглашению.
  createServer: boolean;
}

export interface Role {
  id: string;
  name: string;
  color: string;
  permissions: RolePermissions;
  createdAt: number;
}

export const NO_PERMISSIONS: RolePermissions = {
  broadcast: false,
  moderate: false,
  channels: false,
  roles: false,
  groups: false,
  invite: false,
  createServer: false,
};

export function hasPermission(
  user: { role: BaseRole; roleIds?: string[] } | null | undefined,
  roles: Role[],
  permission: PermissionKey,
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'guest') return false;
  if (user.role === 'moderator' && permission === 'moderate') return true;
  return (user.roleIds ?? []).some((id) => {
    const role = roles.find((item) => item.id === id);
    return role?.permissions[permission] === true;
  });
}

export function hasAnyPermission(
  user: { role: BaseRole; roleIds?: string[] } | null | undefined,
  roles: Role[],
): boolean {
  return (Object.keys(NO_PERMISSIONS) as PermissionKey[]).some((permission) =>
    hasPermission(user, roles, permission),
  );
}

export interface Channel {
  id: string;
  serverId: string;
  name: string;
  type: ChannelType;
  guest?: boolean;
  passwordProtected?: boolean;
  private?: boolean;
  memberIds?: string[];
  visibleRoles: BaseRole[];
  visibleRoleIds: string[];
  createdAt: number;
}

export function isChannelVisible(
  user: { id?: string; role: BaseRole; roleIds?: string[] } | null | undefined,
  channel: Pick<
    Channel,
    'guest' | 'private' | 'memberIds' | 'visibleRoles' | 'visibleRoleIds'
  >,
): boolean {
  if (!user) return false;
  // Закрытый канал видят только добавленные участники и администраторы.
  if (channel.private) {
    if (user.role === 'admin') return true;
    return Boolean(user.id && channel.memberIds?.includes(user.id));
  }
  // Видимость остальных каналов ограничивает только гостей: пользователь
  // и выше получают доступ ко всем открытым каналам сервера.
  if (user.role !== 'guest') return true;
  if (channel.guest) return true;
  return channel.visibleRoles.includes('guest');
}

export type DeviceKind = 'desktop' | 'mobile' | 'tablet';

export interface DeviceInfo {
  kind: DeviceKind;
  name: string;
}

export interface UserStatus {
  emoji: string;
  text: string;
  // Когда статус сбрасывается (мс Unix). Не задано — статус бессрочный.
  expiresAt?: number;
}

export function activeStatus(
  status: UserStatus | null | undefined,
  now = Date.now(),
): UserStatus | undefined {
  if (!status) return undefined;
  if (!status.emoji && !status.text) return undefined;
  if (typeof status.expiresAt === 'number' && status.expiresAt <= now) return undefined;
  return status;
}

export type WhisperReceiveMode = 'all' | 'selected' | 'none';

export interface OnlineUser {
  // Идентификатор аккаунта: права, группы вещания, модерация, авторство сообщений.
  id: string;
  // Идентификатор подключения: у одного аккаунта может быть несколько устройств.
  sessionId: string;
  // Сервер, на котором сейчас открыт этот клиент. Устройства одного аккаунта
  // могут смотреть разные серверы одновременно.
  serverId: string | null;
  device: DeviceKind;
  deviceName: string;
  username: string;
  displayName: string;
  label?: string;
  status?: UserStatus;
  role: BaseRole;
  roleIds: string[];
  isGuest: boolean;
  channelId: string | null;
  muted: boolean;
  serverMuted: boolean;
  deafened: boolean;
  broadcasting: boolean;
  broadcastAll: boolean;
  broadcastGroupIds: string[];
  // Приоритетное вещание: пока оно активно, слушатели слышат только вещающего.
  broadcastPriority: boolean;
  // Вещание продолжается, но звук временно не передаётся.
  broadcastSilent: boolean;
  // Шёпот слышат только выбранные получатели, согласившиеся его принимать.
  whispering: boolean;
  whisperTargetIds: string[];
  screenSharing: boolean;
  // Участник транслирует звук приложения (без изображения или вместе с ним).
  audioSharing: boolean;
  // Общий администратор платформы: права администратора на всех серверах.
  platformAdmin?: boolean;
  // Сервер, в голосовом канале которого сидит участник (может отличаться от
  // открытого сервера: просмотр другого сервера не отключает от голоса).
  voiceServerId?: string | null;
}

export interface BroadcastGroup {
  id: string;
  name: string;
  memberIds: string[];
  createdAt: number;
}

// Личный список участников для группового упоминания через @название.
export interface MentionList {
  id: string;
  name: string;
  memberIds: string[];
  createdAt: number;
}

export interface MentionMember {
  id: string;
  username: string;
  displayName: string;
  label?: string;
  role: BaseRole;
  roleIds: string[];
  online: boolean;
}

export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  label?: string;
  status?: UserStatus;
  role: BaseRole;
  roleIds: string[];
  isGuest: boolean;
  banned: boolean;
  createdAt: number;
}

export interface MessageReaction {
  emoji: string;
  userIds: string[];
}

export interface ChatMessage {
  id: string;
  channelId: string;
  userId: string;
  displayName: string;
  label?: string;
  role: BaseRole;
  text: string;
  ts: number;
  // Корень обсуждения для ответа в ветке.
  parentId?: string;
  reactions?: MessageReaction[];
  // Кому предназначено упоминание: @all, личные списки и прямые @ник.
  mentionUserIds?: string[];
}

export interface DmParticipant {
  id: string;
  displayName: string;
  label?: string;
  status?: UserStatus;
  role: BaseRole;
}

export interface DirectMessage {
  id: string;
  from: DmParticipant;
  to: DmParticipant;
  text: string;
  ts: number;
  reactions?: MessageReaction[];
}

export type ThemeMode = 'dark' | 'light';
export type SidebarDensity = 'comfortable' | 'compact';

export interface CustomChannelSection {
  id: string;
  name: string;
  channelIds: string[];
}

// Личные настройки сайдбара синхронизируются между устройствами через аккаунт.
export const USER_SIDEBAR_PREFS_VERSION = 3;

export interface UserSidebarPrefs {
  version?: number;
  collapsed: Record<string, boolean>;
  order: string[];
  width: number;
  chatWidth: number;
  favorites: string[];
  favoriteDms: string[];
  mutedChannels: string[];
  hidden: boolean;
  density: SidebarDensity;
  sections: CustomChannelSection[];
}

export const DEFAULT_USER_SIDEBAR_PREFS: UserSidebarPrefs = {
  version: USER_SIDEBAR_PREFS_VERSION,
  collapsed: { dm: true, voice: false, text: false },
  order: [],
  width: 272,
  chatWidth: 360,
  favorites: [],
  favoriteDms: [],
  mutedChannels: [],
  hidden: false,
  density: 'compact',
  sections: [],
};

export interface ActivityItem {
  id: string;
  type: 'mention' | 'reaction' | 'reply';
  channelId: string;
  channelName: string;
  channelType: ChannelType;
  channelPrivate?: boolean;
  message: ChatMessage;
  root?: ChatMessage;
  actorName?: string;
  emoji?: string;
  ts: number;
}

export interface ThreadSummary {
  root: ChatMessage;
  channelId: string;
  channelName: string;
  channelType: ChannelType;
  channelPrivate?: boolean;
  replies: ChatMessage[];
  lastReplyTs: number;
  participated: boolean;
  unread: boolean;
}

// Звуковой сигнал всем, кто сейчас в сети на сервере.
export interface PresencePing {
  from: { id: string; displayName: string; label?: string };
  ts: number;
}

export interface DmConversation {
  peer: DmParticipant;
  last: DirectMessage;
  // Количество сохранённых сообщений в переписке.
  count?: number;
  // Непрочитанные входящие сообщения для этого аккаунта.
  unread?: number;
}

export interface DmCandidate extends DmParticipant {
  online: boolean;
  isGuest: boolean;
  roleIds: string[];
  deviceName?: string;
}

// Какие события присылают уведомление пользователю. Настраивается каждым
// участником отдельно и хранится на его аккаунте.
export interface NotificationPrefs {
  direct: boolean;
  mentions: boolean;
  allMessages: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  direct: true,
  mentions: true,
  allMessages: false,
};

export type NotifyEventType = 'dm' | 'mention' | 'channel';

// Событие для локальных уведомлений клиента (тост поверх окон на ПК,
// системное уведомление в браузере и мобильном приложении).
export interface NotifyEvent {
  type: NotifyEventType;
  title: string;
  body: string;
  ts: number;
  // Для личных сообщений — идентификатор собеседника.
  userId?: string;
  // Для сообщений канала — канал и сервер, где он находится.
  channelId?: string;
  channelName?: string;
  serverId?: string;
}

export interface PublicServerConfig {
  serverName: string;
  allowGuests: boolean;
  guestInviteRequired: boolean;
  maxParticipants: number;
  version: string;
  // Можно ли создавать самостоятельные серверы со своим доменом.
  standaloneServers?: boolean;
  // Суффикс ссылок серверов, например la2speak.com для yh.la2speak.com.
  serverDomainSuffix?: string;
}

export interface ClientConfig extends PublicServerConfig {
  guestInviteCode?: string;
  maxMessageLength: number;
}

// Сервер в списке аккаунта: у каждого он свой, роль тоже вычисляется
// по членству, а не по аккаунту целиком.
export interface ServerSummary {
  id: string;
  name: string;
  kind: ServerKind;
  ownerId: string;
  role: BaseRole;
  memberCount: number;
  // Может ли этот аккаунт создать ещё один сервер (право выдано в любой из ролей).
  canCreate: boolean;
  // Код приглашения виден только тем, у кого есть право приглашать.
  inviteCode?: string;
  // Собственный домен самостоятельного сервера.
  domain?: string;
  standalone?: boolean;
  createdAt: number;
  // Сервер другой площадки, доступный только общему администратору.
  external?: boolean;
  tenantName?: string;
}

// Голосовой контекст текущего подключения: в каком канале/сервере идёт голос.
export interface VoiceContext {
  serverId: string | null;
  serverName?: string;
  channelId: string | null;
  channelName?: string;
  canBroadcast: boolean;
  groups: BroadcastGroup[];
}

export interface InitState {
  me: OnlineUser;
  users: OnlineUser[];
  channels: Channel[];
  broadcastGroups: BroadcastGroup[];
  roles: Role[];
  routerRtpCapabilities: unknown;
  config: ClientConfig;
  // Количество сохранённых сообщений по каналам: сервер хранит только хвост истории.
  messageCounts?: Record<string, number>;
  // Активный сервер подключения и все серверы, где состоит аккаунт.
  server: { id: string; name: string; kind: ServerKind; domain?: string } | null;
  servers: ServerSummary[];
  // Настройки уведомлений текущего аккаунта.
  notifications?: NotificationPrefs;
  // Личные настройки сайдбара, синхронизируемые между устройствами.
  sidebarPrefs?: UserSidebarPrefs;
  // Личные списки участников текущего сервера.
  mentionLists?: MentionList[];
  // Голосовой канал, в котором сидит этот клиент, даже если открыт другой сервер.
  voiceContext?: VoiceContext | null;
}

export interface TransportParams {
  id: string;
  iceParameters: unknown;
  iceCandidates: unknown;
  dtlsParameters: unknown;
}

export interface ConsumerParams {
  consumerId: string;
  producerId: string;
  userId: string;
  sessionId: string;
  kind: MediaKind;
  source: ProducerSource;
  rtpParameters: unknown;
  serverMuted: boolean;
}

export interface SpeakerInfo {
  userId: string;
  sessionId: string;
  volume: number;
}

export const STATS_SAMPLE_MS = 30_000;
export const STATS_BUCKET_MS = 5 * 60_000;

export interface OnlineStatsBucket {
  t: number;
  sum: number;
  samples: number;
  peak: number;
}

export interface OnlineStatsUserDay {
  userId: string;
  displayName: string;
  guest: boolean;
  seconds: number;
  sessions: number;
  lastSeen: number;
}

export interface OnlineStatsDay {
  date: string;
  buckets: OnlineStatsBucket[];
  users: Record<string, OnlineStatsUserDay>;
}

export interface OnlineStatsFile {
  version: 1;
  days: Record<string, OnlineStatsDay>;
}

export function statsDateKey(ts: number): string {
  const date = new Date(ts);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export interface OnlineStatsPoint {
  t: number;
  avg: number;
  peak: number;
}

export interface OnlineStatsUser {
  userId: string;
  displayName: string;
  guest: boolean;
  seconds: number;
  sessions: number;
  lastSeen: number;
}

export interface OnlineStatsDaySummary {
  date: string;
  peak: number;
  average: number;
  seconds: number;
  users: number;
}

export interface OnlineStatsSummary {
  from: number;
  to: number;
  bucketMs: number;
  peak: number;
  average: number;
  uniqueUsers: number;
  totalSeconds: number;
  sessions: number;
  timeline: OnlineStatsPoint[];
  daily: OnlineStatsDaySummary[];
  users: OnlineStatsUser[];
}

export function summarizeOnlineStats(
  days: OnlineStatsDay[],
  from: number,
  to: number,
): OnlineStatsSummary {
  const bucketMs = to - from > 14 * 24 * 3_600_000 ? 6 * 3_600_000 : 3_600_000;
  let peak = 0;
  let sum = 0;
  let samples = 0;
  let totalSeconds = 0;
  let sessions = 0;
  const timeline = new Map<number, { sum: number; samples: number; peak: number }>();
  const users = new Map<string, OnlineStatsUser>();
  const daily: OnlineStatsDaySummary[] = [];

  for (const day of days) {
    let dayPeak = 0;
    let daySum = 0;
    let daySamples = 0;
    let daySeconds = 0;
    for (const bucket of day.buckets) {
      if (bucket.t + STATS_BUCKET_MS <= from || bucket.t >= to) continue;
      dayPeak = Math.max(dayPeak, bucket.peak);
      daySum += bucket.sum;
      daySamples += bucket.samples;
      const key = Math.floor(bucket.t / bucketMs) * bucketMs;
      const point = timeline.get(key) ?? { sum: 0, samples: 0, peak: 0 };
      point.sum += bucket.sum;
      point.samples += bucket.samples;
      point.peak = Math.max(point.peak, bucket.peak);
      timeline.set(key, point);
    }
    for (const user of Object.values(day.users)) {
      if (user.lastSeen < from) continue;
      daySeconds += user.seconds;
      totalSeconds += user.seconds;
      sessions += user.sessions;
      const merged = users.get(user.userId);
      if (merged) {
        merged.seconds += user.seconds;
        merged.sessions += user.sessions;
        if (user.lastSeen >= merged.lastSeen) {
          merged.lastSeen = user.lastSeen;
          merged.displayName = user.displayName;
          merged.guest = user.guest;
        }
      } else {
        users.set(user.userId, { ...user });
      }
    }
    peak = Math.max(peak, dayPeak);
    sum += daySum;
    samples += daySamples;
    daily.push({
      date: day.date,
      peak: dayPeak,
      average: daySamples ? daySum / daySamples : 0,
      seconds: daySeconds,
      users: Object.keys(day.users).length,
    });
  }

  return {
    from,
    to,
    bucketMs,
    peak,
    average: samples ? sum / samples : 0,
    uniqueUsers: users.size,
    totalSeconds,
    sessions,
    timeline: [...timeline.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([t, point]) => ({
        t,
        avg: point.samples ? point.sum / point.samples : 0,
        peak: point.peak,
      })),
    daily: daily.sort((a, b) => a.date.localeCompare(b.date)),
    users: [...users.values()].sort((a, b) => b.seconds - a.seconds),
  };
}

export type AckResult = { ok: boolean; error?: string };

export interface DmListResult extends AckResult {
  conversations?: DmConversation[];
}

export interface DmHistoryResult extends AckResult {
  messages?: DirectMessage[];
}

export interface DmParticipantsResult extends AckResult {
  participants?: DmCandidate[];
}

export interface AuthorizeGuestResult extends AckResult {
  username?: string;
  password?: string;
}

export interface PingResult extends AckResult {
  cooldownMs?: number;
}

export interface ServerActionResult extends AckResult {
  serverId?: string;
  domain?: string;
  url?: string;
}

export interface ActivityListResult extends AckResult {
  items?: ActivityItem[];
}

export interface ThreadListResult extends AckResult {
  threads?: ThreadSummary[];
}

export interface MentionListsResult extends AckResult {
  lists?: MentionList[];
}

export interface MentionMembersResult extends AckResult {
  members?: MentionMember[];
}

export interface ServerToClientEvents {
  'state:init': (state: InitState) => void;
  'state:me': (me: OnlineUser) => void;
  'state:users': (users: OnlineUser[]) => void;
  'servers:update': (servers: ServerSummary[]) => void;
  'channels:update': (channels: Channel[]) => void;
  'groups:update': (groups: BroadcastGroup[]) => void;
  'roles:update': (roles: Role[]) => void;
  'config:update': (config: PublicServerConfig) => void;
  'sidebar:update': (prefs: UserSidebarPrefs) => void;
  'mentionLists:update': (lists: MentionList[]) => void;
  'chat:message': (message: ChatMessage) => void;
  'chat:updated': (message: ChatMessage) => void;
  'chat:deleted': (payload: { channelId: string; messageId: string }) => void;
  'dm:message': (message: DirectMessage) => void;
  'dm:updated': (message: DirectMessage) => void;
  'presence:ping': (payload: PresencePing) => void;
  'notify:event': (event: NotifyEvent) => void;
  'voice:transports': (payload: { send: TransportParams; recv: TransportParams }) => void;
  'voice:newConsumer': (consumer: ConsumerParams) => void;
  'voice:consumerClosed': (payload: { consumerId: string }) => void;
  'voice:activeSpeakers': (speakers: SpeakerInfo[]) => void;
  'voice:audience': (payload: { sessions: string[] }) => void;
  'voice:context': (context: VoiceContext) => void;
  'voice:kicked': (payload: { channelName: string; byName: string }) => void;
  'voice:moved': (payload: { channelId: string; channelName: string; byName: string }) => void;
  'voice:joinFailed': (payload: { message: string }) => void;
  'voice:serverMuted': (payload: { userId: string; muted: boolean }) => void;
  toast: (payload: { type: 'ok' | 'error' | 'info'; text: string }) => void;
  'session:ended': (payload: { reason: string }) => void;
  'session:token': (payload: { token: string }) => void;
}

export interface ClientToServerEvents {
  // Переключение активного сервера без переподключения: сервер присылает
  // свежий state:init, клиент пересобирает интерфейс.
  'server:select': (
    payload: { serverId: string },
    ack?: (res: AckResult) => void,
  ) => void;
  // Вход общим администратором на сервер другой площадки: возвращает ссылку
  // со временным билетом, открываемую в новой вкладке.
  'server:enter': (
    payload: { serverId?: string; domain?: string },
    ack?: (res: ServerActionResult) => void,
  ) => void;
  'server:create': (
    payload: { name: string; kind?: ServerKind; standalone?: boolean; slug?: string },
    ack?: (res: ServerActionResult) => void,
  ) => void;
  'server:join': (
    payload: { code: string },
    ack?: (res: ServerActionResult) => void,
  ) => void;
  'server:leave': (
    payload: { serverId: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'chat:send': (
    payload: { channelId: string; text: string; parentId?: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'chat:react': (
    payload: { channelId: string; messageId: string; emoji: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'dm:react': (
    payload: { peerId: string; messageId: string; emoji: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'sidebar:set': (
    payload: UserSidebarPrefs,
    ack?: (res: AckResult & { sidebarPrefs?: UserSidebarPrefs }) => void,
  ) => void;
  'mentionList:create': (
    payload: { name: string; memberIds: string[] },
    ack?: (res: MentionListsResult) => void,
  ) => void;
  'mentionList:update': (
    payload: { id: string; name: string; memberIds: string[] },
    ack?: (res: MentionListsResult) => void,
  ) => void;
  'mentionList:delete': (
    payload: { id: string },
    ack?: (res: MentionListsResult) => void,
  ) => void;
  'mentionList:members': (ack?: (res: MentionMembersResult) => void) => void;
  'activity:list': (ack?: (res: ActivityListResult) => void) => void;
  'threads:list': (ack?: (res: ThreadListResult) => void) => void;
  'thread:read': (payload: { messageId: string }) => void;
  'dm:send': (
    payload: { toUserId: string; text: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'dm:list': (ack?: (res: DmListResult) => void) => void;
  'dm:participants': (ack?: (res: DmParticipantsResult) => void) => void;
  'dm:history': (
    payload: { userId: string },
    ack?: (res: DmHistoryResult) => void,
  ) => void;
  'dm:read': (payload: { userId: string }) => void;
  'presence:ping': (ack?: (res: PingResult) => void) => void;
  'status:set': (
    payload: { emoji: string; text: string; expiresAt?: number | null },
    ack?: (res: AckResult & { status?: UserStatus }) => void,
  ) => void;
  'notify:set': (
    payload: Partial<NotificationPrefs>,
    ack?: (res: AckResult & { notifications?: NotificationPrefs }) => void,
  ) => void;
  'channel:unlock': (
    payload: { channelId: string; password: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'voice:join': (payload: { channelId: string }, ack?: (res: AckResult) => void) => void;
  'voice:leave': () => void;
  'voice:connectTransport': (
    payload: { direction: 'send' | 'recv'; dtlsParameters: unknown },
    ack?: (res: AckResult) => void,
  ) => void;
  'voice:produce': (
    payload: { kind: MediaKind; rtpParameters: unknown; source: ProducerSource },
    ack: (res: { id?: string; error?: string }) => void,
  ) => void;
  'voice:closeProducer': (payload: { producerId: string }) => void;
  'voice:resumeConsumer': (
    payload: { consumerId: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'voice:watchScreen': (
    payload: { sessionId: string; watch: boolean },
    ack?: (res: AckResult) => void,
  ) => void;
  'voice:ready': (payload: { rtpCapabilities: unknown }, ack?: (res: AckResult) => void) => void;
  'voice:setMuted': (payload: { muted: boolean }) => void;
  'voice:setDeafened': (payload: { deafened: boolean }) => void;
  'voice:setBroadcast': (
    payload: { all: boolean; groupIds: string[] },
    ack?: (res: AckResult) => void,
  ) => void;
  'voice:setBroadcastSound': (
    payload: { enabled: boolean },
    ack?: (res: AckResult) => void,
  ) => void;
  'voice:setWhisper': (
    payload: { active: boolean; targets: string[] },
    ack?: (res: AckResult) => void,
  ) => void;
  'voice:setWhisperPolicy': (
    payload: { mode: WhisperReceiveMode; allowedIds: string[] },
    ack?: (res: AckResult) => void,
  ) => void;
  'mod:serverMute': (
    payload: { userId: string; muted: boolean },
    ack?: (res: AckResult) => void,
  ) => void;
  'mod:kick': (
    payload: { userId: string; sessionId?: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'mod:ban': (
    payload: { userId: string; banned: boolean },
    ack?: (res: AckResult) => void,
  ) => void;
  'mod:deleteUser': (
    payload: { userId: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'mod:setRole': (
    payload: { userId: string; role: BaseRole },
    ack?: (res: AckResult) => void,
  ) => void;
  'mod:setLabel': (
    payload: { userId: string; label: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'mod:moveUser': (
    payload: { userId: string; sessionId?: string; channelId: string },
    ack?: (res: AckResult) => void,
  ) => void;
  'mod:setUserRoles': (
    payload: { userId: string; roleIds: string[] },
    ack?: (res: AckResult) => void,
  ) => void;
  'mod:authorizeGuest': (
    payload: { userId: string },
    ack?: (res: AuthorizeGuestResult) => void,
  ) => void;
  'admin:createChannel': (
    payload: {
      name: string;
      type: ChannelType;
      password?: string;
      private?: boolean;
      memberIds?: string[];
      visibleRoles?: BaseRole[];
      visibleRoleIds?: string[];
    },
    ack?: (res: AckResult) => void,
  ) => void;
  'admin:updateChannel': (
    payload: {
      channelId: string;
      name: string;
      password?: string;
      private?: boolean;
      memberIds?: string[];
      visibleRoles?: BaseRole[];
      visibleRoleIds?: string[];
    },
    ack?: (res: AckResult) => void,
  ) => void;
  'admin:deleteChannel': (payload: { channelId: string }, ack?: (res: AckResult) => void) => void;
  'admin:deleteMessage': (payload: { channelId: string; messageId: string }) => void;
}

export interface InterServerEvents {}

export interface SocketData {
  userId: string;
  device?: DeviceInfo;
}
