"""
Работа с обращениями пользователей к администратору (support tickets).

Таблицы (см. migrations/add_support_tickets.sql):
  - support_tickets            — карточка обращения (метаданные + статус + dedup)
  - support_ticket_messages    — переписка (сообщения автора и ответы админа)
  - support_ticket_attachments — вложения (скриншоты; файлы в R2, здесь только ключи)

Статусы тикета: open | closed | rejected | duplicate
Категории:       interface | content | other

Дедупликация: signature = sha1(category + '|' + normalized(subject) + '|' + (build or '')).
При повторном обращении с тем же signature открытый тикет не создаётся заново —
у него увеличивается reports_count и добавляется сообщение в существующий тред.
"""

import hashlib
import re
from typing import Optional, List, Dict, Tuple

from .db import get_db_cursor

# Допустимые значения, чтобы не принимать мусор извне.
VALID_CATEGORIES = {"interface", "content", "other"}
VALID_STATUSES = {"open", "closed", "rejected", "duplicate"}

_WS_RE = re.compile(r"\s+")


def normalize_subject(subject: str) -> str:
    """Приводит тему к каноничному виду для dedup-подписи."""
    text = str(subject or "")
    text = text.strip().lower()
    text = _WS_RE.sub(" ", text)
    return text


def compute_signature(category: str, subject: str, build: Optional[str] = None) -> str:
    """Вычисляет dedup-ключ тикета."""
    category = str(category or "interface").strip().lower()
    if category not in VALID_CATEGORIES:
        category = "other"
    build = str(build or "").strip()
    raw = f"{category}|{normalize_subject(subject)}|{build}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()


# ============================================================
# Тикеты
# ============================================================

def create_ticket(
    author_user_id: int,
    category: str,
    subject: str,
    body: str,
    *,
    build: Optional[str] = None,
    page_url: Optional[str] = None,
    dictation_id: Optional[int] = None,
) -> Tuple[int, bool]:
    """
    Создаёт обращение с учётом дедупликации.

    Если существует открытый тикет с тем же signature — НЕ создаёт новый:
    увеличивает reports_count, добавляет сообщение в существующий тред.

    Returns:
        (ticket_id, created) — id тикета и флаг, был ли он создан заново.
    """
    category = str(category or "interface").strip().lower()
    if category not in VALID_CATEGORIES:
        category = "other"
    subject = str(subject or "").strip()
    body = str(body or "").strip()
    if not subject and body:
        subject = body[:120]
    if not subject:
        subject = "—"
    if not body:
        body = subject

    signature = compute_signature(category, subject, build)

    conn, cur = get_db_cursor()
    try:
        # Ищем открытый дубликат (включая тикеты в статусе duplicate? нет — только open).
        cur.execute(
            """
            SELECT id
            FROM support_tickets
            WHERE signature = %s
              AND status = 'open'
            ORDER BY id
            LIMIT 1
            """,
            (signature,),
        )
        row = cur.fetchone()

        if row:
            ticket_id = int(row["id"])
            cur.execute(
                """
                UPDATE support_tickets
                SET reports_count = reports_count + 1,
                    updated_at = now()
                WHERE id = %s
                """,
                (ticket_id,),
            )
            cur.execute(
                """
                INSERT INTO support_ticket_messages (ticket_id, author_user_id, body, is_admin_reply)
                VALUES (%s, %s, %s, FALSE)
                """,
                (ticket_id, author_user_id, body),
            )
            conn.commit()
            return ticket_id, False

        cur.execute(
            """
            INSERT INTO support_tickets
                (category, build, page_url, dictation_id, author_user_id,
                 subject, signature, status, reports_count)
            VALUES (%s, %s, %s, %s, %s, %s, %s, 'open', 1)
            RETURNING id
            """,
            (
                category,
                (str(build).strip() or None) if build else None,
                (str(page_url).strip() or None) if page_url else None,
                int(dictation_id) if dictation_id else None,
                author_user_id,
                subject,
                signature,
            ),
        )
        ticket_id = int(cur.fetchone()["id"])

        cur.execute(
            """
            INSERT INTO support_ticket_messages (ticket_id, author_user_id, body, is_admin_reply)
            VALUES (%s, %s, %s, FALSE)
            """,
            (ticket_id, author_user_id, body),
        )
        conn.commit()
        return ticket_id, True
    finally:
        cur.close()
        conn.close()


