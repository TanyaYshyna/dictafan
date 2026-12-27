"""
Работа с пользователями в базе данных (таблица users и user_learning_languages)
"""

from typing import Optional, List
import json
import secrets
from datetime import datetime, timedelta, timezone

from werkzeug.security import generate_password_hash, check_password_hash

from .db import get_db_connection, get_db_cursor


EMAIL_VERIFICATION_CODE_TTL_SECONDS = 300
EMAIL_VERIFICATION_CODE_COOLDOWN_SECONDS = 60


def _ensure_languages_exist(cur, language_codes) -> None:
    """
    Гарантирует наличие языков в таблице languages (upsert из languages.json).

    Необходимо, т.к. user_learning_languages.language_code ссылается на
    languages.code по внешнему ключу, а таблица languages заполняется
    только скриптом seed_languages.py. Если админ добавил новый язык
    в languages.json, но не перезапустил seed, вставка падала бы с
    ошибкой FK. Эта функция делает синхронизацию автоматически.
    """
    if not language_codes:
        return
    try:
        from .language_data import load_language_data

        data = load_language_data() or {}
        for raw_code in language_codes:
            code = str(raw_code or "").strip().lower()
            if not code:
                continue
            info = data.get(code) or {}
            cur.execute(
                """
                INSERT INTO languages (code, code_url, name_native, name_en, is_active)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (code) DO UPDATE
                SET code_url = EXCLUDED.code_url,
                    name_native = EXCLUDED.name_native,
                    name_en = EXCLUDED.name_en,
                    is_active = EXCLUDED.is_active
                """,
                (
                    code,
                    (str(info.get("country_cod_url") or "").strip()) or None,
                    (str(info.get("language_ru") or "").strip()) or code.upper(),
                    (str(info.get("language_en") or "").strip()) or code.upper(),
                    True,
                ),
            )
    except Exception as exc:
        print(f"[db_users] _ensure_languages_exist error: {exc}")


