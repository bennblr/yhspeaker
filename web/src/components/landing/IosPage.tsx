import type { ReactNode } from 'react';
import { Apple, Check, Info, Send, Share } from 'lucide-react';
import { SiteFooter, SiteHeader, TELEGRAM_HANDLE, TELEGRAM_URL } from './LandingChrome';

function Step({ number, title, text }: { number: number; title: string; text: ReactNode }) {
  return (
    <li className="card flex items-start gap-3 p-4">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent/10 text-[11px] font-bold text-accent">
        {number}
      </span>
      <span>
        <span className="block text-sm font-semibold text-slate-100">{title}</span>
        <span className="mt-1 block text-xs leading-relaxed text-muted">{text}</span>
      </span>
    </li>
  );
}

export function IosPage() {
  return (
    <div className="h-screen overflow-y-auto bg-bg">
      <SiteHeader page="ios" />
      <main className="mx-auto w-full max-w-3xl px-5 pb-20 pt-12">
        <span className="inline-flex items-center gap-2 rounded-full border border-line bg-panel2 px-3 py-1 text-[11px] text-muted">
          <Apple className="h-3 w-3 text-accent" />
          iPhone и iPad
        </span>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-slate-50 sm:text-4xl">
          LA2Speak для iOS
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-300">
          Нативное приложение для iPhone ещё готовится — ссылка на App Store появится на этой
          странице. Пока LA2Speak можно установить из Safari на экран «Домой»: у него будет своя
          иконка, полноэкранный режим и уведомления.
        </p>

        <div className="mt-8 flex flex-wrap gap-2.5">
          <a
            href={TELEGRAM_URL}
            target="_blank"
            rel="noreferrer"
            className="btn-primary h-10 px-4 text-xs"
          >
            <Send className="h-3.5 w-3.5" />
            Написать в Telegram
          </a>
          <a href="/" className="btn-ghost h-10 px-4 text-xs">
            На главную
          </a>
        </div>

        <section className="mt-10">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Share className="h-4 w-4 text-accent" />
            Установка из Safari
          </h2>
          <ol className="mt-4 space-y-3">
            <Step
              number={1}
              title="Откройте LA2Speak в Safari"
              text="На iPhone сайт добавляется на экран «Домой» только через Safari — Chrome и другие браузеры этого не умеют."
            />
            <Step
              number={2}
              title="Нажмите «Поделиться»"
              text="Кнопка с квадратом и стрелкой вверх в нижней панели Safari."
            />
            <Step
              number={3}
              title="Выберите «На экран „Домой“»"
              text="Пролистайте меню и нажмите «Добавить»."
            />
            <Step
              number={4}
              title="Запустите LA2Speak с иконки"
              text="Приложение откроется на весь экран — так же, как обычное приложение."
            />
          </ol>
        </section>

        <div className="mt-8 flex items-start gap-2.5 rounded-lg border border-line bg-panel px-3.5 py-3 text-xs leading-relaxed text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
          <div>
            Уведомления на iPhone работают только у приложения, добавленного на экран «Домой»
            (iOS 16.4 и новее). Открывать LA2Speak нужно с этой иконки, а не из вкладки Safari.
          </div>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-6 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-ok" />
            Тот же аккаунт и каналы
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-ok" />
            Микрофон и демонстрация экрана
          </span>
          <span>
            Вопросы — Telegram{' '}
            <a
              href={TELEGRAM_URL}
              target="_blank"
              rel="noreferrer"
              className="text-accent transition hover:text-slate-100"
            >
              {TELEGRAM_HANDLE}
            </a>
          </span>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
