import * as mediasoup from 'mediasoup';
import {
  hasPermission,
  isChannelVisible,
  type AckResult,
  type BaseRole,
  type ConsumerParams,
  type MediaKind,
  type OnlineUser,
  type ProducerSource,
  type TransportParams,
  type WhisperReceiveMode,
} from '@tsds/shared';
import type { AppConfig } from './config.js';
import type { SessionService } from './session.js';
import type { Store } from './store.js';
import type { AppServer, AppSocket } from './types.js';

interface ProducerMeta {
  sessionId: string;
  accountId: string;
  serverId: string | null;
  channelId: string;
  source: ProducerSource;
  kind: MediaKind;
  // Звук демонстрации экрана (а не отдельной трансляции звука) слышен
  // только тем, кто открыл эту демонстрацию.
  screenPresentation?: boolean;
}

interface WhisperPolicy {
  mode: WhisperReceiveMode;
  allowedIds: Set<string>;
}

const MAX_WHISPER_TARGETS = 32;
const MAX_WHISPER_ALLOWED = 200;

interface Peer {
  sessionId: string;
  accountId: string;
  sendTransport?: mediasoup.types.WebRtcTransport;
  recvTransport?: mediasoup.types.WebRtcTransport;
  producers: Map<string, mediasoup.types.Producer>;
  consumers: Map<string, mediasoup.types.Consumer>;
  watchedScreens: Set<string>;
  ready: boolean;
  rtpCapabilities?: mediasoup.types.RtpCapabilities;
  closed: boolean;
  syncChain: Promise<void>;
}

function transportParams(transport: mediasoup.types.WebRtcTransport): TransportParams {
  return {
    id: transport.id,
    iceParameters: transport.iceParameters,
    iceCandidates: transport.iceCandidates,
    dtlsParameters: transport.dtlsParameters,
  };
}

export class VoiceManager {
  private worker!: mediasoup.types.Worker;
  private router!: mediasoup.types.Router;
  private observer!: mediasoup.types.AudioLevelObserver;
  private readonly peers = new Map<string, Peer>();
  private readonly producers = new Map<string, mediasoup.types.Producer>();
  private readonly producerMeta = new Map<string, ProducerMeta>();
  private readonly whisperPolicies = new Map<string, WhisperPolicy>();

  constructor(
    private readonly io: AppServer,
    private readonly config: AppConfig,
    private readonly store: Store,
    private readonly sessions: SessionService,
  ) {}

  async start(): Promise<void> {
    this.worker = await mediasoup.createWorker({
      rtcMinPort: this.config.rtcMinPort,
      rtcMaxPort: this.config.rtcMaxPort,
      logLevel: 'warn',
    });
    this.worker.on('died', () => {
      console.error('[voice] mediasoup worker died, exiting in 2s');
      setTimeout(() => process.exit(1), 2000);
    });

    this.router = await this.worker.createRouter({
      mediaCodecs: [
        {
          kind: 'audio',
          mimeType: 'audio/opus',
          clockRate: 48000,
          channels: 2,
          parameters: { useinbandfec: 1 },
        },
        {
          kind: 'video',
          mimeType: 'video/VP8',
          clockRate: 90000,
          parameters: { 'x-google-start-bitrate': 1000 },
        },
        {
          kind: 'video',
          mimeType: 'video/H264',
          clockRate: 90000,
          parameters: {
            'packetization-mode': 1,
            'profile-level-id': '42e01f',
            'level-asymmetry-allowed': 1,
          },
        },
      ],
    });

    this.observer = await this.router.createAudioLevelObserver({
      maxEntries: 8,
      threshold: -60,
      // Индикатор речи должен зажигаться почти сразу, но без лишней нагрузки на воркер.
      interval: 200,
    });

    // Индикатор речи не должен светиться у участников других серверов.
    const emitSpeakers = (list: { meta: ProducerMeta; volume: number }[]): void => {
      for (const listener of this.sessions.list()) {
        const socket = this.sessions.getSocket(listener.sessionId);
        if (!socket) continue;
        const voiceServer = this.sessions.voiceServerOf(listener);
        socket.emit(
          'voice:activeSpeakers',
          list
            .filter((item) => {
              const inContext =
                item.meta.serverId === listener.serverId ||
                (voiceServer !== null && item.meta.serverId === voiceServer);
              if (!inContext) return false;
              const speaker = this.sessions.get(item.meta.sessionId);
              if (!speaker?.whispering) return true;
              return speaker.id === listener.id || this.isWhisperAudience(listener, speaker);
            })
            .map((item) => ({
              userId: item.meta.accountId,
              sessionId: item.meta.sessionId,
              volume: item.volume,
            })),
        );
      }
    };

    this.observer.on('volumes', (volumes) => {
      const speakers: { meta: ProducerMeta; volume: number }[] = [];
      for (const { producer, volume } of volumes) {
        const meta = this.producerMeta.get(producer.id);
        if (!meta || meta.source !== 'mic') continue;
        speakers.push({ meta, volume });
      }
      emitSpeakers(speakers);
    });
    this.observer.on('silence', () => {
      emitSpeakers([]);
    });

    console.log(`[voice] mediasoup worker ${this.worker.pid} ready, router ${this.router.id}`);
  }

