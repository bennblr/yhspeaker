import { useEffect, useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { mobile } from '../lib/mobile';
import { cn } from '../lib/utils';

interface AndroidInfo {
  available: boolean;
  size: number;
}

// Обычный браузер на Android; в нативном приложении мост уже есть,
// поэтому ссылка на APK там не нужна.
function isAndroidBrowser(): boolean {
  if (mobile || typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent);
}

export function AndroidDownloadBanner({
  variant = 'bar',
  className,
}: {
  variant?: 'bar' | 'card';
  className?: string;
}) {
  const [enabled] = useState(isAndroidBrowser);
  const [info, setInfo] = useState<AndroidInfo | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void fetch('/api/android')
      .then((response) => (response.ok ? (response.json() as Promise<AndroidInfo>) : null))
      .then((data) => {
        if (!cancelled && data?.available) setInfo(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  if (!enabled || !info) return null;
  const sizeMb = Math.max(1, Math.round(info.size / (1024 * 1024)));

  if (variant === 'card') {
    return (
      <div
        className={cn(
          'flex items-center justify-between gap-3 rounded-xl border border-line bg-accent/[0.06] px-3 py-2.5',
          className,
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-panel2 text-accent">
            <Smartphone className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-100">Приложение для Android</div>
            <div className="truncate text-[11px] text-muted">
              Голос в фоне и уведомления · {sizeMb} МБ
            </div>
          </div>
        </div>
        <a className="btn-primary h-8 shrink-0 px-3 text-xs" href="/download/android" download>
          Скачать
        </a>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 border-b border-line bg-accent/[0.06] px-3 py-2 md:px-5',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Download className="h-4 w-4 shrink-0 text-accent" />
        <p className="min-w-0 text-xs text-slate-300">
          <span className="font-semibold text-slate-100">Приложение для Android</span>
          <span className="text-muted"> · {sizeMb} МБ</span>
        </p>
      </div>
      <a className="btn-primary h-8 shrink-0 px-3 text-xs" href="/download/android" download>
        Скачать APK
      </a>
    </div>
  );
}
