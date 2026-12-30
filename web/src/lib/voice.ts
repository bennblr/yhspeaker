import { Device, type types as MT } from 'mediasoup-client';
import type { ConsumerParams, TransportParams } from '@tsds/shared';
import type { AppSocket } from './socket';
import { useApp } from './store';
import { DEFAULT_SETTINGS, MAX_USER_VOLUME, type MicSettings } from './settings';
import { playSound } from './sounds';
import { desktop } from './desktop';
import { captureWindowAudio, type WindowAudioCapture } from './windowAudio';
import {
  screenBitrateForTrack,
  screenQualityPreset,
  screenVideoConstraints,
  type ScreenAudioMode,
  type ScreenAudioSource,
  type ScreenQualityId,
  type ScreenShareOptions,
} from './screenShare';
import {
  applyMicGate,
  applyRemoteLevel,
  createMicAudioContext,
  createMicGateNode,
  createNoiseFilter,
  createNoiseSuppressorNode,
  type NoiseSuppressorNode,
} from './micGate';

interface ConsumerEntry {
  consumer: MT.Consumer;
  userId: string;
  sessionId: string;
  kind: 'audio' | 'video';
  source: 'mic' | 'screen';
}

function patchVoice(patch: Parameters<ReturnType<typeof useApp.getState>['patchVoice']>[0]): void {
  useApp.getState().patchVoice(patch);
}

function toast(type: 'ok' | 'error' | 'info', text: string): void {
  useApp.getState().pushToast(type, text);
}

