import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import {
  APP_VERSION,
  MAX_VOICE_PARTICIPANTS,
  MIN_VOICE_PARTICIPANTS,
  statsDateKey,
  summarizeOnlineStats,
  type OnlineStatsFile,
} from '@tsds/shared';
import { PlatformAuth } from './auth.js';
import { config } from './config.js';
import { decryptSecret, encryptSecret, randomPassword, randomToken } from './crypto.js';
import { DomainError, baseDomainFor, normalizeDomain, normalizeHostHeader, slugifyHostLabel } from './domain.js';
import { forwardHttp, forwardUpgrade } from './proxy.js';
import { PlatformStore, type AdminRecord, type StandaloneRecord, type TenantRecord } from './store.js';
import { TenantSupervisor } from './supervisor.js';

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const store = new PlatformStore(config.dataDir, config.adminLogin, config.adminPassword);
const auth = new PlatformAuth(config.jwtSecret);
const supervisor = new TenantSupervisor(config, store, (tenant) =>
  decryptSecret(tenant.adminPasswordEnc, config.secretKey),
);

const app = express();
const httpServer = http.createServer(app);
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy ? 1 : false);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self), display-capture=(self)');
  next();
});

function wrap(
  handler: (req: Request, res: Response) => Promise<void>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    handler(req, res).catch(next);
  };
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new HttpError(400, issue?.message || 'Некорректные данные');
  }
  return result.data;
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7) : null;
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = bearerToken(req);
  if (!token) {
    next(new HttpError(401, 'Требуется авторизация'));
    return;
  }
  const login = auth.verify(token);
  // Аккаунт проверяем в хранилище: удалённый администратор теряет доступ сразу.
  const admin = login ? store.adminByLogin(login) : undefined;
  if (!admin) {
    next(new HttpError(401, 'Сессия истекла, войдите заново'));
    return;
  }
  res.locals.admin = admin;
  next();
}

function currentAdmin(res: Response): AdminRecord {
  return res.locals.admin as AdminRecord;
}

function publicAdmin(admin: AdminRecord, selfLogin: string) {
  return {
    login: admin.login,
    name: admin.name,
    owner: Boolean(admin.owner),
    createdAt: admin.createdAt,
    createdBy: admin.createdBy,
    self: admin.login.toLowerCase() === selfLogin.toLowerCase(),
  };
}

function cleanDomains(raw: string[], exceptId?: string): string[] {
  const domains = [...new Set(raw.map((domain) => normalizeDomain(domain)))];
  for (const domain of domains) {
    if (config.publicHost && domain === config.publicHost) {
      throw new HttpError(400, `Домен ${domain} занят панелью платформы`);
    }
    if (store.standaloneByDomain(domain)) {
      throw new HttpError(409, `Домен ${domain} занят самостоятельным сервером`);
    }
    const owner = store.domainOwner(domain, exceptId);
    if (owner) {
      throw new HttpError(409, `Домен ${domain} уже привязан к серверу «${owner.name}»`);
    }
  }
  return domains;
}

function standaloneSuffix(tenant: TenantRecord): string {
  if (config.tenantDomainSuffix) return config.tenantDomainSuffix;
  return baseDomainFor(tenant.domains, config.publicHost);
}

function primaryTenantDomain(tenant: TenantRecord): string {
  const domains = tenant.domains;
  if (domains.length === 0) return '';
  const suffix = config.tenantDomainSuffix || baseDomainFor(domains, config.publicHost);
  if (suffix) {
    if (domains.includes(suffix)) return suffix;
    const related = domains.filter((domain) => domain.endsWith(`.${suffix}`));
    if (related.length > 0) {
      return related.reduce((best, domain) =>
        domain.split('.').length < best.split('.').length ? domain : best,
      );
    }
  }
  return domains[0];
}

const STANDALONE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])$/;

function normalizeStandaloneSlug(raw: string): string | null {
  const slug = raw.trim().toLowerCase();
  return STANDALONE_SLUG_RE.test(slug) ? slug : null;
}

function allocateStandaloneDomain(
  tenant: TenantRecord,
  name: string,
  requestedSlug?: string,
): { domain: string; slug: string } {
  const suffix = standaloneSuffix(tenant);
  if (!suffix) {
    throw new HttpError(409, 'Самостоятельные серверы недоступны: не настроен домен платформы');
  }
  const taken = (candidate: string) =>
    candidate === config.publicHost ||
    Boolean(store.serverByDomain(candidate)) ||
    Boolean(store.standaloneByDomain(candidate)) ||
    tenant.domains.includes(candidate) ||
    Boolean(store.domainOwner(candidate));
  if (requestedSlug) {
    const slug = normalizeStandaloneSlug(requestedSlug);
    if (!slug) {
      throw new HttpError(400, 'Ссылка: 2–32 символа, латиница, цифры и дефис');
    }
    const domain = `${slug}.${suffix}`;
    if (taken(domain)) {
      throw new HttpError(409, `Ссылка ${domain} уже занята — выберите другую`);
    }
    return { domain, slug };
  }
  const base = slugifyHostLabel(name) || 'server';
  let slug = base;
  let domain = `${slug}.${suffix}`;
  for (let index = 2; index < 100 && taken(domain); index += 1) {
    slug = `${base}-${index}`;
    domain = `${slug}.${suffix}`;
  }
  if (taken(domain)) {
    slug = `${base}-${crypto.randomBytes(2).toString('hex')}`;
    domain = `${slug}.${suffix}`;
  }
  return { domain, slug };
}

