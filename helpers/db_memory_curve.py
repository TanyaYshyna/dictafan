"""
Кривая забывания Эппингаузера (механизм запоминания) — v2.

Хранит состояние работы ученика над диктантом в таблице `dictation_work`
(не более одной записи на связку user <-> dictation).

Интервалы — константа `INTERVALS = [1, 2, 7, 30]` (дней от предыдущей цели).
Накопленные смещения от `start_date`: 0, 1, 3, 10, 40 дней.

Цели 0..4. Для каждой хранится пара:
- `goalN_result_datetime` — дата/время достижения цели (NULL = не достигнута);
- `goalN_result` — результат: -1 не выполнено, 0 выполнено с 0 ошибок, N — ошибки.

Дополнительно:
- `critical_error_count` — снимок порога из `dictations` на момент старта записи
  (чтобы при расчётах не поднимать таблицу диктантов).
- `max_goal` — `goal0` (одно усвоение) или `goal4` (полный цикл).
- `current_goal` — денормализованный указатель этапа: `training` / `goal0..goal4`.

Состояния записи (`state`):
- `in_progress` — в работе (активная кривая);
- `closed` — достигнута цель (`max_goal`);
- `paused` — приостановлено (ученик отключил контроль качества);
- `failed` — сорвалась (ошибки >= порога или начал неполное задание).

История процесса здесь НЕ ведётся — фактическая история выполнений живёт
в `history_by_day`.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any, Optional

from helpers.db import get_db_connection
from psycopg2.extras import RealDictCursor

# Интервалы между целями (дней): цель 1 — через 1 день, 2 — через 2 дня,
# 3 — через 7 дней, 4 — через 30 дней после предыдущей.
INTERVALS = [1, 2, 7, 30]

# Накопленные смещения от start_date для каждой цели (0..4).
CUMULATIVE_OFFSETS = [0, 1, 3, 10, 40]

GOAL_COUNT = 5

STATE_IN_PROGRESS = 'in_progress'
STATE_CLOSED = 'closed'
STATE_PAUSED = 'paused'
STATE_FAILED = 'failed'

MAX_GOAL_GOAL0 = 'goal0'
MAX_GOAL_GOAL4 = 'goal4'

CURRENT_GOAL_TRAINING = 'training'


def _normalize_dictation_id(dictation_id) -> int:
    """Приводит dictation_id (int или 'dict_<id>') к целому числу."""
    if isinstance(dictation_id, str) and dictation_id.startswith('dict_'):
        return int(dictation_id.replace('dict_', ''))
    return int(dictation_id)


def _iso(value) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def _row_to_dict(row: dict) -> dict:
    """Преобразует запись таблицы в удобный для API вид."""
    if not row:
        return None
    goals = []
    for i in range(GOAL_COUNT):
        goals.append({
            'goal': i,
            'result_datetime': _iso(row.get(f'goal{i}_result_datetime')),
            'result': row.get(f'goal{i}_result'),
        })
    return {
        'id': row.get('id'),
        'user_id': row.get('user_id'),
        'dictation_id': row.get('dictation_id'),
        'state': row.get('state'),
        'critical_error_count': row.get('critical_error_count'),
        'max_goal': row.get('max_goal'),
        'current_goal': row.get('current_goal'),
        'start_date': _iso(row.get('start_date')),
        'goals': goals,
        'created_at': _iso(row.get('created_at')),
        'updated_at': _iso(row.get('updated_at')),
    }


def _goal_datetime_col(i: int) -> str:
    return f'goal{i}_result_datetime'


def _goal_result_col(i: int) -> str:
    return f'goal{i}_result'


def _use_forgetting_curve(user_id: int) -> bool:
    """Возвращает use_forgetting_curve пользователя (max_goal: TRUE = goal4)."""
    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT COALESCE(use_forgetting_curve, TRUE) AS v FROM users WHERE id = %s",
                (int(user_id),),
            )
            row = cur.fetchone()
            return bool(row[0]) if row else True
    except Exception:
        # Колонки может ещё не быть — считаем механизм включённым (goal4).
        return True
    finally:
        conn.close()


def get_critical_error_count(dictation_id: int) -> int:
    """Возвращает порог критических ошибок для диктанта."""
    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT COALESCE(critical_error_count, 0) AS v FROM dictations WHERE id = %s",
                (int(dictation_id),),
            )
            row = cur.fetchone()
            return int(row[0] or 0) if row else 0
    except Exception:
        return 0
    finally:
        conn.close()


def get_effective_max_goal(user_id: int, dictation_id) -> str:
    """До какой цели доводим работу: из dictation_work, иначе из use_forgetting_curve."""
    dictation_id = _normalize_dictation_id(dictation_id)
    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT max_goal FROM dictation_work WHERE user_id = %s AND dictation_id = %s",
                (int(user_id), dictation_id),
            )
            row = cur.fetchone()
            if row is not None:
                return row[0] if row[0] in (MAX_GOAL_GOAL0, MAX_GOAL_GOAL4) else MAX_GOAL_GOAL0
    except Exception:
        pass
    finally:
        conn.close()
    return MAX_GOAL_GOAL4 if _use_forgetting_curve(user_id) else MAX_GOAL_GOAL0


def get_state(user_id: int, dictation_id) -> Optional[dict]:
    """Получить состояние работы для связки user <-> dictation."""
    dictation_id = _normalize_dictation_id(dictation_id)
    conn = get_db_connection()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """
                SELECT id, user_id, dictation_id, state, critical_error_count,
                       max_goal, current_goal, start_date,
                       goal0_result_datetime, goal0_result,
                       goal1_result_datetime, goal1_result,
                       goal2_result_datetime, goal2_result,
                       goal3_result_datetime, goal3_result,
                       goal4_result_datetime, goal4_result,
                       created_at, updated_at
                FROM dictation_work
                WHERE user_id = %s AND dictation_id = %s
                """,
                (int(user_id), dictation_id),
            )
            row = cur.fetchone()
            return _row_to_dict(row)
    except Exception:
        return None
    finally:
        conn.close()


def list_states_for_user(user_id: int) -> list[dict]:
    """Все записи работы для пользователя."""
    conn = get_db_connection()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """
                SELECT id, user_id, dictation_id, state, critical_error_count,
                       max_goal, current_goal, start_date,
                       goal0_result_datetime, goal0_result,
                       goal1_result_datetime, goal1_result,
                       goal2_result_datetime, goal2_result,
                       goal3_result_datetime, goal3_result,
                       goal4_result_datetime, goal4_result,
                       created_at, updated_at
                FROM dictation_work
                WHERE user_id = %s
                ORDER BY dictation_id ASC
                """,
                (int(user_id),),
            )
            return [_row_to_dict(r) for r in cur.fetchall()]
    except Exception:
        return []
    finally:
        conn.close()


def _plan_datetime(start_date: datetime, goal: int) -> datetime:
    """Плановая дата цели goal от start_date.

    Цель 0 — момент усвоения (start_date).
    Цель 1 — следующий день, но не раньше чем +12 часов от цели 0.
    Цели 2–4 — начало соответствующего дня (время всегда 00:00).
    """
    if goal == 0:
        return start_date
    if goal == 1:
        next_day_start = (start_date + timedelta(days=1)).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        plus_12h = start_date + timedelta(hours=12)
        return max(next_day_start, plus_12h)
    day = start_date + timedelta(days=CUMULATIVE_OFFSETS[goal])
    return day.replace(hour=0, minute=0, second=0, microsecond=0)


def _next_goal_index(row: dict) -> int:
    """Индекс первой недостигнутой цели (0..4) или -1, если все достигнуты."""
    for i in range(GOAL_COUNT):
        if row.get(f'goal{i}_result_datetime') is None:
            return i
    return -1


def _highest_goal_index(row: dict) -> int:
    """Индекс последней достигнутой цели или -1, если ни одна не достигнута."""
    highest = -1
    for i in range(GOAL_COUNT):
        if row.get(f'goal{i}_result_datetime') is not None:
            highest = i
    return highest


def _goal_name(index: int) -> str:
    return CURRENT_GOAL_TRAINING if index < 0 else f'goal{index}'


def _clear_goals(cur, user_id: int, dictation_id: int) -> None:
    """Сбрасывает все цели и start_date (переучивание)."""
    sets = []
    params = [int(user_id), int(dictation_id)]
    for i in range(GOAL_COUNT):
        sets.append(f"goal{i}_result_datetime = NULL")
        sets.append(f"goal{i}_result = NULL")
    cur.execute(
        f"""
        UPDATE dictation_work
        SET {', '.join(sets)}, start_date = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = %s AND dictation_id = %s
        """,
        params,
    )


def _set_goal(cur, user_id: int, dictation_id: int, goal: int, when: datetime, result: int) -> None:
    cur.execute(
        f"""
        UPDATE dictation_work
        SET {_goal_datetime_col(goal)} = %s,
            {_goal_result_col(goal)} = %s,
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = %s AND dictation_id = %s
        """,
        (when, int(result), int(user_id), int(dictation_id)),
    )


def _set_current_goal(cur, user_id: int, dictation_id: int, current_goal: str) -> None:
    cur.execute(
        """
        UPDATE dictation_work
        SET current_goal = %s, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = %s AND dictation_id = %s
        """,
        (current_goal, int(user_id), int(dictation_id)),
    )


def process_full_completion(user_id: int, dictation_id, mistake_count: int) -> dict:
    """Обработать полное завершение диктанта (медаль).

    Вызывается после того, как success сохранён в history_by_day.

    Возвращает словарь с итоговым состоянием и флагами для UI:
    - `state`: текущее состояние записи;
    - `needs_confirmation`: True, если запись была closed и нужно спросить
      «подтверждаю, что помню / новый старт»;
    - `early_success`: True, если успех пришёл раньше срока следующей цели;
    - `reset`: True, если произошёл сброс достижений (сорвалась);
    - `next_goal_date`: плановая дата следующей цели (если применимо);
    - `state_row`: запись после обработки.
    """
    dictation_id = _normalize_dictation_id(dictation_id)
    mistake_count = int(mistake_count or 0)

    threshold = get_critical_error_count(dictation_id)
    max_goal = MAX_GOAL_GOAL4 if _use_forgetting_curve(user_id) else MAX_GOAL_GOAL0
    now = datetime.now()

    conn = get_db_connection()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """
                SELECT id, user_id, dictation_id, state, critical_error_count,
                       max_goal, current_goal, start_date,
                       goal0_result_datetime, goal0_result,
                       goal1_result_datetime, goal1_result,
                       goal2_result_datetime, goal2_result,
                       goal3_result_datetime, goal3_result,
                       goal4_result_datetime, goal4_result,
                       created_at, updated_at
                FROM dictation_work
                WHERE user_id = %s AND dictation_id = %s
                """,
                (int(user_id), dictation_id),
            )
            row = cur.fetchone()

            success = threshold > 0 and mistake_count <= threshold

            # Случай 1: записи нет вообще.
            if row is None:
                if success:
                    # Если пользователь уже сменил max_goal без записи —
                    # его выбор мог быть сохранён как paused-запись; её нет,
                    # поэтому используем значение из профиля.
                    state = STATE_CLOSED if max_goal == MAX_GOAL_GOAL0 else STATE_IN_PROGRESS
                    cur.execute(
                        """
                        INSERT INTO dictation_work
                            (user_id, dictation_id, state, critical_error_count,
                             max_goal, current_goal, start_date,
                             goal0_result_datetime, goal0_result, created_at, updated_at)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                        ON CONFLICT (user_id, dictation_id)
                        DO UPDATE SET
                            state = EXCLUDED.state,
                            critical_error_count = EXCLUDED.critical_error_count,
                            max_goal = EXCLUDED.max_goal,
                            current_goal = EXCLUDED.current_goal,
                            start_date = EXCLUDED.start_date,
                            goal0_result_datetime = EXCLUDED.goal0_result_datetime,
                            goal0_result = EXCLUDED.goal0_result,
                            updated_at = CURRENT_TIMESTAMP
                        """,
                        (int(user_id), dictation_id, state, threshold, max_goal,
                         'goal0', now, now, mistake_count),
                    )
                    conn.commit()
                    return _completion_result(
                        user_id, dictation_id, now,
                        needs_confirmation=False, early_success=False, reset=False,
                    )
                # Провал без записи — ничего не заводим.
                conn.commit()
                return {
                    'state': None, 'needs_confirmation': False, 'early_success': False,
                    'reset': False, 'next_goal_date': None, 'state_row': None,
                }

            state = row['state']
            start_date = row['start_date']
            # Снимок порога в записи имеет приоритет; если его нет — берём свежий.
            effective_threshold = int(row.get('critical_error_count') or 0) or threshold

            # Случай 2: paused → возврат в in_progress при успехе.
            if state == STATE_PAUSED:
                if success:
                    _clear_goals(cur, user_id, dictation_id)
                    cur.execute(
                        """
                        UPDATE dictation_work
                        SET state = %s, start_date = %s, updated_at = CURRENT_TIMESTAMP
                        WHERE user_id = %s AND dictation_id = %s
                        """,
                        (STATE_IN_PROGRESS, now, int(user_id), dictation_id),
                    )
                    _set_goal(cur, user_id, dictation_id, 0, now, mistake_count)
                    _set_current_goal(cur, user_id, dictation_id, 'goal0')
                    if row['max_goal'] == MAX_GOAL_GOAL0:
                        cur.execute(
                            """
                            UPDATE dictation_work SET state = %s, updated_at = CURRENT_TIMESTAMP
                            WHERE user_id = %s AND dictation_id = %s
                            """,
                            (STATE_CLOSED, int(user_id), dictation_id),
                        )
                    conn.commit()
                    return _completion_result(
                        user_id, dictation_id, now,
                        needs_confirmation=False, early_success=False, reset=False,
                    )
                conn.commit()
                return _completion_result(
                    user_id, dictation_id, start_date,
                    needs_confirmation=False, early_success=False, reset=False,
                )

            # Случай 3: failed → при успехе переводим в in_progress (goal0 заново).
            if state == STATE_FAILED:
                if success:
                    _clear_goals(cur, user_id, dictation_id)
                    cur.execute(
                        """
                        UPDATE dictation_work
                        SET state = %s, start_date = %s, updated_at = CURRENT_TIMESTAMP
                        WHERE user_id = %s AND dictation_id = %s
                        """,
                        (STATE_IN_PROGRESS, now, int(user_id), dictation_id),
                    )
                    _set_goal(cur, user_id, dictation_id, 0, now, mistake_count)
                    _set_current_goal(cur, user_id, dictation_id, 'goal0')
                    if row['max_goal'] == MAX_GOAL_GOAL0:
                        cur.execute(
                            """
                            UPDATE dictation_work SET state = %s, updated_at = CURRENT_TIMESTAMP
                            WHERE user_id = %s AND dictation_id = %s
                            """,
                            (STATE_CLOSED, int(user_id), dictation_id),
                        )
                    conn.commit()
                    return _completion_result(
                        user_id, dictation_id, now,
                        needs_confirmation=False, early_success=False, reset=False,
                    )
                conn.commit()
                return _completion_result(
                    user_id, dictation_id, start_date,
                    needs_confirmation=False, early_success=False, reset=False,
                )

            # Случай 4: провал (ошибки > порога).
            if effective_threshold > 0 and mistake_count > effective_threshold:
                _clear_goals(cur, user_id, dictation_id)
                cur.execute(
                    """
                    UPDATE dictation_work
                    SET state = %s, updated_at = CURRENT_TIMESTAMP
                    WHERE user_id = %s AND dictation_id = %s
                    """,
                    (STATE_FAILED, int(user_id), dictation_id),
                )
                _set_current_goal(cur, user_id, dictation_id, CURRENT_GOAL_TRAINING)
                conn.commit()
                return _completion_result(
                    user_id, dictation_id, None,
                    needs_confirmation=False, early_success=False, reset=True,
                )

            # Случай 5: closed → спросить «помню / новый старт».
            if state == STATE_CLOSED:
                conn.commit()
                return _completion_result(
                    user_id, dictation_id, start_date,
                    needs_confirmation=True, early_success=False, reset=False,
                )

            # Случай 6: in_progress + успех (ошибки <= порога).
            next_goal = _next_goal_index(row)
            if next_goal < 0:
                # Все цели уже достигнуты, но state не closed — закрываем.
                cur.execute(
                    """
                    UPDATE dictation_work
                    SET state = %s, updated_at = CURRENT_TIMESTAMP
                    WHERE user_id = %s AND dictation_id = %s
                    """,
                    (STATE_CLOSED, int(user_id), dictation_id),
                )
                conn.commit()
                return _completion_result(
                    user_id, dictation_id, start_date,
                    needs_confirmation=False, early_success=False, reset=False,
                )

            if next_goal == 0:
                # Цель 0 ещё не достигнута (сброшенная кривая) — фиксируем усвоение.
                _set_goal(cur, user_id, dictation_id, 0, now, mistake_count)
                cur.execute(
                    """
                    UPDATE dictation_work
                    SET state = %s, start_date = %s, updated_at = CURRENT_TIMESTAMP
                    WHERE user_id = %s AND dictation_id = %s
                    """,
                    (STATE_IN_PROGRESS, now, int(user_id), dictation_id),
                )
                _set_current_goal(cur, user_id, dictation_id, 'goal0')
                if row['max_goal'] == MAX_GOAL_GOAL0:
                    cur.execute(
                        """
                        UPDATE dictation_work SET state = %s, updated_at = CURRENT_TIMESTAMP
                        WHERE user_id = %s AND dictation_id = %s
                        """,
                        (STATE_CLOSED, int(user_id), dictation_id),
                    )
                conn.commit()
                return _completion_result(
                    user_id, dictation_id, now,
                    needs_confirmation=False, early_success=False, reset=False,
                )

            # Определяем, какие цели уже «по сроку».
            base = start_date if start_date else now
            due_count = 0
            for i in range(1, GOAL_COUNT):
                if _plan_datetime(base, i) <= now:
                    due_count = i
                else:
                    break

            if due_count >= next_goal:
                # Вовремя/после: засчитываем цели next_goal..min(due_count, 4).
                last = min(due_count, GOAL_COUNT - 1)
                for i in range(next_goal, last + 1):
                    _set_goal(cur, user_id, dictation_id, i, now, mistake_count)
                if row['max_goal'] == MAX_GOAL_GOAL0 or last == GOAL_COUNT - 1:
                    cur.execute(
                        """
                        UPDATE dictation_work
                        SET state = %s, updated_at = CURRENT_TIMESTAMP
                        WHERE user_id = %s AND dictation_id = %s
                        """,
                        (STATE_CLOSED, int(user_id), dictation_id),
                    )
                    _set_current_goal(cur, user_id, dictation_id, _goal_name(last))
                else:
                    _set_current_goal(cur, user_id, dictation_id, _goal_name(last))
                conn.commit()
                return _completion_result(
                    user_id, dictation_id, base,
                    needs_confirmation=False, early_success=False, reset=False,
                )

            # Ранний успех: следующая цель ещё не наступила — переназначаем даты
            # от нового момента, не трогая уже достигнутые цели.
            cur.execute(
                """
                UPDATE dictation_work
                SET start_date = %s, updated_at = CURRENT_TIMESTAMP
                WHERE user_id = %s AND dictation_id = %s
                """,
                (now, int(user_id), dictation_id),
            )
            conn.commit()
            return _completion_result(
                user_id, dictation_id, now,
                needs_confirmation=False, early_success=True, reset=False,
            )
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _completion_result(
    user_id: int,
    dictation_id: int,
    start_date: Optional[datetime],
    *,
    needs_confirmation: bool,
    early_success: bool,
    reset: bool,
) -> dict:
    state_row = get_state(user_id, dictation_id)
    next_goal_date = None
    if start_date is not None and state_row and state_row['state'] == STATE_IN_PROGRESS:
        for i in range(GOAL_COUNT):
            if state_row['goals'][i]['result_datetime'] is None:
                next_goal_date = _iso(_plan_datetime(start_date, i))
                break
    return {
        'state': state_row['state'] if state_row else None,
        'needs_confirmation': needs_confirmation,
        'early_success': early_success,
        'reset': reset,
        'next_goal_date': next_goal_date,
        'state_row': state_row,
    }


def set_paused(user_id: int, dictation_id, paused: bool) -> Optional[dict]:
    """Переключает учёт для связки: True = paused (пауза), False = in_progress.

    Если записи нет — при отключении учёта создаёт запись paused
    (чтобы «в плане запись не появлялась», а в книге был circle-pause).
    """
    dictation_id = _normalize_dictation_id(dictation_id)
    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id FROM dictation_work
                WHERE user_id = %s AND dictation_id = %s
                """,
                (int(user_id), dictation_id),
            )
            exists = cur.fetchone() is not None

            target_state = STATE_PAUSED if paused else STATE_IN_PROGRESS

            if exists:
                cur.execute(
                    """
                    UPDATE dictation_work
                    SET state = %s, updated_at = CURRENT_TIMESTAMP
                    WHERE user_id = %s AND dictation_id = %s
                    """,
                    (target_state, int(user_id), dictation_id),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO dictation_work
                        (user_id, dictation_id, state, created_at, updated_at)
                    VALUES (%s, %s, %s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    """,
                    (int(user_id), dictation_id, target_state),
                )
            conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return get_state(user_id, dictation_id)


# Обратная совместимость: старые вызовы routes/memory_curve.py используют set_not_tracking.
set_not_tracking = set_paused


def set_max_goal(user_id: int, dictation_id, max_goal: str) -> Optional[dict]:
    """Устанавливает max_goal (goal0 / goal4) для связки.

    Используется кнопкой brain-circuit / brain-off в настройках диктанта.
    Если записи нет — создаёт запись `paused` с `current_goal = training`,
    чтобы сохранить выбор до первого полного завершения (при первом успехе
    запись переходит в in_progress с сохранённым max_goal).
    """
    dictation_id = _normalize_dictation_id(dictation_id)
    if max_goal not in (MAX_GOAL_GOAL0, MAX_GOAL_GOAL4):
        max_goal = MAX_GOAL_GOAL4

    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id FROM dictation_work
                WHERE user_id = %s AND dictation_id = %s
                """,
                (int(user_id), dictation_id),
            )
            exists = cur.fetchone() is not None

            if exists:
                cur.execute(
                    """
                    UPDATE dictation_work
                    SET max_goal = %s, updated_at = CURRENT_TIMESTAMP
                    WHERE user_id = %s AND dictation_id = %s
                    """,
                    (max_goal, int(user_id), dictation_id),
                )
                # Понижение до goal0 при уже достигнутой цели 0 → закрываем.
                if max_goal == MAX_GOAL_GOAL0:
                    cur.execute(
                        """
                        UPDATE dictation_work
                        SET state = %s, updated_at = CURRENT_TIMESTAMP
                        WHERE user_id = %s AND dictation_id = %s
                          AND goal0_result_datetime IS NOT NULL
                          AND state = %s
                        """,
                        (STATE_CLOSED, int(user_id), dictation_id, STATE_IN_PROGRESS),
                    )
            else:
                threshold = get_critical_error_count(dictation_id)
                cur.execute(
                    """
                    INSERT INTO dictation_work
                        (user_id, dictation_id, state, critical_error_count,
                         max_goal, current_goal, created_at, updated_at)
                    VALUES (%s, %s, %s, %s, %s, %s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    """,
                    (int(user_id), dictation_id, STATE_PAUSED, threshold,
                     max_goal, CURRENT_GOAL_TRAINING),
                )
            conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return get_state(user_id, dictation_id)


def reset_curve(user_id: int, dictation_id) -> Optional[dict]:
    """Новый старт: сбросить все цели и перевести запись в in_progress."""
    dictation_id = _normalize_dictation_id(dictation_id)
    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id FROM dictation_work
                WHERE user_id = %s AND dictation_id = %s
                """,
                (int(user_id), dictation_id),
            )
            exists = cur.fetchone() is not None
            if exists:
                _clear_goals(cur, user_id, dictation_id)
                cur.execute(
                    """
                    UPDATE dictation_work
                    SET state = %s, updated_at = CURRENT_TIMESTAMP
                    WHERE user_id = %s AND dictation_id = %s
                    """,
                    (STATE_IN_PROGRESS, int(user_id), dictation_id),
                )
                _set_current_goal(cur, user_id, dictation_id, CURRENT_GOAL_TRAINING)
            conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return get_state(user_id, dictation_id)


def mark_partial_start(user_id: int, dictation_id) -> Optional[dict]:
    """Сброс достижений при старте неполного задания (упражнение/подмножество).

    Согласно модели (§7.3/§8): неполное прохождение диктанта считается
    срывом полного цикла — существующая запись переводится в `failed`,
    цели очищаются, указатель этапа сбрасывается в `training`.
    Если записи нет — no-op (как и случай «fail без записи» в
    `process_full_completion`).
    """
    dictation_id = _normalize_dictation_id(dictation_id)
    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id FROM dictation_work
                WHERE user_id = %s AND dictation_id = %s
                """,
                (int(user_id), dictation_id),
            )
            exists = cur.fetchone() is not None
            if exists:
                _clear_goals(cur, user_id, dictation_id)
                cur.execute(
                    """
                    UPDATE dictation_work
                    SET state = %s, updated_at = CURRENT_TIMESTAMP
                    WHERE user_id = %s AND dictation_id = %s
                    """,
                    (STATE_FAILED, int(user_id), dictation_id),
                )
                _set_current_goal(cur, user_id, dictation_id, CURRENT_GOAL_TRAINING)
            conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return get_state(user_id, dictation_id)


