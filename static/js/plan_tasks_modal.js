(function () {
  try {
    if (window.PlanTasksModal) return;

    function libT(key, params, fallback) {
      try {
        if (window.I18n && typeof window.I18n.t === 'function') {
          const v = window.I18n.t(key, params);
          if (v && v !== key) return v;
        }
      } catch (e) {
      }
      if (typeof fallback === 'string') return fallback;
      return String(key || '');
    }

    function t(key, fallback, params) {
      return libT(key, params, fallback);
    }

    function escapeHtml(value) {
      return String(value == null ? '' : value)
        .replace(/&/g, '&' + 'amp;')
        .replace(/</g, '&' + 'lt;')
        .replace(/>/g, '&' + 'gt;')
        .replace(/"/g, '&' + 'quot;')
        .replace(/'/g, '&' + '#39;');
    }

    function getToken() {
      try {
        if (window.UM && window.UM.token) return window.UM.token;
      } catch (e) {
      }
      try {
        return localStorage.getItem('jwt_token');
      } catch (e) {
        return null;
      }
    }

    async function apiRequest(url, options) {
      const opts = options && typeof options === 'object' ? options : {};
      const token = getToken();
      const headers = Object.assign({}, opts.headers || {});
      if (token) headers.Authorization = `Bearer ${token}`;
      if (!(opts.body instanceof FormData)) {
        headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      }

      const response = await fetch(url, Object.assign({}, opts, { headers, cache: 'no-store' }));

      if (response.status === 401 || response.status === 422) {
        try {
          if (window.UM) window.UM.requireAuth();
        } catch (e) {
        }
        throw new Error(t('private_library.assignments.auth_required', 'Требуется авторизация'));
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
        throw new Error(errorData.error || `HTTP ${response.status}`);
      }

      return response.json();
    }

    function showToast(message, opts) {
      const o = opts && typeof opts === 'object' ? opts : {};
      const durationMs = typeof o.durationMs === 'number' ? o.durationMs : 4000;
      const sticky = o && o.sticky === true;

      let el = document.getElementById('auto-toast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'auto-toast';
        el.style.position = 'fixed';
        el.style.left = '50%';
        el.style.top = '24px';
        el.style.transform = 'translateX(-50%)';
        el.style.zIndex = '200500';
        el.style.background = 'var(--bg-tooltip, rgba(0,0,0,0.78))';
        el.style.color = 'var(--text-on-tooltip, #fff)';
        el.style.padding = '10px 14px';
        el.style.borderRadius = '12px';
        el.style.fontSize = '14px';
        el.style.maxWidth = 'min(92vw, 520px)';
        el.style.boxShadow = '0 10px 30px var(--shadow-strong, rgba(0,0,0,0.25))';
        el.style.userSelect = 'text';
        el.style.cursor = 'pointer';
        el.style.display = 'none';
        el.addEventListener('click', () => {
          try { el.style.display = 'none'; } catch (e) { }
        });
        document.body.appendChild(el);
      }

      el.textContent = message || '';
      el.style.display = 'block';

      if (el._hideTimer) window.clearTimeout(el._hideTimer);
      if (!sticky) {
        el._hideTimer = window.setTimeout(() => {
          try { el.style.display = 'none'; } catch (e) { }
        }, durationMs);
      }
    }

    function getTodayIsoDate() {
      const d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }

    function renderLucide(root) {
      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons({ root: root || document });
        }
      } catch (e) {
      }
    }

    function ensurePlanTasksModal() {
      return document.getElementById('plan-tasks-modal');
    }

    function getDictationIdNum() {
      const idInput = document.getElementById('plan-tasks-dictation-id');
      const raw = idInput ? String(idInput.value || '').trim() : '';
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : null;
    }

    function getGroupIdNum() {
      const sel = document.getElementById('plan-tasks-group');
      const n = sel ? Number(sel.value) : NaN;
      return Number.isFinite(n) && n > 0 ? n : null;
    }

    // ---------------------------------------------------------------------
    // State
    // ---------------------------------------------------------------------

    const _planTasksStore = new WeakMap();

    function _ensureStore(modal) {
      if (!modal) return { students: [], assignments: [], selectedStudentIds: new Set(), selectedAssignmentIds: new Set() };
      const existing = _planTasksStore.get(modal);
      if (existing) return existing;
      const init = { students: [], assignments: [], selectedStudentIds: new Set(), selectedAssignmentIds: new Set() };
      _planTasksStore.set(modal, init);
      return init;
    }

    // ---------------------------------------------------------------------
    // Student list (left panel)
    // ---------------------------------------------------------------------

    async function _loadStudents(groupId) {
      const res = await apiRequest(`/groups/api/group/${encodeURIComponent(String(groupId))}/students`, { method: 'GET' });
      if (!res || !res.success) return [];
      return (Array.isArray(res.students) ? res.students : []).filter(s => s && s.kind !== 'email_invite');
    }

    function _selectedStudentIds(modal) {
      return _ensureStore(modal).selectedStudentIds;
    }

    function _renderStudentsTable(modal, students) {
      const body = document.getElementById('plan-tasks-students-body');
      const toggleAll = document.getElementById('plan-tasks-students-toggle-all');
      if (!body) return;

      const store = _ensureStore(modal);
      store.students = Array.isArray(students) ? students.slice() : [];
      const selected = store.selectedStudentIds;

      body.innerHTML = '';

      if (!store.students.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 3;
        td.style.padding = '12px 10px';
        td.style.color = 'var(--text-muted, rgba(0,0,0,0.55))';
        td.textContent = t('private_library.assignments.no_students', 'В группе нет учеников');
        tr.appendChild(td);
        body.appendChild(tr);
        if (toggleAll) toggleAll.checked = false;
        return;
      }

      store.students.forEach(s => {
        const sid = Number(s && s.id);
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid var(--border, rgba(0,0,0,0.06))';
        tr.dataset.studentId = String(sid);

        const tdCheck = document.createElement('td');
        tdCheck.style.padding = '6px 10px';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'plan-tasks-student-check';
        cb.checked = selected.has(sid);
        cb.addEventListener('change', () => {
          if (cb.checked) selected.add(sid);
          else selected.delete(sid);
          _syncStudentsToggleAll();
        });
        tdCheck.appendChild(cb);

        const tdName = document.createElement('td');
        tdName.style.padding = '10px';
        tdName.textContent = s && s.username ? String(s.username) : `User #${sid}`;

        const tdStatus = document.createElement('td');
        tdStatus.style.padding = '10px';
        tdStatus.style.color = 'var(--text-muted, rgba(0,0,0,0.55))';
        const a = _findAssignmentForStudent(sid);
        tdStatus.textContent = a
          ? (a.state === 'cancelled' ? t('private_library.assignments.state_cancelled', 'Отменено')
            : a.state === 'done' ? t('private_library.assignments.state_done', 'Выполнено')
            : String(a.assigned_date || ''))
          : t('private_library.assignments.no_assignment', 'Нет задания');

        tr.appendChild(tdCheck);
        tr.appendChild(tdName);
        tr.appendChild(tdStatus);
        body.appendChild(tr);
      });

      _syncStudentsToggleAll();
    }

    function _syncStudentsToggleAll() {
      const toggleAll = document.getElementById('plan-tasks-students-toggle-all');
      if (!toggleAll) return;
      const modal = ensurePlanTasksModal();
      const store = _ensureStore(modal);
      const total = store.students.length;
      const checked = store.students.filter(s => store.selectedStudentIds.has(Number(s && s.id))).length;
      toggleAll.checked = total > 0 && checked === total;
      toggleAll.indeterminate = checked > 0 && checked < total;
    }

    function _findAssignmentForStudent(studentId) {
      const modal = ensurePlanTasksModal();
      const store = _ensureStore(modal);
      const sid = Number(studentId);
      return (Array.isArray(store.assignments) ? store.assignments : []).find(a => Number(a && a.student_user_id) === sid) || null;
    }

    // ---------------------------------------------------------------------
    // Assignments list (right panel)
    // ---------------------------------------------------------------------

    async function _loadAssignments(groupId) {
      const res = await apiRequest(`/api/assignments/teacher/group/${encodeURIComponent(String(groupId))}`, { method: 'GET' });
      if (!res || !res.success) return [];
      return Array.isArray(res.assignments) ? res.assignments : [];
    }

    function _renderAssignmentsTable(modal, assignments) {
      const body = document.getElementById('plan-tasks-assignments-body');
      if (!body) return;

      const store = _ensureStore(modal);
      store.assignments = Array.isArray(assignments) ? assignments.slice() : [];
      const selected = store.selectedAssignmentIds;
      body.innerHTML = '';

      if (!store.assignments.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.style.padding = '12px 10px';
        td.style.color = 'var(--text-muted, rgba(0,0,0,0.55))';
        td.textContent = t('private_library.assignments.no_assignments', 'Заданий ещё нет');
        tr.appendChild(td);
        body.appendChild(tr);
        return;
      }

      store.assignments.forEach(a => {
        const id = Number(a && a.id);
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid var(--border, rgba(0,0,0,0.06))';
        tr.dataset.assignmentId = String(id);

        const tdCheck = document.createElement('td');
        tdCheck.style.padding = '6px 10px';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'plan-tasks-assignment-check';
        cb.checked = selected.has(id);
        cb.addEventListener('change', () => {
          if (cb.checked) selected.add(id);
          else selected.delete(id);
        });
        tdCheck.appendChild(cb);

        const tdName = document.createElement('td');
        tdName.style.padding = '10px';
        tdName.textContent = a && a.student_username ? String(a.student_username) : '';

        const tdDate = document.createElement('td');
        tdDate.style.padding = '10px';
        tdDate.style.whiteSpace = 'nowrap';
        tdDate.textContent = a && a.assigned_date ? String(a.assigned_date) : '';

        const tdState = document.createElement('td');
        tdState.style.padding = '10px';
        tdState.textContent = _assignmentStateLabel(a);

        const tdEdit = document.createElement('td');
        tdEdit.style.padding = '6px 10px';
        tdEdit.style.textAlign = 'right';
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'topbar-icon-btn plan-tasks-tool-btn';
        editBtn.title = t('private_library.assignments.edit_assignment', 'Редактировать');
        editBtn.innerHTML = '<i data-lucide="pencil"></i>';
        editBtn.addEventListener('click', () => { _openAssignmentEditor(id); });
        tdEdit.appendChild(editBtn);

        tr.appendChild(tdCheck);
        tr.appendChild(tdName);
        tr.appendChild(tdDate);
        tr.appendChild(tdState);
        tr.appendChild(tdEdit);
        body.appendChild(tr);
      });
      renderLucide(body);
    }

    function _assignmentStateLabel(a) {
      const state = a && a.state;
      if (state === 'cancelled') return t('private_library.assignments.state_cancelled', 'Отменено');
      if (state === 'done') return t('private_library.assignments.state_done', 'Выполнено');
      return t('private_library.assignments.state_in_work', 'В работе');
    }

    // ---------------------------------------------------------------------
    // Single-record editor
    // ---------------------------------------------------------------------

    async function _openAssignmentEditor(assignmentId) {
      const overlay = document.getElementById('plan-task-edit-overlay');
      if (!overlay) return;
      const infoEl = document.getElementById('plan-task-edit-info');
      const dateInput = document.getElementById('plan-task-edit-date');
      const saveBtn = document.getElementById('plan-task-edit-save');
      const cancelBtn = document.getElementById('plan-task-edit-cancel');
      const closeBtn = document.getElementById('plan-task-edit-close');

      overlay.dataset.assignmentId = String(assignmentId);

      if (infoEl) infoEl.textContent = t('private_library.assignments.loading', 'Загрузка…');
      if (dateInput) dateInput.value = '';
      overlay.style.display = 'flex';

      try {
        const res = await apiRequest(`/api/assignments/teacher/assignment/${encodeURIComponent(String(assignmentId))}`, { method: 'GET' });
        const a = res && res.success && res.assignment ? res.assignment : null;
        if (!a) {
          showToast(t('private_library.assignments.load_failed', 'Не удалось загрузить задание'), { durationMs: 2500 });
          overlay.style.display = 'none';
          return;
        }
        if (infoEl) infoEl.textContent = `${a.student_username || ''} — ${a.dictation_title || ''}`;
        if (dateInput) dateInput.value = a.assigned_date || '';
      } catch (e) {
        showToast(e && e.message ? String(e.message) : t('private_library.assignments.load_failed', 'Не удалось загрузить задание'), { durationMs: 3000 });
        overlay.style.display = 'none';
      }
    }

    function _closeAssignmentEditor() {
      const overlay = document.getElementById('plan-task-edit-overlay');
      if (overlay) overlay.style.display = 'none';
    }

    async function _saveAssignmentEditor() {
      const overlay = document.getElementById('plan-task-edit-overlay');
      if (!overlay) return;
      const assignmentIdRaw = String(overlay.dataset.assignmentId || '').trim();
      const assignmentId = Number(assignmentIdRaw);
      const dateInput = document.getElementById('plan-task-edit-date');
      const saveBtn = document.getElementById('plan-task-edit-save');

      const assignedDate = dateInput ? String(dateInput.value || '').trim() : '';
      if (!assignedDate) {
        showToast(t('private_library.assignments.date_required', 'Укажи дату'), { durationMs: 2200 });
        return;
      }
      if (!Number.isFinite(assignmentId) || assignmentId <= 0) return;

      if (saveBtn) saveBtn.disabled = true;
      try {
        await apiRequest(`/api/assignments/teacher/assignment/${encodeURIComponent(String(assignmentId))}`, {
          method: 'PUT',
          body: JSON.stringify({ assigned_date: assignedDate }),
        });
        _closeAssignmentEditor();
        showToast(t('private_library.assignments.saved', 'Сохранено'), { durationMs: 2000 });
        await _reload();
      } catch (e) {
        showToast(e && e.message ? String(e.message) : t('private_library.assignments.save_failed', 'Не удалось сохранить'), { durationMs: 3000 });
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    }

    async function _cancelAssignmentEditor() {
      const overlay = document.getElementById('plan-task-edit-overlay');
      if (!overlay) return;
      const assignmentIdRaw = String(overlay.dataset.assignmentId || '').trim();
      const assignmentId = Number(assignmentIdRaw);
      const cancelBtn = document.getElementById('plan-task-edit-cancel');
      if (!Number.isFinite(assignmentId) || assignmentId <= 0) return;

      const ok = window.confirm(t('private_library.assignments.cancel_confirm', 'Отменить это задание?'));
      if (!ok) return;

      if (cancelBtn) cancelBtn.disabled = true;
      try {
        await apiRequest('/api/assignments/teacher/cancel', {
          method: 'POST',
          body: JSON.stringify({ ids: [assignmentId] }),
        });
        _closeAssignmentEditor();
        showToast(t('private_library.assignments.cancelled', 'Задание отменено'), { durationMs: 2000 });
        await _reload();
      } catch (e) {
        showToast(e && e.message ? String(e.message) : t('private_library.assignments.cancel_failed', 'Не удалось отменить'), { durationMs: 3000 });
      } finally {
        if (cancelBtn) cancelBtn.disabled = false;
      }
    }

    // ---------------------------------------------------------------------
    // Group select
    // ---------------------------------------------------------------------

    async function _loadGroups() {
      const res = await apiRequest('/groups/api/my', { method: 'GET' });
      if (!res || !res.success) return [];
      const groups = Array.isArray(res.groups) ? res.groups : [];
      return groups.filter(g => g && g.is_personal !== true && !g.archived_at);
    }

    function _fillGroupsSelect(groups, preferredGroupId) {
      const sel = document.getElementById('plan-tasks-group');
      if (!sel) return null;
      sel.innerHTML = '';

      const items = Array.isArray(groups) ? groups : [];
      items.forEach(g => {
        const opt = document.createElement('option');
        opt.value = String(g && g.id != null ? g.id : '');
        opt.textContent = g && g.title ? String(g.title) : '';
        sel.appendChild(opt);
      });

      const pick = (() => {
        const pref = Number(preferredGroupId);
        if (Number.isFinite(pref) && pref > 0 && items.some(g => Number(g && g.id) === pref)) return String(pref);
        return (items[0] && items[0].id != null) ? String(items[0].id) : '';
      })();

      if (pick) sel.value = String(pick);
      return pick ? Number(pick) : null;
    }

    // ---------------------------------------------------------------------
    // Dictation meta
    // ---------------------------------------------------------------------

    async function _loadDictationMeta(dictationId) {
      const id = Number(String(dictationId || '').replace(/^dict_/, '').trim());
      if (!Number.isFinite(id) || id <= 0) return null;
      return apiRequest(`/api/dictation/${encodeURIComponent(id)}`, { method: 'GET' });
    }

    // ---------------------------------------------------------------------
    // Main load / create
    // ---------------------------------------------------------------------

    async function _reload() {
      const modal = ensurePlanTasksModal();
      if (!modal) return;
      const groupId = getGroupIdNum();
      if (!Number.isFinite(groupId) || groupId <= 0) {
        _ensureStore(modal).students = [];
        _ensureStore(modal).assignments = [];
        _renderStudentsTable(modal, []);
        _renderAssignmentsTable(modal, []);
        return;
      }

      try {
        const students = await _loadStudents(groupId);
        _renderStudentsTable(modal, students);
      } catch (e) {
        _renderStudentsTable(modal, []);
      }

      try {
        const assignments = await _loadAssignments(groupId);
        _renderAssignmentsTable(modal, assignments);
      } catch (e) {
        _renderAssignmentsTable(modal, []);
      }
    }

    async function _createAssignment() {
      const groupId = getGroupIdNum();
      const dictationId = getDictationIdNum();
      const dateInput = document.getElementById('plan-tasks-assign-date');
      const assignedDate = dateInput ? String(dateInput.value || '').trim() : '';

      if (!Number.isFinite(groupId) || groupId <= 0) {
        showToast(t('private_library.assignments.group_required', 'Выбери группу'), { durationMs: 2200 });
        return;
      }
      if (!Number.isFinite(dictationId) || dictationId <= 0) {
        showToast(t('private_library.assignments.dictation_required', 'Не выбран диктант'), { durationMs: 2200 });
        return;
      }
      if (!assignedDate) {
        showToast(t('private_library.assignments.date_required', 'Укажи дату'), { durationMs: 2200 });
        return;
      }

      const modal = ensurePlanTasksModal();
      const store = _ensureStore(modal);
      const studentIds = store.students
        .map(s => Number(s && s.id))
        .filter(sid => Number.isFinite(sid) && store.selectedStudentIds.has(sid));

      if (!studentIds.length) {
        showToast(t('private_library.assignments.select_at_least_one', 'Выбери хотя бы одного ученика'), { durationMs: 2600 });
        return;
      }

      const assignBtn = document.getElementById('plan-tasks-assign');
      if (assignBtn) assignBtn.disabled = true;
      try {
        await apiRequest('/api/assignments/teacher/create', {
          method: 'POST',
          body: JSON.stringify({
            group_id: groupId,
            dictation_id: dictationId,
            student_ids: studentIds,
            assigned_date: assignedDate,
          }),
        });
        showToast(t('private_library.assignments.created', 'Задание выдано'), { durationMs: 2000 });
        store.selectedStudentIds.clear();
        await _reload();
      } catch (e) {
        showToast(e && e.message ? String(e.message) : t('private_library.assignments.create_failed', 'Не удалось выдать задание'), { durationMs: 3000 });
      } finally {
        if (assignBtn) assignBtn.disabled = false;
      }
    }

    async function _cancelSelectedAssignments() {
      const modal = ensurePlanTasksModal();
      const store = _ensureStore(modal);
      const ids = Array.from(store.selectedAssignmentIds).filter(id => Number.isFinite(Number(id)));
      if (!ids.length) {
        showToast(t('private_library.assignments.select_assignment_to_cancel', 'Выбери задания для отмены'), { durationMs: 2200 });
        return;
      }

      const ok = window.confirm(t('private_library.assignments.cancel_confirm', 'Отменить выбранные задания?'));
      if (!ok) return;

      try {
        await apiRequest('/api/assignments/teacher/cancel', {
          method: 'POST',
          body: JSON.stringify({ ids }),
        });
        showToast(t('private_library.assignments.cancelled', 'Задания отменены'), { durationMs: 2000 });
        store.selectedAssignmentIds.clear();
        await _reload();
      } catch (e) {
        showToast(e && e.message ? String(e.message) : t('private_library.assignments.cancel_failed', 'Не удалось отменить'), { durationMs: 3000 });
      }
    }

    // ---------------------------------------------------------------------
    // Open modal
    // ---------------------------------------------------------------------

    async function openPlanTasksModal(dictationId) {
      const modal = ensurePlanTasksModal();
      if (!modal) return;

      const idNormalized = String(dictationId || '').trim();
      const dictationIdNum = Number(idNormalized.replace(/^dict_/, '').trim());
      const idInput = document.getElementById('plan-tasks-dictation-id');
      if (idInput) idInput.value = String(Number.isFinite(dictationIdNum) && dictationIdNum > 0 ? dictationIdNum : '');

      const dateInput = document.getElementById('plan-tasks-assign-date');
      if (dateInput && !dateInput.value) dateInput.value = getTodayIsoDate();

      const store = _ensureStore(modal);
      store.selectedStudentIds.clear();
      store.selectedAssignmentIds.clear();
      _renderStudentsTable(modal, []);
      _renderAssignmentsTable(modal, []);

      try {
        const meta = await _loadDictationMeta(dictationIdNum);
        const titleEl = document.getElementById('plan-tasks-dictation-title');
        const coverImg = document.getElementById('plan-tasks-cover-img');
        const coverMeta = document.getElementById('plan-tasks-cover-meta');

        if (titleEl) titleEl.textContent = meta && meta.title ? String(meta.title) : '';
        if (coverImg) {
          const numericId = String(dictationIdNum || '').trim();
          const canonicalCover = numericId ? `/api/dictations_covers/${encodeURIComponent(numericId)}.webp` : '';
          const src = (
            (meta && (meta.cover_url || meta.coverUrl))
              ? String(meta.cover_url || meta.coverUrl)
              : canonicalCover
          );
          coverImg.src = src || '';
          coverImg.onerror = () => { coverImg.src = '/static/data/covers/cover_en.webp'; };
        }
        if (coverMeta) coverMeta.textContent = meta && meta.metaText ? String(meta.metaText) : '';
      } catch (e) {
      }

      try {
        const groups = await _loadGroups();
        _fillGroupsSelect(groups, null);
      } catch (e) {
      }

      await _reload();

      if (!modal.dataset.listenersAttached) {
        modal.dataset.listenersAttached = '1';

        modal.addEventListener('click', (e) => {
          try {
            if (e.target === modal) modal.style.display = 'none';
          } catch (e2) {
          }
        });

        const closeBtn = document.getElementById('plan-tasks-close');
        if (closeBtn) closeBtn.addEventListener('click', () => { modal.style.display = 'none'; });

        const refreshBtn = document.getElementById('plan-tasks-refresh');
        if (refreshBtn) refreshBtn.addEventListener('click', () => { void _reload(); });

        const assignBtn = document.getElementById('plan-tasks-assign');
        if (assignBtn) assignBtn.addEventListener('click', () => { void _createAssignment(); });

        const cancelSelBtn = document.getElementById('plan-tasks-cancel-selected');
        if (cancelSelBtn) cancelSelBtn.addEventListener('click', () => { void _cancelSelectedAssignments(); });

        const groupSel = document.getElementById('plan-tasks-group');
        if (groupSel) groupSel.addEventListener('change', () => {
          const store2 = _ensureStore(modal);
          store2.selectedStudentIds.clear();
          store2.selectedAssignmentIds.clear();
          void _reload();
        });

        const toggleAll = document.getElementById('plan-tasks-students-toggle-all');
        if (toggleAll) {
          toggleAll.addEventListener('change', () => {
            const store3 = _ensureStore(modal);
            if (toggleAll.checked) {
              store3.students.forEach(s => store3.selectedStudentIds.add(Number(s && s.id)));
            } else {
              store3.selectedStudentIds.clear();
            }
            _renderStudentsTable(modal, store3.students);
          });
        }

        const editOverlay = document.getElementById('plan-task-edit-overlay');
        if (editOverlay) {
          editOverlay.addEventListener('click', (e) => {
            if (e && e.target === editOverlay) _closeAssignmentEditor();
          });
          const editClose = document.getElementById('plan-task-edit-close');
          if (editClose) editClose.addEventListener('click', () => { _closeAssignmentEditor(); });
          const editSave = document.getElementById('plan-task-edit-save');
          if (editSave) editSave.addEventListener('click', () => { void _saveAssignmentEditor(); });
          const editCancel = document.getElementById('plan-task-edit-cancel');
          if (editCancel) editCancel.addEventListener('click', () => { void _cancelAssignmentEditor(); });
        }
      }

      modal.style.display = 'flex';
      renderLucide(modal);
    }

    window.PlanTasksModal = {
      open: openPlanTasksModal,
      refresh() {
        void _reload();
      },
    };

    if (!window.openPlanTasksModal) {
      window.openPlanTasksModal = openPlanTasksModal;
    }
  } catch (e) {
  }
})();
