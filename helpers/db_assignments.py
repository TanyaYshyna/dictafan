from __future__ import annotations

import logging
import time
from datetime import date, datetime, timedelta
from typing import Any, Optional

from .db import get_db_cursor
from .db_memory_curve import CUMULATIVE_OFFSETS, GOAL_COUNT, _row_to_dict


logger = logging.getLogger(__name__)


def _parse_date(value: Any) -> Optional[date]:
    if value is None or value == "":
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, str):
        # ожидаем YYYY-MM-DD
        return datetime.fromisoformat(value).date()
    raise ValueError("Invalid date")


def _ensure_teacher_of_group(cur, group_id: int, teacher_user_id: int) -> None:
    cur.execute(
        """
        SELECT 1
        FROM groups g
        WHERE g.id = %s
          AND g.teacher_id = %s
          AND g.archived_at IS NULL
        """,
        (group_id, teacher_user_id),
    )
    if not cur.fetchone():
        raise PermissionError("Not a group teacher")


def _curve_date_for_state(state_row: Optional[dict]) -> Optional[str]:
    """Дата ближайшей невыполненной цели кривой (для «второй» даты в плане).

    None, если записи нет, состояние не in_progress (paused/closed/failed),
    нет start_date или все цели уже достигнуты.
    """
    if not state_row:
        return None
    if state_row.get("state") != "in_progress":
        return None
    start = state_row.get("start_date")
    if not start:
        return None
    try:
        start_dt = datetime.fromisoformat(str(start))
    except Exception:
        return None
    goals = state_row.get("goals") or []
    for i in range(GOAL_COUNT):
        g = goals[i] if i < len(goals) else None
        if not (g and g.get("result_datetime")):
            return (start_dt + timedelta(days=CUMULATIVE_OFFSETS[i])).date().isoformat()
    return None


def _iso(value) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return str(value)


def _dictation_cover_url(language_code, dictation_id, cover_filename) -> str:
    try:
        from routes.index import get_cover_url_for_id

        return get_cover_url_for_id(
            f"dict_{dictation_id}", language_code,
            cover_filename=cover_filename,
        )
    except Exception:
        return f"/static/data/covers/cover_{(language_code or 'en')}.webp"


def _row_to_plan_user(r: dict) -> dict:
    return {
        'id': int(r.get('id')),
        'teacher_user_id': int(r.get('teacher_user_id')) if r.get('teacher_user_id') is not None else None,
        'student_user_id': int(r.get('student_user_id')) if r.get('student_user_id') is not None else None,
        'group_id': int(r.get('group_id')) if r.get('group_id') is not None else None,
        'dictation_id': int(r.get('dictation_id')) if r.get('dictation_id') is not None else None,
        'assigned_date': _iso(r.get('assigned_date')),
        'done_date': _iso(r.get('done_date')),
        'state': r.get('state'),
        'cancelled_at': _iso(r.get('cancelled_at')),
        'created_at': _iso(r.get('created_at')),
        'updated_at': _iso(r.get('updated_at')),
    }


# ---------------------------------------------------------------------------
# Учитель: список заданий группы (одна строка plan_user на ученика)
# ---------------------------------------------------------------------------

