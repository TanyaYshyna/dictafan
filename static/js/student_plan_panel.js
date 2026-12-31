// Extracted Student Plan Panel controller
// v3: учительская сводка на дату (группа + юзер, по умолчанию «по себе»).

function _studentPlanGetToken() {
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
  const token = _studentPlanGetToken();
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
    throw new Error('Требуется авторизация');
  }

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
    throw new Error(errorData.error || errorData.message || `HTTP ${response.status}`);
  }

  return response.json();
}

function getTodayIsoDate() {
  try {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  } catch (e) {
    return '';
  }
}

function addDaysIsoDate(iso, days) {
  try {
    const d = new Date(String(iso));
    if (Number.isNaN(d.getTime())) return String(iso || '');
    d.setDate(d.getDate() + Number(days || 0));
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  } catch (e) {
    return String(iso || '');
  }
}

function _planEscapeHtml(value) {
  try {
    if (typeof window.escapeHtml === 'function') return window.escapeHtml(value);
  } catch (e) {
  }
  try {
    const s = String(value == null ? '' : value);
    const map = {
      '&': '&' + 'amp;',
      '<': '&' + 'lt;',
      '>': '&' + 'gt;',
      '"': '&' + 'quot;',
      "'": '&' + '#39;',
    };
    return s.replace(/[&<>"']/g, (ch) => map[ch]);
  } catch (e) {
    return '';
  }
}

function _planT(key, params, fallback) {
  try {
    if (typeof window.libT === 'function') return window.libT(key, params, fallback);
  } catch (e) {
  }
  return fallback != null ? String(fallback) : String(key || '');
}

function _nowTs() {
  try { return performance.now(); } catch (e) { return Date.now(); }
}

function _planLog() {}

class StudentPlanPanel {
  static _currentUserId() {
    try {
      const um = window.UM;
      if (um && typeof um.getCurrentUser === 'function') {
        const u = um.getCurrentUser();
        if (u && u.id != null) return Number(u.id);
      }
      if (um && um.userData && um.userData.id != null) return Number(um.userData.id);
    } catch (e) {
    }
    return null;
  }

  static _currentUsername() {
    try {
      const um = window.UM;
      if (um && um.userData) {
        const n = String(um.userData.username || um.userData.name || '').trim();
        if (n) return n;
      }
    } catch (e) {
    }
    return '';
  }

  static async open(dateIso = null) {
    const panel = ensureStudentPlanPanel();
    const titleEl = panel.querySelector('.student-plan-panel-title');
    if (titleEl && !String(titleEl.textContent || '').trim()) {
      titleEl.textContent = _planT('private_library.student_plan.summary_title', null, 'Сводка на дату');
    }

    const dateInput = document.getElementById('student-plan-date');
    const closeBtn = document.getElementById('student-plan-close');
    const prevBtn = document.getElementById('student-plan-prev');
    const nextBtn = document.getElementById('student-plan-next');
    const todayBtn = document.getElementById('student-plan-today');
    const refreshBtn = document.getElementById('student-plan-refresh');
    const groupSel = document.getElementById('student-plan-group');
    const userSel = document.getElementById('student-plan-user');
    const groupLabel = panel.querySelector('#student-plan-group ~ .student-plan-panel-filter-label') || panel.querySelector('.student-plan-panel-filters label:nth-child(1) .student-plan-panel-filter-label');
    const userLabel = panel.querySelector('#student-plan-user ~ .student-plan-panel-filter-label') || panel.querySelector('.student-plan-panel-filters label:nth-child(2) .student-plan-panel-filter-label');

    if (groupLabel) groupLabel.textContent = _planT('private_library.student_plan.filter_group', null, 'Группа');
    if (userLabel) userLabel.textContent = _planT('private_library.student_plan.filter_user', null, 'Юзер');
    if (todayBtn) todayBtn.textContent = _planT('private_library.student_plan.today', null, 'Сегодня');

    const today = getTodayIsoDate();
    const initial = String(dateIso || (dateInput && dateInput.value) || today);
    if (dateInput) dateInput.value = initial;

    const meId = StudentPlanPanel._currentUserId();
    const meName = StudentPlanPanel._currentUsername() || _planT('private_library.student_plan.me', null, 'По себе');

    const close = () => {
      try { panel.style.display = 'none'; } catch (e) { }
    };

    panel.onclick = (e) => {
      if (e.target === panel) close();
    };

    if (closeBtn) closeBtn.onclick = () => close();

    // --- Загрузка групп ---
    const loadGroups = async () => {
      try {
        const res = await apiRequest('/groups/api/my', { method: 'GET' });
        if (!res || !res.success) return [];
        const groups = Array.isArray(res.groups) ? res.groups : [];
        return groups.filter(g => g && g.is_personal !== true && !g.archived_at);
      } catch (e) {
        return [];
      }
    };

    const loadStudents = async (groupId) => {
      try {
        const res = await apiRequest(`/groups/api/group/${encodeURIComponent(String(groupId))}/students`, { method: 'GET' });
        if (!res || !res.success) return [];
        return (Array.isArray(res.students) ? res.students : []).filter(s => s && s.kind !== 'email_invite');
      } catch (e) {
        return [];
      }
    };

    let groups = [];
    const fillGroupSelect = (list) => {
      groups = Array.isArray(list) ? list : [];
      if (!groupSel) return;
      groupSel.innerHTML = '';
      const allOpt = document.createElement('option');
      allOpt.value = '';
      allOpt.textContent = _planT('private_library.student_plan.all_groups', null, 'Все группы');
      groupSel.appendChild(allOpt);
      groups.forEach(g => {
        const opt = document.createElement('option');
        opt.value = String(g && g.id != null ? g.id : '');
        opt.textContent = g && g.title ? String(g.title) : '';
        groupSel.appendChild(opt);
      });
      groupSel.value = '';
    };

    const refreshUsers = async () => {
      if (!userSel) return;
      const gidRaw = groupSel ? String(groupSel.value || '').trim() : '';
      const gid = gidRaw ? Number(gidRaw) : null;

      const prevValue = String(userSel.value || '');
      userSel.innerHTML = '';

      // «по себе» всегда первым, выбирается по умолчанию
      const meOpt = document.createElement('option');
      meOpt.value = meId != null ? String(meId) : '';
      meOpt.textContent = `${meName} · ${_planT('private_library.student_plan.me', null, 'по себе')}`;
      userSel.appendChild(meOpt);

      let users = [];
      if (gid && Number.isFinite(gid) && gid > 0) {
        users = await loadStudents(gid);
      } else {
        const byId = new Map();
        for (const g of groups) {
          const ggid = Number(g && g.id);
          if (!Number.isFinite(ggid) || ggid <= 0) continue;
          const st = await loadStudents(ggid);
          st.forEach(s => {
            const sid = Number(s && s.id);
            if (Number.isFinite(sid) && sid > 0) byId.set(sid, s);
          });
        }
        users = Array.from(byId.values());
      }

      users.forEach(s => {
        const sid = Number(s && s.id);
        const username = s && s.username ? String(s.username) : `User #${sid}`;
        if (meId != null && sid === meId) return; // уже добавлен первым
        const opt = document.createElement('option');
        opt.value = String(sid);
        opt.textContent = username;
        userSel.appendChild(opt);
      });

      // Восстановить выбор, если это не «по себе»
      if (prevValue && prevValue !== String(meId || '')) {
        const stillThere = Array.from(userSel.options).some(o => o.value === prevValue);
        if (stillThere) userSel.value = prevValue;
      } else {
        userSel.value = meId != null ? String(meId) : '';
      }
    };

    const updateTodayVisibility = () => {
      try {
        if (!todayBtn) return;
        const v = dateInput ? String(dateInput.value || '').trim() : '';
        todayBtn.style.display = (v && v === today) ? 'none' : 'inline-flex';
      } catch (e) {
      }
    };

    const load = async (opts = {}) => {
      const forceRefresh = !!(opts && opts.forceRefresh);
      const tLoad0 = _nowTs();
      const d = dateInput ? String(dateInput.value || '').trim() : '';
      if (!d) return;
      const list = document.getElementById('student-plan-list');

      updateTodayVisibility();

      if (list) list.innerHTML = '<div class="student-plan-loading">' + _planT('private_library.student_plan.loading', null, 'Загрузка…') + '</div>';

      const gidRaw = groupSel ? String(groupSel.value || '').trim() : '';
      const uidRaw = userSel ? String(userSel.value || '').trim() : '';

      const qs = new URLSearchParams();
      qs.set('date', d);
      if (gidRaw) qs.set('group_id', gidRaw);
      if (uidRaw) qs.set('student_id', uidRaw);

      try {
        const tNet0 = _nowTs();
        const res = await apiRequest(`/api/assignments/teacher/summary?${qs.toString()}`, { method: 'GET' });
        _planLog('api_fetch', tNet0);
        if (!res || !res.success) {
          if (list) list.innerHTML = '<div class="student-plan-empty">' + _planT('private_library.student_plan.load_failed', null, 'Не удалось загрузить сводку') + '</div>';
          return;
        }

        try {
          panel.dataset.studentPlanLastFetchedAt = new Date().toISOString();
          panel.dataset.studentPlanLastFetchedDate = String(d);
        } catch (e) {
        }

        const assignments = Array.isArray(res.assignments) ? res.assignments : [];
        const curveItems = Array.isArray(res.curve_items) ? res.curve_items : [];

        try {
          const sample = (assignments && assignments.length) ? assignments[0] : null;
          console.log('[student_plan] summary_success', { date: d, assignments: assignments.length, curve_items: curveItems.length, sample });
        } catch (e) {
        }

        const tRender0 = _nowTs();
        _renderSummary(panel, d, assignments, curveItems);
        _planLog('render', tRender0);
        _planLog(`load_total(force=${forceRefresh ? '1' : '0'})`, tLoad0);
      } catch (e) {
        if (list) list.innerHTML = '<div class="student-plan-empty">' + _planT('private_library.student_plan.load_failed', null, 'Не удалось загрузить сводку') + '</div>';
      }
    };

    if (dateInput) dateInput.onchange = () => load();
    if (todayBtn) todayBtn.onclick = () => {
      if (dateInput) dateInput.value = today;
      load();
    };
    if (refreshBtn) refreshBtn.onclick = () => {
      load({ forceRefresh: true });
    };
    if (prevBtn) prevBtn.onclick = () => {
      if (!dateInput) return;
      const cur = String(dateInput.value || today);
      dateInput.value = addDaysIsoDate(cur, -1);
      load();
    };
    if (nextBtn) nextBtn.onclick = () => {
      if (!dateInput) return;
      const cur = String(dateInput.value || today);
      dateInput.value = addDaysIsoDate(cur, 1);
      load();
    };
    if (groupSel) groupSel.onchange = async () => {
      await refreshUsers();
      load();
    };
    if (userSel) userSel.onchange = () => load();

    panel.style.display = 'block';

    try {
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons({ root: panel });
      }
    } catch (e) {
    }

    updateTodayVisibility();

    // Инициализация селекторов, затем первая загрузка
    const loadedGroups = await loadGroups();
    fillGroupSelect(loadedGroups);
    await refreshUsers();
    await load();
  }
}

try {
  window.StudentPlanPanel = StudentPlanPanel;
} catch (e) {
}

function ensureStudentPlanPanel() {
  const panel = document.getElementById('student-plan-panel');
  if (!panel) throw new Error('student-plan-panel not found');
  return panel;
}

function _setAssignmentLaunchContext(ctx) {
  try {
    localStorage.setItem('dictafan_assignment_launch_ctx', JSON.stringify(Object.assign({ ts: Date.now() }, ctx || {})));
  } catch (e) {}
}

// ---------------------------------------------------------------------------
// Хелперы отображения кривой забывания (dictation_work)
// ---------------------------------------------------------------------------

function _goalShortLabel(goal) {
  const g = String(goal || '');
  switch (g) {
    case 'training': return _planT('private_library.student_plan.goal_training', null, 'тренировка');
    case 'goal0': return _planT('private_library.student_plan.goal_0', null, 'цель 0');
    case 'goal1': return _planT('private_library.student_plan.goal_1', null, 'цель 1');
    case 'goal2': return _planT('private_library.student_plan.goal_2', null, 'цель 2');
    case 'goal3': return _planT('private_library.student_plan.goal_3', null, 'цель 3');
    case 'goal4': return _planT('private_library.student_plan.goal_4', null, 'цель 4');
    default: return g;
  }
}

function _curveStateMeta(state) {
  const s = String(state || '');
  switch (s) {
    case 'closed':
      return { icon: 'crown', label: _planT('private_library.student_plan.state_closed', null, 'выполнено'), color: 'var(--color-cesh-text, #1e6f50)', bg: 'var(--color-cesh, #e6f4ee)' };
    case 'paused':
      return { icon: 'circle-pause', label: _planT('private_library.student_plan.state_paused', null, 'пауза'), color: 'var(--text-muted, rgba(0,0,0,0.55))', bg: 'rgba(0,0,0,0.06)' };
    case 'failed':
      return { icon: 'rotate-ccw', label: _planT('private_library.student_plan.state_failed', null, 'сорвалась'), color: 'var(--text-error, #b91c1c)', bg: 'var(--bg-error, rgba(239,68,68,0.12))' };
    case 'in_progress':
    default:
      return { icon: 'circle-dot', label: _planT('private_library.student_plan.state_in_progress', null, 'в работе'), color: 'var(--text-primary, #111827)', bg: 'rgba(0,0,0,0.06)' };
  }
}

function _coverUrlFor(a) {
  let coverUrl = String(a && a.dictation_cover_url ? a.dictation_cover_url : '');
  const dictationId = a && a.dictation_id != null ? Number(a.dictation_id) : null;
  const langCode = a && a.dictation_language_code ? String(a.dictation_language_code) : 'en';
  try {
    if (window.ImageManager && typeof window.ImageManager.getCoverUrl === 'function') {
      const u = window.ImageManager.getCoverUrl(dictationId, langCode);
      if (u) coverUrl = String(u);
    }
  } catch (e) {
  }
  return coverUrl;
}

function _bindLaunchButtons(root) {
  if (!root) return;
  root.querySelectorAll('[data-action="student-plan-open"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const dictId = btn.getAttribute('data-dictation-id');
      const lang = btn.getAttribute('data-dictation-lang');
      const assignmentId = btn.getAttribute('data-assignment-id');
      const sourceGroupId = btn.getAttribute('data-source-group-id');
      const sourceGroupTitle = btn.getAttribute('data-source-group-title');
      const planDate = btn.getAttribute('data-plan-date');
      const dictTitle = btn.getAttribute('data-dictation-title');
      const coverUrl = btn.getAttribute('data-dictation-cover-url');

      const ctx = {
        assignment_id: assignmentId ? Number(assignmentId) : null,
        dictation_id: dictId ? Number(dictId) : null,
        dictation_language_code: String(lang || ''),
        dictation_title: String(dictTitle || ''),
        dictation_cover_url: String(coverUrl || ''),
        plan_date: planDate != null ? String(planDate) : null,
        source_group_id: sourceGroupId ? Number(sourceGroupId) : null,
        source_group_title: sourceGroupTitle != null ? String(sourceGroupTitle) : null,
      };

      try {
        if (typeof openStudentPlanLaunchConfirmModal === 'function') {
          openStudentPlanLaunchConfirmModal(ctx);
          return;
        }
      } catch (e2) {
      }

      _setAssignmentLaunchContext(ctx);
      _studentPlanOpenDictation(dictId, lang);
    });
  });

  try {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons({ root });
    }
  } catch (e) {
  }
}

