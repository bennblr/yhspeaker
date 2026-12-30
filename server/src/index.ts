import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { z } from 'zod';
import {
  APP_VERSION,
  BASE_ROLES,
  BASE_ROLE_LABELS,
  MAX_CHANNEL_NAME,
  MAX_DISPLAY_NAME,
  MAX_GROUP_NAME,
  MAX_LABEL_LENGTH,
  MAX_MENTION_LIST_MEMBERS,
  MAX_MENTION_LISTS,
  MAX_MESSAGE_LENGTH,
  MAX_ROLE_NAME,
  MAX_STATUS_TEXT,
  activeStatus,
  hasAnyPermission,
  hasPermission,
  isChannelVisible,
  isValidMentionListName,
  mentionsAllMembers,
  normalizeMentionListName,
  type ActivityItem,
  type BaseRole,
  type Channel,
  type ChatMessage,
  type DeviceInfo,
  type DeviceKind,
  type DirectMessage,
  type ThreadSummary,
  type DmCandidate,
  type DmParticipant,
  type MentionList,
  type MentionMember,
  type NotifyEvent,
  type NotifyEventType,
  type OnlineUser,
  type PermissionKey,
  type PingResult,
  type PresencePing,
  type Role,
  type RolePermissions,
  type ServerKind,
  type ServerSummary,
  type UserStatus,
} from '@tsds/shared';
import {
  AuthService,
  hashChannelPassword,
  verifyChannelPassword,
  type Account,
} from './auth.js';
import { config } from './config.js';
import { SessionService } from './session.js';
import { StatsRecorder } from './stats.js';
import { Store, type StoredMentionList, type StoredUser } from './store.js';
import { PushService } from './push.js';
import { FcmService } from './fcm.js';
import { ApnsService } from './apns.js';
import { platform } from './platform.js';
import { VoiceManager } from './voice.js';
import type { AppServer, AppSocket } from './types.js';

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const store = new Store(
  config.dataDir,
  config.guestInviteCode,
  config.guestInviteRequired,
  config.serverName,
);
const app = express();
const httpServer = http.createServer(app);
const io: AppServer = new Server(httpServer, {
  maxHttpBufferSize: 1_000_000,
  pingTimeout: 25_000,
});

const sessions = new SessionService(io, store);
const socketAccounts = new Map<string, Account>();
const stats = new StatsRecorder(sessions, config.dataDir);
const push = new PushService(store, config.dataDir);
const fcm = new FcmService(store);
const apns = new ApnsService(store);

const auth = new AuthService(store, config, (name) => {
  return (
    store.isIdentityTaken(name) ||
    sessions.list().some((user) => user.displayName.toLowerCase() === name.toLowerCase())
  );
});

const voice = new VoiceManager(io, config, store, sessions);

app.set('trust proxy', config.trustProxy ? 1 : false);
app.use(express.json({ limit: '64kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self), display-capture=(self)');
  next();
});

// ---------- rate limiting ----------

const attempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  entry.count += 1;
  if (entry.count > limit) {
    throw new HttpError(429, 'Слишком много попыток. Попробуйте позже');
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of attempts) {
    if (entry.resetAt <= now) attempts.delete(key);
  }
}, 60_000).unref();

// ---------- helpers ----------

const SESSION_COOKIE = 'la2speak_token';

function normalizeRequestHost(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return '';
  let host = value.trim().toLowerCase();
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    if (end >= 0) host = host.slice(0, end + 1);
  } else {
    const colon = host.indexOf(':');
    if (colon >= 0) host = host.slice(0, colon);
  }
  return host.replace(/\.$/, '');
}

function requestHost(req: Request): string {
  const forwarded = req.headers['x-forwarded-host'];
  return normalizeRequestHost(forwarded ?? req.headers.host);
}

function socketHost(socket: AppSocket): string {
  const forwarded = socket.handshake.headers['x-forwarded-host'];
  return normalizeRequestHost(forwarded ?? socket.handshake.headers.host);
}

function hostGuildId(req: Request): string | undefined {
  const host = requestHost(req);
  if (!host) return undefined;
  const guildId = platform.serverIdByDomain(host);
  if (guildId && store.serverById(guildId)) return guildId;
  if (platform.isTenantHost(host)) {
    const fallback = store.defaultServerId();
    return store.serverById(fallback) ? fallback : undefined;
  }
  return undefined;
}

function socketGuildId(socket: AppSocket): string | undefined {
  const host = socketHost(socket);
  if (!host) return undefined;
  const guildId = platform.serverIdByDomain(host);
  if (guildId && store.serverById(guildId)) return guildId;
  if (platform.isTenantHost(host)) {
    const fallback = store.defaultServerId();
    return store.serverById(fallback) ? fallback : undefined;
  }
  return undefined;
}

const SERVER_HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

// Ссылка приглашения может быть полной (https://yh.la2speak.com/...)
// или просто доменом; возвращаем домен для поиска сервера.
function domainFromLink(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(value) ? value : `https://${value}`);
    const host = url.hostname.replace(/\.$/, '');
    return SERVER_HOST_RE.test(host) ? host : null;
  } catch {
    return null;
  }
}

function serverDomain(server: { id: string; domain?: string }): string | undefined {
  if (server.domain) return server.domain;
  if (server.id === store.defaultServerId() && platform.primaryDomain) {
    return platform.primaryDomain;
  }
  return undefined;
}

function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const raw = req.headers['x-forwarded-proto'];
  const value = (Array.isArray(raw) ? raw[0] : raw) ?? '';
  return value.split(',')[0].trim() === 'https';
}

function cookieHeader(req: Request, value: string, maxAge: number): string {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (config.sessionCookieDomain) parts.push(`Domain=${config.sessionCookieDomain}`);
  if (isSecureRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  res.setHeader('Set-Cookie', cookieHeader(req, token, 30 * 24 * 3600));
}

function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader('Set-Cookie', cookieHeader(req, '', 0));
}

function sessionTokenFromRequest(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${SESSION_COOKIE}=`)) continue;
    try {
      return decodeURIComponent(trimmed.slice(SESSION_COOKIE.length + 1));
    } catch {
      return null;
    }
  }
  return null;
}

// Вход по ссылке самостоятельного сервера: если аккаунт ещё не участник,
// добавляем его как обычного пользователя и открываем этот сервер.
function bindAccountToHost(account: Account, guildId: string | undefined): Account {
  if (!guildId || account.isGuest) return account;
  const user = store.userById(account.id);
  if (!user) return account;
  if (!store.serverById(guildId)) return account;
  if (user.platformAdmin) {
    ensurePlatformAdminAccess(user.id);
  } else if (!store.membership(guildId, user.id)) {
    store.addMember(guildId, user.id, 'member');
    platform.syncMembers(guildId, store.memberIds(guildId).length);
    emitServers(user.id);
    emitServersForMembers(guildId);
  }
  if (account.serverId === guildId && !user.platformAdmin) return account;
  if (account.serverId !== guildId) store.setLastServer(user.id, guildId);
  return auth.accountFor(user, guildId);
}

function accountFromRequest(req: Request): Account {
  const token = sessionTokenFromRequest(req);
  if (!token) throw new HttpError(401, 'Требуется авторизация');
  const account = auth.verifyToken(token);
  if (!account) throw new HttpError(401, 'Сессия истекла, войдите заново');
  return bindAccountToHost(account, hostGuildId(req));
}

function rolesOf(serverId: string | null | undefined): Role[] {
  return serverId ? store.roles(serverId) : [];
}

function requirePermission(account: Account, permission: PermissionKey): void {
  if (!account.serverId || !hasPermission(account, rolesOf(account.serverId), permission)) {
    throw new HttpError(403, 'Недостаточно прав');
  }
}

function requireAnyPermission(account: Account, permissions: PermissionKey[]): void {
  const roles = rolesOf(account.serverId);
  if (
    !account.serverId ||
    !permissions.some((permission) => hasPermission(account, roles, permission))
  ) {
    throw new HttpError(403, 'Недостаточно прав');
  }
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Некорректные данные');
  }
  return parsed.data;
}

const wrap =
  (handler: (req: Request, res: Response) => Promise<void> | void) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res)).catch(next);
  };

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Логин: минимум 3 символа')
    .max(24, 'Логин: максимум 24 символа')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Логин может содержать только латиницу, цифры, _ . -'),
  password: z.string().min(6, 'Пароль: минимум 6 символов').max(128, 'Пароль слишком длинный'),
  displayName: z
    .string()
    .trim()
    .min(2, 'Имя: минимум 2 символа')
    .max(MAX_DISPLAY_NAME, `Имя: максимум ${MAX_DISPLAY_NAME} символов`)
    .optional(),
});

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Введите логин'),
  password: z.string().min(1, 'Введите пароль'),
});

const profileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, 'Имя: минимум 2 символа')
    .max(MAX_DISPLAY_NAME, `Имя: максимум ${MAX_DISPLAY_NAME} символов`),
});

const guestSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, 'Имя: минимум 2 символа')
    .max(MAX_DISPLAY_NAME, `Имя: максимум ${MAX_DISPLAY_NAME} символов`),
  inviteCode: z.string().trim().max(64).optional(),
});

const inviteModeSchema = z.object({
  inviteRequired: z.boolean(),
});

const messageSchema = z.object({
  channelId: z.string().min(1),
  text: z
    .string()
    .trim()
    .min(1, 'Сообщение пустое')
    .max(MAX_MESSAGE_LENGTH, `Сообщение длиннее ${MAX_MESSAGE_LENGTH} символов`),
  parentId: z.string().min(1).optional(),
});

const reactionSchema = z.object({
  emoji: z.string().trim().min(1).max(16),
});

const statusSchema = z.object({
  emoji: z.string().max(32, 'Слишком длинный смайлик').default(''),
  text: z.string().max(MAX_STATUS_TEXT, `Статус: максимум ${MAX_STATUS_TEXT} символов`).default(''),
  expiresAt: z.number().finite().nullable().optional(),
});

const directMessageSchema = z.object({
  toUserId: z.string().min(1),
  text: z
    .string()
    .trim()
    .min(1, 'Сообщение пустое')
    .max(MAX_MESSAGE_LENGTH, `Сообщение длиннее ${MAX_MESSAGE_LENGTH} символов`),
});

const pushSubscribeSchema = z.object({
  endpoint: z.string().trim().min(10).max(2048),
  keys: z.object({
    p256dh: z.string().trim().min(1).max(512),
    auth: z.string().trim().min(1).max(512),
  }),
  device: z.string().trim().max(40).optional(),
});

const pushUnsubscribeSchema = z.object({
  endpoint: z.string().trim().min(10).max(2048),
});

const fcmTokenSchema = z.object({
  token: z.string().trim().min(20).max(4096),
  device: z.string().trim().max(40).optional(),
});

const apnsTokenSchema = z.object({
  token: z.string().trim().min(20).max(4096),
  device: z.string().trim().max(40).optional(),
});

const channelNameSchema = z
  .string()
  .trim()
  .min(1, 'Введите название канала')
  .max(MAX_CHANNEL_NAME, `Название: максимум ${MAX_CHANNEL_NAME} символов`);

const channelPasswordSchema = z
  .string()
  .max(64, 'Пароль канала: максимум 64 символа');

const channelVisibilitySchema = {
  visibleRoles: z.array(z.enum(['admin', 'moderator', 'member', 'guest'])).max(4).optional(),
  visibleRoleIds: z.array(z.string().min(1)).max(100).optional(),
  private: z.boolean().optional(),
  memberIds: z.array(z.string().min(1)).max(500).optional(),
};

const channelSchema = z.object({
  name: channelNameSchema,
  type: z.enum(['voice', 'text']),
  password: channelPasswordSchema.optional(),
  ...channelVisibilitySchema,
});

const channelUpdateSchema = z.object({
  channelId: z.string().min(1),
  name: channelNameSchema,
  password: channelPasswordSchema.optional(),
  ...channelVisibilitySchema,
});

const unlockSchema = z.object({
  channelId: z.string().min(1),
  password: z.string().max(128, 'Слишком длинный пароль'),
});

const broadcastGroupSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Название группы: минимум 2 символа')
    .max(MAX_GROUP_NAME, `Название группы: максимум ${MAX_GROUP_NAME} символов`),
  memberIds: z
    .array(z.string().min(1))
    .min(1, 'Добавьте хотя бы одного участника')
    .max(500),
});

const rolePermissionsSchema = z.object({
  broadcast: z.boolean().default(false),
  moderate: z.boolean().default(false),
  channels: z.boolean().default(false),
  roles: z.boolean().default(false),
  groups: z.boolean().default(false),
  invite: z.boolean().default(false),
  createServer: z.boolean().default(false),
});

const roleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Название роли: минимум 2 символа')
    .max(MAX_ROLE_NAME, `Название роли: максимум ${MAX_ROLE_NAME} символов`),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Некорректный цвет роли'),
  permissions: rolePermissionsSchema,
});

function canSeeGroups(user: {
  role: Account['role'];
  roleIds?: string[];
  serverId?: string | null;
}): boolean {
  const roles = rolesOf(user.serverId);
  return (
    hasPermission(user, roles, 'groups') || hasPermission(user, roles, 'broadcast')
  );
}

function emitGroups(serverId: string): void {
  const groups = store.broadcastGroups(serverId);
  for (const user of sessions.listInServer(serverId)) {
    sessions
      .getSocket(user.sessionId)
      ?.emit('groups:update', canSeeGroups(user) ? groups : []);
  }
  sessions.emitVoiceContextForServer(serverId);
}

function channelsFor(user: {
  id?: string;
  serverId?: string | null;
  role: BaseRole;
  roleIds?: string[];
}): Channel[] {
  if (!user.serverId) return [];
  return store.channels(user.serverId).filter((channel) => isChannelVisible(user, channel));
}

// Роль участника на конкретном сервере: общий администратор — всегда админ,
// гостевая сессия без аккаунта — гость, остальные берут членство сервера.
function channelAccessView(
  user: { id: string; role: BaseRole; roleIds?: string[]; isGuest?: boolean },
  serverId: string,
): { role: BaseRole; roleIds: string[] } | null {
  const stored = store.userById(user.id);
  if (stored) return sessions.memberRoleView(serverId, user.id);
  if (user.isGuest || user.role === 'guest') return { role: 'guest', roleIds: [] };
  return null;
}

function canAccessChannelOnServer(
  user: { id: string; role: BaseRole; roleIds?: string[]; isGuest?: boolean },
  channel: Channel,
  serverId: string,
): boolean {
  if (channel.serverId !== serverId) return false;
  const view = channelAccessView(user, serverId);
  if (!view || !isChannelVisible({ id: user.id, ...view }, channel)) return false;
  if (view.role === 'admin') return true;
  const stored = store.channelById(channel.id);
  return !stored?.passwordHash || sessions.isChannelUnlocked(user.id, channel.id);
}

function canAccessChannel(
  user: { id: string; role: BaseRole; roleIds?: string[]; serverId?: string | null; isGuest?: boolean },
  channel: Channel,
): boolean {
  // Каналы другого сервера не существуют для этой сессии.
  if (!user.serverId || channel.serverId !== user.serverId) return false;
  return canAccessChannelOnServer(user, channel, channel.serverId);
}

function normalizeVisibility(
  serverId: string,
  input: {
    visibleRoles?: BaseRole[];
    visibleRoleIds?: string[];
    private?: boolean;
    memberIds?: string[];
  },
  fallback?: { private?: boolean; memberIds?: string[] },
): {
  visibleRoles: BaseRole[];
  visibleRoleIds: string[];
  private: boolean;
  memberIds: string[];
} {
  const visibleRoles = [...new Set(input.visibleRoles ?? BASE_ROLES)];
  const knownRoles = new Set(store.roles(serverId).map((role) => role.id));
  const visibleRoleIds = [...new Set(input.visibleRoleIds ?? [])].filter((id) =>
    knownRoles.has(id),
  );
  const isPrivate = input.private ?? fallback?.private ?? false;
  const members = new Set(store.memberIds(serverId));
  const memberIds = isPrivate
    ? [...new Set(input.memberIds ?? fallback?.memberIds ?? [])].filter((id) =>
        members.has(id),
      )
    : [];
  return { visibleRoles, visibleRoleIds, private: isPrivate, memberIds };
}

function emitChannels(serverId: string): void {
  for (const user of sessions.listInServer(serverId)) {
    sessions.getSocket(user.sessionId)?.emit('channels:update', channelsFor(user));
  }
}

// После смены роли или видимости канала отключает тех, кто потерял доступ.
async function enforceChannelAccess(): Promise<void> {
  for (const user of sessions.list()) {
    if (!user.channelId) continue;
    const channel = store.channelById(user.channelId);
    if (!channel) continue;
    const dto = store
      .channels(channel.serverId)
      .find((item) => item.id === channel.id);
    if (!dto || canAccessChannelOnServer(user, dto, channel.serverId)) continue;
    await voice.kick(user.sessionId, 'система');
    sessions.getSocket(user.sessionId)?.emit('toast', {
      type: 'info',
      text: `Канал «${channel.name}» больше не доступен вам`,
    });
  }
}

// Роль и метка аккаунта зависят от сервера; для офлайн-собеседника берём
// тот общий сервер, где он состоит.
function memberView(userId: string): { role: BaseRole; roleIds: string[]; label?: string } {
  const membership = store.membership(store.preferredServerId(userId), userId);
  return {
    role: membership?.role ?? 'guest',
    roleIds: membership ? [...membership.roleIds] : [],
    label: membership?.label,
  };
}

// Собеседник личного чата: сначала берём живое подключение, чтобы ник и метка
// были актуальными, а для офлайн-аккаунта — сохранённый профиль.
function dmParticipant(userId: string): DmParticipant | null {
  const online = sessions.sessionsOf(userId)[0];
  if (online) {
    return {
      id: online.id,
      displayName: online.displayName,
      label: online.label,
      status: activeStatus(online.status),
      role: online.role,
    };
  }
  const stored = store.userById(userId);
  if (!stored) return null;
  const view = memberView(userId);
  return {
    id: stored.id,
    displayName: stored.displayName,
    label: view.label,
    status: activeStatus(stored.status),
    role: view.role,
  };
}

const notifyStreams = new Map<string, Set<Response>>();

function removeNotifyStream(userId: string, stream: Response): void {
  const set = notifyStreams.get(userId);
  if (!set) return;
  set.delete(stream);
  if (set.size === 0) notifyStreams.delete(userId);
}

function emitNotify(userId: string, event: NotifyEvent): void {
  for (const target of sessions.socketsOf(userId)) target.emit('notify:event', event);
  const streams = notifyStreams.get(userId);
  if (!streams || streams.size === 0) return;
  const payload = JSON.stringify(event);
  for (const stream of [...streams]) {
    try {
      stream.write(`event: notify\ndata: ${payload}\n\n`);
    } catch {
      removeNotifyStream(userId, stream);
    }
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Имя списка может содержать точку и дефис: не считаем префикс совпадением,
// если дальше продолжается токен того же упоминания.
function mentionsListName(text: string, name: string): boolean {
  const pattern = new RegExp(
    `(^|[^\\p{L}\\p{N}_])@${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}_.-]|[.-](?=$|[^\\p{L}\\p{N}_]))`,
    'iu',
  );
  return pattern.test(text);
}

// Упоминание — «@логин» или «@ник» отдельным словом, без учёта регистра.
function isMentioned(text: string, names: (string | undefined)[]): boolean {
  for (const raw of names) {
    const name = raw?.trim();
    if (!name) continue;
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_])@${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}_])`, 'iu');
    if (pattern.test(text)) return true;
  }
  return false;
}