def list_group_assignments_for_teacher(group_id: int, teacher_user_id: int, *, include_archived: bool = False) -> list[dict]:
    """Задания группы (plan_user) с информацией об ученике и диктанте."""
    conn, cur = get_db_cursor()
    try:
        _ensure_teacher_of_group(cur, int(group_id), int(teacher_user_id))

        state_filter = "" if include_archived else "AND pu.state = 'in_work'"
        cur.execute(
            f"""
            SELECT pu.id, pu.teacher_user_id, pu.student_user_id, pu.group_id,
                   pu.dictation_id, pu.assigned_date, pu.done_date, pu.state,
                   pu.cancelled_at, pu.created_at, pu.updated_at,
                   u.username AS student_username,
                   g.title AS group_title,
                   d.title AS dictation_title,
                   d.language_code AS dictation_language_code,
                   d.level AS dictation_level,
                   d.sentences_count AS dictation_sentences_count,
                   d.cover_filename AS dictation_cover_filename
            FROM plan_user pu
            JOIN users u ON u.id = pu.student_user_id
            JOIN groups g ON g.id = pu.group_id
            JOIN dictations d ON d.id = pu.dictation_id
            WHERE pu.group_id = %s
              AND g.teacher_id = %s
              {state_filter}
            ORDER BY pu.assigned_date DESC, pu.id DESC
            """,
            (int(group_id), int(teacher_user_id)),
        )
        rows = cur.fetchall() or []
        result: list[dict] = []
        for r in rows:
            a = _row_to_plan_user(r)
            a['student_username'] = r.get('student_username') or ''
            a['group_title'] = r.get('group_title')
            a['dictation_title'] = r.get('dictation_title')
            a['dictation_language_code'] = r.get('dictation_language_code')
            a['dictation_level'] = r.get('dictation_level')
            a['dictation_sentences_count'] = int(r.get('dictation_sentences_count') or 0)
            a['dictation_cover_filename'] = r.get('dictation_cover_filename')
            a['dictation_cover_url'] = _dictation_cover_url(
                r.get('dictation_language_code'),
                a.get('dictation_id'),
                r.get('dictation_cover_filename'),
            )
            result.append(a)
        return result
    finally:
        cur.close()
        conn.close()


def create_plan_user_for_group(
    teacher_user_id: int,
    group_id: int,
    dictation_id: int,
    student_ids: list[int],
    assigned_date: Any,
) -> dict:
    """Fan-out: создать по строке plan_user на каждого выбранного ученика.

    Если для связки student <-> dictation уже есть активная (in_work) строка —
    обновляем её дату; иначе создаём новую.
    """
    if not isinstance(student_ids, (list, tuple, set)) or not student_ids:
        raise ValueError('student_ids is required')

    day_d = _parse_date(assigned_date)
    if not day_d:
        raise ValueError('assigned_date is required')

    try:
        students = sorted({int(x) for x in student_ids})
    except Exception:
        raise ValueError('student_ids must be int list')

    conn, cur = get_db_cursor()
    try:
        _ensure_teacher_of_group(cur, int(group_id), int(teacher_user_id))

        # Убеждаемся, что все выбранные ученики — активные участники группы.
        cur.execute(
            """
            SELECT student_user_id
            FROM group_students
            WHERE group_id = %s
              AND status = 'active'
              AND removed_at IS NULL
            """,
            (int(group_id),),
        )
        active = {int(r.get('student_user_id')) for r in (cur.fetchall() or [])}
        unknown = sorted(set(students) - active)
        if unknown:
            raise ValueError(f'Students not in group: {unknown}')

        created_ids: list[int] = []
        updated_ids: list[int] = []

        for sid in students:
            cur.execute(
                """
                SELECT id FROM plan_user
                WHERE student_user_id = %s AND dictation_id = %s AND state = 'in_work'
                ORDER BY id ASC
                LIMIT 1
                """,
                (sid, int(dictation_id)),
            )
            existing = cur.fetchone()
            if existing:
                existing_id = int(existing.get('id') if isinstance(existing, dict) else existing[0])
                cur.execute(
                    """
                    UPDATE plan_user
                    SET assigned_date = %s, updated_at = CURRENT_TIMESTAMP
                    WHERE id = %s
                    """,
                    (day_d, existing_id),
                )
                updated_ids.append(existing_id)
            else:
                cur.execute(
                    """
                    INSERT INTO plan_user
                        (teacher_user_id, student_user_id, group_id, dictation_id,
                         assigned_date, state, created_at, updated_at)
                    VALUES (%s, %s, %s, %s, %s, 'in_work', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    RETURNING id
                    """,
                    (int(teacher_user_id), sid, int(group_id), int(dictation_id), day_d),
                )
                row = cur.fetchone()
                if row is not None:
                    created_ids.append(int(row.get('id') if isinstance(row, dict) else row[0]))

        conn.commit()
        return {
            'created_ids': created_ids,
            'updated_ids': updated_ids,
            'assigned_date': day_d.isoformat(),
        }
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        cur.close()
        conn.close()