function _renderSummaryCard(a, dateIso) {
  const dictationId = a && a.dictation_id != null ? Number(a.dictation_id) : null;
  const dictationNumber = a && a.dictation_number != null ? Number(a.dictation_number) : dictationId;
  const langCode = a && a.dictation_language_code ? String(a.dictation_language_code) : 'en';
  const title = a && a.dictation_title ? String(a.dictation_title) : _planT('private_library.student_plan.dictation_fallback_title', { id: a.dictation_id });
  const level = a && a.dictation_level ? String(a.dictation_level) : '—';
  const groupTitle = a && (a.group_title || a.group_id)
    ? (a.group_title || _planT('private_library.student_plan.group_fallback_title', { id: a.group_id }))
    : _planT('private_library.student_plan.group_generic_title', null, 'Группа');
  const groupId = a && a.group_id != null ? Number(a.group_id) : null;
  const assignmentId = a && a.id != null ? Number(a.id) : null;
  const studentUsername = a && a.student_username ? String(a.student_username) : '';
  const assignedDate = a && a.assigned_date ? String(a.assigned_date) : '';

  const coverUrl = _coverUrlFor(a);
  const coverStyle = coverUrl ? `background-image:url(${_planEscapeHtml(coverUrl)}); background-size:cover; background-position:center;` : '';

  return `
    <div class="student-plan-card">
      <div class="student-plan-card-cover" style="${coverStyle}"></div>
      <div class="student-plan-card-main">
        <div class="student-plan-card-top">
          <div class="student-plan-card-text">
            <div class="student-plan-card-title">
              <span class="student-plan-card-num">#${_planEscapeHtml(String(dictationNumber || dictationId || ''))}</span>
              <span class="student-plan-card-name">${_planEscapeHtml(title)}</span>
            </div>
            <div class="student-plan-card-meta">${_planEscapeHtml(groupTitle)} · ${_planEscapeHtml(_planT('private_library.student_plan.level', null, 'уровень'))} ${_planEscapeHtml(level)}${studentUsername ? ' · ' + _planEscapeHtml(studentUsername) : ''}${assignedDate ? ' · ' + _planEscapeHtml(_planT('private_library.student_plan.assigned_on', { date: assignedDate }, `выдано: ${assignedDate}`)) : ''}</div>
          </div>
          <button type="button" class="button-color-yellow" data-action="student-plan-open" data-assignment-id="${_planEscapeHtml(String(assignmentId || ''))}" data-source-group-id="${_planEscapeHtml(String(groupId || ''))}" data-source-group-title="${_planEscapeHtml(String(groupTitle || ''))}" data-dictation-id="${_planEscapeHtml(String(dictationId || ''))}" data-dictation-lang="${_planEscapeHtml(String(langCode || 'en'))}" data-plan-date="${_planEscapeHtml(String(dateIso || ''))}" data-dictation-title="${_planEscapeHtml(String(title || ''))}" data-dictation-cover-url="${_planEscapeHtml(String(coverUrl || ''))}">${_planEscapeHtml(_planT('private_library.student_plan_launch.start', null, 'Запустить'))}</button>
        </div>
      </div>
    </div>
  `;
}

