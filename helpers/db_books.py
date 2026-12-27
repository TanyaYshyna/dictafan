"""
Функции для работы с книгами и полками пользователей (таблицы books, book_categories,
book_dictations, user_books, desk_items).
"""

import re
from typing import List, Optional, Dict, Any, Tuple

from .db import get_db_cursor


# Максимальное количество диктантов, которое пользователь может держать
# на своём рабочем столе. Согласовано с уровнями карточек в
# docs/dictafan_architecture.md (раздел «Модальные окна на новом рабочем столе»).
DESK_MAX_CARDS = 25


class DeskLimitError(Exception):
    """Превышен лимит количества карточек на рабочем столе пользователя."""

    def __init__(self, limit: int = DESK_MAX_CARDS, language_code: Optional[str] = None):
        self.limit = limit
        self.language_code = language_code
        detail = f"Desk card limit reached: {limit}"
        if language_code:
            detail += f" for language {language_code}"
        super().__init__(detail)


def _count_desk_items(user_id: int, language_code: Optional[str] = None) -> int:
    """Возвращает текущее количество карточек на столе пользователя.

    Если указан language_code — считаются только карточки диктантов этого языка.
    """
    conn, cur = get_db_cursor()
    try:
        if language_code:
            cur.execute(
                """
                SELECT COUNT(*)::int AS cnt
                FROM desk_items di
                JOIN dictations d ON d.id = di.dictation_id
                WHERE di.user_id = %s AND d.language_code = %s
                """,
                (user_id, language_code),
            )
        else:
            cur.execute(
                "SELECT COUNT(*)::int AS cnt FROM desk_items WHERE user_id = %s",
                (user_id,),
            )
        row = cur.fetchone() or {}
        return int(row.get("cnt") or 0)
    finally:
        cur.close()
        conn.close()


_COVER_FILENAME_UNSET = object()


def _calc_book_cover_url(book_id: int, cover_filename: Optional[str] = None) -> str:
    """URL обложки книги.

    cover_filename — версионированное имя файла из БД (например, "123_1732780800123.webp").
    Если оно отсутствует (legacy), возвращаем плоское имя "cover.webp".
    """
    filename = cover_filename or "cover.webp"
    return f"/library/api/book-cover?book_id={book_id}&filename={filename}"


def get_public_books(limit: int = 100, offset: int = 0) -> List[Dict[str, Any]]:
    """
    Возвращает список публичных книг с краткой информацией:
    - основные поля книги
    - автор (username)
    - количество диктантов в книге
    """
    conn, cur = get_db_cursor()
    try:
        query = """
            SELECT
                b.id,
                b.title,
                b.author_text,
                b.short_description,
                b.original_language,
                b.visibility,
                b.theme,
                b.cover_filename,
                b.created_at,
                b.updated_at,
                b.creator_user_id,
                u.username AS creator_username,
                COUNT(DISTINCT bd.id) AS dictations_count
            FROM books b
            LEFT JOIN users u ON u.id = b.creator_user_id
            LEFT JOIN book_dictations bd ON bd.book_id = b.id
            WHERE b.visibility = 'public'
            GROUP BY
                b.id,
                b.title,
                b.author_text,
                b.short_description,
                b.original_language,
                b.visibility,
                b.theme,
                b.cover_filename,
                b.created_at,
                b.updated_at,
                b.creator_user_id,
                u.username
            ORDER BY b.created_at DESC
            LIMIT %s OFFSET %s
        """
        cur.execute(query, (limit, offset))
        rows = cur.fetchall()

        result: List[Dict[str, Any]] = []
        for row in rows:
            result.append(
                {
                    "id": row["id"],
                    "title": row["title"],
                    "cover_url": _calc_book_cover_url(int(row["id"]), row.get("cover_filename")),
                    "author_text": row["author_text"],
                    "short_description": row["short_description"],
                    "original_language": row["original_language"],
                    "visibility": row["visibility"],
                    "theme": row["theme"],
                    "created_at": row["created_at"].isoformat()
                    if row["created_at"]
                    else None,
                    "updated_at": row["updated_at"].isoformat()
                    if row["updated_at"]
                    else None,
                    "creator_user_id": row["creator_user_id"],
                    "creator_username": row["creator_username"],
                    "dictations_count": int(row["dictations_count"] or 0),
                }
            )

        return result
    finally:
        cur.close()
        conn.close()


