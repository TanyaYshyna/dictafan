/**
 * admin.js
 *
 * Отдельная страница администратора (/admin).
 * Пульт управления админскими задачами:
 *   - закладка «Управление лицензиями» (перенесена из admin_license_modal.js)
 *   - закладка «Права пользователей»
 */
(function () {
    'use strict';

    let currentUserId = null;
    let currentUserEmail = null;

    // ----------------------------------------------------------------
    // Инициализация
    // ----------------------------------------------------------------
    function init() {
        bindTabs();
        bindLicenseSection();
        bindPermissionsSection();
        bindTimeSection();
        bindUsersDeleteSection();
        bindToolbar();
        bindOneTimeSection();
        bindSupportSection();

        // Дождёмся инициализации UserManager (user_manager.js загружается в base.html)
        checkAccess();

        try {
            if (window.lucide && typeof window.lucide.createIcons === 'function') {
                window.lucide.createIcons({ attrs: {} });
            }
        } catch (e) {}
    }

    // ----------------------------------------------------------------
    // Проверка доступа
    // ----------------------------------------------------------------
    function checkAccess() {
        const panelEmpty = document.getElementById('adminPanelEmpty');
        const panelBody = document.getElementById('adminPanelBody');

        function grant() {
            if (panelEmpty) panelEmpty.style.display = 'none';
            if (panelBody) panelBody.style.display = 'block';
        }

        function deny() {
            if (panelEmpty) panelEmpty.style.display = 'block';
            if (panelBody) panelBody.style.display = 'none';
        }

        const userData = (window.UM && window.UM.userData) || null;

        // Если UserManager ещё не закончил инициализацию — ждём.
        if (!userData) {
            let attempts = 0;
            const maxAttempts = 100;
            const timer = setInterval(function () {
                attempts++;
                const ud = (window.UM && window.UM.userData) || null;
                if (ud) {
                    clearInterval(timer);
                    decide(ud);
                } else if (attempts >= maxAttempts) {
                    clearInterval(timer);
                    deny();
                }
            }, 100);
            return;
        }

        decide(userData);

        function decide(ud) {
            const roleCode = String(ud.role_code || '').toLowerCase();
            // Право access_admin_panel есть только у роли admin (см. role_permissions seed)
            if (roleCode === 'admin') {
                grant();
            } else {
                deny();
            }
        }
    }

    // ----------------------------------------------------------------
    // Закладки
    // ----------------------------------------------------------------
    function bindTabs() {
        const tabs = document.querySelectorAll('.admin-panel__tab-btn[data-tab]');
        tabs.forEach(function (btn) {
            btn.addEventListener('click', function () {
                const tab = btn.getAttribute('data-tab');
                tabs.forEach(function (b) { b.classList.remove('active'); });
                btn.classList.add('active');

                document.querySelectorAll('.admin-panel__tab-content').forEach(function (c) {
                    c.classList.remove('active');
                });
                const target = document.getElementById('admin-tab-' + tab);
                if (target) target.classList.add('active');
            });
        });
    }

    // ----------------------------------------------------------------
    // Панель инструментов (кнопки, перенесённые с рабочего стола)
    // ----------------------------------------------------------------
    let toastTimer = null;

    function showToast(message, type) {
        var el = document.getElementById('adminToast');
        if (!el) return;
        el.textContent = message || '';
        el.className = 'admin-toast' + (type ? ' ' + type : '');
        el.style.display = 'block';
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            el.style.display = 'none';
        }, 3000);
    }

    function clearHistoryCurrentCache() {
        try {
            var keysToRemove = [];
            for (var i = 0; i < localStorage.length; i++) {
                var key = localStorage.key(i);
                if (key && key.indexOf('history_current:') === 0) {
                    keysToRemove.push(key);
                }
            }
            keysToRemove.forEach(function (k) { localStorage.removeItem(k); });
        } catch (e) {}
    }

    function bindToolbar() {
        document.querySelectorAll('.admin-toolbar__btn[data-action]').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                var action = btn.getAttribute('data-action');

                if (action === 'admin-mult-preview') {
                    openMultPreview();
                } else if (action === 'admin-active-dictations') {
                    openActiveDictations();
                } else if (action === 'admin-audio-cache') {
                    openAudioCache();
                } else if (action === 'admin-recalc-history') {
                    recalcHistory();
                } else if (action === 'admin-recalc-all') {
                    recalcAll();
                } else if (action === 'admin-backfill-versioned') {
                    backfillVersioned();
                }
            });
        });
    }

    function openMultPreview() {
        try {
            if (window.MultManager && typeof window.MultManager.openPreview === 'function') {
                window.MultManager.openPreview();
            } else {
                showToast('Менеджер мультфильмов не загружен', 'error');
            }
        } catch (e) {
            showToast('Ошибка открытия предпросмотра мультфильмов', 'error');
        }
    }

    function openActiveDictations() {
        try {
            if (window.ActiveDictationsModal && typeof window.ActiveDictationsModal.open === 'function') {
                window.ActiveDictationsModal.open();
            } else {
                showToast('Модалка активных диктантов не загружена', 'error');
            }
        } catch (e) {
            showToast('Ошибка открытия списка активных диктантов', 'error');
        }
    }

    function openAudioCache() {
        try {
            if (window.AudioCacheModal && typeof window.AudioCacheModal.open === 'function') {
                window.AudioCacheModal.open();
            } else {
                showToast('Модалка аудио-кэша не загружена', 'error');
            }
        } catch (e) {
            showToast('Ошибка открытия списка аудио в кэше', 'error');
        }
    }

    function recalcHistory() {
        apiPost('/api/statistics/success/recalc', {})
            .then(function (data) {
                if (data && data.success) {
                    clearHistoryCurrentCache();
                    showToast('history_current пересчитан', 'success');
                } else {
                    showToast((data && data.error) ? data.error : 'Ошибка пересчёта history_current', 'error');
                }
            })
            .catch(function () {
                showToast('Ошибка соединения при пересчёте history_current', 'error');
            });
    }

    function recalcAll() {
        apiPost('/api/statistics/success/recalc_all', {})
            .then(function (data) {
                if (data && data.success) {
                    clearHistoryCurrentCache();
                    var repaired = (data && typeof data.repaired_successes === 'number') ? data.repaired_successes : 0;
                    var msg = 'Количество проходов пересчитано по всем диктантам';
                    if (repaired > 0) {
                        msg += ' (восстановлено полных проходов: ' + repaired + ')';
                    }
                    showToast(msg, 'success');
                } else {
                    showToast((data && data.error) ? data.error : 'Ошибка пересчёта количества проходов', 'error');
                }
            })
            .catch(function () {
                showToast('Ошибка соединения при пересчёте количества проходов', 'error');
            });
    }

    // ----------------------------------------------------------------
    // Одноразовые действия (временные)
    // ----------------------------------------------------------------
    function bindOneTimeSection() {
        // Кнопка уже обрабатывается в bindToolbar через data-action,
        // поэтому отдельная привязка не требуется.
    }

    function _renderBackfillResult(res) {
        var el = document.getElementById('adminBackfillMessage');
        if (!el) return;

        if (!res) {
            el.style.display = 'block';
            el.className = 'admin-license-message error';
            el.textContent = 'Пустой ответ сервера';
            return;
        }

        var r = res.result || {};
        var lines = [];
        var kinds = [
            ['dictations', 'Диктанты'],
            ['books', 'Книги'],
            ['avatars', 'Аватары']
        ];
        kinds.forEach(function (pair) {
            var key = pair[0];
            var label = pair[1];
            var item = r[key] || {};
            lines.push(
                label + ': переименовано ' + (item.renamed || 0) +
                ', пропущено ' + (item.skipped || 0) +
                ', ошибок ' + (item.errors || 0)
            );
        });

        el.style.display = 'block';
        el.className = 'admin-license-message success';
        el.textContent = 'Готово. ' + lines.join(' | ');
    }

    function backfillVersioned() {
        var el = document.getElementById('adminBackfillMessage');
        if (el) {
            el.style.display = 'block';
            el.className = 'admin-license-message';
            el.textContent = 'Выполняется…';
        }

        var confirmed = window.confirm(
            'Запустить бэкофилл версионированных имён?\\n\\n' +
            'Будут переименованы legacy-файлы обложек (диктанты/книги) и аватаров в хранилище, ' +
            'а в БД заполнены cover_filename / avatar_filename.\\n\\n' +
            'Запустите это действие в тестовой И в продовой базе.'
        );
        if (!confirmed) {
            if (el) { el.style.display = 'none'; }
            return;
        }

        apiPost('/admin/api/backfill/versioned_filenames', {})
            .then(function (data) {
                if (data && data.success) {
                    _renderBackfillResult(data);
                    showToast('Бэкофилл завершён', 'success');
                } else {
                    var err = (data && data.error) ? data.error : 'Ошибка бэкофилла';
                    if (el) {
                        el.style.display = 'block';
                        el.className = 'admin-license-message error';
                        el.textContent = err;
                    }
                    showToast(err, 'error');
                }
            })
            .catch(function () {
                if (el) {
                    el.style.display = 'block';
                    el.className = 'admin-license-message error';
                    el.textContent = 'Ошибка соединения при бэкофилле';
                }
                showToast('Ошибка соединения при бэкофилле', 'error');
            });
    }

    // ----------------------------------------------------------------
    // API-хелперы
    // ----------------------------------------------------------------
    function getToken() {
        try { return localStorage.getItem('jwt_token'); } catch (e) { return null; }
    }

    function apiGet(url) {
        return fetch(url, {
            headers: { 'Authorization': 'Bearer ' + (getToken() || '') }
        }).then(function (r) { return r.json(); });
    }

    function apiPost(url, body) {
        return fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + (getToken() || ''),
            },
            body: JSON.stringify(body),
        }).then(function (r) { return r.json(); });
    }

    // ----------------------------------------------------------------
    // Вкладка «Управление лицензиями»
    // ----------------------------------------------------------------
    function bindLicenseSection() {
        var searchBtn = document.getElementById('adminLicenseSearchBtn');
        if (searchBtn) searchBtn.addEventListener('click', searchUser);

        var searchInput = document.getElementById('adminLicenseSearchEmail');
        if (searchInput) {
            searchInput.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') searchUser();
            });
        }

        var grantBtn = document.getElementById('adminLicenseGrantBtn');
        if (grantBtn) grantBtn.addEventListener('click', grantLicense);
    }

    function searchUser() {
        var input = document.getElementById('adminLicenseSearchEmail');
        var resultDiv = document.getElementById('adminLicenseSearchResult');
        if (!input || !resultDiv) return;

        var email = input.value.trim();
        if (!email) return;

        apiGet('/api/admin/license/find_user?email=' + encodeURIComponent(email))
            .then(function (data) {
                if (!data.success || !data.users || data.users.length === 0) {
                    resultDiv.innerHTML = '<p style="color: var(--text-muted, #999); font-size: 14px;">Пользователь не найден</p>';
                    resultDiv.style.display = 'block';
                    return;
                }

                var html = '';
                data.users.forEach(function (u) {
                    html += '<div class="user-item" data-user-id="' + u.id + '" data-user-email="' + escapeHtml(u.email) + '">';
                    html += '<div><div class="user-email">' + escapeHtml(u.email) + '</div>';
                    html += '<div class="user-name">' + escapeHtml(u.username || '') + '</div></div>';
                    html += '<i data-lucide="arrow-right"></i>';
                    html += '</div>';
                });

                resultDiv.innerHTML = html;
                resultDiv.style.display = 'block';

                try {
                    if (window.lucide && typeof window.lucide.createIcons === 'function') {
                        window.lucide.createIcons({ attrs: {} });
                    }
                } catch (e) {}

                resultDiv.querySelectorAll('.user-item').forEach(function (item) {
                    item.addEventListener('click', function () {
                        selectUser(
                            parseInt(item.getAttribute('data-user-id')),
                            item.getAttribute('data-user-email')
                        );
                    });
                });
            })
            .catch(function () {
                resultDiv.innerHTML = '<p style="color: var(--text-error, #c62828); font-size: 14px;">Ошибка поиска</p>';
                resultDiv.style.display = 'block';
            });
    }

    function selectUser(userId, email) {
        currentUserId = userId;
        currentUserEmail = email;

        var grantForm = document.getElementById('adminLicenseGrantForm');
        var historySection = document.getElementById('adminLicenseHistorySection');
        var calendarSection = document.getElementById('adminLicenseCalendarSection');

        if (grantForm) grantForm.style.display = 'block';
        if (historySection) historySection.style.display = 'block';
        if (calendarSection) calendarSection.style.display = 'block';

        loadHistory(userId);
        loadCalendar(userId);
    }

    function loadHistory(userId) {
        var tableWrap = document.getElementById('adminLicenseHistoryTable');
        if (!tableWrap) return;

        apiGet('/api/admin/license/history/' + userId)
            .then(function (data) {
                if (!data.success || !data.history) {
                    tableWrap.innerHTML = '<p style="color: var(--text-muted, #999);">Нет данных</p>';
                    return;
                }

                var rows = data.history.map(function (op) {
                    return '<tr>' +
                        '<td>' + escapeHtml(op.license_type) + '</td>' +
                        '<td>' + escapeHtml(op.document_type) + '</td>' +
                        '<td>' + escapeHtml(op.date_begin) + '</td>' +
                        '<td>' + (op.days === 0 ? '∞' : op.days) + '</td>' +
                        '<td>' + escapeHtml(op.comment || '') + '</td>' +
                        '<td>' + escapeHtml(formatDate(op.created_at)) + '</td>' +
                        '</tr>';
                }).join('');

                tableWrap.innerHTML =
                    '<table>' +
                    '<thead><tr><th>Лицензия</th><th>Тип</th><th>Начало</th><th>Дней</th><th>Комментарий</th><th>Создана</th></tr></thead>' +
                    '<tbody>' + rows + '</tbody>' +
                    '</table>';
            })
            .catch(function () {
                tableWrap.innerHTML = '<p style="color: var(--text-error, #c62828);">Ошибка загрузки</p>';
            });
    }

    function loadCalendar(userId) {
        var tableWrap = document.getElementById('adminLicenseCalendarTable');
        if (!tableWrap) return;

        apiGet('/api/admin/license/calendar/' + userId)
            .then(function (data) {
                if (!data.success || !data.calendar) {
                    tableWrap.innerHTML = '<p style="color: var(--text-muted, #999);">Нет данных</p>';
                    return;
                }

                var rows = data.calendar.map(function (entry) {
                    return '<tr>' +
                        '<td>' + escapeHtml(entry.date) + '</td>' +
                        '<td>' + escapeHtml(entry.role_code) + '</td>' +
                        '<td>' + escapeHtml(entry.source_document_type) + '</td>' +
                        '</tr>';
                }).join('');

                tableWrap.innerHTML =
                    '<table>' +
                    '<thead><tr><th>Дата</th><th>Роль</th><th>Источник</th></tr></thead>' +
                    '<tbody>' + rows + '</tbody>' +
                    '</table>';
            })
            .catch(function () {
                tableWrap.innerHTML = '<p style="color: var(--text-error, #c62828);">Ошибка загрузки</p>';
            });
    }

    function grantLicense() {
        if (!currentUserId || !currentUserEmail) return;

        var typeSelect = document.getElementById('adminLicenseTypeSelect');
        var daysInput = document.getElementById('adminLicenseDaysInput');
        var commentInput = document.getElementById('adminLicenseCommentInput');
        var msgEl = document.getElementById('adminLicenseGrantMessage');
        var grantBtn = document.getElementById('adminLicenseGrantBtn');

        var licenseType = typeSelect ? typeSelect.value : 'Free';
        var days = daysInput ? parseInt(daysInput.value) || 30 : 30;
        var comment = commentInput ? commentInput.value.trim() : '';

        if (grantBtn) grantBtn.disabled = true;
        if (msgEl) { msgEl.style.display = 'none'; }

        apiPost('/api/admin/license/grant', {
            email: currentUserEmail,
            license_type: licenseType,
            days: days,
            comment: comment,
        })
            .then(function (data) {
                if (msgEl) {
                    msgEl.textContent = data.success
                        ? '✅ ' + data.message
                        : '❌ ' + (data.error || 'Ошибка');
                    msgEl.className = 'admin-license-message ' + (data.success ? 'success' : 'error');
                    msgEl.style.display = 'block';
                }
                if (data.success) {
                    loadHistory(currentUserId);
                    loadCalendar(currentUserId);
                }
            })
            .catch(function () {
                if (msgEl) {
                    msgEl.textContent = '❌ Ошибка соединения';
                    msgEl.className = 'admin-license-message error';
                    msgEl.style.display = 'block';
                }
            })
            .finally(function () {
                if (grantBtn) grantBtn.disabled = false;
            });
    }

    // ----------------------------------------------------------------
    // Вкладка «Права пользователей»
    // ----------------------------------------------------------------
    let permissionsUserId = null;

    function bindPermissionsSection() {
        var searchBtn = document.getElementById('adminPermissionsSearchBtn');
        if (searchBtn) searchBtn.addEventListener('click', searchPermissionUser);

        var searchInput = document.getElementById('adminPermissionsSearchEmail');
        if (searchInput) {
            searchInput.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') searchPermissionUser();
            });
        }

        var saveBtn = document.getElementById('adminPermissionsSaveBtn');
        if (saveBtn) saveBtn.addEventListener('click', saveRole);
    }

    function searchPermissionUser() {
        var input = document.getElementById('adminPermissionsSearchEmail');
        var resultDiv = document.getElementById('adminPermissionsSearchResult');
        if (!input || !resultDiv) return;

        var email = input.value.trim();
        if (!email) return;

        apiGet('/api/admin/license/find_user?email=' + encodeURIComponent(email))
            .then(function (data) {
                if (!data.success || !data.users || data.users.length === 0) {
                    resultDiv.innerHTML = '<p style="color: var(--text-muted, #999); font-size: 14px;">Пользователь не найден</p>';
                    resultDiv.style.display = 'block';
                    return;
                }

                var html = '';
                data.users.forEach(function (u) {
                    html += '<div class="user-item" data-user-id="' + u.id + '" data-user-email="' + escapeHtml(u.email) + '">';
                    html += '<div><div class="user-email">' + escapeHtml(u.email) + '</div>';
                    html += '<div class="user-name">' + escapeHtml(u.username || '') + '</div></div>';
                    html += '<i data-lucide="arrow-right"></i>';
                    html += '</div>';
                });

                resultDiv.innerHTML = html;
                resultDiv.style.display = 'block';

                try {
                    if (window.lucide && typeof window.lucide.createIcons === 'function') {
                        window.lucide.createIcons({ attrs: {} });
                    }
                } catch (e) {}

                resultDiv.querySelectorAll('.user-item').forEach(function (item) {
                    item.addEventListener('click', function () {
                        selectPermissionUser(parseInt(item.getAttribute('data-user-id')));
                    });
                });
            })
            .catch(function () {
                resultDiv.innerHTML = '<p style="color: var(--text-error, #c62828); font-size: 14px;">Ошибка поиска</p>';
                resultDiv.style.display = 'block';
            });
    }

    function selectPermissionUser(userId) {
        permissionsUserId = userId;

        var form = document.getElementById('adminPermissionsRoleForm');
        if (form) form.style.display = 'block';

        loadRole(userId);
    }

    function loadRole(userId) {
        apiGet('/api/admin/user/' + userId + '/role')
            .then(function (data) {
                var badge = document.getElementById('adminPermissionsCurrentRole');
                var select = document.getElementById('adminPermissionsRoleSelect');
                if (!data.success) {
                    if (badge) badge.textContent = 'Ошибка загрузки';
                    return;
                }

                var currentRole = data.current_role || {};
                if (badge) {
                    badge.textContent = currentRole.code
                        ? currentRole.code + ' — ' + (currentRole.name || '')
                        : 'Роль не задана';
                }

                if (select && data.roles) {
                    select.innerHTML = data.roles.map(function (r) {
                        var selected = currentRole.code === r.code ? ' selected' : '';
                        return '<option value="' + escapeHtml(r.code) + '"' + selected + '>' +
                            escapeHtml(r.name) + ' (' + escapeHtml(r.code) + ')</option>';
                    }).join('');
                }
            })
            .catch(function () {
                var badge = document.getElementById('adminPermissionsCurrentRole');
                if (badge) badge.textContent = 'Ошибка загрузки';
            });
    }

    function saveRole() {
        if (!permissionsUserId) return;

        var select = document.getElementById('adminPermissionsRoleSelect');
        var msgEl = document.getElementById('adminPermissionsMessage');
        var saveBtn = document.getElementById('adminPermissionsSaveBtn');
        if (!select) return;

        var roleCode = select.value;

        if (saveBtn) saveBtn.disabled = true;
        if (msgEl) msgEl.style.display = 'none';

        apiPost('/api/admin/user/' + permissionsUserId + '/role', { role_code: roleCode })
            .then(function (data) {
                if (msgEl) {
                    msgEl.textContent = data.success
                        ? '✅ ' + data.message
                        : '❌ ' + (data.error || 'Ошибка');
                    msgEl.className = 'admin-license-message ' + (data.success ? 'success' : 'error');
                    msgEl.style.display = 'block';
                }
                if (data.success) {
                    loadRole(permissionsUserId);
                }
            })
            .catch(function () {
                if (msgEl) {
                    msgEl.textContent = '❌ Ошибка соединения';
                    msgEl.className = 'admin-license-message error';
                    msgEl.style.display = 'block';
                }
            })
            .finally(function () {
                if (saveBtn) saveBtn.disabled = false;
            });
    }

    // ----------------------------------------------------------------
    // Вкладка «Время» — точечная коррекция lead_time
    // ----------------------------------------------------------------
    let timeUserId = null;
    let timeSelectedRecord = null;
    let timeRecords = [];

    function bindTimeSection() {
        var searchBtn = document.getElementById('adminTimeUserSearchBtn');
        if (searchBtn) searchBtn.addEventListener('click', searchTimeUser);

        var searchInput = document.getElementById('adminTimeUserSearch');
        if (searchInput) {
            searchInput.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') searchTimeUser();
            });
        }

        var dateInput = document.getElementById('adminTimeDate');
        var langSelect = document.getElementById('adminTimeLanguageSelect');
        if (dateInput) dateInput.addEventListener('change', loadTimeDictations);
        if (langSelect) langSelect.addEventListener('change', loadTimeDictations);

        var dictSelect = document.getElementById('adminTimeDictationSelect');
        if (dictSelect) dictSelect.addEventListener('change', loadTimeRecords);

        var applyBtn = document.getElementById('adminTimeApplyFiltersBtn');
        if (applyBtn) applyBtn.addEventListener('click', loadTimeRecords);

        var saveBtn = document.getElementById('adminTimeSaveBtn');
        if (saveBtn) saveBtn.addEventListener('click', saveTimeRecord);
    }

    function _fmtDateForInput(v) {
        if (!v) return '';
        var s = String(v);
        var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return m[1] + '-' + m[2] + '-' + m[3];
        return s.slice(0, 10);
    }

    function _fmtDateDisplay(v) {
        if (!v) return '';
        var s = String(v);
        var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return m[3] + '.' + m[2] + '.' + m[1];
        return s;
    }

    function _fmtDateTimeDisplay(v) {
        if (!v) return '';
        var s = String(v);
        var datePart = _fmtDateDisplay(s);
        var t = s.match(/[T ](\d{2}):(\d{2})/);
        var timePart = t ? ' ' + t[1] + ':' + t[2] : '';
        return datePart + timePart;
    }

    function searchTimeUser() {
        var input = document.getElementById('adminTimeUserSearch');
        var resultDiv = document.getElementById('adminTimeUserSearchResult');
        if (!input || !resultDiv) return;

        var email = input.value.trim();
        if (!email) return;

        apiGet('/api/statistics/admin/time/users?email=' + encodeURIComponent(email))
            .then(function (data) {
                if (!data.success || !data.users || data.users.length === 0) {
                    resultDiv.innerHTML = '<p style="color: var(--text-muted, #999); font-size: 14px;">Пользователь не найден</p>';
                    resultDiv.style.display = 'block';
                    return;
                }

                var html = '';
                data.users.forEach(function (u) {
                    html += '<div class="user-item" data-user-id="' + u.id + '" data-user-email="' + escapeHtml(u.email) + '">';
                    html += '<div><div class="user-email">' + escapeHtml(u.email) + '</div>';
                    html += '<div class="user-name">' + escapeHtml(u.username || '') + '</div></div>';
                    html += '<i data-lucide="arrow-right"></i>';
                    html += '</div>';
                });

                resultDiv.innerHTML = html;
                resultDiv.style.display = 'block';

                try {
                    if (window.lucide && typeof window.lucide.createIcons === 'function') {
                        window.lucide.createIcons({ attrs: {} });
                    }
                } catch (e) {}

                resultDiv.querySelectorAll('.user-item').forEach(function (item) {
                    item.addEventListener('click', function () {
                        selectTimeUser(
                            parseInt(item.getAttribute('data-user-id')),
                            item.getAttribute('data-user-email'),
                            item.querySelector('.user-name') ? item.querySelector('.user-name').textContent : ''
                        );
                    });
                });
            })
            .catch(function () {
                resultDiv.innerHTML = '<p style="color: var(--text-error, #c62828); font-size: 14px;">Ошибка поиска</p>';
                resultDiv.style.display = 'block';
            });
    }

    function selectTimeUser(userId, email, username) {
        timeUserId = userId;
        timeSelectedRecord = null;
        timeRecords = [];

        var selectedEl = document.getElementById('adminTimeSelectedUser');
        if (selectedEl) {
            selectedEl.innerHTML = 'Выбран: <strong>' + escapeHtml(email) + '</strong>' +
                (username ? ' (' + escapeHtml(username) + ')' : '');
            selectedEl.style.display = 'block';
        }

        var resultDiv = document.getElementById('adminTimeUserSearchResult');
        if (resultDiv) resultDiv.style.display = 'none';

        hideTimeEditor();
        loadTimeLanguages();
    }

    function loadTimeLanguages() {
        if (!timeUserId) return;
        apiGet('/api/statistics/admin/time/languages?user_id=' + timeUserId)
            .then(function (data) {
                var select = document.getElementById('adminTimeLanguageSelect');
                if (!select) return;
                select.innerHTML = '<option value="">Все языки</option>';
                (data.languages || []).forEach(function (lang) {
                    var opt = document.createElement('option');
                    opt.value = lang.code;
                    opt.textContent = lang.label;
                    select.appendChild(opt);
                });
                loadTimeDictations();
            })
            .catch(function () {
                showToast('Ошибка загрузки языков', 'error');
            });
    }

    function loadTimeDictations() {
        if (!timeUserId) return;
        var dateVal = document.getElementById('adminTimeDate') ? document.getElementById('adminTimeDate').value : '';
        var langVal = document.getElementById('adminTimeLanguageSelect') ? document.getElementById('adminTimeLanguageSelect').value : '';

        apiPost('/api/statistics/admin/time/dictations', {
            user_id: timeUserId,
            date: dateVal,
            language_code: langVal,
        })
            .then(function (data) {
                var select = document.getElementById('adminTimeDictationSelect');
                if (!select) return;
                var current = select.value;
                select.innerHTML = '<option value="">Все диктанты</option>';
                (data.dictations || []).forEach(function (d) {
                    var opt = document.createElement('option');
                    opt.value = d.id;
                    opt.textContent = d.label;
                    select.appendChild(opt);
                });
                if (current) select.value = current;
                loadTimeRecords();
            })
            .catch(function () {
                showToast('Ошибка загрузки диктантов', 'error');
            });
    }

    function loadTimeRecords() {
        if (!timeUserId) return;
        var dateVal = document.getElementById('adminTimeDate') ? document.getElementById('adminTimeDate').value : '';
        var langVal = document.getElementById('adminTimeLanguageSelect') ? document.getElementById('adminTimeLanguageSelect').value : '';
        var dictVal = document.getElementById('adminTimeDictationSelect') ? document.getElementById('adminTimeDictationSelect').value : '';

        apiPost('/api/statistics/admin/time/records', {
            user_id: timeUserId,
            date: dateVal,
            language_code: langVal,
            dictation_id: dictVal ? parseInt(dictVal) : 0,
        })
            .then(function (data) {
                timeRecords = data.records || [];
                renderTimeRecords(timeRecords);
            })
            .catch(function () {
                showToast('Ошибка загрузки записей', 'error');
            });
    }

    function renderTimeRecords(records) {
        var container = document.getElementById('adminTimeRecords');
        if (!container) return;

        if (!records || records.length === 0) {
            container.innerHTML = '<p style="color: var(--text-muted, #999);">Нет записей</p>';
            return;
        }

        var html = '';
        records.forEach(function (r) {
            var label = r.id + ' - ' + _fmtDateTimeDisplay(r.date_start) + ' - ' +
                _fmtDateDisplay(r.date_fact) + ' - ' + escapeHtml(r.lead_time_dhms || '00:00:00:00');
            html += '<div class="admin-time-record" data-record-id="' + r.id + '">' +
                escapeHtml(label) + '</div>';
        });

        container.innerHTML = html;

        container.querySelectorAll('.admin-time-record').forEach(function (el) {
            el.addEventListener('click', function () {
                var rid = parseInt(el.getAttribute('data-record-id'));
                var rec = null;
                for (var i = 0; i < timeRecords.length; i++) {
                    if (timeRecords[i].id === rid) { rec = timeRecords[i]; break; }
                }
                if (rec) selectTimeRecord(rec, el);
            });
        });
    }

    function selectTimeRecord(rec, el) {
        timeSelectedRecord = rec;

        var items = document.querySelectorAll('.admin-time-record');
        items.forEach(function (it) { it.classList.remove('selected'); });
        if (el) el.classList.add('selected');

        fillTimeEditor(rec);
    }

    function _msToParts(ms) {
        var totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
        return {
            days: Math.floor(totalSec / 86400),
            hours: Math.floor((totalSec % 86400) / 3600),
            minutes: Math.floor((totalSec % 3600) / 60),
            seconds: totalSec % 60,
        };
    }

    function fillTimeEditor(rec) {
        var editor = document.getElementById('adminTimeEditor');
        if (!editor) return;

        var parts = _msToParts(rec.lead_time_ms);
        var days = document.getElementById('adminTimeDays');
        var hours = document.getElementById('adminTimeHours');
        var minutes = document.getElementById('adminTimeMinutes');
        var seconds = document.getElementById('adminTimeSeconds');

        if (days) days.value = parts.days;
        if (hours) hours.value = parts.hours;
        if (minutes) minutes.value = parts.minutes;
        if (seconds) seconds.value = parts.seconds;

        var msg = document.getElementById('adminTimeEditorMessage');
        if (msg) msg.style.display = 'none';

        editor.style.display = 'block';
    }

    function hideTimeEditor() {
        var editor = document.getElementById('adminTimeEditor');
        if (editor) editor.style.display = 'none';
        var records = document.getElementById('adminTimeRecords');
        if (records) records.innerHTML = '';
    }

    function saveTimeRecord() {
        if (!timeSelectedRecord) return;

        var days = document.getElementById('adminTimeDays');
        var hours = document.getElementById('adminTimeHours');
        var minutes = document.getElementById('adminTimeMinutes');
        var seconds = document.getElementById('adminTimeSeconds');

        var d = days ? (parseInt(days.value) || 0) : 0;
        var h = hours ? (parseInt(hours.value) || 0) : 0;
        var m = minutes ? (parseInt(minutes.value) || 0) : 0;
        var s = seconds ? (parseInt(seconds.value) || 0) : 0;

        var leadTimeMs = ((d * 86400 + h * 3600 + m * 60 + s) * 1000);

        var saveBtn = document.getElementById('adminTimeSaveBtn');
        var msgEl = document.getElementById('adminTimeEditorMessage');

        if (saveBtn) saveBtn.disabled = true;
        if (msgEl) msgEl.style.display = 'none';

        apiPost('/api/statistics/admin/time/record/update', {
            record_id: timeSelectedRecord.id,
            lead_time_ms: leadTimeMs,
        })
            .then(function (data) {
                if (msgEl) {
                    msgEl.textContent = data.success
                        ? '✅ ' + data.message
                        : '❌ ' + (data.error || 'Ошибка');
                    msgEl.className = 'admin-license-message ' + (data.success ? 'success' : 'error');
                    msgEl.style.display = 'block';
                }
                if (data.success) {
                    showToast('Время записи обновлено', 'success');
                    loadTimeRecords();
                }
            })
            .catch(function () {
                if (msgEl) {
                    msgEl.textContent = '❌ Ошибка соединения';
                    msgEl.className = 'admin-license-message error';
                    msgEl.style.display = 'block';
                }
            })
            .finally(function () {
                if (saveBtn) saveBtn.disabled = false;
            });
    }

    // ----------------------------------------------------------------
    // Вкладка «Удаление пользователей»
    // ----------------------------------------------------------------
    let deleteUserId = null;
    let deleteUserEmail = null;

    function bindUsersDeleteSection() {
        var refreshBtn = document.getElementById('adminUsersDeleteRefreshBtn');
        if (refreshBtn) refreshBtn.addEventListener('click', loadUsersForDelete);

        var cancelBtn = document.getElementById('adminUserDeleteCancelBtn');
        if (cancelBtn) cancelBtn.addEventListener('click', closeUserDeleteModal);

        var confirmBtn = document.getElementById('adminUserDeleteConfirmBtn');
        if (confirmBtn) confirmBtn.addEventListener('click', confirmDeleteUser);

        var modal = document.getElementById('adminUserDeleteModal');
        if (modal) {
            modal.querySelectorAll('[data-close-admin-user-delete]').forEach(function (el) {
                el.addEventListener('click', closeUserDeleteModal);
            });
        }

        loadUsersForDelete();
    }

    function loadUsersForDelete() {
        var tableWrap = document.getElementById('adminUsersDeleteTableWrap');
        if (!tableWrap) return;

        apiGet('/api/admin/users/list')
            .then(function (data) {
                if (!data.success || !data.users) {
                    tableWrap.innerHTML = '<p style="color: var(--text-error, #c62828);">' + escapeHtml(data.error || 'Ошибка загрузки') + '</p>';
                    return;
                }

                if (data.users.length === 0) {
                    tableWrap.innerHTML = '<p style="color: var(--text-muted, #999);">Пользователей нет</p>';
                    return;
                }

                var rows = data.users.map(function (u) {
                    return '<tr>' +
                        '<td>' + escapeHtml(u.id) + '</td>' +
                        '<td>' + escapeHtml(u.username || '') + '</td>' +
                        '<td>' + escapeHtml(u.email || '') + '</td>' +
                        '<td>' + escapeHtml(u.books_count) + '</td>' +
                        '<td>' + escapeHtml(u.dictations_count) + '</td>' +
                        '<td class="admin-users-delete__actions-cell">' +
                            '<button class="admin-users-delete__trash" type="button" ' +
                                'data-user-id="' + u.id + '" data-user-email="' + escapeHtml(u.email || '') + '" ' +
                                'data-user-name="' + escapeHtml(u.username || '') + '" title="Удалить">' +
                                '<i data-lucide="trash-2"></i>' +
                            '</button>' +
                        '</td>' +
                        '</tr>';
                }).join('');

                tableWrap.innerHTML =
                    '<table class="admin-users-delete__table">' +
                    '<thead><tr>' +
                    '<th>ID</th><th>Имя</th><th>Почта</th>' +
                    '<th>Книг</th><th>Диктантов</th><th></th>' +
                    '</tr></thead>' +
                    '<tbody>' + rows + '</tbody>' +
                    '</table>';

                try {
                    if (window.lucide && typeof window.lucide.createIcons === 'function') {
                        window.lucide.createIcons({ attrs: {} });
                    }
                } catch (e) {}

                tableWrap.querySelectorAll('.admin-users-delete__trash').forEach(function (btn) {
                    btn.addEventListener('click', function () {
                        openUserDeleteModal(
                            parseInt(btn.getAttribute('data-user-id')),
                            btn.getAttribute('data-user-email'),
                            btn.getAttribute('data-user-name')
                        );
                    });
                });
            })
            .catch(function () {
                tableWrap.innerHTML = '<p style="color: var(--text-error, #c62828);">Ошибка соединения</p>';
            });
    }

    function openUserDeleteModal(userId, email, name) {
        deleteUserId = userId;
        deleteUserEmail = email;

        var subtitle = document.getElementById('adminUserDeleteModalSubtitle');
        if (subtitle) {
            var label = name ? name + ' (' + email + ')' : email;
            subtitle.textContent = 'Пользователь: ' + label;
        }

        var flag = document.getElementById('adminUserDeleteTransferFlag');
        if (flag) flag.checked = false;

        var modal = document.getElementById('adminUserDeleteModal');
        if (modal) modal.style.display = 'block';

        var msgEl = document.getElementById('adminUsersDeleteMessage');
        if (msgEl) msgEl.style.display = 'none';
    }

    function closeUserDeleteModal() {
        var modal = document.getElementById('adminUserDeleteModal');
        if (modal) modal.style.display = 'none';
        deleteUserId = null;
        deleteUserEmail = null;
    }

    function confirmDeleteUser() {
        if (!deleteUserId) return;

        var flag = document.getElementById('adminUserDeleteTransferFlag');
        var transferToAdmin = flag ? flag.checked : false;

        var confirmBtn = document.getElementById('adminUserDeleteConfirmBtn');
        if (confirmBtn) confirmBtn.disabled = true;

        apiPost('/api/admin/users/delete', {
            user_id: deleteUserId,
            transfer_to_admin: transferToAdmin,
        })
            .then(function (data) {
                if (data && data.success) {
                    closeUserDeleteModal();
                    showToast(data.message || 'Пользователь удалён', 'success');
                    loadUsersForDelete();
                } else {
                    var msgEl = document.getElementById('adminUsersDeleteMessage');
                    if (msgEl) {
                        msgEl.textContent = '❌ ' + (data && data.error ? data.error : 'Ошибка удаления');
                        msgEl.className = 'admin-license-message error';
                        msgEl.style.display = 'block';
                    }
                    showToast((data && data.error) ? data.error : 'Ошибка удаления', 'error');
                }
            })
            .catch(function () {
                var msgEl = document.getElementById('adminUsersDeleteMessage');
                if (msgEl) {
                    msgEl.textContent = '❌ Ошибка соединения';
                    msgEl.className = 'admin-license-message error';
                    msgEl.style.display = 'block';
                }
            })
            .finally(function () {
                if (confirmBtn) confirmBtn.disabled = false;
            });
    }

    // ----------------------------------------------------------------
    // Вкладка «Обращения» (support tickets)
    // ----------------------------------------------------------------
    let currentSupportTicketId = null;

    const SUPPORT_STATUS_LABELS = {
        open: 'Открыто',
        closed: 'Закрыто',
        rejected: 'Отклонено',
        duplicate: 'Дубликат',
    };

    const SUPPORT_CATEGORY_LABELS = {
        interface: 'Интерфейс / ошибка',
        content: 'Содержание диктанта',
        other: 'Другое',
    };

    function bindSupportSection() {
        const applyBtn = document.getElementById('adminSupportApplyFiltersBtn');
        if (applyBtn) {
            applyBtn.addEventListener('click', loadSupportTickets);
        }

        const backBtn = document.getElementById('adminSupportBackBtn');
        if (backBtn) {
            backBtn.addEventListener('click', function () {
                const detail = document.getElementById('adminSupportDetail');
                const tableWrap = document.getElementById('adminSupportTableWrap');
                if (detail) detail.style.display = 'none';
                if (tableWrap) tableWrap.style.display = 'block';
                currentSupportTicketId = null;
            });
        }

        const replyBtn = document.getElementById('adminSupportReplyBtn');
        if (replyBtn) {
            replyBtn.addEventListener('click', function () { supportReply(); });
        }

        const closeBtn = document.getElementById('adminSupportCloseBtn');
        if (closeBtn) {
            closeBtn.addEventListener('click', function () { supportSetStatus('closed'); });
        }

        const rejectBtn = document.getElementById('adminSupportRejectBtn');
        if (rejectBtn) {
            rejectBtn.addEventListener('click', function () { supportSetStatus('rejected'); });
        }

        const duplicateBtn = document.getElementById('adminSupportDuplicateBtn');
        if (duplicateBtn) {
            duplicateBtn.addEventListener('click', function () { supportDuplicate(); });
        }

        // При первом открытии вкладки подгружаем список.
        const tabBtn = document.querySelector('.admin-panel__tab-btn[data-tab="support"]');
        if (tabBtn) {
            tabBtn.addEventListener('click', function () {
                loadSupportTickets();
            });
        }
    }

    function supportQueryString() {
        const status = document.getElementById('adminSupportStatusFilter');
        const category = document.getElementById('adminSupportCategoryFilter');
        const onlyOpen = document.getElementById('adminSupportOnlyOpen');

        const params = new URLSearchParams();
        if (status && status.value) params.set('status', status.value);
        if (category && category.value) params.set('category', category.value);
        if (onlyOpen && onlyOpen.checked) params.set('only_open', 'true');
        params.set('limit', '200');
        return params.toString();
    }

    function loadSupportTickets() {
        const tableWrap = document.getElementById('adminSupportTableWrap');
        const msgEl = document.getElementById('adminSupportMessage');
        if (!tableWrap) return;

        if (msgEl) msgEl.style.display = 'none';
        tableWrap.innerHTML = '<p style="color: var(--text-muted, #999);">Загрузка…</p>';

        apiGet('/api/support/tickets?' + supportQueryString())
            .then(function (data) {
                if (!data.success) {
                    tableWrap.innerHTML = '<p style="color: var(--text-error, #c62828);">' +
                        escapeHtml(data.error || 'Ошибка загрузки') + '</p>';
                    return;
                }
                renderSupportTable(data.tickets || []);
            })
            .catch(function () {
                tableWrap.innerHTML = '<p style="color: var(--text-error, #c62828);">Ошибка загрузки</p>';
            });
    }

    function renderSupportTable(tickets) {
        const tableWrap = document.getElementById('adminSupportTableWrap');
        if (!tableWrap) return;

        if (!tickets.length) {
            tableWrap.innerHTML = '<p style="color: var(--text-muted, #999); padding: 12px;">Обращений нет</p>';
            return;
        }

        const rows = tickets.map(function (t) {
            const statusLabel = SUPPORT_STATUS_LABELS[t.status] || t.status || '';
            const categoryLabel = SUPPORT_CATEGORY_LABELS[t.category] || t.category || '';
            return '<tr data-ticket-id="' + t.id + '">' +
                '<td>#' + t.id + '</td>' +
                '<td><span class="admin-support-badge admin-support-badge--' + escapeHtml(t.status || '') + '">' +
                escapeHtml(statusLabel) + '</span></td>' +
                '<td>' + escapeHtml(categoryLabel) + '</td>' +
                '<td>' + escapeHtml(t.subject || '') + '</td>' +
                '<td>' + escapeHtml(t.author_username || t.author_email || '') + '</td>' +
                '<td>' + (t.reports_count != null ? t.reports_count : 1) + '</td>' +
                '<td>' + escapeHtml(formatDate(t.created_at)) + '</td>' +
                '<td>' + (t.messages_count != null ? t.messages_count : 0) + '</td>' +
                '<td>' + (t.attachments_count != null ? t.attachments_count : 0) + '</td>' +
                '</tr>';
        }).join('');

        tableWrap.innerHTML =
            '<table class="admin-support-table">' +
            '<thead><tr>' +
            '<th>ID</th><th>Статус</th><th>Категория</th><th>Тема</th><th>Автор</th>' +
            '<th>Повторы</th><th>Создано</th><th>Сообщения</th><th>Файлы</th>' +
            '</tr></thead>' +
            '<tbody>' + rows + '</tbody>' +
            '</table>';

        tableWrap.querySelectorAll('tr[data-ticket-id]').forEach(function (row) {
            row.addEventListener('click', function () {
                const id = parseInt(row.getAttribute('data-ticket-id'));
                if (!isNaN(id)) openSupportTicket(id);
            });
        });
    }

    function openSupportTicket(ticketId) {
        currentSupportTicketId = ticketId;

        const detail = document.getElementById('adminSupportDetail');
        const tableWrap = document.getElementById('adminSupportTableWrap');
        if (detail) detail.style.display = 'block';
        if (tableWrap) tableWrap.style.display = 'none';

        const title = document.getElementById('adminSupportDetailTitle');
        if (title) title.textContent = 'Обращение #' + ticketId;

        apiGet('/api/support/tickets/' + ticketId)
            .then(function (data) {
                if (!data.success) {
                    showToast(data.error || 'Ошибка загрузки обращения', 'error');
                    return;
                }
                renderSupportDetail(data);
            })
            .catch(function () {
                showToast('Ошибка загрузки обращения', 'error');
            });
    }

    function renderSupportDetail(data) {
        const ticket = data.ticket || {};
        const meta = document.getElementById('adminSupportDetailMeta');
        const thread = document.getElementById('adminSupportThread');
        const attachments = document.getElementById('adminSupportAttachments');

        if (titleElForSupport()) {
            const title = document.getElementById('adminSupportDetailTitle');
            if (title) title.textContent = '#' + ticket.id + ' — ' + (ticket.subject || '');
        }

        if (meta) {
            const parts = [];
            const categoryLabel = SUPPORT_CATEGORY_LABELS[ticket.category] || ticket.category || '';
            const statusLabel = SUPPORT_STATUS_LABELS[ticket.status] || ticket.status || '';
            parts.push('Категория: ' + categoryLabel);
            parts.push('Статус: ' + statusLabel);
            if (ticket.author_username || ticket.author_email) {
                parts.push('Автор: ' + (ticket.author_username || ticket.author_email));
            }
            if (ticket.build) parts.push('build: ' + ticket.build);
            if (ticket.reports_count != null && ticket.reports_count > 1) {
                parts.push('Повторы: ' + ticket.reports_count);
            }
            if (ticket.page_url) parts.push('URL: ' + ticket.page_url);
            meta.textContent = parts.join(' · ');
        }

        if (thread) {
            const messages = data.messages || [];
            if (!messages.length) {
                thread.innerHTML = '<p style="color: var(--text-muted, #999);">Сообщений нет</p>';
            } else {
                thread.innerHTML = messages.map(function (m) {
                    const who = m.is_admin_reply
                        ? 'Администратор'
                        : (m.author_username || m.author_email || 'Пользователь');
                    return '<div class="admin-support-msg' + (m.is_admin_reply ? ' admin-support-msg--admin' : '') + '">' +
                        '<div class="admin-support-msg__who">' + escapeHtml(who) + '</div>' +
                        '<div class="admin-support-msg__text">' + escapeHtml(m.body || '') + '</div>' +
                        '<div class="admin-support-msg__date">' + escapeHtml(formatDate(m.created_at)) + '</div>' +
                        '</div>';
                }).join('');
            }
        }

        if (attachments) {
            const atts = (data.attachments || []).filter(function (a) {
                return a.status === 'uploaded' && a.download_url;
            });
            if (!atts.length) {
                attachments.innerHTML = '';
            } else {
                attachments.innerHTML = atts.map(function (a) {
                    return '<a class="admin-support-attach-link" href="' + escapeHtml(a.download_url) + '" target="_blank" rel="noopener,noreferrer">' +
                        '<i data-lucide="image"></i>' + escapeHtml(a.filename || ('Файл #' + a.id)) +
                        '</a>';
                }).join('');
            }
        }

        try {
            if (window.lucide && typeof window.lucide.createIcons === 'function') {
                window.lucide.createIcons({ attrs: {} });
            }
        } catch (e) {}
    }

    function titleElForSupport() {
        return !!document.getElementById('adminSupportDetailTitle');
    }

    function supportReply() {
        if (!currentSupportTicketId) return;
        const textarea = document.getElementById('adminSupportReplyText');
        if (!textarea || !textarea.value.trim()) return;

        const btn = document.getElementById('adminSupportReplyBtn');
        if (btn) btn.disabled = true;

        apiPost('/api/support/tickets/' + currentSupportTicketId + '/messages', {
            body: textarea.value.trim(),
        })
            .then(function (data) {
                if (data && data.success) {
                    textarea.value = '';
                    showToast('Ответ отправлен', 'success');
                    openSupportTicket(currentSupportTicketId);
                } else {
                    showToast((data && data.error) ? data.error : 'Ошибка отправки', 'error');
                }
            })
            .catch(function () {
                showToast('Ошибка соединения', 'error');
            })
            .finally(function () {
                if (btn) btn.disabled = false;
            });
    }

    function supportSetStatus(status) {
        if (!currentSupportTicketId) return;

        apiPost('/api/support/tickets/' + currentSupportTicketId + '/close', { status: status })
            .then(function (data) {
                if (data && data.success) {
                    showToast(status === 'closed' ? 'Обращение закрыто' : 'Обращение отклонено', 'success');
                    openSupportTicket(currentSupportTicketId);
                } else {
                    showToast((data && data.error) ? data.error : 'Ошибка', 'error');
                }
            })
            .catch(function () {
                showToast('Ошибка соединения', 'error');
            });
    }

    function supportDuplicate() {
        if (!currentSupportTicketId) return;
        const input = document.getElementById('adminSupportDuplicateOfInput');
        if (!input || !input.value) return;

        const targetId = parseInt(input.value);
        if (!targetId || targetId === currentSupportTicketId) {
            showToast('Укажите корректный ID исходного обращения', 'error');
            return;
        }

        apiPost('/api/support/tickets/' + currentSupportTicketId + '/duplicate', {
            duplicate_of: targetId,
        })
            .then(function (data) {
                if (data && data.success) {
                    input.value = '';
                    showToast('Помечено как дубликат', 'success');
                    openSupportTicket(currentSupportTicketId);
                } else {
                    showToast((data && data.error) ? data.error : 'Ошибка', 'error');
                }
            })
            .catch(function () {
                showToast('Ошибка соединения', 'error');
            });
    }

    // ----------------------------------------------------------------
    // Вспомогательные
    // ----------------------------------------------------------------
    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        var div = document.createElement('div');
        div.appendChild(document.createTextNode(str));
        return div.innerHTML;
    }

    function formatDate(dateStr) {
        if (!dateStr) return '';
        try {
            var d = new Date(dateStr);
            return d.toISOString().slice(0, 10);
        } catch (e) {
            return dateStr;
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
