-- 001_sections_toc.sql
-- Редизайн механизма «оглавление»: выносим разделы из books в отдельную таблицу.
--
-- До: books — самоссылающаяся таблица (parent_id, root_book_id), где разделы
--      были строками-книгами. Диктант привязывался к книге ИЛИ разделу через
--      book_dictations.
-- После: books — плоская таблица (без parent_id/root_book_id); разделы живут
--        в books_sections (рекурсивно); связь «диктант в разделе» — отдельная
--        many-to-many таблица dictations_section. book_dictations остаётся
--        единственной связью «диктант принадлежит ровно одной книге».

BEGIN;

-- 1) Перенаправляем связи диктантов из строк-разделов на корневую книгу.
UPDATE book_dictations bd
SET book_id = b.root_book_id
FROM books b
WHERE bd.book_id = b.id
  AND b.parent_id IS NOT NULL
  AND b.root_book_id IS NOT NULL;

-- После перенаправления могли образоваться дубли (одна и та же пара
-- book_id/dictation_id). Оставляем запись с минимальным id, как это делает
-- move_dictation_to_book().
DELETE FROM book_dictations bd
USING book_dictations bd2
WHERE bd.dictation_id = bd2.dictation_id
  AND bd.book_id = bd2.book_id
  AND bd.id > bd2.id;

-- 2) Удаляем строки-разделы из books.
DELETE FROM books WHERE parent_id IS NOT NULL;

-- 3) Снимаем self-referential FK на parent_id/root_book_id (имена заранее не
--    гарантированы, поэтому ищем динамически).
DO $$
DECLARE
    r record;
BEGIN
    FOR r IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY(c.conkey)
        WHERE c.conrelid = 'books'::regclass
          AND c.contype = 'f'
          AND c.confrelid = 'books'::regclass
          AND a.attname IN ('parent_id', 'root_book_id')
    LOOP
        EXECUTE format('ALTER TABLE books DROP CONSTRAINT %I', r.conname);
    END LOOP;
END $$;

DROP INDEX IF EXISTS idx_books_root_book_id;

-- 4) Удаляем колонки parent_id и root_book_id из books.
ALTER TABLE books DROP COLUMN IF EXISTS parent_id;
ALTER TABLE books DROP COLUMN IF EXISTS root_book_id;

-- 5) Таблица разделов/оглавлений книг.
--    Корень оглавления: parent_id IS NULL, root_section_id = id.
--    Обычный раздел: parent_id задан, root_section_id указывает на корень.
CREATE TABLE IF NOT EXISTS books_sections (
    id              SERIAL PRIMARY KEY,
    book_id         INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    parent_id       INTEGER REFERENCES books_sections(id) ON DELETE CASCADE,
    root_section_id INTEGER REFERENCES books_sections(id) ON DELETE CASCADE,
    title           TEXT NOT NULL DEFAULT '',
    order_index     INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_books_sections_book_id
    ON books_sections(book_id);
CREATE INDEX IF NOT EXISTS idx_books_sections_parent_id
    ON books_sections(parent_id);
CREATE INDEX IF NOT EXISTS idx_books_sections_root_section_id
    ON books_sections(root_section_id);

-- 6) Many-to-many связь «диктант в разделе».
CREATE TABLE IF NOT EXISTS dictations_section (
    dictation_id INTEGER NOT NULL REFERENCES dictations(id) ON DELETE CASCADE,
    section_id   INTEGER NOT NULL REFERENCES books_sections(id) ON DELETE CASCADE,
    PRIMARY KEY (dictation_id, section_id)
);

CREATE INDEX IF NOT EXISTS idx_dictations_section_section_id
    ON dictations_section(section_id);

COMMIT;
