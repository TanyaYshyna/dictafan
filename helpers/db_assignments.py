from __future__ import annotations

from datetime import date, datetime
import logging
import time
from typing import Any, Optional

from .db import get_db_cursor


logger = logging.getLogger(__name__)


MAX_ASSIGNMENT_RANGE_DAYS = 7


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


def _check_overlap_day(
    cur,
    *,
    group_id: int,
    dictation_id: int,
    day_date: date,
    selected_sentence_positions: Any = None,
    ignore_assignment_ids: Optional[list[int]] = None,
) -> None:
    params: list[Any] = [group_id, dictation_id, day_date, selected_sentence_positions]
    ignore_sql = ""
    if ignore_assignment_ids:
        ignore_sql = " AND a.id <> ALL(%s)"
        params.append(ignore_assignment_ids)

    cur.execute(
        f"""
        SELECT 1
        FROM assignments_by_date abd
        JOIN assignments a ON a.id = abd.assignment_id
        WHERE a.group_id = %s
          AND a.dictation_id = %s
          AND abd.day_date = %s
          AND a.selected_sentence_positions IS NOT DISTINCT FROM %s
          {ignore_sql}
        LIMIT 1
        """,
        params,
    )
    if cur.fetchone():
        raise ValueError("Assignment date overlaps with existing assignment")


def _validate_max_range(start_d: date, end_d: date) -> None:
    if not start_d or not end_d:
        return
    if (end_d - start_d).days > (MAX_ASSIGNMENT_RANGE_DAYS - 1):
        raise ValueError("Assignment date range must be <= 7 days")


def _normalize_positions_for_plan(positions: Any) -> list[int]:
    if positions is None:
        return []
    if isinstance(positions, str):
        raw = positions.strip()
        if not raw or raw == '[]':
            return []
        try:
            import json

            parsed = json.loads(raw)
            if isinstance(parsed, list):
                out: list[int] = []
                for x in parsed:
                    try:
                        out.append(int(x))
                    except Exception:
                        continue
                return sorted({x for x in out if x > 0})
        except Exception:
            pass
        if ',' in raw:
            out2: list[int] = []
            for p in raw.split(','):
                try:
                    out2.append(int(p.strip()))
                except Exception:
                    continue
            return sorted({x for x in out2 if x > 0})
        try:
            v = int(raw)
            return [v] if v > 0 else []
        except Exception:
            return []
    if isinstance(positions, (list, tuple, set)):
        out3: list[int] = []
        for x in list(positions):
            try:
                out3.append(int(x))
            except Exception:
                continue
        return sorted({x for x in out3 if x > 0})
    return []


def list_plan_tasks_for_teacher(group_id: int, dictation_id: int, teacher_user_id: int) -> list[dict]:
    conn, cur = get_db_cursor()
    try:
        _ensure_teacher_of_group(cur, int(group_id), int(teacher_user_id))
        cur.execute(
            """
            SELECT id, groups_id, dictation_id, positions, date_plan, repeat_count, created_at, updated_at
            FROM plan_tasks
            WHERE groups_id = %s AND dictation_id = %s
            ORDER BY date_plan ASC, id ASC
            """,
            (int(group_id), int(dictation_id)),
        )
        rows = cur.fetchall() or []
        out: list[dict] = []
        for r in rows:
            if isinstance(r, dict):
                out.append(
                    {
                        'id': int(r.get('id')),
                        'groups_id': int(r.get('groups_id')),
                        'dictation_id': int(r.get('dictation_id')),
                        'positions': list(r.get('positions') or []),
                        'date_plan': r.get('date_plan').isoformat() if r.get('date_plan') else None,
                        'repeat_count': int(r.get('repeat_count') or 1),
                        'created_at': r.get('created_at').isoformat() if r.get('created_at') else None,
                        'updated_at': r.get('updated_at').isoformat() if r.get('updated_at') else None,
                    }
                )
            else:
                out.append(
                    {
                        'id': int(r[0]),
                        'groups_id': int(r[1]),
                        'dictation_id': int(r[2]),
                        'positions': list(r[3] or []),
                        'date_plan': r[4].isoformat() if r[4] else None,
                        'repeat_count': int(r[5] or 1),
                        'created_at': r[6].isoformat() if r[6] else None,
                        'updated_at': r[7].isoformat() if r[7] else None,
                    }
                )
        return out
    finally:
        cur.close()
        conn.close()