  rtpCapabilities(): unknown {
    return this.router.rtpCapabilities;
  }

  private async createTransport(): Promise<mediasoup.types.WebRtcTransport> {
    const listenInfos: mediasoup.types.TransportListenInfo[] = [
      {
        protocol: 'udp',
        ip: '0.0.0.0',
        announcedAddress: this.config.announcedIp,
      },
      {
        protocol: 'tcp',
        ip: '0.0.0.0',
        announcedAddress: this.config.announcedIp,
      },
    ];

    const transport = await this.router.createWebRtcTransport({
      listenInfos,
      enableUdp: true,
      enableTcp: true,
      preferUdp: true,
      initialAvailableOutgoingBitrate: 3_000_000,
    });

    await transport.setMaxIncomingBitrate(6_000_000).catch(() => undefined);
    return transport;
  }

  private getPeer(sessionId: string): Peer | undefined {
    return this.peers.get(sessionId);
  }

  private roleViewFor(serverId: string, online: OnlineUser): { role: BaseRole; roleIds: string[] } {
    if (online.isGuest) return { role: 'guest', roleIds: [] };
    const view = this.sessions.memberRoleView(serverId, online.id);
    if (view) return { role: view.role, roleIds: view.roleIds };
    return { role: online.role, roleIds: online.roleIds };
  }

  private ensurePeer(sessionId: string, accountId: string): Peer {
    let peer = this.peers.get(sessionId);
    if (!peer) {
      peer = {
        sessionId,
        accountId,
        producers: new Map(),
        consumers: new Map(),
        watchedScreens: new Set(),
        ready: false,
        closed: false,
        syncChain: Promise.resolve(),
      };
      this.peers.set(sessionId, peer);
    }
    return peer;
  }

  async join(socket: AppSocket, sessionId: string, channelId: string): Promise<AckResult> {
    const channel = this.store.channelById(channelId);
    const serverKind = channel ? this.store.serverById(channel.serverId)?.kind : undefined;
    const isWorkConferenceChat = channel?.type === 'text' && serverKind === 'work';
    if (!channel || (channel.type !== 'voice' && !isWorkConferenceChat)) {
      return { ok: false, error: 'Голосовой канал не найден' };
    }
    const online = this.sessions.get(sessionId);
    if (!online) return { ok: false, error: 'Сессия не найдена' };
    // Голос не пересекает границы серверов: войти можно только в канал
    // сервера, где аккаунт состоит (общий администратор состоит везде).
    const isMember = !online.isGuest && Boolean(this.store.membership(channel.serverId, online.id));
    const isPlatformAdmin = Boolean(this.store.userById(online.id)?.platformAdmin);
    if (!isMember && !isPlatformAdmin && channel.serverId !== online.serverId) {
      return { ok: false, error: 'Этот канал недоступен вам' };
    }
    const view = this.roleViewFor(channel.serverId, online);
    if (!isChannelVisible({ id: online.id, ...view }, channel)) {
      return { ok: false, error: 'Этот канал недоступен вам' };
    }
    if (
      view.role !== 'admin' &&
      channel.passwordHash &&
      !this.sessions.isChannelUnlocked(online.id, channelId)
    ) {
      return { ok: false, error: 'Канал защищён паролем' };
    }

    if (online.channelId && online.channelId !== channelId) {
      await this.leave(sessionId);
    }

    const existing = this.getPeer(sessionId);
    if (online.channelId === channelId && existing && !existing.closed && existing.sendTransport) {
      this.sessions.update(sessionId, { voiceServerId: channel.serverId }, false);
      this.sessions.emitVoiceContext(sessionId);
      socket.emit('voice:transports', {
        send: transportParams(existing.sendTransport),
        recv: transportParams(existing.recvTransport!),
      });
      return { ok: true };
    }

    if (!existing || existing.closed) {
      if (this.peers.size >= this.config.maxParticipants) {
        return {
          ok: false,
          error: `На сервере достигнут лимит участников (${this.config.maxParticipants})`,
        };
      }
      // Резервируем место до создания транспортов, чтобы параллельные входы не превысили лимит.
      this.ensurePeer(sessionId, online.id);
    }

    this.sessions.update(sessionId, {
      channelId,
      voiceServerId: channel.serverId,
      broadcasting: false,
      broadcastAll: false,
      broadcastGroupIds: [],
      broadcastPriority: false,
      broadcastSilent: false,
      whispering: false,
      whisperTargetIds: [],
      screenSharing: false,
      audioSharing: false,
    });
    this.sessions.emitVoiceContext(sessionId);

    const peer = this.ensurePeer(sessionId, online.id);
    peer.closed = false;
    peer.ready = false;
    peer.rtpCapabilities = undefined;

    try {
      const sendTransport = await this.createTransport();
      const recvTransport = await this.createTransport();
      peer.sendTransport = sendTransport;
      peer.recvTransport = recvTransport;

      sendTransport.on('@close', () => {
        // peer cleanup happens in leave()
      });

      socket.emit('voice:transports', {
        send: transportParams(sendTransport),
        recv: transportParams(recvTransport),
      });
      this.broadcastAudiences();
      return { ok: true };
    } catch (error) {
      console.error('[voice] failed to create transports', error);
      await this.leave(sessionId);
      return { ok: false, error: 'Не удалось создать WebRTC-транспорт' };
    }
  }

