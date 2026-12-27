// Extracted Student Plan Panel controller (v2: план ученика под новую модель заданий)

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

class StudentPlanPanel {
  static async open(dateIso = null) {
    const panel = ensureStudentPlanPanel();
    const titleEl = panel.querySelector('.student-plan-panel-title');
    if (titleEl && !String(titleEl.textContent || '').trim()) {
      titleEl.textContent = libT('private_library.student_plan.title', null, 'План');
    }
    const dateInput = document.getElementById('student-plan-date');
    const closeBtn = document.getElementById('student-plan-close');
    const prevBtn = document.getElementById('student-plan-prev');
    const nextBtn = document.getElementById('student-plan-next');
    const todayBtn = document.getElementById('student-plan-today');
    const refreshBtn = document.getElementById('student-plan-refresh');

    const today = getTodayIsoDate();
    const initial = String(dateIso || (dateInput && dateInput.value) || today);
    if (dateInput) dateInput.value = initial;

    const close = () => {
      try { panel.style.display = 'none'; } catch (e) { }
    };

    panel.onclick = (e) => {
      const drawer = document.getElementById('student-plan-panel-drawer');
      if (e.target === panel) close();
      if (drawer && e.target === drawer) {
      }
    };

    if (closeBtn) closeBtn.onclick = () => close();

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

      if (list) list.innerHTML = '<div style="padding: 10px 0; color: var(--text-muted, rgba(0,0,0,0.55));">Загрузка…</div>';
      try {
        const tNet0 = _nowTs();
        const res = await apiRequest(`/api/assignments/student/my?date=${encodeURIComponent(d)}`, { method: 'GET' });
        _planLog('api_fetch', tNet0);
        if (!res || !res.success) {
          if (list) list.innerHTML = '<div style="padding: 10px 0; color: var(--text-muted, rgba(0,0,0,0.55));">Не удалось загрузить задания</div>';
          return;
        }

        try {
          panel.dataset.studentPlanLastFetchedAt = new Date().toISOString();
          panel.dataset.studentPlanLastFetchedDate = String(d);
        } catch (e) {
        }
        const items = Array.isArray(res.assignments) ? res.assignments : [];

        try {
          const sample = (items && items.length) ? items[0] : null;
          console.log('[student_plan] api_success', { date: d, count: Array.isArray(items) ? items.length : null, sample });
        } catch (e) {
        }

        const tRender0 = _nowTs();
        try {
          if (typeof _studentPlanRender === 'function') {
            _studentPlanRender(panel, d, items);
          } else {
            renderStudentPlan(d, items);
          }
        } catch (e) {
          renderStudentPlan(d, items);
        }
        _planLog('render', tRender0);
        _planLog(`load_total(force=${forceRefresh ? '1' : '0'})`, tLoad0);
      } catch (e) {
        if (list) list.innerHTML = '<div style="padding: 10px 0; color: var(--text-muted, rgba(0,0,0,0.55));">Не удалось загрузить задания</div>';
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

    panel.style.display = 'block';

    try {
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons({ root: panel });
      }
    } catch (e) {
    }

    updateTodayVisibility();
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

function _nowTs() {
  try { return performance.now(); } catch (e) { return Date.now(); }
}

function _planLog() {}

function _setAssignmentLaunchContext(ctx) {
  try {
    localStorage.setItem('dictafan_assignment_launch_ctx', JSON.stringify(Object.assign({ ts: Date.now() }, ctx || {})));
  } catch (e) {}
}

// ---------------------------------------------------------------------------
// Новые хелперы для отображения кривой забывания (dictation_work)
// ---------------------------------------------------------------------------

function _goalShortLabel(goal) {
  const g = String(goal || '');
  switch (g) {
    case 'training': return libT('private_library.student_plan.goal_training', null, 'тренировка');
    case 'goal0': return libT('private_library.student_plan.goal_0', null, 'цель 0');
    case 'goal1': return libT('private_library.student_plan.goal_1', null, 'цель 1');
    case 'goal2': return libT('private_library.student_plan.goal_2', null, 'цель 2');
    case 'goal3': return libT('private_library.student_plan.goal_3', null, 'цель 3');
    case 'goal4': return libT('private_library.student_plan.goal_4', null, 'цель 4');
    default: return g;
  }
}

function _curveStateMeta(state) {
  const s = String(state || '');
  switch (s) {
    case 'closed':
      return { icon: 'crown', label: libT('private_library.student_plan.state_closed', null, 'выполнено'), color: 'var(--color-cesh-text, #1e6f50)', bg: 'var(--color-cesh, #e6f4ee)' };
    case 'paused':
      return { icon: 'circle-pause', label: libT('private_library.student_plan.state_paused', null, 'пауза'), color: 'var(--text-muted, rgba(0,0,0,0.55))', bg: 'rgba(0,0,0,0.06)' };
    case 'failed':
      return { icon: 'rotate-ccw', label: libT('private_library.student_plan.state_failed', null, 'сорвалась'), color: 'var(--text-error, #b91c1c)', bg: 'var(--bg-error, rgba(239,68,68,0.12))' };
    case 'in_progress':
    default:
      return { icon: 'circle-dot', label: libT('private_library.student_plan.state_in_progress', null, 'в работе'), color: 'var(--text-primary, #111827)', bg: 'rgba(0,0,0,0.06)' };
  }
}

function _renderStudentPlanGrouped(list, dateIso, rows) {
  if (!list) return;

  const blocks = [];
  for (const a of rows) {
    const dictationId = a && a.dictation_id != null ? Number(a.dictation_id) : null;
    const langCode = a && a.dictation_language_code ? String(a.dictation_language_code) : 'en';
    const title = a && a.dictation_title ? String(a.dictation_title) : libT('private_library.student_plan.dictation_fallback_title', { id: a.dictation_id });
    const level = a && a.dictation_level ? String(a.dictation_level) : '—';
    const groupTitle = a && (a.group_title || a.group_id)
      ? (a.group_title || libT('private_library.student_plan.group_fallback_title', { id: a.group_id }))
      : libT('private_library.student_plan.group_generic_title', null, 'Группа');
    const groupId = a && a.group_id != null ? Number(a.group_id) : null;
    const assignmentId = a && a.id != null ? Number(a.id) : null;

    let coverUrl = String(a && a.dictation_cover_url ? a.dictation_cover_url : '');
    try {
      if (window.ImageManager && typeof window.ImageManager.getCoverUrl === 'function') {
        const u = window.ImageManager.getCoverUrl(dictationId, langCode);
        if (u) coverUrl = String(u);
      }
    } catch (e) {
    }
    const coverStyle = coverUrl ? `background-image:url(${escapeHtml(coverUrl)}); background-size:cover; background-position:center;` : '';

    const isCached = !!(a && a.__cached);
    const cacheBadge = isCached
      ? `<div title="${escapeHtml(libT('private_library.student_plan.cached_title', null, 'В кеше'))}" style="display:inline-flex; align-items:center; gap:6px; padding:5px 10px; border-radius:999px; background:var(--color-cesh); color:var(--color-cesh-text); font-weight:800; font-size:12px;"><i data-lucide="download" style="width:13px; height:13px;"></i><span>${escapeHtml(libT('private_library.student_plan.cached_badge', null, 'в кеше'))}</span></div>`
      : '';

    const stateMeta = _curveStateMeta(a && a.curve_state);
    const assignedDate = a && a.assigned_date ? String(a.assigned_date) : '';
    const curveDate = a && a.curve_date ? String(a.curve_date) : '';
    const currentGoal = _goalShortLabel(a && a.current_goal);
    const maxGoalLabel = String(a && a.max_goal) === 'goal0'
      ? libT('private_library.student_plan.max_goal_single', null, 'цель: 1-е усвоение')
      : libT('private_library.student_plan.max_goal_full', null, 'цель: полный цикл');
    const threshold = (a && a.critical_error_count != null)
      ? libT('private_library.student_plan.error_threshold', { n: Number(a.critical_error_count) }, `порог: ${Number(a.critical_error_count)} ошибок`)
      : '';

    const done = Number(a && a.done) === 1;

    const metaLine = [
      assignedDate ? libT('private_library.student_plan.assigned_on', { date: assignedDate }, `выдано: ${assignedDate}`) : '',
      curveDate,
      threshold,
    ].filter(Boolean).join(' · ');

    blocks.push(`
      <div style="border:1px solid var(--border, rgba(0,0,0,0.08)); border-radius:14px; padding:12px; margin-top:10px; background: var(--bg-surface, #fff); display:flex; align-items:flex-start; gap:12px;">
        <div style="width:72px; height:72px; border-radius:14px; background: var(--bg-subtle, #eee); flex-shrink:0; ${coverStyle} ${isCached ? 'border:1px solid var(--color-cesh-text);' : ''}"></div>
        <div style="min-width:0; flex:1;">
          <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:10px;">
            <div style="min-width:0;">
              <div style="font-weight:900; font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(title)}</div>
              <div style="margin-top:2px; font-size:12px; color: var(--text-muted, rgba(0,0,0,0.55));">${escapeHtml(groupTitle)} · уровень ${escapeHtml(level)}</div>
              <div style="margin-top:4px; display:flex; flex-wrap:wrap; align-items:center; gap:6px;">
                <span style="display:inline-flex; align-items:center; gap:5px; padding:3px 9px; border-radius:999px; background:${stateMeta.bg}; color:${stateMeta.color}; font-weight:800; font-size:12px; line-height:1.2;"><i data-lucide="${escapeHtml(stateMeta.icon)}" style="width:12px; height:12px;"></i><span>${escapeHtml(stateMeta.label)}</span></span>
                <span style="display:inline-flex; align-items:center; padding:3px 9px; border-radius:999px; background:rgba(0,0,0,0.06); color:var(--text-primary, #111827); font-weight:800; font-size:12px; line-height:1.2;">${escapeHtml(currentGoal)}</span>
                <span style="display:inline-flex; align-items:center; padding:3px 9px; border-radius:999px; background:rgba(0,0,0,0.06); color:var(--text-secondary, rgba(0,0,0,0.72)); font-weight:700; font-size:12px; line-height:1.2;">${escapeHtml(maxGoalLabel)}</span>
              </div>
              ${metaLine ? `<div style="margin-top:6px; font-size:12px; color: var(--text-muted, rgba(0,0,0,0.55));">${escapeHtml(metaLine)}</div>` : ''}
            </div>
            <div style="flex-shrink:0; display:flex; flex-direction:column; align-items:flex-end; gap:8px;">
              ${cacheBadge}
              <button type="button" class="button-color-yellow" data-action="student-plan-open" data-assignment-id="${escapeHtml(String(assignmentId || ''))}" data-source-group-id="${escapeHtml(String(groupId || ''))}" data-source-group-title="${escapeHtml(String(groupTitle || ''))}" data-dictation-id="${escapeHtml(String(dictationId || ''))}" data-dictation-lang="${escapeHtml(String(langCode || 'en'))}" data-plan-date="${escapeHtml(String(dateIso || ''))}" data-dictation-title="${escapeHtml(String(title || ''))}" data-dictation-cover-url="${escapeHtml(String(coverUrl || ''))}" style="height:34px; padding:0 10px;">${escapeHtml(libT('private_library.student_plan_launch.start', null, 'Запустить'))}</button>
            </div>
          </div>
        </div>
      </div>
    `);
  }

  list.innerHTML = blocks.join('');

  list.querySelectorAll('[data-action="student-plan-open"]').forEach((btn) => {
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
        console.log('[student_plan] launch_click', ctx);
      } catch (e2) {
      }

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
      window.lucide.createIcons({ root: list });
    }
  } catch (e) {
  }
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

function renderStudentPlan(dateIso, items) {
  const list = document.getElementById('student-plan-list');
  const subtitle = document.getElementById('student-plan-subtitle');
  if (subtitle) {
    let suffix = '';
    try {
      const panel = ensureStudentPlanPanel();
      const fetchedAtIso = panel && panel.dataset ? panel.dataset.studentPlanLastFetchedAt : '';
      const fetchedForDate = panel && panel.dataset ? panel.dataset.studentPlanLastFetchedDate : '';
      if (fetchedAtIso && fetchedForDate && String(fetchedForDate) === String(dateIso || '')) {
        const dt = new Date(String(fetchedAtIso));
        if (!Number.isNaN(dt.getTime())) {
          const d = dt.toLocaleDateString('ru-RU');
          const t = dt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          suffix = ` · обновлено ${d} ${t}`;
        }
      }
    } catch (e) {
    }
    subtitle.textContent = (dateIso ? String(dateIso) : '') + suffix;
  }
  if (!list) return;
  const rows = Array.isArray(items) ? items : [];
  if (!rows.length) {
    list.innerHTML = '<div style="padding: 10px 0; color: var(--text-muted, rgba(0,0,0,0.55));">Заданий нет</div>';
    return;
  }
  try {
    const sample = (rows && rows.length) ? rows[0] : null;
    console.log('[student_plan] render_start', { date: dateIso, count: rows.length, sample });
  } catch (e) {
  }

  _renderStudentPlanGrouped(list, dateIso, rows);
}