function defaultTenantDomains(name: string): string[] {
  const suffix = config.tenantDomainSuffix;
  if (!suffix) return [];
  const base = slugifyHostLabel(name) || 'server';
  let candidate = `${base}.${suffix}`;
  for (let index = 2; index < 100 && store.domainOwner(candidate); index += 1) {
    candidate = `${base}-${index}.${suffix}`;
  }
  if (store.domainOwner(candidate)) {
    candidate = `${base}-${crypto.randomBytes(2).toString('hex')}.${suffix}`;
  }
  return [candidate];
}

function allocateHttpPort(): number {
  const used = new Set(store.servers().map((server) => server.httpPort));
  for (let port = config.httpPortStart; port <= config.httpPortEnd; port += 1) {
    if (!used.has(port)) return port;
  }
  throw new HttpError(409, 'Свободные HTTP-порты для серверов закончились');
}

function allocateRtcRange(
  participants: number,
  exceptId?: string,
): { min: number; max: number } {
  const size = participants * 2;
  const blocks = store
    .servers()
    .filter((server) => server.id !== exceptId)
    .map((server) => [server.rtcMinPort, server.rtcMaxPort] as const)
    .sort((a, b) => a[0] - b[0]);
  let cursor = config.rtcPoolStart;
  for (const [min, max] of blocks) {
    if (cursor + size - 1 < min) break;
    cursor = Math.max(cursor, max + 1);
  }
  if (cursor + size - 1 > config.rtcPoolEnd) {
    throw new HttpError(
      409,
      `В пуле RTC не хватает ${size} портов для ${participants} участников. Уменьшите лимит или расширьте пул`,
    );
  }
  return { min: cursor, max: cursor + size - 1 };
}

function serverView(server: TenantRecord) {
  const runtime = supervisor.view(server.id);
  return {
    id: server.id,
    name: server.name,
    domains: server.domains,
    primaryDomain: primaryTenantDomain(server),
    httpPort: server.httpPort,
    rtcMinPort: server.rtcMinPort,
    rtcMaxPort: server.rtcMaxPort,
    maxParticipants: server.maxParticipants,
    adminLogin: server.adminLogin,
    createdAt: server.createdAt,
    desiredRunning: server.running,
    status: runtime.status,
    lastError: runtime.lastError,
    startedAt: runtime.startedAt,
    restarts: runtime.restarts,
  };
}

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

function findRustInstaller() {
  return findInstaller((name) => /rust.*\.exe$/i.test(name));
}

function findAndroidApk() {
  return findInstaller((name) => /\.apk$/i.test(name));
}

function platformMeta() {
  const installer = findDesktopInstaller();
  return {
    publicHost: config.publicHost,
    tenantDomainSuffix: config.tenantDomainSuffix,
    announcedIp: config.announcedIp,
    httpPortStart: config.httpPortStart,
    httpPortEnd: config.httpPortEnd,
    rtcPoolStart: config.rtcPoolStart,
    rtcPoolEnd: config.rtcPoolEnd,
    defaultMaxParticipants: config.defaultMaxParticipants,
    maxParticipantsLimit: MAX_VOICE_PARTICIPANTS,
    adminLogin: store.adminLogin,
    version: APP_VERSION,
    desktop: {
      available: Boolean(installer),
      fileName: installer?.name ?? null,
      size: installer?.size ?? 0,
    },
  };
}

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const times = cpu.times;
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

let lastCpuTimes = cpuTimes();
let cpuPercent = 0;

setInterval(() => {
  const current = cpuTimes();
  const totalDelta = current.total - lastCpuTimes.total;
  const idleDelta = current.idle - lastCpuTimes.idle;
  if (totalDelta > 0) {
    cpuPercent = Math.min(100, Math.max(0, (1 - idleDelta / totalDelta) * 100));
    lastCpuTimes = current;
  }
}, 3000).unref();

function memoryMetrics() {
  const total = os.totalmem();
  let available = os.freemem();
  try {
    const match = /^MemAvailable:\s+(\d+)\s+kB/im.exec(fs.readFileSync('/proc/meminfo', 'utf8'));
    if (match) available = Number(match[1]) * 1024;
  } catch {
    /* не Linux — используем os.freemem */
  }
  const used = Math.max(0, total - available);
  return { total, used, percent: total > 0 ? (used / total) * 100 : 0 };
}

