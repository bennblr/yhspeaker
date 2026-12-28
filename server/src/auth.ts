import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { activeStatus, type BaseRole, type UserStatus } from '@tsds/shared';
import type { AppConfig } from './config.js';
import type { Store, StoredUser } from './store.js';

export interface Account {
  id: string;
  username: string;
  displayName: string;
  label?: string;
  status?: UserStatus;
  role: BaseRole;
  roleIds: string[];
  isGuest: boolean;
  banned: boolean;
  // Активный сервер подключения. Роль и роли-права относятся именно к нему.
  serverId: string | null;
  // Общий администратор платформы: права администратора на любом сервере.
  platformAdmin?: boolean;
  platformLogin?: string;
}

interface TokenPayload {
  sub: string;
  kind: 'user' | 'guest';
  username?: string;
  displayName?: string;
  role?: BaseRole;
}

function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    bcrypt.hash(password, 10, (error, hash) => {
      if (error) reject(error);
      else resolve(hash);
    });
  });
}

function comparePassword(password: string, hash: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    bcrypt.compare(password, hash, (error, equal) => {
      if (error) reject(error);
      else resolve(equal);
    });
  });
}

export function hashChannelPassword(password: string): Promise<string> {
  return hashPassword(password);
}

export function verifyChannelPassword(password: string, hash: string): Promise<boolean> {
  return comparePassword(password, hash);
}

export class AuthService {
  constructor(
    private readonly store: Store,
    private readonly config: AppConfig,
    private readonly isNameTaken: (name: string) => boolean,
  ) {}