def reconcile_plan_tasks_for_teacher(group_id: int, dictation_id: int, teacher_user_id: int, tasks_payload: Any) -> dict:
    if tasks_payload is None:
        tasks_payload = []
    if not isinstance(tasks_payload, list):
        raise ValueError('tasks must be list')

    conn, cur = get_db_cursor()
    try:
        _ensure_teacher_of_group(cur, int(group_id), int(teacher_user_id))

        cur.execute(
            """
            SELECT id
            FROM plan_tasks
            WHERE groups_id = %s AND dictation_id = %s
            """,
            (int(group_id), int(dictation_id)),
        )
        existing = cur.fetchall() or []
        existing_ids = {int(r.get('id') if isinstance(r, dict) else r[0]) for r in existing}

        payload_ids: set[int] = set()
        created_ids: list[int] = []
        updated_ids: list[int] = []

        for item in tasks_payload:
            if not isinstance(item, dict):
                continue
            raw_id = item.get('id')
            item_id = None
            try:
                if raw_id is not None and raw_id != '':
                    item_id = int(raw_id)
            except Exception:
                item_id = None

            positions = _normalize_positions_for_plan(item.get('positions'))
            day_d = _parse_date(item.get('date_plan') or item.get('date'))
            if not day_d:
                raise ValueError('date_plan is required')
            try:
                repeat = int(item.get('repeat_count') or item.get('count') or item.get('number') or 1)
            except Exception:
                raise ValueError('repeat_count must be int')
            if repeat <= 0:
                raise ValueError('repeat_count must be > 0')

            if item_id and item_id in existing_ids:
                payload_ids.add(item_id)
                cur.execute(
                    """
                    UPDATE plan_tasks
                    SET positions = %s,
                        date_plan = %s,
                        repeat_count = %s,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE id = %s AND groups_id = %s AND dictation_id = %s
                    """,
                    (positions, day_d, repeat, int(item_id), int(group_id), int(dictation_id)),
                )
                updated_ids.append(int(item_id))
            else:
                cur.execute(
                    """
                    INSERT INTO plan_tasks (groups_id, dictation_id, positions, date_plan, repeat_count, created_at, updated_at)
                    VALUES (%s, %s, %s, %s, %s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    ON CONFLICT (groups_id, dictation_id, positions, date_plan)
                    DO UPDATE SET repeat_count = EXCLUDED.repeat_count, updated_at = CURRENT_TIMESTAMP
                    RETURNING id
                    """,
                    (int(group_id), int(dictation_id), positions, day_d, int(repeat)),
                )
                row = cur.fetchone()
                if row is not None:
                    new_id = int(row.get('id') if isinstance(row, dict) else row[0])
                    created_ids.append(new_id)

        to_delete = sorted(existing_ids - payload_ids)
        deleted_count = 0
        if to_delete:
            cur.execute(
                """
                DELETE FROM plan_tasks
                WHERE id = ANY(%s)
                  AND groups_id = %s
                  AND dictation_id = %s
                """,
                (to_delete, int(group_id), int(dictation_id)),
            )
            deleted_count = int(cur.rowcount or 0)

        conn.commit()
        return {
            'created_ids': created_ids,
            'updated_ids': updated_ids,
            'deleted_count': deleted_count,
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


def get_assignment_for_teacher(assignment_id: int, teacher_user_id: int) -> dict:
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT a.id, a.group_id, a.dictation_id, a.created_by_teacher_user_id,
                   a.selected_sentence_positions,
                   a.created_at, a.updated_at,
                   g.title AS group_title,
                   d.title AS dictation_title,
                   d.language_code AS dictation_language_code,
                   d.level AS dictation_level,
                   d.sentences_count AS dictation_sentences_count,
                   d.cover_filename AS dictation_cover_filename
             FROM assignments a
            JOIN groups g ON g.id = a.group_id
            JOIN dictations d ON d.id = a.dictation_id
            WHERE a.id = %s
              AND g.teacher_id = %s
            """,
            (assignment_id, teacher_user_id),
        )
        r = cur.fetchone() or None
        if not r:
            raise PermissionError("Forbidden")

        a = _row_to_assignment(r)
        a["group_title"] = r.get("group_title")
        a["dictation_title"] = r.get("dictation_title")
        a["dictation_language_code"] = r.get("dictation_language_code")
        a["dictation_level"] = r.get("dictation_level")
        a["dictation_sentences_count"] = int(r.get("dictation_sentences_count") or 0)
        a["dictation_cover_filename"] = r.get("dictation_cover_filename")
        try:
            from routes.index import get_cover_url_for_id

            lang = a.get("dictation_language_code")
            a["dictation_cover_url"] = get_cover_url_for_id(
                f"dict_{a.get('dictation_id')}", lang,
                cover_filename=a.get("dictation_cover_filename"),
            )
        except Exception:
            a["dictation_cover_url"] = f"/static/data/covers/cover_{(a.get('dictation_language_code') or 'en')}.webp"

        cur.execute(
            """
            SELECT id, day_date, required_completions
            FROM assignments_by_date
            WHERE assignment_id = %s
            ORDER BY day_date ASC, id ASC
            """,
            (int(assignment_id),),
        )
        a["days"] = [
            {
                "id": int(rr.get("id")),
                "date": rr.get("day_date").isoformat() if rr.get("day_date") else None,
                "required_completions": int(rr.get("required_completions") or 1),
            }
            for rr in (cur.fetchall() or [])
        ]
        return a
    finally:
        cur.close()
        conn.close()


def update_assignment_for_teacher(
    assignment_id: int,
    teacher_user_id: int,
    *,
    group_id: int,
    days: list[dict],
    selected_sentence_positions: Any = None,
) -> dict:
    if not isinstance(days, list) or not days:
        raise ValueError("days is required")

    prepared: list[tuple[date, int]] = []
    for d in days:
        day_d = _parse_date((d or {}).get("date") or (d or {}).get("day_date"))
        if not day_d:
            raise ValueError("day date is required")
        try:
            req = int((d or {}).get("required_completions") or 1)
        except Exception:
            raise ValueError("required_completions must be int")
        if req <= 0:
            raise ValueError("required_completions must be > 0")
        prepared.append((day_d, req))

    uniq_dates = sorted({d for d, _ in prepared})
    if len(uniq_dates) > MAX_ASSIGNMENT_RANGE_DAYS:
        raise ValueError("Assignment days count must be <= 7")
    if uniq_dates:
        _validate_max_range(uniq_dates[0], uniq_dates[-1])

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT a.id, a.group_id, a.dictation_id
            FROM assignments a
            WHERE a.id = %s
            """,
            (assignment_id,),
        )
        row = cur.fetchone() or None
        if not row:
            raise ValueError("Assignment not found")

        old_group_id = int(row.get("group_id"))
        dictation_id = int(row.get("dictation_id"))

        _ensure_teacher_of_group(cur, old_group_id, teacher_user_id)
        _ensure_teacher_of_group(cur, int(group_id), teacher_user_id)

        positions = selected_sentence_positions
        if isinstance(positions, list):
            prepared_pos = []
            for x in positions:
                if x is None:
                    continue
                try:
                    prepared_pos.append(int(x))
                except Exception:
                    continue
            prepared_pos = sorted({p for p in prepared_pos})
            positions = prepared_pos if prepared_pos else None
        else:
            positions = None

        for day_d, _ in prepared:
            _check_overlap_day(
                cur,
                group_id=int(group_id),
                dictation_id=dictation_id,
                day_date=day_d,
                selected_sentence_positions=positions,
                ignore_assignment_ids=[int(assignment_id)],
            )

        cur.execute(
            """
            UPDATE assignments a
            SET group_id = %s,
                selected_sentence_positions = %s,
                updated_at = CURRENT_TIMESTAMP
            WHERE a.id = %s
            RETURNING id, group_id, dictation_id, created_by_teacher_user_id, selected_sentence_positions, created_at, updated_at
            """,
            (int(group_id), positions, int(assignment_id)),
        )
        updated = cur.fetchone() or None
        if not updated:
            raise ValueError("Assignment not found")

        cur.execute(
            """
            DELETE FROM assignments_by_date
            WHERE assignment_id = %s
            """,
            (int(assignment_id),),
        )

        for day_d, req in prepared:
            cur.execute(
                """
                INSERT INTO assignments_by_date (assignment_id, day_date, required_completions, created_at, updated_at)
                VALUES (%s, %s, %s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                RETURNING id
                """,
                (int(assignment_id), day_d, int(req)),
            )
            cur.fetchone()

        conn.commit()
        result = _row_to_assignment(updated)
        result["days"] = [
            {"date": d.isoformat(), "required_completions": int(req)}
            for d, req in sorted(prepared, key=lambda x: x[0])
        ]
        return result
    finally:
        cur.close()
        conn.close()