def get_book_goal0_progress(user_id: int, book_id: int) -> dict:
    """Прогресс книги по цели 0.

    Возвращает {'done_rows': int, 'total_rows': int}, где:
    - done_rows  — суммарное число строк (предложений) в диктантах книги,
      у которых цель 0 выполнена (goal0_result_datetime IS NOT NULL);
    - total_rows — суммарное число строк во всех диктантах книги.
    """
    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    COALESCE(SUM(
                        CASE WHEN dw.goal0_result_datetime IS NOT NULL
                             THEN COALESCE(d.sentences_count, 0)
                             ELSE 0 END
                    ), 0) AS done_rows,
                    COALESCE(SUM(COALESCE(d.sentences_count, 0)), 0) AS total_rows
                FROM book_dictations bd
                JOIN dictations d ON d.id = bd.dictation_id
                LEFT JOIN dictation_work dw
                       ON dw.dictation_id = bd.dictation_id
                      AND dw.user_id = %s
                WHERE bd.book_id = %s
                """,
                (int(user_id), int(book_id)),
            )
            row = cur.fetchone()
            return {
                'done_rows': int(row[0] or 0),
                'total_rows': int(row[1] or 0),
            }
    except Exception:
        return {'done_rows': 0, 'total_rows': 0}
    finally:
        conn.close()
