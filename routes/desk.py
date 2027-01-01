import logging
from flask import Blueprint, render_template, jsonify, request
from flask_jwt_extended import jwt_required, get_jwt_identity

from helpers.db_users import get_user_by_email
from helpers.db import get_db_cursor
from helpers.db_books import (
    DESK_MAX_CARDS,
    DeskLimitError,
    add_book_to_desk,
    add_dictation_to_desk,
    _calc_book_cover_url,
)
from routes.index import get_cover_url_for_id


logger = logging.getLogger(__name__)

desk_bp = Blueprint("desk", __name__, url_prefix="/desk")


# Страница стола удалена - теперь используется приватная библиотека с рабочим столом
# @desk_bp.route("/")
# @jwt_required()
# def desk_page():
#     return render_template("desk.html")


@desk_bp.route("/api/items/version", methods=["GET"])
@jwt_required()
def api_desk_items_version():
    """Lightweight desk version check for multi-device sync.

    Returns a stable version string derived from:
    - number of desk items
    - most recent created_at timestamp
    """
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    conn, cur = get_db_cursor()
    try:
        # Динамически определяем, поддержаны ли книги на столе (колонка book_id),
        # чтобы не упасть с 500, если миграция 002 ещё не применена.
        cur.execute(
            """
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name = 'desk_items' AND column_name = 'book_id'
            """
        )
        has_book_id = bool(cur.fetchone())

        # Считаем только карточки изучаемых языков, чтобы версия стола
        # соответствовала фактически отдаваемому списку (см. api_desk_items).
        if has_book_id:
            cur.execute(
                """
                SELECT
                    COUNT(*)::int AS items_count,
                    MAX(last_created_at) AS last_created_at
                FROM (
                    SELECT di.id, di.created_at AS last_created_at
                    FROM desk_items di
                    JOIN dictations d ON d.id = di.dictation_id
                    WHERE di.user_id = %s
                      AND d.language_code IN (
                          SELECT language_code
                          FROM user_learning_languages
                          WHERE user_id = %s
                      )
                    UNION ALL
                    SELECT di.id, di.created_at AS last_created_at
                    FROM desk_items di
                    JOIN books b ON b.id = di.book_id
                    WHERE di.user_id = %s
                      AND COALESCE(b.original_language, 'en') IN (
                          SELECT language_code
                          FROM user_learning_languages
                          WHERE user_id = %s
                      )
                ) sub
                """,
                (user["id"], user["id"], user["id"], user["id"]),
            )
        else:
            cur.execute(
                """
                SELECT
                    COUNT(*)::int AS items_count,
                    MAX(di.created_at) AS last_created_at
                FROM desk_items di
                JOIN dictations d ON d.id = di.dictation_id
                WHERE di.user_id = %s
                  AND d.language_code IN (
                      SELECT language_code
                      FROM user_learning_languages
                      WHERE user_id = %s
                  )
                """,
                (user["id"], user["id"]),
            )
        row = cur.fetchone() or {}
        items_count = int(row.get("items_count") or 0)
        last_created_at = row.get("last_created_at")
        last_iso = last_created_at.isoformat() if last_created_at else ""
        version = f"{items_count}:{last_iso}"
        return jsonify(
            {
                "success": True,
                "version": version,
                "items_count": items_count,
                "last_created_at": last_iso,
            }
        )
    except Exception as exc:
        logger.error("Ошибка получения версии стола пользователя: %s", exc)
        return jsonify({"success": False, "error": str(exc)}), 500
    finally:
        cur.close()
        conn.close()


