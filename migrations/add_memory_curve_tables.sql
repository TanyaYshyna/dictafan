-- Миграция: кривая забывания Эппингаузера (механизм запоминания) — v2
--
-- 1) dictations: порог критических ошибок + флаг авторского переопределения.
-- 2) users: глобальный флаг использования кривой (max_goal: TRUE = goal4, FALSE = goal0).
-- 3) dictation_work: работа ученика над диктантом (заменяет dictation_memory_state).
-- 4) plan_user: задания учителя на ученика (заменяет plan_tasks и assignments).
-- 5) Удаление устаревших таблиц plan_tasks и assignments.

BEGIN;

-- 1) dictations
ALTER TABLE dictations
    ADD COLUMN IF NOT EXISTS critical_error_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS critical_error_author_overridden BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN dictations.critical_error_count IS 'Порог критических ошибок (по умолчанию = половина строк, минимум 1)';
COMMENT ON COLUMN dictations.critical_error_author_overridden IS 'TRUE, если автор/админ переопределил порог ошибок';

-- Заполняем порог задним числом: половина количества строк, минимум 1.
-- Для диктантов без предложений (sentences_count = 0/пусто) остаётся 0 —
-- механизм для них неактивен, пока у диктанта нет строк.
UPDATE dictations d
SET critical_error_count = GREATEST(1, FLOOR(COALESCE(d.sentences_count, 0) / 2.0)::int)
WHERE (d.critical_error_count IS NULL OR d.critical_error_count = 0)
  AND d.critical_error_author_overridden = FALSE
  AND COALESCE(d.sentences_count, 0) > 0;

-- 2) users
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS use_forgetting_curve BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN users.use_forgetting_curve IS 'FALSE = max_goal goal0 (одно усвоение); TRUE = max_goal goal4 (полный цикл кривой)';

-- 3) dictation_work
CREATE TABLE IF NOT EXISTS dictation_work (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dictation_id INTEGER NOT NULL REFERENCES dictations(id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'in_progress',
    critical_error_count INTEGER NOT NULL DEFAULT 0,
    max_goal TEXT NOT NULL DEFAULT 'goal0',
    current_goal TEXT NOT NULL DEFAULT 'training',
    start_date TIMESTAMP,
    goal0_result_datetime TIMESTAMP,
    goal0_result INTEGER,
    goal1_result_datetime TIMESTAMP,
    goal1_result INTEGER,
    goal2_result_datetime TIMESTAMP,
    goal2_result INTEGER,
    goal3_result_datetime TIMESTAMP,
    goal3_result INTEGER,
    goal4_result_datetime TIMESTAMP,
    goal4_result INTEGER,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_dictation_work_user_dictation UNIQUE (user_id, dictation_id),
    CONSTRAINT chk_dictation_work_state
        CHECK (state IN ('in_progress', 'closed', 'paused', 'failed')),
    CONSTRAINT chk_dictation_work_max_goal
        CHECK (max_goal IN ('goal0', 'goal4')),
    CONSTRAINT chk_dictation_work_current_goal
        CHECK (current_goal IN ('training', 'goal0', 'goal1', 'goal2', 'goal3', 'goal4'))
);

COMMENT ON TABLE dictation_work IS 'Работа ученика над диктантом (кривая забывания), не более одной записи на связку user <-> dictation';
COMMENT ON COLUMN dictation_work.state IS 'in_progress / closed / paused / failed';
COMMENT ON COLUMN dictation_work.critical_error_count IS 'Снимок порога ошибок из dictations.critical_error_count на момент старта записи';
COMMENT ON COLUMN dictation_work.max_goal IS 'До какой цели доводим: goal0 (одно усвоение) или goal4 (полный цикл)';
COMMENT ON COLUMN dictation_work.current_goal IS 'Текущая точка кривой: training / goal0..goal4';
COMMENT ON COLUMN dictation_work.start_date IS 'Момент старта кривой (усвоение, цель 0)';
COMMENT ON COLUMN dictation_work.goal0_result_datetime IS 'Дата/время достижения цели 0 (NULL = не достигнута)';
COMMENT ON COLUMN dictation_work.goal0_result IS 'Результат цели 0: -1 не выполнено, 0 выполнено с 0 ошибок, N — количество ошибок';

CREATE INDEX IF NOT EXISTS idx_dictation_work_user ON dictation_work(user_id);
CREATE INDEX IF NOT EXISTS idx_dictation_work_dictation ON dictation_work(dictation_id);

-- 4) plan_user — задания учителя на ученика (по одной строке на ученика)
CREATE TABLE IF NOT EXISTS plan_user (
    id SERIAL PRIMARY KEY,
    teacher_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
    dictation_id INTEGER NOT NULL REFERENCES dictations(id) ON DELETE CASCADE,
    assigned_date DATE NOT NULL,
    done_date TIMESTAMP,
    state TEXT NOT NULL DEFAULT 'in_work',
    cancelled_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_plan_user_state
        CHECK (state IN ('in_work', 'done', 'cancelled'))
);

COMMENT ON TABLE plan_user IS 'Задания учителя на ученика: дата постановки, дата выполнения, состояние';
COMMENT ON COLUMN plan_user.assigned_date IS 'Дата постановки задания';
COMMENT ON COLUMN plan_user.done_date IS 'Дата/время выполнения (достижение max_goal)';
COMMENT ON COLUMN plan_user.state IS 'in_work / done / cancelled';
COMMENT ON COLUMN plan_user.cancelled_at IS 'Момент мягкой отмены задания';

CREATE INDEX IF NOT EXISTS idx_plan_user_student_dictation ON plan_user(student_user_id, dictation_id);
CREATE INDEX IF NOT EXISTS idx_plan_user_teacher ON plan_user(teacher_user_id);
CREATE INDEX IF NOT EXISTS idx_plan_user_group ON plan_user(group_id);
CREATE INDEX IF NOT EXISTS idx_plan_user_state ON plan_user(state);

-- 5) Удаление устаревших таблиц (данных для сохранения там нет).
DROP TABLE IF EXISTS plan_tasks CASCADE;
DROP TABLE IF EXISTS assignments CASCADE;

COMMIT;
