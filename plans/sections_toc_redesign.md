# Редизайн механизма «оглавление» для книг-курсов

## Цель

Позволить книге иметь **несколько независимых оглавлений** (например, по темам диктантов и по грамматике). Диктант принадлежит ровно одной книге, но может одновременно находиться в нескольких разделах/оглавлениях. Для этого «разделы» выносятся из таблицы `books` в отдельную таблицу, а связь «диктант ↔ раздел» становится many-to-many.

## Подтверждённые решения (по итогам уточнений)

1. Из `books` **полностью удаляются** `parent_id` и `root_book_id` — чистая плоская схема.
2. **Все существующие миграции удаляются целиком** (`migrations/` полностью: все `.sql`, `versions/`, `sql/`, `run_*.py`, `run_migration.py`, `README`). Создаётся один новый сырой SQL-файл `migrations/001_sections_toc.sql`. Alembic-версии не создаются. Пользователь запускает миграцию самостоятельно на рабочей и тестовой БД.
3. Новая структура — **одна таблица `books_sections`** (названа так, чтобы стояла рядом с `books`):
   - корень оглавления = строка с `parent_id IS NULL` и `root_section_id = id`;
   - обычный раздел = строка с заданным `parent_id` и `root_section_id` (рекурсия как раньше в `books`).
4. `book_dictations` **остаётся как есть** — единственная связь «диктант принадлежит ровно одной книге» (уникальный индекс `uniq_book_dictations_dictation_id`).
5. Новая таблица `dictations_section(dictation_id, section_id)` — many-to-many «диктант в разделе».
6. В карточке книги (окно просмотра книги) добавляется **селектор**: «весь список / оглавление 1 / оглавление 2 ...». При выборе отображается либо плоский список всех диктантов книги, либо рекурсивное дерево выбранного оглавления.
7. Название корня оглавления — **поле ввода над таблицей слева** («Оглавление ______»), рядом кнопки «+» и «ведро». Новая закладка создаёт корень с именем по умолчанию «Оглавление N», которое пользователь переименовывает.
8. «Ведро» удаляет **текущую выделенную строку** таблицы (выделение строки — как в редакторе диктантов). У закладок свои кнопки «+»/«ведро» справа в строке закладок (без обводок, прижаты вправо). Перед удалением закладки или строки — модалка-подтверждение.
9. Модалка «переместить диктант» переделывается: **выбор книги (обязательно) + один или несколько разделов (опционально, множественный выбор)**.
10. Из карточки книги в окне просмотра книги **удаляется** пункт меню «Добавить раздел».
11. Результаты дизайна фиксируются в `docs/dictafan_architecture.md`, старая структура разделов оттуда удаляется.

## Новая модель данных

```mermaid
erDiagram
    BOOKS ||--o{ BOOKS_SECTIONS : has
    BOOKS_SECTIONS ||--o{ BOOKS_SECTIONS : parent
    BOOKS_SECTIONS ||--o{ DICTATIONS_SECTION : links
    DICTATIONS ||--o{ DICTATIONS_SECTION : links
    BOOKS ||--o{ BOOK_DICTATIONS : owns
    DICTATIONS ||--|| BOOK_DICTATIONS : belongs
```

- `books`: плоская таблица (без `parent_id`, `root_book_id`).
- `books_sections(id, book_id, parent_id, root_section_id, title, order_index, created_at, updated_at)`:
  - `book_id` — книга, которой принадлежит оглавление (ранее «корень книги»);
  - `parent_id` — родительский раздел (`NULL` у корня оглавления);
  - `root_section_id` — корень оглавления (у корня равен своему `id`);
  - `order_index` — порядок среди разделов одного родителя.
- `dictations_section(dictation_id, section_id)` — many-to-many, PK по паре `(dictation_id, section_id)`, FK `ON DELETE CASCADE` на `dictations.id` и `books_sections.id`.
- `book_dictations` — без изменений.

## Миграция `migrations/001_sections_toc.sql`

Порядок действий в SQL:

```mermaid
flowchart TD
    A[Start] --> B[Перенаправить связи диктантов из разделов на корневую книгу]
    B --> C[Удалить строки-разделы из books]
    C --> D[Удалить FK на parent_id и root_book_id]
    D --> E[Удалить колонки parent_id и root_book_id из books]
    E --> F[Создать таблицу books_sections]
    F --> G[Создать таблицу dictations_section]
    G --> H[End]
```

Детально:

1. Для каждой строки-раздела (`parent_id IS NOT NULL`) в `book_dictations` перенаправить `book_id` на её `root_book_id` (если такой связи ещё нет — иначе удалить дубль, оставив минимальный `id`, как делает `move_dictation_to_book`).
2. Удалить все строки-разделы из `books` (`parent_id IS NOT NULL`), предварительно сняв ссылки на них.
3. Удалить FK-ограничения, ссылающиеся на `books.parent_id` / `books.root_book_id` (например, `books_root_book_id_fk`, `books_parent_id_fk`).
4. Удалить колонки `parent_id`, `root_book_id` (и связанные индексы) из `books`.
5. Создать `books_sections` с FK `book_id → books(id)` ON DELETE CASCADE, `parent_id → books_sections(id)` (NULL у корня), `root_section_id → books_sections(id)`.
6. Создать `dictations_section(dictation_id, section_id)` с PK `(dictation_id, section_id)` и FK ON DELETE CASCADE.

## Backend

### Новый модуль `helpers/db_sections.py`

