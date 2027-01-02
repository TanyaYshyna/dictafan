# TinyASR в DictaFan — финальный отчёт

## 1. Что реализовано

Интеграция движка распознавания речи TinyASR (Telegram) в двух режимах:

| Режим | Значение в системе | Движок | Где выполняется |
|---|---|---|---|
| Google / Web Speech API | `route` | Web Speech API | браузер |
| Whisper Tiny на сервере | `server` | faster-whisper | Railway |
| **Telegram — интернет (Railway)** | `tinyasr-server` | TinyASR (C API через ctypes) | Railway |
| Whisper Tiny на устройстве | `route-off\|tiny` | Transformers.js WASM | браузер |
| **Telegram — на устройстве** | `route-off\|tinyasr` | TinyASR WASM | браузер |

### Серверное распознавание
- [`helpers/tinyasr_engine.py`](../helpers/tinyasr_engine.py) — ctypes-обёртка над C API `libtinyasr.so`:
  - ленивая загрузка модели пакета (`tinyasr_load_file`) + `silero_vad.onnx` (обязательный хелпер);
  - модульный кэш `{package_key → handle}` с `threading.Lock`, LRU-выгрузка (`TINYASR_MAX_LOADED_MODELS`);
  - `tinyasr_file_new/push/next/finish/free` — распознавание готовой записи;
  - диагностическое логирование без аудио и без транскриптов (язык, пакет, время загрузки, rtf, длительность, число загруженных моделей, выгрузки, ошибки).
- [`routes/dictation.py`](../routes/dictation.py) — `POST /api/speech-recognition/tinyasr/transcribe`
  (multipart `audio` + `lang`), проверка языка по единому реестру, конвертация `ffmpeg` в
  mono/16k/f32le (переиспользован путь Whisper), ответ в том же формате `{success, text, language, duration, segments}`.

### Локальное распознавание (WASM)
- [`static/wasm/tinyasr/`](../static/wasm/tinyasr/) — 4 официальные WASM-сборки:
  `tinyasr.wasm`, `tinyasr-relaxed.wasm` (однопоточные), `tinyasr-mt.wasm`, `tinyasr-mt-relaxed.wasm` (многопоточные).
- [`static/js/tinyasr_worker.js`](../static/js/tinyasr_worker.js) — Web Worker (перенос логики официального демо),
  включая обработчик `unload` (освобождение модели через `tinyasr_free`).
- [`static/js/tinyasr_model_manager.js`](../static/js/tinyasr_model_manager.js) — `TinyAsrModelManager`:
  - скачивание `.tzf.gz` с Hugging Face с прогрессом, распаковка `DecompressionStream('gzip')`;
  - хранение в IndexedDB (object store `tinyasr_packages`), зеркало в `localStorage`
    (`tinyasr_downloaded_packages`), удаление пакета, пересчёт доступности языков;
  - `transcribe(audioBlob, lang)` — декодирование Blob → mono/16k Float32 → распознавание через воркер;
  - одна модель в RAM, LRU-выгрузка при смене пакета;
  - диспатч события `dictafan:tinyasr-download-change`.
- Выбор relaxed-SIMD с проверкой `WebAssembly.validate()` и fallback на обычный WASM; по умолчанию
  **однопоточный** режим (не требует COOP/COEP, совместим с Safari/Chrome/iOS/Android).

### Единый реестр языковых пакетов
- [`static/data/tinyasr_packages.json`](../static/data/tinyasr_packages.json) — 8 пакетов + 3 хелпера,
  общий для сервера и клиента (URL, размеры, версия 10, приоритеты, маппинг `dictafan_langs`).
- [`helpers/tinyasr_data.py`](../helpers/tinyasr_data.py) — серверная загрузка реестра, маппинг языков
  (`no` → `no-Bokmål`), разрешение пакета по приоритету.
- [`static/js/tinyasr_packages.js`](../static/js/tinyasr_packages.js) — клиентская загрузка/утилиты реестра.
- [`tests/test_tinyasr_data.py`](../tests/test_tinyasr_data.py) — 8 юнит-тестов реестра и маппинга (проходят).

### Интеграция в карусель режимов
- [`static/js/speech_recognition_unified.js`](../static/js/speech_recognition_unified.js) — ветки
  `tinyasr-server` и локальный `route-off|tinyasr` (без пакета: пакет разрешается по приоритету внутри
  `transcribe()`). `isTinyAsrLocal` исключён из `isOffline`, чтобы не попадать в ветку Whisper.