function publicMentionList(list: StoredMentionList): MentionList {
  return {
    id: list.id,
    name: list.name,
    memberIds: [...list.memberIds],
    createdAt: list.createdAt,
  };
}

function mentionListsFor(ownerId: string, serverId: string | null | undefined): MentionList[] {
  if (!serverId) return [];
  return store.mentionLists(ownerId, serverId).map(publicMentionList);
}

function mentionMemberDirectory(serverId: string): MentionMember[] {
  const members: MentionMember[] = [];
  for (const user of store.serverMembers(serverId)) {
    if (user.banned) continue;
    const view = sessions.memberRoleView(serverId, user.id);
    if (!view) continue;
    const online = sessions
      .sessionsOf(user.id)
      .some((session) => sessions.inServerContext(session, serverId));
    members.push({
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      ...(view.label ? { label: view.label } : {}),
      role: view.role,
      roleIds: view.roleIds,
      online,
    });
  }
  return members.sort((left, right) => left.displayName.localeCompare(right.displayName, 'ru'));
}

// Кому адресовано сообщение: @all, личные списки отправителя и прямые @ник/@имя.
// Результат сохраняется в сообщении, потому что получатель не знает чужие списки.
function resolveMentionUserIds(
  text: string,
  authorId: string,
  serverId: string,
): string[] | undefined {
  const members = new Map<string, StoredUser>();
  for (const id of store.memberIds(serverId)) {
    if (id === authorId) continue;
    const user = store.userById(id);
    if (user && !user.banned) members.set(id, user);
  }

  const result = new Set<string>();
  if (mentionsAllMembers(text)) {
    for (const id of members.keys()) result.add(id);
  }
  for (const [id, user] of members) {
    if (isMentioned(text, [user.username, user.displayName])) result.add(id);
  }
  for (const list of store.mentionLists(authorId, serverId)) {
    if (!mentionsListName(text, list.name)) continue;
    for (const id of list.memberIds) {
      if (members.has(id)) result.add(id);
    }
  }
  return result.size > 0 ? [...result] : undefined;
}

function emitMentionLists(userId: string, serverId: string): MentionList[] {
  const lists = mentionListsFor(userId, serverId);
  for (const target of sessions.socketsOf(userId)) {
    if (sessions.get(target.id)?.serverId === serverId) {
      target.emit('mentionLists:update', lists);
    }
  }
  return lists;
}

// Аккаунты общих серверов плюс гости, которые есть только в живых сессиях.
// Офлайн-аккаунты остаются в списке: сообщение сохранится и дойдёт при входе.
function dmCandidates(userId: string): DmCandidate[] {
  const onlineByUser = new Map<string, OnlineUser>();
  for (const session of sessions.list()) {
    if (session.id !== userId && !onlineByUser.has(session.id)) {
      onlineByUser.set(session.id, session);
    }
  }

  const myServers = new Set(store.membershipsOf(userId).map((membership) => membership.serverId));
  const shared = store.sharedServerUserIds(userId);
  const candidates = new Map<string, DmCandidate>();
  for (const user of store.users()) {
    if (user.id === userId || user.banned || !shared.has(user.id)) continue;
    const online = onlineByUser.get(user.id);
    const membership = store
      .membershipsOf(user.id)
      .find((item) => myServers.has(item.serverId));
    candidates.set(user.id, {
      id: user.id,
      displayName: online?.displayName ?? user.displayName,
      label: membership?.label,
      status: activeStatus(online?.status ?? user.status),
      role: membership?.role ?? 'guest',
      isGuest: false,
      roleIds: membership ? [...membership.roleIds] : [],
      online: Boolean(online),
      deviceName: online?.deviceName,
    });
  }

  for (const online of onlineByUser.values()) {
    if (candidates.has(online.id) || store.userById(online.id)) continue;
    if (!online.serverId || !myServers.has(online.serverId)) continue;
    candidates.set(online.id, {
      id: online.id,
      displayName: online.displayName,
      label: online.label,
      status: activeStatus(online.status),
      role: online.role,
      isGuest: online.isGuest,
      roleIds: online.roleIds,
      online: true,
      deviceName: online.deviceName,
    });
  }

  return [...candidates.values()].sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return a.displayName.localeCompare(b.displayName, 'ru');
  });
}

function channelSockets(channel: Channel) {
  return sessions
    .list()
    .filter((user) => canAccessChannel(user, channel))
    .map((user) => sessions.getSocket(user.sessionId));
}

function emitRoles(serverId: string): void {
  for (const user of sessions.listInServer(serverId)) {
    sessions.getSocket(user.sessionId)?.emit('roles:update', store.roles(serverId));
  }
  sessions.emitVoiceContextForServer(serverId);
}

function applyRoleLoss(userId: string, serverId: string, roleIds: string[]): void {
  if (sessions.hasAccount(userId)) {
    sessions.updateAccountInServer(userId, serverId, { roleIds });
  }
}

function groupMembers(serverId: string, ids: string[]): string[] {
  const members = [...new Set(ids)].filter((id) =>
    Boolean(store.membership(serverId, id)),
  );
  if (members.length === 0) {
    throw new HttpError(400, 'Выберите хотя бы одного зарегистрированного участника');
  }
  return members;
}

function publicConfig() {
  return {
    serverName: config.serverName,
    allowGuests: config.allowGuests,
    guestInviteRequired: store.guestInviteRequired,
    maxParticipants: config.maxParticipants,
    version: APP_VERSION,
    standaloneServers: platform.enabled,
    serverDomainSuffix:
      config.sessionCookieDomain.replace(/^\./, '') || platform.domainSuffix,
  };
}

function clientConfigFor(account: Account) {
  return {
    ...publicConfig(),
    guestInviteCode: hasPermission(account, rolesOf(account.serverId), 'invite')
      ? store.inviteCode
      : undefined,
    maxMessageLength: MAX_MESSAGE_LENGTH,
  };
}

function emitConfig(): void {
  io.emit('config:update', publicConfig());
}

// ---------- серверы аккаунта ----------

function serverSummaries(account: Account): ServerSummary[] {
  const storedUser = account.isGuest ? undefined : store.userById(account.id);
  if (storedUser?.platformAdmin) {
    const local: ServerSummary[] = store.servers().map((server) => ({
      id: server.id,
      name: server.name,
      kind: server.kind,
      ownerId: server.ownerId,
      role: 'admin',
      memberCount: store.memberIds(server.id).length,
      canCreate: true,
      inviteCode: server.inviteCode,
      domain: serverDomain(server),
      standalone: server.standalone,
      createdAt: server.createdAt,
    }));
    const seen = new Set(
      local.map((item) => item.domain).filter((domain): domain is string => Boolean(domain)),
    );
    const external: ServerSummary[] = [];
    for (const item of platform.globalServers) {
      if (item.tenantId === platform.selfTenantId) continue;
      if (!item.domain || seen.has(item.domain)) continue;
      seen.add(item.domain);
      external.push({
        id: `ext:${item.tenantId}:${item.serverId ?? 'primary'}`,
        name: item.name,
        kind: item.kind ?? 'gaming',
        ownerId: '',
        role: 'admin',
        memberCount: item.memberCount ?? 0,
        canCreate: false,
        domain: item.domain,
        standalone: true,
        external: true,
        tenantName: item.tenantName || undefined,
        createdAt: 0,
      });
    }
    return [...local, ...external];
  }
  const memberships = account.isGuest ? [] : store.membershipsOf(account.id);
  const canCreate = memberships.some((membership) =>
    hasPermission(
      { role: membership.role, roleIds: membership.roleIds },
      store.roles(membership.serverId),
      'createServer',
    ),
  );
  return store.serversOf(account.id).map((server) => {
    const membership = store.membership(server.id, account.id)!;
    const canInvite = hasPermission(
      { role: membership.role, roleIds: membership.roleIds },
      store.roles(server.id),
      'invite',
    );
    return {
      id: server.id,
      name: server.name,
      kind: server.kind,
      ownerId: server.ownerId,
      role: membership.role,
      memberCount: store.memberIds(server.id).length,
      canCreate,
      inviteCode: canInvite ? server.inviteCode : undefined,
      domain: serverDomain(server),
      standalone: server.standalone,
      createdAt: server.createdAt,
    };
  });
}