function diskMetrics() {
  try {
    const stat = fs.statfsSync('/');
    const total = stat.blocks * stat.bsize;
    const free = stat.bavail * stat.bsize;
    const used = Math.max(0, total - free);
    return { total, used, percent: total > 0 ? (used / total) * 100 : 0 };
  } catch {
    return null;
  }
}

function systemMetrics() {
  const load = os.loadavg();
  const memory = memoryMetrics();
  const disk = diskMetrics();
  return {
    cpu: {
      percent: Number(cpuPercent.toFixed(1)),
      cores: os.cpus().length,
      load1: Number(load[0].toFixed(2)),
      load5: Number(load[1].toFixed(2)),
      load15: Number(load[2].toFixed(2)),
    },
    memory: {
      percent: Number(memory.percent.toFixed(1)),
      used: memory.used,
      total: memory.total,
    },
    disk: disk && {
      percent: Number(disk.percent.toFixed(1)),
      used: disk.used,
      total: disk.total,
    },
  };
}

// ---------- rate limiting ----------

const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function checkLoginRateLimit(key: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + 60_000 });
    return;
  }
  entry.count += 1;
  if (entry.count > 10) {
    throw new HttpError(429, 'Слишком много попыток входа. Попробуйте через минуту');
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of loginAttempts) {
    if (entry.resetAt <= now) loginAttempts.delete(key);
  }
}, 60_000).unref();

// ---------- platform API ----------

const loginSchema = z.object({
  login: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(200),
});

const participantsSchema = z
  .number()
  .int('Участники: целое число')
  .min(MIN_VOICE_PARTICIPANTS, `Участники: минимум ${MIN_VOICE_PARTICIPANTS}`)
  .max(MAX_VOICE_PARTICIPANTS, `Участники: максимум ${MAX_VOICE_PARTICIPANTS}`);

const createServerSchema = z.object({
  name: z.string().trim().min(2, 'Название: минимум 2 символа').max(48),
  domains: z.array(z.string()).max(20).optional(),
  maxParticipants: participantsSchema.optional(),
  adminLogin: z
    .string()
    .trim()
    .min(3, 'Логин администратора: минимум 3 символа')
    .max(32)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Логин: латиница, цифры, точка, дефис и подчёркивание')
    .optional(),
  adminPassword: z.string().min(8, 'Пароль: минимум 8 символов').max(100).optional(),
});

const updateServerSchema = z.object({
  name: z.string().trim().min(2).max(48).optional(),
  domains: z.array(z.string()).max(20).optional(),
  maxParticipants: participantsSchema.optional(),
});

const deleteServerSchema = z.object({
  confirmName: z.string().trim().min(1).max(64),
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8, 'Новый пароль: минимум 8 символов').max(200),
});

const platformApi = express.Router();
platformApi.use(express.json({ limit: '64kb' }));

platformApi.get('/health', (_req, res) => {
  const servers = store.servers();
  res.json({
    ok: true,
    version: APP_VERSION,
    servers: servers.length,
    running: servers.filter((server) => supervisor.isRunning(server.id)).length,
  });
});

platformApi.post(
  '/login',
  wrap(async (req, res) => {
    checkLoginRateLimit(`login:${req.ip}`);
    const body = parseBody(loginSchema, req.body);
    if (!store.verifyAdminPassword(body.login, body.password)) {
      throw new HttpError(401, 'Неверный логин или пароль');
    }
    const admin = store.adminByLogin(body.login);
    if (!admin) throw new HttpError(401, 'Неверный логин или пароль');
    res.json({ token: auth.sign(admin.login), admin: publicAdmin(admin, admin.login) });
  }),
);

platformApi.get('/me', requireAdmin, (_req, res) => {
  const me = currentAdmin(res);
  res.json({ admin: publicAdmin(me, me.login) });
});

platformApi.get('/overview', requireAdmin, (_req, res) => {
  const me = currentAdmin(res);
  res.json({
    servers: store.servers().map(serverView),
    meta: platformMeta(),
    system: systemMetrics(),
    me: publicAdmin(me, me.login),
  });
});

platformApi.get('/servers/:id/stats', requireAdmin, (req, res, next) => {
  try {
    const tenant = store.serverById(req.params.id);
    if (!tenant) throw new HttpError(404, 'Сервер не найден');
    const raw = Number.parseInt(String(req.query.days ?? '7'), 10);
    const days = Number.isFinite(raw) ? Math.min(90, Math.max(1, raw)) : 7;
    const file = path.join(config.dataDir, 'tenants', tenant.id, 'data', 'stats.json');
    let data: OnlineStatsFile = { version: 1, days: {} };
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as OnlineStatsFile;
        if (parsed?.version === 1 && parsed.days) data = parsed;
      } catch {
        /* повреждённый файл — показываем пустую статистику */
      }
    }
    const now = Date.now();
    const from = now - days * 86_400_000;
    const cutoff = statsDateKey(from);
    const list = Object.values(data.days).filter((day) => day.date >= cutoff);
    res.json({ stats: summarizeOnlineStats(list, from, now) });
  } catch (error) {
    next(error);
  }
});

