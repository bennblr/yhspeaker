import {
  activeStatus,
  hasPermission,
  type BaseRole,
  type DeviceInfo,
  type OnlineUser,
  type VoiceContext,
} from '@tsds/shared';
import type { Account } from './auth.js';
import type { Store } from './store.js';
import type { AppServer, AppSocket } from './types.js';

interface SessionEntry {
  socket: AppSocket;
  online: OnlineUser;
}

// Один аккаунт может быть подключён с нескольких устройств: каждая вкладка,
// браузер или копия приложения — отдельная сессия со своим голосовым состоянием.
export class SessionService {
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly byAccount = new Map<string, Set<string>>();
  private readonly unlocked = new Map<string, Set<string>>();

  constructor(
    private readonly io: AppServer,
    private readonly store: Store,
  ) {}

  static onlineFrom(account: Account, sessionId: string, device: DeviceInfo): OnlineUser {
    return {
      id: account.id,
      sessionId,
      serverId: account.serverId,
      device: device.kind,
      deviceName: device.name,
      username: account.username,
      displayName: account.displayName,
      label: account.label,
      status: activeStatus(account.status),
      role: account.role,
      roleIds: [...account.roleIds],
      isGuest: account.isGuest,
      channelId: null,
      muted: false,
      serverMuted: false,
      deafened: false,
      broadcasting: false,
      broadcastAll: false,
      broadcastGroupIds: [],
      broadcastPriority: false,
      broadcastSilent: false,
      whispering: false,
      whisperTargetIds: [],
      screenSharing: false,
      audioSharing: false,
      platformAdmin: account.platformAdmin,
      voiceServerId: null,
    };
  }

  register(socket: AppSocket, account: Account, device: DeviceInfo): OnlineUser {
    const entry: SessionEntry = {
      socket,
      online: SessionService.onlineFrom(account, socket.id, device),
    };
    this.sessions.set(socket.id, entry);
    let ids = this.byAccount.get(account.id);
    if (!ids) {
      ids = new Set();
      this.byAccount.set(account.id, ids);
    }
    ids.add(socket.id);
    this.broadcastUsers();
    return entry.online;
  }

  unregister(sessionId: string): OnlineUser | undefined {
    const entry = this.sessions.get(sessionId);
    if (!entry) return undefined;
    this.sessions.delete(sessionId);
    const ids = this.byAccount.get(entry.online.id);
    ids?.delete(sessionId);
    if (ids && ids.size === 0) {
      this.byAccount.delete(entry.online.id);
      this.unlocked.delete(entry.online.id);
    }
    this.broadcastUsers();
    return entry.online;
  }

  isChannelUnlocked(userId: string, channelId: string): boolean {
    return this.unlocked.get(userId)?.has(channelId) ?? false;
  }

  unlockChannel(userId: string, channelId: string): void {
    let set = this.unlocked.get(userId);
    if (!set) {
      set = new Set();
      this.unlocked.set(userId, set);
    }
    set.add(channelId);
  }

  clearChannelUnlocks(channelId: string): void {
    for (const set of this.unlocked.values()) set.delete(channelId);
  }