  // Аккаунт сам по себе не хранит роль: она берётся из членства на сервере.
  accountFor(user: StoredUser, serverId?: string): Account {
    const preferred = serverId && this.store.membership(serverId, user.id)
      ? serverId
      : this.store.preferredServerId(user.id) ?? null;
    const target = user.platformAdmin
      ? (serverId && this.store.serverById(serverId)
          ? serverId
          : preferred ?? this.store.defaultServerId())
      : preferred;
    const membership = target ? this.store.membership(target, user.id) : undefined;
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      label: membership?.label,
      status: activeStatus(user.status),
      role: user.platformAdmin ? 'admin' : (membership?.role ?? 'guest'),
      roleIds: user.platformAdmin ? [] : (membership ? [...membership.roleIds] : []),
      isGuest: false,
      banned: user.banned,
      serverId: target,
      ...(user.platformAdmin
        ? { platformAdmin: true, platformLogin: user.platformLogin }
        : {}),
    };
  }

  private sign(payload: TokenPayload, expiresIn: string): string {
    return jwt.sign(payload, this.config.jwtSecret, { expiresIn } as jwt.SignOptions);
  }

  private issueToken(account: Account): string {
    return this.sign(
      {
        sub: account.id,
        kind: account.isGuest ? 'guest' : 'user',
        username: account.username,
        displayName: account.displayName,
        role: account.role,
      },
      account.isGuest ? '12h' : '30d',
    );
  }

  // Свежий токен при каждом подключении: пока человек заходит хотя бы раз
  // в месяц, приложение не просит логин заново.
  refreshToken(account: Account): string {
    return this.issueToken(account);
  }

  async register(input: {
    username: string;
    password: string;
    displayName?: string;
  }): Promise<{ token: string; account: Account }> {
    const username = input.username.trim();
    const displayName = (input.displayName?.trim() || username).slice(0, 32);
    if (this.store.userByUsername(username)) {
      throw new Error('Этот логин уже занят');
    }
    if (this.store.isIdentityTaken(displayName)) {
      throw new Error('Это имя уже используется');
    }

    const passwordHash = await hashPassword(input.password);
    const user = this.store.createUser({ username, displayName, passwordHash });
    const account = this.accountFor(user);
    return { token: this.issueToken(account), account };
  }

  async login(input: { username: string; password: string }): Promise<{
    token: string;
    account: Account;
  }> {
    const user = this.store.userByUsername(input.username);
    if (!user) throw new Error('Неверный логин или пароль');
    const valid = await comparePassword(input.password, user.passwordHash);
    if (!valid) throw new Error('Неверный логин или пароль');
    if (user.banned) throw new Error('Аккаунт заблокирован администратором');
    const account = this.accountFor(user);
    return { token: this.issueToken(account), account };
  }

  guest(displayNameRaw: string, inviteCode: string | undefined): { token: string; account: Account } {
    if (!this.config.allowGuests) throw new Error('Гостевой вход отключён');
    const displayName = displayNameRaw.trim().slice(0, 32);
    if (displayName.length < 2) throw new Error('Имя должно содержать минимум 2 символа');

    if (this.store.guestInviteRequired) {
      const expected = Buffer.from(this.store.inviteCode);
      const provided = Buffer.from((inviteCode ?? '').trim());
      if (!provided.length) throw new Error('Введите код приглашения');
      if (
        expected.length !== provided.length ||
        !crypto.timingSafeEqual(expected, provided)
      ) {
        throw new Error('Неверный код приглашения');
      }
    }
    if (this.isNameTaken(displayName)) {
      throw new Error('Это имя уже используется');
    }

    const account: Account = {
      id: crypto.randomUUID(),
      username: displayName,
      displayName,
      role: 'guest',
      roleIds: [],
      isGuest: true,
      banned: false,
      // Гость входит только на основной сервер: списка серверов у него нет.
      serverId: this.store.defaultServerId(),
    };
    return { token: this.issueToken(account), account };
  }

  verifyToken(token: string): Account | null {
    try {
      const payload = jwt.verify(token, this.config.jwtSecret) as TokenPayload;
      // Авторизованный гость сохраняется с тем же id, поэтому его старый токен
      // должен сразу резолвиться в аккаунт участника.
      const user = this.store.userById(payload.sub);
      if (user) {
        if (user.banned) return null;
        return this.accountFor(user);
      }
      if (payload.kind !== 'guest' || !payload.displayName) return null;
      return {
        id: payload.sub,
        username: payload.displayName,
        displayName: payload.displayName,
        role: 'guest',
        roleIds: [],
        isGuest: true,
        banned: false,
        serverId: this.store.defaultServerId(),
      };
    } catch {
      return null;
    }
  }

  private uniqueUsername(displayName: string): string {
    const base = displayName
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, '_')
      .replace(/^[_.-]+|[_.-]+$/g, '')
      .slice(0, 20);
    const root = base.length >= 3 ? base : 'guest';
    let candidate = root;
    let suffix = 1;
    while (this.store.userByUsername(candidate)) {
      suffix += 1;
      candidate = `${root}${suffix}`;
    }
    return candidate;
  }

  private platformUsername(login: string): string {
    const base = login
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, '_')
      .replace(/^[_.-]+|[_.-]+$/g, '')
      .slice(0, 20);
    const root = base.length >= 3 ? base : `pa_${base || 'admin'}`;
    let candidate = root;
    let suffix = 1;
    while (this.store.userByUsername(candidate)) {
      suffix += 1;
      candidate = `${root}${suffix}`;
    }
    return candidate.slice(0, 24);
  }

  private platformDisplayName(baseRaw: string, login: string, exceptId: string | null): string {
    const base = (baseRaw.trim() || login).slice(0, 32);
    const taken = (name: string) => {
      const normalized = name.trim().toLowerCase();
      return this.store.users().some(
        (u) =>
          u.id !== exceptId &&
          (u.displayName.toLowerCase() === normalized ||
            u.username.toLowerCase() === normalized),
      );
    };
    if (!taken(base)) return base;
    const suffix = ` (${login})`;
    const room = Math.max(1, 32 - suffix.length);
    const candidate = `${base.slice(0, room)}${suffix}`.slice(0, 32);
    if (!taken(candidate)) return candidate;
    let index = 2;
    let next = `${base.slice(0, room)}_${index}`;
    while (taken(next)) {
      index += 1;
      next = `${base.slice(0, room)}_${index}`.slice(0, 32);
    }
    return next;
  }

  // Общий администратор платформы: один локальный аккаунт на логин платформы,
  // чтобы права и чаты работали на всех серверах без отдельной регистрации.
  async ensurePlatformAdmin(input: { login: string; name?: string }): Promise<StoredUser> {
    const login = input.login.trim();
    const normalized = login.toLowerCase();
    const existing = this.store.userByPlatformLogin(normalized);
    if (existing) {
      if (existing.banned) this.store.setBanned(existing.id, false);
      const desired = this.platformDisplayName(
        input.name?.trim() || existing.displayName || login,
        normalized,
        existing.id,
      );
      if (desired !== existing.displayName) this.store.renameUser(existing.id, desired);
      this.store.ensurePlatformAdminAccess(existing.id);
      return this.store.userById(existing.id)!;
    }
    const username = this.platformUsername(login);
    const displayName = this.platformDisplayName(input.name?.trim() || login, normalized, null);
    const passwordHash = await hashPassword(crypto.randomBytes(24).toString('base64url'));
    const created = this.store.createPlatformAdmin({
      username,
      displayName,
      passwordHash,
      platformLogin: normalized,
    });
    this.store.ensurePlatformAdminAccess(created.id);
    return this.store.userById(created.id)!;
  }

  async authorizeGuest(input: { id: string; displayName: string; serverId: string }): Promise<{
    token: string;
    account: Account;
    username: string;
    password: string;
  }> {
    if (this.store.userById(input.id)) throw new Error('Гость уже авторизован');
    const username = this.uniqueUsername(input.displayName);
    const password = crypto.randomBytes(9).toString('base64url');
    const passwordHash = await hashPassword(password);
    if (this.store.userById(input.id)) throw new Error('Гость уже авторизован');
    const user = this.store.createAuthorizedUser({
      id: input.id,
      username,
      displayName: input.displayName,
      passwordHash,
    }, input.serverId);
    const account = this.accountFor(user, input.serverId);
    return { token: this.issueToken(account), account, username, password };
  }
}