def get_plan_user_assignment_for_teacher(assignment_id: int, teacher_user_id: int) -> dict:
    """Одна запись plan_user (редактор)."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT pu.id, pu.teacher_user_id, pu.student_user_id, pu.group_id,
                   pu.dictation_id, pu.assigned_date, pu.done_date, pu.state,
                   pu.cancelled_at, pu.created_at, pu.updated_at,
                   u.username AS student_username,
                   g.title AS group_title,
                   d.title AS dictation_title,
                   d.language_code AS dictation_language_code,
                   d.level AS dictation_level,
                   d.sentences_count AS dictation_sentences_count,
                   d.cover_filename AS dictation_cover_filename
            FROM plan_user pu
            JOIN users u ON u.id = pu.student_user_id
            JOIN groups g ON g.id = pu.group_id
            JOIN dictations d ON d.id = pu.dictation_id
            WHERE pu.id = %s
              AND g.teacher_id = %s
            """,
            (int(assignment_id), int(teacher_user_id)),
        )
        r = cur.fetchone() or None
        if not r:
            raise PermissionError("Forbidden")

        a = _row_to_plan_user(r)
        a['student_username'] = r.get('student_username') or ''
        a['group_title'] = r.get('group_title')
        a['dictation_title'] = r.get('dictation_title')
        a['dictation_language_code'] = r.get('dictation_language_code')
        a['dictation_level'] = r.get('dictation_level')
        a['dictation_sentences_count'] = int(r.get('dictation_sentences_count') or 0)
        a['dictation_cover_filename'] = r.get('dictation_cover_filename')
        a['dictation_cover_url'] = _dictation_cover_url(
            r.get('dictation_language_code'),
            a.get('dictation_id'),
            r.get('dictation_cover_filename'),
        )
        return a
    finally:
        cur.close()
        conn.close()


def update_plan_user_assignment_for_teacher(
    assignment_id: int,
    teacher_user_id: int,
    *,
    assigned_date: Any,
) -> dict:
    """Изменить дату постановки задания одной записи plan_user."""
    day_d = _parse_date(assigned_date)
    if not day_d:
        raise ValueError('assigned_date is required')

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT pu.id, pu.group_id
            FROM plan_user pu
            WHERE pu.id = %s
            """,
            (int(assignment_id),),
        )
        row = cur.fetchone() or None
        if not row:
            raise ValueError("Assignment not found")

        _ensure_teacher_of_group(cur, int(row.get('group_id')), int(teacher_user_id))

        cur.execute(
            """
            UPDATE plan_user
            SET assigned_date = %s, updated_at = CURRENT_TIMESTAMP
            WHERE id = %s
            """,
            (day_d, int(assignment_id)),
        )
        conn.commit()
    finally:
        cur.close()
        conn.close()

    return get_plan_user_assignment_for_teacher(int(assignment_id), int(teacher_user_id))


def cancel_plan_user_assignments(ids: list[int], teacher_user_id: int) -> int:
    """Мягкая отмена: state='cancelled' + cancelled_at (всех или выборочно)."""
    if not ids:
        return 0

    try:
        ids_int = [int(x) for x in ids]
    except Exception:
        raise ValueError('ids must be int list')

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            UPDATE plan_user pu
            SET state = 'cancelled',
                cancelled_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE pu.id = ANY(%s)
              AND EXISTS (
                SELECT 1 FROM groups g
                WHERE g.id = pu.group_id
                  AND g.teacher_id = %s
                  AND g.archived_at IS NULL
              )
            """,
            (ids_int, int(teacher_user_id)),
        )
        cancelled = int(cur.rowcount or 0)
        conn.commit()
        return cancelled
    finally:
        cur.close()
        conn.close()


# ---------------------------------------------------------------------------
# Ученик: план
# ---------------------------------------------------------------------------

