"""
Blueprint для отдельной страницы администратора.

Страница /admin — пульт управления админскими задачами.
Доступ контролируется разрешением 'access_admin_panel'.
"""

import logging
import os
import tempfile
import time

from flask import Blueprint, jsonify, render_template
from flask_jwt_extended import get_jwt_identity, jwt_required

from helpers.db import get_db_connection
from helpers.media_store import (
    avatar_remote_path,
    book_cover_remote_path,
    dictation_cover_remote_path,
    make_avatar_filename,
    make_book_cover_filename,
    make_dictation_cover_filename,
)
from helpers.permission_checker import require_permission
from helpers.storage import get_storage

logger = logging.getLogger(__name__)

admin_bp = Blueprint('admin', __name__, url_prefix='/admin')


@admin_bp.route('/')
def admin_page():
    """
    Отдельная страница администратора.

    Рендерится всегда, но на клиенте (admin.js) проверяется
    наличие права 'access_admin_panel' у текущего пользователя.
    """
    return render_template("admin.html")


# ----------------------------------------------------------------------
# Одноразовые действия (временные). Удаляются после применения в обеих БД.
# ----------------------------------------------------------------------

def _copy_remote_object(storage, src, dst) -> bool:
    """Копирует объект src -> dst через скачивание + загрузку.

    Ни B2, ни R2 не имеют нативной операции rename, поэтому «переименование»
    реализуется как copy+delete.
    """
    tmp = tempfile.NamedTemporaryFile(prefix="backfill_", suffix=".webp", delete=False)
    tmp_path = tmp.name
    tmp.close()
    try:
        if not storage.download_file(src, tmp_path):
            logger.warning("backfill: не удалось скачать %s", src)
            return False
        if not storage.upload_file(tmp_path, dst):
            logger.warning("backfill: не удалось загрузить %s", dst)
            return False
        return bool(storage.file_exists(dst))
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass


def _ensure_versioned_object(storage, src, dst) -> bool:
    """Возвращает True, если версионированный объект dst гарантированно существует.

    Либо он уже есть (повторный запуск после частичного успеха), либо исходный
    legacy-объект src есть и его удалось скопировать. Если src нет — False
    (строка остаётся legacy и не заполняется).
    """
    if storage.file_exists(dst):
        return True
    if not storage.file_exists(src):
        return False
    return _copy_remote_object(storage, src, dst)


def _backfill_versioned_filenames() -> dict:
    """Переименовывает legacy-файлы в версионированные и заполняет БД.

    Диктанты:  dictations_covers/<id>.webp  -> dictations_covers/<id>_<ts>.webp
               + dictations.cover_filename
    Книги:     books_covers/<id>.webp        -> books_covers/<id>_<ts>.webp
               + books.cover_filename
    Аватары:   avatars/user_<id>/avatar.webp        -> avatar_<ts>.webp
               avatars/user_<id>/avatar_min.webp    -> avatar_min_<ts>.webp
               + users.avatar_filename = "<ts>"

    Обрабатываются только строки с NULL/'' (ещё не версионированные).
    """
    storage = get_storage()
    if not storage.enabled:
        raise RuntimeError("Хранилище недоступно (storage.enabled=False)")

    run_ts = str(int(time.time() * 1000))

    result = {
        "dictations": {"renamed": 0, "skipped": 0, "errors": 0},
        "books": {"renamed": 0, "skipped": 0, "errors": 0},
        "avatars": {"renamed": 0, "skipped": 0, "errors": 0},
    }

    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            # --- Диктанты ---
            cur.execute(
                "SELECT id FROM dictations "
                "WHERE cover_filename IS NULL OR cover_filename = ''"
            )
            for (row_id,) in cur.fetchall() or []:
                did = int(row_id)
                flat = make_dictation_cover_filename(did)
                versioned = make_dictation_cover_filename(did, timestamp_ms=int(run_ts))
                try:
                    if not _ensure_versioned_object(
                        storage,
                        dictation_cover_remote_path(flat),
                        dictation_cover_remote_path(versioned),
                    ):
                        result["dictations"]["skipped"] += 1
                        continue
                    storage.delete_file(dictation_cover_remote_path(flat))
                    cur.execute(
                        "UPDATE dictations SET cover_filename = %s WHERE id = %s",
                        (versioned, did),
                    )
                    result["dictations"]["renamed"] += 1
                except Exception:
                    logger.exception("backfill dictation %s", did)
                    result["dictations"]["errors"] += 1

            # --- Книги ---
            cur.execute(
                "SELECT id FROM books "
                "WHERE cover_filename IS NULL OR cover_filename = ''"
            )
            for (row_id,) in cur.fetchall() or []:
                bid = int(row_id)
                flat = make_book_cover_filename(bid)
                versioned = make_book_cover_filename(bid, timestamp_ms=int(run_ts))
                try:
                    if not _ensure_versioned_object(
                        storage,
                        book_cover_remote_path(flat),
                        book_cover_remote_path(versioned),
                    ):
                        result["books"]["skipped"] += 1
                        continue
                    storage.delete_file(book_cover_remote_path(flat))
                    cur.execute(
                        "UPDATE books SET cover_filename = %s WHERE id = %s",
                        (versioned, bid),
                    )
                    result["books"]["renamed"] += 1
                except Exception:
                    logger.exception("backfill book %s", bid)
                    result["books"]["errors"] += 1

            # --- Аватары (нужны оба размера) ---
            cur.execute(
                "SELECT id FROM users "
                "WHERE avatar_filename IS NULL OR avatar_filename = ''"
            )
            for (row_id,) in cur.fetchall() or []:
                uid = int(row_id)
                large_flat = avatar_remote_path(uid, "large")
                small_flat = avatar_remote_path(uid, "small")
                large_dst = avatar_remote_path(uid, "large", version=run_ts)
                small_dst = avatar_remote_path(uid, "small", version=run_ts)
                try:
                    # Аватар версионируем только если есть ОБА legacy-файла,
                    # иначе оставляем legacy (иначе потеряем один из размеров).
                    if not (
                        storage.file_exists(large_flat)
                        and storage.file_exists(small_flat)
                    ):
                        result["avatars"]["skipped"] += 1
                        continue
                    if not _ensure_versioned_object(storage, large_flat, large_dst):
                        result["avatars"]["skipped"] += 1
                        continue
                    if not _ensure_versioned_object(storage, small_flat, small_dst):
                        result["avatars"]["skipped"] += 1
                        continue
                    storage.delete_file(large_flat)
                    storage.delete_file(small_flat)
                    cur.execute(
                        "UPDATE users SET avatar_filename = %s WHERE id = %s",
                        (run_ts, uid),
                    )
                    result["avatars"]["renamed"] += 1
                except Exception:
                    logger.exception("backfill avatar %s", uid)
                    result["avatars"]["errors"] += 1

        conn.commit()
        return result
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@admin_bp.route('/api/backfill/versioned_filenames', methods=['POST'])
@jwt_required()
@require_permission('access_admin_panel')
def api_backfill_versioned_filenames():
    """Одноразовое действие: бэкофилл версионированных имён файлов в БД и хранилище."""
    try:
        result = _backfill_versioned_filenames()
        return jsonify({"success": True, "result": result})
    except Exception as exc:
        logger.exception("backfill versioned filenames failed")
        return jsonify({"success": False, "error": str(exc)}), 500