def get_ticket(ticket_id: int) -> Optional[dict]:
    """Возвращает карточку обращения с именем/email автора."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT t.*, u.username AS author_username, u.email AS author_email
            FROM support_tickets t
            JOIN users u ON u.id = t.author_user_id
            WHERE t.id = %s
            """,
            (int(ticket_id),),
        )
        row = cur.fetchone()
        return dict(row) if row else None
    finally:
        cur.close()
        conn.close()


def get_ticket_thread(ticket_id: int) -> dict:
    """Возвращает карточку + переписку + вложения одним словарём."""
    ticket = get_ticket(ticket_id)
    if not ticket:
        return {"ticket": None, "messages": [], "attachments": []}

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT m.*, u.username AS author_username, u.email AS author_email
            FROM support_ticket_messages m
            LEFT JOIN users u ON u.id = m.author_user_id
            WHERE m.ticket_id = %s
            ORDER BY m.id
            """,
            (int(ticket_id),),
        )
        messages = [dict(r) for r in (cur.fetchall() or [])]

        cur.execute(
            """
            SELECT * FROM support_ticket_attachments
            WHERE ticket_id = %s
            ORDER BY id
            """,
            (int(ticket_id),),
        )
        attachments = [dict(r) for r in (cur.fetchall() or [])]

        return {"ticket": ticket, "messages": messages, "attachments": attachments}
    finally:
        cur.close()
        conn.close()


def add_message(
    ticket_id: int,
    author_user_id: Optional[int],
    body: str,
    *,
    is_admin_reply: bool = False,
) -> Optional[int]:
    """Добавляет сообщение в тред и обновляет updated_at тикета.

    Возвращает id сообщения.
    """
    body = str(body or "").strip()
    if not body:
        return None

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            UPDATE support_tickets
            SET updated_at = now()
            WHERE id = %s
            """,
            (int(ticket_id),),
        )
        cur.execute(
            """
            INSERT INTO support_ticket_messages (ticket_id, author_user_id, body, is_admin_reply)
            VALUES (%s, %s, %s, %s)
            RETURNING id
            """,
            (int(ticket_id), int(author_user_id) if author_user_id else None, body, is_admin_reply),
        )
        row = cur.fetchone()
        conn.commit()
        return int(row["id"]) if row else None
    finally:
        cur.close()
        conn.close()