def list_my_plan_tasks_for_student(student_user_id: int, *, for_date: Any) -> list[dict]:
    target_date = _parse_date(for_date)
    if not target_date:
        raise ValueError("date is required")

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT pt.id,
                   pt.groups_id AS group_id,
                   pt.dictation_id,
                   g.teacher_id AS created_by_teacher_user_id,
                   pt.positions,
                   pt.repeat_count AS required_completions,
                   pt.created_at,
                   pt.updated_at,
                   g.title AS group_title,
                   d.title AS dictation_title,
                   d.language_code AS dictation_language_code,
                   d.level AS dictation_level,
                   d.sentences_count AS dictation_sentences_count
            FROM plan_tasks pt
            JOIN groups g ON g.id = pt.groups_id
            JOIN dictations d ON d.id = pt.dictation_id
            WHERE pt.date_plan = %s
              AND EXISTS (
                SELECT 1
                FROM group_students gs
                WHERE gs.group_id = pt.groups_id
                  AND gs.student_user_id = %s
                  AND gs.status = 'active'
                  AND gs.removed_at IS NULL
              )
              AND g.archived_at IS NULL
            ORDER BY pt.id ASC
            """,
            (target_date, int(student_user_id)),
        )
        rows = cur.fetchall() or []

        result: list[dict] = []
        for r in rows:
            a = _row_to_assignment(r)

            a["group_title"] = r.get("group_title")
            a["dictation_title"] = r.get("dictation_title")
            a["dictation_language_code"] = r.get("dictation_language_code")
            a["dictation_level"] = r.get("dictation_level")
            a["dictation_sentences_count"] = int(r.get("dictation_sentences_count") or 0)

            # positions==NULL/[] => full dictation
            pos = r.get("positions")
            if pos is None or (isinstance(pos, (list, tuple)) and len(pos) == 0):
                a["selected_sentence_positions"] = None
            else:
                try:
                    a["selected_sentence_positions"] = [int(x) for x in list(pos or [])]
                except Exception:
                    a["selected_sentence_positions"] = None

            try:
                a["required_completions"] = int(r.get("required_completions") or 1)
            except Exception:
                a["required_completions"] = 1

            a["done"] = 0
            a["mode"] = "days"
            a["overdue"] = False
            result.append(a)

        return result
    finally:
        cur.close()
        conn.close()


def delete_assignments(ids: list[int], teacher_user_id: int) -> int:
    if not ids:
        return 0

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            DELETE FROM assignments a
            WHERE a.id = ANY(%s)
              AND EXISTS (
                SELECT 1
                FROM groups g
                WHERE g.id = a.group_id
                  AND g.teacher_id = %s
                  AND g.archived_at IS NULL
              )
            """,
            (ids, teacher_user_id),
        )
        deleted = cur.rowcount
        conn.commit()
        return int(deleted or 0)
    finally:
        cur.close()
        conn.close()


