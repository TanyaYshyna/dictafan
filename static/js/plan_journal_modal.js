(function () {
  try {
    if (window.PlanJournalModal) return;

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

    function renderLucide(root) {
      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons({ root: root || document });
        }
      } catch (e) {
      }
    }

    function ensureModal() {
      return document.getElementById('plan-journal-modal');
    }

    function getGroups() {
      const store = _store();
      return store.groups;
    }

    function _store() {
      const modal = ensureModal();
      if (!modal) return {};
      if (!modal._planJournalStore) {
        modal._planJournalStore = { groups: [], usersByGroup: {} };
      }
      return modal._planJournalStore;
    }

    function _groupId() {
      const sel = document.getElementById('plan-journal-group');
      const v = sel ? String(sel.value || '').trim() : '';
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : null;
    }

    async function _loadGroups() {
      const res = await apiRequest('/groups/api/my', { method: 'GET' });
      if (!res || !res.success) return [];
      const groups = Array.isArray(res.groups) ? res.groups : [];
      return groups.filter(g => g && g.is_personal !== true && !g.archived_at);
    }

    function _fillGroupsSelect(groups) {
      const sel = document.getElementById('plan-journal-group');
      if (!sel) return;
      sel.innerHTML = '';
      const allOpt = document.createElement('option');
      allOpt.value = '';
      allOpt.textContent = t('private_library.plan_journal.all_groups', 'Все группы');
      sel.appendChild(allOpt);
      (Array.isArray(groups) ? groups : []).forEach(g => {
        const opt = document.createElement('option');
        opt.value = String(g && g.id != null ? g.id : '');
        opt.textContent = g && g.title ? String(g.title) : '';
        sel.appendChild(opt);
      });
      sel.value = '';
    }

    async function _loadStudents(groupId) {
      const res = await apiRequest(`/groups/api/group/${encodeURIComponent(String(groupId))}/students`, { method: 'GET' });
      if (!res || !res.success) return [];
      return (Array.isArray(res.students) ? res.students : []).filter(s => s && s.kind !== 'email_invite');
    }

    async function _loadAllUsers(groups) {
      const byId = new Map();
      const list = Array.isArray(groups) ? groups : [];
      for (const g of list) {
        const gid = Number(g && g.id);
        if (!Number.isFinite(gid) || gid <= 0) continue;
        let students = [];
        try {
          students = await _loadStudents(gid);
        } catch (e) {
          students = [];
        }
        students.forEach(s => {
          const sid = Number(s && s.id);
          if (Number.isFinite(sid) && sid > 0) byId.set(sid, s);
        });
      }
      return Array.from(byId.values());
    }

    async function _refreshUsers() {
      const sel = document.getElementById('plan-journal-user');
      if (!sel) return;
      const gid = _groupId();
      const store = _store();
      sel.innerHTML = '';

      const allOpt = document.createElement('option');
      allOpt.value = '';
      allOpt.textContent = t('private_library.plan_journal.all_users', 'Все юзеры');
      sel.appendChild(allOpt);

      let users = [];
      if (gid) {
        try {
          users = await _loadStudents(gid);
        } catch (e) {
          users = [];
        }
      } else {
        users = await _loadAllUsers(store.groups);
      }

      users.forEach(s => {
        const sid = Number(s && s.id);
        const username = s && s.username ? String(s.username) : `User #${sid}`;
        const opt = document.createElement('option');
        opt.value = String(sid);
        opt.textContent = username;
        sel.appendChild(opt);
      });
      sel.value = '';
    }

    function _statusLabel(status) {
      if (status === 'active') {
        return {
          cls: 'plan-journal-status--active',
          text: t('private_library.plan_journal.status_active', 'Актуальный'),
        };
      }
      return {
        cls: 'plan-journal-status--inactive',
        text: t('private_library.plan_journal.status_inactive', 'Неактуальный'),
      };
    }

    function _dateCell(startDate, closeDate) {
      const s = startDate ? escapeHtml(String(startDate)) : '—';
      const c = closeDate ? escapeHtml(String(closeDate)) : '—';
      return `${s}<br/><span style="color: var(--text-muted, rgba(0,0,0,0.45));">${c}</span>`;
    }

    function _renderRows(assignments) {
      const body = document.getElementById('plan-journal-body-rows');
      if (!body) return;
      body.innerHTML = '';

      if (!Array.isArray(assignments) || !assignments.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 7;
        td.className = 'plan-journal-empty';
        td.textContent = t('private_library.plan_journal.empty', 'Нет записей');
        tr.appendChild(td);
        body.appendChild(tr);
        return;
      }

      assignments.forEach(a => {
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid var(--border, rgba(0,0,0,0.06))';

        const tdDate = document.createElement('td');
        tdDate.className = 'plan-journal-td plan-journal-date-cell';
        tdDate.innerHTML = _dateCell(a.start_date, a.close_date);

        const tdNum = document.createElement('td');
        tdNum.className = 'plan-journal-td';
        tdNum.textContent = a.dictation_number != null ? String(a.dictation_number) : '—';

        const tdCover = document.createElement('td');
        tdCover.className = 'plan-journal-td';
        if (a.dictation_cover_url) {
          const img = document.createElement('img');
          img.className = 'plan-journal-cover';
          img.src = String(a.dictation_cover_url);
          img.alt = '';
          img.loading = 'lazy';
          tdCover.appendChild(img);
        } else {
          const ph = document.createElement('div');
          ph.className = 'plan-journal-cover-placeholder';
          ph.textContent = '—';
          tdCover.appendChild(ph);
        }

        const tdTitle = document.createElement('td');
        tdTitle.className = 'plan-journal-td plan-journal-title-cell';
        tdTitle.title = a.dictation_title ? String(a.dictation_title) : '';
        tdTitle.textContent = a.dictation_title ? String(a.dictation_title) : '—';

        const tdGroup = document.createElement('td');
        tdGroup.className = 'plan-journal-td';
        tdGroup.textContent = a.group_title ? String(a.group_title) : '—';

        const tdUser = document.createElement('td');
        tdUser.className = 'plan-journal-td';
        tdUser.textContent = a.student_username ? String(a.student_username) : '—';

        const tdStatus = document.createElement('td');
        tdStatus.className = 'plan-journal-td';
        const st = _statusLabel(a.status);
        const badge = document.createElement('span');
        badge.className = `plan-journal-status ${st.cls}`;
        badge.textContent = st.text;
        tdStatus.appendChild(badge);

        tr.appendChild(tdDate);
        tr.appendChild(tdNum);
        tr.appendChild(tdCover);
        tr.appendChild(tdTitle);
        tr.appendChild(tdGroup);
        tr.appendChild(tdUser);
        tr.appendChild(tdStatus);
        body.appendChild(tr);
      });
    }

    function _buildQuery() {
      const params = new URLSearchParams();
      const gid = _groupId();
      if (gid) params.set('group_id', String(gid));
      const userSel = document.getElementById('plan-journal-user');
      const uid = userSel ? String(userSel.value || '').trim() : '';
      if (uid) params.set('student_id', uid);
      const df = document.getElementById('plan-journal-date-from');
      if (df && df.value) params.set('date_from', String(df.value));
      const dt = document.getElementById('plan-journal-date-to');
      if (dt && dt.value) params.set('date_to', String(dt.value));
      const dct = document.getElementById('plan-journal-dictation');
      const dctV = dct ? String(dct.value || '').trim() : '';
      if (dctV) params.set('dictation_id', dctV);
      return params;
    }

    async function _reload() {
      const body = document.getElementById('plan-journal-body-rows');
      if (body) {
        body.innerHTML = '<tr><td class="plan-journal-empty" colspan="7">Загрузка…</td></tr>';
      }
      try {
        const qs = _buildQuery().toString();
        const res = await apiRequest(`/api/assignments/teacher/journal${qs ? '?' + qs : ''}`, { method: 'GET' });
        if (!res || !res.success) {
          _renderRows([]);
          return;
        }
        _renderRows(Array.isArray(res.assignments) ? res.assignments : []);
      } catch (e) {
        _renderRows([]);
      }
    }

    function _bindEvents() {
      const modal = ensureModal();
      if (!modal || modal.dataset.planJournalBound === '1') return;
      modal.dataset.planJournalBound = '1';

      const closeBtn = document.getElementById('plan-journal-close');
      if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          close();
        });
      }

      const refreshBtn = document.getElementById('plan-journal-refresh');
      if (refreshBtn) {
        refreshBtn.addEventListener('click', () => _reload());
      }

      const groupSel = document.getElementById('plan-journal-group');
      if (groupSel) {
        groupSel.addEventListener('change', async () => {
          await _refreshUsers();
          await _reload();
        });
      }

      const userSel = document.getElementById('plan-journal-user');
      if (userSel) {
        userSel.addEventListener('change', () => _reload());
      }

      ['plan-journal-date-from', 'plan-journal-date-to', 'plan-journal-dictation'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('change', () => _reload());
      });

      modal.addEventListener('click', (e) => {
        if (e && e.target === modal) close();
      });
      document.addEventListener('keydown', (e) => {
        if (e && e.key === 'Escape') close();
      });
    }

    function close() {
      try {
        const modal = ensureModal();
        if (modal) modal.style.display = 'none';
      } catch (e) {
      }
    }

    function _applyStaticLabels() {
      const title = document.getElementById('plan-journal-title');
      if (title) title.textContent = t('private_library.plan_journal.title', 'Журнал планов');

      const refresh = document.getElementById('plan-journal-refresh');
      if (refresh) refresh.title = t('private_library.plan_journal.refresh', 'Обновить');
      const closeBtn = document.getElementById('plan-journal-close');
      if (closeBtn) closeBtn.title = t('private_library.plan_journal.close', 'Закрыть');

      const filterLabels = [
        'filter_group', 'filter_user', 'filter_date_from', 'filter_date_to', 'filter_dictation',
      ];
      document.querySelectorAll('#plan-journal-modal .plan-journal-filter-label').forEach((el, idx) => {
        const key = filterLabels[idx];
        if (key) el.textContent = t('private_library.plan_journal.' + key, el.textContent);
      });

      const headers = [
        'col_date', 'col_number', 'col_cover', 'col_title', 'col_group', 'col_user', 'col_status',
      ];
      document.querySelectorAll('#plan-journal-modal .plan-journal-tr-head th').forEach((el, idx) => {
        const key = headers[idx];
        if (key) el.textContent = t('private_library.plan_journal.' + key, el.textContent);
      });
    }

    async function open() {
      const modal = ensureModal();
      if (!modal) return;
      _bindEvents();
      _applyStaticLabels();

      try {
        const groups = await _loadGroups();
        _store().groups = groups;
        _fillGroupsSelect(groups);
        await _refreshUsers();
      } catch (e) {
      }

      modal.style.display = 'flex';
      renderLucide(modal);
      await _reload();
    }

    window.PlanJournalModal = {
      open: open,
      close: close,
    };
  } catch (e) {
    try {
      console.error('[plan_journal_modal] init error', e);
    } catch (e2) {
    }
  }
})();
