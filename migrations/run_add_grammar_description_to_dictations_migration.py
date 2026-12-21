#!/usr/bin/env python3
"""
Скрипт для выполнения SQL миграции напрямую
Добавляет поле grammar_description в таблицу dictations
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
    """Выполняет SQL миграцию для добавления поля grammar_description в таблицу dictations"""

    # Читаем SQL файл
    sql_file = project_root / 'migrations' / 'add_grammar_description_to_dictations.sql'

    if not sql_file.exists():
        print(f"❌ Файл миграции не найден: {sql_file}")
        return False

    with open(sql_file, 'r', encoding='utf-8') as f:
        sql = f.read()

    try:
        # Подключаемся к БД
        print("🔌 Подключение к базе данных...")
        conn = get_db_connection()
        cursor = conn.cursor()

        # Выполняем SQL
        print("📝 Выполнение миграции...")
        cursor.execute(sql)

        # Коммитим изменения
        conn.commit()

        print("✅ Миграция успешно выполнена!")
        print("   Добавлено поле: grammar_description в таблицу dictations")

        # Проверяем, что поле добавлено
        cursor.execute("""
            SELECT column_name, data_type
            FROM information_schema.columns
            WHERE table_name = 'dictations'
            AND column_name = 'grammar_description'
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
    success = run_migration()
    sys.exit(0 if success else 1)