function isPlatformAdminUser(userId: string): boolean {
  return Boolean(store.userById(userId)?.platformAdmin);
}

// Выдаёт общему администратору членство на всех серверах и обновляет счётчики.
function ensurePlatformAdminAccess(userId: string): void {
  const user = store.userById(userId);
  if (!user?.platformAdmin) return;
  const before = new Map(store.servers().map((server) => [server.id, store.memberIds(server.id).length]));
  const changed = store.ensurePlatformAdminAccess(userId);
  if (!changed) return;
  for (const server of store.servers()) {
    if (!before.has(server.id)) continue;
    const count = store.memberIds(server.id).length;
    if (before.get(server.id) !== count) platform.syncMembers(server.id, count);
    emitServersForMembers(server.id);
  }
  emitServers(userId);
}

function emitServersForPlatformAdmins(): void {
  for (const user of store.platformAdminUsers()) emitServers(user.id);
}

let lastGlobalSnapshot = '';

async function refreshGlobalSnapshot(): Promise<void> {
  if (!platform.enabled) return;
  const list = await platform.refreshGlobalServers();
  const snapshot = JSON.stringify(list);
  if (snapshot === lastGlobalSnapshot) return;
  lastGlobalSnapshot = snapshot;
  emitServersForPlatformAdmins();
}

function emitServers(userId: string): void {
  for (const online of sessions.sessionsOf(userId)) {
    const account = socketAccounts.get(online.sessionId);
    if (!account) continue;
    sessions
      .getSocket(online.sessionId)
      ?.emit('servers:update', serverSummaries(account));
  }
}

// Состав участников сервера меняется — обновляем счётчики у всех его участников.
function emitServersForMembers(serverId: string): void {
  for (const userId of store.memberIds(serverId)) emitServers(userId);
}

// Полное состояние подключения: его получает клиент при входе и после
// переключения сервера.
function sendInit(socket: AppSocket, account: Account): void {
  const online = sessions.get(socket.id);
  if (!online) return;
  const server = store.serverById(online.serverId);
  const visibleChannels = channelsFor(online);
  socket.emit('state:init', {
    me: online,
    users: sessions.visibleFor(socket.id),
    channels: visibleChannels,
    broadcastGroups: canSeeGroups(online) && online.serverId
      ? store.broadcastGroups(online.serverId)
      : [],
    roles: rolesOf(online.serverId),
    routerRtpCapabilities: voice.rtpCapabilities(),
    config: clientConfigFor(account),
    messageCounts: Object.fromEntries(
      visibleChannels.map((channel) => [channel.id, store.messageCount(channel.id)]),
    ),
    server: server
      ? { id: server.id, name: server.name, kind: server.kind, domain: serverDomain(server) }
      : null,
    servers: serverSummaries(account),
    notifications: store.notificationsOf(online.id),
    sidebarPrefs: store.sidebarPrefsOf(online.id),
    mentionLists: mentionListsFor(online.id, online.serverId),
    voiceContext: sessions.voiceContextFor(online),
  });
}

// Переключение только меняет «окно» этой сессии: аккаунт, другие устройства
// и голосовые сессии на прежнем сервере не затрагиваются.
async function selectServer(
  socket: AppSocket,
  sessionId: string,
  account: Account,
  serverId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (account.isGuest) {
    return { ok: false, error: 'Гостям доступен только основной сервер' };
  }
  if (isPlatformAdminUser(account.id)) ensurePlatformAdminAccess(account.id);
  const membership = store.membership(serverId, account.id);
  if (!membership) return { ok: false, error: 'Вы не состоите на этом сервере' };
  if (account.serverId === serverId) return { ok: true };

  // Просмотр другого сервера не отключает от голоса: сессия меняет только
  // открытый сервер, а голосовой канал остаётся на прежнем сервере.
  const next = auth.accountFor(store.userById(account.id)!, serverId);
  socketAccounts.set(socket.id, next);
  sessions.update(
    sessionId,
    {
      serverId: next.serverId,
      role: next.role,
      roleIds: [...next.roleIds],
      label: next.label,
      status: activeStatus(next.status),
      platformAdmin: next.platformAdmin,
    },
    false,
  );
  store.setLastServer(account.id, serverId);
  sessions.emitVoiceContext(sessionId);
  sessions.broadcastUsers();
  sendInit(socket, next);
  return { ok: true };
}

// ---------- devices ----------

const DEVICE_KINDS: DeviceKind[] = ['desktop', 'mobile', 'tablet'];

function guessDevice(userAgent: string | undefined): DeviceInfo {
  const ua = userAgent ?? '';
  if (/iPad|Tablet/i.test(ua)) return { kind: 'tablet', name: 'Планшет' };
  if (/Mobi|Android|iPhone|iPod/i.test(ua)) return { kind: 'mobile', name: 'Телефон' };
  if (/Macintosh/i.test(ua)) return { kind: 'desktop', name: 'macOS' };
  if (/Windows/i.test(ua)) return { kind: 'desktop', name: 'Windows' };
  if (/Linux/i.test(ua)) return { kind: 'desktop', name: 'Linux' };
  return { kind: 'desktop', name: 'Компьютер' };
}

// Клиент присылает своё название устройства; сервер проверяет и ограничивает его.
function deviceFromSocket(socket: AppSocket): DeviceInfo {
  const guessed = guessDevice(socket.handshake.headers['user-agent']);
  const raw = socket.handshake.auth?.device as Partial<DeviceInfo> | undefined;
  const kind = DEVICE_KINDS.includes(raw?.kind as DeviceKind)
    ? (raw?.kind as DeviceKind)
    : guessed.kind;
  const name =
    typeof raw?.name === 'string'
      ? raw.name.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 40)
      : '';
  return { kind, name: name || guessed.name };
}

// ---------- REST ----------

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    name: config.serverName,
    version: APP_VERSION,
    online: sessions.accountCount(),
    voice: voice.getStats(),
  });
});

app.get('/api/config', (_req, res) => {
  res.json(publicConfig());
});

app.post(
  '/api/register',
  wrap(async (req, res) => {
    checkRateLimit(`register:${req.ip}`, 10, 60_000);
    const body = parseBody(registerSchema, req.body);
    const result = await auth.register(body).catch((error: unknown) => {
      throw new HttpError(400, error instanceof Error ? error.message : 'Не удалось зарегистрироваться');
    });
    setSessionCookie(req, res, result.token);
    res.json({ token: result.token });
  }),
);

app.post(
  '/api/login',
  wrap(async (req, res) => {
    checkRateLimit(`login:${req.ip}`, 60, 60_000);
    const body = parseBody(loginSchema, req.body);
    if (platform.enabled) {
      const verified = await platform.verifyAdmin(body.username, body.password);
      if (verified.ok && verified.admin) {
        const user = await auth.ensurePlatformAdmin({
          login: verified.admin.login,
          name: verified.admin.name,
        });
        ensurePlatformAdminAccess(user.id);
        await refreshGlobalSnapshot();
        const account = bindAccountToHost(auth.accountFor(user), hostGuildId(req));
        const token = auth.refreshToken(account);
        setSessionCookie(req, res, token);
        res.json({ token });
        return;
      }
    }
    const result = await auth.login(body).catch((error: unknown) => {
      throw new HttpError(401, error instanceof Error ? error.message : 'Не удалось выполнить вход');
    });
    setSessionCookie(req, res, result.token);
    res.json({ token: result.token });
  }),
);

// Вход по SSO-билету платформы: общий администратор переходит на любой сервер
// без ввода пароля. Билет подписан секретом целевого сервера и живёт 90 секунд.
app.get(
  '/api/sso',
  wrap(async (req, res) => {
    const fail = (): void => {
      res.redirect('/');
    };
    if (!platform.enabled) return fail();
    const raw = req.query.ticket;
    const ticket = typeof raw === 'string' ? raw : '';
    if (!ticket) return fail();
    let login = '';
    try {
      const payload = jwt.verify(ticket, config.jwtSecret) as { kind?: string; login?: string };
      if (payload.kind !== 'platform-sso' || typeof payload.login !== 'string') return fail();
      login = payload.login.trim();
    } catch {
      return fail();
    }
    if (!login) return fail();
    const admin = await platform.adminInfo(login);
    if (!admin) return fail();
    const user = await auth.ensurePlatformAdmin({ login: admin.login, name: admin.name });
    ensurePlatformAdminAccess(user.id);
    await refreshGlobalSnapshot();
    const bound = bindAccountToHost(auth.accountFor(user), hostGuildId(req));
    const token = auth.refreshToken(bound);
    setSessionCookie(req, res, token);
    res.redirect('/');
  }),
);

app.post(
  '/api/guest',
  wrap(async (req, res) => {
    checkRateLimit(`guest:${req.ip}`, 60, 60_000);
    if (hostGuildId(req)) {
      throw new HttpError(403, 'Гостевой вход недоступен на этом сервере');
    }
    const body = parseBody(guestSchema, req.body);
    try {
      const result = auth.guest(body.displayName, body.inviteCode);
      setSessionCookie(req, res, result.token);
      res.json({ token: result.token });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось войти гостем';
      throw new HttpError(message === 'Гостевой вход отключён' ? 403 : 400, message);
    }
  }),
);

app.get(
  '/api/session',
  wrap((req, res) => {
    const token = sessionTokenFromRequest(req);
    if (!token) throw new HttpError(401, 'Сессия не найдена');
    const account = auth.verifyToken(token);
    if (!account) throw new HttpError(401, 'Сессия истекла, войдите заново');
    const bound = bindAccountToHost(account, hostGuildId(req));
    const fresh = auth.refreshToken(bound);
    setSessionCookie(req, res, fresh);
    res.json({ token: fresh });
  }),
);

app.post('/api/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get(
  '/api/me',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    res.json({ account });
  }),
);

// ---------- внутренние вызовы платформы ----------

function requireInternal(req: Request): void {
  const raw = req.headers['x-internal-token'];
  const token = Array.isArray(raw) ? raw[0] : raw;
  const expected = config.platformInternalToken;
  if (
    !expected ||
    !token ||
    token.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))
  ) {
    throw new HttpError(401, 'Недоступно');
  }
}

const internalServerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Название сервера: минимум 2 символа')
    .max(40, 'Название сервера: максимум 40 символов'),
});

app.patch(
  '/api/internal/servers/:serverId',
  wrap((req, res) => {
    requireInternal(req);
    const server = store.serverById(req.params.serverId);
    if (!server) throw new HttpError(404, 'Сервер не найден');
    if (server.id === store.defaultServerId()) {
      throw new HttpError(400, 'Основной сервер изменить нельзя');
    }
    const body = parseBody(internalServerSchema, req.body);
    store.renameServer(server.id, body.name);
    emitServersForMembers(server.id);
    sessions.emitVoiceContextForServer(server.id);
    for (const online of sessions.listInServer(server.id)) {
      const target = sessions.getSocket(online.sessionId);
      const acc = socketAccounts.get(online.sessionId);
      if (target && acc) sendInit(target, acc);
    }
    void refreshGlobalSnapshot();
    res.json({ ok: true, name: store.serverById(server.id)?.name ?? body.name });
  }),
);

app.delete(
  '/api/internal/servers/:serverId',
  wrap(async (req, res) => {
    requireInternal(req);
    const server = store.serverById(req.params.serverId);
    if (!server) {
      res.json({ ok: true });
      return;
    }
    if (server.id === store.defaultServerId()) {
      throw new HttpError(400, 'Основной сервер удалить нельзя');
    }
    for (const online of sessions.list()) {
      if (online.channelId && sessions.voiceServerOf(online) === server.id) {
        await voice.leave(online.sessionId);
      }
    }
    const memberIds = store.memberIds(server.id);
    store.deleteServer(server.id);
    for (const memberId of memberIds) {
      const user = store.userById(memberId);
      if (user) {
        for (const online of sessions.sessionsOf(memberId)) {
          if (online.serverId !== server.id) continue;
          const target = sessions.getSocket(online.sessionId);
          const account = socketAccounts.get(online.sessionId);
          if (!target || !account) continue;
          const next = auth.accountFor(user, store.defaultServerId());
          socketAccounts.set(online.sessionId, next);
          sessions.update(
            online.sessionId,
            {
              serverId: next.serverId,
              role: next.role,
              roleIds: [...next.roleIds],
              label: next.label,
            },
            false,
          );
          sendInit(target, next);
        }
      }
      emitServers(memberId);
    }
    sessions.broadcastUsers();
    void refreshGlobalSnapshot();
    res.json({ ok: true });
  }),
);

// ---------- Web Push ----------

app.get(
  '/api/push/key',
  wrap((req, res) => {
    accountFromRequest(req);
    res.json({ key: push.available ? push.publicKey : null, fcm: fcm.available, apns: apns.available });
  }),
);

app.post(
  '/api/push/subscribe',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    if (!push.available) throw new HttpError(503, 'Уведомления недоступны на сервере');
    const body = parseBody(pushSubscribeSchema, req.body);
    if (!PushService.validEndpoint(body.endpoint)) {
      throw new HttpError(400, 'Некорректный адрес подписки');
    }
    push.subscribe(account.id, {
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      device: body.device,
    });
    res.json({ ok: true });
  }),
);

app.post(
  '/api/push/unsubscribe',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    const body = parseBody(pushUnsubscribeSchema, req.body);
    push.unsubscribe(account.id, body.endpoint);
    res.json({ ok: true });
  }),
);