def create_user(
    email: str,
    username: str,
    password: str,
    native_language: str,
    current_learning: str,
    learning_languages: List[str],
    role: str = "user",
):
    """
    Создаёт пользователя и связанные языки обучения.

    Возвращает словарь с данными пользователя (без пароля).
    """
    conn, cur = get_db_cursor()
    try:
        # Проверяем, что пользователя с таким email ещё нет
        cur.execute(
            "SELECT id FROM users WHERE email = %s",
            (email,),
        )
        if cur.fetchone():
            raise ValueError("User with this email already exists")

        password_hash = generate_password_hash(password)

        # Проверяем наличие колонок
        cur.execute(
            """
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='users' AND column_name IN ('settings_json', 'daily_time_plan', 'daily_money_plan')
            """
        )
        rows = cur.fetchall()
        cols = {r.get('column_name') if isinstance(r, dict) else r[0] for r in rows}
        has_settings_json = 'settings_json' in cols
        has_daily_time_plan = 'daily_time_plan' in cols
        has_daily_money_plan = 'daily_money_plan' in cols

        default_settings_json = json.dumps(
            {
                "audio": {
                    "start": "oto",
                    "typo": "o",
                    "success": "ot",
                    "repeats": 3,
                    "required_passed_star_half": 3,
                    "without_entering_text": False,
                    "show_text": False,
                    "speech_recognition_mode": "route",
                },
                # Способ учёта звёзд: "star" — перфекционист (добиваться целой звезды),
                # "half" — достаточно полузвезды (сразу переходить к аудио и далее).
                "star_counting": "star",
                # Учитывать регистр (заглавные/строчные буквы) при проверке текста.
                "check_case": False,
                # Учитывать знаки препинания при проверке текста.
                "check_punctuation": False,
            },
            ensure_ascii=False,
        )

        # Вставляем пользователя
        if has_settings_json and has_daily_time_plan and has_daily_money_plan:
            cur.execute(
                """
                INSERT INTO users (
                    username, email, password_hash,
                    native_language, current_learning,
                    streak_days, role,
                    settings_json,
                    daily_time_plan, daily_money_plan
                )
                VALUES (%s, %s, %s, %s, %s, 0, %s, %s, %s, %s)
                RETURNING id, username, email, native_language, current_learning, streak_days, role,
                          created_at, updated_at, settings_json, daily_time_plan, daily_money_plan
                """,
                (
                    username,
                    email,
                    password_hash,
                    native_language,
                    current_learning,
                    role,
                    default_settings_json,
                    10,  # daily_time_plan default 10 min
                    100,  # daily_money_plan default 100 coins
                ),
            )
        elif has_settings_json:
            cur.execute(
                """
                INSERT INTO users (
                    username, email, password_hash,
                    native_language, current_learning,
                    streak_days, role,
                    settings_json
                )
                VALUES (%s, %s, %s, %s, %s, 0, %s, %s)
                RETURNING id, username, email, native_language, current_learning, streak_days, role,
                          created_at, updated_at, settings_json
                """,
                (
                    username,
                    email,
                    password_hash,
                    native_language,
                    current_learning,
                    role,
                    default_settings_json,
                ),
            )
        else:
            cur.execute(
                """
                INSERT INTO users (
                    username, email, password_hash,
                    native_language, current_learning,
                    streak_days, role
                )
                VALUES (%s, %s, %s, %s, %s, 0, %s)
                RETURNING id, username, email, native_language, current_learning, streak_days, role,
                          created_at, updated_at
                """,
                (
                    username,
                    email,
                    password_hash,
                    native_language,
                    current_learning,
                    role,
                ),
            )
        user_row = cur.fetchone()

        # Telegram notifications defaults for new users
        try:
            cur.execute(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_name='users'
                  AND column_name IN ('telegram_self_reports_enabled')
                """
            )
            rows = cur.fetchall() or []
            cols = {r.get('column_name') if isinstance(r, dict) else r[0] for r in rows}
            if 'telegram_self_reports_enabled' in cols:
                cur.execute(
                    "UPDATE users SET telegram_self_reports_enabled = TRUE WHERE id = %s",
                    (user_row["id"],),
                )
        except Exception:
            pass

        # Очищаем и заполняем user_learning_languages
        # Сначала гарантируем, что все нужные языки есть в таблице languages,
        # иначе вставка упадёт по внешнему ключу (language_code_fkey).
        normalized_langs = [
            str(x).strip().lower()
            for x in learning_languages
            if isinstance(x, str) and str(x).strip()
        ]
        _ensure_languages_exist(cur, normalized_langs)
        cur.execute(
            "DELETE FROM user_learning_languages WHERE user_id = %s",
            (user_row["id"],),
        )
        for lang_code in normalized_langs:
            cur.execute(
                """
                INSERT INTO user_learning_languages (user_id, language_code)
                VALUES (%s, %s)
                ON CONFLICT DO NOTHING
                """,
                (user_row["id"], lang_code),
            )

        # Устанавливаем tr_* флаги изучаемых языков (аналогично update_user),
        # чтобы у новых пользователей в профиле не появлялся английский вместо
        # выбранных языков изучения.
        tr_columns = []
        selected_langs = set(normalized_langs)
        try:
            cur.execute("""
                SELECT column_name
                FROM information_schema.columns
                WHERE table_name='users' AND column_name LIKE 'tr\_%' ESCAPE '\\'
                ORDER BY column_name
            """)
            tr_rows = cur.fetchall()
            tr_columns = [r['column_name'] if isinstance(r, dict) else r[0] for r in tr_rows]
            if tr_columns:
                parts = []
                vals = []
                for col in tr_columns:
                    code = col[3:]
                    parts.append(f"{col} = %s")
                    vals.append(code in selected_langs)
                vals.append(user_row["id"])
                cur.execute(
                    f"UPDATE users SET {', '.join(parts)} WHERE id = %s",
                    tuple(vals),
                )
        except Exception:
            pass

        conn.commit()

        # Автоматически добавляем на «Стол» пользователя диктанты по умолчанию
        # для изучаемых им языков (dictations.is_first_load IS TRUE).
        try:
            from .db_books import add_default_dictations_to_desk
            add_default_dictations_to_desk(
                int(user_row["id"]),
                normalized_langs,
            )
        except Exception:
            pass

        result = {
            "id": user_row["id"],
            "username": user_row["username"],
            "email": user_row["email"],
            "native_language": user_row["native_language"],
            "current_learning": user_row["current_learning"],
            "learning_languages": normalized_langs,
            "streak_days": user_row["streak_days"],
            "role": user_row["role"],
            "created_at": user_row["created_at"].isoformat() if user_row["created_at"] else None,
            "updated_at": user_row["updated_at"].isoformat() if user_row["updated_at"] else None,
        }
        if has_settings_json and "settings_json" in user_row:
            result["settings_json"] = user_row.get("settings_json")
        # Добавляем tr_* флаги в ответ регистрации, чтобы фронтенд получил
        # полные данные пользователя сразу после создания аккаунта.
        for col in tr_columns:
            code = col[3:]
            result[col] = code in selected_langs
        return result
    finally:
        cur.close()
        conn.close()


def _ensure_users_password_reset_columns(cur) -> None:
    cur.execute(
        """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_name='users'
          AND column_name IN ('password_reset_token', 'password_reset_expires_at', 'password_reset_last_request_at')
        """
    )
    rows = cur.fetchall() or []
    cols = {r.get('column_name') if isinstance(r, dict) else r[0] for r in rows}
    if 'password_reset_token' not in cols:
        cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_token TEXT")
    if 'password_reset_expires_at' not in cols:
        cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_expires_at TIMESTAMPTZ")
    if 'password_reset_last_request_at' not in cols:
        cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_last_request_at TIMESTAMPTZ")


def create_password_reset_token(email: str, ttl_minutes: int = 30, cooldown_seconds: int = 120) -> Optional[str]:
    email_norm = (email or '').strip().lower()
    if not email_norm:
        return None

    conn, cur = get_db_cursor()
    try:
        _ensure_users_password_reset_columns(cur)
        cur.execute(
            """
            SELECT id,
                   password_reset_last_request_at
            FROM users
            WHERE email = %s
            """,
            (email_norm,),
        )
        row = cur.fetchone() or None
        if not row:
            conn.commit()
            return None

        last_req = row.get('password_reset_last_request_at')
        if last_req is not None:
            cur.execute("SELECT EXTRACT(EPOCH FROM (NOW() - %s)) AS diff", (last_req,))
            diff = (cur.fetchone() or {}).get('diff')
            try:
                diff_f = float(diff) if diff is not None else None
            except Exception:
                diff_f = None
            if diff_f is not None and diff_f < float(cooldown_seconds):
                conn.commit()
                return None

        token = secrets.token_urlsafe(24)
        expires_at = datetime.now(timezone.utc) + timedelta(minutes=int(ttl_minutes))

        cur.execute(
            """
            UPDATE users
            SET password_reset_token = %s,
                password_reset_expires_at = %s,
                password_reset_last_request_at = NOW(),
                updated_at = CURRENT_TIMESTAMP
            WHERE email = %s
            """,
            (token, expires_at, email_norm),
        )
        conn.commit()
        return token
    finally:
        cur.close()
        conn.close()


def reset_password_by_token(token: str, new_password: str) -> bool:
    t = (token or '').strip()
    if not t:
        return False
    if not new_password or len(str(new_password)) < 6:
        return False

    conn, cur = get_db_cursor()
    try:
        _ensure_users_password_reset_columns(cur)
        cur.execute(
            """
            SELECT id, password_reset_expires_at
            FROM users
            WHERE password_reset_token = %s
            LIMIT 1
            """,
            (t,),
        )
        row = cur.fetchone() or None
        if not row:
            conn.commit()
            return False

        expires_at = row.get('password_reset_expires_at')
        if expires_at is None:
            conn.commit()
            return False

        cur.execute("SELECT NOW() > %s AS expired", (expires_at,))
        expired = (cur.fetchone() or {}).get('expired')
        if expired:
            conn.commit()
            return False

        password_hash = generate_password_hash(str(new_password))
        cur.execute(
            """
            UPDATE users
            SET password_hash = %s,
                password_reset_token = NULL,
                password_reset_expires_at = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = %s
            """,
            (password_hash, int(row.get('id'))),
        )
        conn.commit()
        return True
    finally:
        cur.close()
        conn.close()


def get_user_by_email(email: str) -> Optional[dict]:
    """
    Возвращает пользователя по email или None.
    """
    conn, cur = get_db_cursor()
    try:
        # Проверяем наличие колонок
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='users' AND column_name IN (
                'settings_json',
                'audio_settings_json',
                'assignment_history_retention_days',
                'daily_activity_goal',
                'daily_time_plan',
                'daily_money_plan',
                'telegram_chat_id',
                'telegram_link_code',
                'telegram_self_reports_enabled',
                'avatar_filename',
                'use_forgetting_curve'
            )
        """)
        # RealDictCursor возвращает словари, поэтому используем 'column_name' как ключ
        rows = cur.fetchall()
        columns = {row['column_name'] if isinstance(row, dict) else row[0] for row in rows}
        has_settings_json = 'settings_json' in columns
        has_audio_settings_json = 'audio_settings_json' in columns
        has_assignment_history_retention_days = 'assignment_history_retention_days' in columns
        has_daily_activity_goal = 'daily_activity_goal' in columns
        has_daily_time_plan = 'daily_time_plan' in columns
        has_daily_money_plan = 'daily_money_plan' in columns
        has_telegram_chat_id = 'telegram_chat_id' in columns
        has_telegram_link_code = 'telegram_link_code' in columns
        has_telegram_self_reports_enabled = 'telegram_self_reports_enabled' in columns
        has_avatar_filename = 'avatar_filename' in columns
        has_use_forgetting_curve = 'use_forgetting_curve' in columns

        # tr_* flags (learning languages)
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='users' AND column_name LIKE 'tr\_%' ESCAPE '\\'
            ORDER BY column_name
        """)
        tr_rows = cur.fetchall()
        tr_columns = [r['column_name'] if isinstance(r, dict) else r[0] for r in tr_rows]
        
        # Формируем список полей для SELECT
        select_fields = [
            "u.id", "u.username", "u.email", "u.password_hash",
            "u.native_language", "u.current_learning", "u.streak_days",
            "u.role", "u.role_id", "u.created_at", "u.updated_at"
        ]
        if has_settings_json:
            select_fields.append("u.settings_json")
        if has_audio_settings_json:
            select_fields.append("u.audio_settings_json")
        if has_assignment_history_retention_days:
            select_fields.append("u.assignment_history_retention_days")
        if has_daily_activity_goal:
            select_fields.append("u.daily_activity_goal")
        if has_daily_time_plan:
            select_fields.append("u.daily_time_plan")
        if has_daily_money_plan:
            select_fields.append("u.daily_money_plan")
        if has_telegram_chat_id:
            select_fields.append("u.telegram_chat_id")
        if has_telegram_link_code:
            select_fields.append("u.telegram_link_code")
        if has_telegram_self_reports_enabled:
            select_fields.append("u.telegram_self_reports_enabled")
        if has_avatar_filename:
            select_fields.append("u.avatar_filename")
        if has_use_forgetting_curve:
            select_fields.append("u.use_forgetting_curve")

        for c in tr_columns:
            select_fields.append(f"u.{c}")
        
        cur.execute(
            f"""
            SELECT {', '.join(select_fields)}
            FROM users u
            WHERE u.email = %s
            """,
            (email,),
        )
        row = cur.fetchone()
        if not row:
            return None

        # Загружаем языки обучения
        cur.execute(
            """
            SELECT language_code
            FROM user_learning_languages
            WHERE user_id = %s
            ORDER BY language_code
            """,
            (row["id"],),
        )
        learning_languages = [r["language_code"] for r in cur.fetchall()]

        result = {
            "id": row["id"],
            "username": row["username"],
            "email": row["email"],
            "password_hash": row["password_hash"],
            "native_language": row["native_language"],
            "current_learning": row["current_learning"],
            "learning_languages": learning_languages,
            "streak_days": row["streak_days"],
            "role": row["role"],
            "role_id": row.get("role_id"),
            "created_at": row["created_at"].isoformat() if row["created_at"] else None,
            "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
        }
        
        # Добавляем settings_json (приоритет) или audio_settings_json (для обратной совместимости)
        if has_settings_json and "settings_json" in row:
            result["settings_json"] = row.get("settings_json")
        elif has_audio_settings_json and "audio_settings_json" in row:
            result["audio_settings_json"] = row.get("audio_settings_json")

        if has_assignment_history_retention_days and "assignment_history_retention_days" in row:
            result["assignment_history_retention_days"] = row.get("assignment_history_retention_days")

        if has_daily_activity_goal and "daily_activity_goal" in row:
            result["daily_activity_goal"] = row.get("daily_activity_goal")

        if has_daily_time_plan and "daily_time_plan" in row:
            result["daily_time_plan"] = row.get("daily_time_plan")

        if has_daily_money_plan and "daily_money_plan" in row:
            result["daily_money_plan"] = row.get("daily_money_plan")

        if has_telegram_chat_id and "telegram_chat_id" in row:
            result["telegram_chat_id"] = row.get("telegram_chat_id")
        if has_telegram_link_code and "telegram_link_code" in row:
            result["telegram_link_code"] = row.get("telegram_link_code")
        if has_telegram_self_reports_enabled and "telegram_self_reports_enabled" in row:
            result["telegram_self_reports_enabled"] = bool(row.get("telegram_self_reports_enabled"))
        if has_avatar_filename:
            result["avatar_filename"] = row.get("avatar_filename")

        if has_use_forgetting_curve and "use_forgetting_curve" in row:
            result["use_forgetting_curve"] = bool(row.get("use_forgetting_curve"))

        try:
            for c in tr_columns:
                if c in row:
                    result[c] = bool(row.get(c))
        except Exception:
            pass
        
        return result
    finally:
        cur.close()
        conn.close()


def verify_user_password(email: str, password: str) -> Optional[dict]:
    """
    Проверяет пароль пользователя.

    Возвращает dict с данными пользователя (без password_hash), если пароль верный,
    иначе None.
    """
    user = get_user_by_email(email)
    if not user or not user.get("password_hash"):
        return None

    if not check_user_password_hash(password, user["password_hash"]):
        return None

    # Не возвращаем hash наружу
    user_copy = dict(user)
    user_copy.pop("password_hash", None)
    return user_copy


def check_user_password_hash(plain_password: str, password_hash: str) -> bool:
    """Обёртка над check_password_hash (удобно вызывать из разных мест)."""
    return check_password_hash(password_hash, plain_password)


def update_user(email: str, updates: dict) -> Optional[dict]:
    """
    Обновляет данные пользователя в БД.
    
    Args:
        email: Email пользователя
        updates: Словарь с полями для обновления:
            - username
            - password (будет захеширован)
            - native_language
            - current_learning
            - learning_languages (список языков)
            - settings_json (приоритет) или audio_settings_json (для обратной совместимости)
    
    Returns:
        Обновленный словарь с данными пользователя или None, если пользователь не найден
    """
    from werkzeug.security import generate_password_hash
    
    conn, cur = get_db_cursor()
    try:
        # Проверяем существование пользователя
        cur.execute("SELECT id FROM users WHERE email = %s", (email,))
        user_row = cur.fetchone()
        if not user_row:
            return None
        
        user_id = user_row["id"]
        
        # Формируем список полей для обновления
        update_fields = []
        update_values = []
        
        if 'username' in updates:
            update_fields.append("username = %s")
            update_values.append(updates['username'])
        
        if 'password' in updates and updates['password']:
            password_hash = generate_password_hash(updates['password'])
            update_fields.append("password_hash = %s")
            update_values.append(password_hash)
        
        if 'native_language' in updates:
            update_fields.append("native_language = %s")
            update_values.append(updates['native_language'])
        
        if 'current_learning' in updates:
            update_fields.append("current_learning = %s")
            update_values.append(updates['current_learning'])
        
        if 'streak_days' in updates:
            update_fields.append("streak_days = %s")
            update_values.append(updates['streak_days'])
        
        # Проверяем наличие колонок settings_json, audio_settings_json, assignment_history_retention_days и telegram_self_reports_enabled
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='users' AND column_name IN (
                'settings_json',
                'audio_settings_json',
                'assignment_history_retention_days',
                'daily_activity_goal',
                'daily_time_plan',
                'daily_money_plan',
                'telegram_self_reports_enabled',
                'use_forgetting_curve'
            )
        """)
        # RealDictCursor возвращает словари, поэтому используем 'column_name' как ключ
        rows = cur.fetchall()
        columns = {row['column_name'] if isinstance(row, dict) else row[0] for row in rows}
        has_settings_json = 'settings_json' in columns
        has_audio_settings_json = 'audio_settings_json' in columns
        has_assignment_history_retention_days = 'assignment_history_retention_days' in columns
        has_daily_activity_goal = 'daily_activity_goal' in columns
        has_daily_time_plan = 'daily_time_plan' in columns
        has_daily_money_plan = 'daily_money_plan' in columns
        has_telegram_self_reports_enabled = 'telegram_self_reports_enabled' in columns
        has_use_forgetting_curve = 'use_forgetting_curve' in columns

        tr_columns = []
        try:
            cur.execute("""
                SELECT column_name
                FROM information_schema.columns
                WHERE table_name='users' AND column_name LIKE 'tr\_%' ESCAPE '\\'
                ORDER BY column_name
            """)
            tr_rows = cur.fetchall()
            tr_columns = [r['column_name'] if isinstance(r, dict) else r[0] for r in tr_rows]
        except Exception:
            tr_columns = []

        if 'assignment_history_retention_days' in updates:
            if has_assignment_history_retention_days:
                v = updates.get('assignment_history_retention_days')
                try:
                    v_int = int(v)
                except Exception:
                    v_int = 7
                if v_int not in (0, 7, 30):
                    v_int = 7
                update_fields.append("assignment_history_retention_days = %s")
                update_values.append(v_int)
            else:
                raise RuntimeError(
                    "DB schema mismatch: column users.assignment_history_retention_days is missing. "
                    "Apply migrations/add_assignment_history_retention_days_to_users.sql"
                )

        if 'daily_activity_goal' in updates:
            if has_daily_activity_goal:
                v = updates.get('daily_activity_goal')
                try:
                    v_int = int(v)
                except Exception:
                    v_int = 100
                if v_int < 0:
                    v_int = 0
                if v_int > 100000:
                    v_int = 100000
                update_fields.append("daily_activity_goal = %s")
                update_values.append(v_int)
            else:
                raise RuntimeError(
                    "DB schema mismatch: column users.daily_activity_goal is missing. "
                    "Apply migrations/add_daily_activity_goal_to_users.sql"
                )

        if 'daily_time_plan' in updates:
            if has_daily_time_plan:
                v = updates.get('daily_time_plan')
                try:
                    v_int = int(v)
                except Exception:
                    v_int = 10
                if v_int < 10:
                    v_int = 10
                if v_int > 600:  # 10 hours max
                    v_int = 600
                update_fields.append("daily_time_plan = %s")
                update_values.append(v_int)
            else:
                raise RuntimeError(
                    "DB schema mismatch: column users.daily_time_plan is missing. "
                    "Apply migrations/add_daily_time_money_plan_to_users.sql"
                )

        if 'daily_money_plan' in updates:
            if has_daily_money_plan:
                v = updates.get('daily_money_plan')
                try:
                    v_int = int(v)
                except Exception:
                    v_int = 100
                if v_int < 100:
                    v_int = 100
                if v_int > 1000000:
                    v_int = 1000000
                update_fields.append("daily_money_plan = %s")
                update_values.append(v_int)
            else:
                raise RuntimeError(
                    "DB schema mismatch: column users.daily_money_plan is missing. "
                    "Apply migrations/add_daily_time_money_plan_to_users.sql"
                )
        
        # Обновляем settings_json (приоритет) или audio_settings_json (для обратной совместимости)
        if 'settings_json' in updates:
            if has_settings_json:
                update_fields.append("settings_json = %s")
                update_values.append(updates['settings_json'])
            else:
                raise RuntimeError(
                    "DB schema mismatch: column users.settings_json is missing. "
                    "Apply migrations/add_settings_json_to_users.sql (or add the column) to persist profile settings."
                )
        elif 'audio_settings_json' in updates and has_audio_settings_json:
            update_fields.append("audio_settings_json = %s")
            update_values.append(updates['audio_settings_json'])
        elif 'audio_settings_json' in updates and not has_audio_settings_json:
            raise RuntimeError(
                "DB schema mismatch: column users.audio_settings_json is missing. "
                "Apply migrations/add_audio_settings_json_to_users.sql (or add the column) to persist profile settings."
            )

        if 'telegram_self_reports_enabled' in updates:
            if has_telegram_self_reports_enabled:
                update_fields.append("telegram_self_reports_enabled = %s")
                update_values.append(bool(updates['telegram_self_reports_enabled']))
            else:
                raise RuntimeError(
                    "DB schema mismatch: column users.telegram_self_reports_enabled is missing. "
                    "Apply migrations/add_personal_groups_and_self_telegram_reports.sql"
                )

        if 'use_forgetting_curve' in updates:
            if has_use_forgetting_curve:
                update_fields.append("use_forgetting_curve = %s")
                update_values.append(bool(updates['use_forgetting_curve']))
            else:
                raise RuntimeError(
                    "DB schema mismatch: column users.use_forgetting_curve is missing. "
                    "Apply migrations/add_memory_curve_tables.sql"
                )
        
        # Обновляем updated_at
        update_fields.append("updated_at = CURRENT_TIMESTAMP")
        
        # Выполняем UPDATE если есть что обновлять
        if update_fields:
            update_values.append(email)  # для WHERE условия
            update_query = f"UPDATE users SET {', '.join(update_fields)} WHERE email = %s"
            cur.execute(update_query, update_values)

        # Обновляем tr_* флаги если они есть в таблице
        try:
            needs_tr_update = False
            if tr_columns:
                if 'learning_languages' in updates:
                    needs_tr_update = True
                else:
                    for k in updates.keys():
                        if isinstance(k, str) and k.startswith('tr_'):
                            needs_tr_update = True
                            break

            if needs_tr_update:
                selected = set()
                if 'learning_languages' in updates and isinstance(updates.get('learning_languages'), list):
                    selected = {str(x).strip().lower() for x in updates.get('learning_languages') if isinstance(x, str) and str(x).strip()}
                else:
                    for k, v in updates.items():
                        if isinstance(k, str) and k.startswith('tr_') and bool(v):
                            selected.add(k[3:].strip().lower())

                # one UPDATE setting all columns
                if tr_columns:
                    parts = []
                    vals = []
                    for col in tr_columns:
                        code = col[3:]
                        parts.append(f"{col} = %s")
                        vals.append(code in selected)
                    vals.append(email)
                    cur.execute(
                        f"UPDATE users SET {', '.join(parts)}, updated_at = CURRENT_TIMESTAMP WHERE email = %s",
                        tuple(vals),
                    )
        except Exception:
            pass
        
        # Обновляем языки обучения если указаны
        if 'learning_languages' in updates:
            print(f"[db_users.update_user] learning_languages in updates: {updates['learning_languages']}")
            # Сначала гарантируем, что все нужные языки есть в таблице languages,
            # иначе вставка упадёт по внешнему ключу (language_code_fkey).
            _ensure_languages_exist(cur, updates['learning_languages'])
            # Удаляем старые языки
            cur.execute("DELETE FROM user_learning_languages WHERE user_id = %s", (user_id,))
            # Добавляем новые
            for lang_code in updates['learning_languages']:
                print(f"[db_users.update_user] inserting lang_code: {lang_code}")
                cur.execute(
                    """
                    INSERT INTO user_learning_languages (user_id, language_code)
                    VALUES (%s, %s)
                    ON CONFLICT DO NOTHING
                    """,
                    (user_id, lang_code.lower()),
                )
        
        conn.commit()
        
        # Возвращаем обновленные данные пользователя
        return get_user_by_email(email)
        
    finally:
        cur.close()
        conn.close()


