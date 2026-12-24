"""
Blueprint для обращений пользователей к администратору (support tickets).

Модель: веб-форма + вкладка «Обращения» в /admin. Telegram — только уведомления
через существующего бота (helpers/support_notify.py).

Флоу загрузки скриншотов (Вариант А — presigned PUT напрямую в R2):
    1) POST /api/support/tickets              → создаёт тикет (с dedup), вернёт id
    2) POST /api/support/attachments/put-url  → INSERT attachment(pending) + presigned PUT URL
    3) браузер: PUT файла в R2 по URL с Content-Type
    4) POST /api/support/attachments/<id>/confirm → head_object проверка + status=uploaded

Доступ:
    - создание/чтение своих обращений — любой залогиненный пользователь;
    - список, закрытие/отклонение/дубликат — роль admin (require_permission).
"""

import logging
import mimetypes
import os
import re
import uuid

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from helpers.db_users import get_user_by_email
from helpers.db_license import get_user_current_role
from helpers.permission_checker import require_permission, _resolve_user_id
from helpers.storage import get_storage

import helpers.db_support as db_support
import helpers.support_notify as support_notify

logger = logging.getLogger(__name__)

support_bp = Blueprint("support", __name__, url_prefix="/api/support")

ALLOWED_IMAGE_EXTENSIONS = {".png", ".webp", ".jpg", ".jpeg", ".gif"}
_OBJECT_KEY_RE = re.compile(r"^support_attachments/\d+/[0-9a-f]{32}\.[a-z0-9]+$")


def _current_user():
    """Возвращает dict пользователя из JWT (email identity) или None."""
    identity = get_jwt_identity()
    if not identity:
        return None
    if isinstance(identity, dict):
        email = identity.get("email") or identity.get("sub")
        if not email:
            return None
        return get_user_by_email(str(email))
    return get_user_by_email(str(identity))


def _current_user_id() -> int:
    """Числовой id текущего пользователя (из JWT identity, без доп. запроса по email)."""
    return _resolve_user_id(get_jwt_identity())


def _is_admin(user_id: int) -> bool:
    if not user_id:
        return False
    role = get_user_current_role(user_id)
    return bool(role and str(role.get("code") or "").lower() == "admin")


def _ticket_author_id(ticket: dict) -> int:
    return int(ticket["author_user_id"])


def _normalize_dictation_id(raw) -> int | None:
    """Принимает int или 'dict_<n>' → int; иначе None."""
    if raw is None or raw == "":
        return None
    text = str(raw).strip()
    if text.isdigit():
        return int(text)
    m = re.match(r"^dict_(\d+)$", text)
    if m:
        return int(m.group(1))
    return None


def _allowed_content_type(filename: str) -> str:
    ext = os.path.splitext(filename or "")[1].lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        return ""
    return mimetypes.guess_type(filename)[0] or "application/octet-stream"


# ============================================================
# Создание и чтение обращений
# ============================================================

@support_bp.route("/tickets", methods=["POST"])
@jwt_required()
def api_create_ticket():
    """Создать обращение. Возвращает {ticket_id, created} с учётом dedup."""
    try:
        user = _current_user()
        if not user:
            return jsonify({"success": False, "error": "User not found"}), 404

        data = request.get_json(silent=True) or {}
        category = str(data.get("category") or "interface").strip().lower()
        subject = str(data.get("subject") or "").strip()
        body = str(data.get("body") or "").strip()

        if not subject and not body:
            return jsonify({"success": False, "error": "Subject or body is required"}), 400

        build = str(data.get("build") or "").strip() or None
        page_url = str(data.get("page_url") or "").strip() or None
        dictation_id = _normalize_dictation_id(data.get("dictation_id"))

        ticket_id, created = db_support.create_ticket(
            int(user["id"]),
            category,
            subject,
            body,
            build=build,
            page_url=page_url,
            dictation_id=dictation_id,
        )

        # Telegram-уведомление админам (тихое, не ломает запрос).
        try:
            ticket = db_support.get_ticket(ticket_id)
            support_notify.notify_admins_new_ticket(
                ticket_id,
                subject=ticket.get("subject") or subject,
                category=ticket.get("category") or category,
                author_username=ticket.get("author_username") or user.get("username") or "",
            )
        except Exception as exc:
            logger.warning("[support] notify_admins failed: %s", exc)

        return jsonify({
            "success": True,
            "ticket_id": ticket_id,
            "created": created,
        })
    except Exception as exc:
        logger.error("[support] api_create_ticket error: %s", exc, exc_info=True)
        return jsonify({"success": False, "error": f"Internal error: {exc}"}), 500