def move_dictation_to_book(dictation_id: int, book_id: int, order_index: int = 0) -> bool:
    """Перемещает диктант в книгу/раздел.

    Канонизирует связи в book_dictations так, чтобы для dictation_id оставалась
    ровно одна запись:

    - если запись уже есть: обновляем book_id (и order_index)
    - если записей несколько: оставляем первую, остальные удаляем
    - если записей нет: вставляем новую
    """
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT id
            FROM book_dictations
            WHERE dictation_id = %s
            ORDER BY id ASC
            """,
            (int(dictation_id),),
        )
        rows = cur.fetchall() or []

        if not rows:
            cur.execute(
                """
                INSERT INTO book_dictations (book_id, dictation_id, order_index)
                VALUES (%s, %s, %s)
                """,
                (int(book_id), int(dictation_id), int(order_index)),
            )
            conn.commit()
            return True

        keep_id = rows[0]["id"]

        cur.execute(
            """
            UPDATE book_dictations
            SET book_id = %s, order_index = %s
            WHERE id = %s
            """,
            (int(book_id), int(order_index), int(keep_id)),
        )

        extra_ids = [int(r["id"]) for r in rows[1:]]
        if extra_ids:
            cur.execute(
                """
                DELETE FROM book_dictations
                WHERE id = ANY(%s)
                """,
                (extra_ids,),
            )

        conn.commit()
        return True
    except Exception as exc:
        conn.rollback()
        raise exc
    finally:
        cur.close()
        conn.close()


def get_book_sections_tree(root_book_id: int) -> List[Dict[str, Any]]:
    """
    Возвращает плоский список всех разделов (books) внутри книги root_book_id
    (включая подразделы любого уровня).

    Возвращаемые элементы совместимы с UI-деревом: нужны id/title/parent_id/order_index.
    """
    conn, cur = get_db_cursor()
    try:
        query = """
            SELECT
                id,
                title,
                parent_id,
                order_index,
                created_at,
                updated_at
            FROM books
            WHERE root_book_id = %s
              AND id <> %s
            ORDER BY
                COALESCE(parent_id, 0) ASC,
                COALESCE(order_index, 0) ASC,
                id ASC
        """

        cur.execute(query, (int(root_book_id), int(root_book_id)))
        rows = cur.fetchall()
        return [
            {
                "id": row["id"],
                "title": row["title"],
                "parent_id": row["parent_id"],
                "order_index": row["order_index"],
                "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
                "updated_at": row["updated_at"].isoformat() if row.get("updated_at") else None,
            }
            for row in rows
        ]
    finally:
        cur.close()
        conn.close()


def add_dictation_to_group_desks(
    *,
    teacher_user_id: int,
    group_id: int,
    dictation_id: int,
    planned_date: Optional[str] = None,
) -> dict:
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT 1
            FROM groups
            WHERE id = %s AND teacher_id = %s
            """,
            (int(group_id), int(teacher_user_id)),
        )
        if not cur.fetchone():
            raise PermissionError("Not a group teacher")

        cur.execute(
            """
            SELECT gs.student_user_id
            FROM group_students gs
            WHERE gs.group_id = %s
              AND gs.status = 'active'
              AND gs.removed_at IS NULL
            ORDER BY gs.student_user_id ASC
            """,
            (int(group_id),),
        )
        rows = cur.fetchall() or []
        student_ids: list[int] = []
        for r in rows:
            try:
                sid = int((r.get('student_user_id') if isinstance(r, dict) else r[0]))
                if sid and sid != int(teacher_user_id):
                    student_ids.append(sid)
            except Exception:
                continue

        added_ids: list[int] = []
        skipped_ids: list[int] = []

        for sid in student_ids:
            cur.execute(
                """
                INSERT INTO desk_items (user_id, dictation_id, planned_date)
                VALUES (%s, %s, %s)
                ON CONFLICT (user_id, dictation_id) DO NOTHING
                """,
                (int(sid), int(dictation_id), planned_date),
            )
            if cur.rowcount > 0:
                added_ids.append(int(sid))
            else:
                skipped_ids.append(int(sid))

        conn.commit()
        return {
            'success': True,
            'group_id': int(group_id),
            'dictation_id': int(dictation_id),
            'planned_date': planned_date,
            'students_total': len(student_ids),
            'added_count': len(added_ids),
            'skipped_count': len(skipped_ids),
            'added_student_ids': added_ids,
            'skipped_student_ids': skipped_ids,
        }
    finally:
        cur.close()
        conn.close()


def remove_dictation_from_book(dictation_id: int, book_id: int) -> bool:
    """Убирает диктант из книги/раздела (удаляет связь из book_dictations)."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            DELETE FROM book_dictations
            WHERE book_id = %s AND dictation_id = %s
            """,
            (book_id, dictation_id),
        )
        conn.commit()
        return cur.rowcount > 0
    except Exception as exc:
        conn.rollback()
        raise exc
    finally:
        cur.close()
        conn.close()