platformApi.post(
  '/servers',
  requireAdmin,
  wrap(async (req, res) => {
    const body = parseBody(createServerSchema, req.body);
    const requestedDomains = body.domains ?? [];
    const domains = cleanDomains(
      requestedDomains.length > 0 ? requestedDomains : defaultTenantDomains(body.name),
    );
    const maxParticipants = body.maxParticipants ?? config.defaultMaxParticipants;
    const httpPort = allocateHttpPort();
    const rtc = allocateRtcRange(maxParticipants);
    const id = crypto.randomUUID();
    const adminLogin = body.adminLogin?.trim() || 'admin';
    const adminPassword = body.adminPassword || randomPassword(16);

    const server: TenantRecord = {
      id,
      name: body.name,
      domains,
      httpPort,
      rtcMinPort: rtc.min,
      rtcMaxPort: rtc.max,
      maxParticipants,
      jwtSecret: randomToken(32),
      adminLogin,
      adminPasswordEnc: encryptSecret(adminPassword, config.secretKey),
      createdAt: Date.now(),
      running: true,
    };
    store.addServer(server);
    await supervisor.start(id);
    const created = store.serverById(id) ?? server;
    res.status(201).json({
      server: serverView(created),
      credentials: { login: adminLogin, password: adminPassword },
    });
  }),
);

platformApi.patch(
  '/servers/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const tenant = store.serverById(req.params.id);
    if (!tenant) throw new HttpError(404, 'Сервер не найден');
    const body = parseBody(updateServerSchema, req.body);
    const patch: {
      name?: string;
      domains?: string[];
      maxParticipants?: number;
      rtcMinPort?: number;
      rtcMaxPort?: number;
    } = {};
    if (body.name !== undefined) patch.name = body.name;
    if (body.domains !== undefined) patch.domains = cleanDomains(body.domains, tenant.id);

    const participantsChanged =
      body.maxParticipants !== undefined && body.maxParticipants !== tenant.maxParticipants;
    if (participantsChanged) {
      const rtc = allocateRtcRange(body.maxParticipants!, tenant.id);
      patch.maxParticipants = body.maxParticipants;
      patch.rtcMinPort = rtc.min;
      patch.rtcMaxPort = rtc.max;
    }

    const updated = store.updateServer(tenant.id, patch);
    if (!updated) throw new HttpError(404, 'Сервер не найден');
    const nameChanged = patch.name !== undefined && patch.name !== tenant.name;
    if ((nameChanged || participantsChanged) && updated.running) {
      void supervisor.restart(updated.id);
    }
    res.json({ server: serverView(updated) });
  }),
);

platformApi.post(
  '/servers/:id/start',
  requireAdmin,
  wrap(async (req, res) => {
    const tenant = store.serverById(req.params.id);
    if (!tenant) throw new HttpError(404, 'Сервер не найден');
    store.setRunning(tenant.id, true);
    void supervisor.start(tenant.id);
    res.json({ server: serverView(store.serverById(tenant.id) ?? tenant) });
  }),
);

platformApi.post(
  '/servers/:id/stop',
  requireAdmin,
  wrap(async (req, res) => {
    const tenant = store.serverById(req.params.id);
    if (!tenant) throw new HttpError(404, 'Сервер не найден');
    store.setRunning(tenant.id, false);
    await supervisor.stop(tenant.id);
    res.json({ server: serverView(store.serverById(tenant.id) ?? tenant) });
  }),
);

platformApi.post(
  '/servers/:id/restart',
  requireAdmin,
  wrap(async (req, res) => {
    const tenant = store.serverById(req.params.id);
    if (!tenant) throw new HttpError(404, 'Сервер не найден');
    store.setRunning(tenant.id, true);
    void supervisor.restart(tenant.id);
    res.json({ server: serverView(store.serverById(tenant.id) ?? tenant) });
  }),
);

platformApi.get('/servers/:id/credentials', requireAdmin, (req, res, next) => {
  try {
    const tenant = store.serverById(req.params.id);
    if (!tenant) throw new HttpError(404, 'Сервер не найден');
    res.json({
      login: tenant.adminLogin,
      password: decryptSecret(tenant.adminPasswordEnc, config.secretKey),
    });
  } catch (error) {
    next(error);
  }
});

platformApi.delete(
  '/servers/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const tenant = store.serverById(req.params.id);
    if (!tenant) throw new HttpError(404, 'Сервер не найден');
    const body = parseBody(deleteServerSchema, req.body);
    if (body.confirmName.trim() !== tenant.name) {
      throw new HttpError(400, 'Введите точное название сервера для подтверждения');
    }
    store.setRunning(tenant.id, false);
    await supervisor.stop(tenant.id);

    const trashDir = path.join(config.dataDir, 'trash');
    fs.mkdirSync(trashDir, { recursive: true });
    const suffix = `${tenant.id}-${Date.now()}`;
    let archivedTo: string | null = null;
    const dataDir = path.join(config.dataDir, 'tenants', tenant.id);
    if (fs.existsSync(dataDir)) {
      archivedTo = path.join(trashDir, suffix);
      fs.renameSync(dataDir, archivedTo);
    }
    const logFile = path.join(config.dataDir, 'logs', `${tenant.id}.log`);
    if (fs.existsSync(logFile)) {
      try {
        fs.renameSync(logFile, path.join(trashDir, `${suffix}.log`));
      } catch {
        /* keep log if it is still locked */
      }
    }
    store.removeServer(tenant.id);
    res.json({ ok: true, archivedTo });
  }),
);

