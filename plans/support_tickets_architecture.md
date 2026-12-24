# Архитектура: обращения пользователей к администратору (support tickets)

## 1. Итоговые решения (согласовано)

| Вопрос | Решение |
| --- | --- |
| Роль Telegram | Только уведомления. Отдельного бота поддержки НЕ заводим, используем существующего пользовательского бота |
| Каналы категорий | Без раздельных чатов — категория хранится в БД и фильтруется в админке |
| Хранение | В БД: карточка обращения + таблица сообщений. Переписка видна в `/admin` |
| Привязка к аккаунту | Все пользователи всегда залогинены → всегда привязываем `user_id` |
| Обратная связь | И Telegram-пуш «обращение №N закрыто/ответ», и список «Мои обращения» в виджете |
| Управление | Новая вкладка «Обращения» в `/admin` с фильтром по незакрытым |
| Скриншоты | Опционально 1–N картинок, файлы в R2, в БД — только ключи/метаданные |
| Режим работы | Только online, напрямую на сервер. Без offline-очередей и service worker. Нет интернета → отправить нельзя |
| Загрузка скриншотов | **Вариант А — presigned PUT напрямую из браузера в R2** (согласовано) |

### Почему не отдельный бот

1. Все пользователи залогинены — веб-форма сразу даёт полный контекст
   (`user_id`, `build`, `page_url`, `dictation_id`), который через Telegram пришлось бы
   собирать вручную.
2. Для обратной связи уже есть бот, который шлёт сообщения о законченных диктантах.
3. Объём обращений мал — «нагрузка на БД» незначительна, а надёжность выше, чем
   держать переписку в Telegram-чатах.

## 2. Хранение — три лёгкие таблицы

```sql
CREATE TABLE support_tickets (
    id              SERIAL PRIMARY KEY,
    category        TEXT NOT NULL DEFAULT 'interface',  -- interface | content | other
    build           TEXT,                               -- window.__APP_BUILD, напр. '1458'
    page_url        TEXT,                               -- URL страницы, где возникла проблема
    dictation_id    INTEGER REFERENCES dictations(id) ON DELETE SET NULL,
    author_user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject         TEXT NOT NULL,                      -- тема (первое сообщение)
    signature       TEXT NOT NULL,                      -- dedup-ключ
    status          TEXT NOT NULL DEFAULT 'open',       -- open | closed | rejected | duplicate
    duplicate_of    INTEGER REFERENCES support_tickets(id) ON DELETE SET NULL,
    reports_count   INTEGER NOT NULL DEFAULT 1,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at       TIMESTAMPTZ,
    closed_by       INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE support_ticket_messages (
    id             SERIAL PRIMARY KEY,
    ticket_id      INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, -- NULL = системное/авто
    body           TEXT NOT NULL,
    is_admin_reply BOOLEAN NOT NULL DEFAULT FALSE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE support_ticket_attachments (
    id           SERIAL PRIMARY KEY,
    ticket_id    INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    remote_path  TEXT NOT NULL,      -- ключ в R2: support_attachments/<ticket_id>/<uuid>.<ext>
    filename     TEXT NOT NULL,      -- оригинальное имя файла
    content_type TEXT NOT NULL,
    size_bytes   INTEGER,
    status       TEXT NOT NULL DEFAULT 'pending',  -- pending | uploaded
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_support_tickets_signature ON support_tickets(signature);
CREATE INDEX idx_support_tickets_status     ON support_tickets(status);
CREATE INDEX idx_support_tickets_author     ON support_tickets(author_user_id);
CREATE INDEX idx_support_messages_ticket    ON support_ticket_messages(ticket_id);
CREATE INDEX idx_support_attachments_ticket ON support_ticket_attachments(ticket_id);
```

### Дедупликация

`signature = sha1(category + '|' + normalized(subject) + '|' + (build or ''))`.

- Есть открытый тикет с таким `signature` → не создаём новый: `reports_count += 1`,
  новое сообщение добавляем в существующий тред.
- Нет → создаём новый.
- Админ может вручную пометить тикет `duplicate` и указать `duplicate_of`.

## 3. Поток данных

```mermaid
flowchart TD
    A[Пользователь на любой странице] --> B[Плавающая кнопка Support]
    B --> C[Окошко: категория + тема + текст + 1-N скриншотов]
    C --> D[POST /api/support/tickets]
    D --> E[Вычислить signature]
    E --> F{Открытый дубликат?}
    F -->|нет| G[INSERT ticket + message + attachment-строки]
    F -->|да| H[reports_count +1 + message в тред]
    G --> I[Загрузка скриншотов в R2]
    H --> I
    I --> J[Telegram пуш админам]
    J --> K[Вкладка Обращения в /admin]
    K --> L[Закрыть / Отклонить / Объединить / Ответить]
    L --> M[UPDATE status + message]
    M --> N[Telegram пуш автору]
    M --> O[Обновить список Мои обращения]
```