  async connectTransport(
    sessionId: string,
    direction: 'send' | 'recv',
    dtlsParameters: unknown,
  ): Promise<AckResult> {
    const peer = this.getPeer(sessionId);
    if (!peer) return { ok: false, error: 'Вы не в голосовом канале' };
    const transport = direction === 'send' ? peer.sendTransport : peer.recvTransport;
    if (!transport) return { ok: false, error: 'Транспорт не найден' };
    try {
      await transport.connect({
        dtlsParameters: dtlsParameters as mediasoup.types.DtlsParameters,
      });
      return { ok: true };
    } catch (error) {
      console.error('[voice] connectTransport failed', error);
      return { ok: false, error: 'Ошибка подключения WebRTC-транспорта' };
    }
  }

  async ready(sessionId: string, rtpCapabilities: unknown): Promise<AckResult> {
    const peer = this.getPeer(sessionId);
    if (!peer || peer.closed) return { ok: false, error: 'Вы не в голосовом канале' };
    peer.rtpCapabilities = rtpCapabilities as mediasoup.types.RtpCapabilities;
    peer.ready = true;
    this.scheduleSync(peer);
    return { ok: true };
  }

  async produce(
    sessionId: string,
    kind: MediaKind,
    rtpParameters: unknown,
    source: ProducerSource,
  ): Promise<{ id?: string; error?: string }> {
    const peer = this.getPeer(sessionId);
    const online = this.sessions.get(sessionId);
    if (!peer || !online?.channelId || peer.closed || !peer.sendTransport) {
      return { error: 'Вы не в голосовом канале' };
    }
    if (source === 'mic' && kind !== 'audio') {
      return { error: 'Микрофон должен быть аудиопотоком' };
    }
    if (source === 'screen' && kind !== 'video' && kind !== 'audio') {
      return { error: 'Демонстрация экрана должна быть видео- или аудиопотоком' };
    }

    try {
      // один микрофон и одна демонстрация на устройство; звук демонстрации
      // живёт вместе с её видео и не должен вытеснять видео
      for (const [producerId, meta] of this.producerMeta) {
        if (
          meta.sessionId === sessionId &&
          meta.source === source &&
          meta.kind === kind
        ) {
          await this.removeProducer(producerId);
        }
      }

      const producer = await peer.sendTransport.produce({
        kind,
        rtpParameters: rtpParameters as mediasoup.types.RtpParameters,
        appData: { source },
      });

      const screenPresentation =
        source === 'screen' &&
        (kind === 'video' ||
          Boolean(this.sessions.get(sessionId)?.screenSharing) ||
          [...this.producerMeta.values()].some(
            (item) =>
              item.sessionId === sessionId &&
              item.source === 'screen' &&
              item.kind === 'video',
          ));
      const meta: ProducerMeta = {
        sessionId,
        accountId: online.id,
        serverId: this.sessions.voiceServerOf(online) ?? this.store.channelById(online.channelId)?.serverId ?? online.serverId,
        channelId: online.channelId,
        source,
        kind,
        screenPresentation,
      };
      this.producers.set(producer.id, producer);
      this.producerMeta.set(producer.id, meta);
      peer.producers.set(producer.id, producer);

      if (source === 'mic') {
        await this.observer.addProducer({ producerId: producer.id }).catch(() => undefined);
        if (online.serverMuted || (online.broadcasting && online.broadcastSilent)) {
          await producer.pause().catch(() => undefined);
        }
      } else if (source === 'screen' && kind === 'video') {
        this.sessions.update(sessionId, { screenSharing: true });
      } else if (source === 'screen' && kind === 'audio') {
        this.sessions.update(sessionId, { audioSharing: true });
      }

      producer.on('transportclose', () => {
        this.producers.delete(producer.id);
        this.producerMeta.delete(producer.id);
        peer.producers.delete(producer.id);
        if (source === 'mic') {
          this.observer.removeProducer({ producerId: producer.id }).catch(() => undefined);
        }
        this.reconcileAll();
      });

      this.reconcileAll();
      return { id: producer.id };
    } catch (error) {
      console.error('[voice] produce failed', error);
      return { error: 'Не удалось начать передачу медиа' };
    }
  }