def get_assignment_students_progress_for_teacher(assignment_id: int, teacher_user_id: int) -> dict:
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT a.id, a.group_id, a.dictation_id,
                   g.title AS group_title,
                   d.title AS dictation_title,
                   d.language_code AS dictation_language_code,
                   d.level AS dictation_level
            FROM assignments a
            JOIN groups g ON g.id = a.group_id
            JOIN dictations d ON d.id = a.dictation_id
            WHERE a.id = %s
              AND g.teacher_id = %s
            """,
            (assignment_id, teacher_user_id),
        )
        arow = cur.fetchone()
        if not arow:
            raise PermissionError("Forbidden")

        dictation_id = int(arow.get("dictation_id"))
        group_id = int(arow.get("group_id"))

        cur.execute(
            """
            SELECT day_date, required_completions
            FROM assignments_by_date
            WHERE assignment_id = %s
            ORDER BY day_date ASC, id ASC
            """,
            (int(assignment_id),),
        )
        day_rows = cur.fetchall() or []
        if not day_rows:
            raise ValueError("Assignment has no days")

        days = []
        for rr in day_rows:
            dd = rr.get("day_date")
            if not isinstance(dd, date):
                continue
            try:
                req_d = int(rr.get("required_completions") or 1)
            except Exception:
                req_d = 1
            days.append({"date": dd.isoformat(), "required_completions": req_d})

        # Compute progress for the latest day in the plan.
        end_d = day_rows[-1].get("day_date")
        req = int(day_rows[-1].get("required_completions") or 1)
        start_d = day_rows[0].get("day_date")
        progress_day = end_d

        # Проверяем наличие колонки avatar_filename, чтобы не упасть до прогона миграции
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='users' AND column_name='avatar_filename'
        """)
        has_avatar_filename = cur.fetchone() is not None

        student_cols = "u.id AS student_user_id, u.username"
        if has_avatar_filename:
            student_cols = "u.id AS student_user_id, u.username, u.avatar_filename"

        cur.execute(
            f"""
            SELECT {student_cols}
            FROM group_students gs
            JOIN users u ON u.id = gs.student_user_id
            WHERE gs.group_id = %s
              AND gs.status = 'active'
              AND gs.removed_at IS NULL
            ORDER BY LOWER(u.username) ASC, u.id ASC
            """,
            (group_id,),
        )
        students = cur.fetchall() or []

        result_students: list[dict] = []
        completed = 0
        for s in students:
            sid = int(s.get("student_user_id"))
            cur.execute(
                """
                SELECT COALESCE(SUM(hbd.successes), 0)::int AS cnt
                FROM history_by_day hbd
                WHERE hbd.user_id = %s
                  AND hbd.dictation_id = %s
                  AND hbd.date_fact = %s
                """,
                (sid, dictation_id, progress_day),
            )

            done = int((cur.fetchone() or {}).get("cnt") or 0)
            is_done = done >= req
            if is_done:
                completed += 1

            avatar_version = s.get("avatar_filename")
            if avatar_version:
                avatar_small_url = f"/user/api/avatar?user_id={sid}&size=small&filename={avatar_version}"
            else:
                avatar_small_url = f"/user/api/avatar?user_id={sid}&size=small"

            result_students.append(
                {
                    "id": sid,
                    "username": s.get("username") or "",
                    "avatar_small_url": avatar_small_url,
                    "done": done,
                    "required": req,
                    "is_done": is_done,
                }
            )

        total = len(result_students)
        percent = int(round((completed / total) * 100)) if total else 0

        return {
            "assignment": {
                "id": int(arow.get("id")),
                "group_id": group_id,
                "dictation_id": dictation_id,
                "days": days,
                "group_title": arow.get("group_title"),
                "dictation_title": arow.get("dictation_title"),
                "dictation_language_code": arow.get("dictation_language_code"),
                "dictation_level": arow.get("dictation_level"),
            },
            "summary": {
                "students_total": total,
                "students_completed": completed,
                "percent_completed": percent,
            },
            "students": result_students,
        }
    finally:
        cur.close()
        conn.close()


