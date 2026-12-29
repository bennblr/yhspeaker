import type { ServerKind } from '@tsds/shared';
import { config } from './config.js';

export interface PlatformStandalone {
  id: string;
  tenantId: string;
  serverId: string;
  name: string;
  kind?: ServerKind;
  slug: string;
  domain: string;
  ownerId: string;
  ownerName: string;
  memberCount: number;
  createdAt: number;
}

export interface PlatformCreateResult {
  standalone?: PlatformStandalone;
  error?: string;
}

export interface PlatformGlobalServer {
  id: string;
  name: string;
  kind?: ServerKind;
  domain: string;
  tenantId: string;
  tenantName: string;
  serverId?: string;
  primary?: boolean;
  memberCount: number;
  running?: boolean;
}

export interface PlatformAdminInfo {
  login: string;
  name: string;
  owner?: boolean;
}

interface PlatformResponse<T> {
  data: T | null;
  error?: string;
}

// Клиент внутреннего API платформы. Платформа ведёт реестр самостоятельных
// серверов и их доменов, а процесс тенанта маршрутизирует запросы по Host.
export class PlatformClient {
  private readonly base = config.platformInternalUrl;
  private readonly token = config.platformInternalToken;
  private readonly byServer = new Map<string, PlatformStandalone>();
  private readonly byDomain = new Map<string, string>();
  private primary = '';
  private suffix = '';
  private tenantDomains: string[] = [];
  private selfTenant = '';
  private global: PlatformGlobalServer[] = [];

  get selfTenantId(): string {
    return this.selfTenant;
  }

  get globalServers(): PlatformGlobalServer[] {
    return [...this.global];
  }

  get enabled(): boolean {
    return Boolean(this.base && this.token);
  }

  // Ссылка основного сервера тенанта, например yh.la2speak.com.
  get primaryDomain(): string {
    return this.primary;
  }

  get domainSuffix(): string {
    return this.suffix;
  }

  isTenantHost(host: string): boolean {
    return this.tenantDomains.includes(host);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<PlatformResponse<T>> {
    if (!this.enabled) return { data: null, error: 'Платформа недоступна' };
    try {
      const response = await fetch(`${this.base}/api/internal${path}`, {
        method,
        headers: {
          'x-tenant-token': this.token,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        return {
          data: null,
          error: data.error || `Ошибка платформы (${response.status})`,
        };
      }
      return { data: (await response.json()) as T };
    } catch {
      return { data: null, error: 'Платформа недоступна' };
    }
  }

  async load(): Promise<void> {
    const { data } = await this.request<{
      standalones: PlatformStandalone[];
      primaryDomain?: string;
      domains?: string[];
      domainSuffix?: string;
    }>('GET', '/standalones');
    if (!data) return;
    this.remember(data.standalones);
    this.tenantDomains = data.domains ?? [];
    this.primary = data.primaryDomain ?? this.tenantDomains[0] ?? '';
    this.suffix = data.domainSuffix ?? '';
    await this.refreshGlobalServers();
  }

  async refreshGlobalServers(): Promise<PlatformGlobalServer[]> {
    const { data } = await this.request<{
      selfTenantId?: string;
      servers?: PlatformGlobalServer[];
    }>('GET', '/global-servers');
    if (data) {
      this.selfTenant = data.selfTenantId ?? '';
      this.global = Array.isArray(data.servers) ? data.servers : [];
    }
    return this.globalServers;
  }

  async verifyAdmin(
    login: string,
    password: string,
  ): Promise<{ ok: boolean; admin?: PlatformAdminInfo; error?: string }> {
    const { data, error } = await this.request<{ ok?: boolean; admin?: PlatformAdminInfo }>(
      'POST',
      '/admin-verify',
      { login, password },
    );
    if (data?.ok && data.admin) return { ok: true, admin: data.admin };
    return { ok: false, error };
  }

  async adminInfo(login: string): Promise<PlatformAdminInfo | null> {
    const { data } = await this.request<{ admin?: PlatformAdminInfo | null }>(
      'POST',
      '/admin-check',
      { login },
    );
    return data?.admin ?? null;
  }

  async ssoUrl(
    login: string,
    domain: string,
  ): Promise<{ url?: string; domain?: string; error?: string }> {
    const { data, error } = await this.request<{ ticket?: string; domain?: string }>(
      'POST',
      '/sso-ticket',
      { login, domain },
    );
    if (data?.ticket && data.domain) {
      return {
        url: `https://${data.domain}/api/sso?ticket=${encodeURIComponent(data.ticket)}`,
        domain: data.domain,
      };
    }
    return { error: error ?? 'Не удалось открыть сервер' };
  }

  private remember(list: PlatformStandalone[]): void {
    this.byServer.clear();
    this.byDomain.clear();
    for (const item of list) {
      this.byServer.set(item.serverId, item);
      this.byDomain.set(item.domain, item.serverId);
    }
  }

  domainOf(serverId: string): string | undefined {
    return this.byServer.get(serverId)?.domain;
  }

  serverIdByDomain(domain: string): string | undefined {
    return this.byDomain.get(domain);
  }

  async create(input: {
    serverId: string;
    name: string;
    kind: ServerKind;
    ownerId: string;
    ownerName: string;
    slug?: string;
  }): Promise<PlatformCreateResult> {
    const { data, error } = await this.request<{ standalone?: PlatformStandalone }>(
      'POST',
      '/standalones',
      input,
    );
    if (!data?.standalone) {
      return { error: error ?? 'Не удалось создать самостоятельный сервер' };
    }
    this.byServer.set(data.standalone.serverId, data.standalone);
    this.byDomain.set(data.standalone.domain, data.standalone.serverId);
    void this.refreshGlobalServers();
    return { standalone: data.standalone };
  }

  async remove(serverId: string): Promise<void> {
    await this.request('DELETE', `/standalones/${encodeURIComponent(serverId)}`);
    const existing = this.byServer.get(serverId);
    if (existing) this.byDomain.delete(existing.domain);
    this.byServer.delete(serverId);
    void this.refreshGlobalServers();
  }

  syncMembers(serverId: string, memberCount: number): void {
    if (!this.byServer.has(serverId)) return;
    void this.request('PATCH', `/standalones/${encodeURIComponent(serverId)}`, { memberCount });
  }
}

export const platform = new PlatformClient();