@support_bp.route("/tickets/mine", methods=["GET"])
@jwt_required()
def api_my_tickets():
    """Список моих обращений (для виджета «Мои обращения»)."""
    try:
        user_id = _current_user_id()
        if not user_id:
            return jsonify({"success": False, "error": "Unauthorized"}), 401
        return jsonify({"success": True, "tickets": db_support.list_my_tickets(user_id)})
    except Exception as exc:
        logger.error("[support] api_my_tickets error: %s", exc, exc_info=True)
        return jsonify({"success": False, "error": f"Internal error: {exc}"}), 500


@support_bp.route("/tickets/<int:ticket_id>", methods=["GET"])
@jwt_required()
def api_ticket_detail(ticket_id: int):
    """Карточка обращения + переписка + вложения (автор или админ)."""
    try:
        user_id = _current_user_id()
        if not user_id:
            return jsonify({"success": False, "error": "Unauthorized"}), 401

        thread = db_support.get_ticket_thread(ticket_id)
        ticket = thread.get("ticket")
        if not ticket:
            return jsonify({"success": False, "error": "Ticket not found"}), 404

        is_admin = _is_admin(user_id)
        if not is_admin and _ticket_author_id(ticket) != user_id:
            return jsonify({"success": False, "error": "Forbidden"}), 403

        # Для вложений выдаём presigned GET URL (только uploaded).
        attachments = []
        storage = get_storage()
        for att in thread.get("attachments") or []:
            item = dict(att)
            item["download_url"] = None
            if item.get("status") == "uploaded":
                try:
                    item["download_url"] = storage.get_download_url(item["remote_path"])
                except Exception:
                    item["download_url"] = None
            attachments.append(item)

        return jsonify({
            "success": True,
            "ticket": ticket,
            "messages": thread.get("messages") or [],
            "attachments": attachments,
        })
    except Exception as exc:
        logger.error("[support] api_ticket_detail error: %s", exc, exc_info=True)
        return jsonify({"success": False, "error": f"Internal error: {exc}"}), 500


# ============================================================
# Сообщения
# ============================================================

@support_bp.route("/tickets/<int:ticket_id>/messages", methods=["POST"])
@jwt_required()
def api_add_message(ticket_id: int):
    """Добавить сообщение (автор или админ)."""
    try:
        user = _current_user()
        user_id = _current_user_id()
        if not user or not user_id:
            return jsonify({"success": False, "error": "Unauthorized"}), 401

        ticket = db_support.get_ticket(ticket_id)
        if not ticket:
            return jsonify({"success": False, "error": "Ticket not found"}), 404

        is_admin = _is_admin(user_id)
        if not is_admin and _ticket_author_id(ticket) != user_id:
            return jsonify({"success": False, "error": "Forbidden"}), 403

        data = request.get_json(silent=True) or {}
        body = str(data.get("body") or "").strip()
        if not body:
            return jsonify({"success": False, "error": "Body is required"}), 400

        message_id = db_support.add_message(ticket_id, user_id, body, is_admin_reply=is_admin)

        # Если пишет админ — пуш автору.
        if is_admin:
            try:
                support_notify.notify_author_on_update(ticket_id, ticket["status"], admin_reply=body)
            except Exception as exc:
                logger.warning("[support] notify_author failed: %s", exc)

        return jsonify({"success": True, "message_id": message_id})
    except Exception as exc:
        logger.error("[support] api_add_message error: %s", exc, exc_info=True)
        return jsonify({"success": False, "error": f"Internal error: {exc}"}), 500


# ============================================================
# Админские действия
# ============================================================