def create_assignment_days(
    group_id: int,
    dictation_id: int,
    teacher_user_id: int,
    *,
    days: list[dict],
    selected_sentence_positions: Any = None,
) -> list[dict]:
    if not isinstance(days, list) or not days:
        raise ValueError("days is required")

    prepared: list[tuple[date, int]] = []
    for d in days:
        day_d = _parse_date((d or {}).get("date") or (d or {}).get("day_date"))
        if not day_d:
            raise ValueError("day date is required")
        try:
            req = int((d or {}).get("required_completions") or 1)
        except Exception:
            raise ValueError("required_completions must be int")
        if req <= 0:
            raise ValueError("required_completions must be > 0")
        prepared.append((day_d, req))

    uniq_dates = sorted({d for d, _ in prepared})
    if len(uniq_dates) > MAX_ASSIGNMENT_RANGE_DAYS:
        raise ValueError("Assignment days count must be <= 7")
    if uniq_dates:
        _validate_max_range(uniq_dates[0], uniq_dates[-1])

    conn, cur = get_db_cursor()
    try:
        _ensure_teacher_of_group(cur, group_id, teacher_user_id)

        positions = selected_sentence_positions
        if isinstance(positions, list):
            prepared_pos = []
            for x in positions:
                if x is None:
                    continue
                try:
                    prepared_pos.append(int(x))
                except Exception:
                    continue
            prepared_pos = sorted({p for p in prepared_pos})
            positions = prepared_pos if prepared_pos else None
        else:
            positions = None

        # проверим пересечения по каждой дате
        for day_d, _ in prepared:
            _check_overlap_day(
                cur,
                group_id=group_id,
                dictation_id=dictation_id,
                day_date=day_d,
                selected_sentence_positions=positions,
            )

        cur.execute(
            """
            INSERT INTO assignments (
                group_id,
                dictation_id,
                created_by_teacher_user_id,
                selected_sentence_positions,
                created_at,
                updated_at
            )
            VALUES (%s, %s, %s, %s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            RETURNING id, group_id, dictation_id, created_by_teacher_user_id, selected_sentence_positions, created_at, updated_at
            """,
            (group_id, dictation_id, teacher_user_id, positions),
        )
        row = cur.fetchone() or {}
        assignment_id = int(row.get("id"))

        for day_d, req in prepared:
            cur.execute(
                """
                INSERT INTO assignments_by_date (assignment_id, day_date, required_completions, created_at, updated_at)
                VALUES (%s, %s, %s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                RETURNING id
                """,
                (assignment_id, day_d, int(req)),
            )
            cur.fetchone()

        created = _row_to_assignment(row)
        created["days"] = [
            {"date": d.isoformat(), "required_completions": int(req)}
            for d, req in sorted(prepared, key=lambda x: x[0])
        ]

        conn.commit()
        return [created]
    finally:
        cur.close()
        conn.close()