def get_book_dictations(book_id: int) -> List[Dict[str, Any]]:
    """
    Возвращает список диктантов, входящих в книгу, с базовой информацией.
    """
    conn, cur = get_db_cursor()
    try:
        # Проверяем, существует ли колонка author_materials_url
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='dictations' AND column_name='author_materials_url'
        """)
        has_author_materials_url = cur.fetchone() is not None
        
        # Проверяем, существует ли колонка is_first_load
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='dictations' AND column_name='is_first_load'
        """)
        has_is_first_load = cur.fetchone() is not None

        # Проверяем, существует ли колонка cover_filename
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='dictations' AND column_name='cover_filename'
        """)
        has_cover_filename = cur.fetchone() is not None
        
        select_cols = [
            "d.id",
            "d.title",
            "d.language_code",
            "d.level",
            "d.owner_id",
            "d.is_public",
        ]
        if has_author_materials_url:
            select_cols.append("d.author_materials_url")
        if has_is_first_load:
            select_cols.append("d.is_first_load")
        if has_cover_filename:
            select_cols.append("d.cover_filename")
        select_cols.append("bd.order_index")
        
        query = f"""
            SELECT
                {", ".join(select_cols)}
            FROM book_dictations bd
            JOIN dictations d ON d.id = bd.dictation_id
            WHERE bd.book_id = %s
            ORDER BY COALESCE(bd.order_index, 0), d.id
        """
        
        cur.execute(query, (book_id,))
        rows = cur.fetchall()

        result: List[Dict[str, Any]] = []
        for row in rows:
            dictation_dict = {
                "id": row["id"],
                "title": row["title"],
                "language_code": row["language_code"],
                "level": row["level"],
                "owner_id": row["owner_id"],
                "is_public": row["is_public"],
                "order_index": row["order_index"],
            }
            if has_author_materials_url:
                dictation_dict["author_materials_url"] = row.get("author_materials_url")
            if has_is_first_load:
                dictation_dict["is_first_load"] = bool(row.get("is_first_load")) if row.get("is_first_load") is not None else False
            if has_cover_filename:
                dictation_dict["cover_filename"] = row.get("cover_filename")
            result.append(dictation_dict)
        return result
    finally:
        cur.close()
        conn.close()


def add_book_to_user_shelf(
    user_id: int,
    book_id: int,
    is_owner_copy: bool = False,
    is_derived: bool = False,
    editor_note: Optional[str] = None,
) -> bool:
    """
    Добавляет книгу на полку пользователя (user_books).
    Если книга уже есть на полке, ничего не делает.
    """
    conn, cur = get_db_cursor()
    try:
        query = """
            INSERT INTO user_books (user_id, book_id, is_owner_copy, is_derived, editor_note)
            VALUES (%s, %s, %s, %s, %s)
            ON CONFLICT (user_id, book_id) DO NOTHING
        """
        cur.execute(
            query,
            (user_id, book_id, is_owner_copy, is_derived, editor_note),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        cur.close()
        conn.close()


def delete_book(book_id: int) -> Dict[str, Any]:
    """
    Полное удаление книги (или раздела) вместе со всем её деревом.

    Возвращает словарь с ключами:
      deleted: bool
      book_ids: list[int]      — id всех удалённых книг/разделов
      dictation_ids: list[int] — id диктантов, привязанных к этим книгам
    """
    conn, cur = get_db_cursor()
    try:
        # 1. Определяем корень книги.
        cur.execute(
            "SELECT id, parent_id, root_book_id FROM books WHERE id = %s",
            (book_id,),
        )
        row = cur.fetchone()
        if not row:
            conn.commit()
            return {"deleted": False, "book_ids": [], "dictation_ids": []}

        root_id = row.get("root_book_id")
        if root_id is None:
            root_id = int(row["id"])
        else:
            root_id = int(root_id)

        # 2. Собираем все книги дерева (корень + разделы).
        cur.execute(
            "SELECT id, parent_id FROM books WHERE id = %s OR root_book_id = %s",
            (root_id, root_id),
        )
        rows = cur.fetchall()
        book_ids = sorted({int(r["id"]) for r in rows})
        if int(book_id) not in book_ids:
            book_ids.append(int(book_id))
            book_ids = sorted(set(book_ids))

        parent_map: Dict[int, Optional[int]] = {}
        for r in rows:
            pid = r.get("parent_id")
            parent_map[int(r["id"])] = int(pid) if pid is not None else None

        # 3. Собираем id диктантов, привязанных к этим книгам.
        dictation_ids: List[int] = []
        if book_ids:
            cur.execute(
                "SELECT DISTINCT dictation_id FROM book_dictations WHERE book_id = ANY(%s)",
                (book_ids,),
            )
            dictation_ids = sorted({int(r["dictation_id"]) for r in cur.fetchall()})

        # 4. Удаляем ссылки и диктанты (только для существующих таблиц).
        cur.execute(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
        )
        existing_tables = {r["table_name"] for r in cur.fetchall()}

        def _delete_if_exists(table_name: str, sql: str, params) -> None:
            if table_name not in existing_tables:
                return
            cur.execute(sql, params)

        if dictation_ids:
            _delete_if_exists(
                "history_by_day",
                "DELETE FROM history_by_day WHERE dictation_id = ANY(%s)",
                (dictation_ids,),
            )
            _delete_if_exists(
                "plan_user",
                "DELETE FROM plan_user WHERE dictation_id = ANY(%s)",
                (dictation_ids,),
            )
            _delete_if_exists(
                "dictation_work",
                "DELETE FROM dictation_work WHERE dictation_id = ANY(%s)",
                (dictation_ids,),
            )
            _delete_if_exists(
                "desk_items",
                "DELETE FROM desk_items WHERE dictation_id = ANY(%s)",
                (dictation_ids,),
            )
            _delete_if_exists(
                "dictation_sentences",
                "DELETE FROM dictation_sentences WHERE dictation_id = ANY(%s)",
                (dictation_ids,),
            )
            _delete_if_exists(
                "dictation_exercises",
                "DELETE FROM dictation_exercises WHERE dictation_id = ANY(%s)",
                (dictation_ids,),
            )
            _delete_if_exists(
                "history_activity",
                "DELETE FROM history_activity WHERE dictation_id = ANY(%s)",
                (dictation_ids,),
            )
            _delete_if_exists(
                "history_successes",
                "DELETE FROM history_successes WHERE dictation_id = ANY(%s)",
                (dictation_ids,),
            )
            _delete_if_exists(
                "book_dictations",
                "DELETE FROM book_dictations WHERE dictation_id = ANY(%s)",
                (dictation_ids,),
            )
            _delete_if_exists(
                "dictations",
                "DELETE FROM dictations WHERE id = ANY(%s)",
                (dictation_ids,),
            )

        if book_ids:
            _delete_if_exists(
                "book_dictations",
                "DELETE FROM book_dictations WHERE book_id = ANY(%s)",
                (book_ids,),
            )
            _delete_if_exists(
                "user_books",
                "DELETE FROM user_books WHERE book_id = ANY(%s)",
                (book_ids,),
            )

        # 5. Удаляем книги от листьев к корню
        #    (FK books_root_book_id_fk создан без ON DELETE CASCADE).
        remaining = set(book_ids)
        while remaining:
            progressed = False
            for bid in sorted(remaining):
                parent_id = parent_map.get(bid)
                if parent_id is not None and parent_id in remaining:
                    continue
                cur.execute("DELETE FROM books WHERE id = %s", (bid,))
                remaining.discard(bid)
                progressed = True
            if not progressed:
                # Защита от циклов в parent_id: удаляем остатки в произвольном порядке.
                for bid in sorted(remaining):
                    try:
                        cur.execute("DELETE FROM books WHERE id = %s", (bid,))
                    except Exception:
                        pass
                remaining.clear()

        conn.commit()
        return {
            "deleted": True,
            "book_ids": book_ids,
            "dictation_ids": dictation_ids,
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def add_dictation_to_desk(
    user_id: int,
    dictation_id: int,
    planned_date: Optional[str] = None,
):
    """
    Добавляет диктант на «Стол» пользователя (desk_items).
    planned_date может быть строкой в формате YYYY-MM-DD или None.

    Если диктант ещё не на столе и количество карточек указанного языка
    достигло DESK_MAX_CARDS — бросает DeskLimitError (лимит рабочего стола).

    Returns:
        int | None: id записи desk_items (новой или уже существующей),
        либо None, если не удалось определить.
    """
    conn, cur = get_db_cursor()
    try:
        # Если диктант уже на столе — повторное добавление не меняет счётчик,
        # поэтому лимит не применяем.
        cur.execute(
            "SELECT id FROM desk_items WHERE user_id = %s AND dictation_id = %s",
            (user_id, dictation_id),
        )
        existing = cur.fetchone()
        if existing:
            return existing["id"]

        # Определяем язык добавляемого диктанта.
        cur.execute(
            "SELECT language_code FROM dictations WHERE id = %s",
            (dictation_id,),
        )
        dictation_row = cur.fetchone()
        language_code = dictation_row["language_code"] if dictation_row else None

        # Лимит: считаем только карточки этого языка при добавлении новой карточки.
        cur.execute(
            """
            SELECT COUNT(*)::int AS cnt
            FROM desk_items di
            JOIN dictations d ON d.id = di.dictation_id
            WHERE di.user_id = %s AND d.language_code = %s
            """,
            (user_id, language_code),
        )
        cnt = int((cur.fetchone() or {}).get("cnt") or 0)
        if cnt >= DESK_MAX_CARDS:
            raise DeskLimitError(DESK_MAX_CARDS, language_code)

        query = """
            INSERT INTO desk_items (user_id, dictation_id, planned_date)
            VALUES (%s, %s, %s)
            ON CONFLICT (user_id, dictation_id) DO NOTHING
            RETURNING id
        """
        cur.execute(query, (user_id, dictation_id, planned_date))
        row = cur.fetchone()
        conn.commit()

        if row is not None:
            return row["id"]

        # Конфликт (гонка): запись создалась между проверкой и INSERT.
        cur.execute(
            "SELECT id FROM desk_items WHERE user_id = %s AND dictation_id = %s",
            (user_id, dictation_id),
        )
        existing = cur.fetchone()
        return existing["id"] if existing else None
    finally:
        cur.close()
        conn.close()


def add_default_dictations_to_desk(user_id: int, language_codes: List[str]) -> int:
    """
    Добавляет на «Стол» пользователя (desk_items) все диктанты по умолчанию
    (dictations.is_first_load IS TRUE) для указанных языков обучения.

    Возвращает количество фактически добавленных записей (без учёта уже существующих).
    """
    if not language_codes:
        return 0

    codes = [str(x).strip().lower() for x in language_codes if str(x).strip()]
    if not codes:
        return 0

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT id
            FROM dictations
            WHERE is_first_load IS TRUE
              AND language_code = ANY(%s)
            ORDER BY id
            """,
            (codes,),
        )
        rows = cur.fetchall() or []
        dictation_ids = [int(r["id"] if isinstance(r, dict) else r[0]) for r in rows]

        added = 0
        for dictation_id in dictation_ids:
            cur.execute(
                """
                INSERT INTO desk_items (user_id, dictation_id)
                VALUES (%s, %s)
                ON CONFLICT (user_id, dictation_id) DO NOTHING
                """,
                (int(user_id), int(dictation_id)),
            )
            added += cur.rowcount

        conn.commit()
        return added
    finally:
        cur.close()
        conn.close()