- `get_tocs(book_id)` — список корней оглавлений книги (`parent_id IS NULL`).
- `create_toc(book_id, title)` — создаёт корень с `root_section_id = id`.
- `rename_toc(section_id, title)` / `update_section(...)`.
- `create_section(book_id, root_section_id, parent_id, title, order_index)`.
- `get_sections_tree(root_section_id)` — плоский список разделов оглавления.
- `get_child_sections(parent_id)`.
- `delete_section(section_id)` — удаление раздела (и, по согласованию, его потомков; связи в `dictations_section` чистятся через CASCADE).
- `set_dictation_sections(dictation_id, section_ids)` — синхронизация many-to-many.
- `get_dictations_section(section_id)` — диктанты, привязанные к разделу.
- `get_sections_dictation(dictation_id)` — разделы, в которые входит диктант.

### `helpers/db_books.py`

- Убрать `parent_id`/`root_book_id` из `create_book` (больше не заполняет `root_book_id`), `update_book`, `get_book_by_id`, `reserve_book_id`.
- `get_book_sections` / `get_book_sections_tree` — вынести/удалить; разделы теперь обслуживаются `db_sections.py`.
- `delete_book` — упрощается: удалить `book_dictations`, `dictations_section` (через `books_sections`), `books_sections` и саму книгу, без обхода дерева.
- `get_user_library_books` — фильтр `parent_id IS NULL` заменить на обычный выбор всех книг пользователя.

### `helpers/db_users.py`

- В `delete_user_with_transfer` заменить обход «от листьев к корню» (по `parent_id`) на плоское удаление книг; дополнительно удалить `dictations_section` и `books_sections` пользователя.

### `routes/library.py`

- Новые endpoint'ы (группа `/library/api/...`):
  - `GET /book/<id>/tocs` — корни оглавлений книги;
  - `POST /toc` — создать оглавление;
  - `PATCH /section/<id>` — переименовать/переместить раздел;
  - `POST /section` — создать раздел в оглавлении;
  - `DELETE /section/<id>` — удалить раздел;
  - `GET /section/<id>/dictations` — диктанты раздела;
  - `PUT /dictation/<id>/sections` — установить набор разделов диктанта.
- Переработать `POST /dictation/<id>/move-to-book`: принимать `{book_id (обязательно), section_ids (опционально, список)}`, вызвать `move_dictation_to_book` и затем `set_dictation_sections`.
- `GET /book/<id>/sections` и `/sections-tree` — либо удалить, либо перенаправить на `db_sections.py` (согласовать на реализации).

### `routes/statistics.py`

- В `api_dictation_report_data` (шаги 4–5 и построение иерархии) убрать чтение `parent_id`/`root_book_id`; читать принадлежность диктанта к разделу из `dictations_section`, а разделы — из `books_sections`. Иерархия остаётся «язык → книга → раздел → диктант → упражнения», но разделы берутся из `books_sections`, а не из строк-разделов `books`.

### Проверка `routes/dictation.py` и `routes/dictation_editor.py`

- Убедиться, что использование `book_dictations` (публичная фильтрация в `dictation.py`, восстановление `target_book_id` в `dictation_editor.py`) остаётся корректным в плоской модели. Ожидаемо без изменений структуры.

## Frontend

### `templates/partials/book_modal.html`

- В `#book-edit-modal` внизу добавить панель вкладок оглавлений: строка вкладок «Оглавление1 / Оглавление2 / ... / +» (кнопки +/ведро справа, без обводок) и таблица разделов выбранного оглавления с полем ввода названия корня над таблицей слева.
- Новая/переработанная модалка «новый раздел» (X сверху справа, жёлтая кнопка «сохранить» снизу справа, инфо о родителе + поле названия).
- В `#book-view-modal` в верхней части карточки — селектор «весь список / оглавление N ...».

### `static/js/book_modal.js`

- Логика вкладок оглавлений: создание закладки (имя по умолчанию «Оглавление N»), переименование корня, выбор активной закладки.
- Таблица разделов: выбор текущей строки, кнопки «+»/«ведро», модалка подтверждения удаления строки/закладки.
- Переработанная `handleSaveSection`/`openSectionModal` под новую модель (создание раздела в `books_sections`, а не книги).
- Удалить пункт меню `data-action="add-section"` из `renderActiveBookCard` и связанный обработчик.
- `openBookViewBook`/`renderBookContentTo`: селектор просмотра — «весь список» (плоский) либо рекурсивное дерево выбранного оглавления.
- `openMoveDictationModal`/`handleMoveDictation`: книга обязательна, разделы — множественный выбор.

## Затронутые файлы

- `migrations/` — очистить; добавить `migrations/001_sections_toc.sql`.
- `helpers/db_sections.py` — новый.
- `helpers/db_books.py`, `helpers/db_users.py`.
- `routes/library.py`, `routes/statistics.py`; проверить `routes/dictation.py`, `routes/dictation_editor.py`.
- `templates/partials/book_modal.html`, `static/js/book_modal.js`.
- `docs/dictafan_architecture.md`.

## Шаги реализации (итог)

1. Очистить `migrations/` и создать `001_sections_toc.sql`.
2. Создать `helpers/db_sections.py`.
3. Обновить `helpers/db_books.py` (плоская схема).
4. Обновить `helpers/db_users.py` (удаление пользователя).
5. Обновить `routes/library.py` (endpoints + move-to-book).
6. Обновить `routes/statistics.py` (иерархия отчёта).
7. Проверить `routes/dictation.py`, `routes/dictation_editor.py`.
8. Обновить `templates/partials/book_modal.html`.
9. Обновить `static/js/book_modal.js`.
10. Переработать модалку «переместить диктант».
11. Обновить `docs/dictafan_architecture.md`.
