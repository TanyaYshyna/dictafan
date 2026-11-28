-- Добавляем поле cover_filename в таблицу books.
-- Поле хранит имя версионированного файла обложки в объектном хранилище
-- (например, "123_1732780800123.webp"). Это нужно, чтобы обновлённая обложка
-- книги гарантированно получала новый URL и не отдавалась из устаревшего кеша
-- (service worker кеширует обложки книг по полному URL, включая query, поэтому
-- новое имя файла даёт новый cache key).

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_name = 'books'
        AND column_name = 'cover_filename'
    ) THEN
        ALTER TABLE books
        ADD COLUMN cover_filename VARCHAR(255);

        COMMENT ON COLUMN books.cover_filename IS
        'Имя версионированного файла обложки книги в хранилище (например, 123_1732780800123.webp)';
    END IF;
END $$;