  async closeProducer(sessionId: string, producerId: string): Promise<void> {
    const meta = this.producerMeta.get(producerId);
    if (!meta || meta.sessionId !== sessionId) return;
    await this.removeProducer(producerId);
    this.reconcileAll();
  }

  private async removeProducer(producerId: string): Promise<void> {
    const producer = this.producers.get(producerId);
    const meta = this.producerMeta.get(producerId);
    this.producers.delete(producerId);
    this.producerMeta.delete(producerId);
    if (producer) {
      const peer = this.getPeer(meta?.sessionId ?? '');
      peer?.producers.delete(producerId);
      try {
        await this.observer.removeProducer({ producerId });
      } catch {
        /* producer may already be closed */
      }
      try {
        producer.close();
      } catch {
        /* already closed */
      }
    }
    if (meta?.source === 'screen' && meta.kind === 'video') {
      for (const watcher of this.peers.values()) {
        watcher.watchedScreens.delete(meta.sessionId);
      }
      this.sessions.update(meta.sessionId, { screenSharing: false });
    } else if (meta?.source === 'screen' && meta.kind === 'audio') {
      this.sessions.update(meta.sessionId, { audioSharing: false });
    }
  }

  async setBroadcast(
    sessionId: string,
    targets: { all: boolean; groupIds: string[]; priority?: boolean },
  ): Promise<AckResult> {
    const online = this.sessions.get(sessionId);
    if (!online) return { ok: false, error: 'Сессия не найдена' };
    const serverId = this.sessions.voiceServerOf(online) ?? online.serverId ?? '';
    const serverRoles = this.store.roles(serverId);
    if (!hasPermission(this.roleViewFor(serverId, online), serverRoles, 'broadcast')) {
      return { ok: false, error: 'Недостаточно прав для вещания во все каналы' };
    }

    const knownGroups = new Set(
      this.store.broadcastGroups(serverId).map((group) => group.id),
    );
    const groupIds = [...new Set(targets.groupIds)].filter((id) => knownGroups.has(id));
    if (targets.groupIds.length > 0 && groupIds.length === 0) {
      return { ok: false, error: 'Группы слушателей не найдены' };
    }
    const all = Boolean(targets.all);
    const priority = Boolean(targets.priority);
    const enabled = all || groupIds.length > 0;

    if (enabled) {
      if (!online.channelId) {
        return { ok: false, error: 'Сначала войдите в голосовой канал с микрофоном' };
      }
      const hasMic = [...this.producerMeta.values()].some(
        (meta) => meta.sessionId === sessionId && meta.source === 'mic',
      );
      if (!hasMic) {
        return { ok: false, error: 'Микрофон не активен — включите его и попробуйте снова' };
      }
    }

    this.sessions.update(sessionId, {
      broadcasting: enabled,
      broadcastAll: all,
      broadcastGroupIds: groupIds,
      broadcastPriority: enabled && priority,
      broadcastSilent: enabled ? online.broadcastSilent : false,
    });
    await this.updateMicPaused(sessionId);
    this.reconcileAll();
    return { ok: true };
  }

