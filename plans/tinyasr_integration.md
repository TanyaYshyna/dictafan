# План интеграции TinyASR в DictaFan

## 1. Резюме и ключевые выводы по итогам изучения

Изучены официальные источники: репозиторий [dkaraush/tinyasr](https://github.com/dkaraush/tinyasr),
[INTEGRATION.md](https://github.com/dkaraush/tinyasr/blob/main/INTEGRATION.md),
[Hugging Face TelegramMessenger/TinyASR](https://huggingface.co/TelegramMessenger/TinyASR),
официальная демо-страница `web/index.html`, файлы `web/build.sh`, `web/sw.js` и каталог `web/`.

**Ключевые факты, подтверждённые официальными данными:**

- Лицензия: **Apache License 2.0** (включая файлы моделей). Коммерческое/учебное использование разрешено.
- TinyASR — библиотека на **Rust с C API**, собирается как статическая библиотека `libtinyasr.a`
  (`cargo build --release --features c-api`). Готовых Python-биндингов нет.
- Аудио для распознавания всегда: **mono, 16 kHz, float32 в [-1, 1]**.
- Модели — квантованные INT4 Zipformer, ~30–38 МиБ gzip, ~120 МиБ RAM в загруженном виде.
- Вспомогательные модели: `silero_vad.onnx` (**обязательна**), `tinypar.tpar` (опциональна, разбивка на абзацы),
  `tinylid.bin` (опциональна, определение языка — не требуется, т.к. язык диктанта известен).
- Правило версий: для каждого кода языка использовать запись с максимальным `version ≤ tinyasr_version()`.
  Текущая версия всех моделей и хелперов в официальном `models.json` — **10**.
- WASM-сборки (для локального режима): `tinyasr.wasm` / `tinyasr-relaxed.wasm` (однопоточные, ~881/885 КиБ)
  и `tinyasr-mt.wasm` / `tinyasr-mt-relaxed.wasm` (многопоточные, ~940 КиБ, требуют `SharedArrayBuffer` +
  cross-origin isolation: заголовки COOP/COEP).

### Расхождения с предварительной таблицей из ТЗ (важно!)

Официальный `models.json` (Hugging Face) — авторитетный источник. Обнаружены расхождения:

| Язык DictaFan | Пакет (официально) | Комментарий |
|---|---|---|
| en | **en-ru-uk** | Английский есть **только** в `en-ru-uk`. В `en-es-it-pt` английского НЕТ. |
| es, it | en-es-it-pt | Пакет содержит только `["es","it","pt"]` (не en). |
| no | nl-sv-no-da-is-af | Использовать вариант **`no-Bokmål`** (норвежский букмол). |
| ar | ar | Базовый `ar` = литературный арабский (MSA) — соответствует требованию ТЗ. |
| la | — | **Не поддерживается TinyASR** (латынь отсутствует во всех пакетах). |
| tr | tr-az | Требование ТЗ выполнено. |

Итого: **14 из 15** языков DictaFan поддерживаются через **8 пакетов**:

| Пакет | Языки DictaFan | Размер (gzip) |
|---|---|---|
| en-ru-uk | en, ru, uk | ~33.4 МБ |
| en-es-it-pt | es, it | ~32.2 МБ |
| fr-de | fr, de | ~32.3 МБ |
| pl-cs-sk | pl | ~31.8 МБ |
| nl-sv-no-da-is-af | nl, sv, no | ~36.5 МБ |
| be | be | ~35.1 МБ |
| tr-az | tr | ~31.3 МБ |
| ar | ar | ~31.3 МБ |

Примечание: в официальном репозитории для английского также есть `en-km`/`en-fa`, но для языков DictaFan
используется именно `en-ru-uk` (приоритет при наличии нескольких пакетов с одним языком — как и требует ТЗ).

---

## 2. Архитектура решения

### 2.1. Единый реестр языковых пакетов (общий для сервера и клиента)

Создаётся **один** файл данных, который читается и Python (сервер), и JS (клиент):

- **Новый файл:** `static/data/tinyasr_packages.json`
- Структура: список пакетов, каждый с полями:
  - `key` — идентификатор пакета (напр. `en-ru-uk`);
  - `name` — человекочитаемое имя;
  - `langs` — массив кодов TinyASR (включая не-DictaFan языки, для полноты);
  - `dictafan_langs` — массив кодов языков DictaFan, которые покрывает пакет (с уточнением варианта, напр. `no-Bokmål`);
  - `file` — имя файла модели (напр. `en-ru-uk.tzf`);
  - `gz_url` — полный URL для скачивания (Hugging Face resolve/main);
  - `size_bytes` — размер gzip в байтах (из каталога `models/` репозитория);
  - `version` — версия модели (10);
  - `priority` — число (меньше = выше приоритет; для en приоритет у `en-ru-uk`).
- Плюс отдельная секция `helpers`: `silero_vad` (обязательна), `tinypar` (опциональна), `tinylid` (не используется).
- Python-хелпер: `helpers/tinyasr_data.py` — `load_tinyasr_packages()` (с `lru_cache`), `resolve_package_for_lang(lang)`,
  `resolve_tinyasr_lang_code(lang)` (маппинг `no` → `no-Bokmål`), список поддерживаемых языков.
- JS-хелпер: загрузка этого JSON через `fetch('/static/data/tinyasr_packages.json')` + утилиты в новом
  `static/js/tinyasr_packages.js` (мемоизация, `resolvePackage(lang)`).

Этим устраняется дублирование: и сервер, и клиент используют одинаковые URL, размеры, версии и маппинг языков.

### 2.2. Серверное распознавание (Railway)

TinyASR — Rust-библиотека без Python-биндингов. Выбран подход **сборка разделяемой библиотеки + ctypes**,
как минимально инвазивный для текущего Flask/Gunicorn стека:

- **Dockerfile:** добавляется стадия сборки Rust (`rust:1-bookworm` → сборка `libtinyasr.so` с `--features c-api`),
  артефакт копируется в рантайм-образ. Добавляется `curl`/`wget` для загрузки моделей при старте (либо модели
  загружаются лениво при первом запросе).
- **Новый файл:** `helpers/tinyasr_engine.py` — обёртка над C API через `ctypes`:
  - `tinyasr_load_file(tzf_path, silero_vad_path)` → указатель на модели;
  - `tinyasr_file_new/push/next/finish/free` — распознавание готовой записи (file mode, как в демо);
  - `tinyasr_set_threads` — число потоков (из env `TINYASR_THREADS`, по умолчанию 2–4);
  - управление жизненным циклом моделей: **модульный кэш** `{package_key → handle}` с `threading.Lock`,
    счётчик LRU и выгрузка неиспользуемых моделей при превышении лимита `TINYASR_MAX_LOADED_MODELS`
    (по умолчанию 1–2, чтобы не исчерпать RAM Railway);
  - логирование: язык, пакет, время загрузки модели, время распознавания, длительность аудио,
    переиспользование модели, число одновременно загруженных моделей, выгрузки, ошибки, RAM/CPU.
    **Без логирования аудио и транскриптов** (текст не пишется в лог).
- **Новый маршрут:** `routes/dictation.py` — эндпоинт `POST /api/speech-recognition/tinyasr/transcribe`:
  - принимает `multipart audio` + `lang` (как текущий Whisper-эндпоинт);
  - язык проверяется по единому реестру (неподдерживаемый язык → ошибка `unsupported_language`);
  - конвертация аудио в **mono/16k/f32le** через `ffmpeg` (уже установлен в Dockerfile) — переиспользование
    подхода Whisper (тот же входной формат `audio/webm` / `audio/mp4` с MediaRecorder);
  - вызов TinyASR через `helpers/tinyasr_engine.py`; ответ в **том же формате**, что и Whisper-эндпоинт:
    `{success, text, language, duration, segments}` (для совместимости с существующим клиентом).
- **Память/процессы:** Gunicorn уже `workers=1` + `--preload` → модель загружается один раз на процесс,
  нет дублирования на воркер. Загрузка ленивая, выгрузка по лимиту. Новых платных сервисов Railway не требуется
  (модели хостятся в Hugging Face, скачиваются контейнером один раз, кэшируются в `/app/models` или `TMPDIR`).

**Флаг включения:** env `TINYASR_SERVER_ENABLED` (по умолчанию `1`). Если `0` — серверный режим TinyASR
недоступен в UI (клиент не показывает режим).

### 2.3. Локальное распознавание (WASM, на устройстве)

Полностью в браузере, аудио не покидает устройство. Реализация по образцу официального демо `web/index.html`:

- **Новые файлы (WASM-артефакты):** копируются в `static/wasm/tinyasr/`:
  - `tinyasr.wasm`, `tinyasr-relaxed.wasm`, `tinyasr-mt.wasm`, `tinyasr-mt-relaxed.wasm`
    (из официального репозитория `web/`);
  - воркер и вспомогательные скрипты переносятся в JS-файлы проекта (не inline).
- **Новый файл:** `static/js/tinyasr_worker.js` — Web Worker, повторяющий логику `worker-src` + `helper-src` из демо:
  - `init` (загрузка WASM, silero_vad, опционально tinypar);
  - `model` (загрузка пакета из переданного ArrayBuffer);
  - `start` / `audio` / `stop` (потоковое распознавание) и `file` (точное распознавание готовой записи);
  - выбор relaxed SIMD при поддержке, fallback на обычный WASM; многопоточность — только при
    `crossOriginIsolated && SharedArrayBuffer`, иначе однопоточный режим.
- **Новый файл:** `static/js/tinyasr_model_manager.js` — `TinyAsrModelManager`:
  - скачивание пакета (`.tzf.gz`) с Hugging Face с прогрессом; распаковка gzip через `DecompressionStream`;
  - **хранение в IndexedDB** (новый object store `tinyasr_packages` в `idb_manager.js`; бинарные ArrayBuffer
    кладутся как Blob) + метаданные (версия, размер, дата, `downloadedAt`);
  - проверка целостности/версии, удаление пакета, пересчёт доступности языков после скачивания/удаления;
  - `transcribe(audioBlob, lang)` — декодирование Blob → mono/16k Float32 (переиспользование логики
    `whisper-model-manager.js`: `_blobToAudioBuffer`, `_audioBufferToMonoFloat32`, `_resampleLinear`),
    запуск через воркер, сбор `commit`-событий в итоговый текст;
  - **одна модель в RAM в один момент** (LRU, выгрузка после использования или при нехватке памяти);
  - диспатч события `dictafan:tinyasr-download-change` (аналог `dictafan:whisper-download-change`).
- **Новый файл:** `static/js/tinyasr_worker_controller.js` (или внутри менеджера) — обёртка над воркером,
  неблокирующий UI, обработка ошибок/повреждённых файлов/лимитов памяти браузера.

### 2.4. Интеграция в карусель режимов (client)

- **`static/js/speech_recognition_unified.js`** — расширяется ветвлением в [`stopRecording()`](static/js/speech_recognition_unified.js:284):
  - новый серверный режим `tinyasr-server`: `fetch('/api/speech-recognition/tinyasr/transcribe', ...)`;
  - новый локальный режим `route-off|tinyasr|<package>`: `TinyAsrModelManager.transcribe(...)`.
  - Формат результата и передача в существующий алгоритм проверки — **без изменений** (тот же
    `onFinalTranscript`/`onTranscript`, та же структура `result`).
- **`static/js/speech_recognition_mode_selector.js`** — добавляются два радио-пункта:
  - `tinyasr-server` («Telegram — интернет (Railway)»), доступен только онлайн + язык поддерживается +
    `TINYASR_SERVER_ENABLED`;
  - локальный TinyASR (по одному на скачанный пакет или один пункт «Telegram — на устройстве», показывающий
    состояние пакетов), доступен только если: язык поддерживается + пакет скачан/проверен + браузер поддерживает WASM.
- **`static/js/dictation_modal.js`** — обновление:
  - [`_computeAvailableSpeechRecModes()`](static/js/dictation_modal.js:7226) — учитывает TinyASR-режимы
    (серверный по языку+онлайн, локальный по скачанному пакету+WASM);
  - [`_dictationRecModeIconName()`](static/js/dictation_modal.js:7235) / [`_dictationRecModeLabel()`](static/js/dictation_modal.js:7241) —
    иконка/подпись для новых режимов;
  - [`cycleDictationSpeechRecMode()`](static/js/dictation_modal.js:7280) — циклическое переключение по 5 режимам
    (Google / Whisper-server / TinyASR-server / Whisper-device / TinyASR-device), **только доступные**;
    переключение не сбрасывает введённый текст и прогресс (значение живёт в `_speechRecModeOverride`).
- **UI управления пакетами (новый блок):** в профиле и/или настройках диктанта — список **пакетов** (а не кнопок
  по языкам): имя, языки с флагами, размер, состояние скачивания, прогресс, готовность, кнопки скачать/удалить,
  суммарный размер скачанного. Языки становятся доступны автоматически после скачивания пакета и пересчитываются
  при удалении. Английский доступен, если скачан любой пакет с `en` (приоритет `en-ru-uk`).
- **Добавление в `app.py`:** новые JS-файлы добавляются в [`get_app_cache_revision()`](app.py:38) для
  корректной инвалидации service worker.

### 2.5. Настройка окружения и COOP/COEP

- Для многопоточного WASM требуются заголовки `Cross-Origin-Opener-Policy: same-origin` и
  `Cross-Origin-Embedder-Policy: require-corp`. Railway (обратный прокси) их не добавляет автоматически.
  Варианты: (а) добавить заголовки в Flask (влияет на весь сайт — риск с внешними CDN, требует `CORP`);
  (б) **рекомендуется** — работать в **однопоточном** режиме WASM (relaxed SIMD даёт ~65× realtime на M5 Pro),
  что не требует изоляции; многопоточность включать только если COOP/COEP безопасно настроены.
  В плане по умолчанию — **однопоточный режим** (надёжнее, совместим с Safari/Chrome/iOS/Android).

---

## 3. Какие существующие файлы будут изменены

- [`Dockerfile`](Dockerfile) — стадия сборки Rust + `libtinyasr.so` + инструменты загрузки моделей.
- [`requirements.txt`](requirements.txt) — без новых Python-зависимостей (ctypes из stdlib); возможно
  уточнение версий при необходимости.
- [`routes/dictation.py`](routes/dictation.py) — новый эндпоинт TinyASR (рядом с существующим Whisper).
- [`static/js/speech_recognition_unified.js`](static/js/speech_recognition_unified.js) — ветки `tinyasr-server`
  и `route-off|tinyasr|...`.
- [`static/js/speech_recognition_mode_selector.js`](static/js/speech_recognition_mode_selector.js) — два новых
  пункта выбора режима + логика доступности.
- [`static/js/dictation_modal.js`](static/js/dictation_modal.js) — карусель из 5 режимов, UI пакетов.
- [`static/js/idb_manager.js`](static/js/idb_manager.js) — новый object store `tinyasr_packages` (+ bump DB_VERSION).
- [`static/js/user_profile_modal.js`](static/js/user_profile_modal.js) — опционально: блок управления пакетами
  в профиле (переиспользование `SpeechRecognitionModeSelector`).
- [`app.py`](app.py) — регистрация новых JS-файлов в кэш-ревизии; опционально — маршрут-хелпер для статуса
  серверного TinyASR (env-флаг).
- [`templates/desktop.html`](templates/desktop.html) — подключение новых JS-файлов (скрипты) и CSS.
- [`sw.js`](sw.js) — при необходимости: кэширование WASM-артефактов и `tinyasr_packages.json` (runtime-unbounded);
  опционально — COOP/COEP только для WASM-ответов (по образцу официального `web/sw.js`), если включим многопоточность.

## 4. Какие новые файлы необходимо создать

- `static/data/tinyasr_packages.json` — единый реестр пакетов (сервер + клиент).
- `helpers/tinyasr_data.py` — загрузка реестра, маппинг языков, разрешение пакета.
- `helpers/tinyasr_engine.py` — ctypes-обёртка C API + кэш моделей + логирование.
- `static/js/tinyasr_packages.js` — клиентская загрузка/утилиты реестра.
- `static/js/tinyasr_worker.js` — Web Worker распознавания (WASM).
- `static/js/tinyasr_model_manager.js` — скачивание/хранение/удаление пакетов + распознавание.
- `static/wasm/tinyasr/*.wasm` — 4 WASM-сборки из официального репозитория.
- `static/css/tinyasr_packages.css` — стили UI управления пакетами (или дополнение существующего CSS).
- `scripts/fetch_tinyasr_models.sh` (опционально) — скрипт локальной выгрузки моделей для сервера.
- `tests/test_tinyasr_data.py` — юнит-тесты реестра и маппинга.

## 5. Зависимости, которые потребуется добавить

- **Python:** новых pip-зависимостей нет (используются `ctypes`, `subprocess`/`ffmpeg`, `json`).
  `ffmpeg` уже установлен в Dockerfile.
- **Системные (Dockerfile):** Rust toolchain (только на стадии сборки), `libgomp`/`libc` уже есть;
  для загрузки моделей — `curl` (уже используется в Railway-окружении, при необходимости добавить явно).
- **Клиент:** WASM-файлы (в репозитории), `DecompressionStream` (нативно в Chrome/Safari 16.4+), IndexedDB.
  Внешних CDN не добавляется (в отличие от Transformers.js для Whisper).

## 6. Размещение моделей на Railway

- Модели **не хранятся в git** (крупные бинарники). Источник — Hugging Face
  `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/<file>.gz`.
- Контейнер лениво скачивает нужный `.tzf.gz` и `silero_vad.onnx.gz` при первом запросе на серверное распознавание,
  распаковывает gzip и кэширует распакованные файлы в локальную директорию (env `TINYASR_MODEL_DIR`, по умолчанию
  `/tmp/tinyasr_models` — эфемерно, но допустимо, т.к. загрузка быстрая; для персистентности между рестартами можно
  использовать примонтированный volume Railway, но это необязательно).
- Загрузка потокобезопасна (lock + «двойная проверка»), обновление — по правилу версий из реестра.

## 7. Управление оперативной памятью

- **Сервер:** модульный кэш `{package_key → handle}`; лимит одновременно загруженных моделей
  (`TINYASR_MAX_LOADED_MODELS`, по умолчанию 2). При превышении — выгрузка наименее используемых
  (`tinyasr_free`). Gunicorn `workers=1` гарантирует отсутствие копий на воркер. Каждая модель ~120 МиБ.
- **Клиент:** в RAM держится только модель активного пакета; после распознавания модель может быть выгружена
  (LRU/по требованию), бинарники лежат в IndexedDB и загружаются в WASM только по необходимости. Не загружаем
  все пакеты сразу. Обработка `memory`-ошибок WASM → переключение на однопоточный режим / сообщение пользователю.

## 8. Локальное хранение моделей

- IndexedDB, база `dictafan_drafts` (уже используется), новый object store `tinyasr_packages`
  (ключ — `package_key`, значение — `{version, sizeBytes, downloadedAt, blob}`).
- `DB_VERSION` увеличивается с 4 до 5; в `onupgradeneeded` создаётся store (для уже открытых баз).
- Метаданные доступности дополнительно дублируются в `localStorage` (`tinyasr_downloaded_packages`) для быстрых
  проверок без открытия IndexedDB (аналог `downloaded_models_v2`).

## 9. Переменные окружения

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `TINYASR_SERVER_ENABLED` | `1` | Включение серверного распознавания TinyASR (`0` — отключить, режим скрывается). |
| `TINYASR_MODEL_DIR` | `/tmp/tinyasr_models` | Директория кэша распакованных моделей на сервере. |
| `TINYASR_THREADS` | `2` | Число потоков для серверного TinyASR. |
| `TINYASR_MAX_LOADED_MODELS` | `2` | Максимум одновременно загруженных моделей на сервере. |
| `TINYASR_LOG_LEVEL` | `INFO` | Уровень диагностического логирования. |

## 10. Изменения базы данных

- **Серверная БД (PostgreSQL/SQLite):** изменений **не требуется**. Режим распознавания, как и сейчас, хранится
  только в `localStorage` клиента (`dictafan_speech_rec_mode`).
- **Клиентская IndexedDB:** добавление object store `tinyasr_packages` (структурное изменение, версия базы 5).

## 11. Технические ограничения (обнаружены и сообщаются до реализации)

1. **Английский только в `en-ru-uk`.** В `en-es-it-pt` английского нет (расхождение с ТЗ). Исправлено в реестре.
2. **Латынь (`la`) не поддерживается TinyASR** — в латинских диктантах TinyASR-режимы не показываются
   (остаются Google/Whisper).
3. **Нет официальных Python-биндингов** — нужна сборка `libtinyasr.so` через Rust в Docker (добавляет стадию
   сборки и увеличивает размер/время сборки образа). Альтернатива — запуск Rust-демона; выбран ctypes как
   менее инвазивный.
4. **Многопоточный WASM требует COOP/COEP** (cross-origin isolation). Безопасно включить на Railway сложно из-за
   внешних CDN. Поэтому по умолчанию используем **однопоточный** WASM с relaxed SIMD (производительности
   достаточно для диктантов); многопоточность — опционально и только при настройке изоляции.
5. **Блокирующий характер C API:** вызовы TinyASR блокируют поток; при Gunicorn `sync` воркере транскрипция
   на время блокирует обработку других запросов (так же, как текущий Whisper-эндпоинт). Допустимо при текущей
   нагрузке; при необходимости — вынос в отдельный процесс/очередь (вне объёма текущей задачи).
6. **Совместимость `DecompressionStream`** — Safari 16.4+/Chrome 105+; на более старых браузерах локальный режим
   недоступен (WASM-проверка скрывает режим).
7. **Safari iOS `SharedArrayBuffer`/многопоточность** — не гарантированы; однопоточный режим покрывает этот случай.

---

## 12. Порядок реализации (соответствует этапам ТЗ)

1. ✅ Изучение документации и архитектуры (выполнено).
2. Единый реестр `tinyasr_packages.json` + Python/JS-хелперы + тесты маппинга.
3. Сервер: `helpers/tinyasr_engine.py`, эндпоинт, Docker-сборка, кэш моделей, логирование.
4. Клиент-серверный режим: `speech_recognition_unified.js` + селектор + карусель.
5. Локальное хранение: IndexedDB store, скачивание/удаление пакетов, прогресс, UI.
6. Локальное распознавание: WASM-воркер + `TinyAsrModelManager`.
7. Локальный режим в карусели + доступность по языку/пакету/WASM.
8. Комплексное тестирование (Safari/Chrome macOS, Safari iPhone, Chrome Android, 14 языков, офлайн, переключения,
   переиспользование/удаление/повторная загрузка пакетов, RAM, Google/Whisper не сломаны) + финальный отчёт +
   инструкция по Railway + сценарий ручного тестирования.
