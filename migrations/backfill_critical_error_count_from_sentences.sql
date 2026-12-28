-- Миграция: пересчитываем порог критических ошибок кривой забывания для диктантов,
-- у которых порог остался 0/NULL, а автор его не переопределял.
--
-- Причина бага: миграция add_memory_curve_tables.sql заполняла порог только при
-- sentences_count > 0, но денормализованное поле sentences_count у части старых
-- диктантов осталось 0 (не пересчитано). Из-за этого порог = 0, и формула
-- «успех = ошибки < порог» никогда не наступала — даты целей в dictation_work
-- не заполнялись.
--
-- Считаем количество строк языка оригинала напрямую из dictation_sentences,
-- не полагаясь на денормализованное sentences_count.

BEGIN;

UPDATE dictations d
SET critical_error_count = GREATEST(1, FLOOR(sub.cnt / 2.0)::int)
FROM (
    SELECT s.dictation_id, COUNT(*)::int AS cnt
    FROM dictation_sentences s
    JOIN dictations d2 ON d2.id = s.dictation_id
    WHERE s.language_code = d2.language_code
    GROUP BY s.dictation_id
) AS sub
WHERE sub.dictation_id = d.id
  AND COALESCE(d.critical_error_count, 0) = 0
  AND COALESCE(d.critical_error_author_overridden, FALSE) = FALSE
  AND sub.cnt > 0;

COMMIT;