def set_user_avatar_filename(user_id: int, avatar_filename: Optional[str]) -> bool:
    """Сохраняет версию аватара (timestamp_ms) в users.avatar_filename.

    Возвращает True при успехе, False — если пользователь не найден или
    колонка avatar_filename отсутствует.
    """
    conn, cur = get_db_cursor()
    try:
        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_name='users' AND column_name='avatar_filename'
        """)
        if cur.fetchone() is None:
            return False

        cur.execute(
            "UPDATE users SET avatar_filename = %s, updated_at = CURRENT_TIMESTAMP WHERE id = %s",
            (avatar_filename, user_id),
        )
        if cur.rowcount == 0:
            return False
        conn.commit()
        return True
    finally:
        cur.close()
        conn.close()


def _ensure_users_email_verification_columns(cur) -> None:
    cur.execute(
        """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_name='users'
          AND column_name IN (
              'email_verified',
              'email_verification_code',
              'email_verification_expires_at',
              'email_verification_last_request_at'
          )
        """
    )
    rows = cur.fetchall() or []
    cols = {r.get('column_name') if isinstance(r, dict) else r[0] for r in rows}
    if 'email_verified' not in cols:
        cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE")
    if 'email_verification_code' not in cols:
        cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_code VARCHAR(16)")
    if 'email_verification_expires_at' not in cols:
        cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_expires_at TIMESTAMPTZ")
    if 'email_verification_last_request_at' not in cols:
        cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_last_request_at TIMESTAMPTZ")


def create_email_verification_code(
    email: str,
    ttl_seconds: int = EMAIL_VERIFICATION_CODE_TTL_SECONDS,
    cooldown_seconds: int = EMAIL_VERIFICATION_CODE_COOLDOWN_SECONDS,
) -> Optional[str]:
    """Генерирует 6-значный код подтверждения почты и сохраняет его в БД.

    Возвращает код (строка), либо None, если ещё не истёк cooldown.
    """
    email_norm = (email or '').strip().lower()
    if not email_norm:
        return None

    conn, cur = get_db_cursor()
    try:
        _ensure_users_email_verification_columns(cur)
        cur.execute(
            """
            SELECT id, email_verification_last_request_at
            FROM users
            WHERE email = %s
            """,
            (email_norm,),
        )
        row = cur.fetchone() or None
        if not row:
            conn.commit()
            return None

        last_req = row.get('email_verification_last_request_at')
        if last_req is not None:
            cur.execute("SELECT EXTRACT(EPOCH FROM (NOW() - %s)) AS diff", (last_req,))
            diff = (cur.fetchone() or {}).get('diff')
            try:
                diff_f = float(diff) if diff is not None else None
            except Exception:
                diff_f = None
            if diff_f is not None and diff_f < float(cooldown_seconds):
                conn.commit()
                return None

        code = f"{secrets.randbelow(1000000):06d}"
        expires_at = datetime.now(timezone.utc) + timedelta(seconds=int(ttl_seconds))

        cur.execute(
            """
            UPDATE users
            SET email_verification_code = %s,
                email_verification_expires_at = %s,
                email_verification_last_request_at = NOW(),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = %s
            """,
            (code, expires_at, int(row.get('id'))),
        )
        conn.commit()
        return code
    finally:
        cur.close()
        conn.close()


def verify_email_code(email: str, code: str) -> bool:
    """Проверяет код подтверждения почты и помечает email как подтверждённый."""
    email_norm = (email or '').strip().lower()
    code_norm = (code or '').strip()
    if not email_norm or not code_norm:
        return False

    conn, cur = get_db_cursor()
    try:
        _ensure_users_email_verification_columns(cur)
        cur.execute(
            """
            SELECT id, email_verification_code, email_verification_expires_at
            FROM users
            WHERE email = %s
            LIMIT 1
            """,
            (email_norm,),
        )
        row = cur.fetchone() or None
        if not row:
            conn.commit()
            return False

        if not row.get('email_verification_code'):
            conn.commit()
            return False
        if row.get('email_verification_code') != code_norm:
            conn.commit()
            return False

        expires_at = row.get('email_verification_expires_at')
        if expires_at is None:
            conn.commit()
            return False

        cur.execute("SELECT NOW() > %s AS expired", (expires_at,))
        expired = (cur.fetchone() or {}).get('expired')
        if expired:
            conn.commit()
            return False

        cur.execute(
            """
            UPDATE users
            SET email_verified = TRUE,
                email_verification_code = NULL,
                email_verification_expires_at = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = %s
            """,
            (int(row.get('id')),),
        )
        conn.commit()
        return True
    finally:
        cur.close()
        conn.close()


def is_email_verified(email: str) -> bool:
    email_norm = (email or '').strip().lower()
    if not email_norm:
        return False

    conn, cur = get_db_cursor()
    try:
        _ensure_users_email_verification_columns(cur)
        cur.execute("SELECT email_verified FROM users WHERE email = %s", (email_norm,))
        row = cur.fetchone() or None
        if not row:
            return False
        return bool(row.get('email_verified'))
    finally:
        cur.close()
        conn.close()


def mark_email_verified(email: str) -> bool:
    """Помечает email как подтверждённый (например, при входе через OAuth)."""
    email_norm = (email or '').strip().lower()
    if not email_norm:
        return False

    conn, cur = get_db_cursor()
    try:
        _ensure_users_email_verification_columns(cur)
        cur.execute(
            """
            UPDATE users
            SET email_verified = TRUE,
                email_verification_code = NULL,
                email_verification_expires_at = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE email = %s
            """,
            (email_norm,),
        )
        conn.commit()
        return True
    finally:
        cur.close()
        conn.close()


def list_users_with_counts() -> List[dict]:
    """
    Возвращает список всех пользователей с количеством созданных ими книг
    и диктантов.

    Книги считаются по books.creator_user_id, диктанты — по dictations.owner_id.
    Используем COUNT(DISTINCT ...), т.к. LEFT JOIN по обеим таблицам даёт
    декартово произведение.
    """
    conn, cur = get_db_cursor()
    try:
        cur.execute(
            """
            SELECT
                u.id,
                u.username,
                u.email,
                COUNT(DISTINCT b.id)::int AS books_count,
                COUNT(DISTINCT d.id)::int AS dictations_count
            FROM users u
            LEFT JOIN books b ON b.creator_user_id = u.id
            LEFT JOIN dictations d ON d.owner_id = u.id
            GROUP BY u.id, u.username, u.email
            ORDER BY u.id ASC
            """
        )
        rows = cur.fetchall()
        return [
            {
                "id": r["id"],
                "username": r["username"],
                "email": r["email"],
                "books_count": int(r["books_count"] or 0),
                "dictations_count": int(r["dictations_count"] or 0),
            }
            for r in rows
        ]
    finally:
        cur.close()
        conn.close()


def delete_user_with_transfer(
    user_id: int,
    transfer_to_admin: bool,
    admin_id: int,
) -> dict:
    """
    Удаляет пользователя.

    Если transfer_to_admin=True — диктанты и книги не удаляются, а их авторство
    передаётся администратору (dictations.owner_id и books.creator_user_id).

    Если transfer_to_admin=False — диктанты и книги пользователя удаляются,
    а сам пользователь затем удаляется из БД.

    Возвращает {"success": True, ...} или {"success": False, "error": ...}.
    """
    try:
        user_id = int(user_id)
    except (TypeError, ValueError):
        return {"success": False, "error": "Некорректный user_id"}
    try:
        admin_id = int(admin_id)
    except (TypeError, ValueError):
        return {"success": False, "error": "Не удалось определить администратора"}

    if user_id == admin_id:
        return {"success": False, "error": "Нельзя удалить текущего администратора"}

    conn, cur = get_db_cursor()
    try:
        cur.execute("SELECT id, email FROM users WHERE id = %s", (user_id,))
        user_row = cur.fetchone()
        if not user_row:
            return {"success": False, "error": "Пользователь не найден"}

        # Проверяем, что админ существует.
        cur.execute("SELECT id FROM users WHERE id = %s", (admin_id,))
        if not cur.fetchone():
            return {"success": False, "error": "Администратор не найден"}

        # Список существующих таблиц для безопасного удаления ссылок.
        cur.execute(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
        )
        existing_tables = {r["table_name"] for r in cur.fetchall()}

        def _delete_if_exists(table_name: str, sql: str, params) -> None:
            if table_name in existing_tables:
                cur.execute(sql, params)

        if transfer_to_admin:
            # Передаём авторство администратору, ничего не удаляя.
            _delete_if_exists(
                "books",
                "UPDATE books SET creator_user_id = %s WHERE creator_user_id = %s",
                (admin_id, user_id),
            )
            _delete_if_exists(
                "dictations",
                "UPDATE dictations SET owner_id = %s WHERE owner_id = %s",
                (admin_id, user_id),
            )
        else:
            # 1. Удаляем диктанты пользователя и все ссылки на них.
            #    Набор таблиц повторяет delete_book() из helpers/db_books.py,
            #    чтобы не нарушить FK, у которых нет ON DELETE CASCADE.
            for _table, _sql in [
                ("history_by_day", "DELETE FROM history_by_day WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("plan_user", "DELETE FROM plan_user WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("dictation_work", "DELETE FROM dictation_work WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("history_current", "DELETE FROM history_current WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("desk_items", "DELETE FROM desk_items WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("dictation_sentences", "DELETE FROM dictation_sentences WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("dictation_exercises", "DELETE FROM dictation_exercises WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("history_activity", "DELETE FROM history_activity WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("history_successes", "DELETE FROM history_successes WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("dictation_records", "DELETE FROM dictation_records WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("dictation_votes", "DELETE FROM dictation_votes WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
                ("book_dictations", "DELETE FROM book_dictations WHERE dictation_id IN (SELECT id FROM dictations WHERE owner_id = %s)"),
            ]:
                _delete_if_exists(_table, _sql, (user_id,))

            _delete_if_exists(
                "dictations",
                "DELETE FROM dictations WHERE owner_id = %s",
                (user_id,),
            )

            # 2. Удаляем книги пользователя: сначала ссылки, затем книги от листьев
            #    к корню, чтобы не нарушить FK books.parent_id и books.root_book_id.
            cur.execute(
                "SELECT id, parent_id FROM books WHERE creator_user_id = %s",
                (user_id,),
            )
            book_rows = cur.fetchall()
            book_ids = sorted({int(r["id"]) for r in book_rows})
            parent_map = {
                int(r["id"]): (int(r["parent_id"]) if r.get("parent_id") is not None else None)
                for r in book_rows
            }

            if book_ids:
                _delete_if_exists(
                    "user_books",
                    """
                    DELETE FROM user_books
                    WHERE book_id IN (SELECT id FROM books WHERE creator_user_id = %s)
                    """,
                    (user_id,),
                )
                _delete_if_exists(
                    "book_dictations",
                    """
                    DELETE FROM book_dictations
                    WHERE book_id IN (SELECT id FROM books WHERE creator_user_id = %s)
                    """,
                    (user_id,),
                )

                remaining = set(book_ids)
                while remaining:
                    progressed = False
                    for bid in sorted(remaining):
                        pid = parent_map.get(bid)
                        if pid is not None and pid in remaining:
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

        # 3. Удаляем личные ссылки пользователя на чужие материалы (стол и полка),
        #    чтобы не нарушить возможные FK desk_items.user_id / user_books.user_id.
        _delete_if_exists(
            "desk_items",
            "DELETE FROM desk_items WHERE user_id = %s",
            (user_id,),
        )
        _delete_if_exists(
            "user_books",
            "DELETE FROM user_books WHERE user_id = %s",
            (user_id,),
        )

        # 4. Обходим FK ON DELETE RESTRICT к users(id):
        #    - history_by_day.teacher_id (NOT NULL) — передаём администратору;
        #    - groups.teacher_id — передаём администратору.
        _delete_if_exists(
            "history_by_day",
            "UPDATE history_by_day SET teacher_id = %s WHERE teacher_id = %s",
            (admin_id, user_id),
        )
        _delete_if_exists(
            "groups",
            "UPDATE groups SET teacher_id = %s WHERE teacher_id = %s",
            (admin_id, user_id),
        )

        # 5. Удаляем пользователя (остальные FK — ON DELETE CASCADE / SET NULL).
        cur.execute("DELETE FROM users WHERE id = %s", (user_id,))
        deleted = cur.rowcount > 0
        conn.commit()

        return {
            "success": True,
            "deleted": deleted,
            "message": (
                "Пользователь удалён, авторство передано администратору"
                if transfer_to_admin
                else "Пользователь и его диктанты/книги удалены"
            ),
        }
    except Exception as exc:
        conn.rollback()
        return {"success": False, "error": str(exc)}
    finally:
        cur.close()
        conn.close()