function _renderCurveCard(a, dateIso) {
  const dictationId = a && a.dictation_id != null ? Number(a.dictation_id) : null;
  const dictationNumber = a && a.dictation_number != null ? Number(a.dictation_number) : dictationId;
  const langCode = a && a.dictation_language_code ? String(a.dictation_language_code) : 'en';
  const title = a && a.dictation_title ? String(a.dictation_title) : _planT('private_library.student_plan.dictation_fallback_title', { id: a.dictation_id });
  const level = a && a.dictation_level ? String(a.dictation_level) : '—';

  const coverUrl = _coverUrlFor(a);
  const coverStyle = coverUrl ? `background-image:url(${_planEscapeHtml(coverUrl)}); background-size:cover; background-position:center;` : '';

  const stateMeta = _curveStateMeta(a && a.curve_state);
  const curveDate = a && a.curve_date ? String(a.curve_date) : '';
  const currentGoal = _goalShortLabel(a && a.current_goal);
  const maxGoalLabel = String(a && a.max_goal) === 'goal0'
    ? _planT('private_library.student_plan.max_goal_single', null, 'цель: 1-е усвоение')
    : _planT('private_library.student_plan.max_goal_full', null, 'цель: полный цикл');
  const threshold = (a && a.critical_error_count != null)
    ? _planT('private_library.student_plan.error_threshold', { n: Number(a.critical_error_count) }, `порог: ${Number(a.critical_error_count)} ошибок`)
    : '';

  const metaLine = [curveDate, threshold].filter(Boolean).join(' · ');

  return `
    <div class="student-plan-card">
      <div class="student-plan-card-cover" style="${coverStyle}"></div>
      <div class="student-plan-card-main">
        <div class="student-plan-card-top">
          <div class="student-plan-card-text">
            <div class="student-plan-card-title">
              <span class="student-plan-card-num">#${_planEscapeHtml(String(dictationNumber || dictationId || ''))}</span>
              <span class="student-plan-card-name">${_planEscapeHtml(title)}</span>
            </div>
            <div class="student-plan-card-badges">
              <span class="student-plan-badge" style="background:${stateMeta.bg}; color:${stateMeta.color};"><i data-lucide="${_planEscapeHtml(stateMeta.icon)}"></i>${_planEscapeHtml(stateMeta.label)}</span>
              <span class="student-plan-badge">${_planEscapeHtml(currentGoal)}</span>
              <span class="student-plan-badge">${_planEscapeHtml(maxGoalLabel)}</span>
            </div>
            <div class="student-plan-card-meta">${_planEscapeHtml(_planT('private_library.student_plan.level', null, 'уровень'))} ${_planEscapeHtml(level)}${metaLine ? ' · ' + _planEscapeHtml(metaLine) : ''}</div>
          </div>
          <button type="button" class="button-color-yellow" data-action="student-plan-open" data-assignment-id="" data-source-group-id="" data-source-group-title="" data-dictation-id="${_planEscapeHtml(String(dictationId || ''))}" data-dictation-lang="${_planEscapeHtml(String(langCode || 'en'))}" data-plan-date="${_planEscapeHtml(String(dateIso || ''))}" data-dictation-title="${_planEscapeHtml(String(title || ''))}" data-dictation-cover-url="${_planEscapeHtml(String(coverUrl || ''))}">${_planEscapeHtml(_planT('private_library.student_plan_launch.start', null, 'Запустить'))}</button>
        </div>
      </div>
    </div>
  `;
}

