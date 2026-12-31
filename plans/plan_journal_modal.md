# Журнал планов (Plan Journal) + учительская сводка на дату

Статус: **план согласован** (готово к реализации).

## 1. Исходные факты (что уже есть)

### 1.1 Данные
- `plan_user` — одна строка на связку «учитель → ученик → диктант»:
  `id`, `teacher_user_id`, `student_user_id`, `group_id`, `dictation_id`,
  `assigned_date` (DATE), `done_date` (TIMESTAMP NULL), `state` (`in_work`/`done`/`cancelled`),
  `cancelled_at`, `created_at`, `updated_at`.
- Кривая Эббингауза — `dictation_work` (связка «user ↔ dictation»), состояния
  `in_progress`/`closed`/`paused`/`failed`, цели `training`/`goal0..goal4`.
  Логика в [`helpers/db_memory_curve.py`](../helpers/db_memory_curve.py).
- Ролей нет: каждый юзер — учитель (в т.ч. сам у себя через личную группу).
  Учитель = `teacher_user_id = текущий юзер`.

### 1.2 Backend
- [`helpers/db_assignments.py`](../helpers/db_assignments.py):
  - `list_group_assignments_for_teacher(group_id, teacher_id, include_archived=False)` —
    задания **одной группы** (JOIN users/groups/dictations → `dictation_title`,
    `dictation_language_code`, `dictation_level`, `dictation_sentences_count`,
    `dictation_cover_filename`, `dictation_cover_url`, `student_username`, `group_title`).
  - `list_my_plan_user_assignments_for_student(student_id, for_date)` — план ученика
    с состоянием кривой (`curve_state`, `curve_date`).
- [`routes/assignments.py`](../routes/assignments.py) — `/api/assignments/*`
  (только одна группа или один ученик; сквозного списка по всем группам нет).
- [`routes/plan_tasks.py`](../routes/plan_tasks.py) — заглушка (deprecated).

### 1.3 Frontend
- «Запланировать с» = [`templates/partials/plan_tasks_modal.html`](../templates/partials/plan_tasks_modal.html)
  + [`static/js/plan_tasks_modal.js`](../static/js/plan_tasks_modal.js) (`#plan-tasks-modal`),
  открывается из меню карточки действием `plan-tasks` (иконка `calendar-plus`).
  Сейчас СМЕШАННАЯ: выдача задания + таблица «Выданные задания» с отменой/редактором.
- Левое меню `#desktopToolPalette` в [`templates/desktop.html`](../templates/desktop.html):
  кнопка `desktop-plan` (иконка `calendar-check`) → [`StudentPlanPanel.open()`](../static/js/student_plan_panel.js:69).
  Ниже идёт `<div class="tool-palette-separator">`.
- Dropdown пользователя: `desktop-menu-tracker` (иконка `calendar`) → `ActivityTrackerReport`
  ([`static/js/statistics_report.js`](../static/js/statistics_report.js:2967)).
- Локальная [`static/js/lucide.js`](../static/js/lucide.js) **не содержит** `diagram-flow-horizontal`.

## 2. Согласованные решения

| Вопрос | Решение |
|--------|---------|
| Иконка новой кнопки | `workflow` (есть в локальной Lucide) |
| Статус «Актуальный / Неактуальный» | Актуальный = `state = in_work` И `assigned_date` ещё не прошло (>= сегодня); иначе Неактуальный |
| Роль «Журнала планов» | Только учитель: `teacher_user_id = текущий юзер`, по всем его группам |
| Кнопка desktop-plan (третье место) | Отдельная сводка на дату: поле выбора группы + выбора юзера; по умолчанию открывается «по себе» (текущий юзер); показывает актуальные диктанты на дату + диктанты, подошедшие по кривой Эббингауза |
| Журнал vs desktop-plan | **Две разные модалки**: «Журнал планов» (таблица-зеркало) и «Сводка на дату» (desktop-plan) |
| «Запланировать с» | Оставить только для создания/редактирования событий (заданий); убрать зеркальную таблицу выданных заданий |

## 3. Реализация