platformApi.post(
  '/account/password',
  requireAdmin,
  wrap(async (req, res) => {
    const me = currentAdmin(res);
    const body = parseBody(passwordSchema, req.body);
    if (!store.verifyAdminPassword(me.login, body.currentPassword)) {
      throw new HttpError(400, 'Текущий пароль неверен');
    }
    store.setAdminPassword(me.login, body.newPassword);
    res.json({ ok: true });
  }),
);

const createAdminSchema = z.object({
  login: z
    .string()
    .trim()
    .min(3, 'Логин: минимум 3 символа')
    .max(32, 'Логин: максимум 32 символа')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Логин: латиница, цифры, точка, дефис и подчёркивание'),
  name: z.string().trim().max(32, 'Имя: максимум 32 символа').optional(),
  password: z.string().min(8, 'Пароль: минимум 8 символов').max(100),
});

platformApi.get('/admins', requireAdmin, (_req, res) => {
  const me = currentAdmin(res);
  res.json({ admins: store.admins().map((admin) => publicAdmin(admin, me.login)) });
});

platformApi.post(
  '/admins',
  requireAdmin,
  wrap(async (req, res) => {
    const me = currentAdmin(res);
    const body = parseBody(createAdminSchema, req.body);
    if (store.adminByLogin(body.login)) {
      throw new HttpError(409, 'Администратор с таким логином уже есть');
    }
    const created = store.addAdmin({
      login: body.login,
      name: body.name ?? '',
      password: body.password,
      createdBy: me.login,
    });
    if (!created) throw new HttpError(409, 'Администратор с таким логином уже есть');
    res.status(201).json({ admin: publicAdmin(created, me.login) });
  }),
);

platformApi.delete(
  '/admins/:login',
  requireAdmin,
  wrap(async (req, res) => {
    const me = currentAdmin(res);
    const target = store.adminByLogin(req.params.login);
    if (!target) throw new HttpError(404, 'Администратор не найден');
    if (target.login.toLowerCase() === me.login.toLowerCase()) {
      throw new HttpError(400, 'Нельзя удалить собственный аккаунт');
    }
    if (target.owner) throw new HttpError(400, 'Главного администратора удалить нельзя');
    if (store.admins().length <= 1) {
      throw new HttpError(400, 'Нельзя удалить последнего администратора');
    }
    store.removeAdmin(target.login);
    res.json({ ok: true });
  }),
);

app.use('/api/platform', platformApi);

// ---------- internal API для процессов тенантов ----------

const standaloneCreateSchema = z.object({
  serverId: z.string().trim().min(1).max(128),
  name: z.string().trim().min(2).max(48),
  kind: z.enum(['gaming', 'work']).optional(),
  ownerId: z.string().trim().min(1).max(128),
  ownerName: z.string().trim().max(64).default(''),
  slug: z.string().trim().max(64).optional(),
});

const standalonePatchSchema = z.object({
  name: z.string().trim().min(2).max(48).optional(),
  memberCount: z.number().int().min(0).max(1_000_000).optional(),
  ownerId: z.string().trim().min(1).max(128).optional(),
  ownerName: z.string().trim().max(64).optional(),
});

const adminStandaloneSchema = z.object({
  name: z.string().trim().min(2, 'Название: минимум 2 символа').max(48),
});

function internalTenant(req: Request): TenantRecord {
  const raw = req.headers['x-tenant-token'];
  const token = Array.isArray(raw) ? raw[0] : raw;
  const tenant = token ? store.serverByInternalToken(token) : undefined;
  if (!tenant) throw new HttpError(401, 'Недействительный токен тенанта');
  return tenant;
}

const internalApi = express.Router();
internalApi.use(express.json({ limit: '32kb' }));

internalApi.get('/standalones', (req, res) => {
  const tenant = internalTenant(req);
  res.json({
    standalones: store.standalonesOfTenant(tenant.id),
    primaryDomain: primaryTenantDomain(tenant),
    domains: tenant.domains,
    domainSuffix: standaloneSuffix(tenant),
  });
});

internalApi.post('/standalones', (req, res) => {
  const tenant = internalTenant(req);
  const body = parseBody(standaloneCreateSchema, req.body);
  const existing = store.standaloneByServerId(tenant.id, body.serverId);
  if (existing) {
    res.json({ standalone: existing });
    return;
  }
  const { domain, slug } = allocateStandaloneDomain(tenant, body.name, body.slug);
  const record: StandaloneRecord = {
    id: crypto.randomUUID(),
    tenantId: tenant.id,
    serverId: body.serverId,
    name: body.name,
    kind: body.kind === 'work' ? 'work' : 'gaming',
    slug,
    domain,
    ownerId: body.ownerId,
    ownerName: body.ownerName,
    memberCount: 1,
    createdAt: Date.now(),
  };
  res.status(201).json({ standalone: store.addStandalone(record) });
});

