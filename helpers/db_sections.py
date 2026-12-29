"""
Функции для работы с оглавлениями и разделами книг.

Таблицы:
- books_sections  — рекурсивное дерево разделов/оглавлений книги;
- dictations_section — many-to-many связь «диктант в разделе».

Термины:
- «оглавление» (TOC) — корень дерева: строка books_sections с parent_id IS NULL,
  root_section_id = id;
- «раздел» — обычная строка books_sections с заданным parent_id и root_section_id.
"""

from typing import List, Optional, Dict, Any

from .db import get_db_cursor


def _serialize_section(row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "book_id": row["book_id"],
        "parent_id": row["parent_id"],
        "root_section_id": row["root_section_id"],
        "title": row["title"],
        "order_index": row["order_index"],
        "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
        "updated_at": row["updated_at"].isoformat() if row.get("updated_at") else None,
    }


def _next_order_index(parent_id: Optional[int]) -> int:
    """Следующий order_index среди разделов одного родителя."""
    conn, cur = get_db_cursor()
    try:
        if parent_id is None:
            cur.execute(
                """
                SELECT COALESCE(MAX(order_index), -1) + 1 AS next_idx
                FROM books_sections
                WHERE parent_id IS NULL
                """
            )
        else:
            cur.execute(
                """
                SELECT COALESCE(MAX(order_index), -1) + 1 AS next_idx
                FROM books_sections
                WHERE parent_id = %s
                """,
                (int(parent_id),),
            )
        row = cur.fetchone()
        return int((row or {}).get("next_idx") or 0)
    finally:
        cur.close()
        conn.close()


def get_tocs(book_id: int) -> List[Dict[str, Any]]:
    """Корни оглавлений книги (строки с parent_id IS NULL)."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT id, book_id, parent_id, root_section_id, title, order_index,
                   created_at, updated_at
            FROM books_sections
            WHERE book_id = %s AND parent_id IS NULL
            ORDER BY COALESCE(order_index, 0) ASC, id ASC
            """,
            (int(book_id),),
        )
        return [_serialize_section(r) for r in cur.fetchall()]
    finally:
        cur.close()
        conn.close()