### 3.1 Backend — [`helpers/db_assignments.py`](../helpers/db_assignments.py)
Новый хелпер:
- `list_plan_journal_for_teacher(teacher_user_id, *, group_id=None, student_user_id=None,
  date_from=None, date_to=None, dictation_id=None)` — сквозной список `plan_user` по всем
  группам учителя с теми же JOIN и вычислением `dictation_cover_url`, плюс вычисляемые:
  - `status`: `"active"` / `"inactive"` (см. правила выше);
  - `start_date` = `assigned_date`, `close_date` = `done_date` (для колонки «дата старта/закрытия»);
  - `dictation_number` = `dictations.id` (везде в проекте номером диктанта служит его `id`).

Эндпоинт в [`routes/assignments.py`](../routes/assignments.py):
- `GET /api/assignments/teacher/journal` с query-параметрами `group_id`, `student_id`,
  `date_from`, `date_to`, `dictation_id` (все необязательные).

### 3.2 Новая модалка «Журнал планов»
- [`templates/partials/plan_journal_modal.html`](../templates/partials/plan_journal_modal.html):
  - строка 1: заголовок «Журнал планов» слева + крестик закрытия справа;
  - строка 2 (фильтры): «По группам / по юзерам» (выпадающий список юзеров — только ученики
    выбранной группы; если группа не выбрана — все юзеры по всем группам учителя),
    период «с _ по _», «По диктанту»;
  - таблица: дата старта/закрытия, номер диктанта, ковер (обложка), название, группа, юзер,
    статус (Актуальный/Неактуальный).
- [`static/js/plan_journal_modal.js`](../static/js/plan_journal_modal.js) — контроллер
  (загрузка групп `/groups/api/my`, учеников группы `/groups/api/group/<id>/students`,
  данных `/api/assignments/teacher/journal`, рендер, фильтры, `window.PlanJournalModal.open()`).
- [`static/css/plan_journal_modal.css`](../static/css/plan_journal_modal.css) — стили.
- Подключение в [`templates/desktop.html`](../templates/desktop.html) (partial + script + CSS).

### 3.3 Кнопка в левом меню
- Вставить в `#desktopToolPalette` сразу ПОД `desktop-plan` (перед разделителем):
  `<button data-action="desktop-plan-journal"><i data-lucide="workflow"></i></button>`.
- Обработчик в [`static/js/desktop.js`](../static/js/desktop.js) `initToolPalette()`
  + tooltip в `applyToolPaletteTooltips()` (`desktop.tooltips.plan_journal`).

### 3.4 Рефакторинг «Запланировать с»
- [`templates/partials/plan_tasks_modal.html`](../templates/partials/plan_tasks_modal.html) +
  [`static/js/plan_tasks_modal.js`](../static/js/plan_tasks_modal.js):
  оставить выбор группы → выбор учеников → дата → «Задать», редактор одной записи
  (смена даты / отмена). Убрать блок «Выданные задания» (зеркало) — он теперь в Журнале планов.

### 3.5 Сводка на дату (desktop-plan)
- Новая модалка «Сводка на дату» (или доработка StudentPlanPanel):
  - селектор группы + селектор юзера (по умолчанию текущий юзер);
  - дата (с prev/next/today, как в StudentPlanPanel);
  - два блока: (1) актуальные диктанты на дату, (2) диктанты, подошедшие по кривой Эббингауза.
- Backend: новый хелпер `list_teacher_day_summary(teacher_user_id, date, *, group_id=None,
  student_user_id=None)` — для выбранного юзера на дату возвращает актуальные `plan_user`
  + `dictation_work` с `curve_date == date` (повторения по кривой).
  Эндпоинт `GET /api/assignments/teacher/summary?date=...&group_id=...&student_id=...`.
- Заменить обработчик `desktop-plan` в [`static/js/desktop.js`](../static/js/desktop.js:1271)
  на открытие этой сводки. Учесть, что по наблюдению пользователя текущая `StudentPlanPanel`
  не работает — при рефакторинге проверить и исправить.

### 3.6 i18n
- Ключи в `static/i18n/*.json` (ru/uk/tr/en/ar) для: заголовков модалок, фильтров,
  колонок таблицы, статусов, тултипа новой кнопки.

### 3.7 Проверка
- Ручное тестирование: открытие журнала, фильтры (группа→юзеры, период, диктант),
  статусы; открытие сводки на дату (по умолчанию «по себе», смена группы/юзера);
  создание/редактирование задания через «Запланировать с».

## 4. Заметки на реализацию
- «Номер диктанта» = `dictations.id` (как и везде в проекте).
- Текущая поломка `StudentPlanPanel`: диагностировать при рефакторинге desktop-plan.
