# LA2Speak — iOS-приложение

Нативная оболочка вокруг веб-клиента, повторяющая Android-версию: выбор сервера,
`WKWebView`, JavaScript-мост, фоновая голосовая сессия и push-уведомления.
Приложение не содержит собственного интерфейса чата — оно открывает выбранный
сервер и добавляет к странице нативный мост.

## Как устроено

Перед загрузкой страницы приложение внедряет скрипт, который выставляет
`window.La2speakPlatform = 'ios'` и совместимый с Android объект
`window.La2speakAndroid.postMessage`. Веб-клиент (`web/src/lib/mobile.ts`)
определяет мост и отправляет команды `ready`, `call-state`,
`request-notifications`, `request-battery-optimization`, `request-push-token`,
`open-url`. Нативные события возвращаются через `window.__la2speakNative`.

| Файл | Назначение |
| --- | --- |
| `LA2Speak/AppDelegate.swift` | точка входа, окно и `UINavigationController`, регистрация APNs |
| `LA2Speak/ServerListViewController.swift` | список сохранённых серверов, ввод адреса |
| `LA2Speak/WebAppViewController.swift` | `WKWebView`, мост, разрешения, файлы, диалоги |
| `LA2Speak/NativeEvents.swift` | доставка событий в страницу, маршрутизация из push |
| `LA2Speak/PushController.swift` | APNs, локальное уведомление звонка и его кнопки |
| `LA2Speak/VoiceSession.swift` | аудиосессия `playAndRecord` и фоновый режим |
| `LA2Speak/AppPrefs.swift` | серверы, токен APNs, отложенный переход |
| `LA2Speak/ServerUrl.swift` | нормализация адреса сервера |
| `LA2Speak/Palette.swift` | цвета оболочки |

## Почему голос продолжается в фоне

Пока идёт звонок, `VoiceSession` держит активную `AVAudioSession` категории
`playAndRecord` с режимом `voiceChat`, а в `Info.plist` включён фоновый режим
`audio`. Вместе с локальным уведомлением звонка (с кнопками «Микрофон» и
«Выйти из канала») это не даёт iOS усыпить аудиопоток WebRTC при погашенном
экране. После прерывания (звонок, Siri) аудиосессия активируется заново.

Важно: iOS не даёт гарантированно держать произвольный сетевой процесс в фоне.
Фоновый режим `audio` работает, пока идёт захват микрофона или воспроизведение
звука; если в канале долго тишина и система решит приостановить аудио, сокет
может отвалиться. После возврата в приложение оболочка шлёт событие `resume`, и
веб-клиент переподключает сокет и возвращается в канал.

## Сборка

Требования:

- macOS с Xcode 15 или новее (на Windows/Linux собрать iOS-приложение нельзя);
- iOS 15.0+ на устройстве;
- Apple Developer account для установки на iPhone и для push-уведомлений.

1. Откройте `ios/LA2Speak.xcodeproj` в Xcode.
2. В настройках таргета **LA2Speak → Signing & Capabilities** выберите свою
   команду (Team). При необходимости замените Bundle Identifier
   `ru.la2speak.mobile` на свой и обновите `APNS_BUNDLE_ID` на сервере.
3. Убедитесь, что добавлена возможность **Push Notifications** (файл
   `LA2Speak/LA2Speak.entitlements` уже содержит `aps-environment`).
4. Подключите iPhone и запустите схему **LA2Speak** (▶). Для APNs нужен
   физический телефон: симулятор не получает токен APNs.
5. Для распространения: **Product → Archive → Distribute App**.

Сборка из терминала (после настройки подписи):

```bash
xcodebuild -project ios/LA2Speak.xcodeproj \
  -scheme LA2Speak -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath build/LA2Speak.xcarchive archive
```

## Push-уведомления (APNs)

Сервер отправляет уведомления о личных сообщениях и сообщениях каналов напрямую
в Apple Push Notification service по HTTP/2 (`server/src/apns.ts`).

1. В Apple Developer → Certificates, Identifiers & Profiles создайте App ID с
   включённой возможностью Push Notifications для bundle id приложения.
2. В разделе Keys создайте ключ APNs (`.p8`), скачайте его и сохраните
   `Key ID` и `Team ID`.
3. На сервере задайте переменные окружения:
   - `APNS_KEY_ID` — Key ID ключа `.p8`;
   - `APNS_TEAM_ID` — Team ID аккаунта разработчика;
   - `APNS_BUNDLE_ID` — bundle id приложения (`ru.la2speak.mobile`);
   - `APNS_PRIVATE_KEY` — содержимое `.p8` одной строкой, переводы строк как `\n`;
   - `APNS_ENVIRONMENT` — `production` (по умолчанию) или `sandbox`
     (для сборок из Xcode с профилем development).

   Для сборок из Xcode обычно нужен `sandbox`, для TestFlight и App Store —
   `production`. Если ключа нет, сервер просто не отправляет APNs-пуши, а
   приложение продолжает работать.
4. После входа приложение получает device token APNs и отправляет его на сервер
   (`POST /api/push/apns`), при выходе — отвязывает
   (`POST /api/push/apns/remove`). Веб-клиент хранит токен и платформу в
   `localStorage` и выбирает FCM или APNs по событию `push-token`.
5. Нажатие на уведомление открывает нужную переписку или канал: сервер кладёт
   `type`, `userId`/`channelId`, `serverId` в payload, `PushController` строит
   маршрут и `AppRouter` открывает веб-клиент.

## Ограничения

- Демонстрация экрана в `WKWebView` недоступна: iOS не даёт веб-странице
  `getDisplayMedia`. Голос, микрофон и чат работают.
- Глобальных горячих клавиш и PTT мышью на iOS нет — переключение микрофона и
  вещание доступны кнопками в интерфейсе и из уведомления звонка.
- Для микрофона нужен HTTPS-сервер: `WKWebView` отдаёт `getUserMedia` только
  защищённому origin. Для отладки на `http://localhost` разрешена локальная сеть.
- Уведомления звонка — локальные (`UNNotificationRequest`); они видны на экране
  блокировки, но не приходят, если приложение полностью убито системой.
- Код не собирался на машине разработки (нет macOS и Xcode), поэтому при первой
  сборке в Xcode возможны правки под версию SDK.