def get_user_library_books(user_id: int) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Возвращает две коллекции книг пользователя:
    - first: книги, где он создатель (свои книги)
    - second: книги, добавленные на полку других авторов.
    """
    conn, cur = get_db_cursor()
    try:
        # Свои книги: creator_user_id = user_id (только книги верхнего уровня, не разделы)
        cur.execute(
            """
            SELECT
                b.id,
                b.title,
                b.author_text,
                b.creator_user_id,
                b.short_description,
                b.original_language,
                b.visibility,
                b.theme,
                b.cover_filename,
                b.is_workbook,
                b.parent_id,
                b.order_index,
                b.created_at,
                b.updated_at,
                u.username AS creator_username,
                COUNT(DISTINCT bd.id) AS dictations_count
            FROM books b
            LEFT JOIN users u ON u.id = b.creator_user_id
            LEFT JOIN book_dictations bd ON bd.book_id = b.id
            WHERE b.creator_user_id = %s AND b.parent_id IS NULL
              AND b.title IS NOT NULL AND b.title <> ''
            GROUP BY
                b.id,
                b.title,
                b.author_text,
                b.creator_user_id,
                b.short_description,
                b.original_language,
                b.visibility,
                b.theme,
                b.cover_filename,
                b.is_workbook,
                b.parent_id,
                b.order_index,
                b.created_at,
                b.updated_at,
                u.username
            ORDER BY COALESCE(b.order_index, 0), b.created_at DESC
            """,
            (user_id,),
        )
        own_rows = cur.fetchall()

        def _rows_to_books(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
            books: List[Dict[str, Any]] = []
            for row in rows:
                books.append(
                    {
                        "id": row["id"],
                        "title": row["title"],
                        "cover_url": _calc_book_cover_url(int(row["id"]), row.get("cover_filename")),
                        "author_text": row["author_text"],
                        "creator_user_id": row["creator_user_id"],
                        "short_description": row["short_description"],
                        "original_language": row["original_language"],
                        "visibility": row["visibility"],
                        "theme": row["theme"],
                        "is_workbook": bool(row.get("is_workbook")),
                        "parent_id": row.get("parent_id"),
                        "order_index": row.get("order_index", 0),
                        "created_at": row["created_at"].isoformat()
                        if row["created_at"]
                        else None,
                        "updated_at": row["updated_at"].isoformat()
                        if row["updated_at"]
                        else None,
                        "creator_username": row["creator_username"],
                        "dictations_count": int(row["dictations_count"] or 0),
                    }
                )
            return books

        own_books = _rows_to_books(own_rows)

        # Книги других авторов на полке пользователя (через user_books, только верхнего уровня)
        cur.execute(
            """
            SELECT
                b.id,
                b.title,
                b.author_text,
                b.creator_user_id,
                b.short_description,
                b.original_language,
                b.visibility,
                b.theme,
                b.cover_filename,
                b.is_workbook,
                b.parent_id,
                b.order_index,
                b.created_at,
                b.updated_at,
                u_creator.username AS creator_username,
                ub.is_owner_copy,
                ub.is_derived,
                ub.editor_note,
                COUNT(DISTINCT bd.id) AS dictations_count
            FROM user_books ub
            JOIN books b ON b.id = ub.book_id
            LEFT JOIN users u_creator ON u_creator.id = b.creator_user_id
            LEFT JOIN book_dictations bd ON bd.book_id = b.id
            WHERE ub.user_id = %s
              AND b.parent_id IS NULL
              AND COALESCE(b.creator_user_id, 0) <> %s
            GROUP BY
                b.id,
                b.title,
                b.author_text,
                b.creator_user_id,
                b.short_description,
                b.original_language,
                b.visibility,
                b.theme,
                b.cover_filename,
                b.is_workbook,
                b.parent_id,
                b.order_index,
                b.created_at,
                b.updated_at,
                u_creator.username,
                ub.is_owner_copy,
                ub.is_derived,
                ub.editor_note,
                ub.created_at
            ORDER BY COALESCE(b.order_index, 0), ub.created_at DESC
            """,
            (user_id, user_id),
        )
        shelf_rows = cur.fetchall()

        shelf_books: List[Dict[str, Any]] = []
        for row in shelf_rows:
            shelf_books.append(
                {
                    "id": row["id"],
                    "title": row["title"],
                    "cover_url": _calc_book_cover_url(int(row["id"]), row.get("cover_filename")),
                    "author_text": row["author_text"],
                    "creator_user_id": row["creator_user_id"],
                    "short_description": row["short_description"],
                    "original_language": row["original_language"],
                    "visibility": row["visibility"],
                    "theme": row["theme"],
                    "is_workbook": bool(row.get("is_workbook")),
                    "parent_id": row.get("parent_id"),
                    "order_index": row.get("order_index", 0),
                    "created_at": row["created_at"].isoformat()
                    if row["created_at"]
                    else None,
                    "updated_at": row["updated_at"].isoformat()
                    if row["updated_at"]
                    else None,
                    "creator_username": row["creator_username"],
                    "dictations_count": int(row["dictations_count"] or 0),
                    "is_owner_copy": row["is_owner_copy"],
                    "is_derived": row["is_derived"],
                    "editor_note": row["editor_note"],
                }
            )

        return own_books, shelf_books
    finally:
        cur.close()
        conn.close()


def get_book_by_id(book_id: int) -> Optional[Dict[str, Any]]:
    """
    Возвращает информацию о книге по ID, включая username создателя.
    """
    conn, cur = get_db_cursor()
    try:
        # Проверяем, существует ли колонка author_materials_url
        cur.execute("""
            SELECT column_name 
            FROM information_schema.columns 
            WHERE table_name='books' AND column_name='author_materials_url'
        """)
        has_author_materials_url = cur.fetchone() is not None
        
        if has_author_materials_url:
            query = """
                SELECT
                    b.id,
                    b.title,
                    b.author_text,
                    b.creator_user_id,
                    b.original_language,
                    b.visibility,
                    b.short_description,
                    b.theme,
                    b.parent_id,
                    b.order_index,
                    b.cover_filename,
                    b.author_materials_url,
                    b.created_at,
                    b.updated_at,
                    u.username AS creator_username
                FROM books b
                LEFT JOIN users u ON u.id = b.creator_user_id
                WHERE b.id = %s
            """
        elif has_author_materials_url:
            query = """
                SELECT
                    b.id,
                    b.title,
                    b.author_text,
                    b.creator_user_id,
                    b.original_language,
                    b.visibility,
                    b.short_description,
                    b.theme,
                    b.parent_id,
                    b.order_index,
                    b.cover_filename,
                    b.author_materials_url,
                    b.created_at,
                    b.updated_at,
                    u.username AS creator_username
                FROM books b
                LEFT JOIN users u ON u.id = b.creator_user_id
                WHERE b.id = %s
            """
        else:
            query = """
                SELECT
                    b.id,
                    b.title,
                    b.author_text,
                    b.creator_user_id,
                    b.original_language,
                    b.visibility,
                    b.short_description,
                    b.theme,
                    b.parent_id,
                    b.order_index,
                    b.cover_filename,
                    NULL as author_materials_url,
                    b.created_at,
                    b.updated_at,
                    u.username AS creator_username
                FROM books b
                LEFT JOIN users u ON u.id = b.creator_user_id
                WHERE b.id = %s
            """
        
        cur.execute(query, (book_id,))
        row = cur.fetchone()
        if not row:
            return None

        # Логируем данные из БД для отладки
        import logging
        logger = logging.getLogger(__name__)
        logger.info("📖 get_book_by_id: book_id=%s, creator_user_id=%s, creator_username=%s", 
                   book_id, row.get("creator_user_id"), row.get("creator_username"))

        return {
            "id": row["id"],
            "title": row["title"],
            "cover_url": _calc_book_cover_url(int(row["id"]), row.get("cover_filename")),
            "author_text": row["author_text"],
            "creator_user_id": row["creator_user_id"],
            "creator_username": row["creator_username"] if row["creator_username"] else None,
            "original_language": row["original_language"],
            "visibility": row["visibility"],
            "short_description": row["short_description"],
            "theme": row["theme"],
            "parent_id": row["parent_id"],
            "order_index": row["order_index"],
            "author_materials_url": row.get("author_materials_url"),
            "created_at": row["created_at"].isoformat() if row["created_at"] else None,
            "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
        }
    finally:
        cur.close()
        conn.close()


def get_book_sections(parent_id: int) -> List[Dict[str, Any]]:
    """
    Возвращает список дочерних разделов (sections) книги/раздела,
    отсортированных по order_index.
    """
    conn, cur = get_db_cursor()
    try:
        query = """
            SELECT
                id,
                title,
                parent_id,
                order_index,
                created_at,
                updated_at
            FROM books
            WHERE parent_id = %s
            ORDER BY 
                COALESCE(order_index, 0) ASC,
                id ASC
        """
        
        cur.execute(query, (parent_id,))
        rows = cur.fetchall()
        
        return [
            {
                "id": row["id"],
                "title": row["title"],
                "parent_id": row["parent_id"],
                "order_index": row["order_index"],
                "created_at": row["created_at"].isoformat() if row["created_at"] else None,
                "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
            }
            for row in rows
        ]
    finally:
        cur.close()
        conn.close()


def _next_book_id(cur) -> Optional[int]:
    """
    Возвращает следующий id для таблицы books, используя её последовательность.
    Нужно для явного задания root_book_id = id при создании книги верхнего уровня
    (колонка root_book_id — NOT NULL без DEFAULT).

    ВАЖНО: cur — RealDictCursor, поэтому fetchone() возвращает dict, а не tuple.
    Доставать значение нужно по ключу / итератору значений, а не по индексу [0].
    """
    def _first_value(row):
        if row is None:
            return None
        # RealDictRow — подкласс dict; для обычного cursor — tuple
        if isinstance(row, dict):
            if not row:
                return None
            return next(iter(row.values()))
        try:
            return row[0]
        except (TypeError, IndexError, KeyError):
            return None

    try:
        cur.execute("SELECT pg_get_serial_sequence('books', 'id') AS seq")
        seq_row = cur.fetchone()
        seq = seq_row["seq"] if seq_row else None
        if seq:
            cur.execute("SELECT nextval(%s)", (seq,))
            val = _first_value(cur.fetchone())
            if val is not None:
                return int(val)

        # Фолбэк для IDENTITY-колонок, где pg_get_serial_sequence может вернуть NULL
        cur.execute("""
            SELECT column_default
            FROM information_schema.columns
            WHERE table_name='books' AND column_name='id'
        """)
        def_row = cur.fetchone()
        default = def_row["column_default"] if def_row else None
        if default:
            m = re.search(r"nextval\('([^']+)'", str(default))
            if m:
                cur.execute("SELECT nextval(%s)", (m.group(1),))
                val = _first_value(cur.fetchone())
                if val is not None:
                    return int(val)
    except Exception:
        pass
    return None


def reserve_book_id(creator_user_id: int) -> Dict[str, Any]:
    """
    Резервирует id новой книги в БД в момент начала редактирования.

    Создаёт книгу верхнего уровня с пустым названием (visibility='private'),
    чтобы у неё уже был реальный id/root_book_id. Пустые названия скрываются
    из списка «своих книг» в get_user_library_books, поэтому «призрачная» книга
    не появляется в библиотеке до сохранения.
    """
    return create_book(
        creator_user_id=creator_user_id,
        title="",
        original_language=None,
        visibility="private",
        short_description=None,
        author_text=None,
        theme=None,
        parent_id=None,
        order_index=0,
        author_materials_url=None,
    )


def create_book(
    *,
    creator_user_id: int,
    title: str,
    original_language: Optional[str] = None,
    visibility: str = "private",
    short_description: Optional[str] = None,
    author_text: Optional[str] = None,
    theme: Optional[str] = None,
    parent_id: Optional[int] = None,
    order_index: int = 0,
    author_materials_url: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Создаёт новую книгу или раздел.
    Если parent_id указан, то это раздел внутри книги/раздела.
    """
    conn, cur = get_db_cursor()
    try:
        # Узнаём, какие колонки есть в таблице books
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='books'
        """)
        book_cols = {row["column_name"] for row in cur.fetchall()}

        has_author_materials_url = "author_materials_url" in book_cols
        has_root_book_id = "root_book_id" in book_cols
        has_cover_filename = "cover_filename" in book_cols

        fields: Dict[str, Any] = {
            "title": title,
            "author_text": author_text,
            "creator_user_id": creator_user_id,
            "original_language": original_language,
            "visibility": visibility,
            "short_description": short_description,
            "theme": theme,
            "parent_id": parent_id,
            "order_index": order_index,
        }
        if has_author_materials_url:
            fields["author_materials_url"] = author_materials_url

        # Колонка root_book_id — NOT NULL без DEFAULT, поэтому заполняем её явно.
        if has_root_book_id:
            if parent_id:
                # Для раздела root_book_id наследуем от родителя
                cur.execute(
                    "SELECT root_book_id FROM books WHERE id = %s",
                    (parent_id,),
                )
                parent_row = cur.fetchone()
                root_book_id = (
                    parent_row["root_book_id"]
                    if parent_row and parent_row.get("root_book_id") is not None
                    else parent_id
                )
            else:
                # Для книги верхнего уровня root_book_id = её собственному id,
                # который узнаём заранее через последовательность.
                new_id = _next_book_id(cur)
                if new_id is None:
                    raise RuntimeError(
                        "Не удалось определить следующий id для таблицы books"
                    )
                root_book_id = new_id
                fields["id"] = new_id
            fields["root_book_id"] = root_book_id

        columns = list(fields.keys())
        col_sql = ", ".join(columns)
        placeholders = ", ".join(["%s"] * len(columns))

        returning_cols = [
            "id",
            "title",
            "author_text",
            "creator_user_id",
            "original_language",
            "visibility",
            "short_description",
            "theme",
            "parent_id",
            "order_index",
        ]
        if has_cover_filename:
            returning_cols.append("cover_filename")
        if has_author_materials_url:
            returning_cols.append("author_materials_url")
        returning_cols.extend(["created_at", "updated_at"])
        returning_sql = ", ".join(returning_cols)

        cur.execute(
            f"INSERT INTO books ({col_sql}) VALUES ({placeholders}) RETURNING {returning_sql}",
            tuple(fields[c] for c in columns),
        )
        row = cur.fetchone()
        conn.commit()

        result = {
            "id": row["id"],
            "title": row["title"],
            "cover_url": _calc_book_cover_url(int(row["id"]), row.get("cover_filename")),
            "author_text": row["author_text"],
            "creator_user_id": row["creator_user_id"],
            "original_language": row["original_language"],
            "visibility": row["visibility"],
            "short_description": row["short_description"],
            "theme": row["theme"],
            "parent_id": row["parent_id"],
            "order_index": row["order_index"],
            "created_at": row["created_at"].isoformat() if row["created_at"] else None,
            "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
        }
        if has_cover_filename:
            result["cover_filename"] = row.get("cover_filename")
        if has_author_materials_url:
            result["author_materials_url"] = row.get("author_materials_url")
        return result
    finally:
        cur.close()
        conn.close()


def update_book(
    book_id: int,
    *,
    title: Optional[str] = None,
    original_language: Optional[str] = None,
    visibility: Optional[str] = None,
    short_description: Optional[str] = None,
    author_text: Optional[str] = None,
    theme: Optional[str] = None,
    order_index: Optional[int] = None,
    author_materials_url: Optional[str] = None,
    cover_filename: Any = _COVER_FILENAME_UNSET,
) -> Optional[Dict[str, Any]]:
    """
    Обновляет базовые поля книги/раздела, включая order_index и author_materials_url для сортировки.

    cover_filename: имя версионированного файла обложки. Если не равен
    _COVER_FILENAME_UNSET — обновляется (None — очистка).
    """
    conn, cur = get_db_cursor()
    try:
        # Проверяем, существуют ли колонки author_materials_url и cover_filename
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='books' AND column_name IN ('author_materials_url', 'cover_filename')
        """)
        book_cols = {row["column_name"] for row in cur.fetchall()}
        has_author_materials_url = "author_materials_url" in book_cols
        has_cover_filename = "cover_filename" in book_cols
        
        updates = []
        values: List[Any] = []

        if title is not None:
            updates.append("title = %s")
            values.append(title)
        if original_language is not None:
            updates.append("original_language = %s")
            values.append(original_language)
        if visibility is not None:
            updates.append("visibility = %s")
            values.append(visibility)
        if short_description is not None:
            updates.append("short_description = %s")
            values.append(short_description)
        if author_text is not None:
            updates.append("author_text = %s")
            values.append(author_text)
        if theme is not None:
            updates.append("theme = %s")
            values.append(theme)
        if order_index is not None:
            updates.append("order_index = %s")
            values.append(order_index)
        if has_author_materials_url and author_materials_url is not None:
            updates.append("author_materials_url = %s")
            values.append(author_materials_url)
        if has_cover_filename and cover_filename is not _COVER_FILENAME_UNSET:
            updates.append("cover_filename = %s")
            values.append(cover_filename)

        if not updates:
            return None

        updates.append("updated_at = CURRENT_TIMESTAMP")
        values.append(book_id)

        returning_cols = [
            "id", "title", "author_text", "creator_user_id",
            "original_language", "visibility", "short_description", "theme",
            "parent_id", "order_index", "created_at", "updated_at",
        ]
        if has_cover_filename:
            returning_cols.append("cover_filename")
        returning_sql = ", ".join(returning_cols)

        query = f"""
            UPDATE books
            SET {', '.join(updates)}
            WHERE id = %s
            RETURNING {returning_sql}
        """
        cur.execute(query, values)
        row = cur.fetchone()
        conn.commit()

        if not row:
            return None

        result = {
            "id": row["id"],
            "title": row["title"],
            "cover_url": _calc_book_cover_url(int(row["id"]), row.get("cover_filename")),
            "author_text": row["author_text"],
            "creator_user_id": row["creator_user_id"],
            "original_language": row["original_language"],
            "visibility": row["visibility"],
            "short_description": row["short_description"],
            "theme": row["theme"],
            "parent_id": row["parent_id"],
            "order_index": row["order_index"],
            "created_at": row["created_at"].isoformat() if row["created_at"] else None,
            "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
        }
        if has_cover_filename:
            result["cover_filename"] = row.get("cover_filename")
        return result
    finally:
        cur.close()
        conn.close()