def create_toc(book_id: int, title: str) -> Dict[str, Any]:
    """Создаёт корень оглавления (root_section_id = id)."""
    title = (title or "").strip()
    conn, cur = get_db_cursor()
    try:
        order_index = _next_order_index(None)
        cur.execute(
            """
            INSERT INTO books_sections (book_id, parent_id, root_section_id, title, order_index)
            VALUES (%s, NULL, NULL, %s, %s)
            RETURNING id, book_id, parent_id, root_section_id, title, order_index,
                      created_at, updated_at
            """,
            (int(book_id), title, order_index),
        )
        row = cur.fetchone()
        # root_section_id = id
        cur.execute(
            "UPDATE books_sections SET root_section_id = id WHERE id = %s",
            (row["id"],),
        )
        cur.execute(
            """
            SELECT id, book_id, parent_id, root_section_id, title, order_index,
                   created_at, updated_at
            FROM books_sections WHERE id = %s
            """,
            (row["id"],),
        )
        conn.commit()
        return _serialize_section(cur.fetchone())
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def get_section(section_id: int) -> Optional[Dict[str, Any]]:
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT id, book_id, parent_id, root_section_id, title, order_index,
                   created_at, updated_at
            FROM books_sections WHERE id = %s
            """,
            (int(section_id),),
        )
        row = cur.fetchone()
        return _serialize_section(row) if row else None
    finally:
        cur.close()
        conn.close()


def update_section(
    section_id: int,
    *,
    title: Optional[str] = None,
    parent_id: Optional[int] = None,
    root_section_id: Optional[int] = None,
    order_index: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    """Обновляет поля раздела (title и, опционально, parent/root/order)."""
    conn, cur = get_db_cursor()
    try:
        updates = []
        values: List[Any] = []
        if title is not None:
            updates.append("title = %s")
            values.append((title or "").strip())
        if parent_id is not None:
            updates.append("parent_id = %s")
            values.append(int(parent_id))
        if root_section_id is not None:
            updates.append("root_section_id = %s")
            values.append(int(root_section_id))
        if order_index is not None:
            updates.append("order_index = %s")
            values.append(int(order_index))

        if not updates:
            return get_section(section_id)

        updates.append("updated_at = CURRENT_TIMESTAMP")
        values.append(int(section_id))

        cur.execute(
            f"""
            UPDATE books_sections
            SET {", ".join(updates)}
            WHERE id = %s
            """,
            values,
        )
        conn.commit()

        cur.execute(
            """
            SELECT id, book_id, parent_id, root_section_id, title, order_index,
                   created_at, updated_at
            FROM books_sections WHERE id = %s
            """,
            (int(section_id),),
        )
        row = cur.fetchone()
        return _serialize_section(row) if row else None
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def create_section(
    book_id: int,
    root_section_id: int,
    parent_id: Optional[int],
    title: str,
    order_index: Optional[int] = None,
) -> Dict[str, Any]:
    """Создаёт раздел внутри оглавления.

    parent_id может быть NULL (раздел верхнего уровня оглавления) или id
    родительского раздела.
    """
    title = (title or "").strip()
    conn, cur = get_db_cursor()
    try:
        if order_index is None:
            order_index = _next_order_index(parent_id)
        cur.execute(
            """
            INSERT INTO books_sections (book_id, parent_id, root_section_id, title, order_index)
            VALUES (%s, %s, %s, %s, %s)
            RETURNING id, book_id, parent_id, root_section_id, title, order_index,
                      created_at, updated_at
            """,
            (
                int(book_id),
                int(parent_id) if parent_id is not None else None,
                int(root_section_id),
                title,
                int(order_index),
            ),
        )
        row = cur.fetchone()
        conn.commit()
        return _serialize_section(row)
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def move_section(section_id: int, direction: str) -> Optional[Dict[str, Any]]:
    """Перемещает раздел на одну позицию вверх/вниз среди соседей с тем же parent_id.

    order_index нормализуется для всех соседей (0..n-1), после чего выбранный
    раздел меняется местами со смежным. Возвращает обновлённый раздел или None.
    """
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            "SELECT id, parent_id FROM books_sections WHERE id = %s",
            (int(section_id),),
        )
        row = cur.fetchone()
        if not row:
            return None
        parent_id = row["parent_id"]

        if parent_id is None:
            cur.execute(
                """
                SELECT id FROM books_sections
                WHERE parent_id IS NULL
                ORDER BY COALESCE(order_index, 0) ASC, id ASC
                """
            )
        else:
            cur.execute(
                """
                SELECT id FROM books_sections
                WHERE parent_id = %s
                ORDER BY COALESCE(order_index, 0) ASC, id ASC
                """,
                (int(parent_id),),
            )
        ordered = [int(r["id"]) for r in cur.fetchall()]
        sid = int(section_id)
        if sid not in ordered:
            return None

        idx = ordered.index(sid)
        if direction == "up" and idx > 0:
            ordered[idx], ordered[idx - 1] = ordered[idx - 1], ordered[idx]
        elif direction == "down" and idx < len(ordered) - 1:
            ordered[idx], ordered[idx + 1] = ordered[idx + 1], ordered[idx]
        else:
            return get_section(sid)

        for i, oid in enumerate(ordered):
            cur.execute(
                "UPDATE books_sections SET order_index = %s, updated_at = CURRENT_TIMESTAMP WHERE id = %s",
                (i, oid),
            )
        conn.commit()
        return get_section(sid)
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def get_sections_tree(root_section_id: int) -> List[Dict[str, Any]]:
    """Плоский список всех разделов оглавления (исключая сам корень)."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT id, book_id, parent_id, root_section_id, title, order_index,
                   created_at, updated_at
            FROM books_sections
            WHERE root_section_id = %s AND id <> %s
            ORDER BY COALESCE(parent_id, 0) ASC, COALESCE(order_index, 0) ASC, id ASC
            """,
            (int(root_section_id), int(root_section_id)),
        )
        return [_serialize_section(r) for r in cur.fetchall()]
    finally:
        cur.close()
        conn.close()


def get_child_sections(parent_id: int) -> List[Dict[str, Any]]:
    """Дочерние разделы заданного родителя."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT id, book_id, parent_id, root_section_id, title, order_index,
                   created_at, updated_at
            FROM books_sections
            WHERE parent_id = %s
            ORDER BY COALESCE(order_index, 0) ASC, id ASC
            """,
            (int(parent_id),),
        )
        return [_serialize_section(r) for r in cur.fetchall()]
    finally:
        cur.close()
        conn.close()


def _collect_descendant_ids(cur, section_id: int) -> List[int]:
    """Рекурсивно собирает id раздела и всех его потомков."""
    result: List[int] = []
    stack = [int(section_id)]
    while stack:
        current = stack.pop()
        result.append(current)
        cur.execute(
            "SELECT id FROM books_sections WHERE parent_id = %s",
            (current,),
        )
        for r in cur.fetchall():
            stack.append(int(r["id"]))
    return result


def delete_section(section_id: int, *, recursive: bool = True) -> List[int]:
    """Удаляет раздел (и его потомков, если recursive=True).

    Связи в dictations_section чистятся через ON DELETE CASCADE.
    Возвращает список удалённых id разделов.
    """
    conn, cur = get_db_cursor()
    try:
        if recursive:
            ids = _collect_descendant_ids(cur, section_id)
        else:
            ids = [int(section_id)]

        if ids:
            cur.execute(
                "DELETE FROM books_sections WHERE id = ANY(%s)",
                (ids,),
            )
        conn.commit()
        return ids
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def set_dictation_sections(dictation_id: int, section_ids: List[int]) -> None:
    """Синхронизирует набор разделов диктанта (замена всех связей)."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            "DELETE FROM dictations_section WHERE dictation_id = %s",
            (int(dictation_id),),
        )
        clean_ids = sorted({int(s) for s in (section_ids or []) if s})
        for sid in clean_ids:
            cur.execute(
                """
                INSERT INTO dictations_section (dictation_id, section_id)
                VALUES (%s, %s)
                ON CONFLICT (dictation_id, section_id) DO NOTHING
                """,
                (int(dictation_id), int(sid)),
            )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def get_dictations_section(section_id: int) -> List[Dict[str, Any]]:
    """Диктанты, привязанные к разделу."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT d.id, d.title, d.language_code, d.level, d.owner_id, d.is_public,
                   ds.section_id
            FROM dictations_section ds
            JOIN dictations d ON d.id = ds.dictation_id
            WHERE ds.section_id = %s
            ORDER BY d.id
            """,
            (int(section_id),),
        )
        return [
            {
                "id": r["id"],
                "title": r["title"],
                "language_code": r["language_code"],
                "level": r["level"],
                "owner_id": r["owner_id"],
                "is_public": r["is_public"],
            }
            for r in cur.fetchall()
        ]
    finally:
        cur.close()
        conn.close()


def get_sections_dictation(dictation_id: int) -> List[int]:
    """Список id разделов, в которые входит диктант."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            "SELECT section_id FROM dictations_section WHERE dictation_id = %s ORDER BY section_id",
            (int(dictation_id),),
        )
        return [int(r["section_id"]) for r in cur.fetchall()]
    finally:
        cur.close()
        conn.close()