// Токен FCM присылает Android-приложение. В отличие от Web Push, он не
// содержит endpoint и ключей — сервер сам собирает сообщение через Firebase.
// Долгоживущий поток уведомлений для Android-приложения. Нужен, когда
// Firebase не настроен или приложение работает без FCM: нативный слой держит
// соединение в фоновой службе и показывает системные уведомления даже при
// закрытом WebView.
app.get(
  '/api/notify/stream',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    res.write('retry: 3000\n\n');

    let streams = notifyStreams.get(account.id);
    if (!streams) {
      streams = new Set();
      notifyStreams.set(account.id, streams);
    }
    const stream = res;
    streams.add(stream);
    // Ограничиваем число параллельных потоков одного аккаунта.
    while (streams.size > 8) {
      const oldest = streams.values().next().value as Response | undefined;
      if (!oldest || oldest === stream) break;
      streams.delete(oldest);
      try {
        oldest.end();
      } catch {
        /* поток уже закрыт */
      }
    }

    const ping = setInterval(() => {
      try {
        stream.write(': ping\n\n');
      } catch {
        removeNotifyStream(account.id, stream);
      }
    }, 20_000);
    ping.unref();

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(ping);
      removeNotifyStream(account.id, stream);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }),
);

app.post(
  '/api/push/fcm',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    if (!fcm.available) throw new HttpError(503, 'Уведомления недоступны на сервере');
    const body = parseBody(fcmTokenSchema, req.body);
    fcm.register(account.id, body.token, body.device);
    res.json({ ok: true });
  }),
);

app.post(
  '/api/push/fcm/remove',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    const body = parseBody(fcmTokenSchema, req.body);
    fcm.unregister(account.id, body.token);
    res.json({ ok: true });
  }),
);

// Токен APNs присылает iOS-приложение. Сервер отправляет уведомления
// напрямую в Apple Push Notification service по HTTP/2.
app.post(
  '/api/push/apns',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    if (!apns.available) throw new HttpError(503, 'Уведомления недоступны на сервере');
    const body = parseBody(apnsTokenSchema, req.body);
    apns.register(account.id, body.token, body.device);
    res.json({ ok: true });
  }),
);

app.post(
  '/api/push/apns/remove',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    const body = parseBody(apnsTokenSchema, req.body);
    apns.unregister(account.id, body.token);
    res.json({ ok: true });
  }),
);

app.patch(
  '/api/profile',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    if (account.isGuest) throw new HttpError(403, 'Гости не могут менять ник');
    const body = parseBody(profileSchema, req.body);
    const normalized = body.displayName.toLowerCase();
    const taken =
      store
        .users()
        .some(
          (user) =>
            user.id !== account.id &&
            (user.username.toLowerCase() === normalized ||
              user.displayName.toLowerCase() === normalized),
        ) ||
      sessions
        .list()
        .some((user) => user.id !== account.id && user.displayName.toLowerCase() === normalized);
    if (taken) throw new HttpError(409, 'Это имя уже используется');
    const updated = store.renameUser(account.id, body.displayName);
    if (!updated) throw new HttpError(404, 'Аккаунт не найден');
    sessions.updateAccount(account.id, { displayName: updated.displayName });
    res.json({ account: { ...account, displayName: updated.displayName } });
  }),
);

app.get(
  '/api/channels/:channelId/messages',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    const channel = store.channelById(req.params.channelId);
    if (!channel) throw new HttpError(404, 'Канал не найден');
    if (!canAccessChannel(account, channel)) {
      throw new HttpError(403, 'Канал недоступен');
    }
    if (account.isGuest) {
      res.json({ messages: [] });
      return;
    }
    const limit = Number.parseInt(String(req.query.limit ?? '100'), 10);
    res.json({ messages: store.messages(channel.id, Number.isFinite(limit) ? limit : 100) });
  }),
);

app.get(
  '/api/admin/users',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requireAnyPermission(account, ['moderate', 'roles', 'groups', 'channels']);
    res.json({ users: store.adminUsers(account.serverId!) });
  }),
);

app.get(
  '/api/admin/stats',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'moderate');
    const raw = Number.parseInt(String(req.query.days ?? '7'), 10);
    const days = Number.isFinite(raw) ? Math.min(90, Math.max(1, raw)) : 7;
    res.json({ stats: stats.summary(days), online: sessions.accountCount() });
  }),
);

app.get(
  '/api/admin/invite',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'invite');
    res.json({
      code: store.inviteCode,
      allowGuests: config.allowGuests,
      inviteRequired: store.guestInviteRequired,
    });
  }),
);

app.put(
  '/api/admin/invite',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'invite');
    const body = parseBody(inviteModeSchema, req.body);
    const inviteRequired = store.setGuestInviteRequired(body.inviteRequired);
    emitConfig();
    res.json({
      code: store.inviteCode,
      allowGuests: config.allowGuests,
      inviteRequired,
    });
  }),
);

app.post(
  '/api/admin/invite/regenerate',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'invite');
    res.json({ code: store.regenerateInviteCode() });
  }),
);

app.get(
  '/api/admin/groups',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'groups');
    res.json({ groups: store.broadcastGroups(account.serverId!) });
  }),
);

app.post(
  '/api/admin/groups',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'groups');
    const serverId = account.serverId!;
    const body = parseBody(broadcastGroupSchema, req.body);
    if (store.broadcastGroupByName(serverId, body.name)) {
      throw new HttpError(409, 'Группа с таким названием уже существует');
    }
    const group = store.createBroadcastGroup(
      serverId,
      body.name,
      groupMembers(serverId, body.memberIds),
    );
    emitGroups(serverId);
    res.json({ group });
  }),
);

app.put(
  '/api/admin/groups/:groupId',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'groups');
    const serverId = account.serverId!;
    const existing = store.broadcastGroupById(req.params.groupId);
    if (!existing || existing.serverId !== serverId) {
      throw new HttpError(404, 'Группа не найдена');
    }
    const body = parseBody(broadcastGroupSchema, req.body);
    if (store.broadcastGroupByName(serverId, body.name, existing.id)) {
      throw new HttpError(409, 'Группа с таким названием уже существует');
    }
    const group = store.updateBroadcastGroup(existing.id, {
      name: body.name,
      memberIds: groupMembers(serverId, body.memberIds),
    });
    emitGroups(serverId);
    voice.onBroadcastGroupsChanged(serverId);
    res.json({ group });
  }),
);

app.delete(
  '/api/admin/groups/:groupId',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'groups');
    const serverId = account.serverId!;
    const existing = store.broadcastGroupById(req.params.groupId);
    if (!existing || existing.serverId !== serverId || !store.deleteBroadcastGroup(existing.id)) {
      throw new HttpError(404, 'Группа не найдена');
    }
    emitGroups(serverId);
    voice.onBroadcastGroupsChanged(serverId);
    res.json({ ok: true });
  }),
);

// ---------- roles ----------

app.get(
  '/api/admin/roles',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'roles');
    res.json({ roles: store.roles(account.serverId!) });
  }),
);

app.post(
  '/api/admin/roles',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'roles');
    const serverId = account.serverId!;
    const body = parseBody(roleSchema, req.body);
    if (store.roleByName(serverId, body.name)) {
      throw new HttpError(409, 'Роль с таким названием уже существует');
    }
    const role = store.createRole(serverId, {
      name: body.name,
      color: body.color,
      permissions: body.permissions as RolePermissions,
    });
    emitRoles(serverId);
    res.json({ role });
  }),
);

app.put(
  '/api/admin/roles/:roleId',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'roles');
    const serverId = account.serverId!;
    const existing = store.roleById(req.params.roleId);
    if (!existing || existing.serverId !== serverId) {
      throw new HttpError(404, 'Роль не найдена');
    }
    const body = parseBody(roleSchema, req.body);
    if (store.roleByName(serverId, body.name, existing.id)) {
      throw new HttpError(409, 'Роль с таким названием уже существует');
    }
    const role = store.updateRole(existing.id, {
      name: body.name,
      color: body.color,
      permissions: body.permissions as RolePermissions,
    });
    emitRoles(serverId);
    emitGroups(serverId);
    voice.onPermissionsChanged(serverId);
    emitServers(account.id);
    res.json({ role });
  }),
);

app.delete(
  '/api/admin/roles/:roleId',
  wrap(async (req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'roles');
    const serverId = account.serverId!;
    const existing = store.roleById(req.params.roleId);
    if (!existing || existing.serverId !== serverId) {
      throw new HttpError(404, 'Роль не найдена');
    }
    const affected = store.deleteRole(serverId, existing.id);
    for (const userId of affected) {
      const membership = store.membership(serverId, userId);
      if (membership) applyRoleLoss(userId, serverId, membership.roleIds);
    }
    sessions.broadcastUsers();
    emitRoles(serverId);
    emitChannels(serverId);
    emitGroups(serverId);
    voice.onPermissionsChanged(serverId);
    emitServers(account.id);
    await enforceChannelAccess();
    res.json({ ok: true });
  }),
);

// Код приглашения конкретного сервера: по нему новый участник входит
// в список серверов, не создавая отдельной учётной записи.
app.get(
  '/api/server/invite',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'invite');
    const server = store.serverById(account.serverId);
    if (!server) throw new HttpError(404, 'Сервер не найден');
    res.json({ code: server.inviteCode, name: server.name });
  }),
);

app.post(
  '/api/server/invite/regenerate',
  wrap((req, res) => {
    const account = accountFromRequest(req);
    requirePermission(account, 'invite');
    const code = store.regenerateServerInvite(account.serverId!);
    if (!code) throw new HttpError(404, 'Сервер не найден');
    emitServers(account.id);
    res.json({ code });
  }),
);

// ---------- desktop and android app download ----------

function findInstaller(match: (name: string) => boolean): {
  file: string;
  name: string;
  size: number;
} | null {
  try {
    const candidates = fs
      .readdirSync(config.desktopInstallerDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && match(entry.name))
      .map((entry) => {
        const file = path.join(config.desktopInstallerDir, entry.name);
        const stat = fs.statSync(file);
        return { file, name: entry.name, size: stat.size, mtime: stat.mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    const newest = candidates[0];
    return newest ? { file: newest.file, name: newest.name, size: newest.size } : null;
  } catch {
    return null;
  }
}

function findDesktopInstaller() {
  return findInstaller((name) => /\.exe$/i.test(name));
}

function findAndroidApk() {
  return findInstaller((name) => /\.apk$/i.test(name));
}

app.get('/api/desktop', (_req, res) => {
  const installer = findDesktopInstaller();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    available: Boolean(installer),
    fileName: installer?.name ?? null,
    size: installer?.size ?? 0,
  });
});

app.get('/download/windows', (_req, res) => {
  const installer = findDesktopInstaller();
  if (!installer) {
    res.status(404).type('text/plain').send('Установщик LA2Speak для Windows пока не загружен.');
    return;
  }
  res.download(installer.file, installer.name);
});

app.get('/api/android', (_req, res) => {
  const apk = findAndroidApk();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    available: Boolean(apk),
    fileName: apk?.name ?? null,
    size: apk?.size ?? 0,
  });
});

app.get('/download/android', (_req, res) => {
  const apk = findAndroidApk();
  if (!apk) {
    res.status(404).type('text/plain').send('APK LA2Speak для Android пока не загружен.');
    return;
  }
  res.type('application/vnd.android.package-archive');
  res.download(apk.file, apk.name);
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Не найдено' });
});

// ---------- static web client ----------

const webDist = config.webDistDir;
if (fs.existsSync(path.join(webDist, 'index.html'))) {
  app.use(
    express.static(webDist, {
      index: false,
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-store');
        if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(webDist, 'index.html'));
  });
} else {
  console.warn(`[web] Сборка веб-клиента не найдена: ${webDist}. Запустите npm run build.`);
  app.get('/', (_req, res) => {
    res.type('text/plain').send('LA2Speak: веб-клиент ещё не собран. Выполните npm run build.');
  });
}

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  console.error('[http] unhandled error', error);
  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

// ---------- socket.io ----------

// Звуковой сигнал — общий для всех в сети на сервере, поэтому ограничиваем
// частоту отдельно для каждого сервера (включая null — сервер по умолчанию).
const PING_COOLDOWN_MS = 15_000;
const pingCooldowns = new Map<string | null, number>();

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (typeof token !== 'string' || !token) {
    next(new Error('UNAUTHORIZED'));
    return;
  }
  const account = auth.verifyToken(token);
  if (!account) {
    next(new Error('UNAUTHORIZED'));
    return;
  }
  const bound = bindAccountToHost(account, socketGuildId(socket));
  socket.data.userId = bound.id;
  socket.data.device = deviceFromSocket(socket);
  socketAccounts.set(socket.id, bound);
  next();
});