  has(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  hasAccount(userId: string): boolean {
    return (this.byAccount.get(userId)?.size ?? 0) > 0;
  }

  get(sessionId: string): OnlineUser | undefined {
    return this.sessions.get(sessionId)?.online;
  }

  getSocket(sessionId: string): AppSocket | undefined {
    return this.sessions.get(sessionId)?.socket;
  }

  sessionsOf(userId: string): OnlineUser[] {
    const ids = this.byAccount.get(userId);
    if (!ids) return [];
    const result: OnlineUser[] = [];
    for (const sessionId of ids) {
      const entry = this.sessions.get(sessionId);
      if (entry) result.push(entry.online);
    }
    return result;
  }

  socketsOf(userId: string): AppSocket[] {
    const ids = this.byAccount.get(userId);
    if (!ids) return [];
    const result: AppSocket[] = [];
    for (const sessionId of ids) {
      const entry = this.sessions.get(sessionId);
      if (entry) result.push(entry.socket);
    }
    return result;
  }

  list(): OnlineUser[] {
    return [...this.sessions.values()].map((entry) => entry.online);
  }

  accountCount(): number {
    return this.byAccount.size;
  }

  update(sessionId: string, patch: Partial<OnlineUser>, broadcast = true): OnlineUser | undefined {
    const entry = this.sessions.get(sessionId);
    if (!entry) return undefined;
    Object.assign(entry.online, patch);
    if (broadcast) this.broadcastUsers();
    return entry.online;
  }

  // Изменение свойств аккаунта (роль, ник, мут) применяется ко всем его устройствам.
  updateAccount(
    userId: string,
    patch: Partial<OnlineUser>,
    broadcast = true,
  ): OnlineUser[] {
    const updated: OnlineUser[] = [];
    for (const online of this.sessionsOf(userId)) {
      Object.assign(online, patch);
      updated.push(online);
    }
    if (broadcast && updated.length > 0) this.broadcastUsers();
    return updated;
  }

  // Роль и метка принадлежат серверу: на других серверах устройства аккаунта
  // не должны меняться.
  updateAccountInServer(
    userId: string,
    serverId: string,
    patch: Partial<OnlineUser>,
    broadcast = true,
  ): OnlineUser[] {
    const updated: OnlineUser[] = [];
    for (const online of this.sessionsOf(userId)) {
      if (online.serverId !== serverId) continue;
      Object.assign(online, patch);
      updated.push(online);
    }
    if (broadcast && updated.length > 0) this.broadcastUsers();
    return updated;
  }

  listInServer(serverId: string | null): OnlineUser[] {
    return this.list().filter((user) => user.serverId === serverId);
  }

  channelServerId(channelId: string | null | undefined): string | null {
    if (!channelId) return null;
    return this.store.channelById(channelId)?.serverId ?? null;
  }

  // Сервер, в голосовом канале которого сидит участник: он не меняется при
  // просмотре других серверов и может отличаться от открытого serverId.
  voiceServerOf(user: Pick<OnlineUser, 'channelId' | 'voiceServerId'>): string | null {
    if (!user.channelId) return null;
    return user.voiceServerId ?? this.channelServerId(user.channelId);
  }

  inServerContext(user: OnlineUser, serverId: string): boolean {
    return user.serverId === serverId || this.voiceServerOf(user) === serverId;
  }

  listInServerContext(serverId: string | null): OnlineUser[] {
    if (!serverId) return this.list().filter((user) => user.serverId === serverId);
    return this.list().filter((user) => this.inServerContext(user, serverId));
  }

  memberRoleView(
    serverId: string | null | undefined,
    userId: string,
  ): { role: BaseRole; roleIds: string[]; label?: string } | null {
    if (!serverId) return null;
    const user = this.store.userById(userId);
    const membership = this.store.membership(serverId, userId);
    if (user?.platformAdmin) {
      return { role: 'admin', roleIds: [], label: membership?.label };
    }
    if (!membership) return null;
    return {
      role: membership.role,
      roleIds: [...membership.roleIds],
      label: membership.label,
    };
  }

  // Участник глазами конкретного сервера: роль и метка берутся из членства
  // этого сервера, а не из открытого у него сейчас.
  projectForServer(online: OnlineUser, serverId: string | null): OnlineUser {
    const stored = this.store.userById(online.id);
    const platformAdmin = Boolean(stored?.platformAdmin);
    let view: { role: BaseRole; roleIds: string[]; label?: string } | null;
    if (online.isGuest) {
      view = { role: 'guest', roleIds: [], label: online.label };
    } else if (platformAdmin) {
      const membership = serverId ? this.store.membership(serverId, online.id) : undefined;
      view = { role: 'admin', roleIds: [], label: membership?.label ?? online.label };
    } else {
      view = this.memberRoleView(serverId, online.id);
      if (!view) {
        const voiceServer = this.voiceServerOf(online);
        if (voiceServer) view = this.memberRoleView(voiceServer, online.id);
      }
      if (!view) {
        view = { role: online.role, roleIds: [...online.roleIds], label: online.label };
      }
    }
    return {
      ...online,
      role: view.role,
      roleIds: [...view.roleIds],
      label: view.label,
      status: activeStatus(online.status),
      platformAdmin: platformAdmin || undefined,
      voiceServerId: this.voiceServerOf(online),
    };
  }

  // Кто виден этому подключению: все, кто находится на просматриваемом сервере
  // (по открытому серверу или по голосу), плюс те, кто сидит в том же
  // голосовом канале/сервере, что и это подключение.
  visibleFor(viewerSessionId: string): OnlineUser[] {
    const viewer = this.get(viewerSessionId);
    if (!viewer) return [];
    const viewed = viewer.serverId;
    const ownVoiceServer = this.voiceServerOf(viewer);
    const result: OnlineUser[] = [];
    for (const user of this.list()) {
      const userVoice = this.voiceServerOf(user);
      const matchesViewed =
        viewer.sessionId === user.sessionId ||
        (viewed !== null && (user.serverId === viewed || userVoice === viewed));
      const matchesOwnVoice = ownVoiceServer !== null && userVoice === ownVoiceServer;
      if (!matchesViewed && !matchesOwnVoice) continue;
      result.push(this.projectForServer(user, viewed));
    }
    return result;
  }

  // Каждый клиент видит только участников своего сервера (и голосового контекста).
  broadcastUsers(): void {
    for (const user of this.list()) {
      this.getSocket(user.sessionId)?.emit('state:users', this.visibleFor(user.sessionId));
    }
  }

  updateAccountInServerContext(
    userId: string,
    serverId: string,
    patch: Partial<OnlineUser>,
    broadcast = true,
  ): OnlineUser[] {
    const updated: OnlineUser[] = [];
    for (const online of this.sessionsOf(userId)) {
      if (!this.inServerContext(online, serverId)) continue;
      Object.assign(online, patch);
      updated.push(online);
    }
    if (broadcast && updated.length > 0) this.broadcastUsers();
    return updated;
  }

  voiceContextFor(online: OnlineUser | undefined): VoiceContext {
    const channelId = online?.channelId ?? null;
    if (!online || !channelId) {
      return { serverId: null, channelId: null, canBroadcast: false, groups: [] };
    }
    const channel = this.store.channelById(channelId);
    if (!channel) {
      return { serverId: null, channelId: null, canBroadcast: false, groups: [] };
    }
    const serverId = channel.serverId;
    const server = this.store.serverById(serverId);
    const view =
      (online.isGuest ? { role: 'guest' as BaseRole, roleIds: [] } : this.memberRoleView(serverId, online.id)) ??
      { role: online.role, roleIds: online.roleIds };
    const roles = this.store.roles(serverId);
    const canBroadcast = !online.isGuest && hasPermission(view, roles, 'broadcast');
    const canSeeGroups = !online.isGuest && (hasPermission(view, roles, 'groups') || canBroadcast);
    return {
      serverId,
      serverName: server?.name,
      channelId,
      channelName: channel.name,
      canBroadcast,
      groups: canSeeGroups ? this.store.broadcastGroups(serverId) : [],
    };
  }

  emitVoiceContext(sessionId: string): void {
    const online = this.get(sessionId);
    if (!online) return;
    this.getSocket(sessionId)?.emit('voice:context', this.voiceContextFor(online));
  }

  emitVoiceContextForServer(serverId: string): void {
    for (const user of this.list()) {
      if (this.voiceServerOf(user) !== serverId) continue;
      this.getSocket(user.sessionId)?.emit('voice:context', this.voiceContextFor(user));
    }
  }

  endAccount(userId: string, reason: string): void {
    for (const socket of this.socketsOf(userId)) {
      socket.emit('session:ended', { reason });
      socket.disconnect(true);
    }
  }

  endSession(sessionId: string, reason: string): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    entry.socket.emit('session:ended', { reason });
    entry.socket.disconnect(true);
  }
}