internalApi.patch('/standalones/:serverId', (req, res) => {
  const tenant = internalTenant(req);
  const record = store.standaloneByServerId(tenant.id, req.params.serverId);
  if (!record) throw new HttpError(404, 'Самостоятельный сервер не найден');
  const body = parseBody(standalonePatchSchema, req.body);
  res.json({ standalone: store.updateStandalone(record.id, body) });
});

internalApi.delete('/standalones/:serverId', (req, res) => {
  const tenant = internalTenant(req);
  const record = store.standaloneByServerId(tenant.id, req.params.serverId);
  if (record) store.removeStandalone(record.id);
  res.json({ ok: true });
});

const verifyAdminSchema = z.object({
  login: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(200),
});

const adminCheckSchema = z.object({
  login: z.string().trim().min(1).max(64),
});

const ssoTicketSchema = z.object({
  login: z.string().trim().min(1).max(64),
  domain: z.string().trim().min(1).max(255),
});

function publicPlatformAdmin(admin: AdminRecord): {
  login: string;
  name: string;
  owner: boolean;
} {
  return { login: admin.login, name: admin.name, owner: Boolean(admin.owner) };
}

// Проверка входа общим администратором из арендатора: пароль проверяет
// платформа, чтобы общий аккаунт работал на любом сервере.
internalApi.post(
  '/admin-verify',
  wrap(async (req, res) => {
    const tenant = internalTenant(req);
    const body = parseBody(verifyAdminSchema, req.body);
    checkLoginRateLimit(`tenant-verify:${tenant.id}:${body.login.toLowerCase()}`);
    if (!store.verifyAdminPassword(body.login, body.password)) {
      throw new HttpError(401, 'Неверный логин или пароль');
    }
    const admin = store.adminByLogin(body.login);
    if (!admin) throw new HttpError(401, 'Неверный логин или пароль');
    res.json({ ok: true, admin: publicPlatformAdmin(admin) });
  }),
);

internalApi.post('/admin-check', (req, res) => {
  internalTenant(req);
  const body = parseBody(adminCheckSchema, req.body);
  const admin = store.adminByLogin(body.login);
  res.json({ admin: admin ? publicPlatformAdmin(admin) : null });
});

internalApi.get('/global-servers', (req, res) => {
  const tenant = internalTenant(req);
  const servers = [
    ...store.servers().flatMap((item) => {
      const domain = primaryTenantDomain(item);
      if (!domain) return [];
      return [
        {
          id: `${item.id}:primary`,
          name: item.name,
          domain,
          tenantId: item.id,
          tenantName: item.name,
          primary: true,
          memberCount: 0,
          running: supervisor.isRunning(item.id),
        },
      ];
    }),
    ...store.standalones().map((record) => {
      const parent = store.serverById(record.tenantId);
      return {
        id: `${record.tenantId}:${record.serverId}`,
        name: record.name,
        kind: record.kind,
        domain: record.domain,
        tenantId: record.tenantId,
        tenantName: parent?.name ?? '',
        serverId: record.serverId,
        memberCount: record.memberCount,
        running: parent ? supervisor.isRunning(parent.id) : false,
      };
    }),
  ];
  res.json({ selfTenantId: tenant.id, servers });
});

internalApi.post('/sso-ticket', (req, res) => {
  internalTenant(req);
  const body = parseBody(ssoTicketSchema, req.body);
  const admin = store.adminByLogin(body.login);
  if (!admin) throw new HttpError(404, 'Администратор не найден');
  const targetDomain = normalizeDomain(body.domain);
  const standalone = store.standaloneByDomain(targetDomain);
  const targetTenant = standalone
    ? store.serverById(standalone.tenantId)
    : store.serverByDomain(targetDomain);
  if (!targetTenant) throw new HttpError(404, 'Сервер не найден');
  const ticket = jwt.sign(
    { kind: 'platform-sso', login: admin.login, name: admin.name },
    targetTenant.jwtSecret,
    { expiresIn: '90s' },
  );
  res.json({ ticket, domain: targetDomain });
});

app.use('/api/internal', internalApi);

async function callTenantInternal(
  tenant: TenantRecord,
  method: 'PATCH' | 'DELETE',
  pathSuffix: string,
  body?: unknown,
): Promise<{ ok: boolean; status: number; error?: string }> {
  try {
    const response = await fetch(
      `http://127.0.0.1:${tenant.httpPort}/api/internal${pathSuffix}`,
      {
        method,
        headers: {
          'x-internal-token': tenant.internalToken ?? '',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(6000),
      },
    );
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        status: response.status,
        error: data.error || `Ошибка сервера (${response.status})`,
      };
    }
    return { ok: true, status: response.status };
  } catch {
    return { ok: false, status: 502, error: 'Голосовой сервер недоступен' };
  }
}

