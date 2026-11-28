-- Добавляем поле cover_filename в таблицу dictations
-- Поле хранит имя версионированного файла обложки в объектном хранилище
-- (например, "145_1732780800123.webp"). Это нужно, чтобы обновлённая учителем
-- обложка получала новый URL и не отдавалась ученикам из устаревшего кеша
-- (service worker кеширует обложки по пути без query-параметров).

-- Проверяем, что поле ещё не существует, и добавляем его
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_name = 'dictations'
        AND column_name = 'cover_filename'
    ) THEN
        ALTER TABLE dictations
        ADD COLUMN cover_filename VARCHAR(255);

        COMMENT ON COLUMN dictations.cover_filename IS
        'Имя версионированного файла обложки в хранилище (например, 145_1732780800123.webp)';
    END IF;
END $$;
