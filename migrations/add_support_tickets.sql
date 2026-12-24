-- Миграция: обращения пользователей к администратору (support tickets)
-- Revision ID: support_tickets_001
--
-- Создаёт три лёгкие таблицы:
--   support_tickets            — карточка обращения (метаданные + статус + dedup)
--   support_ticket_messages    — переписка (сообщения автора и ответы админа)
--   support_ticket_attachments — вложения (скриншоты; файлы хранятся в R2, здесь только ключи)
--
-- Файлы скриншотов в БД НЕ хранятся: в таблице только remote_path (ключ в R2),
-- filename, content_type и размер. Сами файлы загружаются напрямую в R2 через
-- presigned PUT URL (см. routes/support.py).

BEGIN;

CREATE TABLE IF NOT EXISTS support_tickets (
    id              SERIAL PRIMARY KEY,
    category        TEXT NOT NULL DEFAULT 'interface',
    build           TEXT,
    page_url        TEXT,
    dictation_id    INTEGER REFERENCES dictations(id) ON DELETE SET NULL,
    author_user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject         TEXT NOT NULL,
    signature       TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'open',
    duplicate_of    INTEGER REFERENCES support_tickets(id) ON DELETE SET NULL,
    reports_count   INTEGER NOT NULL DEFAULT 1,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at       TIMESTAMPTZ,
    closed_by       INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS support_ticket_messages (
    id             SERIAL PRIMARY KEY,
    ticket_id      INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    body           TEXT NOT NULL,
    is_admin_reply BOOLEAN NOT NULL DEFAULT FALSE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS support_ticket_attachments (
    id           SERIAL PRIMARY KEY,
    ticket_id    INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    remote_path  TEXT NOT NULL,
    filename     TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes   INTEGER,
    status       TEXT NOT NULL DEFAULT 'pending',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_signature ON support_tickets(signature);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status     ON support_tickets(status);
CREATE INDEX IF NOT EXISTS idx_support_tickets_author     ON support_tickets(author_user_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_category   ON support_tickets(category);
CREATE INDEX IF NOT EXISTS idx_support_messages_ticket    ON support_ticket_messages(ticket_id);
CREATE INDEX IF NOT EXISTS idx_support_attachments_ticket ON support_ticket_attachments(ticket_id);

COMMENT ON TABLE support_tickets IS 'Обращения пользователей к администратору (метаданные; переписка в support_ticket_messages)';
COMMENT ON TABLE support_ticket_messages IS 'Сообщения внутри обращения (автор и ответы админа)';
COMMENT ON TABLE support_ticket_attachments IS 'Вложения обращений (скриншоты; файлы в R2, здесь только ключи)';

COMMIT;