  // Управление звуком во время вещания: сам эфир и статус вещающего
  // сохраняются, но микрофон перестаёт уходить слушателям.
  async setBroadcastSound(sessionId: string, enabled: boolean): Promise<AckResult> {
    const online = this.sessions.get(sessionId);
    if (!online) return { ok: false, error: 'Сессия не найдена' };
    if (!online.broadcasting) {
      return { ok: false, error: 'Вещание не запущено' };
    }
    this.sessions.update(sessionId, { broadcastSilent: !enabled });
    await this.updateMicPaused(sessionId);
    this.reconcileAll();
    return { ok: true };
  }

  // Шёпот — отдельный эфир только для выбранных аккаунтов. Если собеседник
  // запретил шёпот или не выбрал отправителя в списке, сервер не создаёт ему
  // потребителя: звук не попадёт к нему даже при совпадении канала.
  async setWhisper(
    sessionId: string,
    payload: { active: boolean; targets: string[] },
  ): Promise<AckResult> {
    const online = this.sessions.get(sessionId);
    if (!online) return { ok: false, error: 'Сессия не найдена' };
    const rawTargets = Array.isArray(payload?.targets) ? payload.targets : [];
    const seen = new Set<string>();
    const targets: string[] = [];
    for (const value of rawTargets) {
      if (typeof value !== 'string' || !value || value === online.id || seen.has(value)) continue;
      if (!this.store.userById(value)) continue;
      seen.add(value);
      targets.push(value);
      if (targets.length >= MAX_WHISPER_TARGETS) break;
    }
    const active = Boolean(payload?.active);
    if (active) {
      if (!online.channelId) {
        return { ok: false, error: 'Сначала войдите в голосовой канал' };
      }
      if (online.serverMuted) {
        return { ok: false, error: 'Микрофон отключён администратором' };
      }
      if (targets.length === 0) {
        return { ok: false, error: 'Выберите, кому шептать, в настройках' };
      }
      const hasMic = [...this.producerMeta.values()].some(
        (meta) => meta.sessionId === sessionId && meta.source === 'mic',
      );
      if (!hasMic) {
        return { ok: false, error: 'Микрофон не активен — включите его и попробуйте снова' };
      }
    }
    this.sessions.update(sessionId, {
      whispering: active,
      whisperTargetIds: targets,
    });
    await this.updateMicPaused(sessionId);
    this.reconcileAll();
    return { ok: true };
  }

  setWhisperPolicy(
    sessionId: string,
    payload: { mode: WhisperReceiveMode; allowedIds: string[] },
  ): AckResult {
    if (!this.sessions.has(sessionId)) return { ok: false, error: 'Сессия не найдена' };
    const mode: WhisperReceiveMode =
      payload?.mode === 'none' ? 'none' : payload?.mode === 'selected' ? 'selected' : 'all';
    const allowed = new Set<string>();
    if (Array.isArray(payload?.allowedIds)) {
      for (const value of payload.allowedIds) {
        if (typeof value !== 'string' || !value) continue;
        allowed.add(value);
        if (allowed.size >= MAX_WHISPER_ALLOWED) break;
      }
    }
    this.whisperPolicies.set(sessionId, { mode, allowedIds: allowed });
    this.reconcileAll();
    return { ok: true };
  }

  private isWhisperAudience(recipient: OnlineUser, speaker: OnlineUser): boolean {
    if (!speaker.whispering) return false;
    if (speaker.id === recipient.id) return false;
    if (!recipient.channelId || !speaker.channelId) return false;
    if (!speaker.whisperTargetIds.includes(recipient.id)) return false;
    const speakerServer = this.sessions.voiceServerOf(speaker);
    const recipientServer = this.sessions.voiceServerOf(recipient);
    if (!speakerServer || !recipientServer || speakerServer !== recipientServer) return false;
    const recipientView = this.sessions.memberRoleView(recipientServer, recipient.id);
    const guestRecipient = recipient.isGuest || (recipientView?.role ?? recipient.role) === 'guest';
    if (guestRecipient && speaker.channelId !== recipient.channelId) return false;
    const policy = this.whisperPolicies.get(recipient.sessionId);
    if (policy?.mode === 'none') return false;
    if (policy?.mode === 'selected' && !policy.allowedIds.has(speaker.id)) return false;
    return true;
  }

  private async updateMicPaused(sessionId: string): Promise<void> {
    const online = this.sessions.get(sessionId);
    if (!online) return;
    const paused =
      online.serverMuted || (online.broadcasting && online.broadcastSilent && !online.whispering);
    for (const [producerId, meta] of this.producerMeta) {
      if (meta.sessionId !== sessionId || meta.source !== 'mic') continue;
      const producer = this.producers.get(producerId);
      if (!producer) continue;
      try {
        if (paused) await producer.pause();
        else await producer.resume();
      } catch {
        /* producer closed */
      }
    }
  }