function _renderSummary(panel, dateIso, assignments, curveItems) {
  const list = document.getElementById('student-plan-list');
  const subtitle = document.getElementById('student-plan-subtitle');

  if (subtitle) {
    let suffix = '';
    try {
      const fetchedAtIso = panel && panel.dataset ? panel.dataset.studentPlanLastFetchedAt : '';
      const fetchedForDate = panel && panel.dataset ? panel.dataset.studentPlanLastFetchedDate : '';
      if (fetchedAtIso && fetchedForDate && String(fetchedForDate) === String(dateIso || '')) {
        const dt = new Date(String(fetchedAtIso));
        if (!Number.isNaN(dt.getTime())) {
          const d = dt.toLocaleDateString('ru-RU');
          const t = dt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          suffix = ` · ${_planT('private_library.student_plan.updated', null, 'обновлено')} ${d} ${t}`;
        }
      }
    } catch (e) {
    }
    subtitle.textContent = (dateIso ? String(dateIso) : '') + suffix;
  }

  if (!list) return;

  const asgRows = Array.isArray(assignments) ? assignments : [];
  const curveRows = Array.isArray(curveItems) ? curveItems : [];

  const asgHtml = asgRows.length
    ? asgRows.map(a => _renderSummaryCard(a, dateIso)).join('')
    : `<div class="student-plan-empty">${_planEscapeHtml(_planT('private_library.student_plan.no_assignments', null, 'Заданий нет'))}</div>`;

  const curveHtml = curveRows.length
    ? curveRows.map(a => _renderCurveCard(a, dateIso)).join('')
    : `<div class="student-plan-empty">${_planEscapeHtml(_planT('private_library.student_plan.no_curve', null, 'Повторений по кривой нет'))}</div>`;

  list.innerHTML = `
    <div class="student-plan-section">
      <div class="student-plan-section-title"><i data-lucide="calendar-check"></i><span>${_planEscapeHtml(_planT('private_library.student_plan.section_assignments', null, 'Актуальные диктанты на дату'))}</span></div>
      ${asgHtml}
    </div>
    <div class="student-plan-section">
      <div class="student-plan-section-title"><i data-lucide="brain-circuit"></i><span>${_planEscapeHtml(_planT('private_library.student_plan.section_curve', null, 'Повторения по кривой Эббингауза'))}</span></div>
      ${curveHtml}
    </div>
  `;

  _bindLaunchButtons(list);
}

function _studentPlanOpenDictation(dictationId, dictationLanguageCode) {
  try {
    const nativeLang = (window.USER_LANGUAGE_DATA && window.USER_LANGUAGE_DATA.nativeLanguage)
      ? String(window.USER_LANGUAGE_DATA.nativeLanguage).toLowerCase()
      : '';
    const langOriginal = String(dictationLanguageCode || 'en').trim().toLowerCase() || 'en';
    const langTranslation = (nativeLang || langOriginal || 'en');
    window.location.href = `/dictation/dict_${Number(dictationId)}/${langOriginal}/${langTranslation}`;
  } catch (e) {
    window.location.href = `/dictation/dict_${Number(dictationId)}/en/en`;
  }
}