// Управление самостоятельными серверами из общей админки платформы.
platformApi.get('/standalones', requireAdmin, (_req, res) => {
  res.json({
    standalones: store.standalones().map((record) => {
      const tenant = store.serverById(record.tenantId);
      return {
        ...record,
        tenantName: tenant?.name ?? '',
        tenantRunning: Boolean(tenant && supervisor.isRunning(tenant.id)),
      };
    }),
  });
});

platformApi.patch(
  '/standalones/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const record = store.standaloneById(req.params.id);
    if (!record) throw new HttpError(404, 'Самостоятельный сервер не найден');
    const body = parseBody(adminStandaloneSchema, req.body);
    const tenant = store.serverById(record.tenantId);
    if (!tenant) throw new HttpError(404, 'Родительский сервер не найден');
    if (!supervisor.isRunning(tenant.id)) {
      throw new HttpError(409, 'Родительский сервер не запущен — переименование невозможно');
    }
    const result = await callTenantInternal(
      tenant,
      'PATCH',
      `/servers/${encodeURIComponent(record.serverId)}`,
      { name: body.name },
    );
    if (!result.ok) {
      throw new HttpError(result.status === 404 ? 404 : 502, result.error ?? 'Не удалось обновить сервер');
    }
    const updated = store.updateStandalone(record.id, { name: body.name });
    res.json({ standalone: updated });
  }),
);

platformApi.delete(
  '/standalones/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const record = store.standaloneById(req.params.id);
    if (!record) throw new HttpError(404, 'Самостоятельный сервер не найден');
    const tenant = store.serverById(record.tenantId);
    if (tenant && supervisor.isRunning(tenant.id)) {
      await callTenantInternal(
        tenant,
        'DELETE',
        `/servers/${encodeURIComponent(record.serverId)}`,
      );
    }
    store.removeStandalone(record.id);
    res.json({ ok: true });
  }),
);

platformApi.use((_req, res) => {
  res.status(404).json({ error: 'Не найдено' });
});

// ---------- ACME / Caddy on-demand TLS ----------

app.get('/api/tls/ask', (req, res) => {
  const raw = req.query.domain;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) {
    res.status(400).type('text/plain').send('domain required');
    return;
  }
  let domain: string;
  try {
    domain = normalizeDomain(String(value));
  } catch {
    res.status(404).type('text/plain').send('unknown domain');
    return;
  }
  if (config.publicHost && domain === config.publicHost) {
    res.type('text/plain').send('ok');
    return;
  }
  if (store.serverByDomain(domain) || store.standaloneByDomain(domain)) {
    res.type('text/plain').send('ok');
    return;
  }
  res.status(404).type('text/plain').send('unknown domain');
});

// ---------- desktop app download ----------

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

const DESKTOP_UPDATE_FILE = /^(?:latest(?:-[A-Za-z0-9_-]+)?\.yml|[A-Za-z0-9][A-Za-z0-9._-]*\.exe(?:\.blockmap)?)$/;

app.get('/desktop-updates/:file', (req, res) => {
  const name = req.params.file;
  if (!DESKTOP_UPDATE_FILE.test(name)) {
    res.status(404).type('text/plain').send('Файл обновления не найден.');
    return;
  }
  const file = path.join(config.desktopInstallerDir, name);
  if (!fs.existsSync(file)) {
    res.status(404).type('text/plain').send('Файл обновления не найден.');
    return;
  }
  res.setHeader(
    'Cache-Control',
    name.endsWith('.yml') ? 'no-store' : 'public, max-age=3600',
  );
  res.sendFile(file);
});