- [`static/js/speech_recognition_mode_selector.js`](../static/js/speech_recognition_mode_selector.js) — два
  новых радио-пункта; доступность локального TinyASR: WASM + язык поддерживается + пакет скачан
  (+ показ во время загрузки пакета).
- [`static/js/dictation_modal.js`](../static/js/dictation_modal.js) — `_computeAvailableSpeechRecModes()`,
  иконки/подписи (локальный TinyASR — иконка `cpu`, серверный — `bot`), циклическое переключение
  по доступным режимам без сброса текста/прогресса.
- [`static/js/dictation_runtime/speech_recognition_panel.js`](../static/js/dictation_runtime/speech_recognition_panel.js) —
  иконка `cpu` в панели записи.
- [`static/js/user_profile_modal.js`](../static/js/user_profile_modal.js) + [`templates/partials/user_profile_modal.html`](../templates/partials/user_profile_modal.html) —
  блок управления пакетами (имя, языки, флаги, размер, состояние, прогресс, скачать/удалить, суммарный размер).
- [`app.py`](../app.py) — `tinyasr_server_enabled` в шаблонный контекст; новые файлы в `get_app_cache_revision()`.
- i18n (en/ru/tr/uk/ar) — ключи `method_server_tinyasr`, `method_device_tinyasr`.
- [`Dockerfile`](../Dockerfile) — стадия сборки Rust → `libtinyasr.so`, копирование в рантайм-образ, `ldconfig`.

## 2. Языки

Поддерживаются **14 из 15** языков DictaFan через 8 пакетов. Латынь (`la`) TinyASR **не поддерживает** —
в латинских диктантах TinyASR-режимы не показываются (остаются Google/Whisper).

| Пакет | Языки DictaFan |
|---|---|
| en-ru-uk | en, ru, uk |
| en-es-it-pt | es, it |
| fr-de | fr, de |
| pl-cs-sk | pl |
| nl-sv-no-da-is-af | nl, sv, no (→ no-Bokmål) |
| be | be |
| tr-az | tr |
| ar | ar (литературный MSA) |

Приоритет английского — `en-ru-uk` (в `en-es-it-pt` английского нет).

## 3. Переменные окружения (Railway)

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `TINYASR_SERVER_ENABLED` | `1` | `0` — скрыть серверный режим TinyASR в UI. |
| `TINYASR_MODEL_DIR` | `/tmp/tinyasr_models` | Кэш распакованных моделей на сервере. |
| `TINYASR_THREADS` | `2` | Число потоков серверного TinyASR. |
| `TINYASR_MAX_LOADED_MODELS` | `2` | Максимум одновременно загруженных моделей (RAM ~120 МБ/модель). |
| `TINYASR_LIB_PATH` | `libtinyasr.so` | Путь к разделяемой библиотеке (не требуется менять в Docker). |

## 4. Инструкция по настройке Railway

1. Обновите ветку/деплой. В [`Dockerfile`](../Dockerfile) уже добавлена стадия сборки Rust: клонирование
   `dkaraush/tinyasr`, патч `Cargo.toml` (`sed` добавляет `cdylib` в `crate-type`, т.к. исходный манифест
   объявляет только `["rlib", "staticlib"]`), затем `cargo build --lib --release --features c-api`, который
   производит `/build/target/release/libtinyasr.so`; библиотека копируется в `/usr/local/lib/` с `ldconfig`.
2. Убедитесь, что в сервисе установлены переменные (по необходимости):
   - `TINYASR_SERVER_ENABLED=1`
   - `TINYASR_MAX_LOADED_MODELS=2` (и/или `TINYASR_THREADS=2`)
   - `TINYASR_MODEL_DIR=/tmp/tinyasr_models` (допустимо эфемерно; модели докачиваются при первом запросе).
3. Модели скачиваются **лениво** с Hugging Face при первом серверном запросе (потокобезопасно, с кэшем).
   Отдельный платный сервис не нужен. Для персистентности между рестартами можно примонтировать volume
   и указать его в `TINYASR_MODEL_DIR`.
4. Проверка:
   - `GET /health` → `200`;
   - в логах при старте строка о загрузке `libtinyasr.so` отсутствует как ошибка (если библиотека
     не найдена, появится warning «библиотека не загружена», и серверный режим вернёт `503 tinyasr_unavailable`);
   - `POST /api/speech-recognition/tinyasr/transcribe` с `audio` + `lang=en` → `{success:true, text:...}`.
5. `TINYASR_SERVER_ENABLED=0` полностью скрывает серверный режим в интерфейсе (env-флаг пробрасывается
   в [`base.html`](../templates/base.html) как `window.__DICTAFAN_TINYASR_SERVER_ENABLED`).

## 5. Сценарий ручного тестирования