@desk_bp.route("/api/items", methods=["GET"])
@jwt_required()
def api_desk_items():
    """
    Возвращает список диктантов, которые находятся на столе у текущего пользователя.
    Группировка по дате добавления будет обрабатываться на фронтенде по полю created_at.
    """
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    conn, cur = get_db_cursor()
    try:
        # Рабочий стол показываем ТОЛЬКО для языков, которые пользователь
        # реально изучает (user_learning_languages). Языки, убранные из
        # профиля, остаются в базе desk_items, но клиенту не отдаются.
        cur.execute(
            """
            SELECT language_code
            FROM user_learning_languages
            WHERE user_id = %s
            ORDER BY language_code
            """,
            (user["id"],),
        )
        learning_languages = [r["language_code"] for r in (cur.fetchall() or [])]
        if not learning_languages:
            return jsonify({"success": True, "items": []})

        # Динамически определяем, какие колонки есть в таблицах,
        # чтобы запрос не падал с 500, если какая-то миграция не была применена.
        cur.execute(
            """
            SELECT column_name, table_name
            FROM information_schema.columns
            WHERE (table_name = 'dictations'
              AND column_name IN ('tr_en','tr_uk','tr_sv','tr_be','tr_ru',
                                  'tr_de','tr_fr','tr_es','tr_it','tr_tr',
                                  'tr_ar','tr_pl','tr_nl','tr_no','sentences_count','audio_order','author_materials_url',
                                  'points','points_max','cover_filename'))
              OR (table_name = 'books'
              AND column_name IN ('cover_filename','author_materials_url','short_description','original_language'))
              OR (table_name = 'desk_items'
              AND column_name IN ('planned_date','book_id'))
            """
        )
        existing_cols = {}
        for row in (cur.fetchall() or []):
            tbl = row["table_name"]
            col = row["column_name"]
            if tbl not in existing_cols:
                existing_cols[tbl] = set()
            existing_cols[tbl].add(col)

        dictation_cols = existing_cols.get("dictations", set())
        desk_items_cols = existing_cols.get("desk_items", set())
        book_cols = existing_cols.get("books", set())

        # Строим SELECT-выражения для tr_* колонок
        tr_cols_sql = []
        for lang in ["en","uk","sv","be","ru","de","fr","es","it","tr","ar","pl","nl","no"]:
            col = f"tr_{lang}"
            if col in dictation_cols:
                tr_cols_sql.append(f"COALESCE(d.{col}, FALSE) AS {col}")
            else:
                tr_cols_sql.append(f"FALSE AS {col}")

        sentences_count_sql = (
            "COALESCE(d.sentences_count, 0) AS sentences_count"
            if "sentences_count" in dictation_cols
            else "0 AS sentences_count"
        )
        audio_order_sql = (
            "COALESCE(d.audio_order, '') AS audio_order"
            if "audio_order" in dictation_cols
            else "'' AS audio_order"
        )
        author_materials_url_sql = (
            "d.author_materials_url AS author_materials_url"
            if "author_materials_url" in dictation_cols
            else "NULL AS author_materials_url"
        )
        points_sql = (
            "COALESCE(d.points, 0) AS points"
            if "points" in dictation_cols
            else "0 AS points"
        )
        points_max_sql = (
            "COALESCE(d.points_max, 0) AS points_max"
            if "points_max" in dictation_cols
            else "0 AS points_max"
        )
        cover_filename_sql = (
            "d.cover_filename AS cover_filename"
            if "cover_filename" in dictation_cols
            else "NULL AS cover_filename"
        )
        planned_date_sql = (
            "di.planned_date"
            if "planned_date" in desk_items_cols
            else "NULL AS planned_date"
        )

        # Часть UNION для диктантов (сохраняем поведение 1-в-1).
        dictations_query = f"""
            SELECT
                di.id,
                di.dictation_id,
                NULL::int AS book_id,
                di.created_at,
                {planned_date_sql},
                d.title,
                d.language_code,
                d.owner_id,
                d.level,
                {', '.join(tr_cols_sql)},
                {sentences_count_sql},
                {audio_order_sql},
                {author_materials_url_sql},
                {points_sql},
                {points_max_sql},
                {cover_filename_sql},
                (SELECT DISTINCT language_code
                 FROM dictation_sentences
                 WHERE dictation_id = d.id AND language_code != d.language_code
                 LIMIT 1) as language_translation,
                NULL::text AS book_cover_filename
            FROM desk_items di
            JOIN dictations d ON d.id = di.dictation_id
            WHERE di.user_id = %s
              AND d.language_code = ANY(%s)
        """

        books_supported = "book_id" in desk_items_cols
        items_query = dictations_query
        params: list = [user["id"], learning_languages]

        if books_supported:
            book_cover_filename_sql = (
                "b.cover_filename AS book_cover_filename"
                if "cover_filename" in book_cols
                else "NULL::text AS book_cover_filename"
            )
            books_query = f"""
                SELECT
                    di.id,
                    NULL::int AS dictation_id,
                    di.book_id,
                    di.created_at,
                    {planned_date_sql},
                    b.title,
                    COALESCE(b.original_language, 'en') AS language_code,
                    b.creator_user_id AS owner_id,
                    NULL::text AS level,
                    {', '.join(['FALSE AS ' + col for col in ['tr_en','tr_uk','tr_sv','tr_be','tr_ru','tr_de','tr_fr','tr_es','tr_it','tr_tr','tr_ar','tr_pl','tr_nl','tr_no']])},
                    0 AS sentences_count,
                    '' AS audio_order,
                    NULL::text AS author_materials_url,
                    0 AS points,
                    0 AS points_max,
                    NULL::text AS cover_filename,
                    NULL::text AS language_translation,
                    {book_cover_filename_sql}
                FROM desk_items di
                JOIN books b ON b.id = di.book_id
                WHERE di.user_id = %s
                  AND COALESCE(b.original_language, 'en') = ANY(%s)
            """
            items_query = f"{dictations_query} UNION ALL {books_query} ORDER BY created_at DESC"
            params = [user["id"], learning_languages, user["id"], learning_languages]

        cur.execute(items_query, tuple(params))
        rows = cur.fetchall()

        items = []
        for row in rows:
            if row.get("book_id") is not None:
                book_id = int(row["book_id"])
                cover_url = _calc_book_cover_url(book_id, row.get("book_cover_filename"))
                items.append(
                    {
                        "id": row["id"],
                        "item_type": "book",
                        "book_id": book_id,
                        "dictation_id": None,
                        "created_at": row["created_at"].isoformat()
                        if row["created_at"]
                        else None,
                        "planned_date": row["planned_date"].isoformat()
                        if row["planned_date"]
                        else None,
                        "title": row["title"],
                        "language_code": row["language_code"] or "en",
                        "language_translation": row["language_code"] or "en",
                        "translation_languages": [],
                        "owner_id": row.get("owner_id"),
                        "level": None,
                        "sentences_count": 0,
                        "audio_order": "",
                        "author_materials_url": "",
                        "points": 0,
                        "points_max": 0,
                        "cover_url": cover_url,
                    }
                )
                continue

            dictation_id_str = f"dict_{row['dictation_id']}"
            try:
                cover_url = get_cover_url_for_id(
                    dictation_id_str,
                    row["language_code"],
                    cover_filename=row.get("cover_filename"),
                )
                logger.debug("Обложка для диктанта %s (язык %s): %s", dictation_id_str, row["language_code"], cover_url)
            except Exception as e:
                logger.warning("Ошибка получения обложки для диктанта %s: %s", dictation_id_str, e, exc_info=True)
                cover_url = f"/static/data/covers/cover_{row['language_code'] or 'en'}.webp"

            items.append(
                {
                    "id": row["id"],
                    "item_type": "dictation",
                    "book_id": None,
                    "dictation_id": row["dictation_id"],
                    "created_at": row["created_at"].isoformat()
                    if row["created_at"]
                    else None,
                    "planned_date": row["planned_date"].isoformat()
                    if row["planned_date"]
                    else None,
                    "title": row["title"],
                    "language_code": row["language_code"],
                    "language_translation": row["language_translation"] or row["language_code"],
                    "translation_languages": sorted(
                        [
                            lang
                            for lang in [
                                "en",
                                "uk",
                                "sv",
                                "be",
                                "ru",
                                "de",
                                "fr",
                                "es",
                                "it",
                                "tr",
                                "ar",
                                "pl",
                                "nl",
                                "no",
                            ]
                            if row.get(f"tr_{lang}")
                        ]
                    ),
                    "owner_id": row.get("owner_id"),
                    "level": row["level"],
                    "sentences_count": row["sentences_count"] or 0,
                    "audio_order": row.get("audio_order") or '',
                    "author_materials_url": row.get("author_materials_url") or '',
                    "points": int(row.get("points") or 0),
                    "points_max": int(row.get("points_max") or 0),
                    "cover_url": cover_url,
                    "tr_en": bool(row.get("tr_en")),
                    "tr_uk": bool(row.get("tr_uk")),
                    "tr_sv": bool(row.get("tr_sv")),
                    "tr_be": bool(row.get("tr_be")),
                    "tr_ru": bool(row.get("tr_ru")),
                    "tr_de": bool(row.get("tr_de")),
                    "tr_fr": bool(row.get("tr_fr")),
                    "tr_es": bool(row.get("tr_es")),
                    "tr_it": bool(row.get("tr_it")),
                    "tr_tr": bool(row.get("tr_tr")),
                    "tr_ar": bool(row.get("tr_ar")),
                    "tr_pl": bool(row.get("tr_pl")),
                    "tr_nl": bool(row.get("tr_nl")),
                    "tr_no": bool(row.get("tr_no")),
                }
            )

        return jsonify({"success": True, "items": items})
    except Exception as exc:
        logger.error(
            "Ошибка получения стола пользователя %s: %s | query=%s | params=%s",
            user.get("id"), exc, items_query, params,
            exc_info=True,
        )
        return jsonify({"success": False, "error": str(exc)}), 500
    finally:
        cur.close()
        conn.close()