  // Пересчитывает аудиторию после изменения состава групп.
  onBroadcastGroupsChanged(serverId: string): void {
    const knownGroups = new Set(
      this.store.broadcastGroups(serverId).map((group) => group.id),
    );
    let changed = false;
    for (const user of this.sessions.list()) {
      if (this.sessions.voiceServerOf(user) !== serverId) continue;
      if (!user.broadcastGroupIds.some((id) => !knownGroups.has(id))) continue;
      const groupIds = user.broadcastGroupIds.filter((id) => knownGroups.has(id));
      this.sessions.update(
        user.sessionId,
        {
          broadcastGroupIds: groupIds,
          broadcasting: user.broadcastAll || groupIds.length > 0,
          broadcastPriority:
            user.broadcastPriority && (user.broadcastAll || groupIds.length > 0),
        },
        false,
      );
      changed = true;
    }
    if (changed) this.sessions.broadcastUsers();
    this.sessions.emitVoiceContextForServer(serverId);
    this.reconcileAll();
  }

  // Останавливает вещание у тех, кто потерял право broadcast после смены ролей.
  onPermissionsChanged(serverId: string): void {
    const roles = this.store.roles(serverId);
    let changed = false;
    for (const user of this.sessions.list()) {
      if (this.sessions.voiceServerOf(user) !== serverId) continue;
      if (!user.broadcasting) continue;
      if (hasPermission(this.roleViewFor(serverId, user), roles, 'broadcast')) continue;
      this.sessions.update(
        user.sessionId,
        {
          broadcasting: false,
          broadcastAll: false,
          broadcastGroupIds: [],
          broadcastPriority: false,
          broadcastSilent: false,
        },
        false,
      );
      void this.updateMicPaused(user.sessionId);
      changed = true;
    }
    if (changed) this.sessions.broadcastUsers();
    this.sessions.emitVoiceContextForServer(serverId);
    this.reconcileAll();
  }

  // Серверный мут блокирует микрофон аккаунта на всех устройствах,
  // открытых на том же сервере.
  async applyServerMute(userId: string, serverId: string, muted: boolean): Promise<void> {
    if (!this.sessions.hasAccount(userId)) return;
    this.sessions.updateAccountInServerContext(userId, serverId, { serverMuted: muted });
    for (const session of this.sessions.sessionsOf(userId)) {
      if (!this.sessions.inServerContext(session, serverId)) continue;
      await this.updateMicPaused(session.sessionId);
    }
  }

  async kick(sessionId: string, byName: string): Promise<void> {
    const online = this.sessions.get(sessionId);
    if (!online?.channelId) return;
    const channel = this.store.channelById(online.channelId);
    await this.leave(sessionId);
    this.sessions.getSocket(sessionId)?.emit('voice:kicked', {
      channelName: channel?.name ?? 'канал',
      byName,
    });
  }

  async leave(sessionId: string): Promise<void> {
    const peer = this.peers.get(sessionId);
    const online = this.sessions.get(sessionId);
    if (online) {
      this.sessions.update(
        sessionId,
        {
          channelId: null,
          voiceServerId: null,
          broadcasting: false,
          broadcastAll: false,
          broadcastGroupIds: [],
          broadcastPriority: false,
          broadcastSilent: false,
          whispering: false,
          whisperTargetIds: [],
          screenSharing: false,
          audioSharing: false,
        },
        false,
      );
    }
    if (!peer) {
      if (online) {
        this.sessions.emitVoiceContext(sessionId);
        this.sessions.broadcastUsers();
      }
      return;
    }

    peer.closed = true;
    this.peers.delete(sessionId);

    const socket = this.sessions.getSocket(sessionId);
    for (const [producerId, consumer] of peer.consumers) {
      peer.consumers.delete(producerId);
      try {
        consumer.close();
      } catch {
        /* closed */
      }
      socket?.emit('voice:consumerClosed', { consumerId: consumer.id });
    }

    for (const producerId of [...peer.producers.keys()]) {
      await this.removeProducer(producerId);
    }

    try {
      peer.sendTransport?.close();
      peer.recvTransport?.close();
    } catch {
      /* closed */
    }

    if (online) {
      this.sessions.emitVoiceContext(sessionId);
      this.sessions.broadcastUsers();
    }
    this.reconcileAll();
  }

  disconnectSession(sessionId: string): Promise<void> {
    this.whisperPolicies.delete(sessionId);
    return this.leave(sessionId);
  }