function sameIdList(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

const AUDIO_JITTER_BUFFER_MS = 120;

// Адаптивный джиттер-буфер Chrome по умолчанию держит 200–500 мс — это и есть
// основная часть задержки при приёме речи. Ограничиваем его разумным минимумом.
function tuneAudioReceiver(consumer: MT.Consumer): void {
  const receiver = consumer.rtpReceiver as unknown as
    | { jitterBufferTarget?: number; playoutDelayHint?: number }
    | undefined;
  if (!receiver) return;
  try {
    if ('jitterBufferTarget' in receiver) {
      receiver.jitterBufferTarget = AUDIO_JITTER_BUFFER_MS;
    } else if ('playoutDelayHint' in receiver) {
      receiver.playoutDelayHint = 0;
    }
  } catch {
    /* браузер не поддерживает настройку */
  }
}

export class VoiceEngine {
  private socket: AppSocket | null = null;
  private device: Device | null = null;
  private deviceLoading: Promise<void> | null = null;
  private sendTransport: MT.Transport | null = null;
  private recvTransport: MT.Transport | null = null;
  private micProducer: MT.Producer | null = null;
  private screenProducer: MT.Producer | null = null;
  private screenAudioProducer: MT.Producer | null = null;
  private screenWindowAudio: WindowAudioCapture | null = null;
  private screenWindowAudioToken: object | null = null;
  private audioShareWindowAudio: WindowAudioCapture | null = null;
  private audioShareWindowAudioToken: object | null = null;
  private micStream: MediaStream | null = null;
  private rawMic: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private gateNode: AudioWorkletNode | null = null;
  private suppressor: NoiseSuppressorNode | null = null;
  private playbackCtx: AudioContext | null = null;
  private localScreenStream: MediaStream | null = null;
  private localAudioShareStream: MediaStream | null = null;
  private readonly consumers = new Map<string, ConsumerEntry>();
  private readonly audioElements = new Map<string, HTMLAudioElement>();
  private readonly playbackNodes = new Map<
    string,
    { source: MediaStreamAudioSourceNode; gain: GainNode }
  >();
  private readonly userVolumes = new Map<string, number>();
  private readonly screenStreams = new Map<string, MediaStream>();
  private readonly watchedScreens = new Set<string>();
  private wantMic = false;
  private muted = false;
  private deafened = false;
  private readonly localMuted = new Set<string>();
  private pttActive = false;
  private whisperActive = false;
  private whisperRequested = false;
  private whisperEnabling = false;
  private generation = 0;
  private lastSettings: MicSettings = { ...DEFAULT_SETTINGS };
  private remoteLevelTimer: number | null = null;
  private rejoinTimer: number | null = null;
  private remoteLevel = 0;
  private visibilityHandler: (() => void) | null = null;
  private readonly lastBytes = new Map<string, number>();

  attach(socket: AppSocket): void {
    this.socket = socket;
  }

  get currentChannelId(): string | null {
    return useApp.getState().voice.channelId;
  }

  private mySettings(): MicSettings {
    return useApp.getState().settings;
  }

  async initDevice(routerRtpCapabilities: unknown): Promise<void> {
    this.deviceLoading = (async () => {
      try {
        const device = new Device();
        await device.load({
          routerRtpCapabilities: routerRtpCapabilities as MT.RtpCapabilities,
        });
        this.device = device;
      } catch (error) {
        console.error('[voice] device load failed', error);
        toast(
          'error',
          'Не удалось инициализировать WebRTC. Проверьте, что сервер настроен корректно.',
        );
      }
    })();
    await this.deviceLoading;
  }

  async join(channelId: string): Promise<void> {
    const socket = this.socket;
    if (!socket) return;
    if (!this.device && this.deviceLoading) await this.deviceLoading;
    if (!this.device) {
      toast('error', 'WebRTC ещё не готов, попробуйте через секунду');
      return;
    }
    if (this.currentChannelId === channelId) return;

    const generation = ++this.generation;
    this.cleanupCall(false);
    patchVoice({
      channelId,
      connecting: true,
      micReady: false,
      pttActive: false,
      whisperActive: false,
      localScreen: null,
      audioShareActive: false,
      audioShareEnabled: false,
      audioShareLabel: '',
      audioShareSource: null,
      remoteScreens: {},
      viewerSessionId: null,
    });
    this.wantMic = false;
    this.syncWhisperPolicy();

    try {
      const settings = this.mySettings();
      this.lastSettings = settings;
      this.muted = useApp.getState().voice.muted;
      this.deafened = useApp.getState().voice.deafened;
      const prepared = await this.prepareMic(settings);
      if (generation !== this.generation) return;
      this.wantMic = prepared;
      if (!prepared) {
        toast(
          'info',
          'Микрофон недоступен — вы подключились слушать. Разрешите доступ и нажмите на микрофон.',
        );
      }
    } catch (error) {
      this.wantMic = false;
      if (generation === this.generation) {
        toast('error', this.micErrorMessage(error));
      }
    }

    if (generation !== this.generation) return;

    socket.emit('voice:join', { channelId }, (result) => {
      if (generation !== this.generation) return;
      if (!result.ok) {
        this.cleanupCall(true);
        patchVoice({ channelId: null, connecting: false, micReady: false });
        toast('error', result.error ?? 'Не удалось войти в канал');
      }
    });
  }

  private micErrorMessage(error: unknown): string {
    if (!navigator.mediaDevices?.getUserMedia) {
      return 'Для доступа к микрофону нужен HTTPS (или localhost)';
    }
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return 'Доступ к микрофону запрещён. Разрешите его в браузере';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'Микрофон не найден';
    }
    return 'Не удалось получить доступ к микрофону';
  }

  async onTransports(params: { send: TransportParams; recv: TransportParams }): Promise<void> {
    if (!this.device) return;
    const generation = this.generation;
    this.closeTransports();

    try {
      const sendTransport = this.device.createSendTransport(
        params.send as unknown as MT.TransportOptions,
      );
      const recvTransport = this.device.createRecvTransport(
        params.recv as unknown as MT.TransportOptions,
      );

      sendTransport.on('connect', ({ dtlsParameters }, callback, errback) => {
        this.socket?.emit(
          'voice:connectTransport',
          { direction: 'send', dtlsParameters },
          (result) => {
            if (result.ok) callback();
            else errback(new Error(result.error ?? 'Ошибка подключения транспорта'));
          },
        );
      });

      sendTransport.on('produce', ({ kind, rtpParameters, appData }, callback, errback) => {
        this.socket?.emit(
          'voice:produce',
          {
            kind,
            rtpParameters,
            source: (appData?.source as 'mic' | 'screen') ?? 'mic',
          },
          (result) => {
            if (result.id) callback({ id: result.id });
            else errback(new Error(result.error ?? 'Ошибка отправки медиа'));
          },
        );
      });

      recvTransport.on('connect', ({ dtlsParameters }, callback, errback) => {
        this.socket?.emit(
          'voice:connectTransport',
          { direction: 'recv', dtlsParameters },
          (result) => {
            if (result.ok) callback();
            else errback(new Error(result.error ?? 'Ошибка подключения транспорта'));
          },
        );
      });

      sendTransport.on('connectionstatechange', (state) => {
        if (state !== 'failed') return;
        playSound('connectionLost');
        toast('error', 'Соединение с голосовым сервером потеряно');
        this.scheduleRejoin();
      });
      recvTransport.on('connectionstatechange', (state) => {
        if (state !== 'failed') return;
        playSound('connectionLost');
        this.scheduleRejoin();
      });

      this.sendTransport = sendTransport;
      this.recvTransport = recvTransport;

      let micReady = false;
      if (this.wantMic) {
        micReady = await this.produceMic(generation);
      }
      if (generation !== this.generation) return;

      await new Promise<void>((resolve) => {
        this.socket?.emit(
          'voice:ready',
          { rtpCapabilities: this.device?.rtpCapabilities },
          () => resolve(),
        );
      });
      if (generation !== this.generation) return;

      patchVoice({ connecting: false, micReady });
      this.applyMicGate();
      this.emitWhisperState();
      this.syncWhisperPolicy();
    } catch (error) {
      console.error('[voice] transports setup failed', error);
      if (generation === this.generation) {
        patchVoice({ connecting: false, micReady: false });
        toast('error', 'Не удалось установить голосовое соединение');
      }
    }
  }

  private async prepareMic(settings: MicSettings): Promise<boolean> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('getUserMedia unavailable');
    }
    this.stopMic();
    const raw = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId:
          settings.inputDeviceId !== 'default' ? { exact: settings.inputDeviceId } : undefined,
        echoCancellation: settings.echoCancellation,
        // Шумодав браузера выключен всегда: он поднимает шум вместе с голосом
        // (особенно при AGC) и мешает модели, которая идёт следом.
        noiseSuppression: false,
        autoGainControl: settings.autoGainControl,
        channelCount: 1,
      },
      video: false,
    });

    const ctx: AudioContext = createMicAudioContext();
    const source = ctx.createMediaStreamSource(raw);
    const gain = ctx.createGain();
    gain.gain.value = settings.inputGain;
    const destination = ctx.createMediaStreamDestination();

    const gate = await createMicGateNode(ctx);

    let head: AudioNode = source;
    if (settings.noiseSuppression) {
      const filter = createNoiseFilter(ctx);
      source.connect(filter);
      head = filter;
      const suppressor = await createNoiseSuppressorNode(ctx);
      if (suppressor) {
        head.connect(suppressor.node);
        head = suppressor.node;
      }
      this.suppressor = suppressor;
    }
    if (gate) {
      head.connect(gate);
      gate.connect(gain);
    } else {
      head.connect(gain);
    }
    gain.connect(destination);
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);

    this.rawMic = raw;
    this.audioCtx = ctx;
    this.gainNode = gain;
    this.gateNode = gate;
    this.applyGateSettings(settings);
    this.micStream = destination.stream;
    applyRemoteLevel(gate, this.remoteLevel);
    return true;
  }

  private applyGateSettings(settings: MicSettings): void {
    // Порог чувствительности работает только в режиме активации голосом.
    applyMicGate(this.gateNode, settings.micSensitivity, settings.mode === 'voice');
  }

  private stopMic(): void {
    this.micStream?.getTracks().forEach((track) => track.stop());
    this.rawMic?.getTracks().forEach((track) => track.stop());
    this.micStream = null;
    this.rawMic = null;
    this.gainNode = null;
    this.gateNode?.disconnect();
    this.gateNode = null;
    this.suppressor?.destroy();
    this.suppressor = null;
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
  }

  private async produceMic(generation: number): Promise<boolean> {
    if (!this.sendTransport || !this.micStream) return false;
    try {
      const track = this.micStream.getAudioTracks()[0];
      if (!track) return false;
      const producer = await this.sendTransport.produce({
        track,
        encodings: [{ maxBitrate: 48_000 }],
        codecOptions: {
          opusStereo: false,
          opusDtx: true,
          opusFec: true,
          opusMaxPlaybackRate: 48_000,
        },
        appData: { source: 'mic' },
      });
      if (generation !== this.generation) {
        producer.close();
        return false;
      }
      this.micProducer = producer;
      producer.on('transportclose', () => {
        this.micProducer = null;
        patchVoice({ micReady: false });
      });
      this.applyMicGate();
      return true;
    } catch (error) {
      console.error('[voice] mic produce failed', error);
      this.wantMic = false;
      patchVoice({ micReady: false });
      toast('error', 'Не удалось передать микрофон. Проверьте настройки устройств');
      return false;
    }
  }

  private closeMicProducer(notifyServer: boolean): void {
    if (!this.micProducer) return;
    const id = this.micProducer.id;
    try {
      this.micProducer.close();
    } catch {
      /* already closed */
    }
    this.micProducer = null;
    if (notifyServer) this.socket?.emit('voice:closeProducer', { producerId: id });
    patchVoice({ micReady: false });
  }

  private isMicActive(): boolean {
    const settings = this.mySettings();
    return (
      this.wantMic &&
      Boolean(this.micProducer) &&
      !this.muted &&
      !this.deafened &&
      (settings.mode !== 'ptt' || this.pttActive || this.whisperActive)
    );
  }

  // Глобальная кнопка микрофона: в режиме «по кнопке» переключает передачу,
  // а если микрофон ещё не создан — включает его.
  toggleMicByKey(): void {
    if (!this.currentChannelId) return;
    if (!this.wantMic || !this.micProducer) {
      void this.enableMic().then((ok) => {
        if (ok) this.setMuted(false);
      });
      return;
    }
    this.setMuted(!this.muted);
  }

  private applyMicGate(): void {
    const active = this.isMicActive();
    if (this.micProducer) {
      if (active) this.micProducer.resume();
      else this.micProducer.pause();
    }
    if (this.currentChannelId) {
      this.socket?.emit('voice:setMuted', { muted: !active });
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    patchVoice({ muted });
    this.applyMicGate();
  }

  setDeafened(deafened: boolean): void {
    this.deafened = deafened;
    patchVoice({ deafened });
    for (const [id, element] of this.audioElements) {
      // Маршрутизированные элементы всегда muted и служат только для
      // декодирования; слышимостью управляет GainNode.
      if (this.playbackNodes.has(id)) continue;
      const entry = this.consumers.get(id);
      element.muted = deafened || (entry ? this.localMuted.has(entry.userId) : false);
    }
    this.applyPlaybackLevels();
    if (this.currentChannelId) {
      this.socket?.emit('voice:setDeafened', { deafened });
    }
    this.applyMicGate();
  }

  setLocalMuted(userIds: string[]): void {
    this.localMuted.clear();
    for (const id of userIds) this.localMuted.add(id);
    for (const [id, element] of this.audioElements) {
      if (this.playbackNodes.has(id)) continue;
      const entry = this.consumers.get(id);
      if (!entry) continue;
      element.muted = this.deafened || this.localMuted.has(entry.userId);
    }
    this.applyPlaybackLevels();
  }

  setUserVolumes(volumes: Record<string, number>): void {
    this.userVolumes.clear();
    for (const [userId, raw] of Object.entries(volumes)) {
      const value = Number(raw);
      if (!Number.isFinite(value) || value === 1) continue;
      this.userVolumes.set(userId, Math.max(0, Math.min(MAX_USER_VOLUME, value)));
    }
    this.applyPlaybackLevels();
  }

  setPtt(active: boolean): void {
    if (this.pttActive === active) return;
    this.pttActive = active;
    patchVoice({ pttActive: active });
    this.applyMicGate();
  }

  setWhisperActive(active: boolean): void {
    if (!active) {
      this.whisperRequested = false;
      if (!this.whisperActive) return;
      this.applyWhisperActive(false);
      return;
    }
    if (this.whisperActive) return;
    if (!this.currentChannelId) {
      toast('info', 'Сначала войдите в голосовой канал');
      return;
    }
    if (this.mySettings().whisperTargetIds.length === 0) {
      toast('info', 'Выберите, кому шептать, в настройках');
      return;
    }
    this.whisperRequested = true;
    if (!this.wantMic || !this.micProducer) {
      if (this.whisperEnabling) return;
      this.whisperEnabling = true;
      void this.enableMic().then((ok) => {
        this.whisperEnabling = false;
        if (!ok || !this.whisperRequested) return;
        if (!this.currentChannelId) return;
        if (this.mySettings().whisperTargetIds.length === 0) return;
        this.applyWhisperActive(true);
      });
      return;
    }
    this.applyWhisperActive(true);
  }

  toggleWhisper(): void {
    this.setWhisperActive(!this.whisperActive);
  }

  private applyWhisperActive(active: boolean): void {
    if (!active) this.whisperRequested = false;
    if (this.whisperActive === active) return;
    this.whisperActive = active;
    patchVoice({ whisperActive: active });
    this.applyMicGate();
    this.emitWhisperState();
  }

  private emitWhisperState(): void {
    const socket = this.socket;
    if (!socket?.connected) return;
    const settings = this.mySettings();
    const targets = settings.whisperTargetIds.slice(0, 32);
    const active = this.whisperActive && targets.length > 0;
    const channelId = this.currentChannelId;
    socket.emit('voice:setWhisper', { active, targets }, (result) => {
      if (!result?.ok) {
        if (result?.error) toast('error', result.error);
        if (active && this.whisperActive && this.currentChannelId === channelId) {
          this.whisperActive = false;
          this.whisperRequested = false;
          patchVoice({ whisperActive: false });
          this.applyMicGate();
        }
      }
    });
  }

  syncWhisperPolicy(): void {
    const socket = this.socket;
    if (!socket?.connected) return;
    const settings = this.mySettings();
    socket.emit(
      'voice:setWhisperPolicy',
      {
        mode: settings.whisperReceiveMode,
        allowedIds: settings.whisperAllowedIds,
      },
      () => undefined,
    );
  }

  async enableMic(): Promise<boolean> {
    if (!this.currentChannelId) return false;
    if (this.micProducer) {
      // Микрофон уже создан — просто возвращаем ему передачу.
      this.wantMic = true;
      patchVoice({ micReady: true });
      this.applyMicGate();
      return true;
    }
    try {
      const settings = this.mySettings();
      await this.prepareMic(settings);
      this.wantMic = true;
      if (!this.sendTransport) {
        patchVoice({ micReady: false });
        return false;
      }
      const ok = await this.produceMic(this.generation);
      patchVoice({ micReady: ok });
      if (!ok) this.wantMic = false;
      return ok;
    } catch (error) {
      toast('error', this.micErrorMessage(error));
      return false;
    }
  }

  async applySettings(settings: MicSettings): Promise<void> {
    const previous = this.lastSettings;
    this.lastSettings = settings;
    const micChanged =
      previous.inputDeviceId !== settings.inputDeviceId ||
      previous.echoCancellation !== settings.echoCancellation ||
      previous.noiseSuppression !== settings.noiseSuppression ||
      previous.autoGainControl !== settings.autoGainControl;

    const whisperKeyChanged =
      previous.whisperKey !== settings.whisperKey ||
      previous.whisperMode !== settings.whisperMode;
    const whisperTargetsChanged = !sameIdList(
      previous.whisperTargetIds,
      settings.whisperTargetIds,
    );
    const whisperPolicyChanged =
      previous.whisperReceiveMode !== settings.whisperReceiveMode ||
      !sameIdList(previous.whisperAllowedIds, settings.whisperAllowedIds);

    if (this.gainNode) this.gainNode.gain.value = settings.inputGain;
    this.applyGateSettings(settings);
    this.applyOutputVolume();
    void this.applyOutputDevice(settings);

    if (whisperPolicyChanged) this.syncWhisperPolicy();
    if (whisperKeyChanged || whisperTargetsChanged) {
      if (
        this.whisperActive &&
        (whisperKeyChanged || settings.whisperTargetIds.length === 0)
      ) {
        this.whisperRequested = false;
        this.whisperActive = false;
        patchVoice({ whisperActive: false });
        this.applyMicGate();
      }
      this.emitWhisperState();
    }

    if (!this.currentChannelId) return;

    if (micChanged && this.wantMic) {
      const generation = this.generation;
      this.closeMicProducer(true);
      this.wantMic = false;
      try {
        const ok = await this.prepareMic(settings);
        if (generation !== this.generation) return;
        this.wantMic = ok;
        if (ok) {
          const produced = await this.produceMic(generation);
          patchVoice({ micReady: produced });
          if (!produced) this.wantMic = false;
        }
      } catch (error) {
        toast('error', this.micErrorMessage(error));
      }
    }

    this.applyMicGate();
  }

  private applyOutputVolume(): void {
    this.applyPlaybackLevels();
  }

  private userGain(userId: string): number {
    const master = Math.max(0, Math.min(1, this.mySettings().outputVolume));
    return master * (this.userVolumes.get(userId) ?? 1);
  }

  private isAudible(userId: string): boolean {
    return !this.deafened && !this.localMuted.has(userId);
  }

  // Громкость каждого собеседника проходит через свой GainNode: так её можно
  // поднять выше 100%, чего не позволяет HTMLMediaElement.volume.
  // Глушим сам <audio> и отдаём звук в граф: muted-элемент остаётся нужен,
  // чтобы Chromium декодировал удалённую дорожку (без него RTP приходит, но
  // сэмплы не декодируются и звука нет), а createMediaElementSource для
  // srcObject с MediaStream молча отдаёт тишину.
  private applyPlaybackLevels(): void {
    for (const [consumerId, element] of this.audioElements) {
      const entry = this.consumers.get(consumerId);
      if (!entry) continue;
      const nodes = this.playbackNodes.get(consumerId);
      if (nodes) {
        nodes.gain.gain.value = this.isAudible(entry.userId) ? this.userGain(entry.userId) : 0;
        if (!element.muted) element.muted = true;
        continue;
      }
      element.muted = !this.isAudible(entry.userId);
      element.volume = Math.max(0, Math.min(1, this.userGain(entry.userId)));
    }
  }

  private ensurePlaybackCtx(): AudioContext | null {
    if (this.playbackCtx && this.playbackCtx.state !== 'closed') return this.playbackCtx;
    try {
      const Ctx = window.AudioContext ?? (window as any).webkitAudioContext;
      this.playbackCtx = new Ctx({ latencyHint: 'interactive' }) as AudioContext;
    } catch (error) {
      console.warn('[voice] playback audio context unavailable', error);
      this.playbackCtx = null;
    }
    return this.playbackCtx;
  }

  private routePlayback(consumerId: string, stream: MediaStream, userId: string): boolean {
    const ctx = this.ensurePlaybackCtx();
    if (!ctx) return false;
    try {
      const source = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      gain.gain.value = this.isAudible(userId) ? this.userGain(userId) : 0;
      source.connect(gain).connect(ctx.destination);
      this.playbackNodes.set(consumerId, { source, gain });
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      return true;
    } catch (error) {
      console.warn('[voice] per-user volume unavailable', error);
      return false;
    }
  }

  private disconnectPlayback(consumerId: string): void {
    const nodes = this.playbackNodes.get(consumerId);
    if (!nodes) return;
    this.playbackNodes.delete(consumerId);
    try {
      nodes.source.disconnect();
      nodes.gain.disconnect();
    } catch {
      /* already disconnected */
    }
  }

  private async applyOutputDevice(settings: MicSettings): Promise<void> {
    const sinkId = settings.outputDeviceId === 'default' ? '' : settings.outputDeviceId;
    const ctx = this.playbackCtx as
      | (AudioContext & { sinkId?: string; setSinkId?: (id: string) => Promise<void> })
      | null;
    if (ctx?.setSinkId && ctx.sinkId !== sinkId) {
      await ctx.setSinkId(sinkId).catch(() => undefined);
    }
    for (const element of this.audioElements.values()) {
      const withSink = element as HTMLAudioElement & {
        sinkId?: string;
        setSinkId?: (id: string) => Promise<void>;
      };
      if (typeof withSink.setSinkId !== 'function') continue;
      // Не переключаем устройство без необходимости: лишняя смена sink
      // сбивает опорный сигнал эхоподавления Chromium.
      if (withSink.sinkId === sinkId) continue;
      await withSink.setSinkId(sinkId).catch(() => undefined);
    }
  }

  // Уровень входящих голосов нужен гейту: он не должен открываться
  // на остатках эха от динамиков, пока звук идёт от собеседников.
  private startRemoteLevelWatch(): void {
    if (this.remoteLevelTimer !== null) return;
    this.remoteLevelTimer = window.setInterval(() => {
      void this.pollRemoteLevel();
    }, 400);
    this.visibilityHandler = () => {
      if (document.visibilityState === 'hidden') {
        this.remoteLevel = 0;
        this.lastBytes.clear();
        applyRemoteLevel(this.gateNode, 0);
        return;
      }
      void this.pollRemoteLevel();
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
  }

  private stopRemoteLevelWatch(): void {
    if (this.remoteLevelTimer !== null) {
      window.clearInterval(this.remoteLevelTimer);
      this.remoteLevelTimer = null;
    }
    if (this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    this.remoteLevel = 0;
    this.lastBytes.clear();
    applyRemoteLevel(this.gateNode, 0);
  }

  private async pollRemoteLevel(): Promise<void> {
    if (document.visibilityState === 'hidden') {
      applyRemoteLevel(this.gateNode, 0);
      return;
    }
    const live = new Set<string>();
    let level = 0;
    for (const [id, entry] of this.consumers) {
      if (entry.kind !== 'audio') continue;
      live.add(id);
      try {
        const report = await entry.consumer.getStats();
        report.forEach((stat) => {
          const audio = stat as unknown as {
            type?: string;
            kind?: string;
            audioLevel?: number;
            bytesReceived?: number;
          };
          if (audio.type !== 'inbound-rtp' || audio.kind !== 'audio') return;
          const bytes = Number(audio.bytesReceived ?? 0);
          const previous = this.lastBytes.get(id);
          this.lastBytes.set(id, bytes);
          if (previous !== undefined && bytes <= previous) return;
          const value = Number(audio.audioLevel);
          if (Number.isFinite(value) && value > level) level = value;
        });
      } catch {
        /* консьюмер уже закрыт */
      }
    }
    for (const id of [...this.lastBytes.keys()]) {
      if (!live.has(id)) this.lastBytes.delete(id);
    }
    this.remoteLevel = level;
    applyRemoteLevel(this.gateNode, level);
  }

  watchScreen(sessionId: string): void {
    if (!sessionId || sessionId === useApp.getState().me?.sessionId) return;
    if (!this.currentChannelId || this.watchedScreens.has(sessionId)) return;
    this.watchedScreens.add(sessionId);
    const socket = this.socket;
    if (!socket?.connected) {
      this.watchedScreens.delete(sessionId);
      return;
    }
    socket.emit('voice:watchScreen', { sessionId, watch: true }, (result) => {
      if (result?.ok) return;
      this.watchedScreens.delete(sessionId);
      const state = useApp.getState();
      if (state.voice.viewerSessionId === sessionId) state.setViewer(null);
      toast('error', result?.error ?? 'Не удалось подключиться к демонстрации');
    });
  }

  unwatchScreen(sessionId: string): void {
    if (!this.watchedScreens.has(sessionId)) return;
    this.watchedScreens.delete(sessionId);
    this.socket?.emit('voice:watchScreen', { sessionId, watch: false });
  }

  private acceptsConsumer(params: ConsumerParams): boolean {
    if (params.source !== 'screen') return true;
    if (params.sessionId === useApp.getState().me?.sessionId) return true;
    if (params.kind === 'video') return this.watchedScreens.has(params.sessionId);
    const user = useApp.getState().users.find((item) => item.sessionId === params.sessionId);
    return !user?.screenSharing || this.watchedScreens.has(params.sessionId);
  }

  async addConsumer(params: ConsumerParams): Promise<void> {
    if (!this.recvTransport) return;
    if (this.consumers.has(params.consumerId)) return;
    try {
      const consumer = await this.recvTransport.consume({
        id: params.consumerId,
        producerId: params.producerId,
        kind: params.kind,
        rtpParameters: params.rtpParameters as MT.RtpParameters,
      });
      if (!this.recvTransport || this.recvTransport.closed) {
        consumer.close();
        return;
      }
      if (!this.acceptsConsumer(params)) {
        consumer.close();
        return;
      }
      if (params.kind === 'audio') tuneAudioReceiver(consumer);
      this.consumers.set(consumer.id, {
        consumer,
        userId: params.userId,
        sessionId: params.sessionId,
        kind: params.kind,
        source: params.source,
      });

      if (params.kind === 'audio') {
        const stream = new MediaStream([consumer.track]);
        // Элемент нужен всегда: он заставляет Chromium декодировать удалённую
        // дорожку. Сам он молчит (muted), звук выводит WebAudio-граф ниже.
        const element = new Audio();
        element.srcObject = stream;
        element.autoplay = true;
        element.setAttribute('playsinline', '');
        element.setAttribute('data-la2speak-audio', params.sessionId);
        document.body.appendChild(element);
        const routed = this.routePlayback(consumer.id, stream, params.userId);
        if (routed) {
          element.muted = true;
          element.volume = 1;
        } else {
          // Без WebAudio громкость остаётся на уровне элемента (не выше 100%).
          element.muted = !this.isAudible(params.userId);
          element.volume = Math.max(0, Math.min(1, this.userGain(params.userId)));
        }
        this.audioElements.set(consumer.id, element);
        void element.play().catch(() => undefined);
        void this.applyOutputDevice(this.mySettings());
        this.startRemoteLevelWatch();
      } else {
        const stream = new MediaStream([consumer.track]);
        this.screenStreams.set(params.sessionId, stream);
        useApp.getState().setRemoteScreen(params.sessionId, stream);
      }

      consumer.on('transportclose', () => this.removeConsumer(consumer.id));
      consumer.on('trackended', () => this.removeConsumer(consumer.id));

      consumer.resume();
      this.socket?.emit('voice:resumeConsumer', { consumerId: consumer.id });
    } catch (error) {
      console.error('[voice] consume failed', error);
    }
  }

  removeConsumer(consumerId: string): void {
    const entry = this.consumers.get(consumerId);
    if (!entry) return;
    this.consumers.delete(consumerId);
    try {
      entry.consumer.close();
    } catch {
      /* already closed */
    }
    const element = this.audioElements.get(consumerId);
    if (element) {
      element.pause();
      element.srcObject = null;
      element.remove();
      this.audioElements.delete(consumerId);
    }
    this.disconnectPlayback(consumerId);
    if (entry.kind === 'video' && entry.source === 'screen') {
      this.watchedScreens.delete(entry.sessionId);
      const stream = this.screenStreams.get(entry.sessionId);
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
        this.screenStreams.delete(entry.sessionId);
      }
      useApp.getState().setRemoteScreen(entry.sessionId, null);
    }
  }

  async startScreenShare(options?: Partial<ScreenShareOptions>): Promise<void> {
    if (!this.sendTransport || !this.currentChannelId) {
      toast('error', 'Сначала войдите в голосовой канал');
      return;
    }
    if (this.screenProducer) return;
    if (this.hasAudioShare()) await this.stopAudioShare();

    const state = useApp.getState().voice;
    const quality = screenQualityPreset(options?.quality ?? state.screenQuality);
    const audioMode: ScreenAudioMode = options?.audio ?? 'system';
    const sourceId = options?.sourceId;
    const sourceKind = options?.sourceKind;
    const isDesktop = Boolean(desktop?.isDesktop);
    const wantsSystemAudio = audioMode === 'system';
    const wantsWindowAudio =
      isDesktop &&
      audioMode === 'window' &&
      sourceKind === 'window' &&
      Boolean(sourceId) &&
      Boolean(desktop?.startWindowAudio);

    try {
      const audioRequested = isDesktop ? wantsSystemAudio : audioMode !== 'off';
      const requestDisplay = async (audio: boolean): Promise<MediaStream> => {
        const displayOptions: DisplayMediaStreamOptions = {
          video: screenVideoConstraints(quality),
          // В приложении звук выбранного окна захватывает отдельный helper,
          // поэтому у getDisplayMedia просим только видео.
          audio: isDesktop ? audio && wantsSystemAudio : audio,
        };
        if (!isDesktop) {
          // Подсказки Chromium: отдают звук только выбранного окна или всей системы.
          Object.assign(displayOptions, {
            systemAudio: audio && audioMode === 'system' ? 'include' : 'exclude',
            windowAudio: audio && audioMode === 'window' ? 'window' : 'exclude',
          });
        }
        return navigator.mediaDevices.getDisplayMedia(displayOptions);
      };
      let stream: MediaStream;
      try {
        stream = await requestDisplay(audioRequested);
      } catch (displayError) {
        const name = displayError instanceof DOMException ? displayError.name : '';
        if (!audioRequested || name === 'NotAllowedError' || name === 'AbortError') {
          throw displayError;
        }
        console.warn('[voice] screen capture with audio failed, retrying without audio', displayError);
        // Первый вызов уже сбросил выбранный источник в приложении — возвращаем его.
        if (isDesktop && sourceId && desktop?.selectScreenSource) {
          await desktop
            .selectScreenSource(sourceId, { audio: 'off' })
            .catch(() => undefined);
        }
        stream = await requestDisplay(false);
      }
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error('no video track');
      await track.applyConstraints(screenVideoConstraints(quality)).catch(() => undefined);
      const bitrate = screenBitrateForTrack(quality, track.getSettings());
      patchVoice({
        screenAudioAvailable: false,
        screenAudioEnabled: false,
        screenAudioSource: null,
        audioShareActive: false,
        audioShareEnabled: false,
        audioShareLabel: '',
        audioShareSource: null,
        screenQuality: quality.id,
      });

      const producer = await this.sendTransport.produce({
        track,
        encodings: [{ maxBitrate: bitrate.maxBitrate }],
        codecOptions: {
          videoGoogleStartBitrate: bitrate.startBitrate,
          videoGoogleMaxBitrate: bitrate.maxBitrate,
          videoGoogleMinBitrate: Math.max(150, Math.round(bitrate.startBitrate / 2)),
        },
        appData: { source: 'screen' },
      });
      this.screenProducer = producer;
      this.localScreenStream = stream;
      useApp.getState().setLocalScreen(stream);

      if (wantsWindowAudio && sourceId) {
        const token = {};
        this.screenWindowAudioToken = token;
        try {
          const capture = await captureWindowAudio(sourceId, (error) => {
            if (this.screenWindowAudioToken !== token) return;
            if (error) console.warn('[voice] window audio ended', error);
            this.dropScreenAudio();
          });
          if (this.screenWindowAudioToken !== token) {
            capture.stop();
          } else {
            this.screenWindowAudio = capture;
            stream.addTrack(capture.track);
            try {
              await this.produceScreenAudio(capture.track, 'window');
            } catch (audioError) {
              console.warn('[voice] window screen audio produce failed', audioError);
              this.dropScreenAudio();
            }
          }
        } catch (audioError) {
          console.error('[voice] window audio capture failed', audioError);
          this.screenWindowAudioToken = null;
          toast('error', 'Не удалось захватить звук выбранного окна');
        }
      } else {
        const audioTrack = stream.getAudioTracks()[0];
        if (audioTrack) {
          const audioSource: ScreenAudioSource = audioMode === 'window' ? 'window' : 'system';
          try {
            await this.produceScreenAudio(audioTrack, audioSource);
          } catch (audioError) {
            // Сервер мог не принять аудиодорожку — показ экрана без звука.
            console.warn('[voice] screen audio produce failed', audioError);
            audioTrack.stop();
            stream.removeTrack(audioTrack);
            this.screenAudioProducer = null;
            patchVoice({
              screenAudioAvailable: false,
              screenAudioEnabled: false,
              screenAudioSource: null,
            });
          }
        } else if (audioMode !== 'off') {
          toast(
            'info',
            audioMode === 'window'
              ? 'Браузер не передал звук окна — показ идёт без звука'
              : 'Звук недоступен для выбранного источника — показ идёт без звука',
          );
        }
      }

      track.onended = () => void this.stopScreenShare();
      producer.on('transportclose', () => {
        this.screenProducer = null;
        useApp.getState().setLocalScreen(null);
      });
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        console.error('[voice] screen share failed', error);
        toast('error', 'Не удалось начать демонстрацию экрана');
      }
    }
  }

  private async produceScreenAudio(
    track: MediaStreamTrack,
    source: ScreenAudioSource,
  ): Promise<void> {
    if (!this.sendTransport) throw new Error('no send transport');
    const producer = await this.sendTransport.produce({
      track,
      encodings: [{ maxBitrate: 128_000 }],
      codecOptions: { opusStereo: true, opusDtx: false },
      appData: { source: 'screen' },
    });
    if (!this.screenProducer) {
      try {
        producer.close();
      } catch {
        /* закрыт */
      }
      return;
    }
    this.screenAudioProducer = producer;
    patchVoice({ screenAudioAvailable: true, screenAudioEnabled: true, screenAudioSource: source });
    producer.on('transportclose', () => {
      if (this.screenAudioProducer !== producer) return;
      this.screenAudioProducer = null;
      patchVoice({ screenAudioAvailable: false, screenAudioEnabled: false, screenAudioSource: null });
    });
  }

  private stopWindowAudioCapture(): void {
    const capture = this.screenWindowAudio;
    const hadSession = Boolean(capture || this.screenWindowAudioToken);
    this.screenWindowAudio = null;
    this.screenWindowAudioToken = null;
    if (capture) {
      try {
        capture.stop();
      } catch {
        /* уже остановлен */
      }
    } else if (hadSession) {
      void desktop?.stopWindowAudio?.().catch(() => undefined);
    }
  }

  // Звук окна пропал (окно закрылось или helper завершился), а показ видео идёт:
  // убираем только аудиодорожку, не останавливая демонстрацию.
  private dropScreenAudio(): void {
    const producer = this.screenAudioProducer;
    this.screenAudioProducer = null;
    const capture = this.screenWindowAudio;
    this.screenWindowAudio = null;
    this.screenWindowAudioToken = null;
    if (capture) {
      try {
        capture.stop();
      } catch {
        /* уже остановлен */
      }
    } else {
      void desktop?.stopWindowAudio?.().catch(() => undefined);
    }
    const stream = this.localScreenStream;
    if (stream) {
      for (const audioTrack of [...stream.getAudioTracks()]) {
        stream.removeTrack(audioTrack);
        try {
          audioTrack.stop();
        } catch {
          /* ignore */
        }
      }
    }
    if (producer) {
      try {
        producer.close();
      } catch {
        /* закрыт */
      }
      this.socket?.emit('voice:closeProducer', { producerId: producer.id });
    }
    patchVoice({ screenAudioAvailable: false, screenAudioEnabled: false, screenAudioSource: null });
  }

  // Включение и выключение звука демонстрации экрана без остановки показа.
  setScreenAudioEnabled(enabled: boolean): void {
    const producer = this.screenAudioProducer;
    if (!producer || producer.closed) return;
    try {
      if (enabled) producer.resume();
      else producer.pause();
    } catch {
      return;
    }
    patchVoice({ screenAudioEnabled: enabled });
  }

  // Смена качества уже идущей демонстрации: ограничения трека и битрейт отправителя.
  setScreenQuality(id: ScreenQualityId): void {
    const preset = screenQualityPreset(id);
    patchVoice({ screenQuality: preset.id });
    if (!this.localScreenStream) return;
    const track =
      this.screenProducer?.track ?? this.localScreenStream.getVideoTracks()[0] ?? null;
    if (track) {
      void track
        .applyConstraints(screenVideoConstraints(preset))
        .catch((error) => console.warn('[voice] screen quality constraints failed', error));
    }
    const producer = this.screenProducer;
    if (producer && !producer.closed) {
      const bitrate = screenBitrateForTrack(preset, track?.getSettings());
      void producer
        .setRtpEncodingParameters({
          maxBitrate: bitrate.maxBitrate,
          maxFramerate: preset.fps,
        })
        .catch((error) => console.warn('[voice] screen quality bitrate failed', error));
    }
  }

  async stopScreenShare(): Promise<void> {
    this.stopWindowAudioCapture();
    if (!this.screenProducer && !this.screenAudioProducer) {
      this.localScreenStream?.getTracks().forEach((track) => track.stop());
      this.localScreenStream = null;
      useApp.getState().setLocalScreen(null);
      patchVoice({ screenAudioAvailable: false, screenAudioEnabled: false, screenAudioSource: null });
      return;
    }
    const producerIds = [this.screenProducer?.id, this.screenAudioProducer?.id].filter(
      (id): id is string => Boolean(id),
    );
    try {
      this.screenProducer?.close();
      this.screenAudioProducer?.close();
    } catch {
      /* closed */
    }
    this.screenProducer = null;
    this.screenAudioProducer = null;
    this.localScreenStream?.getTracks().forEach((track) => track.stop());
    this.localScreenStream = null;
    useApp.getState().setLocalScreen(null);
    patchVoice({ screenAudioAvailable: false, screenAudioEnabled: false, screenAudioSource: null });
    for (const producerId of producerIds) {
      this.socket?.emit('voice:closeProducer', { producerId });
    }
  }

  private hasAudioShare(): boolean {
    return Boolean(
      this.localAudioShareStream ||
        this.audioShareWindowAudio ||
        this.audioShareWindowAudioToken ||
        useApp.getState().voice.audioShareActive,
    );
  }

  // Трансляция звука выбранного приложения или системы без изображения.
  async startAudioShare(options: {
    sourceId?: string;
    sourceKind?: 'window' | 'screen';
    label?: string;
  }): Promise<boolean> {
    if (!this.sendTransport || !this.currentChannelId) {
      toast('error', 'Сначала войдите в голосовой канал');
      return false;
    }
    if (this.screenProducer) await this.stopScreenShare();
    if (this.hasAudioShare()) await this.stopAudioShare();

    const isDesktop = Boolean(desktop?.isDesktop);
    const wantsWindow = options.sourceKind === 'window';
    const source: ScreenAudioSource = wantsWindow ? 'window' : 'system';
    const label =
      options.label?.trim() ||
      (source === 'window' ? 'Звук приложения' : 'Системный звук');
    let stream: MediaStream | null = null;
    let capture: WindowAudioCapture | null = null;
    let token: object | null = null;

    try {
      if (wantsWindow && isDesktop) {
        if (!desktop?.startWindowAudio || !options.sourceId) {
          throw new Error(
            'Обновите приложение LA2Speak до версии 1.0.14, чтобы транслировать звук приложения',
          );
        }
        token = {};
        this.audioShareWindowAudioToken = token;
        capture = await captureWindowAudio(options.sourceId, (error) => {
          if (this.audioShareWindowAudioToken !== token) return;
          if (error) console.warn('[voice] audio share capture ended', error);
          this.releaseAudioShare(true, true);
        });
        if (this.audioShareWindowAudioToken !== token) {
          capture.stop();
          return false;
        }
        this.audioShareWindowAudio = capture;
        stream = new MediaStream([capture.track]);
      } else {
        if (isDesktop) {
          if (desktop?.platform !== 'win32') {
            throw new Error('Трансляция звука доступна в приложении LA2Speak для Windows');
          }
          if (!options.sourceId || !desktop.selectScreenSource) {
            throw new Error('Выберите экран для системного звука');
          }
          const selected = await desktop.selectScreenSource(options.sourceId, {
            audio: 'system',
          });
          if (!selected) throw new Error('Не удалось выбрать источник звука');
        }
        const displayOptions: DisplayMediaStreamOptions = {
          video: isDesktop ? screenVideoConstraints(screenQualityPreset('sd')) : true,
          audio: true,
        };
        if (!isDesktop) {
          Object.assign(displayOptions, {
            systemAudio: 'include',
            windowAudio: 'window',
          });
        }
        const display = await navigator.mediaDevices.getDisplayMedia(displayOptions);
        const audioTrack = display.getAudioTracks()[0];
        for (const videoTrack of display.getVideoTracks()) {
          display.removeTrack(videoTrack);
          videoTrack.stop();
        }
        if (!audioTrack) {
          display.getTracks().forEach((track) => track.stop());
          throw new Error('В выбранном источнике нет звука');
        }
        stream = display;
      }

      const track = stream.getAudioTracks()[0];
      if (!track || !this.sendTransport || !this.currentChannelId) {
        stream.getTracks().forEach((item) => item.stop());
        throw new Error('Не удалось получить звук выбранного приложения');
      }
      const producer = await this.sendTransport.produce({
        track,
        encodings: [{ maxBitrate: 128_000 }],
        codecOptions: { opusStereo: true, opusDtx: false },
        appData: { source: 'screen' },
      });
      if (!this.sendTransport || !this.currentChannelId) {
        try {
          producer.close();
        } catch {
          /* closed */
        }
        stream.getTracks().forEach((item) => item.stop());
        throw new Error('Голосовое соединение закрыто');
      }
      this.screenAudioProducer = producer;
      this.localAudioShareStream = stream;
      patchVoice({
        audioShareActive: true,
        audioShareEnabled: true,
        audioShareLabel: label,
        audioShareSource: source,
      });
      producer.on('transportclose', () => {
        if (this.screenAudioProducer !== producer) return;
        this.releaseAudioShare(false);
      });
      track.onended = () => {
        if (this.screenAudioProducer !== producer) return;
        this.releaseAudioShare(false);
      };
      return true;
    } catch (error) {
      if (capture) {
        try {
          capture.stop();
        } catch {
          /* already stopped */
        }
      }
      if (token && this.audioShareWindowAudioToken === token) {
        this.audioShareWindowAudioToken = null;
        if (!capture) void desktop?.stopWindowAudio?.().catch(() => undefined);
      }
      this.audioShareWindowAudio = null;
      stream?.getTracks().forEach((item) => {
        try {
          item.stop();
        } catch {
          /* ignore */
        }
      });
      const name = error instanceof DOMException ? error.name : '';
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        console.error('[voice] audio share failed', error);
        toast(
          'error',
          error instanceof Error ? error.message : 'Не удалось начать трансляцию звука',
        );
      }
      return false;
    }
  }

  private releaseAudioShare(emitClose: boolean, notify = false): void {
    if (!this.hasAudioShare()) return;
    const producer = this.screenAudioProducer;
    const producerId = producer?.id;
    const capture = this.audioShareWindowAudio;
    const hadToken = Boolean(this.audioShareWindowAudioToken);
    const stream = this.localAudioShareStream;
    this.screenAudioProducer = null;
    this.audioShareWindowAudio = null;
    this.audioShareWindowAudioToken = null;
    this.localAudioShareStream = null;
    if (capture) {
      try {
        capture.stop();
      } catch {
        /* already stopped */
      }
    } else if (hadToken) {
      void desktop?.stopWindowAudio?.().catch(() => undefined);
    }
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          /* already stopped */
        }
      });
    }
    if (producer) {
      try {
        producer.close();
      } catch {
        /* already closed */
      }
    }
    if (emitClose && producerId) {
      this.socket?.emit('voice:closeProducer', { producerId });
    }
    patchVoice({
      audioShareActive: false,
      audioShareEnabled: false,
      audioShareLabel: '',
      audioShareSource: null,
    });
    if (notify) toast('info', 'Трансляция звука приложения остановлена');
  }

  async stopAudioShare(): Promise<void> {
    this.releaseAudioShare(true);
  }

  setAudioShareEnabled(enabled: boolean): void {
    if (!useApp.getState().voice.audioShareActive) return;
    const producer = this.screenAudioProducer;
    if (!producer || producer.closed) return;
    try {
      if (enabled) producer.resume();
      else producer.pause();
    } catch {
      return;
    }
    patchVoice({ audioShareEnabled: enabled });
  }

  leave(): void {
    const wasInChannel = Boolean(this.currentChannelId);
    this.generation += 1;
    this.socket?.emit('voice:leave');
    this.cleanupCall(true);
    if (wasInChannel) playSound('channelLeave');
    patchVoice({
      channelId: null,
      connecting: false,
      micReady: false,
      pttActive: false,
      whisperActive: false,
    });
  }

  handleJoinFailed(message: string): void {
    this.abort();
    toast('error', message);
  }

  abort(): void {
    this.generation += 1;
    if (this.rejoinTimer !== null) {
      window.clearTimeout(this.rejoinTimer);
      this.rejoinTimer = null;
    }
    this.cleanupCall(true);
    patchVoice({
      channelId: null,
      connecting: false,
      micReady: false,
      pttActive: false,
      whisperActive: false,
    });
  }

  // Сеть могла пропасть без разрыва сокета (смена сети, спящий ноутбук):
  // сервер уже закрыл медиатранспорты, поэтому пересобираем их заново.
  private scheduleRejoin(): void {
    if (this.rejoinTimer !== null) return;
    const channelId = this.currentChannelId;
    if (!channelId) return;
    this.rejoinTimer = window.setTimeout(() => {
      this.rejoinTimer = null;
      if (this.currentChannelId === channelId) void this.rejoin(channelId);
    }, 1500);
  }

  async rejoin(channelId: string): Promise<void> {
    if (this.currentChannelId !== channelId || !this.socket?.connected) return;
    this.generation += 1;
    this.socket.emit('voice:leave');
    this.cleanupCall(true);
    patchVoice({
      channelId: null,
      connecting: false,
      micReady: false,
      pttActive: false,
      whisperActive: false,
    });
    toast('info', 'Голосовое соединение восстанавливается');
    await this.join(channelId);
  }

  private closeTransports(): void {
    try {
      this.sendTransport?.close();
      this.recvTransport?.close();
    } catch {
      /* closed */
    }
    this.sendTransport = null;
    this.recvTransport = null;
  }

  private cleanupCall(resetScreen: boolean): void {
    this.watchedScreens.clear();
    this.releaseAudioShare(false);
    this.stopWindowAudioCapture();
    this.closeMicProducer(false);
    if (this.screenProducer) {
      try {
        this.screenProducer.close();
      } catch {
        /* closed */
      }
      this.screenProducer = null;
    }
    if (this.screenAudioProducer) {
      try {
        this.screenAudioProducer.close();
      } catch {
        /* closed */
      }
      this.screenAudioProducer = null;
    }
    for (const entry of [...this.consumers.values()]) {
      this.removeConsumer(entry.consumer.id);
    }
    this.consumers.clear();
    this.stopRemoteLevelWatch();
    for (const element of this.audioElements.values()) {
      element.pause();
      element.srcObject = null;
      element.remove();
    }
    this.audioElements.clear();
    for (const stream of this.screenStreams.values()) {
      stream.getTracks().forEach((track) => track.stop());
    }
    this.screenStreams.clear();
    this.closeTransports();
    this.stopMic();
    this.localScreenStream?.getTracks().forEach((track) => track.stop());
    this.localScreenStream = null;
    this.wantMic = false;
    this.pttActive = false;
    this.whisperActive = false;
    this.whisperRequested = false;
    if (resetScreen) {
      useApp.getState().setLocalScreen(null);
      useApp.setState((state) => ({
        voice: {
          ...state.voice,
          remoteScreens: {},
          viewerSessionId: null,
          pttActive: false,
          whisperActive: false,
          localScreen: null,
          screenAudioAvailable: false,
          screenAudioEnabled: false,
          screenAudioSource: null,
          audioShareActive: false,
          audioShareEnabled: false,
          audioShareLabel: '',
          audioShareSource: null,
        },
      }));
    } else {
      patchVoice({
        whisperActive: false,
        screenAudioAvailable: false,
        screenAudioEnabled: false,
        screenAudioSource: null,
        audioShareActive: false,
        audioShareEnabled: false,
        audioShareLabel: '',
        audioShareSource: null,
      });
    }
  }

  reset(): void {
    this.generation += 1;
    if (this.rejoinTimer !== null) {
      window.clearTimeout(this.rejoinTimer);
      this.rejoinTimer = null;
    }
    this.cleanupCall(true);
    for (const consumerId of [...this.playbackNodes.keys()]) this.disconnectPlayback(consumerId);
    if (this.playbackCtx) {
      void this.playbackCtx.close().catch(() => undefined);
      this.playbackCtx = null;
    }
    this.device = null;
    this.socket = null;
    patchVoice({
      channelId: null,
      connecting: false,
      micReady: false,
      pttActive: false,
      whisperActive: false,
      localScreen: null,
      screenAudioAvailable: false,
      screenAudioEnabled: false,
      screenAudioSource: null,
      audioShareActive: false,
      audioShareEnabled: false,
      audioShareLabel: '',
      audioShareSource: null,
      remoteScreens: {},
      viewerSessionId: null,
    });
  }

  unlockAudio(): void {
    if (this.playbackCtx?.state === 'suspended') {
      void this.playbackCtx.resume().catch(() => undefined);
    }
    for (const element of this.audioElements.values()) {
      void element.play().catch(() => undefined);
    }
  }

}

export const voice = new VoiceEngine();

useApp.subscribe((state, previous) => {
  if (state.localMuted !== previous.localMuted) voice.setLocalMuted(state.localMuted);
  if (state.userVolumes !== previous.userVolumes) voice.setUserVolumes(state.userVolumes);
});
voice.setLocalMuted(useApp.getState().localMuted);
voice.setUserVolumes(useApp.getState().userVolumes);
