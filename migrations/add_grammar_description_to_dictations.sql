-- Добавляем поле grammar_description в таблицу dictations
-- Это поле для хранения текстового описания грамматики диктанта
-- в виде HTML-строки (whitelist: b/i/u/span + классы размеров и цветов).

-- Проверяем, что поле еще не существует, и добавляем его
DO $$ 
BEGIN
    IF NOT EXISTS (
        SELECT 1 
        FROM information_schema.columns 
        WHERE table_name = 'dictations' 
        AND column_name = 'grammar_description'
    ) THEN
        ALTER TABLE dictations 
        ADD COLUMN grammar_description TEXT;
        
        COMMENT ON COLUMN dictations.grammar_description IS 
        'Описание грамматики диктанта (HTML-строка с whitelist b/i/u/span)';
    END IF;
END $$;