def list_my_plan_user_assignments_for_student(student_user_id: int, *, for_date: Any) -> list[dict]:
    """План ученика: задания plan_user на дату + состояние кривой (dictation_work)."""
    t0 = time.perf_counter()
    target_date = _parse_date(for_date)
    if not target_date:
        raise ValueError("date is required")

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT pu.id, pu.teacher_user_id, pu.student_user_id, pu.group_id,
                   pu.dictation_id, pu.assigned_date, pu.done_date, pu.state,
                   pu.cancelled_at, pu.created_at, pu.updated_at,
                   g.title AS group_title,
                   d.title AS dictation_title,
                   d.language_code AS dictation_language_code,
                   d.level AS dictation_level,
                   d.sentences_count AS dictation_sentences_count,
                   d.cover_filename AS dictation_cover_filename
            FROM plan_user pu
            JOIN groups g ON g.id = pu.group_id
            JOIN dictations d ON d.id = pu.dictation_id
            WHERE pu.student_user_id = %s
              AND pu.assigned_date = %s
              AND pu.state = 'in_work'
              AND g.archived_at IS NULL
            ORDER BY pu.id ASC
            """,
            (int(student_user_id), target_date),
        )
        rows = cur.fetchall() or []

        dictation_ids: list[int] = []
        for r in rows:
            try:
                did = r.get('dictation_id')
                if did is not None:
                    dictation_ids.append(int(did))
            except Exception:
                pass

        # Состояния кривой для этих диктантов (одна запись на связку).
        states_by_dictation: dict[int, dict] = {}
        if dictation_ids:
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
                WHERE user_id = %s AND dictation_id = ANY(%s)
                """,
                (int(student_user_id), list(set(dictation_ids))),
            )
            for rr in cur.fetchall() or []:
                try:
                    states_by_dictation[int(rr.get('dictation_id'))] = _row_to_dict(rr)
                except Exception:
                    continue

        result: list[dict] = []
        for r in rows:
            a = _row_to_plan_user(r)
            a['group_title'] = r.get('group_title')
            a['dictation_title'] = r.get('dictation_title')
            a['dictation_language_code'] = r.get('dictation_language_code')
            a['dictation_level'] = r.get('dictation_level')
            a['dictation_sentences_count'] = int(r.get('dictation_sentences_count') or 0)
            a['dictation_cover_filename'] = r.get('dictation_cover_filename')
            a['dictation_cover_url'] = _dictation_cover_url(
                r.get('dictation_language_code'),
                a.get('dictation_id'),
                r.get('dictation_cover_filename'),
            )

            did = a.get('dictation_id')
            state_row = states_by_dictation.get(int(did) if did is not None else None)
            a['curve_state'] = state_row.get('state') if state_row else None
            a['curve_date'] = _curve_date_for_state(state_row)
            a['current_goal'] = state_row.get('current_goal') if state_row else None
            a['max_goal'] = state_row.get('max_goal') if state_row else None
            a['critical_error_count'] = state_row.get('critical_error_count') if state_row else None

            # done = план выполнен (done_date стоит) ИЛИ кривая закрыта.
            curve_closed = bool(state_row and state_row.get('state') == 'closed')
            a['done'] = 1 if (a.get('done_date') or curve_closed) else 0
            a['required_completions'] = 1
            a['mode'] = 'days'
            a['overdue'] = False

            result.append(a)

        try:
            logger.info(
                "[student_plan] /api/assignments/student/my user=%s date=%s items=%s total=%.1fms",
                student_user_id,
                target_date.isoformat(),
                len(result),
                (time.perf_counter() - t0) * 1000.0,
            )
        except Exception:
            pass

        return result
    finally:
        cur.close()
        conn.close()


# ---------------------------------------------------------------------------
# Учитель: журнал планов (зеркало таблицы plan_user) + сводка на дату
# ---------------------------------------------------------------------------

