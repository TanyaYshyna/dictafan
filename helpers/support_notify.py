"""
Telegram-уведомления для системы обращений (support tickets).

Использует существующего пользовательского бота (helpers/telegram.py) —
отдельного бота поддержки НЕ заводим.

- Новое обращение → пуш всем админам (role=admin на сегодня + env-список).
- Ответ/закрытие/отклонение → пуш автору обращения.

Все функции «тихие»: любая ошибка отправки логируется и не ломает основной
поток (создание/закрытие обращения не зависит от Telegram).
"""

import logging
import os

from .db_support import (
    get_admin_chat_ids,
    get_ticket,
    get_user_telegram_chat_id,
)
from .telegram import is_telegram_enabled, send_telegram_message

logger = logging.getLogger(__name__)


def _env_admin_chat_ids() -> list[int]:
    """Дополнительные chat_id админов из SUPPORT_ADMIN_TELEGRAM_CHAT_IDS (через запятую)."""
    raw = (os.getenv("SUPPORT_ADMIN_TELEGRAM_CHAT_IDS") or "").strip()
    if not raw:
        return []
    ids = []
    for part in raw.split(","):
        part = part.strip()
        if part.lstrip("-").isdigit():
            ids.append(int(part))
    return ids


def _collect_admin_chat_ids() -> list[int]:
    """Объединяет админов из БД и env-списка, убирая дубли и пустые значения."""
    ids: list[int] = []
    seen = set()
    try:
        for chat_id in get_admin_chat_ids():
            if chat_id and chat_id not in seen:
                seen.add(chat_id)
                ids.append(chat_id)
    except Exception as exc:
        logger.warning("[support_notify] не удалось получить админов из БД: %s", exc)
    for chat_id in _env_admin_chat_ids():
        if chat_id and chat_id not in seen:
            seen.add(chat_id)
            ids.append(chat_id)
    return ids


def _safe_send(chat_id: int, text: str) -> None:
    try:
        send_telegram_message(chat_id, text)
    except Exception as exc:
        logger.warning("[support_notify] отправка в chat_id=%s не удалась: %s", chat_id, exc)


def notify_admins_new_ticket(ticket_id: int, *, subject: str, category: str, author_username: str) -> None:
    """Уведомляет админов о новом (или повторном) обращении."""
    if not is_telegram_enabled():
        return

    text = (
        f"📨 Новое обращение #{ticket_id}\n"
        f"Категория: {category}\n"
        f"Тема: {subject}\n"
        f"Автор: {author_username}"
    )
    for chat_id in _collect_admin_chat_ids():
        _safe_send(chat_id, text)


def notify_author_on_update(ticket_id: int, status: str, *, admin_reply: str = "") -> None:
    """Уведомляет автора обращения об изменении статуса/ответе админа."""
    if not is_telegram_enabled():
        return

    ticket = get_ticket(ticket_id)
    if not ticket:
        return

    author_chat_id = get_user_telegram_chat_id(ticket["author_user_id"])
    if not author_chat_id:
        return

    status_label = {
        "open": "открыто",
        "closed": "закрыто",
        "rejected": "отклонено",
        "duplicate": "помечено дубликатом",
    }.get(status, status)

    lines = [f"🛠 Обращение #{ticket_id}: {status_label}"]
    if admin_reply:
        lines.append(f"Ответ: {admin_reply}")
    _safe_send(author_chat_id, "\n".join(lines))