@support_bp.route("/tickets", methods=["GET"])
@jwt_required()
@require_permission("access_admin_panel")
def api_list_tickets():
    """Список обращений для админки (фильтры)."""
    try:
        data = request.args
        status = (data.get("status") or "").strip() or None
        category = (data.get("category") or "").strip() or None
        only_open = (data.get("only_open") or "").lower() in ("1", "true", "yes")
        try:
            limit = int(data.get("limit") or 200)
        except Exception:
            limit = 200
        try:
            offset = int(data.get("offset") or 0)
        except Exception:
            offset = 0

        tickets = db_support.list_tickets(
            status=status,
            category=category,
            only_open=only_open,
            limit=limit,
            offset=offset,
        )
        return jsonify({"success": True, "tickets": tickets})
    except Exception as exc:
        logger.error("[support] api_list_tickets error: %s", exc, exc_info=True)
        return jsonify({"success": False, "error": f"Internal error: {exc}"}), 500


@support_bp.route("/tickets/<int:ticket_id>/close", methods=["POST"])
@jwt_required()
@require_permission("access_admin_panel")
def api_close_ticket(ticket_id: int):
    """Закрыть или отклонить обращение."""
    try:
        user_id = _current_user_id()
        data = request.get_json(silent=True) or {}
        status = str(data.get("status") or "closed").strip().lower()
        if status not in ("closed", "rejected"):
            return jsonify({"success": False, "error": "status must be closed or rejected"}), 400

        ticket = db_support.get_ticket(ticket_id)
        if not ticket:
            return jsonify({"success": False, "error": "Ticket not found"}), 404

        ok = db_support.set_ticket_status(ticket_id, status, closed_by=user_id)
        if not ok:
            return jsonify({"success": False, "error": "Failed to update ticket"}), 500

        # Системное сообщение в тред.
        db_support.add_message(
            ticket_id, None,
            f"[system] ticket {status}", is_admin_reply=True,
        )

        try:
            support_notify.notify_author_on_update(ticket_id, status)
        except Exception as exc:
            logger.warning("[support] notify_author failed: %s", exc)

        return jsonify({"success": True})
    except Exception as exc:
        logger.error("[support] api_close_ticket error: %s", exc, exc_info=True)
        return jsonify({"success": False, "error": f"Internal error: {exc}"}), 500


@support_bp.route("/tickets/<int:ticket_id>/duplicate", methods=["POST"])
@jwt_required()
@require_permission("access_admin_panel")
def api_duplicate_ticket(ticket_id: int):
    """Пометить обращение дубликатом другого."""
    try:
        data = request.get_json(silent=True) or {}
        duplicate_of = data.get("duplicate_of")
        try:
            duplicate_of = int(duplicate_of) if duplicate_of else None
        except (TypeError, ValueError):
            return jsonify({"success": False, "error": "duplicate_of must be an integer"}), 400
        if not duplicate_of or duplicate_of == int(ticket_id):
            return jsonify({"success": False, "error": "invalid duplicate_of"}), 400

        if not db_support.get_ticket(ticket_id):
            return jsonify({"success": False, "error": "Ticket not found"}), 404
        if not db_support.get_ticket(duplicate_of):
            return jsonify({"success": False, "error": "Target ticket not found"}), 404

        ok = db_support.set_ticket_status(ticket_id, "duplicate", duplicate_of=duplicate_of)
        if not ok:
            return jsonify({"success": False, "error": "Failed to update ticket"}), 500

        db_support.add_message(
            ticket_id, None,
            f"[system] duplicate of #{duplicate_of}", is_admin_reply=True,
        )
        return jsonify({"success": True})
    except Exception as exc:
        logger.error("[support] api_duplicate_ticket error: %s", exc, exc_info=True)
        return jsonify({"success": False, "error": f"Internal error: {exc}"}), 500


# ============================================================
# Вложения (скриншоты) — presigned PUT в R2
# ============================================================