io.on('connection', async (socket: AppSocket) => {
  const account = socketAccounts.get(socket.id);
  if (!account) {
    socket.disconnect(true);
    return;
  }
  const userId = account.id;
  // Каждое подключение — отдельная сессия; аккаунт может быть в сети с нескольких устройств.
  const sessionId = socket.id;
  const device = socket.data.device ?? guessDevice(undefined);

  sessions.register(socket, account, device);
  // Продлеваем сессию при каждом подключении, чтобы активный пользователь
  // не вводил пароль заново по истечении срока токена.
  socket.emit('session:token', { token: auth.refreshToken(account) });
  sendInit(socket, account);

  const chatTimestamps: number[] = [];

  const safe = (handler: (...args: any[]) => Promise<void>) => {
    return (...args: any[]) => {
      handler(...args).catch((error) => {
        console.error('[socket] handler error', error);
        socket.emit('toast', { type: 'error', text: 'Внутренняя ошибка сервера' });
      });
    };
  };

  const currentAccount = (): Account => socketAccounts.get(socket.id) ?? account;

  socket.on(
    'server:select',
    safe(async (payload, ack) => {
      const serverId = typeof payload?.serverId === 'string' ? payload.serverId : '';
      if (!serverId) {
        ack?.({ ok: false, error: 'Сервер не выбран' });
        return;
      }
      const result = await selectServer(socket, sessionId, currentAccount(), serverId);
      ack?.(result);
    }),
  );

  // Открытие чужого сервера платформы: получаем SSO-ссылку и открываем её
  // в новой вкладке, не покидая текущий сервер и голосовой канал.
  socket.on(
    'server:enter',
    safe(async (payload, ack) => {
      const me = currentAccount();
      const stored = store.userById(me.id);
      if (!stored?.platformAdmin) {
        ack?.({ ok: false, error: 'Только общий администратор может открывать другие серверы' });
        return;
      }
      if (!platform.enabled) {
        ack?.({ ok: false, error: 'Платформа недоступна' });
        return;
      }
      const wantedId = typeof payload?.serverId === 'string' ? payload.serverId : '';
      const wantedDomain =
        typeof payload?.domain === 'string' ? payload.domain.trim().toLowerCase() : '';
      await platform.refreshGlobalServers();
      const entry = platform.globalServers.find((item) =>
        wantedId
          ? `ext:${item.tenantId}:${item.serverId ?? 'primary'}` === wantedId || item.id === wantedId
          : Boolean(wantedDomain) && item.domain === wantedDomain,
      );
      if (!entry?.domain) {
        ack?.({ ok: false, error: 'Сервер не найден' });
        return;
      }
      const sso = await platform.ssoUrl(stored.platformLogin ?? stored.username, entry.domain);
      if (!sso.url) {
        ack?.({ ok: false, error: sso.error ?? 'Не удалось открыть сервер' });
        return;
      }
      ack?.({ ok: true, domain: sso.domain ?? entry.domain, url: sso.url });
    }),
  );

  socket.on(
    'server:create',
    safe(async (payload, ack) => {
      const me = currentAccount();
      if (me.isGuest) {
        ack?.({ ok: false, error: 'Гостям нельзя создавать серверы' });
        return;
      }
      const name = typeof payload?.name === 'string' ? payload.name.trim().slice(0, 40) : '';
      if (name.length < 2) {
        ack?.({ ok: false, error: 'Название сервера: минимум 2 символа' });
        return;
      }
      const kind: ServerKind = payload?.kind === 'work' ? 'work' : 'gaming';
      const allowed = store.membershipsOf(me.id).some((membership) =>
        hasPermission(
          { role: membership.role, roleIds: membership.roleIds },
          store.roles(membership.serverId),
          'createServer',
        ),
      );
      if (!allowed) {
        ack?.({ ok: false, error: 'Создавать серверы может только участник с этим правом' });
        return;
      }
      if (payload?.standalone || platform.enabled) {
        const rawSlug = typeof payload?.slug === 'string' ? payload.slug.trim().toLowerCase() : '';
        if (rawSlug && !/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])$/.test(rawSlug)) {
          ack?.({ ok: false, error: 'Ссылка: 2–32 символа, латиница, цифры и дефис' });
          return;
        }
        if (!platform.enabled) {
          ack?.({ ok: false, error: 'Самостоятельные серверы недоступны на этом сервере' });
          return;
        }
        const server = store.createServer(name, me.id, kind);
        const created = await platform.create({
          serverId: server.id,
          name,
          kind,
          ownerId: me.id,
          ownerName: me.displayName,
          slug: rawSlug || undefined,
        });
        if (!created.standalone) {
          store.deleteServer(server.id);
          ack?.({
            ok: false,
            error: created.error ?? 'Не удалось создать самостоятельный сервер — попробуйте позже',
          });
          return;
        }
        const record = created.standalone;
        store.setServerDomain(server.id, record.domain);
        platform.syncMembers(server.id, store.memberIds(server.id).length);
        emitServersForPlatformAdmins();
        void refreshGlobalSnapshot();
        const result = await selectServer(socket, sessionId, me, server.id);
        emitServers(me.id);
        ack?.(
          result.ok
            ? {
                ok: true,
                serverId: server.id,
                domain: record.domain,
                url: `https://${record.domain}`,
              }
            : result,
        );
        return;
      }
      const server = store.createServer(name, me.id, kind);
      const result = await selectServer(socket, sessionId, me, server.id);
      emitServers(me.id);
      emitServersForPlatformAdmins();
      void refreshGlobalSnapshot();
      ack?.(result.ok ? { ok: true, serverId: server.id } : result);
    }),
  );

  socket.on(
    'server:join',
    safe(async (payload, ack) => {
      const me = currentAccount();
      if (me.isGuest) {
        ack?.({ ok: false, error: 'Гостям доступен только основной сервер' });
        return;
      }
      const invite = typeof payload?.code === 'string' ? payload.code.trim() : '';
      if (!invite) {
        ack?.({ ok: false, error: 'Вставьте ссылку на сервер' });
        return;
      }
      let server = store.serverByInviteCode(invite);
      if (!server) {
        const domain = domainFromLink(invite);
        if (domain) {
          server = store.serverByDomain(domain);
          if (!server) {
            const byPlatform = platform.serverIdByDomain(domain);
            if (byPlatform) server = store.serverById(byPlatform);
          }
          if (!server && platform.isTenantHost(domain)) {
            server = store.serverById(store.defaultServerId());
          }
          if (!server && domain === socketHost(socket)) {
            server = store.serverById(store.defaultServerId());
          }
        }
      }
      if (!server) {
        ack?.({ ok: false, error: 'Сервер по этой ссылке не найден — проверьте ссылку' });
        return;
      }
      if (isPlatformAdminUser(me.id)) {
        ensurePlatformAdminAccess(me.id);
      } else if (!store.membership(server.id, me.id)) {
        store.addMember(server.id, me.id, 'member');
        platform.syncMembers(server.id, store.memberIds(server.id).length);
      }
      const result = await selectServer(socket, sessionId, me, server.id);
      emitServersForMembers(server.id);
      emitServersForPlatformAdmins();
      const domain = serverDomain(server);
      ack?.(
        result.ok
          ? { ok: true, serverId: server.id, domain, url: domain ? `https://${domain}` : undefined }
          : result,
      );
    }),
  );

  socket.on(
    'server:leave',
    safe(async (payload, ack) => {
      const me = currentAccount();
      const serverId = typeof payload?.serverId === 'string' ? payload.serverId : '';
      const server = store.serverById(serverId);
      if (!server) {
        ack?.({ ok: false, error: 'Сервер не найден' });
        return;
      }
      if (server.id === store.defaultServerId()) {
        ack?.({ ok: false, error: 'Основной сервер покинуть нельзя' });
        return;
      }
      if (server.ownerId === me.id) {
        ack?.({ ok: false, error: 'Владелец не может покинуть сервер — передайте владение' });
        return;
      }
      if (isPlatformAdminUser(me.id)) {
        ack?.({ ok: false, error: 'Общий администратор не может покинуть сервер' });
        return;
      }
      if (!store.membership(server.id, me.id)) {
        ack?.({ ok: false, error: 'Вы не состоите на этом сервере' });
        return;
      }
      for (const online of sessions.sessionsOf(me.id)) {
        if (online.channelId && sessions.voiceServerOf(online) === server.id) {
          await voice.leave(online.sessionId);
        }
      }
      store.removeMember(server.id, me.id);
      if (store.serverById(server.id)) {
        platform.syncMembers(server.id, store.memberIds(server.id).length);
      } else {
        void platform.remove(server.id);
      }
      // Устройства, которые смотрели этот сервер, возвращаем на основной.
      const fallbackId = store.defaultServerId();
      for (const online of sessions.sessionsOf(me.id)) {
        if (online.serverId !== server.id) continue;
        const onlineSocket = sessions.getSocket(online.sessionId);
        const onlineAccount = socketAccounts.get(online.sessionId);
        if (!onlineSocket || !onlineAccount) continue;
        await selectServer(onlineSocket, online.sessionId, onlineAccount, fallbackId);
      }
      emitServersForMembers(server.id);
      emitServers(me.id);
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'voice:join',
    safe(async ({ channelId }, ack) => {
      const result = await voice.join(socket, sessionId, channelId);
      if (!result.ok && result.error) socket.emit('voice:joinFailed', { message: result.error });
      ack?.(result);
    }),
  );

  socket.on(
    'voice:leave',
    safe(async () => {
      await voice.leave(sessionId);
    }),
  );

  socket.on(
    'voice:connectTransport',
    safe(async ({ direction, dtlsParameters }, ack) => {
      const result = await voice.connectTransport(sessionId, direction, dtlsParameters);
      ack?.(result);
    }),
  );

  socket.on(
    'voice:ready',
    safe(async ({ rtpCapabilities }, ack) => {
      const result = await voice.ready(sessionId, rtpCapabilities);
      ack?.(result);
    }),
  );

  socket.on(
    'voice:produce',
    safe(async ({ kind, rtpParameters, source }, ack) => {
      const result = await voice.produce(sessionId, kind, rtpParameters, source);
      ack(result);
    }),
  );

  socket.on(
    'voice:closeProducer',
    safe(async ({ producerId }) => {
      await voice.closeProducer(sessionId, producerId);
    }),
  );

  socket.on(
    'voice:resumeConsumer',
    safe(async ({ consumerId }, ack) => {
      const result = await voice.resumeConsumer(sessionId, String(consumerId ?? ''));
      ack?.(result);
    }),
  );

  socket.on(
    'voice:watchScreen',
    safe(async ({ sessionId: targetSessionId, watch }, ack) => {
      const result = voice.setScreenWatch(
        sessionId,
        String(targetSessionId ?? ''),
        Boolean(watch),
      );
      ack?.(result);
    }),
  );

  socket.on('voice:setMuted', ({ muted }) => {
    if (!sessions.has(sessionId)) return;
    sessions.update(sessionId, { muted: Boolean(muted) });
  });

  socket.on('voice:setDeafened', ({ deafened }) => {
    if (!sessions.has(sessionId)) return;
    sessions.update(sessionId, { deafened: Boolean(deafened) });
  });

  socket.on(
    'voice:setBroadcast',
    safe(async (payload, ack) => {
      const all = Boolean(payload?.all);
      const groupIds = Array.isArray(payload?.groupIds)
        ? payload.groupIds.filter((id: unknown): id is string => typeof id === 'string')
        : [];
      const result = await voice.setBroadcast(sessionId, {
        all,
        groupIds,
        priority: Boolean(payload?.priority),
      });
      if (!result.ok && result.error) socket.emit('toast', { type: 'error', text: result.error });
      ack?.(result);
    }),
  );

  socket.on(
    'voice:setBroadcastSound',
    safe(async (payload, ack) => {
      const result = await voice.setBroadcastSound(sessionId, Boolean(payload?.enabled));
      if (!result.ok && result.error) socket.emit('toast', { type: 'error', text: result.error });
      ack?.(result);
    }),
  );

  socket.on(
    'voice:setWhisper',
    safe(async (payload, ack) => {
      const targets = Array.isArray(payload?.targets)
        ? payload.targets.filter((id: unknown): id is string => typeof id === 'string')
        : [];
      const result = await voice.setWhisper(sessionId, {
        active: Boolean(payload?.active),
        targets,
      });
      if (!result.ok && result.error) socket.emit('toast', { type: 'error', text: result.error });
      ack?.(result);
    }),
  );

  socket.on(
    'voice:setWhisperPolicy',
    safe(async (payload, ack) => {
      const mode =
        payload?.mode === 'none' ? 'none' : payload?.mode === 'selected' ? 'selected' : 'all';
      const allowedIds = Array.isArray(payload?.allowedIds)
        ? payload.allowedIds.filter((id: unknown): id is string => typeof id === 'string')
        : [];
      const result = voice.setWhisperPolicy(sessionId, { mode, allowedIds });
      ack?.(result);
    }),
  );

  socket.on('chat:send', (payload, ack) => {
    try {
      const me = sessions.get(sessionId);
      if (!me) throw new HttpError(401, 'Сессия не найдена');
      const body = parseBody(messageSchema, payload);
      const channel = store.channelById(body.channelId);
      if (!channel) throw new HttpError(404, 'Канал не найден');
      if (!canAccessChannel(me, channel)) throw new HttpError(403, 'Канал недоступен');

      const now = Date.now();
      while (chatTimestamps.length && now - chatTimestamps[0] > 5000) chatTimestamps.shift();
      if (chatTimestamps.length >= 8) throw new HttpError(429, 'Слишком часто. Подождите немного');
      chatTimestamps.push(now);

      let parentId: string | undefined;
      if (body.parentId) {
        const parent = store.messageById(channel.id, body.parentId);
        if (!parent) throw new HttpError(404, 'Сообщение для ответа не найдено');
        parentId = parent.parentId ?? parent.id;
      }
      const mentionUserIds = resolveMentionUserIds(body.text, userId, channel.serverId);
      const message: ChatMessage = {
        id: crypto.randomUUID(),
        channelId: channel.id,
        userId,
        displayName: me.displayName,
        label: me.label,
        role: me.role,
        text: body.text,
        ts: now,
        ...(parentId ? { parentId } : {}),
        ...(mentionUserIds ? { mentionUserIds } : {}),
      };
      store.addMessage(message);
      for (const socket of channelSockets(channel)) socket?.emit('chat:message', message);

      const rootMessage = parentId ? store.messageById(channel.id, parentId) : undefined;
      for (const memberId of store.memberIds(channel.serverId)) {
        if (memberId === userId) continue;
        const member = store.membership(channel.serverId, memberId);
        const stored = store.userById(memberId);
        if (!member || !stored || stored.banned) continue;
        if (!isChannelVisible({ id: member.userId, role: member.role, roleIds: member.roleIds }, channel)) continue;
        if (store.sidebarPrefsOf(memberId).mutedChannels.includes(channel.id)) continue;
        const prefs = store.notificationsOf(memberId);
        const mentioned =
          message.mentionUserIds !== undefined
            ? message.mentionUserIds.includes(memberId)
            : mentionsAllMembers(body.text) ||
              isMentioned(body.text, [stored.username, stored.displayName]);
        let type: NotifyEventType | null = null;
        if (prefs.mentions && (rootMessage?.userId === memberId || mentioned)) {
          type = 'mention';
        } else if (prefs.allMessages) {
          type = 'channel';
        }
        if (!type) continue;
        const event: NotifyEvent = {
          type,
          title: `${me.displayName} · #${channel.name}`,
          body: body.text,
          ts: now,
          channelId: channel.id,
          channelName: channel.name,
          serverId: channel.serverId,
        };
        emitNotify(memberId, event);
        void push.notify(memberId, event);
        void fcm.notify(memberId, event);
        void apns.notify(memberId, event);
      }

      ack?.({ ok: true });
    } catch (error) {
      const message = error instanceof HttpError ? error.message : 'Не удалось отправить сообщение';
      ack?.({ ok: false, error: message });
    }
  });

  // Личные сообщения получают только отправитель и адресат (на всех их
  // устройствах). История хранится в store.json и переживает перезапуск.
  socket.on('dm:send', (payload, ack) => {
    try {
      const me = sessions.get(sessionId);
      if (!me) throw new HttpError(401, 'Сессия не найдена');
      const body = parseBody(directMessageSchema, payload);
      if (body.toUserId === userId) throw new HttpError(400, 'Нельзя написать самому себе');
      const to = dmParticipant(body.toUserId);
      const from = dmParticipant(userId);
      if (!to || !from) throw new HttpError(404, 'Получатель не найден');

      const now = Date.now();
      while (chatTimestamps.length && now - chatTimestamps[0] > 5000) chatTimestamps.shift();
      if (chatTimestamps.length >= 8) throw new HttpError(429, 'Слишком часто. Подождите немного');
      chatTimestamps.push(now);

      const message: DirectMessage = {
        id: crypto.randomUUID(),
        from,
        to,
        text: body.text,
        ts: now,
      };
      store.addDirectMessage(message);
      for (const target of new Set([...sessions.socketsOf(userId), ...sessions.socketsOf(to.id)])) {
        target.emit('dm:message', message);
      }
      // Даже при закрытом приложении на телефоне уведомление придёт через
      // сервис-воркер: сокет для этого не нужен. Android-приложение получает
      // то же сообщение через Firebase, iOS — через APNs, включая
      // заблокированный экран.
      if (store.notificationsOf(to.id).direct) {
        const event: NotifyEvent = {
          type: 'dm',
          title: from.displayName,
          body: message.text,
          ts: message.ts,
          userId: from.id,
        };
        emitNotify(to.id, event);
        void push.notify(to.id, event);
        void fcm.notify(to.id, event);
        void apns.notify(to.id, event);
      }
      ack?.({ ok: true });
    } catch (error) {
      const message = error instanceof HttpError ? error.message : 'Не удалось отправить сообщение';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('dm:list', (ack) => {
    try {
      const conversations = store.dmConversations(userId).map((conversation) => {
        const peer = dmParticipant(conversation.peer.id);
        return peer ? { ...conversation, peer } : conversation;
      });
      ack?.({ ok: true, conversations });
    } catch {
      ack?.({ ok: false, error: 'Не удалось загрузить личные сообщения' });
    }
  });

  socket.on('dm:read', (payload) => {
    const peerId = typeof payload?.userId === 'string' ? payload.userId : '';
    if (!peerId || peerId === userId) return;
    store.markDmRead(userId, peerId);
  });

  socket.on('chat:react', (payload, ack) => {
    try {
      const me = sessions.get(sessionId);
      if (!me) throw new HttpError(401, 'Сессия не найдена');
      const channelId = typeof payload?.channelId === 'string' ? payload.channelId : '';
      const messageId = typeof payload?.messageId === 'string' ? payload.messageId : '';
      const body = parseBody(reactionSchema, { emoji: payload?.emoji });
      const channel = store.channelById(channelId);
      if (!channel) throw new HttpError(404, 'Канал не найден');
      if (!canAccessChannel(me, channel)) throw new HttpError(403, 'Канал недоступен');
      const updated = store.toggleMessageReaction(channel.id, messageId, userId, body.emoji);
      if (!updated) throw new HttpError(404, 'Сообщение не найдено');
      for (const target of channelSockets(channel)) target?.emit('chat:updated', updated);
      ack?.({ ok: true });
    } catch (error) {
      const message = error instanceof HttpError ? error.message : 'Не удалось изменить реакцию';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('dm:react', (payload, ack) => {
    try {
      if (!sessions.get(sessionId)) throw new HttpError(401, 'Сессия не найдена');
      const peerId = typeof payload?.peerId === 'string' ? payload.peerId : '';
      const messageId = typeof payload?.messageId === 'string' ? payload.messageId : '';
      const body = parseBody(reactionSchema, { emoji: payload?.emoji });
      if (!peerId || peerId === userId) throw new HttpError(400, 'Некорректный собеседник');
      const updated = store.toggleDirectReaction(userId, peerId, messageId, body.emoji);
      if (!updated) throw new HttpError(404, 'Сообщение не найдено');
      for (const target of new Set([...sessions.socketsOf(userId), ...sessions.socketsOf(peerId)])) {
        target.emit('dm:updated', updated);
      }
      ack?.({ ok: true });
    } catch (error) {
      const message = error instanceof HttpError ? error.message : 'Не удалось изменить реакцию';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('sidebar:set', (payload, ack) => {
    try {
      const prefs = store.setSidebarPrefs(userId, payload);
      for (const target of sessions.socketsOf(userId)) target.emit('sidebar:update', prefs);
      ack?.({ ok: true, sidebarPrefs: prefs });
    } catch {
      ack?.({ ok: false, error: 'Не удалось сохранить настройки сайдбара' });
    }
  });

  // Личные списки участников: принадлежат владельцу и серверу, поэтому
  // рассылаются только его активным сессиям на этом сервере.
  socket.on('mentionList:create', (payload, ack) => {
    try {
      const me = sessions.get(sessionId);
      if (!me) throw new HttpError(401, 'Сессия не найдена');
      if (me.isGuest) throw new HttpError(403, 'Гостям недоступны списки участников');
      const serverId = me.serverId;
      if (!serverId) throw new HttpError(400, 'Сервер не выбран');
      const name = normalizeMentionListName(typeof payload?.name === 'string' ? payload.name : '');
      if (!isValidMentionListName(name)) {
        throw new HttpError(
          400,
          'Название списка: 2–32 символа, буквы, цифры, _, - и точка; слово all занято',
        );
      }
      if (store.mentionLists(userId, serverId).length >= MAX_MENTION_LISTS) {
        throw new HttpError(400, 'Не больше ' + MAX_MENTION_LISTS + ' списков на сервере');
      }
      if (store.mentionListByName(userId, serverId, name)) {
        throw new HttpError(409, 'Список с таким названием уже есть');
      }
      const allowed = new Set(mentionMemberDirectory(serverId).map((member) => member.id));
      const memberIds = Array.isArray(payload?.memberIds)
        ? [...new Set<string>(
            payload.memberIds.filter((id: string) => allowed.has(id)),
          )].slice(0, MAX_MENTION_LIST_MEMBERS)
        : [];
      store.createMentionList(userId, serverId, name, memberIds);
      const lists = emitMentionLists(userId, serverId);
      ack?.({ ok: true, lists });
    } catch (error) {
      const message = error instanceof HttpError ? error.message : 'Не удалось создать список';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('mentionList:update', (payload, ack) => {
    try {
      const me = sessions.get(sessionId);
      if (!me) throw new HttpError(401, 'Сессия не найдена');
      if (me.isGuest) throw new HttpError(403, 'Гостям недоступны списки участников');
      const serverId = me.serverId;
      if (!serverId) throw new HttpError(400, 'Сервер не выбран');
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const list = store.mentionListById(id);
      if (!list || list.ownerId !== userId || list.serverId !== serverId) {
        throw new HttpError(404, 'Список не найден');
      }
      const patch: { name?: string; memberIds?: string[] } = {};
      if (payload?.name !== undefined) {
        const name = normalizeMentionListName(
          typeof payload.name === 'string' ? payload.name : '',
        );
        if (!isValidMentionListName(name)) {
          throw new HttpError(
            400,
            'Название списка: 2–32 символа, буквы, цифры, _, - и точка; слово all занято',
          );
        }
        if (store.mentionListByName(userId, serverId, name, list.id)) {
          throw new HttpError(409, 'Список с таким названием уже есть');
        }
        patch.name = name;
      }
      if (payload?.memberIds !== undefined) {
        const allowed = new Set(mentionMemberDirectory(serverId).map((member) => member.id));
        patch.memberIds = Array.isArray(payload.memberIds)
          ? [...new Set<string>(
              payload.memberIds.filter((memberId: string) => allowed.has(memberId)),
            )].slice(0, MAX_MENTION_LIST_MEMBERS)
          : [];
      }
      store.updateMentionList(list.id, patch);
      const lists = emitMentionLists(userId, serverId);
      ack?.({ ok: true, lists });
    } catch (error) {
      const message = error instanceof HttpError ? error.message : 'Не удалось сохранить список';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('mentionList:delete', (payload, ack) => {
    try {
      const me = sessions.get(sessionId);
      if (!me) throw new HttpError(401, 'Сессия не найдена');
      if (me.isGuest) throw new HttpError(403, 'Гостям недоступны списки участников');
      const serverId = me.serverId;
      if (!serverId) throw new HttpError(400, 'Сервер не выбран');
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const list = store.mentionListById(id);
      if (!list || list.ownerId !== userId || list.serverId !== serverId) {
        throw new HttpError(404, 'Список не найден');
      }
      store.deleteMentionList(id);
      const lists = emitMentionLists(userId, serverId);
      ack?.({ ok: true, lists });
    } catch (error) {
      const message = error instanceof HttpError ? error.message : 'Не удалось удалить список';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('mentionList:members', (ack) => {
    try {
      const me = sessions.get(sessionId);
      if (!me) throw new HttpError(401, 'Сессия не найдена');
      if (me.isGuest) throw new HttpError(403, 'Гостям недоступны списки участников');
      if (!me.serverId) throw new HttpError(400, 'Сервер не выбран');
      ack?.({ ok: true, members: mentionMemberDirectory(me.serverId) });
    } catch (error) {
      const message = error instanceof HttpError ? error.message : 'Не удалось загрузить участников';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('thread:read', (payload) => {
    const messageId = typeof payload?.messageId === 'string' ? payload.messageId : '';
    if (!messageId) return;
    store.markThreadRead(userId, messageId);
  });

  socket.on('activity:list', (ack) => {
    try {
      const me = sessions.get(sessionId);
      if (!me) throw new HttpError(401, 'Сессия не найдена');
      const items: ActivityItem[] = [];
      for (const channel of channelsFor(me)) {
        if (!canAccessChannel(me, channel)) continue;
        const list = store.messages(channel.id, 200);
        const byId = new Map(list.map((message) => [message.id, message]));
        for (const message of list) {
          const root = message.parentId ? byId.get(message.parentId) : undefined;
          const base = {
            channelId: channel.id,
            channelName: channel.name,
            channelType: channel.type,
            channelPrivate: channel.private,
          };
          const mentioned =
            message.mentionUserIds !== undefined
              ? message.mentionUserIds.includes(userId)
              : mentionsAllMembers(message.text) ||
                isMentioned(message.text, [me.username, me.displayName]);
          if (message.userId !== userId && mentioned) {
            items.push({
              id: `mention:${message.id}`,
              type: 'mention',
              ...base,
              message,
              root,
              ts: message.ts,
            });
          }
          if (message.userId === userId) {
            for (const reaction of message.reactions ?? []) {
              const actorId = reaction.userIds.find((id) => id !== userId);
              if (!actorId) continue;
              items.push({
                id: `reaction:${message.id}:${reaction.emoji}:${actorId}`,
                type: 'reaction',
                ...base,
                message,
                root,
                actorName: store.userById(actorId)?.displayName ?? 'Участник',
                emoji: reaction.emoji,
                ts: message.ts,
              });
            }
          }
          if (message.parentId && root && root.userId === userId && message.userId !== userId) {
            items.push({
              id: `reply:${message.id}`,
              type: 'reply',
              ...base,
              message,
              root,
              actorName: message.displayName,
              ts: message.ts,
            });
          }
        }
      }
      items.sort((left, right) => right.ts - left.ts);
      ack?.({ ok: true, items: items.slice(0, 150) });
    } catch {
      ack?.({ ok: false, error: 'Не удалось загрузить активность' });
    }
  });

  socket.on('threads:list', (ack) => {
    try {
      const me = sessions.get(sessionId);
      if (!me) throw new HttpError(401, 'Сессия не найдена');
      const threads: ThreadSummary[] = [];
      for (const channel of channelsFor(me)) {
        if (!canAccessChannel(me, channel)) continue;
        const list = store.messages(channel.id, 200);
        const roots = new Map(list.filter((m) => !m.parentId).map((m) => [m.id, m]));
        const replies = new Map<string, ChatMessage[]>();
        for (const message of list) {
          if (!message.parentId) continue;
          const bucket = replies.get(message.parentId) ?? [];
          bucket.push(message);
          replies.set(message.parentId, bucket);
        }
        for (const [rootId, rootReplies] of replies) {
          const root = roots.get(rootId);
          if (!root || rootReplies.length === 0) continue;
          const lastReplyTs = Math.max(...rootReplies.map((reply) => reply.ts));
          const latestOthers = Math.max(
            0,
            ...rootReplies.filter((reply) => reply.userId !== userId).map((reply) => reply.ts),
          );
          const readAt = store.threadReadAt(userId, rootId);
          threads.push({
            root,
            channelId: channel.id,
            channelName: channel.name,
            channelType: channel.type,
            channelPrivate: channel.private,
            replies: rootReplies,
            lastReplyTs,
            participated:
              root.userId === userId || rootReplies.some((reply) => reply.userId === userId),
            unread: latestOthers > readAt,
          });
        }
      }
      threads.sort((left, right) => right.lastReplyTs - left.lastReplyTs);
      ack?.({ ok: true, threads: threads.slice(0, 100) });
    } catch {
      ack?.({ ok: false, error: 'Не удалось загрузить обсуждения' });
    }
  });

  socket.on('presence:ping', (ack) => {
    try {
      const me = sessions.get(sessionId);
      if (!me) throw new HttpError(401, 'Сессия не найдена');
      const now = Date.now();
      const last = pingCooldowns.get(me.serverId) ?? 0;
      if (now - last < PING_COOLDOWN_MS) {
        const seconds = Math.ceil((PING_COOLDOWN_MS - (now - last)) / 1000);
        throw new HttpError(429, `Сигнал уже подавали. Повторите через ${seconds} с`);
      }
      pingCooldowns.set(me.serverId, now);
      const payload: PresencePing = {
        from: { id: me.id, displayName: me.displayName, label: me.label },
        ts: now,
      };
      for (const target of sessions.listInServerContext(me.serverId)) {
        sessions.getSocket(target.sessionId)?.emit('presence:ping', payload);
      }
      const result: PingResult = { ok: true, cooldownMs: PING_COOLDOWN_MS };
      ack?.(result);
    } catch (error) {
      const message = error instanceof HttpError ? error.message : 'Не удалось подать сигнал';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('status:set', (payload, ack) => {
    try {
      const me = currentAccount();
      const body = statusSchema.parse(payload ?? {});
      const emoji = body.emoji.trim();
      const text = body.text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
      let expiresAt: number | undefined;
      if (typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt)) {
        const now = Date.now();
        if (body.expiresAt > now) {
          expiresAt = Math.min(body.expiresAt, now + 30 * 24 * 60 * 60 * 1000);
        }
      }
      const status: UserStatus | undefined =
        emoji || text ? { emoji, text, ...(expiresAt ? { expiresAt } : {}) } : undefined;
      if (!me.isGuest) {
        const stored = store.setUserStatus(me.id, status);
        if (!stored) {
          ack?.({ ok: false, error: 'Аккаунт не найден' });
          return;
        }
      }
      for (const [socketId, account] of socketAccounts) {
        if (account.id === me.id) socketAccounts.set(socketId, { ...account, status });
      }
      sessions.updateAccount(me.id, { status }, false);
      sessions.broadcastUsers();
      for (const online of sessions.sessionsOf(me.id)) {
        sessions.getSocket(online.sessionId)?.emit('state:me', online);
      }
      ack?.({ ok: true, status });
    } catch (error) {
      const message =
        error instanceof z.ZodError
          ? error.issues[0]?.message ?? 'Некорректный статус'
          : error instanceof Error
            ? error.message
            : 'Не удалось сохранить статус';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('notify:set', (payload, ack) => {
    try {
      const notifications = store.setNotifications(userId, {
        direct: payload?.direct,
        mentions: payload?.mentions,
        allMessages: payload?.allMessages,
      });
      ack?.({ ok: true, notifications });
    } catch {
      ack?.({ ok: false, error: 'Не удалось сохранить настройки уведомлений' });
    }
  });

  socket.on('dm:participants', (ack) => {
    try {
      ack?.({ ok: true, participants: dmCandidates(userId) });
    } catch {
      ack?.({ ok: false, error: 'Не удалось загрузить участников' });
    }
  });

  socket.on(
    'dm:history',
    safe(async ({ userId: peerId }, ack) => {
      if (typeof peerId !== 'string' || !peerId) {
        ack?.({ ok: false, error: 'Собеседник не выбран' });
        return;
      }
      ack?.({ ok: true, messages: store.directMessages(userId, peerId) });
    }),
  );

  socket.on(
    'admin:deleteMessage',
    safe(async ({ channelId, messageId }) => {
      const me = sessions.get(sessionId);
      if (!me || !hasPermission(me, rolesOf(me.serverId), 'moderate')) return;
      const channel = store.channelById(channelId);
      if (!channel || channel.serverId !== me.serverId) return;
      if (store.deleteMessage(channelId, messageId)) {
        for (const target of channelSockets(channel)) {
          target?.emit('chat:deleted', { channelId, messageId });
        }
      }
    }),
  );

  socket.on(
    'channel:unlock',
    safe(async (payload, ack) => {
      const me = sessions.get(sessionId);
      if (!me) {
        ack?.({ ok: false, error: 'Сессия не найдена' });
        return;
      }
      const body = parseBody(unlockSchema, payload);
      const channel = store.channelById(body.channelId);
      if (!channel || channel.serverId !== me.serverId) {
        ack?.({ ok: false, error: 'Канал не найден' });
        return;
      }
      if (!isChannelVisible(me, channel)) {
        ack?.({ ok: false, error: 'Канал недоступен' });
        return;
      }
      const view = channelAccessView(me, channel.serverId);
      if (!view || !isChannelVisible({ id: me.id, ...view }, channel)) {
        ack?.({ ok: false, error: 'Канал недоступен' });
        return;
      }
      if (!channel.passwordHash || view.role === 'admin') {
        sessions.unlockChannel(userId, channel.id);
        ack?.({ ok: true });
        return;
      }
      try {
        checkRateLimit(`unlock:${userId}`, 10, 60_000);
      } catch (error) {
        ack?.({
          ok: false,
          error: error instanceof HttpError ? error.message : 'Слишком много попыток',
        });
        return;
      }
      const valid = await verifyChannelPassword(body.password, channel.passwordHash);
      if (!valid) {
        ack?.({ ok: false, error: 'Неверный пароль канала' });
        return;
      }
      attempts.delete(`unlock:${userId}`);
      sessions.unlockChannel(userId, channel.id);
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'admin:createChannel',
    safe(async (payload, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || !hasPermission(me, rolesOf(me.serverId), 'channels')) {
        ack?.({ ok: false, error: 'Недостаточно прав' });
        return;
      }
      const serverId = me.serverId;
      const body = parseBody(channelSchema, payload);
      if (body.type === 'voice' && store.serverById(serverId)?.kind === 'work') {
        ack?.({
          ok: false,
          error: 'В рабочем сервере только чаты — конференция запускается внутри чата',
        });
        return;
      }
      if (store.channelByName(serverId, body.name)) {
        ack?.({ ok: false, error: 'Канал с таким названием уже существует' });
        return;
      }
      const password = body.password?.trim() ?? '';
      const passwordHash = password ? await hashChannelPassword(password) : undefined;
      const visibility = normalizeVisibility(serverId, body);
      if (visibility.private && me.role !== 'admin' && !visibility.memberIds.includes(me.id)) {
        visibility.memberIds.push(me.id);
      }
      store.createChannel(serverId, body.name, body.type, passwordHash, visibility);
      emitChannels(serverId);
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'admin:updateChannel',
    safe(async (payload, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || !hasPermission(me, rolesOf(me.serverId), 'channels')) {
        ack?.({ ok: false, error: 'Недостаточно прав' });
        return;
      }
      const serverId = me.serverId;
      const body = parseBody(channelUpdateSchema, payload);
      const channel = store.channelById(body.channelId);
      if (!channel || channel.serverId !== serverId) {
        ack?.({ ok: false, error: 'Канал не найден' });
        return;
      }
      if (store.channelByName(serverId, body.name, channel.id)) {
        ack?.({ ok: false, error: 'Канал с таким названием уже существует' });
        return;
      }
      let passwordHash: string | null | undefined;
      if (body.password !== undefined) {
        const password = body.password.trim();
        if (channel.guest && password) {
          ack?.({ ok: false, error: 'Гостевой канал не может быть защищён паролем' });
          return;
        }
        passwordHash = password ? await hashChannelPassword(password) : null;
      }
      const normalized = normalizeVisibility(serverId, body, {
        private: Boolean(channel.private),
        memberIds: channel.memberIds ?? [],
      });
      if (
        !channel.guest &&
        normalized.private &&
        me.role !== 'admin' &&
        !normalized.memberIds.includes(me.id)
      ) {
        normalized.memberIds.push(me.id);
      }
      store.updateChannel(channel.id, {
        name: body.name,
        passwordHash,
        ...(channel.guest
          ? {
              visibleRoles: [...BASE_ROLES],
              visibleRoleIds: [],
              private: false,
              memberIds: [],
            }
          : {
              ...(body.visibleRoles !== undefined
                ? { visibleRoles: normalized.visibleRoles }
                : {}),
              ...(body.visibleRoleIds !== undefined
                ? { visibleRoleIds: normalized.visibleRoleIds }
                : {}),
              private: normalized.private,
              memberIds: normalized.memberIds,
            }),
      });
      const updated = store.channels(serverId).find((item) => item.id === channel.id);
      if (updated) {
        const wasProtected = Boolean(channel.passwordHash);
        for (const user of sessions.list()) {
          if (user.channelId !== channel.id) continue;
          if (channelAccessView(user, serverId)?.role === 'admin') continue;
          if (canAccessChannelOnServer(user, updated, serverId)) continue;
          await voice.kick(user.sessionId, 'система');
          sessions.getSocket(user.sessionId)?.emit('toast', {
            type: 'info',
            text:
              typeof passwordHash === 'string' && !wasProtected
                ? `Канал «${channel.name}» защищён паролем`
                : `Канал «${channel.name}» больше не доступен вам`,
          });
        }
      }
      emitChannels(serverId);
      sessions.emitVoiceContextForServer(serverId);
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'admin:deleteChannel',
    safe(async ({ channelId }, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || !hasPermission(me, rolesOf(me.serverId), 'channels')) {
        ack?.({ ok: false, error: 'Недостаточно прав' });
        return;
      }
      const serverId = me.serverId;
      const channel = store.channelById(channelId);
      if (!channel || channel.serverId !== serverId) {
        ack?.({ ok: false, error: 'Канал не найден' });
        return;
      }
      if (channel.guest) {
        ack?.({ ok: false, error: 'Гостевой канал создаётся автоматически и не удаляется' });
        return;
      }
      for (const user of sessions.list()) {
        if (user.channelId === channelId) {
          await voice.kick(user.sessionId, 'система');
          sessions.getSocket(user.sessionId)?.emit('toast', {
            type: 'info',
            text: `Канал «${channel.name}» удалён`,
          });
        }
      }
      store.deleteChannel(channelId);
      sessions.clearChannelUnlocks(channelId);
      emitChannels(serverId);
      sessions.emitVoiceContextForServer(serverId);
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'mod:serverMute',
    safe(async ({ userId: targetId, muted }, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || !hasPermission(me, rolesOf(me.serverId), 'moderate')) {
        ack?.({ ok: false, error: 'Недостаточно прав' });
        return;
      }
      if (isPlatformAdminUser(targetId)) {
        ack?.({ ok: false, error: 'Нельзя управлять общим администратором' });
        return;
      }
      const serverId = me.serverId;
      const targets = sessions
        .sessionsOf(targetId)
        .filter((item) => sessions.inServerContext(item, serverId));
      if (targets.length === 0) {
        ack?.({ ok: false, error: 'Пользователь не в сети' });
        return;
      }
      const target = targets[0];
      const targetRole = store.membership(serverId, targetId)?.role ?? target.role;
      if (
        me.role === 'moderator' &&
        (targetRole === 'admin' || targetRole === 'moderator')
      ) {
        ack?.({ ok: false, error: 'Модератор не может управлять администраторами' });
        return;
      }
      await voice.applyServerMute(targetId, serverId, Boolean(muted));
      for (const item of targets) {
        sessions.getSocket(item.sessionId)?.emit('toast', {
          type: muted ? 'info' : 'ok',
          text: muted
            ? 'Администратор отключил ваш микрофон'
            : 'Администратор вернул вам микрофон',
        });
      }
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'mod:kick',
    safe(async ({ userId: targetId, sessionId: targetSessionId }, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || !hasPermission(me, rolesOf(me.serverId), 'moderate')) {
        ack?.({ ok: false, error: 'Недостаточно прав' });
        return;
      }
      if (targetId === userId) {
        ack?.({ ok: false, error: 'Нельзя выгнать самого себя' });
        return;
      }
      if (isPlatformAdminUser(targetId)) {
        ack?.({ ok: false, error: 'Нельзя выгнать общего администратора' });
        return;
      }
      const serverId = me.serverId;
      const targets = sessions
        .sessionsOf(targetId)
        .filter((item) => sessions.voiceServerOf(item) === serverId)
        .filter((item) => item.channelId)
        .filter((item) => !targetSessionId || item.sessionId === targetSessionId);
      if (targets.length === 0) {
        ack?.({ ok: false, error: 'Пользователь не в голосовом канале' });
        return;
      }
      const target = targets[0];
      const targetRole = store.membership(serverId, targetId)?.role ?? target.role;
      if (
        me.role === 'moderator' &&
        (targetRole === 'admin' || targetRole === 'moderator')
      ) {
        ack?.({ ok: false, error: 'Модератор не может управлять администраторами' });
        return;
      }
      for (const item of targets) {
        await voice.kick(item.sessionId, me.displayName);
      }
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'mod:moveUser',
    safe(async ({ userId: targetId, sessionId: targetSessionId, channelId }, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || !hasPermission(me, rolesOf(me.serverId), 'moderate')) {
        ack?.({ ok: false, error: 'Недостаточно прав' });
        return;
      }
      if (targetId === userId) {
        ack?.({ ok: false, error: 'Переключите себя через список каналов' });
        return;
      }
      if (isPlatformAdminUser(targetId)) {
        ack?.({ ok: false, error: 'Нельзя перемещать общего администратора' });
        return;
      }
      const serverId = me.serverId;
      const targets = sessions
        .sessionsOf(targetId)
        .filter((item) => sessions.voiceServerOf(item) === serverId)
        .filter((item) => !targetSessionId || item.sessionId === targetSessionId);
      if (targets.length === 0) {
        ack?.({ ok: false, error: 'Пользователь не в сети' });
        return;
      }
      const target = targets[0];
      if (!target.channelId) {
        ack?.({ ok: false, error: 'Пользователь не в голосовом канале' });
        return;
      }
      const targetRole = store.membership(serverId, targetId)?.role ?? target.role;
      if (
        me.role === 'moderator' &&
        (targetRole === 'admin' || targetRole === 'moderator')
      ) {
        ack?.({ ok: false, error: 'Модератор не может перемещать администраторов' });
        return;
      }
      const channel = store
        .channels(serverId)
        .find((item) => item.id === channelId);
      if (!channel || channel.type !== 'voice') {
        ack?.({ ok: false, error: 'Голосовой канал не найден' });
        return;
      }
      const targetView = channelAccessView(target, serverId) ?? {
        role: target.role,
        roleIds: target.roleIds,
      };
      if (!isChannelVisible({ id: target.id, ...targetView }, channel)) {
        ack?.({ ok: false, error: 'Этот канал недоступен пользователю' });
        return;
      }
      if (
        channel.passwordProtected &&
        targetView.role !== 'admin' &&
        !sessions.isChannelUnlocked(targetId, channel.id)
      ) {
        ack?.({ ok: false, error: 'Канал защищён паролем' });
        return;
      }
      for (const item of targets) {
        if (!item.channelId || item.channelId === channel.id) continue;
        if (sessions.voiceServerOf(item) !== serverId) continue;
        await voice.leave(item.sessionId);
        sessions.getSocket(item.sessionId)?.emit('voice:moved', {
          channelId: channel.id,
          channelName: channel.name,
          byName: me.displayName,
        });
      }
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'mod:ban',
    safe(async ({ userId: targetId, banned }, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || me.role !== 'admin') {
        ack?.({ ok: false, error: 'Блокировка доступна только администратору сервера' });
        return;
      }
      if (targetId === userId) {
        ack?.({ ok: false, error: 'Нельзя заблокировать самого себя' });
        return;
      }
      if (isPlatformAdminUser(targetId)) {
        ack?.({ ok: false, error: 'Нельзя заблокировать общего администратора' });
        return;
      }
      const target = store.userById(targetId);
      if (!target) {
        ack?.({ ok: false, error: 'Можно блокировать только зарегистрированных пользователей' });
        return;
      }
      const membership = store.membership(me.serverId, targetId);
      if (!membership || membership.role === 'admin') {
        ack?.({ ok: false, error: 'Нельзя блокировать администратора' });
        return;
      }
      store.setBanned(targetId, Boolean(banned));
      if (banned) {
        sessions.endAccount(targetId, 'Вы заблокированы администратором');
      }
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'mod:deleteUser',
    safe(async ({ userId: targetId }, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || me.role !== 'admin') {
        ack?.({ ok: false, error: 'Удалять аккаунты может только администратор' });
        return;
      }
      if (targetId === userId) {
        ack?.({ ok: false, error: 'Нельзя удалить собственный аккаунт' });
        return;
      }
      if (isPlatformAdminUser(targetId)) {
        ack?.({ ok: false, error: 'Нельзя удалить общего администратора' });
        return;
      }
      const target = store.userById(targetId);
      const membership = store.membership(me.serverId, targetId);
      if (!target || !membership) {
        ack?.({ ok: false, error: 'Аккаунт не найден на этом сервере' });
        return;
      }
      if (membership.role === 'admin' && store.countAdmins(me.serverId) <= 1) {
        ack?.({ ok: false, error: 'Нельзя удалить последнего администратора' });
        return;
      }
      const standaloneBefore = store
        .servers()
        .filter((server) => server.standalone)
        .map((server) => ({ id: server.id, members: store.memberIds(server.id) }));
      store.deleteUser(targetId);
      for (const entry of standaloneBefore) {
        if (store.serverById(entry.id)) {
          platform.syncMembers(entry.id, store.memberIds(entry.id).length);
        } else {
          void platform.remove(entry.id);
          for (const memberId of entry.members) {
            if (memberId !== targetId) emitServers(memberId);
          }
        }
      }
      sessions.endAccount(targetId, 'Аккаунт удалён администратором');
      for (const server of store.servers()) {
        emitGroups(server.id);
        voice.onBroadcastGroupsChanged(server.id);
      }
      sessions.broadcastUsers();
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'mod:setRole',
    safe(async ({ userId: targetId, role }, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || (me.role !== 'admin' && me.role !== 'moderator')) {
        ack?.({ ok: false, error: 'Недостаточно прав' });
        return;
      }
      if (targetId === userId) {
        ack?.({ ok: false, error: 'Нельзя изменить свою роль' });
        return;
      }
      if (isPlatformAdminUser(targetId)) {
        ack?.({ ok: false, error: 'Нельзя изменить роль общего администратора' });
        return;
      }
      const nextRole = role as BaseRole;
      if (!BASE_ROLES.includes(nextRole)) {
        ack?.({ ok: false, error: 'Некорректная роль' });
        return;
      }
      const serverId = me.serverId;
      const target = store.userById(targetId);
      const membership = store.membership(serverId, targetId);
      if (!target || !membership) {
        ack?.({ ok: false, error: 'Пользователь не найден' });
        return;
      }
      if (me.role === 'moderator' && (membership.role !== 'guest' || nextRole !== 'member')) {
        ack?.({
          ok: false,
          error: 'Модератор может назначить гостю только роль Пользователь',
        });
        return;
      }
      if (membership.role === 'admin' && nextRole !== 'admin' && store.countAdmins(serverId) <= 1) {
        ack?.({ ok: false, error: 'Нельзя снять роль у последнего администратора' });
        return;
      }
      if (membership.role !== nextRole) {
        store.setRole(serverId, targetId, nextRole);
        if (sessions.hasAccount(targetId)) {
          sessions.updateAccountInServer(targetId, serverId, { role: nextRole }, false);
        }
        sessions.broadcastUsers();
        for (const online of sessions.sessionsOf(targetId)) {
          if (!sessions.inServerContext(online, serverId)) continue;
          sessions.getSocket(online.sessionId)?.emit('toast', {
            type: 'ok',
            text: `Ваша роль на сервере: ${BASE_ROLE_LABELS[nextRole]}`,
          });
        }
        emitChannels(serverId);
        emitGroups(serverId);
        voice.onPermissionsChanged(serverId);
        emitServers(targetId);
        await enforceChannelAccess();
      }
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'mod:setLabel',
    safe(async ({ userId: targetId, label }, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || !hasPermission(me, rolesOf(me.serverId), 'moderate')) {
        ack?.({ ok: false, error: 'Недостаточно прав' });
        return;
      }
      const serverId = me.serverId;
      const onlineTarget = sessions
        .sessionsOf(targetId)
        .find((item) => item.serverId === serverId);
      const membership = store.membership(serverId, targetId);
      if (!onlineTarget && !membership) {
        ack?.({ ok: false, error: 'Пользователь не найден' });
        return;
      }
      const text =
        typeof label === 'string'
          ? label.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH)
          : '';
      if (membership) store.setLabel(serverId, targetId, text);
      if (onlineTarget) {
        sessions.updateAccountInServer(targetId, serverId, { label: text || undefined }, false);
      }
      sessions.broadcastUsers();
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'mod:setUserRoles',
    safe(async ({ userId: targetId, roleIds }, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || !hasPermission(me, rolesOf(me.serverId), 'roles')) {
        ack?.({ ok: false, error: 'Недостаточно прав' });
        return;
      }
      const serverId = me.serverId;
      if (isPlatformAdminUser(targetId)) {
        ack?.({ ok: false, error: 'Нельзя изменить роли общего администратора' });
        return;
      }
      const target = store.userById(targetId);
      if (!target || !store.membership(serverId, targetId)) {
        ack?.({ ok: false, error: 'Пользователь не найден' });
        return;
      }
      const requested = Array.isArray(roleIds)
        ? roleIds.filter((roleId: unknown): roleId is string => typeof roleId === 'string')
        : [];
      const updated = store.setUserRoles(serverId, targetId, requested);
      if (!updated) {
        ack?.({ ok: false, error: 'Пользователь не найден' });
        return;
      }
      if (sessions.hasAccount(targetId)) {
        sessions.updateAccountInServer(targetId, serverId, { roleIds: updated.roleIds }, false);
      }
      sessions.broadcastUsers();
      emitChannels(serverId);
      emitGroups(serverId);
      voice.onPermissionsChanged(serverId);
      emitServers(targetId);
      await enforceChannelAccess();
      ack?.({ ok: true });
    }),
  );

  socket.on(
    'mod:authorizeGuest',
    safe(async ({ userId: targetId }, ack) => {
      const me = sessions.get(sessionId);
      if (!me?.serverId || (me.role !== 'admin' && me.role !== 'moderator')) {
        ack?.({ ok: false, error: 'Недостаточно прав' });
        return;
      }
      const serverId = me.serverId;
      const target = sessions
        .sessionsOf(targetId)
        .find((item) => item.serverId === serverId && item.isGuest);
      if (!target) {
        ack?.({ ok: false, error: 'Гость не найден в сети' });
        return;
      }
      try {
        const result = await auth.authorizeGuest({
          id: target.id,
          displayName: target.displayName,
          serverId,
        });
        if (target.label) store.setLabel(serverId, targetId, target.label);
        sessions.updateAccountInServer(
          targetId,
          serverId,
          {
            username: result.username,
            role: result.account.role,
            roleIds: [],
            isGuest: false,
          },
          false,
        );
        for (const [socketId, account] of socketAccounts) {
          if (account.id === targetId && account.isGuest) {
            socketAccounts.set(socketId, result.account);
          }
        }
        const targetSockets = sessions
          .sessionsOf(targetId)
          .filter((item) => item.serverId === serverId)
          .map((item) => sessions.getSocket(item.sessionId));
        for (const targetSocket of targetSockets) {
          targetSocket?.emit('session:token', { token: result.token });
        }
        // После авторизации id аккаунта сохраняется, поэтому состояние то же.
        sessions.broadcastUsers();
        for (const targetSocket of targetSockets) {
          const updated = targetSocket ? sessions.get(targetSocket.id) : null;
          if (targetSocket && updated) targetSocket.emit('state:me', updated);
          targetSocket?.emit('toast', {
            type: 'ok',
            text: 'Вам назначена роль Пользователь — доступны каналы для участников',
          });
        }
        emitChannels(serverId);
        emitGroups(serverId);
        voice.onPermissionsChanged(serverId);
        emitServers(targetId);
        await enforceChannelAccess();
        ack?.({ ok: true, username: result.username, password: result.password });
      } catch (error) {
        ack?.({
          ok: false,
          error: error instanceof Error ? error.message : 'Не удалось авторизовать гостя',
        });
      }
    }),
  );

  socket.on('disconnect', () => {
    socketAccounts.delete(socket.id);
    voice
      .disconnectSession(sessionId)
      .catch((error) => console.error('[voice] disconnect cleanup failed', error))
      .finally(() => {
        sessions.unregister(sessionId);
      });
  });
});

// ---------- startup ----------

async function bootstrapAdmin(): Promise<void> {
  if (store.users().length > 0) return;
  const username = config.bootstrapAdminLogin.trim();
  const password = config.bootstrapAdminPassword;
  if (!username || !password) return;
  if (password.length < 8) {
    throw new Error('TENANT_ADMIN_PASSWORD должен содержать минимум 8 символов');
  }
  const displayName = (config.bootstrapAdminDisplayName.trim() || username).slice(
    0,
    MAX_DISPLAY_NAME,
  );
  await auth.register({ username, password, displayName });
  console.log(`[server] создан стартовый администратор ${username}`);
}

async function hydrateStandaloneDomains(): Promise<void> {
  await platform.load();
  for (const server of store.servers()) {
    const domain = platform.domainOf(server.id);
    if (domain && server.domain !== domain) store.setServerDomain(server.id, domain);
  }
  for (const admin of store.platformAdminUsers()) ensurePlatformAdminAccess(admin.id);
}

async function main(): Promise<void> {
  await bootstrapAdmin();
  await hydrateStandaloneDomains();
  await voice.start();
  stats.start();
  lastGlobalSnapshot = JSON.stringify(platform.globalServers);
  if (platform.enabled) {
    setInterval(() => void refreshGlobalSnapshot(), 30_000).unref();
  }

  httpServer.listen(config.port, config.host, () => {
    console.log(`[server] ${config.serverName} ${APP_VERSION} слушает http://${config.host}:${config.port}`);
    console.log(
      `[server] ANNOUNCED_IP=${config.announcedIp}, RTC ${config.rtcMinPort}-${config.rtcMaxPort}, до ${config.maxParticipants} участников`,
    );
    console.log(`[server] первый зарегистрированный аккаунт получает роль администратора, новые — гостя`);
  });
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] ${signal}: завершение работы`);
  io.close();
  httpServer.close();
  await voice.close().catch(() => undefined);
  stats.stop();
  store.flush();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

main().catch((error) => {
  console.error('[server] не удалось запуститься', error);
  process.exit(1);
});