  private scheduleSync(peer: Peer): void {
    peer.syncChain = peer.syncChain
      .then(() => this.syncPeer(peer))
      .catch((error) => console.error('[voice] sync failed', error));
  }

  private reconcileAll(): void {
    for (const peer of this.peers.values()) {
      this.scheduleSync(peer);
    }
    this.broadcastAudiences();
  }

  // Список сессий, чьё вещание слышно каждому участнику. Клиентам он нужен
  // для оверлея: состав групп обычным участникам не раскрывается.
  private broadcastAudiences(): void {
    const users = this.sessions.list();
    for (const listener of users) {
      const socket = this.sessions.getSocket(listener.sessionId);
      if (!socket) continue;
      const sessions = users
        .filter(
          (speaker) =>
            speaker.sessionId !== listener.sessionId &&
            speaker.id !== listener.id &&
            speaker.broadcasting &&
            this.isBroadcastAudience(listener, speaker),
        )
        .map((speaker) => speaker.sessionId);
      socket.emit('voice:audience', { sessions });
    }
  }

  private isBroadcastAudience(recipient: OnlineUser, speaker: OnlineUser): boolean {
    if (!speaker.broadcasting) return false;
    if (speaker.whispering) return false;
    // Тихий эфир: вещание запущено, но звук не передаётся.
    if (speaker.broadcastSilent) return false;
    // Вещание не выходит за пределы голосового сервера (просмотр другого
    // сервера не разрывает голос и не отменяет слышимость).
    const speakerServer = this.sessions.voiceServerOf(speaker);
    const recipientServer = this.sessions.voiceServerOf(recipient);
    if (!speakerServer || !recipientServer || speakerServer !== recipientServer) return false;
    // Гости слышат только участников своего канала: вещание во все каналы
    // и вещание на группы им недоступно.
    if (recipient.isGuest) return false;
    const recipientView = this.sessions.memberRoleView(recipientServer, recipient.id);
    if ((recipientView?.role ?? recipient.role) === 'guest') return false;
    if (speaker.broadcastAll) return true;
    if (speaker.broadcastGroupIds.length === 0) return false;
    return this.store
      .broadcastGroups(speakerServer)
      .some(
        (group) =>
          speaker.broadcastGroupIds.includes(group.id) && group.memberIds.includes(recipient.id),
      );
  }

  // Сессии, чьё приоритетное вещание слышит этот слушатель. Сам вещатель
  // (и его другие устройства) в список не попадает — ему остальных слышно.
  private prioritySpeakersFor(peer: Peer, listener: OnlineUser): Set<string> {
    const result = new Set<string>();
    const listenerServer = this.sessions.voiceServerOf(listener);
    if (!listenerServer) return result;
    for (const user of this.sessions.list()) {
      if (this.sessions.voiceServerOf(user) !== listenerServer) continue;
      if (!user.broadcasting || !user.broadcastPriority) continue;
      if (user.whispering) continue;
      if (user.id === peer.accountId) continue;
      if (!this.isBroadcastAudience(listener, user)) continue;
      result.add(user.sessionId);
    }
    return result;
  }

  setScreenWatch(sessionId: string, targetSessionId: string, watch: boolean): AckResult {
    const peer = this.getPeer(sessionId);
    const online = this.sessions.get(sessionId);
    if (!peer || peer.closed || !online?.channelId) {
      return { ok: false, error: 'Вы не в голосовом канале' };
    }
    if (targetSessionId === sessionId) return { ok: true };
    if (!watch) {
      peer.watchedScreens.delete(targetSessionId);
      void this.scheduleSync(peer);
      return { ok: true };
    }
    const target = this.sessions.get(targetSessionId);
    if (!target || target.channelId !== online.channelId) {
      return { ok: false, error: 'Демонстрация недоступна' };
    }
    const hasScreenPresentation =
      Boolean(target.screenSharing) ||
      [...this.producerMeta.values()].some(
        (meta) => meta.sessionId === targetSessionId && meta.screenPresentation,
      );
    if (!hasScreenPresentation) {
      return { ok: false, error: 'Демонстрация недоступна' };
    }
    peer.watchedScreens.add(targetSessionId);
    void this.scheduleSync(peer);
    return { ok: true };
  }