def set_ticket_status(
    ticket_id: int,
    status: str,
    *,
    closed_by: Optional[int] = None,
    duplicate_of: Optional[int] = None,
) -> bool:
    """Устанавливает статус тикета. Возвращает True при успехе."""
    status = str(status or "").strip().lower()
    if status not in VALID_STATUSES:
        return False

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            UPDATE support_tickets
            SET status = %s,
                duplicate_of = %s,
                closed_at = CASE WHEN %s IN ('closed', 'rejected') THEN now() ELSE closed_at END,
                closed_by = CASE WHEN %s IN ('closed', 'rejected') THEN %s ELSE closed_by END,
                updated_at = now()
            WHERE id = %s
            """,
            (
                status,
                int(duplicate_of) if duplicate_of else None,
                status,
                status,
                int(closed_by) if closed_by else None,
                int(ticket_id),
            ),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        cur.close()
        conn.close()


def list_my_tickets(user_id: int) -> List[dict]:
    """Список обращений текущего пользователя (для виджета «Мои обращения»)."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT t.id, t.category, t.subject, t.status, t.reports_count,
                   t.created_at, t.updated_at, t.closed_at,
                   (SELECT COUNT(*) FROM support_ticket_messages m
                     WHERE m.ticket_id = t.id) AS messages_count
            FROM support_tickets t
            WHERE t.author_user_id = %s
            ORDER BY t.id DESC
            """,
            (int(user_id),),
        )
        return [dict(r) for r in (cur.fetchall() or [])]
    finally:
        cur.close()
        conn.close()


def list_tickets(
    *,
    status: Optional[str] = None,
    category: Optional[str] = None,
    only_open: bool = False,
    limit: int = 200,
    offset: int = 0,
) -> List[dict]:
    """Список обращений для админки с фильтрами."""
    clauses = []
    params = []

    if only_open:
        clauses.append("t.status = 'open'")
    elif status and status in VALID_STATUSES:
        clauses.append("t.status = %s")
        params.append(status)

    if category and category in VALID_CATEGORIES:
        clauses.append("t.category = %s")
        params.append(category)

    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    params.append(int(limit))
    params.append(int(offset))

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            f"""
            SELECT t.id, t.category, t.build, t.page_url, t.subject, t.status,
                   t.reports_count, t.created_at, t.updated_at, t.closed_at,
                   u.username AS author_username, u.email AS author_email,
                   (SELECT COUNT(*) FROM support_ticket_messages m
                     WHERE m.ticket_id = t.id) AS messages_count,
                   (SELECT COUNT(*) FROM support_ticket_attachments a
                     WHERE a.ticket_id = t.id) AS attachments_count
            FROM support_tickets t
            JOIN users u ON u.id = t.author_user_id
            {where}
            ORDER BY
                CASE t.status WHEN 'open' THEN 0 ELSE 1 END,
                t.id DESC
            LIMIT %s OFFSET %s
            """,
            tuple(params),
        )
        return [dict(r) for r in (cur.fetchall() or [])]
    finally:
        cur.close()
        conn.close()


# ============================================================
# Вложения (скриншоты)
# ============================================================

def create_attachment(
    ticket_id: int,
    remote_path: str,
    filename: str,
    content_type: str,
    size_bytes: Optional[int] = None,
) -> int:
    """Регистрирует вложение в статусе 'pending'. Возвращает id вложения."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            INSERT INTO support_ticket_attachments
                (ticket_id, remote_path, filename, content_type, size_bytes, status)
            VALUES (%s, %s, %s, %s, %s, 'pending')
            RETURNING id
            """,
            (
                int(ticket_id),
                str(remote_path).strip(),
                str(filename).strip(),
                str(content_type).strip(),
                int(size_bytes) if size_bytes else None,
            ),
        )
        conn.commit()
        row = cur.fetchone()
        return int(row["id"])
    finally:
        cur.close()
        conn.close()


def get_attachment(attachment_id: int, ticket_id: Optional[int] = None) -> Optional[dict]:
    """Возвращает вложение по id (при необходимости с проверкой ticket_id)."""
    conn, cur = get_db_cursor()
    try:
        if ticket_id is not None:
            cur.execute(
                "SELECT * FROM support_ticket_attachments WHERE id = %s AND ticket_id = %s",
                (int(attachment_id), int(ticket_id)),
            )
        else:
            cur.execute(
                "SELECT * FROM support_ticket_attachments WHERE id = %s",
                (int(attachment_id),),
            )
        row = cur.fetchone()
        return dict(row) if row else None
    finally:
        cur.close()
        conn.close()


def mark_attachment_uploaded(attachment_id: int, size_bytes: Optional[int] = None) -> bool:
    """Переводит вложение в статус 'uploaded'."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            UPDATE support_ticket_attachments
            SET status = 'uploaded',
                size_bytes = COALESCE(%s, size_bytes)
            WHERE id = %s
            """,
            (int(size_bytes) if size_bytes else None, int(attachment_id)),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        cur.close()
        conn.close()


def list_attachments(ticket_id: int) -> List[dict]:
    """Список вложений тикета."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            "SELECT * FROM support_ticket_attachments WHERE ticket_id = %s ORDER BY id",
            (int(ticket_id),),
        )
        return [dict(r) for r in (cur.fetchall() or [])]
    finally:
        cur.close()
        conn.close()


# ============================================================
# Служебное
# ============================================================

def get_admin_chat_ids() -> List[int]:
    """
    Возвращает telegram_chat_id всех пользователей с ролью admin на сегодня.

    Используется для Telegram-уведомлений о новых обращениях. Дополнительно
    можно задать env SUPPORT_ADMIN_TELEGRAM_CHAT_IDS (через запятую) — они
    добавляются к списку (см. helpers/support_notify.py).
    """
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT DISTINCT u.telegram_chat_id
            FROM users u
            JOIN user_access_calendar uac ON uac.user_id = u.id
            JOIN roles r ON r.id = uac.role_id
            WHERE r.code = 'admin'
              AND uac.date = CURRENT_DATE
              AND u.telegram_chat_id IS NOT NULL
            """,
        )
        return [
            int(r["telegram_chat_id"])
            for r in (cur.fetchall() or [])
            if r.get("telegram_chat_id") is not None
        ]
    finally:
        cur.close()
        conn.close()


def get_user_telegram_chat_id(user_id: int) -> Optional[int]:
    """Возвращает telegram_chat_id пользователя или None."""
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            "SELECT telegram_chat_id FROM users WHERE id = %s",
            (int(user_id),),
        )
        row = cur.fetchone()
        if row and row.get("telegram_chat_id") is not None:
            return int(row["telegram_chat_id"])
        return None
    finally:
        cur.close()
        conn.close()
