#!/usr/bin/env python3
"""
Скрипт для выполнения SQL миграции напрямую.
Добавляет поле avatar_filename в таблицу users.
"""
import os
import sys
from pathlib import Path

# Добавляем корневую папку проекта в путь
project_root = Path(__file__).parent.parent
sys.path.insert(0, str(project_root))

# Загружаем переменные окружения из .env файла
from dotenv import load_dotenv
env_path = project_root / '.env'
if env_path.exists():
    load_dotenv(env_path)
    print(f"📄 Загружен .env файл: {env_path}")
else:
    print(f"⚠️  .env файл не найден: {env_path}")
    print("   Убедись, что DATABASE_URL установлен в переменных окружения")

from helpers.db import get_db_connection

def run_migration():
    """Выполняет SQL миграцию для добавления поля avatar_filename в таблицу users"""

    sql_file = project_root / 'migrations' / 'add_avatar_filename_to_users.sql'

    if not sql_file.exists():
        print(f"❌ Файл миграции не найден: {sql_file}")
        return False

    with open(sql_file, 'r', encoding='utf-8') as f:
        sql = f.read()

    try:
        print("🔌 Подключение к базе данных...")
        conn = get_db_connection()
        cursor = conn.cursor()

        print("📝 Выполнение миграции...")
        cursor.execute(sql)
        conn.commit()

        print("✅ Миграция успешно выполнена!")
        print("   Добавлено поле: avatar_filename в таблицу users")

        cursor.execute("""
            SELECT column_name, data_type
            FROM information_schema.columns
            WHERE table_name = 'users'
            AND column_name = 'avatar_filename'
        """)

        result = cursor.fetchone()
        if result:
            print(f"✅ Поле подтверждено: {result[0]} ({result[1]})")
        else:
            print("⚠️  Поле не найдено после миграции")

        cursor.close()
        conn.close()

        return True

    except Exception as e:
        print(f"❌ Ошибка при выполнении миграции: {e}")
        import traceback
        traceback.print_exc()
        if 'conn' in locals():
            conn.rollback()
            conn.close()
        return False

if __name__ == '__main__':
    print("=" * 60)
    print("Миграция: добавление поля avatar_filename в users")
    print("=" * 60)
    print()

    success = run_migration()

    if success:
        print()
        print("✅ Готово! Теперь можно использовать avatar_filename в коде.")
    else:
        print()
        print("❌ Миграция не выполнена. Проверь ошибки выше.")
        sys.exit(1)