def set_book_cover_filename(book_id: int, cover_filename: Optional[str]) -> Optional[Dict[str, Any]]:
    """Сохраняет имя версионированного файла обложки книги.

    Возвращает обновлённую книгу (как update_book) или None, если книги нет.
    """
    return update_book(book_id, cover_filename=cover_filename)


def get_or_create_workbook(user_id: int) -> Dict[str, Any]:
    """
    Получает или создаёт книгу "Рабочая тетрадь" для бесхозных диктантов пользователя.
    """
    conn, cur = get_db_cursor()
    try:
        # Проверяем, есть ли уже такая книга
        cur.execute(
            """
            SELECT id, title, author_text, creator_user_id,
                   original_language, visibility, short_description, theme,
                   parent_id, order_index, cover_filename, created_at, updated_at
            FROM books
            WHERE creator_user_id = %s AND title = 'Рабочая тетрадь'
            LIMIT 1
            """,
            (user_id,),
        )
        row = cur.fetchone()
        
        if row:
            return {
                "id": row["id"],
                "title": row["title"],
                "cover_url": _calc_book_cover_url(int(row["id"]), row.get("cover_filename")),
                "author_text": row["author_text"],
                "creator_user_id": row["creator_user_id"],
                "original_language": row["original_language"],
                "visibility": row["visibility"],
                "short_description": row["short_description"],
                "theme": row["theme"],
                "parent_id": row["parent_id"],
                "order_index": row["order_index"],
                "created_at": row["created_at"].isoformat() if row["created_at"] else None,
                "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
            }
        
        # Создаём новую книгу "Рабочая тетрадь"
        return create_book(
            creator_user_id=user_id,
            title="Рабочая тетрадь",
            short_description="Диктанты без книги",
            visibility="private",
            order_index=-1,  # Показывать первой
        )
    finally:
        cur.close()
        conn.close()