def list_plan_journal_for_teacher(
    teacher_user_id: int,
    *,
    group_id: Any = None,
    student_user_id: Any = None,
    date_from: Any = None,
    date_to: Any = None,
    dictation_id: Any = None,
) -> list[dict]:
    """Журнал планов: сквозной список plan_user учителя по всем его группам.

    Фильтры необязательные: группа, ученик, период (по assigned_date), диктант.
    Статус: "active" = state=in_work И assigned_date ещё не прошло (>= сегодня);
    иначе "inactive".
    """
    def _present(value: Any) -> bool:
        return value not in (None, "", "null", "undefined")

    conn, cur = get_db_cursor()
    try:
        conditions = ["g.teacher_id = %s"]
        params: list[Any] = [int(teacher_user_id)]

        if _present(group_id):
            conditions.append("pu.group_id = %s")
            params.append(int(group_id))
        if _present(student_user_id):
            conditions.append("pu.student_user_id = %s")
            params.append(int(student_user_id))
        if _present(dictation_id):
            conditions.append("pu.dictation_id = %s")
            params.append(int(dictation_id))

        if _present(date_from):
            df = _parse_date(date_from)
            if df:
                conditions.append("pu.assigned_date >= %s")
                params.append(df)
        if _present(date_to):
            dt = _parse_date(date_to)
            if dt:
                conditions.append("pu.assigned_date <= %s")
                params.append(dt)

        where = " AND ".join(conditions)
        cur.execute(
            f"""
            SELECT pu.id, pu.teacher_user_id, pu.student_user_id, pu.group_id,
                   pu.dictation_id, pu.assigned_date, pu.done_date, pu.state,
                   pu.cancelled_at, pu.created_at, pu.updated_at,
                   u.username AS student_username,
                   g.title AS group_title,
                   d.title AS dictation_title,
                   d.language_code AS dictation_language_code,
                   d.level AS dictation_level,
                   d.sentences_count AS dictation_sentences_count,
                   d.cover_filename AS dictation_cover_filename
            FROM plan_user pu
            JOIN users u ON u.id = pu.student_user_id
            JOIN groups g ON g.id = pu.group_id
            JOIN dictations d ON d.id = pu.dictation_id
            WHERE {where}
            ORDER BY pu.assigned_date DESC, pu.id DESC
            """,
            params,
        )
        rows = cur.fetchall() or []
        today = date.today()
        result: list[dict] = []
        for r in rows:
            a = _row_to_plan_user(r)
            a['student_username'] = r.get('student_username') or ''
            a['group_title'] = r.get('group_title')
            a['dictation_title'] = r.get('dictation_title')
            a['dictation_language_code'] = r.get('dictation_language_code')
            a['dictation_level'] = r.get('dictation_level')
            a['dictation_sentences_count'] = int(r.get('dictation_sentences_count') or 0)
            a['dictation_cover_filename'] = r.get('dictation_cover_filename')
            a['dictation_cover_url'] = _dictation_cover_url(
                r.get('dictation_language_code'),
                a.get('dictation_id'),
                r.get('dictation_cover_filename'),
            )
            a['dictation_number'] = a.get('dictation_id')
            a['start_date'] = a.get('assigned_date')
            a['close_date'] = a.get('done_date')

            assigned_d = _parse_date(r.get('assigned_date'))
            is_active = bool(
                a.get('state') == 'in_work'
                and assigned_d is not None
                and assigned_d >= today
            )
            a['status'] = 'active' if is_active else 'inactive'
            result.append(a)
        return result
    finally:
        cur.close()
        conn.close()


