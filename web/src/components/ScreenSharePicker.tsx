import { useEffect, useState } from 'react';
import {
  AppWindow,
  Gauge,
  Loader2,
  Monitor,
  RefreshCw,
  Volume2,
  VolumeX,
  type LucideIcon,
} from 'lucide-react';
import { Modal } from './Modal';
import { desktop, type DesktopScreenSource } from '../lib/desktop';
import {
  closeScreenSharePicker,
  useScreenSharePickerMode,
  useScreenSharePickerOpen,
} from '../lib/screenPicker';
import { toast } from '../lib/actions';
import { voice } from '../lib/voice';
import { useApp } from '../lib/store';
import {
  SCREEN_QUALITIES,
  type ScreenAudioMode,
  type ScreenQualityId,
} from '../lib/screenShare';
import { cn } from '../lib/utils';

type SourceKind = DesktopScreenSource['kind'];

const TABS: { kind: SourceKind; label: string; icon: typeof Monitor }[] = [
  { kind: 'screen', label: 'Экраны', icon: Monitor },
  { kind: 'window', label: 'Окна', icon: AppWindow },
];

function bitrateLabel(bits: number): string {
  if (bits >= 1_000_000) {
    const value = (bits / 1_000_000).toFixed(1).replace(/\.0$/, '');
    return `${value} Мбит/с`;
  }
  return `${Math.round(bits / 1000)} кбит/с`;
}

