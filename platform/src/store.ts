import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { MAX_VOICE_PARTICIPANTS, MIN_VOICE_PARTICIPANTS, type ServerKind } from '@tsds/shared';

export interface TenantRecord {
  id: string;
  name: string;
  domains: string[];
  httpPort: number;
  rtcMinPort: number;
  rtcMaxPort: number;
  maxParticipants: number;
  jwtSecret: string;
  adminLogin: string;
  adminPasswordEnc: string;
  createdAt: number;
  running: boolean;
  // Секрет для внутренних вызовов между платформой и процессом тенанта.
  internalToken?: string;
}

// Отдельный сервер, созданный пользователем внутри приложения: живёт в том же
// процессе и хранилище, что и создавший его тенант, но имеет собственный домен.
export interface StandaloneRecord {
  id: string;
  tenantId: string;
  serverId: string;
  name: string;
  kind: ServerKind;
  slug: string;
  domain: string;
  ownerId: string;
  ownerName: string;
  memberCount: number;
  createdAt: number;
}

// Общий администратор всех серверов. Владелец (owner) — исходный аккаунт из
// PLATFORM_ADMIN_*; остальным полные права выдаёт любой действующий админ.
export interface AdminRecord {
  login: string;
  name: string;
  passwordHash: string;
  owner?: boolean;
  createdAt: number;
  createdBy?: string;
}

interface PlatformData {
  version: 1;
  admins: AdminRecord[];
  servers: TenantRecord[];
  standalones: StandaloneRecord[];
}

function clone(server: TenantRecord): TenantRecord {
  return { ...server, domains: [...server.domains] };
}

function cloneStandalone(record: StandaloneRecord): StandaloneRecord {
  return { ...record };
}

function normalizeAdmin(raw: unknown): AdminRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<AdminRecord>;
  if (typeof item.login !== 'string' || !item.login.trim() || typeof item.passwordHash !== 'string') {
    return null;
  }
  const record: AdminRecord = {
    login: item.login.trim(),
    name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : item.login.trim(),
    passwordHash: item.passwordHash,
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
  };
  if (item.owner === true) record.owner = true;
  if (typeof item.createdBy === 'string' && item.createdBy) record.createdBy = item.createdBy;
  return record;
}

function cloneAdmin(admin: AdminRecord): AdminRecord {
  return { ...admin };
}

function rootAdmin(login: string, password: string): AdminRecord {
  return {
    login: login.trim() || 'admin',
    name: 'Главный администратор',
    passwordHash: bcrypt.hashSync(password, 10),
    owner: true,
    createdAt: Date.now(),
    createdBy: 'system',
  };
}

function clampParticipants(value: number): number {
  return Math.min(MAX_VOICE_PARTICIPANTS, Math.max(MIN_VOICE_PARTICIPANTS, Math.round(value)));
}

function withDefaults(server: TenantRecord): TenantRecord {
  const ports = server.rtcMaxPort - server.rtcMinPort + 1;
  return {
    ...server,
    domains: Array.isArray(server.domains) ? server.domains : [],
    internalToken:
      typeof server.internalToken === 'string' && server.internalToken.length >= 16
        ? server.internalToken
        : crypto.randomBytes(24).toString('hex'),
    maxParticipants:
      typeof server.maxParticipants === 'number'
        ? clampParticipants(server.maxParticipants)
        : clampParticipants(Math.floor(ports / 2)),
  };
}

function normalizeStandalone(raw: unknown): StandaloneRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<StandaloneRecord>;
  if (
    typeof item.id !== 'string' ||
    typeof item.tenantId !== 'string' ||
    typeof item.serverId !== 'string' ||
    typeof item.name !== 'string' ||
    typeof item.domain !== 'string'
  ) {
    return null;
  }
  return {
    id: item.id,
    tenantId: item.tenantId,
    serverId: item.serverId,
    name: item.name,
    kind: item.kind === 'work' ? 'work' : 'gaming',
    slug: typeof item.slug === 'string' ? item.slug : item.domain.split('.')[0] ?? '',
    domain: item.domain,
    ownerId: typeof item.ownerId === 'string' ? item.ownerId : '',
    ownerName: typeof item.ownerName === 'string' ? item.ownerName : '',
    memberCount: typeof item.memberCount === 'number' ? item.memberCount : 0,
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
  };
}