@desk_bp.route("/api/items", methods=["POST"])
@jwt_required()
def api_add_desk_item():
    """
    Добавляет диктант или книгу на рабочий стол пользователя.
    Ожидает JSON: { "dictation_id": <int> } или { "book_id": <int> }.
    """
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    data = request.get_json(silent=True) or {}
    dictation_id = data.get("dictation_id")
    book_id = data.get("book_id")

    if not dictation_id and not book_id:
        return jsonify({"success": False, "error": "Missing dictation_id or book_id"}), 400

    try:
        dictation_id = int(dictation_id) if dictation_id else None
        book_id = int(book_id) if book_id else None
    except (ValueError, TypeError):
        return jsonify({"success": False, "error": "dictation_id and book_id must be integers"}), 400

    try:
        if book_id is not None:
            desk_item_id = add_book_to_desk(
                user_id=user["id"],
                book_id=book_id,
                planned_date=data.get("planned_date"),
            )
        else:
            desk_item_id = add_dictation_to_desk(
                user_id=user["id"],
                dictation_id=dictation_id,
                planned_date=data.get("planned_date"),
            )
        return jsonify(
            {
                "success": True,
                "message": "Already on desk" if desk_item_id is None else "Added to desk",
                "id": desk_item_id,
            }
        )
    except DeskLimitError as exc:
        language_text = f" на языке {exc.language_code}" if exc.language_code else ""
        return jsonify(
            {
                "success": False,
                "error": "desk_limit_reached",
                "limit": exc.limit,
                "language_code": exc.language_code,
                "message": (
                    f"На рабочем столе уже {exc.limit} карточек{language_text}. "
                    "Уберите лишние, которыми не пользуетесь, и попробуйте снова."
                ),
            }
        ), 409
    except Exception as exc:
        logger.error("Ошибка добавления карточки на стол: %s", exc)
        return jsonify({"success": False, "error": str(exc)}), 500


@desk_bp.route("/api/item/<int:item_id>", methods=["DELETE"])
@jwt_required()
def api_remove_desk_item(item_id: int):
    """
    Убирает диктант со стола (строка удаляется из desk_items).
    """
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    conn, cur = get_db_cursor()
    try:
        cur.execute(
            "DELETE FROM desk_items WHERE id = %s AND user_id = %s",
            (item_id, user["id"]),
        )
        conn.commit()
        removed = cur.rowcount > 0
        return jsonify({"success": True, "removed": removed})
    except Exception as exc:
        logger.error("Ошибка удаления диктанта со стола: %s", exc)
        return jsonify({"success": False, "error": str(exc)}), 500
    finally:
        cur.close()
        conn.close()