export function ScreenSharePicker() {
  const open = useScreenSharePickerOpen();
  const mode = useScreenSharePickerMode();
  const audioOnly = mode === 'audio';
  const [tab, setTab] = useState<SourceKind>('screen');
  const [sources, setSources] = useState<DesktopScreenSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [quality, setQuality] = useState<ScreenQualityId>('hd');
  const [audio, setAudio] = useState<ScreenAudioMode>('system');

  const isDesktop = Boolean(desktop?.isDesktop);
  const platform = desktop?.platform;
  const nativePicker = Boolean(desktop?.getScreenSources && desktop.selectScreenSource);
  const canSystemAudio = !isDesktop || platform === 'win32';
  const canWindowAudio = !isDesktop || (platform === 'win32' && Boolean(desktop?.startWindowAudio));
  const needsWindowAudioUpdate = isDesktop && platform === 'win32' && !desktop?.startWindowAudio;
  const audioUnsupported = audioOnly && isDesktop && platform !== 'win32';

  useEffect(() => {
    if (!open) return;
    setQuality(useApp.getState().voice.screenQuality);
    setAudio(canSystemAudio ? 'system' : 'off');
  }, [open, canSystemAudio]);

  useEffect(() => {
    if (!open) {
      setSources([]);
      setError(null);
      setLoading(false);
      return;
    }
    if (!nativePicker) {
      setSources([]);
      setError(null);
      setLoading(false);
      return;
    }
    const load = desktop?.getScreenSources;
    if (!load) {
      setError('Выбор источника доступен в приложении LA2Speak версии 1.0.11 и новее.');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    load()
      .then((list) => {
        if (!cancelled) setSources(list);
      })
      .catch((reason) => {
        console.error('[screen] source list failed', reason);
        if (!cancelled) setError('Не удалось получить список экранов и окон.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, reload, nativePicker]);

  useEffect(() => {
    if (!open) {
      setTab('screen');
      setBusyId(null);
      return;
    }
    setBusyId(null);
    if (audioOnly && nativePicker && canWindowAudio && platform === 'win32') {
      setTab('window');
    } else {
      setTab('screen');
    }
  }, [open, audioOnly, nativePicker, canWindowAudio, platform]);

  const resolvedAudio: ScreenAudioMode =
    audio === 'window' && !canWindowAudio
      ? canSystemAudio
        ? 'system'
        : 'off'
      : audio === 'system' && !canSystemAudio
        ? 'off'
        : audio;
  const effectiveAudio: ScreenAudioMode =
    nativePicker && tab === 'screen' && resolvedAudio === 'window' ? 'system' : resolvedAudio;

  async function pick(source: DesktopScreenSource): Promise<void> {
    if (busyId) return;
    if (audioOnly) {
      setBusyId(source.id);
      try {
        const started = await voice.startAudioShare({
          sourceId: source.id,
          sourceKind: source.kind,
          label:
            source.kind === 'window'
              ? `Звук: ${source.name}`
              : `Системный звук · ${source.name}`,
        });
        if (started) closeScreenSharePicker();
      } catch (reason) {
        console.error('[audio-share] start failed', reason);
        toast('error', 'Не удалось начать трансляцию звука');
      } finally {
        setBusyId(null);
      }
      return;
    }
    const sourceAudio: ScreenAudioMode =
      source.kind === 'screen' && effectiveAudio === 'window' ? 'system' : effectiveAudio;
    setBusyId(source.id);
    try {
      const selected = await desktop?.selectScreenSource?.(source.id, { audio: sourceAudio });
      if (!selected) throw new Error('source not selected');
      closeScreenSharePicker();
      if (source.minimized && source.kind === 'window') {
        toast('info', `Окно «${source.name}» свёрнуто — разворачиваем его для показа`);
      }
      await voice.startScreenShare({
        quality,
        audio: sourceAudio,
        sourceId: source.id,
        sourceKind: source.kind,
      });
    } catch (reason) {
      console.error('[screen] share start failed', reason);
      toast('error', 'Не удалось начать демонстрацию');
    } finally {
      setBusyId(null);
    }
  }

  async function startBrowserShare(): Promise<void> {
    if (busyId) return;
    setBusyId('browser');
    try {
      if (audioOnly) {
        const started = await voice.startAudioShare({
          sourceKind: 'window',
          label: 'Звук приложения или вкладки',
        });
        if (started) closeScreenSharePicker();
        return;
      }
      closeScreenSharePicker();
      await voice.startScreenShare({ quality, audio: effectiveAudio });
    } catch (reason) {
      console.error('[screen] share start failed', reason);
      toast('error', audioOnly ? 'Не удалось начать трансляцию звука' : 'Не удалось начать демонстрацию');
    } finally {
      setBusyId(null);
    }
  }

  const visible = sources.filter((source) => source.kind === tab);
  const counts: Record<SourceKind, number> = {
    screen: sources.filter((source) => source.kind === 'screen').length,
    window: sources.filter((source) => source.kind === 'window').length,
  };

  const audioOptions: {
    id: ScreenAudioMode;
    label: string;
    hint: string;
    icon: LucideIcon;
    disabled: boolean;
    title?: string;
  }[] = [
    {
      id: 'off',
      label: 'Без звука',
      hint: 'Только изображение',
      icon: VolumeX,
      disabled: false,
    },
    {
      id: 'system',
      label: 'Системный звук',
      hint: isDesktop ? 'Весь звук компьютера' : 'Звук экрана или вкладки',
      icon: Volume2,
      disabled: !canSystemAudio,
      title: !canSystemAudio ? 'Системный звук доступен в браузере и приложении для Windows' : undefined,
    },
    {
      id: 'window',
      label: 'Только окно',
      hint: isDesktop ? 'Звук выбранного приложения' : 'Если браузер поддерживает',
      icon: AppWindow,
      disabled: !canWindowAudio || (nativePicker && tab === 'screen'),
      title:
        needsWindowAudioUpdate
          ? 'Обновите приложение LA2Speak до версии 1.0.14, чтобы транслировать звук выбранного окна'
          : !canWindowAudio
            ? 'Звук отдельного окна доступен только в приложении LA2Speak для Windows'
            : nativePicker && tab === 'screen'
              ? 'Выберите вкладку «Окна», чтобы транслировать звук конкретного окна'
              : undefined,
    },
  ];

  return (
    <Modal
      open={open}
      onClose={closeScreenSharePicker}
      title={audioOnly ? 'Что транслировать' : 'Что показать'}
      subtitle={
        audioOnly
          ? isDesktop && nativePicker
            ? 'Выберите приложение или экран — зрители услышат его звук без изображения.'
            : 'Браузер предложит выбрать окно, вкладку или экран — зрители услышат только звук.'
          : isDesktop && nativePicker
            ? 'Выберите экран целиком или отдельное окно, качество стрима и звук.'
            : 'Выберите качество стрима и звук, затем укажите источник в окне браузера.'
      }
      width="max-w-3xl"
      footer={
        <p className="text-[11px] leading-relaxed text-muted">
          {audioOnly
            ? nativePicker
              ? 'Свёрнутые окна тоже в списке — их звук можно транслировать, не разворачивая. Если нужного окна нет, запустите приложение и нажмите «Обновить».'
              : 'Во время трансляции звук можно выключать и включать в карточке трансляции.'
            : nativePicker
              ? 'Свёрнутые окна тоже в списке: при показе окно автоматически развернётся. Если нужного окна нет, запустите приложение и нажмите «Обновить».'
              : 'Качество и звук можно менять и во время показа.'}
          {audioOnly
            ? ' Трансляцию можно остановить кнопкой «Остановить».'
            : ' Показ можно остановить кнопкой «Остановить показ».'}
        </p>
      }
    >
      <div className="space-y-5">
        {audioOnly && (
          <div className="flex items-start gap-2 rounded-xl border border-accent/30 bg-accent/[0.06] px-3 py-2.5 text-xs text-slate-300">
            <Volume2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
            <p className="leading-relaxed">
              {isDesktop && nativePicker
                ? 'Выберите приложение или экран — зрители услышат его звук без изображения. Звук можно выключить и включить во время трансляции.'
                : 'Браузер предложит выбрать окно, вкладку или экран. Изображение не передаётся — только звук.'}
            </p>
          </div>
        )}

        {!audioOnly && (
          <>
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
                <Gauge className="h-3.5 w-3.5" />
                Качество стрима
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {SCREEN_QUALITIES.map((preset) => {
                  const active = quality === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={active}
                      disabled={Boolean(busyId)}
                      onClick={() => setQuality(preset.id)}
                      className={cn(
                        'flex min-w-0 flex-col items-start gap-0.5 rounded-xl border px-3 py-2 text-left transition',
                        active
                          ? 'border-accent/70 bg-accent/10'
                          : 'border-line bg-panel hover:border-accent/40',
                        busyId && 'opacity-60',
                      )}
                    >
                      <span className={cn('text-sm font-semibold', active ? 'text-accent' : 'text-slate-100')}>
                        {preset.label}
                      </span>
                      <span className="text-[10px] leading-snug text-muted">{preset.hint}</span>
                      <span className="text-[10px] text-muted/80">
                        {bitrateLabel(preset.maxBitrate)} · {preset.fps} к/с
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
                <Volume2 className="h-3.5 w-3.5" />
                Звук демонстрации
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {audioOptions.map(({ id, label, hint, icon: Icon, disabled, title }) => {
                  const active = effectiveAudio === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      disabled={disabled || Boolean(busyId)}
                      title={title}
                      onClick={() => setAudio(id)}
                      className={cn(
                        'flex min-w-0 items-center gap-2 rounded-xl border px-3 py-2 text-left transition',
                        active
                          ? 'border-accent/70 bg-accent/10'
                          : 'border-line bg-panel hover:border-accent/40',
                        disabled && 'cursor-not-allowed opacity-45',
                        busyId && 'opacity-60',
                      )}
                    >
                      <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-accent' : 'text-muted')} />
                      <span className="min-w-0">
                        <span className={cn('block truncate text-xs font-semibold', active ? 'text-accent' : 'text-slate-100')}>
                          {label}
                        </span>
                        <span className="block truncate text-[10px] text-muted">{hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {nativePicker && tab === 'window' && effectiveAudio === 'window' && (
                <p className="text-[11px] leading-relaxed text-muted">
                  Транслируется только звук выбранного окна. Если окно закроется, показ продолжится без звука.
                </p>
              )}
              {isDesktop && nativePicker && !canWindowAudio && (
                <p className="text-[11px] leading-relaxed text-muted">
                  {needsWindowAudioUpdate
                    ? 'Чтобы транслировать звук конкретного окна, обновите приложение LA2Speak до версии 1.0.14.'
                    : 'Захват звука отдельного окна доступен только в приложении для Windows.'}
                </p>
              )}
            </div>
          </>
        )}

        {!isDesktop ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line py-8 text-center">
            <p className="max-w-md text-xs leading-relaxed text-muted">
              {audioOnly
                ? 'Нажмите кнопку ниже — браузер предложит выбрать окно, вкладку или экран для передачи звука.'
                : 'Нажмите кнопку ниже — браузер предложит выбрать экран, окно или вкладку.'}
            </p>
            <button
              type="button"
              className="btn-primary h-10 px-5 text-xs"
              disabled={Boolean(busyId)}
              onClick={() => void startBrowserShare()}
            >
              {busyId === 'browser' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : audioOnly ? (
                <Volume2 className="h-4 w-4" />
              ) : (
                <Monitor className="h-4 w-4" />
              )}
              {audioOnly ? 'Выбрать источник звука' : 'Выбрать экран и начать показ'}
            </button>
          </div>
        ) : !nativePicker ? (
          <p className="text-xs text-danger">
            Выбор источника доступен в приложении LA2Speak версии 1.0.11 и новее.
          </p>
        ) : audioUnsupported ? (
          <p className="text-xs text-danger">
            Трансляция звука приложения доступна в приложении LA2Speak для Windows.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {TABS.map(({ kind, label, icon: Icon }) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => {
                    setTab(kind);
                    if (audioOnly) return;
                    if (kind === 'screen' && audio === 'window') setAudio('system');
                    if (kind === 'window' && canWindowAudio && audio === 'system') setAudio('window');
                  }}
                  className={cn(
                    'btn h-8 gap-1.5 px-3 text-xs',
                    tab === kind
                      ? 'bg-accent/15 text-accent'
                      : 'bg-panel3 text-muted hover:text-slate-200',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {audioOnly && kind === 'window' ? 'Приложения' : label}
                  {counts[kind] > 0 && <span className="text-[10px] opacity-70">{counts[kind]}</span>}
                </button>
              ))}
              <button
                type="button"
                className="btn-ghost ml-auto h-8 gap-1.5 px-2.5 text-xs"
                onClick={() => setReload((value) => value + 1)}
                disabled={loading}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
                Обновить
              </button>
            </div>

            {error && <p className="text-xs text-danger">{error}</p>}

            {loading && sources.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted">
                <Loader2 className="h-4 w-4 animate-spin" />
                Собираем список экранов и окон…
              </div>
            ) : visible.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line py-16 text-center text-xs text-muted">
                {tab === 'screen'
                  ? 'Экраны не найдены. Попробуйте обновить список.'
                  : 'Нет открытых окон. Запустите игру или приложение и обновите список.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {visible.map((source) => (
                  <button
                    key={source.id}
                    type="button"
                    disabled={Boolean(busyId)}
                    onClick={() => void pick(source)}
                    className={cn(
                      'group flex min-w-0 flex-col overflow-hidden rounded-xl border bg-panel text-left transition',
                      busyId === source.id
                        ? 'border-accent/70 ring-2 ring-accent/30'
                        : 'border-line hover:border-accent/60',
                      busyId && busyId !== source.id && 'opacity-60',
                    )}
                  >
                    <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-black/50">
                      {source.thumbnail ? (
                        <img
                          src={source.thumbnail}
                          alt=""
                          className="h-full w-full object-contain"
                          draggable={false}
                        />
                      ) : source.kind === 'window' ? (
                        <AppWindow className="h-7 w-7 text-muted" />
                      ) : (
                        <Monitor className="h-7 w-7 text-muted" />
                      )}
                      {source.minimized && (
                        <span className="absolute left-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-200">
                          свёрнуто
                        </span>
                      )}
                      {busyId === source.id && (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/50">
                          <Loader2 className="h-5 w-5 animate-spin text-accent" />
                        </span>
                      )}
                    </div>
                    <div className="flex min-w-0 items-center gap-2 px-2.5 py-2">
                      {source.kind === 'window' && source.appIcon ? (
                        <img src={source.appIcon} alt="" className="h-4 w-4 shrink-0 rounded" />
                      ) : source.kind === 'window' ? (
                        <AppWindow className="h-4 w-4 shrink-0 text-muted" />
                      ) : (
                        <Monitor className="h-4 w-4 shrink-0 text-muted" />
                      )}
                      <span className="truncate text-xs text-slate-200" title={source.name}>
                        {source.name}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