export class PlatformStore {
  private data: PlatformData;
  private readonly file: string;

  constructor(
    dataDir: string,
    adminLogin: string,
    adminPassword: string,
  ) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.file = path.join(dataDir, 'platform.json');

    if (fs.existsSync(this.file)) {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<PlatformData> & {
        admin?: AdminRecord;
      };
      if ((!parsed.admin && !Array.isArray(parsed.admins)) || !Array.isArray(parsed.servers)) {
        throw new Error(`Повреждён файл платформы: ${this.file}`);
      }
      const admins = Array.isArray(parsed.admins)
        ? parsed.admins.map(normalizeAdmin).filter((item): item is AdminRecord => item !== null)
        : [];
      if (admins.length === 0 && parsed.admin) {
        const legacy = normalizeAdmin({ ...parsed.admin, owner: true });
        if (legacy) admins.push(legacy);
      }
      if (admins.length === 0) {
        admins.push(rootAdmin(adminLogin, adminPassword));
      }
      if (!admins.some((admin) => admin.owner)) admins[0].owner = true;
      this.data = {
        version: 1,
        admins,
        servers: parsed.servers.map(withDefaults),
        standalones: Array.isArray(parsed.standalones)
          ? parsed.standalones
              .map(normalizeStandalone)
              .filter((item): item is StandaloneRecord => item !== null)
          : [],
      };
    } else {
      this.data = {
        version: 1,
        admins: [rootAdmin(adminLogin, adminPassword)],
        servers: [],
        standalones: [],
      };
    }
    this.save();
  }

  get adminLogin(): string {
    const owner = this.data.admins.find((admin) => admin.owner) ?? this.data.admins[0];
    return owner?.login ?? '';
  }

  admins(): AdminRecord[] {
    const list = [...this.data.admins];
    const owner = list.find((admin) => admin.owner) ?? list[0];
    return list
      .sort((a, b) => Number(Boolean(b.owner)) - Number(Boolean(a.owner)) || a.createdAt - b.createdAt)
      .map((admin) => ({ ...cloneAdmin(admin), owner: admin === owner }));
  }

  adminByLogin(login: string): AdminRecord | undefined {
    const normalized = login.trim().toLowerCase();
    if (!normalized) return undefined;
    const admin = this.data.admins.find((item) => item.login.toLowerCase() === normalized);
    return admin ? cloneAdmin(admin) : undefined;
  }

  verifyAdminPassword(login: string, password: string): boolean {
    const admin = this.data.admins.find(
      (item) => item.login.toLowerCase() === login.trim().toLowerCase(),
    );
    return admin ? bcrypt.compareSync(password, admin.passwordHash) : false;
  }

  addAdmin(input: {
    login: string;
    name: string;
    password: string;
    createdBy: string;
  }): AdminRecord | undefined {
    if (this.adminByLogin(input.login)) return undefined;
    const admin: AdminRecord = {
      login: input.login.trim(),
      name: input.name.trim() || input.login.trim(),
      passwordHash: bcrypt.hashSync(input.password, 10),
      createdAt: Date.now(),
      createdBy: input.createdBy,
    };
    this.data.admins.push(admin);
    this.save();
    return cloneAdmin(admin);
  }

  setAdminPassword(login: string, password: string): boolean {
    const admin = this.data.admins.find(
      (item) => item.login.toLowerCase() === login.trim().toLowerCase(),
    );
    if (!admin) return false;
    admin.passwordHash = bcrypt.hashSync(password, 10);
    this.save();
    return true;
  }

  removeAdmin(login: string): boolean {
    const index = this.data.admins.findIndex(
      (item) => item.login.toLowerCase() === login.trim().toLowerCase(),
    );
    if (index < 0) return false;
    this.data.admins.splice(index, 1);
    this.save();
    return true;
  }

  servers(): TenantRecord[] {
    return this.data.servers.map(clone);
  }

  serverById(id: string): TenantRecord | undefined {
    const server = this.data.servers.find((item) => item.id === id);
    return server ? clone(server) : undefined;
  }

  serverByDomain(domain: string): TenantRecord | undefined {
    const server = this.data.servers.find((item) => item.domains.includes(domain));
    return server ? clone(server) : undefined;
  }

  serverByInternalToken(token: string): TenantRecord | undefined {
    if (!token) return undefined;
    const server = this.data.servers.find((item) => item.internalToken === token);
    return server ? clone(server) : undefined;
  }

  standalones(): StandaloneRecord[] {
    return this.data.standalones.map(cloneStandalone);
  }

  standaloneById(id: string): StandaloneRecord | undefined {
    const record = this.data.standalones.find((item) => item.id === id);
    return record ? cloneStandalone(record) : undefined;
  }

  standaloneByDomain(domain: string): StandaloneRecord | undefined {
    const record = this.data.standalones.find((item) => item.domain === domain);
    return record ? cloneStandalone(record) : undefined;
  }

  standaloneByServerId(tenantId: string, serverId: string): StandaloneRecord | undefined {
    const record = this.data.standalones.find(
      (item) => item.tenantId === tenantId && item.serverId === serverId,
    );
    return record ? cloneStandalone(record) : undefined;
  }

  addStandalone(record: StandaloneRecord): StandaloneRecord {
    this.data.standalones.push(cloneStandalone(record));
    this.save();
    return cloneStandalone(record);
  }

  updateStandalone(
    id: string,
    patch: Partial<Pick<StandaloneRecord, 'name' | 'memberCount' | 'ownerId' | 'ownerName'>>,
  ): StandaloneRecord | undefined {
    const record = this.data.standalones.find((item) => item.id === id);
    if (!record) return undefined;
    if (typeof patch.name === 'string' && patch.name.trim()) record.name = patch.name.trim();
    if (typeof patch.memberCount === 'number' && Number.isFinite(patch.memberCount)) {
      record.memberCount = Math.max(0, Math.round(patch.memberCount));
    }
    if (typeof patch.ownerId === 'string') record.ownerId = patch.ownerId;
    if (typeof patch.ownerName === 'string') record.ownerName = patch.ownerName;
    this.save();
    return cloneStandalone(record);
  }

  removeStandalone(id: string): StandaloneRecord | undefined {
    const index = this.data.standalones.findIndex((item) => item.id === id);
    if (index < 0) return undefined;
    const [removed] = this.data.standalones.splice(index, 1);
    this.save();
    return cloneStandalone(removed);
  }

  standalonesOfTenant(tenantId: string): StandaloneRecord[] {
    return this.data.standalones
      .filter((item) => item.tenantId === tenantId)
      .map(cloneStandalone);
  }

  domainOwner(domain: string, exceptId?: string): TenantRecord | undefined {
    const server = this.data.servers.find(
      (item) => item.id !== exceptId && item.domains.includes(domain),
    );
    return server ? clone(server) : undefined;
  }

  addServer(server: TenantRecord): TenantRecord {
    const prepared = withDefaults(server);
    this.data.servers.push(clone(prepared));
    this.save();
    return clone(prepared);
  }

  updateServer(
    id: string,
    patch: Partial<
      Pick<
        TenantRecord,
        'name' | 'domains' | 'adminLogin' | 'maxParticipants' | 'rtcMinPort' | 'rtcMaxPort'
      >
    >,
  ): TenantRecord | undefined {
    const server = this.data.servers.find((item) => item.id === id);
    if (!server) return undefined;
    if (typeof patch.name === 'string') server.name = patch.name;
    if (Array.isArray(patch.domains)) server.domains = [...patch.domains];
    if (typeof patch.adminLogin === 'string') server.adminLogin = patch.adminLogin;
    if (typeof patch.maxParticipants === 'number') {
      server.maxParticipants = clampParticipants(patch.maxParticipants);
    }
    if (typeof patch.rtcMinPort === 'number') server.rtcMinPort = patch.rtcMinPort;
    if (typeof patch.rtcMaxPort === 'number') server.rtcMaxPort = patch.rtcMaxPort;
    this.save();
    return clone(server);
  }

  setRunning(id: string, running: boolean): TenantRecord | undefined {
    const server = this.data.servers.find((item) => item.id === id);
    if (!server) return undefined;
    server.running = running;
    this.save();
    return clone(server);
  }

  removeServer(id: string): TenantRecord | undefined {
    const index = this.data.servers.findIndex((item) => item.id === id);
    if (index < 0) return undefined;
    const [removed] = this.data.servers.splice(index, 1);
    this.save();
    return clone(removed);
  }

  save(): void {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    try {
      fs.chmodSync(this.file, 0o600);
    } catch {
      /* Windows may ignore POSIX modes */
    }
  }
}
