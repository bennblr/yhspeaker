import crypto from 'node:crypto';
import http2, { type OutgoingHttpHeaders } from 'node:http2';
import type { NotifyEvent } from '@tsds/shared';
import type { Store } from './store.js';

const MAX_BODY = 180;
// APNs отвечает 410 Unregistered или 400 BadDeviceToken, когда приложение
// удалено или токен больше не принадлежит теме. Такую запись снимаем.
const INVALID_TOKEN = /Unregistered|BadDeviceToken|DeviceTokenNotForTopic/;
const AUTH_TTL_MS = 50 * 60 * 1000;

interface ApnsConfig {
  keyId: string;
  teamId: string;
  bundleId: string;
  privateKey: crypto.KeyObject;
  host: string;
}

function truncate(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return trimmed.length > MAX_BODY ? `${trimmed.slice(0, MAX_BODY - 1)}…` : trimmed;
}

function base64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

// Уведомления для iOS-приложения отправляются напрямую в Apple Push
// Notification service по HTTP/2 с токеном авторизации (ES256 JWT). Ключ
// подписи APNs (.p8), Key ID, Team ID и Bundle ID задаются переменными
// окружения сервера (см. ios/README.md).
export class ApnsService {
  private readonly config: ApnsConfig | null = null;
  private authToken = '';
  private authExpiresAt = 0;

  constructor(private readonly store: Store) {
    const keyId = process.env.APNS_KEY_ID?.trim();
    const teamId = process.env.APNS_TEAM_ID?.trim();
    const bundleId = process.env.APNS_BUNDLE_ID?.trim();
    const rawKey = (process.env.APNS_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim();
    if (!keyId || !teamId || !bundleId || !rawKey) return;
    if (!rawKey.includes('PRIVATE KEY')) {
      console.warn('[apns] APNS_PRIVATE_KEY не похож на ключ .p8');
      return;
    }
    try {
      const privateKey = crypto.createPrivateKey(rawKey);
      const environment = (process.env.APNS_ENVIRONMENT ?? '').trim().toLowerCase();
      const sandbox =
        environment === 'sandbox' ||
        environment === 'development' ||
        process.env.APNS_USE_SANDBOX?.trim().toLowerCase() === 'true';
      this.config = {
        keyId,
        teamId,
        bundleId,
        privateKey,
        host: sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com',
      };
    } catch {
      console.warn('[apns] APNS_PRIVATE_KEY не удалось разобрать');
    }
  }

  get available(): boolean {
    return this.config !== null;
  }

  register(userId: string, token: string, device?: string): void {
    this.store.saveApnsToken(userId, token, device);
  }

  unregister(userId: string, token: string): void {
    this.store.removeApnsToken(userId, token);
  }

  async notify(toUserId: string, event: NotifyEvent): Promise<void> {
    const config = this.config;
    if (!config) return;
    const tokens = this.store.apnsTokens(toUserId);
    if (tokens.length === 0) return;

    const jwt = this.authorize(config);
    await Promise.all(tokens.map((item) => this.send(config, jwt, item.token, toUserId, event)));
  }

  private authorize(config: ApnsConfig): string {
    if (this.authToken && Date.now() < this.authExpiresAt) return this.authToken;
    const issuedAt = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }));
    const claims = base64url(JSON.stringify({ iss: config.teamId, iat: issuedAt }));
    const signature = crypto.sign('sha256', Buffer.from(`${header}.${claims}`), {
      key: config.privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    this.authToken = `${header}.${claims}.${base64url(signature)}`;
    this.authExpiresAt = Date.now() + AUTH_TTL_MS;
    return this.authToken;
  }

  private payload(event: NotifyEvent): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      aps: {
        alert: { title: event.title, body: truncate(event.body) },
        sound: 'default',
      },
      type: event.type,
      ts: String(event.ts),
    };
    if (event.userId) payload.userId = event.userId;
    if (event.channelId) payload.channelId = event.channelId;
    if (event.channelName) payload.channelName = event.channelName;
    if (event.serverId) payload.serverId = event.serverId;
    return payload;
  }

  private async send(
    config: ApnsConfig,
    jwt: string,
    deviceToken: string,
    toUserId: string,
    event: NotifyEvent,
  ): Promise<void> {
    const body = JSON.stringify(this.payload(event));
    const headers: OutgoingHttpHeaders = {
      ':method': 'POST',
      ':path': `/3/device/${deviceToken}`,
      authorization: `bearer ${jwt}`,
      'apns-topic': config.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(Date.now() / 1000) + 86400),
      'content-type': 'application/json',
    };

    try {
      const result = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const client = http2.connect(config.host);
        let settled = false;
        const finish = (action: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          client.close();
          action();
        };
        const timer = setTimeout(() => finish(() => reject(new Error('таймаут'))), 10_000);
        client.on('error', (error) => finish(() => reject(error)));

        let status = 0;
        let responseBody = '';
        const request = client.request(headers);
        request.setEncoding('utf8');
        request.on('response', (responseHeaders) => {
          status = Number(responseHeaders[':status'] ?? 0);
        });
        request.on('data', (chunk: string | Buffer) => {
          if (responseBody.length < 1024) {
            responseBody += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
          }
        });
        request.on('end', () => finish(() => resolve({ status, body: responseBody })));
        request.on('error', (error) => finish(() => reject(error)));
        request.end(body);
      });

      if (result.status === 200) return;
      if (result.status === 410 || INVALID_TOKEN.test(result.body)) {
        this.store.removeApnsToken(toUserId, deviceToken);
        return;
      }
      // Токен не печатаем: по нему можно отправлять уведомления устройству.
      console.warn(`[apns] отправка не удалась (${result.status})`);
    } catch (error) {
      console.warn('[apns] сеть недоступна:', (error as Error).message);
    }
  }
}