def list_group_assignments_for_teacher(group_id: int, teacher_user_id: int, *, include_archived: bool = False) -> list[dict]:
    conn, cur = get_db_cursor()
    try:
        _ensure_teacher_of_group(cur, group_id, teacher_user_id)
        cur.execute(
            f"""
            SELECT a.id, a.group_id, a.dictation_id, a.created_by_teacher_user_id,
                   a.selected_sentence_positions,
                   a.created_at, a.updated_at,
                   g.title AS group_title,
                   d.title AS dictation_title,
                   d.language_code AS dictation_language_code,
                   d.level AS dictation_level,
                   d.sentences_count AS dictation_sentences_count,
                   d.cover_filename AS dictation_cover_filename,
                   ARRAY_AGG(abd.day_date ORDER BY abd.day_date ASC) AS day_dates,
                   ARRAY_AGG(abd.required_completions ORDER BY abd.day_date ASC) AS day_required
            FROM assignments a
            LEFT JOIN assignments_by_date abd ON abd.assignment_id = a.id
            JOIN groups g ON g.id = a.group_id
            JOIN dictations d ON d.id = a.dictation_id
            WHERE a.group_id = %s
            GROUP BY a.id, g.title, d.title, d.language_code, d.level, d.sentences_count, d.cover_filename
            ORDER BY MAX(abd.day_date) DESC NULLS LAST, a.id DESC
            """,
            (group_id,),
        )
        rows = cur.fetchall() or []

        result: list[dict] = []
        for r in rows:
            a = _row_to_assignment(r)
            a["group_title"] = r.get("group_title")
            a["dictation_title"] = r.get("dictation_title")
            a["dictation_language_code"] = r.get("dictation_language_code")
            a["dictation_level"] = r.get("dictation_level")
            a["dictation_sentences_count"] = int(r.get("dictation_sentences_count") or 0)
            a["dictation_cover_filename"] = r.get("dictation_cover_filename")

            day_dates = r.get("day_dates") or []
            day_required = r.get("day_required") or []
            days: list[dict] = []
            for i, dd in enumerate(day_dates):
                try:
                    if not isinstance(dd, date):
                        continue
                    req = 1
                    if i < len(day_required):
                        try:
                            req = int(day_required[i] or 1)
                        except Exception:
                            req = 1
                    days.append({"date": dd.isoformat(), "required_completions": req})
                except Exception:
                    continue
            a["days"] = days

            try:
                from routes.index import get_cover_url_for_id

                lang = a.get("dictation_language_code")
                a["dictation_cover_url"] = get_cover_url_for_id(
                    f"dict_{a.get('dictation_id')}", lang,
                    cover_filename=a.get("dictation_cover_filename"),
                )
            except Exception:
                a["dictation_cover_url"] = f"/static/data/covers/cover_{(a.get('dictation_language_code') or 'en')}.webp"
            result.append(a)
        return result
    finally:
        cur.close()
        conn.close()