  private async syncPeer(peer: Peer): Promise<void> {
    if (peer.closed) return;
    const online = this.sessions.get(peer.sessionId);
    if (!online?.channelId) return;

    const prioritySpeakers = this.prioritySpeakersFor(peer, online);
    const desired = new Set<string>();
    for (const [producerId, meta] of this.producerMeta) {
      // свои же устройства не слышим, чтобы не было эха
      if (meta.sessionId === peer.sessionId || meta.accountId === peer.accountId) continue;
      const speaker = this.sessions.get(meta.sessionId);
      // шёпот заглушает обычный канал и вещание: слышат только получатели
      if (meta.source === 'mic' && speaker?.whispering) {
        if (
          prioritySpeakers.size === 0 &&
          this.isWhisperAudience(online, speaker)
        ) {
          desired.add(producerId);
        }
        continue;
      }
      // приоритетное вещание заглушает всех остальных, пока звучит
      if (
        prioritySpeakers.size > 0 &&
        meta.source === 'mic' &&
        !prioritySpeakers.has(meta.sessionId)
      ) {
        continue;
      }
      if (meta.channelId === online.channelId) {
        // Демонстрацию экрана и её звук получают только те, кто нажал
        // «Смотреть»; остальные не слышат её и не тратят трафик.
        if (meta.screenPresentation && !peer.watchedScreens.has(meta.sessionId)) {
          continue;
        }
        desired.add(producerId);
        continue;
      }
      // вещание администратора слышно во всех каналах или только выбранным группам
      if (
        meta.source === 'mic' &&
        speaker?.broadcasting &&
        this.isBroadcastAudience(online, speaker)
      ) {
        desired.add(producerId);
      }
    }

    for (const producerId of [...peer.consumers.keys()]) {
      if (!desired.has(producerId)) {
        this.closeConsumer(peer, producerId);
      }
    }

    if (!peer.ready || !peer.rtpCapabilities || !peer.recvTransport) return;

    for (const producerId of desired) {
      if (peer.consumers.has(producerId)) continue;
      const producer = this.producers.get(producerId);
      if (!producer) continue;
      await this.createConsumer(peer, producer);
    }
  }

  private async createConsumer(
    peer: Peer,
    producer: mediasoup.types.Producer,
  ): Promise<void> {
    if (!peer.recvTransport || !peer.rtpCapabilities || peer.closed) return;
    const meta = this.producerMeta.get(producer.id);
    if (!meta) return;
    if (!this.router.canConsume({ producerId: producer.id, rtpCapabilities: peer.rtpCapabilities })) {
      console.warn(`[voice] session ${peer.sessionId} cannot consume producer ${producer.id}`);
      return;
    }

    try {
      const consumer = await peer.recvTransport.consume({
        producerId: producer.id,
        rtpCapabilities: peer.rtpCapabilities,
        paused: true,
      });
      if (peer.closed) {
        consumer.close();
        return;
      }
      peer.consumers.set(producer.id, consumer);

      const payload: ConsumerParams = {
        consumerId: consumer.id,
        producerId: producer.id,
        userId: meta.accountId,
        sessionId: meta.sessionId,
        kind: consumer.kind,
        source: meta.source,
        rtpParameters: consumer.rtpParameters,
        serverMuted: this.sessions.get(meta.sessionId)?.serverMuted ?? false,
      };
      this.sessions.getSocket(peer.sessionId)?.emit('voice:newConsumer', payload);
    } catch (error) {
      if (!peer.closed) console.error('[voice] createConsumer failed', error);
    }
  }

  async resumeConsumer(sessionId: string, consumerId: string): Promise<AckResult> {
    const peer = this.getPeer(sessionId);
    if (!peer || peer.closed) return { ok: false, error: 'Вы не в голосовом канале' };
    for (const consumer of peer.consumers.values()) {
      if (consumer.id !== consumerId) continue;
      try {
        await consumer.resume();
        return { ok: true };
      } catch (error) {
        console.error('[voice] resumeConsumer failed', error);
        return { ok: false, error: 'Не удалось возобновить приём медиа' };
      }
    }
    return { ok: false, error: 'Потребитель не найден' };
  }

  private closeConsumer(peer: Peer, producerId: string): void {
    const consumer = peer.consumers.get(producerId);
    if (!consumer) return;
    peer.consumers.delete(producerId);
    try {
      consumer.close();
    } catch {
      /* closed */
    }
    this.sessions.getSocket(peer.sessionId)?.emit('voice:consumerClosed', {
      consumerId: consumer.id,
    });
  }

  getStats(): { peers: number; producers: number } {
    return { peers: this.peers.size, producers: this.producers.size };
  }

  async close(): Promise<void> {
    for (const sessionId of [...this.peers.keys()]) {
      await this.leave(sessionId).catch(() => undefined);
    }
    try {
      await this.worker?.close();
    } catch {
      /* already closed */
    }
  }
}