def get_orphan_dictations(user_id: int) -> List[Dict[str, Any]]:
    """
    Возвращает список диктантов пользователя, которые не входят ни в одну книгу.
    """
    conn, cur = get_db_cursor()
    try:
        # Проверяем, существует ли колонка author_materials_url
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='dictations' AND column_name='author_materials_url'
        """)
        has_author_materials_url = cur.fetchone() is not None
        
        # Проверяем, существует ли колонка is_first_load
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='dictations' AND column_name='is_first_load'
        """)
        has_is_first_load = cur.fetchone() is not None

        # Проверяем, существует ли колонка cover_filename
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='dictations' AND column_name='cover_filename'
        """)
        has_cover_filename = cur.fetchone() is not None
        
        # IMPORTANT:
        # - consider dictation "in a book" only if the referenced book exists
        #   (prevents "lost" dictations when book_dictations contains a dangling book_id)
        # - ignore links to user's workbook ("Рабочая тетрадь") when determining orphan status.
        #   Workbook is meant to DISPLAY orphans; linking dictations to it must not hide them.
        select_cols = [
            "d.id",
            "d.title",
            "d.language_code",
            "d.level",
            "d.owner_id",
            "d.is_public",
        ]
        if has_author_materials_url:
            select_cols.append("d.author_materials_url")
        if has_is_first_load:
            select_cols.append("d.is_first_load")
        if has_cover_filename:
            select_cols.append("d.cover_filename")
        select_cols.append("d.created_at")
        
        query = f"""
            SELECT
                {", ".join(select_cols)}
            FROM dictations d
            WHERE d.owner_id = %s
              AND NOT EXISTS (
                SELECT 1
                FROM book_dictations bd
                JOIN books b ON b.id = bd.book_id
                WHERE bd.dictation_id = d.id
                  AND NOT (b.creator_user_id = %s AND b.title = 'Рабочая тетрадь')
              )
            ORDER BY d.created_at DESC
        """
        
        cur.execute(query, (user_id, user_id))
        rows = cur.fetchall()
        
        result = []
        for row in rows:
            dictation_dict = {
                "id": row["id"],
                "title": row["title"],
                "language_code": row["language_code"],
                "level": row["level"],
                "owner_id": row["owner_id"],
                "is_public": row["is_public"],
                "created_at": row["created_at"].isoformat() if row["created_at"] else None,
            }
            if has_author_materials_url:
                dictation_dict["author_materials_url"] = row.get("author_materials_url")
            if has_is_first_load:
                dictation_dict["is_first_load"] = bool(row.get("is_first_load")) if row.get("is_first_load") is not None else False
            if has_cover_filename:
                dictation_dict["cover_filename"] = row.get("cover_filename")
            result.append(dictation_dict)
        
        return result
    finally:
        cur.close()
        conn.close()


def add_dictation_to_book(dictation_id: int, book_id: int, order_index: int = 0) -> bool:
    """
    Добавляет диктант в книгу.
    """
    conn, cur = get_db_cursor()
    try:
        # Сначала проверяем, не существует ли уже такая связь
        cur.execute(
            """
            SELECT id FROM book_dictations
            WHERE book_id = %s AND dictation_id = %s
            """,
            (book_id, dictation_id),
        )
        existing = cur.fetchone()
        
        if existing:
            # Связь уже существует, просто обновим order_index
            cur.execute(
                """
                UPDATE book_dictations
                SET order_index = %s
                WHERE book_id = %s AND dictation_id = %s
                """,
                (order_index, book_id, dictation_id),
            )
        else:
            # Добавляем новую связь
            cur.execute(
                """
                INSERT INTO book_dictations (book_id, dictation_id, order_index)
                VALUES (%s, %s, %s)
                """,
                (book_id, dictation_id, order_index),
            )
        
        conn.commit()
        return True
    except Exception as exc:
        conn.rollback()
        raise exc
    finally:
        cur.close()
        conn.close()


def remove_book_from_user_shelf(user_id: int, book_id: int) -> bool:
    """
    Удаляет книгу с полки пользователя (user_books).
    """
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            "DELETE FROM user_books WHERE user_id = %s AND book_id = %s",
            (user_id, book_id),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        cur.close()
        conn.close()