### Подготовка
- Откройте профиль → блок пакетов TinyASR. Убедитесь, что список показывает 8 пакетов с флагами,
  размерами и кнопками «Скачать».
- Скачайте пакет `en-ru-uk` и проследите прогресс → статус «Скачано» → обновился суммарный размер.

### Базовые проверки (Chrome/Safari macOS)
1. **Google не сломан:** диктант на английском, режим `Google` → результат как раньше.
2. **Whisper-сервер не сломан:** режим `Whisper Tiny на сервере` → результат.
3. **Whisper-устройство не сломан:** загрузите модель и проверьте `На устройстве Whisper Tiny`.
4. **TinyASR-сервер:** диктант `en`, режим `Telegram — интернет (Railway)` → распознавание, текст попадает
   в поле диктанта, проверка ошибок работает как обычно (без изменений алгоритма).
5. **TinyASR-локально:** режим `Telegram — на устройстве` → распознавание **без отправки аудио на сервер**
   (в Network вкладка не появляется запрос к `/api/.../tinyasr/transcribe`).

### Доступность режимов
6. Не скачивая пакет для языка (напр. `pl`) — локальный режим `Telegram — на устройстве` **недоступен** (серый).
7. Скачайте `pl-cs-sk` → локальный режим для польского **становится доступен**; удалите пакет → снова недоступен.
8. Латинский диктант (`la`) — оба TinyASR-режима **не показываются**.
9. Отключите интернет: `Google` и оба серверных режима недоступны; `Telegram — на устройстве`
   (при скачанном пакете) и `Whisper на устройстве` остаются доступными.

### Переключение режимов и прогресс
10. Введите часть текста в диктанте, кликните по иконке режима несколько раз — введённый текст и прогресс
    **не сбрасываются**, переключение идёт только по доступным режимам.

### Работа с пакетами
11. Повторное скачивание уже скачанного пакета — без ошибок (идемпотентно).
12. Прерывание скачивания (перезагрузка страницы) → пакет не в «скачано», повторное скачивание работает.
13. Удаление пакета → суммарный размер уменьшается, язык снова недоступен.
14. Английский: скачан `en-ru-uk` → `en` доступен; приоритет разрешения — `en-ru-uk`.

### Офлайн и RAM
15. Офлайн + скачанный пакет + локальный TinyASR → распознавание работает.
16. Переключение между двумя скачанными пакетами (напр. `en-ru-uk` → `ar`) → предыдущая модель
    выгружается, новая загружается (в логах воркера `unloaded`/`loaded`), UI не блокируется.

### Многопользовательский сервер (по возможности)
17. Два параллельных запроса к `POST /api/speech-recognition/tinyasr/transcribe` (разные языки) — модель
    подгружается/выгружается по LRU, без копий на воркер (Gunicorn `workers=1`).

### Логирование
18. В логах сервера для TinyASR-запросов присутствуют только: язык, пакет, время загрузки, длительность,
    rtf, число моделей, выгрузки/ошибки. **Аудио и транскрипты в логах отсутствуют.**

## 6. Известные ограничения (зафиксированы до реализации)

1. Латынь (`la`) не поддерживается TinyASR.
2. Нет официальных Python-биндингов — используется `libtinyasr.so` (Rust) + `ctypes` (сборка добавлена в Docker).
3. Многопоточный WASM требует COOP/COEP; по умолчанию включён однопоточный (relaxed SIMD) режим.
4. C API блокирует поток; при Gunicorn `sync` воркере транскрипция на время занимает воркер (как и текущий Whisper).
5. `DecompressionStream` требуется для локального режима (Safari 16.4+/Chrome 105+); на старых браузерах
   локальный режим скрывается WASM-проверкой.
6. Модели не хранятся в git; сервер скачивает их лениво с Hugging Face.

## 7. Статус проверок

- `node --check` — все изменённые/новые JS-файлы: `SYNTAX_OK`.
- `python3 -m ast` — [`app.py`](../app.py), [`helpers/tinyasr_data.py`](../helpers/tinyasr_data.py),
  [`helpers/tinyasr_engine.py`](../helpers/tinyasr_engine.py): `PY_OK`.
- `python3 -m unittest tests.test_tinyasr_data -v` — **8/8 OK**.
- JSON-валидация — `tinyasr_packages.json` и 5 i18n-файлов: `JSON_OK`.
- Импорт `helpers.tinyasr_data` / `helpers.tinyasr_engine` — `IMPORT_OK` (предупреждение о недоступной
  `libtinyasr.so` в локальной среде разработки — ожидаемо; библиотека собирается в Docker).