def list_my_assignments_for_student(student_user_id: int, *, for_date: Any) -> list[dict]:
    t0 = time.perf_counter()
    target_date = _parse_date(for_date)
    if not target_date:
        raise ValueError("date is required")

    conn, cur = get_db_cursor()
    try:
        t_sql0 = time.perf_counter()
        cur.execute(
            """
            SELECT a.id, a.group_id, a.dictation_id, a.created_by_teacher_user_id,
                   a.selected_sentence_positions,
                   a.created_at, a.updated_at,
                   abd.required_completions,
                   g.title AS group_title,
                   d.title AS dictation_title,
                   d.language_code AS dictation_language_code,
                   d.level AS dictation_level,
                   d.sentences_count AS dictation_sentences_count,
                   d.cover_filename AS dictation_cover_filename
            FROM assignments a
            JOIN assignments_by_date abd ON abd.assignment_id = a.id
            JOIN groups g ON g.id = a.group_id
            JOIN dictations d ON d.id = a.dictation_id
            WHERE abd.day_date = %s
              AND EXISTS (
                SELECT 1
                FROM group_students gs
                WHERE gs.group_id = a.group_id
                  AND gs.student_user_id = %s
                  AND gs.status = 'active'
                  AND gs.removed_at IS NULL
                  AND g.archived_at IS NULL
              )
              AND g.archived_at IS NULL
            ORDER BY abd.day_date ASC, a.id ASC
            """,
            (target_date, student_user_id),
        )
        rows = cur.fetchall() or []
        t_sql1 = time.perf_counter()

        # Compute completion counts ("done") efficiently.
        # Avoid N+1 queries: we fetch all relevant successes in a single aggregate query.
        dictation_ids: list[int] = []
        min_start: Optional[date] = None
        max_end: Optional[date] = None
        for r in rows:
            try:
                did = r.get("dictation_id")
                if did is not None:
                    dictation_ids.append(int(did))
            except Exception:
                pass
            # For day-based plan, the relevant range is just the target day.
            if target_date:
                min_start = target_date if (min_start is None or target_date < min_start) else min_start
                max_end = target_date if (max_end is None or target_date > max_end) else max_end

        # Completion counts depend on assignment's selected_sentence_positions.
        # NULL means: full dictation (all sentences).
        # For plan UI, we only count successes where hs.selected_sentence_positions matches assignment selection.
        counts_by_dict_day_positions: dict[int, dict[date, dict[tuple[int, ...] | None, int]]] = {}
        if dictation_ids and min_start and max_end:
            t_cnt0 = time.perf_counter()
            cur.execute(
                """
                SELECT hbd.dictation_id,
                       hbd.date_fact AS d,
                       hbd.positions,
                       COALESCE(SUM(hbd.successes), 0)::int AS cnt
                FROM history_by_day hbd
                WHERE hbd.user_id = %s
                  AND hbd.dictation_id = ANY(%s)
                  AND hbd.date_fact >= %s
                  AND hbd.date_fact <= %s
                GROUP BY hbd.dictation_id, hbd.date_fact, hbd.positions
                """,
                (student_user_id, list(set(dictation_ids)), min_start, max_end),
            )
            for rr in cur.fetchall() or []:
                try:
                    did = int(rr.get("dictation_id"))
                    day = rr.get("d")
                    cnt = int(rr.get("cnt") or 0)

                    raw_pos = rr.get("positions")
                    pos_key = None
                    if raw_pos is not None:
                        try:
                            pos_key = tuple(int(x) for x in list(raw_pos or []))
                        except Exception:
                            pos_key = None

                    if did not in counts_by_dict_day_positions:
                        counts_by_dict_day_positions[did] = {}
                    if isinstance(day, date):
                        if day not in counts_by_dict_day_positions[did]:
                            counts_by_dict_day_positions[did][day] = {}
                        counts_by_dict_day_positions[did][day][pos_key] = cnt
                except Exception:
                    continue
            t_cnt1 = time.perf_counter()
            try:
                logger.info(
                    "[student_plan] history_by_day aggregate: dictations=%s, days=%s, %.1fms",
                    len(set(dictation_ids)),
                    (max_end - min_start).days + 1 if (min_start and max_end) else 0,
                    (t_cnt1 - t_cnt0) * 1000.0,
                )
            except Exception:
                pass

        result: list[dict] = []
        t_cover0 = time.perf_counter()
        for r in rows:
            a = _row_to_assignment(r)

            a["group_title"] = r.get("group_title")
            a["dictation_title"] = r.get("dictation_title")
            a["dictation_language_code"] = r.get("dictation_language_code")
            a["dictation_level"] = r.get("dictation_level")
            a["dictation_sentences_count"] = int(r.get("dictation_sentences_count") or 0)
            a["dictation_cover_filename"] = r.get("dictation_cover_filename")

            try:
                from routes.index import get_cover_url_for_id

                lang = a.get("dictation_language_code")
                a["dictation_cover_url"] = get_cover_url_for_id(
                    f"dict_{a.get('dictation_id')}", lang,
                    cover_filename=a.get("dictation_cover_filename"),
                )
            except Exception:
                a["dictation_cover_url"] = f"/static/data/covers/cover_{(a.get('dictation_language_code') or 'en')}.webp"

            start_d = target_date
            end_d = target_date
            did = a.get("dictation_id")
            did_int = int(did) if did is not None else None
            if did_int is not None and target_date:
                pos_key = None
                try:
                    pos = a.get("selected_sentence_positions")
                    if pos is not None:
                        pos_key = tuple(int(x) for x in list(pos or []))
                except Exception:
                    pos_key = None

                a["done"] = int(
                    counts_by_dict_day_positions
                    .get(did_int, {})
                    .get(target_date, {})
                    .get(pos_key, 0)
                    or 0
                )
            else:
                a["done"] = 0
            try:
                a["required_completions"] = int(r.get("required_completions") or a.get("required_completions") or 1)
            except Exception:
                a["required_completions"] = 1
            a["mode"] = "days"
            a["overdue"] = False
            result.append(a)

        t_cover1 = time.perf_counter()
        try:
            logger.info(
                "[student_plan] assignments rows=%s sql=%.1fms cover+calc=%.1fms total=%.1fms",
                len(rows),
                (t_sql1 - t_sql0) * 1000.0,
                (t_cover1 - t_cover0) * 1000.0,
                (time.perf_counter() - t0) * 1000.0,
            )
        except Exception:
            pass

        return result
    finally:
        cur.close()
        conn.close()


def _row_to_assignment(row: dict) -> dict:
    return {
        "id": row.get("id"),
        "group_id": int(row.get("group_id")) if row.get("group_id") is not None else None,
        "dictation_id": int(row.get("dictation_id")) if row.get("dictation_id") is not None else None,
        "created_by_teacher_user_id": int(row.get("created_by_teacher_user_id")) if row.get("created_by_teacher_user_id") is not None else None,
        "start_date": None,
        "end_date": None,
        "required_completions": None,
        "selected_sentence_positions": list(row.get("selected_sentence_positions") or []) if row.get("selected_sentence_positions") is not None else None,
        "created_at": row.get("created_at").isoformat() if row.get("created_at") else None,
        "updated_at": row.get("updated_at").isoformat() if row.get("updated_at") else None,
        "archived_at": None,
    }