@support_bp.route("/attachments/put-url", methods=["POST"])
@jwt_required()
def api_attachment_put_url():
    """Регистрирует вложение и возвращает presigned PUT URL (Вариант А)."""
    try:
        user = _current_user()
        user_id = _current_user_id()
        if not user or not user_id:
            return jsonify({"success": False, "error": "Unauthorized"}), 401

        data = request.get_json(silent=True) or {}
        ticket_id = data.get("ticket_id")
        try:
            ticket_id = int(ticket_id)
        except (TypeError, ValueError):
            return jsonify({"success": False, "error": "ticket_id is required"}), 400

        ticket = db_support.get_ticket(ticket_id)
        if not ticket:
            return jsonify({"success": False, "error": "Ticket not found"}), 404

        is_admin = _is_admin(user_id)
        if not is_admin and _ticket_author_id(ticket) != user_id:
            return jsonify({"success": False, "error": "Forbidden"}), 403

        filename = str(data.get("filename") or "").strip()
        content_type = _allowed_content_type(filename)
        if not content_type:
            return jsonify({"success": False, "error": "Unsupported image extension"}), 400

        size_bytes = data.get("size_bytes")
        try:
            size_bytes = int(size_bytes) if size_bytes else None
        except (TypeError, ValueError):
            size_bytes = None

        storage = get_storage()
        if not getattr(storage, "enabled", False) or not getattr(storage, "bucket_name", None):
            return jsonify({"success": False, "error": "Storage is disabled"}), 503

        if not callable(getattr(storage, "get_presigned_put_url", None)):
            return jsonify({"success": False, "error": "Presigned PUT is not supported"}), 501

        ext = os.path.splitext(filename)[1].lower()
        remote_path = f"support_attachments/{ticket_id}/{uuid.uuid4().hex}{ext}"

        try:
            expiration = int(os.getenv("R2_PRESIGNED_PUT_EXPIRATION", "3600"))
        except Exception:
            expiration = 3600
        if expiration <= 0 or expiration > 43200:
            expiration = 3600

        presign = storage.get_presigned_put_url(remote_path, expiration=expiration, content_type=content_type)
        if not presign:
            return jsonify({"success": False, "error": "Failed to generate presigned PUT URL"}), 502

        attachment_id = db_support.create_attachment(
            ticket_id, remote_path, filename, content_type, size_bytes=size_bytes,
        )

        return jsonify({
            "success": True,
            "attachment_id": attachment_id,
            "provider": getattr(storage, "provider", "r2"),
            "method": "PUT",
            "uploadUrl": presign,
            "remotePath": remote_path,
            "expiresIn": expiration,
            "headers": {"Content-Type": content_type},
        })
    except Exception as exc:
        logger.error("[support] api_attachment_put_url error: %s", exc, exc_info=True)
        return jsonify({"success": False, "error": f"Internal error: {exc}"}), 500


@support_bp.route("/attachments/<int:attachment_id>/confirm", methods=["POST"])
@jwt_required()
def api_attachment_confirm(attachment_id: int):
    """Подтверждает загрузку: head_object проверка + status=uploaded."""
    try:
        user_id = _current_user_id()
        if not user_id:
            return jsonify({"success": False, "error": "Unauthorized"}), 401

        attachment = db_support.get_attachment(attachment_id)
        if not attachment:
            return jsonify({"success": False, "error": "Attachment not found"}), 404

        ticket = db_support.get_ticket(attachment["ticket_id"])
        if not ticket:
            return jsonify({"success": False, "error": "Ticket not found"}), 404

        is_admin = _is_admin(user_id)
        if not is_admin and _ticket_author_id(ticket) != user_id:
            return jsonify({"success": False, "error": "Forbidden"}), 403

        storage = get_storage()
        exists = False
        try:
            exists = bool(storage.file_exists(attachment["remote_path"]))
        except Exception as exc:
            logger.warning("[support] file_exists failed: %s", exc)

        if not exists:
            return jsonify({"success": False, "error": "File not found in storage"}), 404

        db_support.mark_attachment_uploaded(attachment_id)
        return jsonify({"success": True, "uploaded": True})
    except Exception as exc:
        logger.error("[support] api_attachment_confirm error: %s", exc, exc_info=True)
        return jsonify({"success": False, "error": f"Internal error: {exc}"}), 500