app.get('/download/windows-rust', (_req, res) => {
  const installer = findRustInstaller();
  if (!installer) {
    res.status(404).type('text/plain').send('Сборка LA2Speak Rust пока не загружена.');
    return;
  }
  res.download(installer.file, installer.name);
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

// ---------- platform admin UI ----------

const platformHtml = path.join(config.webDistDir, 'platform.html');
const landingHtml = path.join(config.webDistDir, 'landing.html');

function sendPlatformPage(res: Response): void {
  if (!fs.existsSync(platformHtml)) {
    res
      .status(503)
      .type('text/plain')
      .send('Админка платформы не собрана. Выполните npm run build.');
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(platformHtml);
}

function sendLandingPage(res: Response): void {
  if (!fs.existsSync(landingHtml)) {
    res.status(503).type('text/plain').send('Лендинг не собран. Выполните npm run build.');
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(landingHtml);
}

app.use(
  '/assets',
  express.static(path.join(config.webDistDir, 'assets'), {
    index: false,
    maxAge: '30d',
    immutable: true,
  }),
);
app.use(
  express.static(config.webDistDir, {
    index: false,
    maxAge: '1h',
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
      if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  }),
);
app.get(['/platform', '/platform/', '/platform.html'], (_req, res) => sendPlatformPage(res));

// Лендинг живёт на публичном хосте панели и на корневом домене платформы
// (admin.la2speak.com и la2speak.com). Остальные домены, включая chat.* и домены
// голосовых серверов, уходят в прокси тенантов. Гостевые ссылки не перехватываем.
function isLandingHost(host: string): boolean {
  if (!config.publicHost) return true;
  if (!host) return true;
  if (host === config.publicHost) return true;
  const labels = config.publicHost.split('.');
  return labels.length > 2 && host === labels.slice(-2).join('.');
}

// Клиент для Windows — тоже Chromium, но сайт ему не нужен: в окне приложения
// должна открываться страница голосового сервера, даже если адрес совпадает с
// доменом лендинга. Браузеры по-прежнему получают сайт.
function isDesktopClient(req: Request): boolean {
  return /\bElectron\//i.test(req.headers['user-agent'] ?? '');
}

function serveLanding(req: Request, res: Response, next: NextFunction): void {
  const host = normalizeHostHeader(req.headers.host);
  if (req.query.guest !== undefined || isDesktopClient(req) || !isLandingHost(host)) {
    next();
    return;
  }
  sendLandingPage(res);
}

app.get('/', serveLanding);
app.get(['/guides', '/guides/'], serveLanding);
app.get(['/download/ios', '/download/ios/'], serveLanding);

// ---------- tenant proxy ----------

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );
}

function offlinePage(title: string, message: string, hint: string): string {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>
    :root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0c11;color:#e2e8f0;font:15px/1.55 Inter,"Segoe UI",system-ui,sans-serif}
    main{max-width:460px;padding:32px;border:1px solid #232a3b;border-radius:16px;background:#141824;box-shadow:0 20px 60px rgba(0,0,0,.45)}
    h1{margin:0 0 8px;font-size:20px}p{margin:0 0 10px;color:#8a93a8}code{color:#9a6bff}
  </style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><p>${escapeHtml(hint)}</p></main></body></html>`;
}

function tenantForHost(host: string): TenantRecord | undefined {
  if (!host) return undefined;
  const direct = store.serverByDomain(host);
  if (direct) return direct;
  const standalone = store.standaloneByDomain(host);
  return standalone ? store.serverById(standalone.tenantId) : undefined;
}

app.use((req, res) => {
  const host = normalizeHostHeader(req.headers.host);
  const tenant = tenantForHost(host);
  if (!tenant) {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ error: 'Сервер не найден' });
      return;
    }
    res
      .status(404)
      .type('html')
      .send(
        offlinePage(
          'Сервер не найден',
          'К этому домену не привязан ни один голосовой сервер.',
          'Откройте панель платформы и добавьте домен к нужному серверу.',
        ),
      );
    return;
  }
  if (!supervisor.isRunning(tenant.id)) {
    if (req.path.startsWith('/api/')) {
      res.status(503).json({ error: 'Сервер сейчас не запущен' });
      return;
    }
    res
      .status(503)
      .type('html')
      .send(
        offlinePage(
          'Сервер сейчас не запущен',
          `«${tenant.name}» временно недоступен.`,
          'Администратор платформы может запустить его в панели управления.',
        ),
      );
    return;
  }
  forwardHttp(req, res, tenant.httpPort);
});

httpServer.on('upgrade', (req, socket, head) => {
  const host = normalizeHostHeader(req.headers.host);
  const tenant = tenantForHost(host);
  if (!tenant || !supervisor.isRunning(tenant.id)) {
    socket.end(
      `HTTP/1.1 ${tenant ? '503 Service Unavailable' : '404 Not Found'}\r\nConnection: close\r\n\r\n`,
    );
    return;
  }
  const proto = (req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http') as string;
  forwardUpgrade(req, socket, head, tenant.httpPort, proto);
});

// ---------- errors ----------

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof DomainError) {
    res.status(400).json({ error: error.message });
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: error.issues[0]?.message || 'Некорректные данные' });
    return;
  }
  console.error('[platform] необработанная ошибка', error);
  res.status(500).json({ error: 'Внутренняя ошибка платформы' });
});

// ---------- startup ----------

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[platform] ${signal}: завершение работы`);
  httpServer.close();
  await supervisor.stopAll().catch((error) => console.error('[platform] stop tenants failed', error));
  store.save();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

httpServer.listen(config.port, config.bind, () => {
  console.log(`[platform] LA2Speak Platform ${APP_VERSION} слушает http://${config.bind}:${config.port}`);
  console.log(`[platform] админка: http://127.0.0.1:${config.port}/platform`);
  console.log(`[platform] публичный хост панели: ${config.publicHost || 'не задан'}`);
  console.log(`[platform] ANNOUNCED_IP=${config.announcedIp}, HTTP ${config.httpPortStart}-${config.httpPortEnd}, RTC ${config.rtcPoolStart}-${config.rtcPoolEnd}`);
  console.log(`[platform] администратор платформы: ${store.adminLogin}`);
  void supervisor.startAll().catch((error) => console.error('[platform] start tenants failed', error));
});
