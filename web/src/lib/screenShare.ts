export type ScreenQualityId = 'sd' | 'hd' | 'fhd' | 'fhd60';

export interface ScreenQualityPreset {
  id: ScreenQualityId;
  label: string;
  hint: string;
  width: number;
  height: number;
  fps: number;
  maxBitrate: number;
  startBitrate: number;
}

export const SCREEN_QUALITIES: ScreenQualityPreset[] = [
  {
    id: 'sd',
    label: '480p',
    hint: 'Экономит трафик',
    width: 854,
    height: 480,
    fps: 30,
    maxBitrate: 900_000,
    startBitrate: 450,
  },
  {
    id: 'hd',
    label: '720p',
    hint: 'Баланс качества и скорости',
    width: 1280,
    height: 720,
    fps: 30,
    maxBitrate: 1_600_000,
    startBitrate: 700,
  },
  {
    id: 'fhd',
    label: '1080p',
    hint: 'Чёткая картинка, 30 кадров/с',
    width: 1920,
    height: 1080,
    fps: 30,
    maxBitrate: 2_800_000,
    startBitrate: 1200,
  },
  {
    id: 'fhd60',
    label: '1080p 60',
    hint: 'Плавно для игр и видео',
    width: 1920,
    height: 1080,
    fps: 60,
    maxBitrate: 4_500_000,
    startBitrate: 1800,
  },
];

export const DEFAULT_SCREEN_QUALITY: ScreenQualityId = 'hd';

// off — без звука; system — весь системный звук; window — только выбранное окно.
export type ScreenAudioMode = 'off' | 'system' | 'window';
export type ScreenAudioSource = 'system' | 'window';

export interface ScreenShareOptions {
  quality: ScreenQualityId;
  audio: ScreenAudioMode;
  sourceId?: string;
  sourceKind?: 'screen' | 'window';
}

export function screenQualityPreset(id: ScreenQualityId | string | undefined): ScreenQualityPreset {
  return SCREEN_QUALITIES.find((preset) => preset.id === id) ?? SCREEN_QUALITIES[1]!;
}

export function screenVideoConstraints(preset: ScreenQualityPreset): MediaTrackConstraints {
  return {
    width: { ideal: preset.width, max: preset.width },
    height: { ideal: preset.height, max: preset.height },
    frameRate: { ideal: preset.fps, max: preset.fps },
  };
}
