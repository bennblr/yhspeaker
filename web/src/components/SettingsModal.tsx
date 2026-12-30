import { useEffect, useRef, useState } from 'react';
import {
  AlignJustify,
  Bell,
  Check,
  LayoutList,
  Moon,
  Sun,
  ChevronDown,
  Headphones,
  Keyboard,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  Radio,
  Plus,
  RefreshCw,
  Server,
  Shield,
  SlidersHorizontal,
  ShieldCheck,
  Smartphone,
  UserRound,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import {
  MAX_DISPLAY_NAME,
  type OnlineUser,
  type WhisperReceiveMode,
} from '@tsds/shared';
import { Modal } from './Modal';
import { Avatar } from './Avatar';
import { MentionListsManager } from './MentionListsManager';
import { useApp } from '../lib/store';
import { updateSettings, updateNotificationPrefs, toast } from '../lib/actions';
import { api } from '../lib/api';
import {
  acceleratorFromEvent,
  acceleratorFromPointer,
  formatAccelerator,
  isMouseAccelerator,
  micLevelPercent,
  modifierCombination,
  modifierTokenFromEvent,
  sensitivityThreshold,
  type BroadcastKeys,
} from '../lib/settings';
import {
  applyMicGate,
  createMicAudioContext,
  createMicGateNode,
  createNoiseFilter,
  createNoiseSuppressorNode,
  type NoiseSuppressorNode,
} from '../lib/micGate';
import { useCan } from '../lib/roles';
import { desktop, type DesktopOverlayAnchor, type DesktopOverlayConfig } from '../lib/desktop';
import { disablePush, enablePush, getPushStatus, type PushStatus } from '../lib/push';
import { mobile } from '../lib/mobile';
import {
  currentServerUrl,
  forgetServer,
  listKnownServers,
  normalizeServerUrl,
  rememberServer,
  serverHost,
  type KnownServer,
} from '../lib/servers';
import { cn } from '../lib/utils';

function Toggle({
  checked,
  onChange,
  title,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div className={cn('flex items-center justify-between gap-4 py-2', disabled && 'opacity-50')}>
      <div className="min-w-0">
        <div className="text-sm text-slate-200">{title}</div>
        {description && <div className="mt-0.5 text-[11px] leading-relaxed text-muted">{description}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn('switch group shrink-0', checked && 'switch-on')}
      >
        <span className={cn('switch-knob', checked && 'switch-knob-on')} />
      </button>
    </div>
  );
}

function DeviceSelect({
  value,
  onChange,
  devices,
  defaultLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  devices: MediaDeviceInfo[];
  defaultLabel: string;
}) {
  return (
    <div className="relative">
      <select className="input appearance-none pr-9" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="default">{defaultLabel}</option>
        {devices.map((device, index) => (
          <option key={device.deviceId} value={device.deviceId}>
            {device.label || `Устройство ${index + 1}`}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
    </div>
  );
}

function WhisperUserPicker({
  candidates,
  selectedIds,
  onToggle,
  emptyText,
}: {
  candidates: OnlineUser[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  emptyText: string;
}) {
  const known = new Set(candidates.map((user) => user.id));
  const missing = selectedIds.filter((id) => !known.has(id));
  return (
    <div className="rounded-xl border border-line bg-panel">
      {candidates.length === 0 && missing.length === 0 ? (
        <p className="px-3 py-3 text-[11px] text-muted">{emptyText}</p>
      ) : (
        <div className="max-h-48 space-y-0.5 overflow-y-auto p-1.5">
          {candidates.map((user) => {
            const checked = selectedIds.includes(user.id);
            return (
              <button
                key={user.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => onToggle(user.id)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition',
                  checked ? 'bg-accent/10 text-slate-100' : 'text-slate-300 hover:bg-white/[0.04]',
                )}
              >
                <span
                  className={cn(
                    'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                    checked ? 'border-accent bg-accent text-white' : 'border-line bg-panel2',
                  )}
                >
                  {checked && <Check className="h-3 w-3" />}
                </span>
                <Avatar id={user.id} name={user.displayName} size="xs" />
                <span className="min-w-0 flex-1 truncate text-xs font-medium">
                  {user.displayName}
                </span>
                {user.channelId && <span className="shrink-0 text-[10px] text-ok">в голосе</span>}
              </button>
            );
          })}
          {missing.map((id) => (
            <button
              key={`missing:${id}`}
              type="button"
              role="checkbox"
              aria-checked
              onClick={() => onToggle(id)}
              title="Пользователь сейчас не в сети"
              className="flex w-full items-center gap-2 rounded-lg bg-accent/10 px-2 py-1.5 text-left text-slate-300 transition hover:bg-white/[0.04]"
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded border border-accent bg-accent text-white">
                <Check className="h-3 w-3" />
              </span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted">Не в сети</span>
              <span className="text-[10px] text-muted">убрать</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function HotkeyRecorder({
  value,
  onChange,
  warning,
  allowMouse = false,
  allowClear = true,
}: {
  value: string;
  onChange: (value: string) => void;
  warning: string | null;
  allowMouse?: boolean;
  allowClear?: boolean;
}) {
  const [recording, setRecording] = useState(false);
  const [recordingHint, setRecordingHint] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const onChangeRef = useRef(onChange);
  // Модификатор можно назначить и без второй клавиши: Ctrl, Shift, Ctrl+Shift.
  // Копим нажатые модификаторы и фиксируем сочетание, когда отпустят последний.
  const pressedModifiersRef = useRef<string[]>([]);
  const lastModifierComboRef = useRef<string | null>(null);

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    if (!recording) return;
    const down = (event: KeyboardEvent) => {
      const bare =
        !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
      if (event.key === 'Escape' && bare) {
        event.preventDefault();
        event.stopPropagation();
        setRecording(false);
        setRecordingHint(null);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const modifier = modifierTokenFromEvent(event);
      if (modifier) {
        pressedModifiersRef.current = [
          ...new Set([...pressedModifiersRef.current, modifier]),
        ];
        const combo = modifierCombination(pressedModifiersRef.current);
        lastModifierComboRef.current = combo;
        setRecordingHint(
          `Отпустите, чтобы назначить «${formatAccelerator(combo)}», или нажмите ещё клавишу для сочетания.`,
        );
        return;
      }
      pressedModifiersRef.current = [];
      lastModifierComboRef.current = null;
      const accelerator = acceleratorFromEvent(event);
      if (!accelerator) {
        setRecordingHint('Эта клавиша не поддерживается. Попробуйте другую.');
        return;
      }
      onChangeRef.current(accelerator);
      setRecording(false);
      setRecordingHint(null);
    };
    const up = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const modifier = modifierTokenFromEvent(event);
      if (!modifier) return;
      const pressed = pressedModifiersRef.current.filter((token) => token !== modifier);
      pressedModifiersRef.current = pressed;
      if (pressed.length > 0) return;
      const combo = lastModifierComboRef.current;
      lastModifierComboRef.current = null;
      if (!combo) return;
      onChangeRef.current(combo);
      setRecording(false);
      setRecordingHint(null);
    };
    const cancel = () => {
      pressedModifiersRef.current = [];
      lastModifierComboRef.current = null;
      setRecording(false);
      setRecordingHint(null);
    };
    const pointer = (event: PointerEvent) => {
      const inside =
        event.target instanceof Node && Boolean(buttonRef.current?.contains(event.target));
      if (allowMouse) {
        const accelerator = acceleratorFromPointer(event);
        if (accelerator) {
          event.preventDefault();
          event.stopPropagation();
          onChangeRef.current(accelerator);
          setRecording(false);
          setRecordingHint(null);
          return;
        }
      }
      if (!inside) cancel();
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('pointerdown', pointer, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointerdown', pointer, true);
      window.removeEventListener('blur', cancel);
    };
  }, [recording, allowMouse]);

  return (
    <div>
      <div className="flex items-center gap-2">
        <button
          ref={buttonRef}
          type="button"
          onClick={() => {
            setRecording((current) => !current);
            setRecordingHint(null);
          }}
          className={cn(
            'input flex min-h-[42px] flex-1 items-center justify-between gap-3 text-left',
            recording && 'border-accent/60 text-accent',
          )}
        >
          <span className={cn('truncate', !recording && !value && 'text-muted')}>
            {recording ? 'Нажмите клавишу, сочетание или кнопку мыши…' : formatAccelerator(value)}
          </span>
          <Keyboard
            className={cn('h-4 w-4 shrink-0', recording ? 'text-accent' : 'text-muted')}
          />
        </button>
        {allowClear && value && (
          <button
            type="button"
            className="btn-ghost h-[42px] px-2.5"
            title="Очистить"
            onClick={() => {
              setRecording(false);
              setRecordingHint(null);
              onChange('');
            }}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {recording && (
        <p className="mt-1 text-[11px] text-accent">
          {allowMouse
            ? 'Нажмите клавишу, сочетание или среднюю/боковую кнопку мыши. Esc — отмена.'
            : 'Нажмите нужную клавишу. Esc — отмена.'}
        </p>
      )}
      {recordingHint && <p className="mt-1 text-[11px] text-warn">{recordingHint}</p>}
      {warning && <p className="mt-1 text-[11px] text-warn">{warning}</p>}
    </div>
  );
}

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Mic;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-muted">
        <Icon className="h-3.5 w-3.5" />
        {title}
      </h3>
      <div className="rounded-xl border border-line bg-panel/60 p-4">{children}</div>
    </section>
  );
}

type SettingsGroupId = 'general' | 'voice' | 'broadcast' | 'notifications' | 'app';

const SETTINGS_GROUPS: {
  id: SettingsGroupId;
  label: string;
  description: string;
  icon: typeof Mic;
}[] = [
  {
    id: 'general',
    label: 'Основное',
    description: 'Внешний вид, профиль и серверы',
    icon: SlidersHorizontal,
  },
  {
    id: 'voice',
    label: 'Голос и звук',
    description: 'Микрофон, шёпот, звуки и динамики',
    icon: Mic,
  },
  {
    id: 'broadcast',
    label: 'Вещание',
    description: 'Горячие клавиши и приоритет',
    icon: Radio,
  },
  {
    id: 'notifications',
    label: 'Уведомления',
    description: 'Оповещения и списки участников',
    icon: Bell,
  },
  {
    id: 'app',
    label: 'Приложение',
    description: 'Мобильное приложение и оверлей',
    icon: Smartphone,
  },
];

const OVERLAY_ANCHORS: { id: DesktopOverlayAnchor; label: string }[] = [
  { id: 'top-left', label: 'Сверху слева' },
  { id: 'top-center', label: 'Сверху по центру' },
  { id: 'top-right', label: 'Сверху справа' },
  { id: 'middle-left', label: 'Слева по центру' },
  { id: 'middle-center', label: 'По центру' },
  { id: 'middle-right', label: 'Справа по центру' },
  { id: 'bottom-left', label: 'Снизу слева' },
  { id: 'bottom-center', label: 'Снизу по центру' },
  { id: 'bottom-right', label: 'Снизу справа' },
];

export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const settings = useApp((state) => state.settings);
  const token = useApp((state) => state.token);
  const me = useApp((state) => state.me);
  const users = useApp((state) => state.users);
  const notifications = useApp((state) => state.notifications);
  const broadcastGroups = useApp((state) => state.broadcastGroups);
  const voiceContext = useApp((state) => state.voiceContext);
  const canBroadcastRole = useCan('broadcast');
  const theme = useApp((state) => state.theme);
  const setTheme = useApp((state) => state.setTheme);
  const sidebarDensity = useApp((state) => state.sidebarDensity);
  const setSidebarDensity = useApp((state) => state.setSidebarDensity);
  const canBroadcast = voiceContext?.serverId ? voiceContext.canBroadcast : canBroadcastRole;
  const broadcastGroupsForKeys = voiceContext?.serverId ? voiceContext.groups : broadcastGroups;
  // Удержание для вещания появилось в клиенте 1.0.6; старые сборки умеют
  // только переключение, поэтому вариант просто недоступен.
  const broadcastPttSupported = !desktop || Boolean(desktop.onBroadcastState);
  const overlayConfigSupported = Boolean(desktop?.getOverlayConfig);
  const overlayEditSupported = Boolean(desktop?.setOverlayEditMode);
  const [overlayConfig, setOverlayConfig] = useState<DesktopOverlayConfig | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [testStream, setTestStream] = useState<MediaStream | null>(null);
  const [level, setLevel] = useState(0);
  const [testError, setTestError] = useState<string | null>(null);
  const [neuralSuppression, setNeuralSuppression] = useState<boolean | null>(null);
  const [neuralLoading, setNeuralLoading] = useState(false);
  const [monitor, setMonitor] = useState(false);
  const [testRetry, setTestRetry] = useState(0);
  const [nickname, setNickname] = useState('');
  const [nicknameBusy, setNicknameBusy] = useState(false);
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [serverList, setServerList] = useState<KnownServer[]>([]);
  const [serverInput, setServerInput] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [activeGroup, setActiveGroup] = useState<SettingsGroupId>('general');
  const modalBodyRef = useRef<HTMLDivElement>(null);
  const testStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const testGateRef = useRef<AudioWorkletNode | null>(null);
  const testSuppressorRef = useRef<NoiseSuppressorNode | null>(null);
  const testGainRef = useRef<GainNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const monitorRef = useRef<HTMLAudioElement>(null);
  const inputDevices = devices.filter((device) => device.kind === 'audioinput');
  const outputDevices = devices.filter((device) => device.kind === 'audiooutput');
  const availableGroups = SETTINGS_GROUPS.filter((group) => {
    if (group.id === 'broadcast') return canBroadcast;
    if (group.id === 'app') return Boolean(mobile) || overlayConfigSupported;
    return true;
  });
  const availableGroupIds = availableGroups.map((group) => group.id).join(',');

  useEffect(() => {
    if (!open) return;
    setActiveGroup('general');
  }, [open]);

  useEffect(() => {
    if (!availableGroups.some((group) => group.id === activeGroup)) {
      setActiveGroup('general');
    }
  }, [availableGroupIds, activeGroup]);

  function selectGroup(group: SettingsGroupId): void {
    setActiveGroup(group);
    requestAnimationFrame(() => modalBodyRef.current?.scrollTo({ top: 0 }));
  }

  useEffect(() => {
    if (!open || desktop) return undefined;
    let cancelled = false;
    setPushStatus(null);
    void getPushStatus()
      .then((status) => {
        if (!cancelled) setPushStatus(status);
      })
      .catch(() => {
        if (!cancelled) {
          setPushStatus({
            kind: 'unsupported',
            enabled: false,
            hint: 'Не удалось проверить поддержку уведомлений в этом браузере.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const togglePushNotifications = async (value: boolean) => {
    if (!token || pushBusy) return;
    setPushBusy(true);
    try {
      const next = value ? await enablePush(token) : await disablePush(token);
      setPushStatus(next);
      toast(
        value ? 'ok' : 'info',
        value ? 'Уведомления о сообщениях и упоминаниях включены' : 'Уведомления отключены',
      );
    } catch (error) {
      toast(
        'error',
        error instanceof Error ? error.message : 'Не удалось настроить уведомления',
      );
      await getPushStatus()
        .then(setPushStatus)
        .catch(() => undefined);
    } finally {
      setPushBusy(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              deviceId:
                settings.inputDeviceId !== 'default'
                  ? { exact: settings.inputDeviceId }
                  : undefined,
              echoCancellation: settings.echoCancellation,
              noiseSuppression: false,
              autoGainControl: settings.autoGainControl,
              channelCount: 1,
            },
            video: false,
          });
          if (cancelled) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }
          testStreamRef.current?.getTracks().forEach((track) => track.stop());
          testStreamRef.current = stream;

          const ctx: AudioContext = createMicAudioContext();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          source.connect(analyser);

          const gate = await createMicGateNode(ctx);
          if (settings.noiseSuppression) setNeuralLoading(true);
          const suppressor = settings.noiseSuppression
            ? await createNoiseSuppressorNode(ctx)
            : null;
          if (!cancelled) setNeuralLoading(false);
          if (cancelled) {
            suppressor?.destroy();
            stream.getTracks().forEach((track) => track.stop());
            void ctx.close().catch(() => undefined);
            return;
          }

          const gain = ctx.createGain();
          gain.gain.value = settings.inputGain;
          const destination = ctx.createMediaStreamDestination();
          let head: AudioNode = source;
          if (settings.noiseSuppression) {
            const filter = createNoiseFilter(ctx);
            source.connect(filter);
            head = filter;
            if (suppressor) {
              head.connect(suppressor.node);
              head = suppressor.node;
            }
          }
          if (gate) {
            head.connect(gate);
            gate.connect(gain);
          } else {
            head.connect(gain);
          }
          gain.connect(destination);
          applyMicGate(gate, settings.micSensitivity, settings.mode === 'voice');

          audioCtxRef.current = ctx;
          testGateRef.current = gate;
          testSuppressorRef.current = suppressor;
          testGainRef.current = gain;
          setNeuralSuppression(settings.noiseSuppression ? Boolean(suppressor) : null);
          if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);

          setTestStream(destination.stream);
          setTestError(null);

          const data = new Uint8Array(analyser.fftSize);
          let lastUpdate = 0;
          const tick = (time: number) => {
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i += 1) {
              const value = (data[i] - 128) / 128;
              sum += value * value;
            }
            if (time - lastUpdate > 70) {
              setLevel(Math.sqrt(sum / data.length));
              lastUpdate = time;
            }
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);

          const list = await navigator.mediaDevices.enumerateDevices();
          if (!cancelled) setDevices(list);
        } catch (error) {
          if (!cancelled) {
            const name = error instanceof DOMException ? error.name : '';
            setTestError(
              name === 'NotAllowedError'
                ? 'Доступ к микрофону запрещён. Разрешите его в браузере.'
                : !navigator.mediaDevices?.getUserMedia
                  ? 'Для теста микрофона нужен HTTPS или localhost.'
                  : 'Не удалось открыть микрофон для теста.',
            );
            try {
              setDevices(await navigator.mediaDevices.enumerateDevices());
            } catch {
              /* ignore */
            }
          }
        }
      })();
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      testStreamRef.current?.getTracks().forEach((track) => track.stop());
      testStreamRef.current = null;
      testGateRef.current = null;
      testSuppressorRef.current?.destroy();
      testSuppressorRef.current = null;
      testGainRef.current = null;
      void audioCtxRef.current?.close().catch(() => undefined);
      audioCtxRef.current = null;
      setTestStream(null);
      setLevel(0);
      setTestError(null);
      setNeuralSuppression(null);
      setNeuralLoading(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    settings.inputDeviceId,
    settings.echoCancellation,
    settings.noiseSuppression,
    settings.autoGainControl,
    testRetry,
  ]);

  useEffect(() => {
    if (testGainRef.current) testGainRef.current.gain.value = settings.inputGain;
    applyMicGate(testGateRef.current, settings.micSensitivity, settings.mode === 'voice');
  }, [settings.inputGain, settings.micSensitivity, settings.mode]);

  useEffect(() => {
    const element = monitorRef.current;
    if (!element) return;
    element.srcObject = monitor ? testStream : null;
    if (monitor && testStream) {
      element.volume = Math.max(0, Math.min(1, settings.outputVolume));
      void element.play().catch(() => undefined);
      const withSink = element as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (typeof withSink.setSinkId === 'function') {
        void withSink
          .setSinkId(settings.outputDeviceId === 'default' ? '' : settings.outputDeviceId)
          .catch(() => undefined);
      }
    }
  }, [monitor, testStream, settings.outputVolume, settings.outputDeviceId]);

  useEffect(() => {
    if (!open) return;
    setNickname(me?.displayName ?? '');
    setNicknameError(null);
    setNicknameBusy(false);
  }, [open, me?.displayName]);

  useEffect(() => {
    if (!open) return;
    setServerList(listKnownServers());
    setServerInput('');
    setServerError(null);
    setSwitchingTo(null);
  }, [open]);

  useEffect(() => {
    if (!open || !overlayConfigSupported) return;
    let cancelled = false;
    void desktop
      ?.getOverlayConfig?.()
      .then((value) => {
        if (!cancelled) setOverlayConfig(value);
      })
      .catch(() => undefined);
    const off = desktop?.onOverlayConfig?.((value) => setOverlayConfig(value));
    return () => {
      cancelled = true;
      off?.();
    };
  }, [open, overlayConfigSupported]);

  // Закрыли настройки во время перетаскивания — оверлей не должен остаться
  // перехватывающим мышь поверх других окон.
  useEffect(() => {
    if (open || !overlayConfig?.editing || !desktop?.setOverlayEditMode) return;
    void desktop
      .setOverlayEditMode(false)
      .then((value) => setOverlayConfig(value))
      .catch(() => undefined);
  }, [open, overlayConfig?.editing]);

  async function saveOverlayConfig(patch: Partial<DesktopOverlayConfig>): Promise<void> {
    if (!overlayConfig || !desktop?.setOverlayConfig) return;
    setOverlayConfig({ ...overlayConfig, ...patch });
    try {
      setOverlayConfig(await desktop.setOverlayConfig(patch));
    } catch {
      toast('error', 'Не удалось применить настройки оверлея');
    }
  }

  async function toggleOverlayEditing(): Promise<void> {
    if (!desktop?.setOverlayEditMode) return;
    try {
      setOverlayConfig(await desktop.setOverlayEditMode(!overlayConfig?.editing));
    } catch {
      toast('error', 'Не удалось включить перемещение оверлея');
    }
  }

  function refreshServers(): void {
    setServerList(listKnownServers());
  }

  function openServer(url: string): void {
    if (switchingTo) return;
    if (url === currentServerUrl()) {
      setServerError('Вы уже на этом сервере.');
      return;
    }
    setServerError(null);
    rememberServer(url);
    if (desktop) {
      setSwitchingTo(url);
      void desktop
        .switchServer(url)
        .then((result) => {
          setSwitchingTo(null);
          if (!result.ok) setServerError(result.error ?? 'Не удалось переключиться на сервер.');
        })
        .catch(() => {
          setSwitchingTo(null);
          setServerError('Не удалось переключиться на сервер.');
        });
      return;
    }
    window.location.assign(url);
  }

  function addServer(): void {
    const url = normalizeServerUrl(serverInput);
    if (!url) {
      setServerError('Введите адрес, например chat.la2speak.com');
      return;
    }
    rememberServer(url);
    setServerInput('');
    setServerError(null);
    refreshServers();
  }

  function removeServer(url: string): void {
    forgetServer(url);
    refreshServers();
  }

  async function saveNickname(): Promise<void> {
    if (!token || !me || nicknameBusy) return;
    const value = nickname.trim();
    if (value.length < 2) {
      setNicknameError('Ник: минимум 2 символа');
      return;
    }
    if (value === me.displayName) return;
    setNicknameBusy(true);
    try {
      const result = await api.updateProfile(token, value);
      useApp.setState((state) => ({
        me: state.me ? { ...state.me, displayName: result.account.displayName } : null,
        users: state.users.map((user) =>
          user.id === state.me?.id
            ? { ...user, displayName: result.account.displayName }
            : user,
        ),
      }));
      setNicknameError(null);
      toast('ok', 'Ник обновлён');
    } catch (error) {
      setNicknameError(error instanceof Error ? error.message : 'Не удалось изменить ник');
    } finally {
      setNicknameBusy(false);
    }
  }

  const keyAction =
    settings.mode === 'ptt'
      ? 'Кнопку нужно удерживать — передача идёт, пока она нажата.'
      : settings.mode === 'toggle'
        ? 'Нажатие включает микрофон, повторное нажатие выключает.'
        : 'Кнопка не используется: микрофон передаёт, когда вы говорите.';
  const globalHint = desktop
    ? 'В приложении для Windows клавиша или кнопка мыши срабатывают глобально — даже когда окно свёрнуто или запущена игра. Зажатые в игре Shift или Ctrl не мешают.'
    : 'В браузере клавиша работает, когда вкладка активна. Глобально клавиша и кнопки мыши работают в приложении для Windows.';
  const keyHint = `${keyAction} ${globalHint}`;

  const threshold = sensitivityThreshold(settings.micSensitivity);
  const thresholdPercent = Math.min(99, Math.max(1, micLevelPercent(threshold)));
  const levelPercent = micLevelPercent(level);
  const gateOpen = settings.mode === 'voice' ? level >= threshold : true;
  const gateApplies = settings.mode === 'voice';

  type KeyTarget = {
    id: string;
    owner: 'broadcast' | 'priority';
    name: string;
    value: string;
  };

  const broadcastTargets: KeyTarget[] = [
    { id: 'all', owner: 'broadcast', name: 'Все каналы', value: settings.broadcastKeys.all },
    ...broadcastGroupsForKeys.map((group) => ({
      id: group.id,
      owner: 'broadcast' as const,
      name: group.name,
      value: settings.broadcastKeys.groups[group.id] ?? '',
    })),
  ];
  const priorityTargets: KeyTarget[] = [
    { id: 'all', owner: 'priority', name: 'Все каналы', value: settings.priorityKeys.all },
    ...broadcastGroupsForKeys.map((group) => ({
      id: group.id,
      owner: 'priority' as const,
      name: group.name,
      value: settings.priorityKeys.groups[group.id] ?? '',
    })),
  ];
  const keyTargets = [...broadcastTargets, ...priorityTargets];

  const whisperCandidates = (() => {
    const byId = new Map<string, OnlineUser>();
    for (const user of users) {
      if (me && user.id === me.id) continue;
      const existing = byId.get(user.id);
      if (!existing || (!existing.channelId && user.channelId)) byId.set(user.id, user);
    }
    return [...byId.values()].sort((a, b) => a.displayName.localeCompare(b.displayName, 'ru'));
  })();

  const toggleWhisperTarget = (id: string): void => {
    const current = settings.whisperTargetIds;
    updateSettings({
      whisperTargetIds: current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id],
    });
  };

  const toggleWhisperAllowed = (id: string): void => {
    const current = settings.whisperAllowedIds;
    updateSettings({
      whisperAllowedIds: current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id],
    });
  };

  function withoutAccelerator(keys: BroadcastKeys, accelerator: string): BroadcastKeys {
    if (!accelerator) return keys;
    const groups = { ...keys.groups };
    for (const [id, value] of Object.entries(groups)) {
      if (value === accelerator) delete groups[id];
    }
    return { all: keys.all === accelerator ? '' : keys.all, groups };
  }

  function setMicKey(accelerator: string): void {
    if (accelerator && accelerator === settings.whisperKey) {
      toast('error', 'Эта клавиша назначена шёпоту — выберите другую');
      return;
    }
    updateSettings({ pttKey: accelerator });
  }

  function setWhisperKey(accelerator: string): void {
    if (accelerator && accelerator === settings.pttKey) {
      toast('error', 'Эта клавиша назначена микрофону — выберите другую');
      return;
    }
    updateSettings({
      whisperKey: accelerator,
      broadcastKeys: accelerator
        ? withoutAccelerator(settings.broadcastKeys, accelerator)
        : settings.broadcastKeys,
      priorityKeys: accelerator
        ? withoutAccelerator(settings.priorityKeys, accelerator)
        : settings.priorityKeys,
    });
  }

  function setWhisperReceiveMode(mode: WhisperReceiveMode): void {
    updateSettings({ whisperReceiveMode: mode });
  }

  // Одна клавиша управляет одной целью. Занятую клавишу забираем у прежней
  // цели, иначе второе назначение молча проигрывало бы первому.
  function setBroadcastKey(target: KeyTarget, accelerator: string): void {
    const priority = target.owner === 'priority';
    if (accelerator && accelerator === settings.pttKey) {
      toast('error', 'Эта клавиша назначена микрофону — выберите другую');
      return;
    }
    if (accelerator && accelerator === settings.whisperKey) {
      toast('error', 'Эта клавиша назначена шёпоту — выберите другую');
      return;
    }
    const release = (keys: BroadcastKeys, owner: 'broadcast' | 'priority'): BroadcastKeys => {
      if (!accelerator) return keys;
      const all =
        keys.all === accelerator && !(owner === target.owner && target.id === 'all')
          ? ''
          : keys.all;
      const groups = { ...keys.groups };
      for (const [id, value] of Object.entries(groups)) {
        if (value === accelerator && !(owner === target.owner && id === target.id)) {
          delete groups[id];
        }
      }
      return { all, groups };
    };
    const assign = (keys: BroadcastKeys): BroadcastKeys => {
      if (target.id === 'all') return { ...keys, all: accelerator };
      const groups = { ...keys.groups };
      if (accelerator) groups[target.id] = accelerator;
      else delete groups[target.id];
      return { ...keys, groups };
    };
    const nextBroadcast = release(settings.broadcastKeys, 'broadcast');
    const nextPriority = release(settings.priorityKeys, 'priority');
    updateSettings(
      priority
        ? { broadcastKeys: nextBroadcast, priorityKeys: assign(nextPriority) }
        : { broadcastKeys: assign(nextBroadcast), priorityKeys: nextPriority },
    );
  }

  const hotkeyWarning = (target: KeyTarget): string | null => {
    const value = target.value;
    if (!value) return null;
    if (value === settings.pttKey) {
      return 'Клавиша занята клавишей микрофона — выберите другую.';
    }
    if (settings.whisperKey && value === settings.whisperKey) {
      return 'Клавиша занята шёпотом — выберите другую.';
    }
    const taken = keyTargets.some(
      (item) =>
        item.value === value && !(item.owner === target.owner && item.id === target.id),
    );
    if (taken) {
      return 'Клавиша занята другой целью — при назначении она перейдёт сюда.';
    }
    if (desktop && !value.includes('+') && !isMouseAccelerator(value)) {
      return 'Одиночная клавиша будет срабатывать в любой программе, в том числе при вводе текста и в играх. Надёжнее добавить Ctrl, Alt или Shift.';
    }
    return null;
  };

  const whisperKeyWarning = (() => {
    const value = settings.whisperKey;
    if (!value) return null;
    if (value === settings.pttKey) {
      return 'Клавиша занята клавишей микрофона — выберите другую.';
    }
    if (keyTargets.some((item) => item.value === value)) {
      return 'Клавиша занята вещанием — при назначении она перейдёт шёпоту.';
    }
    if (desktop && !value.includes('+') && !isMouseAccelerator(value)) {
      return 'Одиночная клавиша будет срабатывать в любой программе, в том числе при вводе текста и в играх. Надёжнее добавить Ctrl, Alt или Shift.';
    }
    return null;
  })();

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Настройки"
      subtitle="Изменения сохраняются и применяются автоматически"
      width="max-w-4xl"
      bodyRef={modalBodyRef}
      footer={
        <div className="flex justify-end">
          <button className="btn-primary px-5" onClick={onClose}>
            Готово
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <nav
          aria-label="Разделы настроек"
          className="flex gap-1.5 overflow-x-auto pb-1 sm:sticky sm:top-0 sm:w-52 sm:shrink-0 sm:flex-col sm:overflow-visible sm:pb-0"
        >
          {availableGroups.map((group) => {
            const Icon = group.icon;
            const active = activeGroup === group.id;
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => selectGroup(group.id)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-left transition sm:w-full',
                  active
                    ? 'border-accent/40 bg-accent/15 text-slate-100'
                    : 'border-transparent text-muted hover:bg-panel3 hover:text-slate-200',
                )}
              >
                <Icon
                  className={cn('h-4 w-4 shrink-0', active ? 'text-accent' : 'text-muted')}
                />
                <span className="min-w-0">
                  <span className="block text-xs font-medium">{group.label}</span>
                  <span className="hidden text-[10px] leading-snug text-muted sm:block">
                    {group.description}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 flex-1 space-y-6">
        {activeGroup === 'general' && (
          <Section icon={theme === 'dark' ? Moon : Sun} title="Внешний вид">
          <div className="space-y-4">
            <div>
              <span className="label">Тема приложения</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left transition',
                    theme === 'dark'
                      ? 'border-accent/60 bg-accent/15 text-slate-100'
                      : 'border-line bg-panel/40 text-muted hover:bg-panel3 hover:text-slate-200',
                  )}
                  aria-pressed={theme === 'dark'}
                >
                  <Moon className="h-4 w-4 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium">Тёмная</span>
                    <span className="block text-[10px] opacity-70">По умолчанию</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('light')}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left transition',
                    theme === 'light'
                      ? 'border-accent/60 bg-accent/15 text-slate-100'
                      : 'border-line bg-panel/40 text-muted hover:bg-panel3 hover:text-slate-200',
                  )}
                  aria-pressed={theme === 'light'}
                >
                  <Sun className="h-4 w-4 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium">Светлая</span>
                    <span className="block text-[10px] opacity-70">Дневной режим</span>
                  </span>
                </button>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                Цветовая схема применяется сразу и запоминается на этом устройстве.
              </p>
            </div>
            <div>
              <span className="label">Плотность сайдбара</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSidebarDensity('comfortable')}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition',
                    sidebarDensity === 'comfortable'
                      ? 'border-accent/60 bg-accent/15 text-slate-100'
                      : 'border-line bg-panel/40 text-muted hover:bg-panel3 hover:text-slate-200',
                  )}
                  aria-pressed={sidebarDensity === 'comfortable'}
                >
                  <LayoutList className="h-4 w-4 shrink-0" />
                  <span className="text-xs font-medium">Стандартная</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarDensity('compact')}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition',
                    sidebarDensity === 'compact'
                      ? 'border-accent/60 bg-accent/15 text-slate-100'
                      : 'border-line bg-panel/40 text-muted hover:bg-panel3 hover:text-slate-200',
                  )}
                  aria-pressed={sidebarDensity === 'compact'}
                >
                  <AlignJustify className="h-4 w-4 shrink-0" />
                  <span className="text-xs font-medium">Компактная</span>
                </button>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                Плотность, избранное, разделы и порядок каналов синхронизируются с вашим аккаунтом.
              </p>
            </div>
          </div>
        </Section>
        )}

        {activeGroup === 'general' && me && !me.isGuest && (
          <Section icon={UserRound} title="Профиль">
            <div className="space-y-4">
              <div className="flex items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2.5">
                <Avatar id={me.id} name={me.displayName} size="sm" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-slate-100">
                      {me.displayName}
                    </span>
                    {me.role === 'admin' && (
                      <Shield className="h-3.5 w-3.5 shrink-0 text-accent" aria-label="Администратор" />
                    )}
                    {me.role === 'moderator' && (
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-ok" aria-label="Модератор" />
                    )}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-muted">
                    {me.role === 'admin'
                      ? 'администратор'
                      : me.role === 'moderator'
                        ? 'модератор'
                        : me.role === 'guest'
                          ? 'гость'
                          : 'пользователь'}
                  </div>
                </div>
              </div>
              <div>
                <label className="label">Никнейм</label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    className="input flex-1"
                    value={nickname}
                    onChange={(event) => {
                      setNickname(event.target.value);
                      setNicknameError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void saveNickname();
                    }}
                    placeholder="Ваш ник"
                    maxLength={MAX_DISPLAY_NAME}
                  />
                  <button
                    className="btn-primary h-[42px] px-4"
                    disabled={nicknameBusy || nickname.trim().length < 2 || nickname.trim() === me.displayName}
                    onClick={() => void saveNickname()}
                  >
                    {nicknameBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4" />
                    )}
                    Сохранить
                  </button>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                  Ник видят все участники. Значок рядом с именем показывает вашу базовую роль:
                  администратор, модератор или пользователь.
                </p>
                {nicknameError && <p className="mt-1 text-[11px] text-danger">{nicknameError}</p>}
              </div>
            </div>
          </Section>
        )}

        {activeGroup === 'general' && (
          <Section icon={Server} title="Серверы">
          <div className="space-y-3">
            <p className="text-[11px] leading-relaxed text-muted">
              Все серверы, на которых вы уже были. Вход на каждом сохраняется отдельно — вернувшись,
              вы останетесь авторизованы.
              {desktop
                ? ' В приложении список также доступен в шапке окна кнопкой «Сервер».'
                : ' Этот список хранится в браузере; на другом устройстве войдите на сервер один раз — аккаунт общий.'}
            </p>

            {serverList.length > 0 && (
              <div className="space-y-1.5">
                {serverList.map((server) => (
                  <div
                    key={server.url}
                    className={cn(
                      'flex items-center gap-2.5 rounded-lg border px-3 py-2',
                      server.current ? 'border-ok/30 bg-ok/5' : 'border-line bg-panel',
                    )}
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        server.current ? 'bg-ok' : 'bg-accent/70',
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm text-slate-200">
                        {server.name || serverHost(server.url)}
                      </div>
                      {server.name && (
                        <div className="truncate text-[10px] text-muted">
                          {serverHost(server.url)}
                        </div>
                      )}
                    </div>
                    {server.current ? (
                      <span className="flex shrink-0 items-center gap-1 text-[10px] uppercase tracking-wider text-ok">
                        <Check className="h-3 w-3" />
                        текущий
                      </span>
                    ) : (
                      <>
                        <button
                          className="btn-ghost h-7 shrink-0 px-2.5 text-xs"
                          disabled={Boolean(switchingTo)}
                          onClick={() => openServer(server.url)}
                        >
                          {switchingTo === server.url ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : null}
                          Открыть
                        </button>
                        <button
                          className="icon-btn h-7 w-7 shrink-0 text-muted hover:text-danger"
                          title="Убрать из списка"
                          onClick={() => removeServer(server.url)}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                className="input flex-1"
                value={serverInput}
                onChange={(event) => {
                  setServerInput(event.target.value);
                  setServerError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') addServer();
                }}
                placeholder="chat.la2speak.com"
                spellCheck={false}
              />
              <button className="btn-ghost h-[42px] shrink-0 px-3" onClick={addServer}>
                <Plus className="h-4 w-4" />
                Добавить
              </button>
            </div>
            {serverError && <p className="text-[11px] text-danger">{serverError}</p>}
          </div>
        </Section>
        )}

        {activeGroup === 'voice' && (
          <Section icon={Mic} title="Микрофон">
          <div className="space-y-4">
            <div>
              <label className="label">Устройство ввода</label>
              <DeviceSelect
                value={settings.inputDeviceId}
                onChange={(value) => updateSettings({ inputDeviceId: value })}
                devices={inputDevices}
                defaultLabel="Системный микрофон по умолчанию"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">Режим передачи</label>
                <div className="relative">
                  <select
                    className="input appearance-none pr-9"
                    value={settings.mode}
                    onChange={(event) => {
                      const value = event.target.value;
                      updateSettings({
                        mode: value === 'ptt' ? 'ptt' : value === 'toggle' ? 'toggle' : 'voice',
                      });
                    }}
                  >
                    <option value="voice">Активация голосом</option>
                    <option value="toggle">Активация по кнопке (вкл/выкл)</option>
                    <option value="ptt">Push-to-talk (удерживать)</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                </div>
              </div>
              <div>
                <label className="label">Усиление микрофона</label>
                <div className="flex items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2.5">
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={settings.inputGain}
                    onChange={(event) => updateSettings({ inputGain: Number(event.target.value) })}
                    className="flex-1"
                  />
                  <span className="w-10 text-right text-xs font-medium text-slate-300">
                    {Math.round(settings.inputGain * 100)}%
                  </span>
                </div>
              </div>
            </div>

            <div className="divide-y divide-line rounded-lg border border-line bg-panel px-3">
              <Toggle
                checked={settings.echoCancellation}
                onChange={(value) => updateSettings({ echoCancellation: value })}
                title="Эхоподавление"
                description="Убирает эхо от колонок. Рекомендуется держать включённым."
              />
              <Toggle
                checked={settings.noiseSuppression}
                onChange={(value) => updateSettings({ noiseSuppression: value })}
                title="Шумоподавление"
                description="DeepFilterNet3 убирает кашель, клавиатуру, вентилятор и улицу."
              />
              <Toggle
                checked={settings.autoGainControl}
                onChange={(value) => updateSettings({ autoGainControl: value })}
                title="Автоматическая громкость"
                description="Выравнивает уровень голоса ближе к микрофону и дальше от него."
              />
            </div>

            <div className="rounded-lg border border-line bg-panel px-3 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm text-slate-200">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ok/60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-ok" />
                  </span>
                  Проверка микрофона
                </div>
                <button
                  type="button"
                  className="icon-btn h-7 w-7"
                  onClick={() => setTestRetry((value) => value + 1)}
                  title="Перезапустить тест"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="relative mt-3 h-2 rounded-full bg-panel3">
                <div className="h-full overflow-hidden rounded-full">
                  <div
                    className={cn(
                      'h-full rounded-full transition-[width] duration-75',
                      gateOpen
                        ? 'bg-gradient-to-r from-ok via-[#7ce3b6] to-accent'
                        : 'bg-muted/60',
                    )}
                    style={{ width: `${levelPercent}%` }}
                  />
                </div>
                {gateApplies && (
                  <span
                    className="absolute -top-0.5 h-3 w-0.5 -translate-x-1/2 rounded-full bg-warn"
                    style={{ left: `${thresholdPercent}%` }}
                    title="Порог чувствительности"
                  />
                )}
              </div>
              {testError ? (
                <p className="mt-2 text-[11px] text-danger">{testError}</p>
              ) : (
                <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px]">
                  <span
                    className={cn(
                      'inline-block h-1.5 w-1.5 rounded-full',
                      gateOpen ? 'bg-ok' : 'bg-muted',
                    )}
                  />
                  <span className={gateOpen ? 'text-ok' : 'text-muted'}>
                    {settings.mode === 'ptt'
                      ? 'Push-to-talk: передача, пока клавиша зажата'
                      : settings.mode === 'toggle'
                        ? 'По кнопке: клавиша включает и выключает микрофон'
                        : gateOpen
                          ? 'Голос проходит'
                          : 'Тише порога — микрофон не передаёт'}
                  </span>
                  {gateApplies && <span className="text-muted">· оранжевая риска — порог</span>}
                </p>
              )}
              <div className="mt-3">
                <div className="flex items-center justify-between gap-3">
                  <label
                    className="text-[11px] font-medium text-slate-300"
                    htmlFor="mic-sensitivity"
                  >
                    Чувствительность микрофона
                  </label>
                  <span className="text-[11px] font-semibold text-slate-200">
                    {Math.round(settings.micSensitivity)}%
                  </span>
                </div>
                <input
                  id="mic-sensitivity"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={settings.micSensitivity}
                  onChange={(event) =>
                    updateSettings({ micSensitivity: Number(event.target.value) })
                  }
                  className="mt-2 w-full"
                />
                <p className="mt-1 text-[10px] leading-relaxed text-muted">
                  Правее — микрофон реагирует на более тихий голос. Порог работает в режиме
                  активации голосом: звук ниже порога не передаётся. В режимах по кнопке и
                  push-to-talk порог не применяется.
                </p>
              </div>

              {settings.noiseSuppression && neuralLoading && (
                <p className="mt-2 rounded-lg border border-line bg-panel2 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
                  Загружаем модель шумоподавления DeepFilterNet3 (около 23 МБ, один раз на
                  устройство)…
                </p>
              )}

              {settings.noiseSuppression && !neuralLoading && neuralSuppression !== null && (
                <p
                  className={cn(
                    'mt-2 rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed',
                    neuralSuppression
                      ? 'border-ok/20 bg-ok/5 text-ok'
                      : 'border-warn/20 bg-warn/5 text-warn',
                  )}
                >
                  {neuralSuppression
                    ? 'DeepFilterNet3 активен: кашель, клавиатура и посторонний фон не передаются.'
                    : 'Модель шумоподавления не загрузилась — работают фильтр низких частот и порог чувствительности.'}
                </p>
              )}

              <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={monitor}
                  onChange={(event) => setMonitor(event.target.checked)}
                  className="h-3.5 w-3.5 accent-[#6c7cff]"
                />
                <Headphones className="h-3.5 w-3.5" />
                Слышать себя (используйте наушники)
              </label>
              <audio ref={monitorRef} className="hidden" />
            </div>
          </div>
        </Section>
        )}

        {activeGroup === 'voice' && (
          <Section icon={Keyboard} title="Клавиша микрофона">
          <div className="space-y-3">
            <div>
              <label className="label">Клавиша или кнопка мыши</label>
              <HotkeyRecorder
                value={settings.pttKey}
                onChange={setMicKey}
                warning={null}
                allowMouse
                allowClear={false}
              />
            </div>
            <p className="text-[11px] leading-relaxed text-muted">{keyHint}</p>
            {desktop && settings.mode !== 'voice' && (
              <p className="text-[11px] leading-relaxed text-muted">
                Если игра запущена от имени администратора, запустите LA2Speak тоже от
                администратора: Windows не передаёт нажатия между окнами с разными правами.
              </p>
            )}
            {desktop && (
              <p className="text-[11px] leading-relaxed text-muted">
                Состояние микрофона видно на иконке в системном трее: серая — не в канале,
                зелёная — передаёт, красная с чертой — выключен. Щелчок по иконке открывает
                приложение, в меню иконки можно переключить микрофон.
              </p>
            )}
          </div>
        </Section>
        )}

        {activeGroup === 'voice' && (
          <Section icon={Users} title="Шёпот">
          <div className="space-y-4">
            <p className="text-[11px] leading-relaxed text-muted">
              Шёпот слышат только выбранные участники. Остальные в канале и слушатели вещания
              его не слышат. Получатель тоже может ограничить, от кого принимать шёпот.
            </p>
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="label mb-0">Кому шептать</label>
                <span className="text-[10px] text-muted">
                  Выбрано: {settings.whisperTargetIds.length}
                </span>
              </div>
              <WhisperUserPicker
                candidates={whisperCandidates}
                selectedIds={settings.whisperTargetIds}
                onToggle={toggleWhisperTarget}
                emptyText="Других участников пока нет."
              />
            </div>
            <div className="space-y-2">
              <div>
                <label className="label">Клавиша шёпота</label>
                <HotkeyRecorder
                  value={settings.whisperKey}
                  onChange={setWhisperKey}
                  warning={whisperKeyWarning}
                  allowMouse
                />
              </div>
              <div>
                <label className="label">Режим шёпота</label>
                <div className="relative">
                  <select
                    className="input appearance-none pr-9"
                    value={settings.whisperMode}
                    onChange={(event) =>
                      updateSettings({
                        whisperMode: event.target.value === 'toggle' ? 'toggle' : 'ptt',
                      })
                    }
                  >
                    <option value="ptt">Удержание (push-to-talk)</option>
                    <option value="toggle">Переключение (нажал — включил или выключил)</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                </div>
              </div>
              <p className="text-[11px] leading-relaxed text-muted">
                {settings.whisperMode === 'ptt'
                  ? 'Шёпот идёт, пока удерживается назначенная клавиша или кнопка мыши.'
                  : 'Нажатие включает шёпот, повторное нажатие выключает.'}{' '}
                {desktop
                  ? 'В приложении для Windows клавиша работает глобально, даже когда окно свёрнуто.'
                  : 'В браузере клавиша работает, когда вкладка активна; глобально — в приложении для Windows.'}{' '}
                Кнопка «Шёпот» в голосовом канале тоже включает и выключает его.
              </p>
              {settings.whisperTargetIds.length === 0 && (
                <p className="text-[11px] leading-relaxed text-warn">
                  Сначала выберите хотя бы одного получателя.
                </p>
              )}
              {!settings.whisperKey && (
                <p className="text-[11px] leading-relaxed text-warn">
                  Клавиша шёпота не назначена — можно пользоваться кнопкой в канале.
                </p>
              )}
            </div>
            <div className="border-t border-line pt-3">
              <div>
                <label className="label">Кто может шептать вам</label>
                <div className="relative">
                  <select
                    className="input appearance-none pr-9"
                    value={settings.whisperReceiveMode}
                    onChange={(event) =>
                      setWhisperReceiveMode(event.target.value as WhisperReceiveMode)
                    }
                  >
                    <option value="all">От всех</option>
                    <option value="selected">Только от выбранных</option>
                    <option value="none">Ни от кого</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                </div>
              </div>
              {settings.whisperReceiveMode === 'selected' && (
                <div className="mt-2">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-300">Разрешённые отправители</span>
                    <span className="text-[10px] text-muted">
                      Выбрано: {settings.whisperAllowedIds.length}
                    </span>
                  </div>
                  <WhisperUserPicker
                    candidates={whisperCandidates}
                    selectedIds={settings.whisperAllowedIds}
                    onToggle={toggleWhisperAllowed}
                    emptyText="Выберите тех, от кого готовы слышать шёпот."
                  />
                  {settings.whisperAllowedIds.length === 0 && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-warn">
                      Пока список пуст, никто не сможет шептать вам.
                    </p>
                  )}
                </div>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Правило действует на сервере: остальные участники не смогут отправить вам
                шёпот, даже если выберут вас получателем.
              </p>
            </div>
          </div>
        </Section>
        )}

        {activeGroup === 'notifications' && (
          <Section icon={Bell} title="Уведомления">
          <div className="space-y-2">
            <p className="text-[11px] leading-relaxed text-muted">
              Что показывать, когда вы не смотрите на этот чат: всплывающие уведомления
              в приложении и на телефоне.
            </p>
            <Toggle
              checked={notifications.direct}
              onChange={(value) => updateNotificationPrefs({ direct: value })}
              title="Личные сообщения"
              description="Сообщения в личных чатах."
            />
            <Toggle
              checked={notifications.mentions}
              onChange={(value) => updateNotificationPrefs({ mentions: value })}
              title="Упоминания @ник, @all и @список"
              description="Когда вас упоминают лично, через @all или через список участников в любом канале сервера."
            />
            <Toggle
              checked={notifications.allMessages}
              onChange={(value) => updateNotificationPrefs({ allMessages: value })}
              title="Все сообщения каналов"
              description="Каждое новое сообщение в текстовых каналах — может быть шумно."
            />
            {desktop && (
              <p className="border-t border-line pt-2 text-[11px] leading-relaxed text-muted">
                На компьютере уведомления показываются системой. Если закрыть окно,
                LA2Speak остаётся в трее и продолжает их присылать; полностью выйти
                можно через меню значка в трее.
              </p>
            )}
            {!desktop && !mobile && (
              <div className="border-t border-line pt-2">
                {!pushStatus ? (
                  <p className="text-[11px] text-muted">Проверяем поддержку уведомлений…</p>
                ) : pushStatus.kind === 'ready' ? (
                  <Toggle
                    checked={pushStatus.enabled}
                    disabled={pushBusy}
                    onChange={(value) => void togglePushNotifications(value)}
                    title="Push-уведомления при закрытом приложении"
                    description="Когда приложение закрыто, телефон или компьютер показывает уведомление. На iPhone работает только в приложении с экрана «Домой»."
                  />
                ) : (
                  <p className="text-[11px] leading-relaxed text-muted">{pushStatus.hint}</p>
                )}
              </div>
            )}
          </div>
        </Section>
        )}

        {activeGroup === 'notifications' && !me?.isGuest && (
          <Section icon={Users} title="Списки участников">
            <MentionListsManager active={open} />
          </Section>
        )}

        {activeGroup === 'app' && mobile && (
          <Section icon={Smartphone} title="Мобильное приложение">
            <div className="space-y-3">
              <p className="text-[11px] leading-relaxed text-muted">
                Голосовая связь продолжается при заблокированном экране, а уведомления о
                сообщениях приходят, даже когда приложение закрыто. В шторке будет видно
                постоянное уведомление о фоновом приёме. Чтобы система не выгружала
                приложение в простое, разрешите уведомления и работу в фоне.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-ghost h-8 gap-1.5 px-3 text-xs"
                  onClick={() => mobile?.requestNotifications()}
                >
                  <Bell className="h-3.5 w-3.5" />
                  Уведомления
                </button>
                <button
                  type="button"
                  className="btn-ghost h-8 gap-1.5 px-3 text-xs"
                  onClick={() => mobile?.requestBatteryOptimization()}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Работа в фоне
                </button>
              </div>
            </div>
          </Section>
        )}

        {activeGroup === 'app' && !mobile && overlayConfigSupported && !overlayConfig && (
          <p className="text-xs text-muted">Загрузка настроек оверлея…</p>
        )}

        {activeGroup === 'app' && overlayConfigSupported && overlayConfig && (
          <Section icon={Monitor} title="Оверлей канала">
            <div className="space-y-4">
              <Toggle
                checked={overlayConfig.enabled}
                onChange={(value) => void saveOverlayConfig({ enabled: value })}
                title="Показывать поверх всех окон"
                description="Список участников голосового канала в углу экрана: видно, кто говорит. Клики проходят сквозь оверлей, в игре он не мешает."
              />
              <div>
                <label className="label">Положение на экране</label>
                <div
                  className={cn(
                    'grid w-[132px] grid-cols-3 gap-1.5',
                    !overlayConfig.enabled && 'opacity-50',
                  )}
                >
                  {OVERLAY_ANCHORS.map((anchor) => (
                    <button
                      key={anchor.id}
                      type="button"
                      title={anchor.label}
                      aria-label={anchor.label}
                      aria-pressed={overlayConfig.anchor === anchor.id}
                      onClick={() =>
                        void saveOverlayConfig({
                          anchor: anchor.id,
                          ...(overlayConfig.editing ? { editing: false } : {}),
                        })
                      }
                      className={cn(
                        'flex h-8 rounded-md border p-1.5 transition',
                        anchor.id.startsWith('top')
                          ? 'items-start'
                          : anchor.id.startsWith('bottom')
                            ? 'items-end'
                            : 'items-center',
                        anchor.id.endsWith('left')
                          ? 'justify-start'
                          : anchor.id.endsWith('right')
                            ? 'justify-end'
                            : 'justify-center',
                        overlayConfig.anchor === anchor.id
                          ? 'border-accent/70 bg-accent/15'
                          : 'border-line bg-panel hover:border-accent/40',
                      )}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          overlayConfig.anchor === anchor.id ? 'bg-accent' : 'bg-muted/60',
                        )}
                      />
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">
                  Оверлей виден только в голосовом канале. Переключатель также есть в меню
                  «Вид → Оверлей канала».
                </p>
                {overlayEditSupported && (
                  <div className="mt-3 rounded-lg border border-line bg-panel/60 px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={cn(
                          'btn-ghost h-8 px-3 text-xs',
                          overlayConfig.editing && 'border-accent/60 text-accent',
                        )}
                        onClick={() => void toggleOverlayEditing()}
                      >
                        {overlayConfig.editing ? 'Готово' : 'Перетащить вручную'}
                      </button>
                      {overlayConfig.anchor === 'manual' && overlayConfig.position && (
                        <span className="text-[11px] text-muted">
                          Положение: {overlayConfig.position.x} × {overlayConfig.position.y}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                      {overlayConfig.editing
                        ? 'Перетащите оверлей мышью на нужное место. Кнопка «Готово» на оверлее или здесь завершит настройку.'
                        : 'Свободное положение вместо сетки: включите режим и перетащите оверлей. Позиция сохранится между запусками.'}
                    </p>
                  </div>
                )}
              </div>
              {overlayConfig.fontSize !== undefined && (
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <label
                      className="text-[11px] font-medium text-slate-300"
                      htmlFor="overlay-font-size"
                    >
                      Размер шрифта
                    </label>
                    <span className="text-[11px] font-semibold text-slate-200">
                      {overlayConfig.fontSize} px
                    </span>
                  </div>
                  <input
                    id="overlay-font-size"
                    type="range"
                    min={10}
                    max={24}
                    step={1}
                    value={overlayConfig.fontSize}
                    onChange={(event) =>
                      void saveOverlayConfig({ fontSize: Number(event.target.value) })
                    }
                    className="mt-2 w-full"
                  />
                  <p className="mt-1 text-[10px] leading-relaxed text-muted">
                    Крупнее шрифт — выше строки и шире оверлей, чтобы имена не обрезались.
                  </p>
                </div>
              )}
              {overlayConfig.color !== undefined && (
                <div>
                  <label
                    className="text-[11px] font-medium text-slate-300"
                    htmlFor="overlay-color"
                  >
                    Цвет текста
                  </label>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      id="overlay-color"
                      type="color"
                      value={overlayConfig.color}
                      onChange={(event) =>
                        void saveOverlayConfig({ color: event.target.value })
                      }
                      className="h-10 w-14 cursor-pointer rounded-lg border border-line bg-panel p-1"
                    />
                    <span className="rounded-md border border-line bg-panel px-2 py-1 font-mono text-[11px] uppercase text-slate-300">
                      {overlayConfig.color}
                    </span>
                    <button
                      type="button"
                      className="btn-ghost h-8 px-3 text-xs"
                      onClick={() => void saveOverlayConfig({ color: '#dfe5f2' })}
                    >
                      Сбросить
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] leading-relaxed text-muted">
                    Цвет имён участников. Зелёная точка по-прежнему показывает, кто говорит.
                  </p>
                </div>
              )}
            </div>
          </Section>
        )}

        {activeGroup === 'voice' && (
          <Section icon={Volume2} title="Звуки">
          <div className="space-y-4">
            <Toggle
              checked={settings.soundConnectionLost}
              onChange={(value) => updateSettings({ soundConnectionLost: value })}
              title="Потеря связи"
              description="Сигнал, когда пропадает соединение с сервером или голосовым каналом."
            />
            <Toggle
              checked={settings.soundChannelJoin}
              onChange={(value) => updateSettings({ soundChannelJoin: value })}
              title="Вход в голосовой канал"
              description="Короткий сигнал, когда вы или кто-то ещё заходит в ваш голосовой канал."
            />
            <Toggle
              checked={settings.soundChannelLeave}
              onChange={(value) => updateSettings({ soundChannelLeave: value })}
              title="Выход из голосового канала"
              description="Короткий сигнал, когда участник выходит из канала или отключается."
            />
            <Toggle
              checked={settings.soundPing}
              onChange={(value) => updateSettings({ soundPing: value })}
              title="Звуковой сигнал всем в сети"
              description="Двойной сигнал, когда кто-то подаёт звуковой сигнал участникам сервера."
            />
          </div>
        </Section>
        )}

        {activeGroup === 'broadcast' && canBroadcast && (
          <Section icon={Radio} title="Горячие клавиши вещания">
            <div className="space-y-3">
              <div>
                <label className="label">Режим вещания</label>
                <div className="relative">
                  <select
                    className="input appearance-none pr-9"
                    value={settings.broadcastMode}
                    onChange={(event) =>
                      updateSettings({
                        broadcastMode: event.target.value === 'ptt' ? 'ptt' : 'toggle',
                      })
                    }
                  >
                    <option value="toggle">Переключение (нажал — включил или выключил)</option>
                    <option value="ptt" disabled={!broadcastPttSupported}>
                      Удержание (push-to-talk)
                    </option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                </div>
                {!broadcastPttSupported && (
                  <p className="mt-1 text-[10px] leading-relaxed text-warn">
                    Режим удержания появился в клиенте LA2Speak 1.0.6 — обновите приложение.
                  </p>
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-muted">
                Нажмите на поле и назначьте любое сочетание клавиш — например Ctrl + Shift + K,
                F8, одиночную клавишу или боковую кнопку мыши.
                {desktop
                  ? ' В приложении для Windows все эти клавиши и кнопки мыши работают глобально — даже когда окно свёрнуто или активно другое приложение. Одиночные клавиши без модификатора тоже срабатывают везде, поэтому назначайте их осознанно.'
                  : ' В браузере клавиши и боковые кнопки мыши работают, когда вкладка активна; глобальный режим доступен в приложении для Windows.'}
              </p>
              <div className="space-y-2.5">
                {broadcastTargets.map((target) => (
                  <div
                    key={target.id}
                    className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3"
                  >
                    <div className="flex min-w-0 items-center gap-2 sm:w-44">
                      {target.id === 'all' ? (
                        <Radio className="h-3.5 w-3.5 shrink-0 text-accent" />
                      ) : (
                        <Users className="h-3.5 w-3.5 shrink-0 text-muted" />
                      )}
                      <span className="truncate text-sm text-slate-200">{target.name}</span>
                    </div>
                    <div className="flex-1">
                      <HotkeyRecorder
                        value={target.value}
                        onChange={(value) => setBroadcastKey(target, value)}
                        warning={hotkeyWarning(target)}
                        allowMouse
                      />
                    </div>
                  </div>
                ))}
              </div>
              {broadcastGroupsForKeys.length === 0 && (
                <p className="text-[11px] leading-relaxed text-muted">
                  Группы слушателей создаются в управлении сервером → «Группы».
                </p>
              )}
              <p className="text-[11px] leading-relaxed text-muted">
                {settings.broadcastMode === 'ptt'
                  ? 'Вещание идёт, пока удерживается клавиша или кнопка мыши. После отпускания возвращается прежний набор целей вещания. Клавиша микрофона не может быть назначена вещанию.'
                  : 'Клавиша переключает цель: повторное нажатие выключает её. Клавиша микрофона не может быть назначена вещанию.'}{' '}
                В режиме «Push-to-talk» микрофона вещание идёт только пока удерживается кнопка
                микрофона.
              </p>
            </div>
          </Section>
        )}

        {activeGroup === 'broadcast' && canBroadcast && (
          <Section icon={Radio} title="Приоритетное вещание">
            <div className="space-y-3">
              <p className="text-[11px] leading-relaxed text-muted">
                Работает как обычное вещание, но пока оно активно, слушатели слышат только вас —
                остальные голоса и звук других каналов для них заглушаются. Звук с демонстрации
                экрана остаётся слышен.
              </p>
              <div>
                <label className="label">Режим приоритетного вещания</label>
                <div className="relative">
                  <select
                    className="input appearance-none pr-9"
                    value={settings.priorityMode}
                    onChange={(event) =>
                      updateSettings({
                        priorityMode: event.target.value === 'ptt' ? 'ptt' : 'toggle',
                      })
                    }
                  >
                    <option value="toggle">Переключение (нажал — включил или выключил)</option>
                    <option value="ptt" disabled={!broadcastPttSupported}>
                      Удержание (push-to-talk)
                    </option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                </div>
                {!broadcastPttSupported && (
                  <p className="mt-1 text-[10px] leading-relaxed text-warn">
                    Режим удержания появился в клиенте LA2Speak 1.0.6 — обновите приложение.
                  </p>
                )}
              </div>
              <div className="space-y-2.5">
                {priorityTargets.map((target) => (
                  <div
                    key={`priority:${target.id}`}
                    className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3"
                  >
                    <div className="flex min-w-0 items-center gap-2 sm:w-44">
                      {target.id === 'all' ? (
                        <Radio className="h-3.5 w-3.5 shrink-0 text-accent" />
                      ) : (
                        <Users className="h-3.5 w-3.5 shrink-0 text-muted" />
                      )}
                      <span className="truncate text-sm text-slate-200">{target.name}</span>
                    </div>
                    <div className="flex-1">
                      <HotkeyRecorder
                        value={target.value}
                        onChange={(value) => setBroadcastKey(target, value)}
                        warning={hotkeyWarning(target)}
                        allowMouse
                      />
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] leading-relaxed text-muted">
                Клавиша управляет только одной целью: при назначении она переносится с прежней
                цели. Клавишу микрофона назначить вещанию нельзя. Для группового приоритета
                слушатели группы слышат только вас, остальным остаётся обычная картина.
              </p>
            </div>
          </Section>
        )}

        {activeGroup === 'voice' && (
          <Section icon={Volume2} title="Динамики">
          <div className="space-y-4">
            <div>
              <label className="label">Устройство вывода</label>
              <DeviceSelect
                value={settings.outputDeviceId}
                onChange={(value) => updateSettings({ outputDeviceId: value })}
                devices={outputDevices}
                defaultLabel="Системное устройство по умолчанию"
              />
              {outputDevices.length === 0 && (
                <p className="mt-1.5 text-[11px] text-muted">
                  Список устройств появится после разрешения доступа к микрофону.
                </p>
              )}
            </div>
            <div>
              <label className="label">Общая громкость</label>
              <div className="flex items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2.5">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={settings.outputVolume}
                  onChange={(event) =>
                    updateSettings({ outputVolume: Number(event.target.value) })
                  }
                  className="flex-1"
                />
                <span className="w-10 text-right text-xs font-medium text-slate-300">
                  {Math.round(settings.outputVolume * 100)}%
                </span>
              </div>
            </div>
            <p className="flex items-center gap-1.5 text-[11px] text-muted">
              Выбор устройства вывода поддерживается в Chromium и Electron. Если слышно эхо,
              оставьте «Системное устройство по умолчанию»: браузерное эхоподавление надёжнее
              всего работает с ним.
            </p>
          </div>
        </Section>
        )}

        {activeGroup === 'voice' && (
          <div className="flex items-center gap-2 rounded-lg border border-line bg-panel/50 px-3 py-2 text-[11px] text-muted">
            <MicOff className="h-3.5 w-3.5" />
            Совет: если эхо слышат другие — включите эхоподавление и наденьте наушники.
          </div>
        )}
        </div>
      </div>
    </Modal>
  );
}
