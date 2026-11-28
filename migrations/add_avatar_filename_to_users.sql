-- Добавляем поле avatar_filename в таблицу users.
-- Аватар хранится в двух размерах (large/small), поэтому в БД хранится НЕ одно
-- полное имя файла, а версия (timestamp_ms в виде строки, например "1732780800123").
-- Из неё детерминированно строятся оба файла:
--   large: avatars/user_<id>/avatar_<ts>.webp
--   small: avatars/user_<id>/avatar_min_<ts>.webp
-- NULL означает legacy-имя без версии: avatar.webp / avatar_min.webp.
-- Это нужно, чтобы после смены аватара новый URL гарантированно отличался от
-- старого и не отдавался из устаревшего кеша service worker.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_name = 'users'
        AND column_name = 'avatar_filename'
    ) THEN
        ALTER TABLE users
        ADD COLUMN avatar_filename VARCHAR(255);

        COMMENT ON COLUMN users.avatar_filename IS
        'Версия аватара (timestamp_ms) для построения версионированных имён файлов avatar_<ts>.webp / avatar_min_<ts>.webp';
    END IF;
END $$;