## 4. Загрузка скриншотов в R2

**Выбрано: Вариант А — presigned PUT напрямую из браузера.**

- Уже реализован в [`dictation_editor.py`](routes/dictation_editor.py:487) и
  [`r2_storage.py`](helpers/r2_storage.py:421).
- CORS уже настроен ([`docs/r2_cors_config.json`](docs/r2_cors_config.json:1)) для
  `PUT` и заголовка `Content-Type` на проде.
- Файлы не прогоняются через сервер Flask, нет лишней нагрузки.

Флоу загрузки вложения (Вариант А):

```mermaid
flowchart TD
    A[Выбран скриншот] --> B[POST /api/support/attachments/put-url]
    B --> C[Сервер: INSERT attachment status=pending + presigned PUT URL]
    C --> D[Браузер: PUT файла в R2 по URL + Content-Type]
    D --> E[POST /api/support/attachments/id/confirm]
    E --> F[Сервер: head_object проверка + status=uploaded]
```

## 5. Клиентская часть

### 5.1. Плавающая кнопка + окошко (глобально, через base.html)

- Плавающая кнопка вдоль края окна (отдельная от кнопки «донат»).
- Выезжающее окошко: выбор категории, textarea, прикрепление 1–N скриншотов,
  авто-подстановка build (`window.__APP_BUILD`) и текущего URL, при необходимости
  `dictation_id`.
- Два режима: «Новое обращение» и «Мои обращения».
- Online-only: при ошибке сети показываем понятное сообщение, без retry-очередей.
- Новые файлы:
  - `templates/partials/support_ticket_modal.html`
  - `static/js/support_ticket_modal.js`
  - `static/css/support_ticket_modal.css`
- Подключение в [`templates/base.html`](templates/base.html:87).

### 5.2. Вкладка «Обращения» в админке

- Новая закладка `data-tab="support"` в [`templates/admin.html`](templates/admin.html:74).
- Таблица: ID, дата, категория, build, автор, тема, статус, повторы.
- Фильтр «только незакрытые» (по умолчанию), по категории, по статусу.
- Действия: открыть переписку (с просмотром скриншотов), ответить, закрыть,
  отклонить, пометить дубликатом.
- Логика в [`static/js/admin.js`](static/js/admin.js:18) — `bindSupportSection()`,
  с использованием существующих `apiGet`/`apiPost`.

## 6. Бэкенд

- Новый blueprint `routes/support.py`:
  - `POST /api/support/tickets` — создать обращение (JWT обязателен).
  - `GET  /api/support/tickets/mine` — мои обращения + статусы.
  - `GET  /api/support/tickets/:id` — карточка + переписка + вложения.
  - `POST /api/support/tickets/:id/messages` — добавить сообщение (автор или админ).
  - `GET  /api/support/tickets` — список для админки (фильтры, `@require_permission`).
  - `POST /api/support/tickets/:id/close` — закрыть/отклонить (`@require_permission`).
  - `POST /api/support/tickets/:id/duplicate` — пометить дубликатом (`@require_permission`).
  - `GET  /api/support/attachments/:id/put-url` — presigned PUT URL (Вариант А).
  - `POST /api/support/attachments/:id/confirm` — подтвердить загрузку.
- `helpers/db_support.py` — CRUD + dedup + вложения.
- `helpers/support_notify.py` — обёртка над [`helpers/telegram.py`](helpers/telegram.py:63):
  - пуш админам (пользователи с ролью admin и `telegram_chat_id`, или
    `SUPPORT_ADMIN_TELEGRAM_CHAT_IDS` через запятую);
  - пуш автору при ответе/закрытии.
- Миграция `migrations/add_support_tickets.sql`.
- Регистрация blueprint в [`app.py`](app.py:238).
- Remote-ключ вложений: `support_attachments/<ticket_id>/<uuid>.<ext>`.
  Функции-помощники путей можно положить в [`helpers/media_store.py`](helpers/media_store.py:1)
  или в новый `helpers/support_storage.py` (решить при реализации).

## 7. i18n

Добавить ключи в `static/i18n/*.json` (en/uk/ru/ar/tr) для виджета и вкладки админки:
названия категорий, статусы, кнопки «Отправить», «Ответить», «Закрыть», «Отклонить»,
«Объединить», «Прикрепить скриншот», подписи «build», «Мои обращения».

## 8. Что НЕ делаем на этом этапе

- Чат/обсуждение текста прямо внутри диктанта (пользователь не готова).
- Отдельный бот поддержки.
- Offline-очередь обращений (работа только online, без SW/IndexedDB).
- Сложная система статусов (достаточно open/closed/rejected/duplicate).