def list_teacher_day_summary(
    teacher_user_id: int,
    *,
    for_date: Any,
    group_id: Any = None,
    student_user_id: Any = None,
) -> dict:
    """Сводка на дату: актуальные задания выбранного юзера + повторения по кривой.

    По умолчанию выбранный юзер = сам учитель ("по себе").
    Возвращает {"assignments": [...], "curve_items": [...]}.
    """
    def _present(value: Any) -> bool:
        return value not in (None, "", "null", "undefined")

    target = _parse_date(for_date)
    if not target:
        raise ValueError("date is required")

    target_user_id = (
        int(student_user_id) if _present(student_user_id) else int(teacher_user_id)
    )

    conn, cur = get_db_cursor()
    try:
        group_cond = ""
        params: list[Any] = [target_user_id, target, int(teacher_user_id)]
        if _present(group_id):
            _ensure_teacher_of_group(cur, int(group_id), int(teacher_user_id))
            group_cond = "AND pu.group_id = %s"
            params.append(int(group_id))

        cur.execute(
            f"""
            SELECT pu.id, pu.teacher_user_id, pu.student_user_id, pu.group_id,
                   pu.dictation_id, pu.assigned_date, pu.done_date, pu.state,
                   pu.cancelled_at, pu.created_at, pu.updated_at,
                   u.username AS student_username,
                   g.title AS group_title,
                   d.title AS dictation_title,
                   d.language_code AS dictation_language_code,
                   d.level AS dictation_level,
                   d.sentences_count AS dictation_sentences_count,
                   d.cover_filename AS dictation_cover_filename
            FROM plan_user pu
            JOIN users u ON u.id = pu.student_user_id
            JOIN groups g ON g.id = pu.group_id
            JOIN dictations d ON d.id = pu.dictation_id
            WHERE pu.student_user_id = %s
              AND pu.assigned_date = %s
              AND pu.state = 'in_work'
              AND g.teacher_id = %s
              {group_cond}
            ORDER BY pu.id ASC
            """,
            params,
        )
        rows = cur.fetchall() or []
        assignments: list[dict] = []
        for r in rows:
            a = _row_to_plan_user(r)
            a['student_username'] = r.get('student_username') or ''
            a['group_title'] = r.get('group_title')
            a['dictation_title'] = r.get('dictation_title')
            a['dictation_language_code'] = r.get('dictation_language_code')
            a['dictation_level'] = r.get('dictation_level')
            a['dictation_sentences_count'] = int(r.get('dictation_sentences_count') or 0)
            a['dictation_cover_filename'] = r.get('dictation_cover_filename')
            a['dictation_cover_url'] = _dictation_cover_url(
                r.get('dictation_language_code'),
                a.get('dictation_id'),
                r.get('dictation_cover_filename'),
            )
            a['dictation_number'] = a.get('dictation_id')
            assignments.append(a)

        # Повторения по кривой Эббингауза: dictation_work, где ближайшая
        # невыполненная цель приходится на выбранную дату.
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
            """,
            (target_user_id,),
        )
        curve_rows = cur.fetchall() or []
        due_by_id: dict[int, dict] = {}
        due_ids: list[int] = []
        for rr in curve_rows:
            dw = _row_to_dict(rr)
            cdate = _curve_date_for_state(dw)
            if cdate == target.isoformat():
                try:
                    did = int(rr.get('dictation_id'))
                except Exception:
                    continue
                due_by_id[did] = dw
                due_ids.append(did)

        curve_items: list[dict] = []
        if due_ids:
            cur.execute(
                """
                SELECT id, title, language_code, level, sentences_count, cover_filename
                FROM dictations
                WHERE id = ANY(%s)
                """,
                (due_ids,),
            )
            dmap = {int(x.get('id')): x for x in (cur.fetchall() or [])}
            for did in due_ids:
                dd = dmap.get(did)
                if not dd:
                    continue
                dw = due_by_id[did]
                curve_items.append({
                    'dictation_id': did,
                    'dictation_number': did,
                    'dictation_title': dd.get('title'),
                    'dictation_language_code': dd.get('language_code'),
                    'dictation_level': dd.get('level'),
                    'dictation_sentences_count': int(dd.get('sentences_count') or 0),
                    'dictation_cover_filename': dd.get('cover_filename'),
                    'dictation_cover_url': _dictation_cover_url(
                        dd.get('language_code'), did, dd.get('cover_filename')
                    ),
                    'curve_state': dw.get('state'),
                    'curve_date': target.isoformat(),
                    'current_goal': dw.get('current_goal'),
                    'max_goal': dw.get('max_goal'),
                    'critical_error_count': dw.get('critical_error_count'),
                })

        return {"assignments": assignments, "curve_items": curve_items}
    finally:
        cur.close()
        conn.close()
