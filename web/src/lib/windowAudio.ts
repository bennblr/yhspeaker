import { desktop } from './desktop';

export interface WindowAudioCapture {
  track: MediaStreamTrack;
  stop: () => void;
}

const SAMPLE_RATE = 48000;
const CHANNELS = 2;

// Проигрывает PCM (48 кГц, 16 бит, stereo), который helper шлёт из main-процесса,
// и отдаёт его как обычную аудиодорожку MediaStream.
const PLAYER_SOURCE = `
class La2SpeakPcmPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunks = [];
    this.offset = 0;
    this.frames = 0;
    this.playing = false;
    this.rebufferFrames = Math.max(128, Math.round(sampleRate * 0.12));
    this.maxFrames = Math.round(sampleRate * 0.9);
    this.port.onmessage = (event) => {
      const data = event.data;
      if (!data) return;
      if (data === 'reset') {
        this.chunks = [];
        this.offset = 0;
        this.frames = 0;
        this.playing = false;
        return;
      }
      if (!(data instanceof Float32Array) || data.length < 2) return;
      const count = Math.floor(data.length / 2);
      this.chunks.push(data);
      this.frames += count;
      while (this.frames > this.maxFrames && this.chunks.length > 0) {
        const head = this.chunks[0];
        const remain = Math.floor((head.length - this.offset) / 2);
        const drop = this.frames - this.maxFrames;
        if (remain <= drop) {
          this.chunks.shift();
          this.offset = 0;
          this.frames -= remain;
        } else {
          this.offset += drop * 2;
          this.frames -= drop;
          break;
        }
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || !output[0]) return true;
    const left = output[0];
    const right = output[1] || output[0];
    if (!this.playing) {
      if (this.frames < this.rebufferFrames) {
        left.fill(0);
        if (right !== left) right.fill(0);
        return true;
      }
      this.playing = true;
    }
    let written = 0;
    while (written < left.length && this.chunks.length > 0) {
      const head = this.chunks[0];
      const remain = Math.floor((head.length - this.offset) / 2);
      if (remain <= 0) {
        this.chunks.shift();
        this.offset = 0;
        continue;
      }
      const take = Math.min(left.length - written, remain);
      for (let i = 0; i < take; i++) {
        const index = this.offset + i * 2;
        left[written + i] = head[index];
        right[written + i] = head[index + 1];
      }
      written += take;
      this.frames -= take;
      this.offset += take * 2;
      if (this.offset >= head.length) {
        this.chunks.shift();
        this.offset = 0;
      }
    }
    if (written < left.length) {
      for (let i = written; i < left.length; i++) {
        left[i] = 0;
        if (right !== left) right[i] = 0;
      }
      // Не хватило данных — снова накопим буфер, чтобы не было щелчков.
      this.playing = false;
    }
    return true;
  }
}
registerProcessor('la2speak-pcm-player', La2SpeakPcmPlayer);
`;

export async function captureWindowAudio(
  sourceId: string,
  onEnded?: (error?: string) => void,
): Promise<WindowAudioCapture> {
  if (
    !desktop?.isDesktop ||
    !desktop.startWindowAudio ||
    !desktop.onWindowAudioChunk ||
    !desktop.onWindowAudioEnded
  ) {
    throw new Error('Захват звука окна доступен только в приложении LA2Speak для Windows');
  }
  if (typeof AudioContext === 'undefined') {
    throw new Error('Звук недоступен в этом приложении');
  }

  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
  const destination = ctx.createMediaStreamDestination();
  let node: AudioWorkletNode | null = null;
  let chunkOff: (() => void) | null = null;
  let endedOff: (() => void) | null = null;
  let pendingBytes = new Uint8Array(0);
  let finished = false;

  const release = (notifyMain: boolean): void => {
    chunkOff?.();
    chunkOff = null;
    endedOff?.();
    endedOff = null;
    if (notifyMain) void desktop?.stopWindowAudio?.().catch(() => undefined);
    try {
      node?.port.postMessage('reset');
    } catch {
      /* порт уже закрыт */
    }
    try {
      node?.disconnect();
    } catch {
      /* ignore */
    }
    node = null;
    destination.stream.getTracks().forEach((track) => track.stop());
    if (ctx.state !== 'closed') void ctx.close().catch(() => undefined);
  };

  try {
    const moduleUrl = URL.createObjectURL(
      new Blob([PLAYER_SOURCE], { type: 'application/javascript' }),
    );
    try {
      await ctx.audioWorklet.addModule(moduleUrl);
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }
    node = new AudioWorkletNode(ctx, 'la2speak-pcm-player', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [CHANNELS],
    });
    node.connect(destination);
    // Тихое подключение к выходу нужно, чтобы граф гарантированно обрабатывался.
    const silent = ctx.createGain();
    silent.gain.value = 0;
    node.connect(silent);
    silent.connect(ctx.destination);
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);

    chunkOff = desktop.onWindowAudioChunk((value) => {
      if (finished) return;
      const incoming = value instanceof Uint8Array ? value : new Uint8Array(value);
      if (!incoming.byteLength) return;
      const merged = new Uint8Array(pendingBytes.length + incoming.byteLength);
      merged.set(pendingBytes, 0);
      merged.set(incoming, pendingBytes.length);
      const frames = Math.floor(merged.length / (CHANNELS * 2));
      const used = frames * CHANNELS * 2;
      if (frames > 0) {
        const view = new DataView(merged.buffer, merged.byteOffset, used);
        const samples = new Float32Array(frames * CHANNELS);
        for (let i = 0; i < samples.length; i += 1) {
          samples[i] = view.getInt16(i * 2, true) / 32768;
        }
        node?.port.postMessage(samples, [samples.buffer]);
      }
      pendingBytes = merged.slice(used);
    });

    endedOff = desktop.onWindowAudioEnded((info) => {
      if (finished) return;
      const error = info?.error;
      finished = true;
      release(false);
      onEnded?.(error);
    });

    const result = await desktop.startWindowAudio(sourceId);
    if (!result.ok) throw new Error(result.error ?? 'Не удалось захватить звук окна');

    const track = destination.stream.getAudioTracks()[0];
    if (!track) throw new Error('Не удалось создать аудиодорожку окна');

    return {
      track,
      stop: () => {
        if (finished) return;
        finished = true;
        release(true);
      },
    };
  } catch (error) {
    finished = true;
    release(true);
    throw error;
  }
}
