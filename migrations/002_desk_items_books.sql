-- 002_desk_items_books.sql
-- Расширяем «рабочий стол» (desk_items), чтобы на него можно было класть
-- не только карточки диктантов, но и карточки целых книг.
--
-- До:    desk_items хранила только диктанты (dictation_id NOT NULL,
--        UNIQUE(user_id, dictation_id)).
-- После: в desk_items добавляется book_id. Каждая строка описывает ровно
--        ОДНУ сущность: либо диктант (dictation_id задан, book_id NULL),
--        либо книгу (book_id задан, dictation_id NULL).
--        Существующие строки-диктанты не затрагиваются.

BEGIN;

-- 1) Новая колонка для книги. ON DELETE CASCADE: при удалении книги её
--    карточки автоматически исчезают со столов всех пользователей
--    (аналогично тому, как delete_book() уже чистит desk_items по диктантам).
ALTER TABLE desk_items ADD COLUMN IF NOT EXISTS book_id INTEGER REFERENCES books(id) ON DELETE CASCADE;

-- 2) Делаем dictation_id необязательным: строка-книга не имеет диктанта.
ALTER TABLE desk_items ALTER COLUMN dictation_id DROP NOT NULL;

-- 3) Уникальность «книга на столе пользователя». Частичный индекс, чтобы
--    NULL-значения book_id (строки-диктанты) не попадали под ограничение.
CREATE UNIQUE INDEX IF NOT EXISTS desk_items_user_book_unique
    ON desk_items(user_id, book_id)
    WHERE book_id IS NOT NULL;

-- 4) Снимаем старый CHECK (если вдруг уже добавлялся ранее при повторном
--    прогоне) и ставим новый: ровно одна из сущностей должна быть задана.
DO $$
BEGIN
    ALTER TABLE desk_items DROP CONSTRAINT IF EXISTS desk_items_exactly_one_target;
    ALTER TABLE desk_items
        ADD CONSTRAINT desk_items_exactly_one_target
        CHECK (
            (dictation_id IS NOT NULL AND book_id IS NULL)
            OR
            (dictation_id IS NULL AND book_id IS NOT NULL)
        );
END $$;

COMMIT;
