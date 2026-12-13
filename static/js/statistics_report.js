/**
 * Класс для отображения статистики пользователя с графиком занятий
 * Показывает модальное окно с вертикальными столбиками
 */
class StatisticsReport {
    constructor(activityHistory, options = {}) {
        this.history = activityHistory;
        this.modal = null;
        this.container = null;
        this.groupBy = options.groupBy || 'days'; // days, weeks, months
        this.selectedUserId = options.userId || null;
        this._activityUsers = [];
        this._userDropdownOpen = false;
        this.selectedLanguage = 'all';
        this._telegramSendBusy = false;
        this._lastStats = null;
        this._lastRange = null;
        this._groups = [];
        this._selfId = null;
        this._selectedGroupId = null;
        this._users = [];
        this._showTime = true;
        this._showMoney = true;
        this._showSymbols = true;
        this._showErrors = true;
        this._showAudio = true;
    }

    getToken() {
        try {
            if (typeof window !== 'undefined' && window && window.UM && window.UM.token) {
                return window.UM.token;
            }
        } catch (e) {
        }
        try {
            const t = localStorage.getItem('token');
            if (t) return t;
        } catch (e) {
        }
        try {
            const t = localStorage.getItem('jwt_token');
            if (t) return t;
        } catch (e) {
        }
        return null;
    }

    async sendTelegramSelfReportFromActivity() {
        if (this._telegramSendBusy) return;
        const token = this.getToken();
        if (!token) {
            alert('Не найден токен');
            return;
        }

        // Синхронизируем пользователя с панелью отборов перед отправкой.
        if (this._filterPanel) {
            try {
                const uid = this._filterPanel.getSelectedUserId();
                this.selectedUserId = (uid != null) ? Number(uid) : null;
            } catch (e) {
            }
        }
        const userId = Number(this.selectedUserId) || null;
        const userLabel = (userId != null) ? this._findUserLabel(userId) : '';

        const stats = Array.isArray(this._lastStats) ? this._lastStats : [];
        const range = this._lastRange || {};
        const title = 'Отчет об активности';
        const startLabel = range.start ? String(range.start) : '';
        const endLabel = range.end ? String(range.end) : '';
        const langLabel = String(this.selectedLanguage || 'all').trim().toLowerCase() === 'all'
            ? 'все языки'
            : String(this.selectedLanguage || '').trim().toLowerCase();

        if (!stats.length) {
            alert('Нет данных для отправки');
            return;
        }

        let sumPerfect = 0;
        let sumCorrected = 0;
        let sumAudio = 0;
        let sumTimeMs = 0;
        for (const s of stats) {
            sumPerfect += Number(s && s.perfect) || 0;
            sumCorrected += Number(s && s.corrected) || 0;
            sumAudio += Number(s && s.audio) || 0;
            sumTimeMs += Number(s && s.lead_time) || 0;
        }
        const timeLabel = sumTimeMs > 0 ? this.formatDurationHhMmSs(sumTimeMs) : '00:00:00';

        const text = [
            `<b>${title}</b>`,
            startLabel && endLabel ? `${startLabel} — ${endLabel}` : '',
            userLabel ? `Пользователь: ${userLabel}` : '',
            `Язык: ${langLabel}`,
            '',
            `⭐ Perfect: ${sumPerfect}`,
            `⭐½ Corrected: ${sumCorrected}`,
            `🎤 Audio: ${sumAudio}`,
            `⏱ Время: ${timeLabel}`,
        ].filter(Boolean).join('\n');

        const btn = document.getElementById('sendActivityTelegramBtn');
        this._telegramSendBusy = true;
        try {
            if (btn) {
                btn.disabled = true;
                btn.style.opacity = '0.6';
                btn.style.cursor = 'not-allowed';
            }
        } catch (e) {}

        try {
            const res = await fetch('/api/statistics/telegram/send_self', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ text })
            });
            const js = await res.json().catch(() => null);
            if (!(res && res.ok && js && js.success)) {
                const err = js && js.error ? String(js.error) : 'send_failed';
                if (err === 'telegram_not_linked') {
                    alert('Telegram не подключен (нужно привязать чат)');
                } else {
                    alert('Не удалось отправить отчет');
                }
                return;
            }
            alert('Отчет отправлен');
        } catch (e) {
            alert('Не удалось отправить отчет');
        } finally {
            this._telegramSendBusy = false;
            try {
                if (btn) {
                    btn.disabled = false;
                    btn.style.opacity = '';
                    btn.style.cursor = '';
                }
            } catch (e) {}
        }
    }

    getLanguageData() {
        try {
            if (window.LanguageManager && typeof window.LanguageManager.getLanguageData === 'function') {
                return window.LanguageManager.getLanguageData() || {};
            }
        } catch (e) {
        }
        try {
            return (window.LANGUAGE_DATA && typeof window.LANGUAGE_DATA === 'object') ? window.LANGUAGE_DATA : {};
        } catch (e) {
        }
        return {};
    }

    formatIsoLocal(d) {
        try {
            const dt = (d instanceof Date) ? d : new Date(d);
            if (Number.isNaN(dt.getTime())) return '';
            const y = dt.getFullYear();
            const m = String(dt.getMonth() + 1).padStart(2, '0');
            const day = String(dt.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        } catch (e) {
            return '';
        }
    }

    formatDurationHMS(ms) {
        let v = 0;
        try {
            v = Number(ms || 0);
        } catch (e) {
            v = 0;
        }
        if (!Number.isFinite(v) || v <= 0) return '00:00:00';
        const totalSec = Math.max(0, Math.floor(v / 1000));
        const h = Math.floor(totalSec / 3600);
        const m = Math.floor((totalSec % 3600) / 60);
        const s = totalSec % 60;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    formatDateForInput(dt) {
        try {
            const d = (dt instanceof Date) ? dt : new Date(dt);
            if (Number.isNaN(d.getTime())) return '';
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        } catch (e) {
            return '';
        }
    }

    async ensureHistoryLoaded() {
        try {
            if (!this.history) return;
            if (this.history._allHistoryCache && typeof this.history._allHistoryCache === 'object') return;
            if (typeof this.history.loadAllHistory === 'function') {
                const all = await this.history.loadAllHistory();
                if (all && typeof all === 'object') {
                    this.history._allHistoryCache = all;
                }
            }
        } catch (e) {
        }
    }

    /**
     * Создать модальное окно для статистики
     */
    createModal() {
        // Проверяем, существует ли уже модальное окно
        let modal = document.getElementById('statistics-modal');
        if (modal) {
            this.modal = modal;
            this._modal = modal;
            // При повторном открытии модалка уже существует, но инстанция может быть
            // новой (StatisticsReport.open создаёт новый объект). Пере-привязываем ссылки
            // на DOM-элементы, чтобы _refreshResultRow/_fillResultLanguage работали.
            this._resultLabel = modal.querySelector('.dictation-report-result-label');
            this._langSelect = document.getElementById('activityLanguageSelect');
            this._filterContainer = document.getElementById('activityUserPicker');
            return;
        }

        // Создаем модальное окно
        modal = document.createElement('div');
        modal.id = 'statistics-modal';
        modal.className = 'modal dictation-report-modal';
        modal.style.display = 'none';
        modal.style.cssText = `
            position: fixed; left: 0; top: 0; width: 100%; height: 100%;
            align-items: flex-start; justify-content: center;
            background-color: var(--overlay, rgba(0, 0, 0, 0.5)); backdrop-filter: blur(4px);
            overflow: hidden; z-index: 10150; padding-top: 20px;
        `;

        const content = document.createElement('div');
        content.className = 'modal-content statistics-modal-content';
        content.style.cssText = `
            max-width: 95vw; width: 1400px; margin: 0 auto;
            display: flex; flex-direction: column;
            max-height: calc(100vh - 20px - var(--sw-status-bar-height, 0px) - 5mm);
        `;

        // Строка 1: название + период (слева) и крестик (справа)
        const header = document.createElement('div');
        header.className = 'dictation-report-header';

        const headerLeft = document.createElement('div');
        headerLeft.className = 'dictation-report-header-left';

        const title = document.createElement('div');
        title.className = 'reports-modal-title';
        title.textContent = 'Отчет об активности';

        const dateRange = document.createElement('div');
        dateRange.className = 'dictation-report-date-range';

        const dateFromInput = document.createElement('input');
        dateFromInput.type = 'date';
        dateFromInput.id = 'startDate';

        const dateSep = document.createElement('span');
        dateSep.textContent = '—';
        dateSep.style.cssText = 'font-size: 14px; font-weight: 600; color: var(--text-secondary, rgba(31, 41, 51, 0.7));';

        const dateToInput = document.createElement('input');
        dateToInput.type = 'date';
        dateToInput.id = 'endDate';

        dateRange.appendChild(dateFromInput);
        dateRange.appendChild(dateSep);
        dateRange.appendChild(dateToInput);

        headerLeft.appendChild(title);
        headerLeft.appendChild(dateRange);

        const closeBtn = document.createElement('button');
        closeBtn.className = 'close-statistics-btn';
        closeBtn.id = 'closeStatisticsBtn';
        closeBtn.type = 'button';
        closeBtn.title = 'Закрыть';
        const closeIcon = document.createElement('i');
        closeIcon.setAttribute('data-lucide', 'x');
        closeBtn.appendChild(closeIcon);
        closeBtn.addEventListener('click', () => this.hide());

        header.appendChild(headerLeft);
        header.appendChild(closeBtn);

        // Строка 2: панель отборов
        const filterContainer = document.createElement('div');
        filterContainer.id = 'activityUserPicker';
        filterContainer.style.cssText = 'flex: 0 0 auto;';

        // Строка 3: результат отбора + язык (слева)
        const resultRow = document.createElement('div');
        resultRow.className = 'dictation-report-result-row';

        const resultLabel = document.createElement('div');
        resultLabel.className = 'dictation-report-result-label';

        const langWrap = document.createElement('div');
        langWrap.className = 'dictation-report-selects dictation-report-lang-wrap';
        const langSel = document.createElement('select');
        langSel.id = 'activityLanguageSelect';
        langSel.className = 'dictation-report-select';
        langSel.title = 'Язык';
        langWrap.appendChild(langSel);
        langSel.addEventListener('change', () => {
            this.selectedLanguage = langSel.value || 'all';
            this.updateStatistics();
        });

        resultRow.appendChild(resultLabel);
        resultRow.appendChild(langWrap);

        // Строка 4: слева флаги + группировка, справа telegram + обновить
        const optionsRow = document.createElement('div');
        optionsRow.className = 'dictation-report-options-row';

        const colOptions = document.createElement('div');
        colOptions.className = 'dictation-report-column-options';

        const flagsContainer = document.createElement('div');
        flagsContainer.id = 'activityFlagOptions';
        flagsContainer.style.cssText = 'display:flex; flex-wrap: wrap; align-items:center; gap: 12px;';

        const groupBySelect = document.createElement('select');
        groupBySelect.id = 'groupBySelect';
        groupBySelect.className = 'group-select';
        groupBySelect.innerHTML = `
            <option value="days">По дням</option>
            <option value="weeks">По неделям</option>
            <option value="months">По месяцам</option>
        `;
        groupBySelect.value = this.groupBy;

        // Группировка (по дням/неделям/месяцам) — в начале строки, слева от флагов.
        colOptions.appendChild(groupBySelect);
        colOptions.appendChild(flagsContainer);

        const rightOptions = document.createElement('div');
        rightOptions.className = 'dictation-report-options-right';

        const telegramBtn = document.createElement('button');
        telegramBtn.id = 'sendActivityTelegramBtn';
        telegramBtn.className = 'action-btn';
        telegramBtn.title = 'Отправить в Telegram';
        telegramBtn.type = 'button';
        telegramBtn.style.cssText = 'display:flex; align-items:center; justify-content:center; padding-left: 10px; padding-right: 10px;';
        const sendIcon = document.createElement('i');
        sendIcon.setAttribute('data-lucide', 'send');
        sendIcon.style.cssText = 'width: 18px; height: 18px;';
        telegramBtn.appendChild(sendIcon);
        telegramBtn.addEventListener('click', () => this.sendTelegramSelfReportFromActivity());

        const refreshBtn = document.createElement('button');
        refreshBtn.id = 'updateStatisticsBtn';
        refreshBtn.className = 'action-btn';
        refreshBtn.title = 'Обновить';
        refreshBtn.type = 'button';
        refreshBtn.style.cssText = 'display:flex; align-items:center; justify-content:center; padding-left: 10px; padding-right: 10px;';
        const refreshIcon = document.createElement('i');
        refreshIcon.setAttribute('data-lucide', 'rotate-cw');
        refreshIcon.style.cssText = 'width: 18px; height: 18px;';
        refreshBtn.appendChild(refreshIcon);
        refreshBtn.addEventListener('click', () => this.updateStatistics());

        rightOptions.appendChild(telegramBtn);
        rightOptions.appendChild(refreshBtn);

        optionsRow.appendChild(colOptions);
        optionsRow.appendChild(rightOptions);

        // Тело с графиком
        const chart = document.createElement('div');
        chart.id = 'statisticsChart';
        chart.className = 'statistics-chart';
        chart.style.cssText = 'flex: 1 1 auto; min-height: 0; overflow-y: auto; margin-bottom: 0; padding-top: 8px;';

        content.appendChild(header);
        content.appendChild(filterContainer);
        content.appendChild(resultRow);
        content.appendChild(optionsRow);
        content.appendChild(chart);
        modal.appendChild(content);
        document.body.appendChild(modal);

        this.modal = modal;
        this._modal = modal;
        this._resultLabel = resultLabel;
        this._langSelect = langSel;
        this._filterContainer = filterContainer;

        // Инициализируем иконки
        if (typeof lucide !== 'undefined') {
            lucide.createIcons({ root: content });
        }

        // Закрытие по клику вне модального окна
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                this.hide();
            }
        });

        // Устанавливаем даты по умолчанию (последние 30 дней)
        const endDate = new Date();
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - 30);

        dateFromInput.value = this.formatDateForInput(startDate);
        dateToInput.value = this.formatDateForInput(endDate);

        // Защита от «нереальных» дат: ограничиваем диапазон выбора.
        if (window.DateRangeUtils) {
            DateRangeUtils.applyLimits(dateFromInput);
            DateRangeUtils.applyLimits(dateToInput);
        }

        try {
            this._renderFlagOptions();
        } catch (e) {
        }

        try {
            groupBySelect.addEventListener('change', () => {
                this.groupBy = groupBySelect.value;
                this.updateStatistics();
            });
        } catch (e) {
        }
        try {
            dateFromInput.addEventListener('change', () => this.updateStatistics());
            dateToInput.addEventListener('change', () => this.updateStatistics());
        } catch (e) {
        }
    }

    avatarUrlForUser(userId) {
        try {
            const id = encodeURIComponent(String(userId));
            return `/user/api/avatar?user_id=${id}&size=small`;
        } catch (e) {
            return '/static/icons/default-avatar-small.svg';
        }
    }

    async ensureGroupsLoaded() {
        if (this._groups.length > 0) return;
        const token = this.getToken();
        if (!token) return;
        try {
            const res = await fetch('/api/statistics/dictation-report/groups', {
                method: 'GET',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const js = await res.json().catch(() => null);
            if (js && js.success && Array.isArray(js.groups)) {
                this._groups = js.groups;
                this._selfId = js.self_id || null;
                // Первая группа — персональная группа самого пользователя.
                if (this._groups.length > 0 && this._selectedGroupId == null) {
                    this._selectedGroupId = String(this._groups[0].id ?? 'self');
                }
            }
        } catch (e) {
            console.warn('[StatisticsReport] Failed to load groups for activity report', e);
        }
    }

    _findGroupById(id) {
        return this._groups.find(g => String(g.id ?? 'self') === String(id)) || null;
    }

    _findUserLabel(userId) {
        const id = Number(userId);
        for (const g of this._groups || []) {
            const users = (g && Array.isArray(g.users)) ? g.users : [];
            const u = users.find(x => Number(x && x.id) === id);
            if (u) return String(u.username || `User #${id}`);
        }
        return (Number.isFinite(id)) ? `User #${id}` : '';
    }

    _renderSelects(container) {
        container.innerHTML = '';
        const groupSel = document.createElement('select');
        groupSel.className = 'group-select';
        groupSel.title = 'Группа';

        const userSel = document.createElement('select');
        userSel.className = 'group-select';
        userSel.title = 'Пользователь';

        const fillGroupSelect = () => {
            groupSel.innerHTML = '';
            for (const g of this._groups) {
                const opt = document.createElement('option');
                opt.value = String(g.id ?? 'self');
                opt.textContent = g.title || 'Без названия';
                groupSel.appendChild(opt);
            }
            groupSel.value = String(this._selectedGroupId);
        };

        const fillUserSelect = () => {
            const group = this._findGroupById(this._selectedGroupId);
            const users = (group && Array.isArray(group.users)) ? group.users : [];
            this._users = users;
            userSel.innerHTML = '';
            for (const u of users) {
                const opt = document.createElement('option');
                opt.value = String(u.id);
                opt.textContent = u.username || `User #${u.id}`;
                userSel.appendChild(opt);
            }
            if (users.length > 0) {
                if (this.selectedUserId == null || !users.some(u => String(u.id) === String(this.selectedUserId))) {
                    this.selectedUserId = users[0].id;
                }
                userSel.value = String(this.selectedUserId);
            } else {
                this.selectedUserId = null;
            }
        };

        groupSel.addEventListener('change', () => {
            this._selectedGroupId = groupSel.value;
            this.selectedUserId = null;
            fillUserSelect();
            this.updateStatistics();
        });

        userSel.addEventListener('change', () => {
            this.selectedUserId = userSel.value ? Number(userSel.value) : null;
            this.updateStatistics();
        });

        fillGroupSelect();
        fillUserSelect();

        container.appendChild(groupSel);
        container.appendChild(userSel);
    }

    async _mountFilterPanel(container) {
        if (!container || typeof ReportFilterPanel === 'undefined') return;
        if (this._filterPanel) {
            this._filterPanel.render();
            this._refreshResultRow();
            return;
        }
        this._filterPanel = new ReportFilterPanel({
            container,
            withLanguage: false,
            onChange: ({ userId }) => {
                this.selectedUserId = (userId != null) ? Number(userId) : null;
                this.selectedLanguage = 'all';
                this._refreshResultRow();
                this.updateStatistics();
            }
        });
        await this._filterPanel.init({
            userId: this.selectedUserId,
            groupId: this._selectedGroupId,
        });
        this.selectedUserId = (this._filterPanel.getSelectedUserId() != null)
            ? Number(this._filterPanel.getSelectedUserId())
            : null;
        this._refreshResultRow();
    }

    _refreshResultRow() {
        if (!this._resultLabel) return;
        const u = this._filterPanel ? this._filterPanel.getSelectedUser() : null;
        if (!u) {
            this._resultLabel.innerHTML = '';
            this._fillResultLanguage();
            return;
        }
        const email = u.email ? this.escapeHtml(u.email) : '';
        const name = u.username ? this.escapeHtml(u.username) : '';
        if (email && name) {
            this._resultLabel.innerHTML = `${email} (<strong>${name}</strong>)`;
        } else if (name) {
            this._resultLabel.innerHTML = `<strong>${name}</strong>`;
        } else if (email) {
            this._resultLabel.innerHTML = email;
        } else {
            this._resultLabel.innerHTML = '';
        }
        this._fillResultLanguage();
    }

    async _fillResultLanguage() {
        const sel = this._langSelect;
        if (!sel) return;
        sel.innerHTML = '';
        const allOpt = document.createElement('option');
        allOpt.value = 'all';
        allOpt.textContent = 'Все языки';
        sel.appendChild(allOpt);

        const uid = this.selectedUserId;
        if (uid == null) {
            sel.value = 'all';
            this.selectedLanguage = 'all';
            return;
        }
        const token = this.getToken();
        if (!token) return;
        try {
            const res = await fetch(`/api/statistics/dictation-report/languages?user_id=${encodeURIComponent(uid)}`, {
                method: 'GET',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const js = await res.json().catch(() => null);
            if (js && js.success && Array.isArray(js.languages)) {
                for (const l of js.languages) {
                    const opt = document.createElement('option');
                    opt.value = l.code || '';
                    opt.textContent = l.label || (l.code || '').toUpperCase();
                    sel.appendChild(opt);
                }
            }
        } catch (e) {
            console.warn('[StatisticsReport] Failed to load languages', e);
        }
        const codes = Array.from(sel.options).map(o => o.value);
        const current = String(this.selectedLanguage || 'all').trim().toLowerCase() || 'all';
        sel.value = codes.includes(current) ? current : 'all';
        this.selectedLanguage = sel.value;
    }

    _renderFlagOptions() {
        const container = document.getElementById('activityFlagOptions');
        if (!container) return;
        container.innerHTML = '';

        const make = (id, iconName, label, checked, color) => {
            const labelEl = document.createElement('label');
            labelEl.className = 'col-option';
            labelEl.style.cssText = 'display:flex; align-items:center; gap: 6px; cursor: pointer; font-size: 14px; white-space: nowrap;';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = checked;
            const swatch = document.createElement('span');
            swatch.style.cssText = `display:inline-block; width: 16px; height: 10px; border-radius: 4px; background: ${color}; flex: 0 0 auto;`;
            const icon = document.createElement('i');
            icon.setAttribute('data-lucide', iconName);
            icon.style.cssText = 'width: 16px; height: 16px;';
            labelEl.appendChild(cb);
            labelEl.appendChild(swatch);
            labelEl.appendChild(icon);
            labelEl.appendChild(document.createTextNode(label));
            cb.addEventListener('change', () => {
                if (id === 'time') this._showTime = cb.checked;
                if (id === 'money') this._showMoney = cb.checked;
                if (id === 'symbols') this._showSymbols = cb.checked;
                if (id === 'errors') this._showErrors = cb.checked;
                if (id === 'audio') this._showAudio = cb.checked;
                this.renderChart(this._lastStats || []);
            });
            return labelEl;
        };

        container.appendChild(make('time', 'clock', 'Время', this._showTime, 'var(--color-button-yellow, rgb(252, 235, 163))'));
        container.appendChild(make('money', 'dollar-sign', 'Деньги', this._showMoney, 'var(--color-button-pink, #f5c0ca)'));
        container.appendChild(make('symbols', 'type', 'Набранные символы', this._showSymbols, 'var(--color-button-mint, #aae7e4)'));
        container.appendChild(make('errors', 'bug', 'Ошибки', this._showErrors, 'var(--color-button-gray, #eeede8)'));
        container.appendChild(make('audio', 'mic', 'Аудио', this._showAudio, 'var(--color-button-purple, #c8c9fb)'));

        if (typeof lucide !== 'undefined') {
            lucide.createIcons({ root: container });
        }
    }

    dateToId(dateObj) {
        const d = (dateObj instanceof Date) ? dateObj : new Date(dateObj);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}${m}${day}`;
    }

    fillMissingDays(stats, startDate, endDate) {
        try {
            const empty = () => ({ date: '', perfect: 0, corrected: 0, audio: 0, lead_time: 0, money: 0, mistakes: 0, symbols: 0 });
            const map = new Map();
            for (const s of stats || []) {
                if (!s || !s.date) continue;
                const e = empty();
                e.date = String(s.date);
                e.perfect = Number(s.perfect) || 0;
                e.corrected = Number(s.corrected) || 0;
                e.audio = Number(s.audio) || 0;
                e.lead_time = Number(s.lead_time) || 0;
                e.money = Number(s.money) || 0;
                e.mistakes = Number(s.mistakes) || 0;
                e.symbols = Number(s.symbols) || 0;
                map.set(String(s.date), e);
            }

            const out = [];
            const cur = new Date(startDate);
            const last = new Date(endDate);
            cur.setHours(0, 0, 0, 0);
            last.setHours(0, 0, 0, 0);
            while (cur.getTime() <= last.getTime()) {
                const id = this.dateToId(cur);
                const row = map.get(id);
                if (row) {
                    out.push(row);
                } else {
                    const e = empty();
                    e.date = id;
                    out.push(e);
                }
                cur.setDate(cur.getDate() + 1);
            }
            return out;
        } catch (e) {
            return stats || [];
        }
    }

    escapeHtml(v) {
        const s = String(v || '');
        return s
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#39;');
    }

    formatDateForInput(date) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    /**
     * Форматировать дату для отображения
     */
    formatDate(dateString) {
        if (this.groupBy === 'days') {
            // YYYYMMDD -> DD.MM.YYYY
            const year = dateString.substring(0, 4);
            const month = dateString.substring(4, 6);
            const day = dateString.substring(6, 8);
            return `${day}.${month}.${year}`;
        } else if (this.groupBy === 'weeks') {
            return dateString;
        } else if (this.groupBy === 'months') {
            // YYYYMM -> MM.YYYY
            const year = dateString.substring(0, 4);
            const month = dateString.substring(4, 6);
            return `${month}.${year}`;
        }
        return dateString;
    }

    /**
     * Показать модальное окно
     */
    async show() {
        if (!this.modal) {
            this.createModal();
        }

        this.modal.style.display = 'flex';
        try {
            await this.ensureHistoryLoaded();
        } catch (e) {
        }
        try {
            await this.ensureGroupsLoaded();
            const picker = document.getElementById('activityUserPicker');
            if (picker) {
                await this._mountFilterPanel(picker);
            }
        } catch (e) {
        }
        await this.updateStatistics();
    }

    /**
     * Скрыть модальное окно
     */
    hide() {
        if (this.modal) {
            this.modal.style.display = 'none';
        }
    }

    /**
     * Обновить статистику
     */
    async updateStatistics() {
        const startDateInput = document.getElementById('startDate');
        const endDateInput = document.getElementById('endDate');
        const groupBySelect = document.getElementById('groupBySelect');

        if (!startDateInput || !endDateInput || !groupBySelect) return;

        // Защита от «нереальных» дат: нормализуем диапазон перед расчётом.
        if (window.DateRangeUtils) {
            DateRangeUtils.normalizeRange(startDateInput, endDateInput);
        }

        const chartContainer = document.getElementById('statisticsChart');
        if (chartContainer) {
            chartContainer.innerHTML = '<p class="no-data">Формируем отчет…</p>';
        }

        const startDate = new Date(startDateInput.value);
        const endDate = new Date(endDateInput.value);
        this.groupBy = groupBySelect.value;

        // Всегда синхронизируем выбранного пользователя с панелью отборов,
        // чтобы при смене периода + «Обновить» запрос уходил по человеку из фильтра,
        // а не по владельцу отчёта.
        if (this._filterPanel) {
            try {
                const uid = this._filterPanel.getSelectedUserId();
                this.selectedUserId = (uid != null) ? Number(uid) : null;
            } catch (e) {
            }
        }

        // Получаем статистику за период
        let stats = [];
        try {
            await this.ensureHistoryLoaded();
        } catch (e) {
        }

        try {
            if (this.history && typeof this.history.getStatisticsByPeriod === 'function') {
                stats = await this.history.getStatisticsByPeriod(startDate, endDate, this.groupBy, this.selectedUserId, this.selectedLanguage);
            }
        } catch (e) {
            stats = [];
        }

        if (this.groupBy === 'days') {
            stats = this.fillMissingDays(stats, startDate, endDate);
        }

        try {
            this._lastStats = Array.isArray(stats) ? stats : [];
            this._lastRange = {
                start: (startDateInput && startDateInput.value) ? String(startDateInput.value) : null,
                end: (endDateInput && endDateInput.value) ? String(endDateInput.value) : null,
            };
        } catch (e) {
        }

        // Рисуем график
        this.renderChart(stats);
    }

    /**
     * Нарисовать график
     */
    renderChart(stats) {
        const chartContainer = document.getElementById('statisticsChart');
        if (!chartContainer) return;

        if (!stats || stats.length === 0) {
            chartContainer.innerHTML = '<p class="no-data">Нет данных за выбранный период</p>';
            return;
        }

        const orderedStats = Array.isArray(stats) ? [...stats].reverse() : [];

        // У каждого измерения своя шкала и свой максимум.
        // Время приводим к секундам, деньги/символы/ошибки/аудио считаем в их собственных единицах.
        let maxTimeSec = 0;
        let maxMoney = 0;
        let maxSymbols = 0;
        let maxMistakes = 0;
        let maxAudio = 0;
        for (const s of orderedStats) {
            const leadSec = Math.floor((Number(s.lead_time) || 0) / 1000);
            const money = Number(s.money) || 0;
            const symbols = Number(s.symbols) || 0;
            const mistakes = Number(s.mistakes) || 0;
            const audio = Number(s.audio) || 0;
            if (this._showTime && leadSec > maxTimeSec) maxTimeSec = leadSec;
            if (this._showMoney && money > maxMoney) maxMoney = money;
            if (this._showSymbols && symbols > maxSymbols) maxSymbols = symbols;
            if (this._showErrors && mistakes > maxMistakes) maxMistakes = mistakes;
            if (this._showAudio && audio > maxAudio) maxAudio = audio;
        }

        let html = '<div class="chart-container">';

        orderedStats.forEach(stat => {
            const perfect = Number(stat.perfect) || 0;
            const corrected = Number(stat.corrected) || 0;
            const audio = Number(stat.audio) || 0;
            const lead = Number(stat.lead_time) || 0;
            const leadSec = Math.floor(lead / 1000);
            const money = Number(stat.money) || 0;
            const symbols = Number(stat.symbols) || 0;
            const mistakes = Number(stat.mistakes) || 0;

            const scaleTime = (valueSec) => maxTimeSec > 0 ? (valueSec / maxTimeSec) * 100 : 0;
            const scaleMoney = (value) => maxMoney > 0 ? (value / maxMoney) * 100 : 0;
            const scaleSymbols = (value) => maxSymbols > 0 ? (value / maxSymbols) * 100 : 0;
            const scaleMistakes = (value) => maxMistakes > 0 ? (value / maxMistakes) * 100 : 0;
            const scaleAudio = (value) => maxAudio > 0 ? (value / maxAudio) * 100 : 0;

            const dow = (this.groupBy === 'days') ? this.getWeekdayShort(stat.date) : '';
            const dowStyle = (this.groupBy === 'days') ? this.getWeekdayBadgeStyle(stat.date) : '';

            // Пропорциональное разделение набранных символов по типам достижений.
            const achievementsTotal = perfect + corrected + audio;
            const mintSymbols = achievementsTotal > 0 ? Math.round(symbols * perfect / achievementsTotal) : 0;
            const greenSymbols = achievementsTotal > 0 ? Math.round(symbols * corrected / achievementsTotal) : 0;
            const orangeSymbols = achievementsTotal > 0 ? Math.max(0, symbols - mintSymbols - greenSymbols) : 0;

            const timeLabel = lead > 0 ? this.formatDurationHhMmSs(lead) : '';

            const rows = [];
            if (this._showTime) {
                rows.push(`
                    <div class="bar-container">
                        ${lead > 0 ? `<div class="bar time-bar" style="width: ${scaleTime(leadSec)}%" title="Время: ${timeLabel}"></div>` : ''}
                        <span class="bar-label">${timeLabel || '—'}</span>
                    </div>
                `);
            }
            if (this._showMoney) {
                rows.push(`
                    <div class="bar-container">
                        ${money > 0 ? `<div class="bar money-bar" style="width: ${scaleMoney(money)}%" title="Деньги: ${money}"></div>` : ''}
                        <span class="bar-label">${money || '—'}</span>
                    </div>
                `);
            }
            if (this._showSymbols) {
                rows.push(`
                    <div class="bar-container bar-symbols">
                        <div class="bar-segments" style="flex: 1 1 auto; height: 10px;">
                            ${mintSymbols > 0 ? `<div class="bar-symbol mint-symbol" style="width: ${scaleSymbols(mintSymbols)}%" title="Символы (Perfect): ${mintSymbols}"></div>` : ''}
                            ${greenSymbols > 0 ? `<div class="bar-symbol green-symbol" style="width: ${scaleSymbols(greenSymbols)}%" title="Символы (Corrected): ${greenSymbols}"></div>` : ''}
                            ${orangeSymbols > 0 ? `<div class="bar-symbol orange-symbol" style="width: ${scaleSymbols(orangeSymbols)}%" title="Символы (Audio): ${orangeSymbols}"></div>` : ''}
                        </div>
                        <span class="bar-label">${symbols || '—'}</span>
                    </div>
                `);
            }
            if (this._showErrors) {
                rows.push(`
                    <div class="bar-container">
                        ${mistakes > 0 ? `<div class="bar mistakes-bar" style="width: ${scaleMistakes(mistakes)}%" title="Ошибки: ${mistakes}"></div>` : ''}
                        <span class="bar-label">${mistakes || '—'}</span>
                    </div>
                `);
            }
            if (this._showAudio) {
                rows.push(`
                    <div class="bar-container">
                        ${audio > 0 ? `<div class="bar audio-bar" style="width: ${scaleAudio(audio)}%" title="Аудио: ${audio}"></div>` : ''}
                        <span class="bar-label">${audio || '—'}</span>
                    </div>
                `);
            }

            html += `
                <div class="chart-row">
                    ${this.groupBy === 'days' ? `<div style="flex: 0 0 auto; width: 34px; border-radius: 10px; display:flex; align-items:center; justify-content:center; ${dowStyle}">${dow}</div>` : ''}
                    <div class="chart-date" style="text-align:left; min-width: 120px; padding-top: 0;">
                        <div style="font-size: 14px; font-weight: 500; line-height: 1.2;">${this.formatDate(stat.date)}</div>
                        ${this.groupBy === 'days' && lead > 0 && this._showTime ? `<div style="margin-top: 4px; font-size: 13px; font-weight: 500; color: var(--text-secondary, rgba(31,41,51,0.75)); line-height: 1.1;">${timeLabel}</div>` : ''}
                    </div>
                    <div class="chart-bars">
                        ${rows.join('') || '<span class="bar-label">—</span>'}
                    </div>
                </div>
            `;
        });

        html += '</div>';
        chartContainer.innerHTML = html;
    }

    formatDurationHhMmSs(ms) {
        try {
            const sec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
            const h = Math.floor(sec / 3600);
            const m = Math.floor((sec % 3600) / 60);
            const s = sec % 60;
            return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        } catch (e) {
            return '00:00:00';
        }
    }

    getWeekdayShort(dateId) {
        try {
            const s = String(dateId || '');
            if (!/^[0-9]{8}$/.test(s)) return '';
            const y = parseInt(s.substring(0, 4), 10);
            const m = parseInt(s.substring(4, 6), 10) - 1;
            const d = parseInt(s.substring(6, 8), 10);
            const dt = new Date(y, m, d);
            const jsDay = dt.getDay();
            const map = { 1: 'пн', 2: 'вт', 3: 'ср', 4: 'чт', 5: 'пт', 6: 'сб', 0: 'вс' };
            return map[jsDay] || '';
        } catch (e) {
            return '';
        }
    }

    getWeekdayBadgeStyle(dateId) {
        try {
            const s = String(dateId || '');
            if (!/^[0-9]{8}$/.test(s)) return 'background: var(--bg-hover, rgba(31,41,51,0.08)); color: var(--text-secondary, rgba(31,41,51,0.75)); font-weight: 400; font-size: 13px; line-height: 1; padding-top: 1px;';
            const y = parseInt(s.substring(0, 4), 10);
            const m = parseInt(s.substring(4, 6), 10) - 1;
            const d = parseInt(s.substring(6, 8), 10);
            const dt = new Date(y, m, d);
            const jsDay = dt.getDay();
            const isWeekend = (jsDay === 0 || jsDay === 6);
            if (isWeekend) {
                return 'background: rgba(255, 143, 171, 0.28); color: var(--text-error, rgba(127, 29, 29, 0.85)); font-weight: 400; font-size: 13px; line-height: 1; padding-top: 1px;';
            }
            const tone = (jsDay % 2 === 0)
                ? 'background: var(--bg-hover-panel, rgba(31,41,51,0.16)); color: var(--text-primary, rgba(31,41,51,0.85));'
                : 'background: var(--bg-subtle, rgba(31,41,51,0.10)); color: var(--text-primary, rgba(31,41,51,0.80));';
            return `${tone} font-weight: 400; font-size: 13px; line-height: 1; padding-top: 1px;`;
        } catch (e) {
            return 'background: var(--bg-hover, rgba(31,41,51,0.08)); color: var(--text-secondary, rgba(31,41,51,0.75)); font-weight: 400; font-size: 13px; line-height: 1; padding-top: 1px;';
        }
    }

    /**
     * Открыть статистику для текущего пользователя
     */
    static async open(activityHistory) {
        const report = new StatisticsReport(activityHistory);
        await report.show();
    }
}

class RatingReport {
    constructor(options = {}) {
        this.modal = null;
        // Период теперь всегда выбирается парой дат (селектор периода убран)
        this.selectedPeriod = 'custom';
        this.customStartDate = this.formatDateForInput(new Date());
        this.customEndDate = this.formatDateForInput(new Date());
        this.selectedLanguage = 'all';
        this.topLimit = 10;

        // Флаги параметров сравнения (порядок: время, деньги, символы; стрелки убраны)
        this.priorityOrder = ['time', 'money', 'symbols'];
        this.checkedParams = { time: true, money: false, symbols: false };
    }

    getLanguageData() {
        try {
            if (window.LanguageManager && typeof window.LanguageManager.getLanguageData === 'function') {
                return window.LanguageManager.getLanguageData() || {};
            }
        } catch (e) {
        }
        try {
            return (window.LANGUAGE_DATA && typeof window.LANGUAGE_DATA === 'object') ? window.LANGUAGE_DATA : {};
        } catch (e) {
        }
        return {};
    }

    getToken() {
        try {
            if (typeof window !== 'undefined' && window && window.UM && window.UM.token) {
                return window.UM.token;
            }
        } catch (e) {
        }
        try {
            const t = localStorage.getItem('token');
            if (t) return t;
        } catch (e) {
        }
        return null;
    }

    avatarUrlForUser(userId) {
        try {
            const id = encodeURIComponent(String(userId));
            return `/user/api/avatar?user_id=${id}&size=small`;
        } catch (e) {
            return '/static/icons/default-avatar-small.svg';
        }
    }

    formatDateForInput(dt) {
        try {
            const d = (dt instanceof Date) ? dt : new Date(dt);
            if (Number.isNaN(d.getTime())) return '';
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        } catch (e) {
            return '';
        }
    }


    validateAndNormalizeCustomRange() {
        const startInput = document.getElementById('ratingStartDate');
        const endInput = document.getElementById('ratingEndDate');
        if (!startInput || !endInput) return;

        // Защита от «нереальных» дат (например, 01.01.0001): ограничиваем
        // диапазон и не даём повесить страницу бесконечным циклом по дням.
        if (window.DateRangeUtils) {
            DateRangeUtils.applyLimits(startInput);
            DateRangeUtils.applyLimits(endInput);
            DateRangeUtils.normalizeRange(startInput, endInput);
        } else {
            const s = String(startInput.value || '');
            const e = String(endInput.value || '');
            if (!s || !e) return;
            const sd = new Date(s);
            const ed = new Date(e);
            if (Number.isNaN(sd.getTime()) || Number.isNaN(ed.getTime())) return;
            if (sd.getTime() > ed.getTime()) {
                endInput.value = s;
            } else if (ed.getTime() < sd.getTime()) {
                startInput.value = e;
            }
        }

        this.customStartDate = String(startInput.value || '');
        this.customEndDate = String(endInput.value || '');
    }

    // ====== Управление приоритетами ======

    _getParamLabel(key) {
        const labels = { time: 'Время', money: 'Деньги', symbols: 'Символы' };
        return labels[key] || key;
    }

    _getParamIcon(key) {
        const icons = { time: 'clock', money: 'coins', symbols: 'keyboard' };
        return icons[key] || 'circle';
    }

    _toggleParam(paramKey) {
        const checkedCount = Object.values(this.checkedParams).filter(Boolean).length;
        if (this.checkedParams[paramKey] && checkedCount <= 1) {
            return; // нельзя выключить последний
        }
        this.checkedParams[paramKey] = !this.checkedParams[paramKey];
        this._renderPriorityHeader();
        this.updateRating();
    }

    // ====== Рендер шапки с приоритетами ======

    _renderPriorityHeader() {
        const container = document.getElementById('ratingPriorityHeader');
        if (!container) return;

        const order = this.priorityOrder;

        const rowsHtml = order.map((key) => {
            const checked = this.checkedParams[key] ? 'checked' : '';
            const icon = this._getParamIcon(key);
            const label = this._getParamLabel(key);
            return `
                <div class="rating-priority-row" data-param="${key}">
                    <span class="rating-priority-checkbox">
                        <input type="checkbox" ${checked} data-param="${key}" class="rating-priority-checkbox-input">
                    </span>
                    <i data-lucide="${icon}" style="width: 16px; height: 16px; flex-shrink: 0;"></i>
                    <span class="rating-priority-label">${label}</span>
                </div>
            `;
        }).join('');

        container.innerHTML = `
            <div class="rating-priority-header-inner">
                <div class="rating-priority-rows">
                    ${rowsHtml}
                </div>
            </div>
        `;

        // Клик по строке-флагу переключает его (кроме клика по самому чекбоксу)
        const rows = container.querySelectorAll('.rating-priority-row');
        rows.forEach(row => {
            row.addEventListener('click', (e) => {
                if (e.target && e.target.type === 'checkbox') return;
                const param = row.dataset.param;
                if (param) this._toggleParam(param);
            });
        });

        const checkboxes = container.querySelectorAll('.rating-priority-checkbox-input');
        checkboxes.forEach(cb => {
            cb.addEventListener('change', (e) => {
                const param = e.target.dataset.param;
                if (param) this._toggleParam(param);
            });
        });

        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }
    }

    // ====== Сортировка рейтинга ======

    _sortRating(rating) {
        const order = this.priorityOrder;
        const checked = this.checkedParams;

        const activeParams = order.filter(key => checked[key]);

        if (activeParams.length === 0) {
            return [...rating].sort((a, b) => {
                const aVal = Number(a.money_dt_count || 0);
                const bVal = Number(b.money_dt_count || 0);
                if (bVal !== aVal) return bVal - aVal;
                return (Number(a.user_id) || 0) - (Number(b.user_id) || 0);
            });
        }

        return [...rating].sort((a, b) => {
            for (const key of activeParams) {
                let aVal, bVal;
                switch (key) {
                    case 'time':
                        aVal = Number(a.lead_time || 0);
                        bVal = Number(b.lead_time || 0);
                        break;
                    case 'money':
                        aVal = Number(a.money_dt_count || 0);
                        bVal = Number(b.money_dt_count || 0);
                        break;
                    case 'symbols':
                        aVal = Number(a.monenumber_of_characters || 0);
                        bVal = Number(b.monenumber_of_characters || 0);
                        break;
                    default:
                        aVal = 0;
                        bVal = 0;
                }
                if (bVal !== aVal) return bVal - aVal;
            }
            return (Number(a.user_id) || 0) - (Number(b.user_id) || 0);
        });
    }

    // ====== Форматирование ======

    formatDurationHhMmSs(ms) {
        try {
            const sec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
            const h = Math.floor(sec / 3600);
            const m = Math.floor((sec % 3600) / 60);
            const s = sec % 60;
            return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        } catch (e) {
            return '00:00:00';
        }
    }

    formatMoney(value) {
        const v = Number(value || 0);
        return v.toLocaleString('ru-RU');
    }

    formatSymbols(value) {
        const v = Number(value || 0);
        return v.toLocaleString('ru-RU');
    }

    // ====== Создание модального окна ======

    createModal() {
        let modal = document.getElementById('rating-modal');
        if (modal) {
            this.modal = modal;
            return;
        }

        modal = document.createElement('div');
        modal.id = 'rating-modal';
        modal.className = 'modal';
        modal.style.display = 'none';
        modal.style.position = 'fixed';
        modal.style.left = '0';
        modal.style.top = '0';
        modal.style.width = '100%';
        modal.style.height = '100%';
        modal.style.alignItems = 'center';
        modal.style.justifyContent = 'center';
        modal.style.backgroundColor = 'var(--overlay, rgba(0, 0, 0, 0.5))';
        modal.style.backdropFilter = 'blur(4px)';
        modal.style.overflow = 'hidden';
        modal.style.zIndex = '10150';

        modal.innerHTML = `
            <div class="modal-content statistics-modal-content">
                <div class="statistics-header" style="flex-direction: column; align-items: stretch;">
                    <div style="display:flex; align-items:center; gap: 10px; min-width: 0;">
                        <div style="display:flex; align-items:center; gap: 10px; min-width: 0; flex: 1 1 auto;">
                            <h2 style="margin: 0; white-space: nowrap;">Рейтинг</h2>
                            <div id="ratingLanguagePicker" style="position: relative; min-width: 210px;"></div>
                        </div>

                        <div style="display:flex; align-items:center; gap: 10px; flex-shrink: 0;">
                            <button class="close-statistics-btn" id="closeRatingBtn">
                                <i data-lucide="x"></i>
                            </button>
                        </div>
                    </div>

                    <div style="display:flex; align-items:center; gap: 10px; margin-top: 8px; flex-wrap: wrap; justify-content:flex-start;">
                        <div class="date-range-controls" style="display:flex; align-items:center; gap: 8px; flex-wrap: nowrap;">
                            <input type="date" id="ratingStartDate" class="date-input" style="width: 112px; padding-right: 18px;">
                            <span>—</span>
                            <input type="date" id="ratingEndDate" class="date-input" style="width: 112px; padding-right: 18px;">
                        </div>
                    </div>

                    <div style="display:flex; align-items:center; gap: 10px; margin-top: 8px; flex-wrap: wrap; justify-content:flex-start;">
                        <div style="display:flex; align-items:center; gap: 8px;">
                            <span style="opacity: 0.8; font-size: 13px;">выводить первых</span>
                            <input id="ratingTopLimit" type="number" min="1" max="50" step="1" value="10" class="date-input" style="width: 70px; padding-right: 12px;">
                        </div>

                        <div id="ratingTotalParticipants" style="opacity: 0.85; font-size: 13px;"></div>
                    </div>

                    <div style="display:flex; align-items:flex-end; gap: 10px; margin-top: 8px; flex-wrap: nowrap; justify-content:space-between;">
                        <!-- Флаги параметров: левый верхний угол таблицы, в одну строку -->
                        <div id="ratingPriorityHeader" class="rating-priority-header" style="margin-top: 0;"></div>

                        <!-- Кнопка "Обновить": правый верхний угол над таблицей -->
                        <button class="action-btn" id="refreshRatingBtn" title="Обновить" style="display:flex; align-items:center; justify-content:center; flex-shrink: 0; padding-left: 10px; padding-right: 10px;">
                            <i data-lucide="rotate-cw"></i>
                        </button>
                    </div>
                </div>

                <div class="statistics-chart" id="ratingList" style="overflow-y:auto;">
                </div>
            </div>
        `;

        try {
            const content = modal.querySelector('.modal-content');
            if (content) {
                content.style.zIndex = '10151';
                content.style.maxHeight = '90vh';
                content.style.height = '90vh';
                content.style.display = 'flex';
                content.style.flexDirection = 'column';
                content.style.overflow = 'hidden';
                content.style.boxSizing = 'border-box';
            }

            const list = modal.querySelector('#ratingList');
            if (list) {
                list.style.flex = '1 1 auto';
                list.style.minHeight = '0';
            }
        } catch (e) {
        }

        document.body.appendChild(modal);
        this.modal = modal;

        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }

        const closeBtn = document.getElementById('closeRatingBtn');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => this.hide());
        }

        const refreshBtn = document.getElementById('refreshRatingBtn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => this.updateRating());
        }

        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                this.hide();
            }
        });

        try {
            const wrap = document.getElementById('ratingLanguagePicker');
            if (wrap && typeof LanguageSelector !== 'undefined') {
                const raw = this.getLanguageData() || {};
                const dataWithAll = { all: { language_ru: 'Все языки', language_en: 'All languages' }, ...raw };
                const codes = ['all', ...Object.keys(raw || {}).map(k => String(k).toLowerCase()).filter(Boolean).sort()];
                new LanguageSelector({
                    container: wrap,
                    mode: 'report-selector',
                    languageData: dataWithAll,
                    nativeLanguage: 'all',
                    learningLanguages: codes,
                    currentLearning: String(this.selectedLanguage || 'all').trim().toLowerCase() || 'all',
                    onLanguageChange: ({ currentLearning }) => {
                        this.selectedLanguage = String(currentLearning || 'all').trim().toLowerCase() || 'all';
                        this.updateRating();
                    }
                });
            }
        } catch (e) {
        }

        try {
            const startInput = document.getElementById('ratingStartDate');
            const endInput = document.getElementById('ratingEndDate');
            const onDateChange = () => {
                this.validateAndNormalizeCustomRange();
                this.updateRating();
            };
            if (startInput) startInput.addEventListener('change', onDateChange);
            if (endInput) endInput.addEventListener('change', onDateChange);
        } catch (e) {
        }

        // Устанавливаем стартовые даты (по умолчанию — сегодня)
        try {
            const startInput = document.getElementById('ratingStartDate');
            const endInput = document.getElementById('ratingEndDate');
            if (startInput && endInput) {
                startInput.disabled = false;
                endInput.disabled = false;
                startInput.value = String(this.customStartDate || '');
                endInput.value = String(this.customEndDate || '');
                this.validateAndNormalizeCustomRange();
            }
        } catch (e) {
        }

        // Рендерим флаги параметров
        this._renderPriorityHeader();

        try {
            const topLimitInput = document.getElementById('ratingTopLimit');
            if (topLimitInput) {
                topLimitInput.value = String(this.topLimit);
                topLimitInput.addEventListener('change', () => {
                    const v = parseInt(String(topLimitInput.value || ''), 10);
                    if (!isNaN(v)) {
                        this.topLimit = Math.min(50, Math.max(1, v));
                        topLimitInput.value = String(this.topLimit);
                        this.updateRating();
                    }
                });
                topLimitInput.addEventListener('blur', () => {
                    const v = parseInt(String(topLimitInput.value || ''), 10);
                    if (isNaN(v) || v < 1) {
                        this.topLimit = 10;
                        topLimitInput.value = String(this.topLimit);
                        this.updateRating();
                        return;
                    }
                    this.topLimit = Math.min(50, Math.max(1, v));
                    topLimitInput.value = String(this.topLimit);
                });
            }
        } catch (e) {
        }
    }

    async show() {
        if (!this.modal) {
            this.createModal();
        }
        // Переоткрытие без перезагрузки: синхронизируем флаги с состоянием экземпляра,
        // чтобы чекбоксы в DOM всегда совпадали с this.checkedParams.
        this._renderPriorityHeader();
        this.modal.style.display = 'flex';
        await this.updateRating();
    }

    hide() {
        if (this.modal) {
            this.modal.style.display = 'none';
        }
    }

    formatDurationHhMmSs(ms) {
        try {
            const sec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
            const h = Math.floor(sec / 3600);
            const m = Math.floor((sec % 3600) / 60);
            const s = sec % 60;
            return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        } catch (e) {
            return '00:00:00';
        }
    }

    async updateRating() {
        const root = document.getElementById('ratingList');
        if (root) {
            root.innerHTML = '<p class="no-data">Формируем рейтинг…</p>';
        }

        const token = this.getToken();
        if (!token) {
            if (root) root.innerHTML = '<p class="no-data">Не найден токен</p>';
            return;
        }

        let rating = [];
        let totalUsers = null;
        try {
            const isCustom = String(this.selectedPeriod) === 'custom';
            const startInput = document.getElementById('ratingStartDate');
            const endInput = document.getElementById('ratingEndDate');
            let startDate = null;
            let endDate = null;
            let languageCode = null;

            languageCode = String(this.selectedLanguage || 'all');

            if (isCustom && startInput && endInput) {
                this.validateAndNormalizeCustomRange();
                startDate = String(startInput.value || '');
                endDate = String(endInput.value || '');
            }

            const res = await fetch('/api/statistics/rating', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    period: this.selectedPeriod,
                    ...(isCustom && startDate && endDate ? { start_date: startDate, end_date: endDate } : {}),
                    ...(languageCode && String(languageCode).trim().toLowerCase() !== 'all' ? { language_code: String(languageCode).trim().toLowerCase() } : {}),
                })
            });
            const js = await res.json().catch(() => null);
            if (!(res && res.ok && js && js.success && Array.isArray(js.rating))) {
                rating = [];
            } else {
                rating = js.rating;
                totalUsers = js.total_users != null ? Number(js.total_users) : null;
            }
        } catch (e) {
            rating = [];
        }

        // Фильтр: оставляем тех, у кого есть хоть какие-то данные по новым полям
        try {
            rating = (Array.isArray(rating) ? rating : []).filter(r => {
                const lt = Number(r?.lead_time || 0);
                const mn = Number(r?.money_dt_count || 0);
                const ch = Number(r?.monenumber_of_characters || 0);
                return (lt + mn + ch) > 0;
            });
        } catch (e) {
        }

        // Сортировка по выбранным параметрам в порядке приоритета
        try {
            rating = this._sortRating(rating);
        } catch (e) {
        }

        if (!root) return;

        try {
            const totalEl = document.getElementById('ratingTotalParticipants');
            if (totalEl) {
                if (totalUsers != null && !Number.isNaN(totalUsers)) {
                    totalEl.textContent = `в рейтинге всего участвовало ${totalUsers}`;
                } else {
                    totalEl.textContent = '';
                }
            }
        } catch (e) {
        }

        if (!rating.length) {
            root.innerHTML = '<p class="no-data">Нет данных</p>';
            return;
        }

        let currentUserId = null;
        try {
            if (window.UM && typeof window.UM.getCurrentUser === 'function') {
                currentUserId = Number(window.UM.getCurrentUser()?.id);
            } else if (window.UM && window.UM.userData && window.UM.userData.id != null) {
                currentUserId = Number(window.UM.userData.id);
            }
        } catch (e) {
            currentUserId = null;
        }
        if (currentUserId != null && Number.isNaN(currentUserId)) currentUserId = null;

        const limit = Math.min(50, Math.max(1, Number(this.topLimit) || 10));
        const top = rating.slice(0, limit);
        const selfIndex = currentUserId != null
            ? rating.findIndex(r => Number(r && r.user_id) === currentUserId)
            : -1;
        const selfRow = selfIndex >= 0 ? rating[selfIndex] : null;
        const isSelfInTop = selfIndex >= 0 && selfIndex < limit;

        const listToRender = isSelfInTop
            ? top
            : (
                selfRow
                    ? [...top, { __ellipsis: true }, { ...selfRow, __forcedRank: selfIndex + 1, __isSelf: true }]
                    : top
            );

        // Определяем порядок отображения колонок на основе checkedParams и priorityOrder
        const paramKeys = this.priorityOrder.filter(k => this.checkedParams[k]);

        const rows = listToRender.map((r, idx) => {
            if (r && r.__ellipsis) {
                return `
                    <div class="chart-row" style="align-items:center; gap: 12px; padding: 10px 12px; opacity: 0.7;">
                        <div style="min-width: 30px; text-align:right; font-weight: 600; color: var(--text-secondary, rgba(31,41,51,0.75));">…</div>
                        <div style="flex: 1 1 auto; font-size: 14px;">…</div>
                    </div>
                `;
            }

            const uid = Number(r && r.user_id);
            const name = String(r && r.username ? r.username : '');
            const leadTime = Number(r && r.lead_time) || 0;
            const money = Number(r && r.money_dt_count) || 0;
            const symbols = Number(r && r.monenumber_of_characters) || 0;
            const avatar = this.avatarUrlForUser(uid);

            const forcedRank = r && r.__forcedRank ? Number(r.__forcedRank) : null;
            const rank = (forcedRank != null && !Number.isNaN(forcedRank)) ? forcedRank : (idx + 1);
            const isSelf = (currentUserId != null && uid === currentUserId) || Boolean(r && r.__isSelf);
            const rowStyle = isSelf
                ? 'border: 2px solid var(--color-button-text-yellow, rgb(255, 198, 9)); border-radius: 12px; padding: 10px 12px;'
                : 'padding: 10px 12px;';
            const nameStyle = isSelf ? 'font-weight: 800;' : 'font-weight: 600;';

            // Строим колонки параметров
            const paramCols = paramKeys.map(k => {
                let icon, value, color;
                if (k === 'time') {
                    icon = 'clock';
                    value = this.formatDurationHhMmSs(leadTime);
                    color = 'var(--color-button-mint, #aae7e4)';
                } else if (k === 'money') {
                    icon = 'coins';
                    value = this.formatMoney(money);
                    color = 'var(--color-button-text-yellow, rgb(255, 198, 9))';
                } else if (k === 'symbols') {
                    icon = 'keyboard';
                    value = this.formatSymbols(symbols);
                    color = 'var(--color-panel-text-purple, rgb(152, 154, 224))';
                }
                return `
                    <div style="display:flex; align-items:center; gap: 6px; color: ${color};">
                        <i data-lucide="${icon}" style="width: 18px; height: 18px;"></i>
                        <span style="font-size: 16px; font-weight: 700; white-space: nowrap;">${value}</span>
                    </div>
                `;
            }).join('');

            return `
                <div class="chart-row" style="align-items:center; gap: 12px; ${rowStyle}">
                    <div style="min-width: 30px; text-align:right; font-weight: 600; color: var(--text-secondary, rgba(31,41,51,0.75));">${rank}</div>
                    <img src="${avatar}" alt="" style="width: 34px; height: 34px; border-radius: 50%; object-fit: cover; background: var(--bg-subtle, #e9eef5); flex: 0 0 auto;" onerror="this.onerror=null; this.src='/static/icons/default-avatar-small.svg';">
                    <div style="flex: 1 1 auto; min-width: 0; display:flex; align-items:center; gap: 12px;">
                        <div style="font-size: 15px; ${nameStyle} overflow:hidden; text-overflow: ellipsis; white-space: nowrap;">${this.escapeHtml(name)}</div>
                        <div style="margin-left: auto; display:flex; align-items:center; gap: 12px; flex: 0 0 auto;">
                            ${paramCols}
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        root.innerHTML = `<div class="chart-container">${rows}</div>`;
        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }
    }

    escapeHtml(v) {
        const s = String(v || '');
        return s
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#39;');
    }

    static async open() {
        // Один и тот же экземпляр между открытиями модалки, чтобы состояние флагов
        // (checkedParams) не сбрасывалось к дефолтам при повторном открытии.
        if (!RatingReport._instance) {
            RatingReport._instance = new RatingReport();
        }
        await RatingReport._instance.show();
    }
}

class PlanFactReport {
    constructor(activityHistory, options = {}) {
        this.history = activityHistory;
        this.modal = null;
        this.selectedUserId = options.userId || null;
        this.selectedLanguage = 'all';
        this.selectedYear = new Date().getFullYear();
        this._activityUsers = [];
        this._userDropdownOpen = false;
        this._languageSelectorInited = false;
        this._yearSelectorInited = false;
        this._updateTimer = null;
        this._updateSeq = 0;
        this._telegramSendBusy = false;
        this._lastDays = null;
        this._lastRange = null;
        this._planfactTelegramText = null;
    }

    getToken() {
        try {
            if (typeof window !== 'undefined' && window && window.UM && window.UM.token) {
                return window.UM.token;
            }
        } catch (e) {
        }
        try {
            const t = localStorage.getItem('token');
            if (t) return t;
        } catch (e) {
        }
        try {
            const t = localStorage.getItem('jwt_token');
            if (t) return t;
        } catch (e) {
        }
        return null;
    }

    async sendTelegramSelfReportFromPlanFact() {
        if (this._telegramSendBusy) return;
        const token = this.getToken();
        if (!token) {
            alert('Не найден токен');
            return;
        }

        const selectedUserId = this.getSelectedUserIdFromUI();
        const userLabel = (() => {
            try {
                const u = (this._activityUsers || []).find(x => Number(x && x.id) === Number(selectedUserId));
                const label = String(u && u.label ? u.label : (u && u.username ? u.username : ''));
                if (label) return label;
            } catch (e) {
            }
            return (selectedUserId != null) ? `User #${selectedUserId}` : '';
        })();

        const days = Array.isArray(this._lastDays) ? this._lastDays : [];
        if (!days.length) {
            alert('Нет данных для отправки');
            return;
        }

        const telegramText = String(this._planfactTelegramText || '').trim();
        if (!telegramText) {
            alert('Нет данных для отправки');
            return;
        }

        const text = telegramText;

        const btn = document.getElementById('sendPlanFactTelegramBtn');
        this._telegramSendBusy = true;
        try {
            if (btn) {
                btn.disabled = true;
                btn.style.opacity = '0.6';
                btn.style.cursor = 'not-allowed';
            }
        } catch (e) {}

        try {
            const res = await fetch('/api/statistics/telegram/send_self', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ text })
            });
            const js = await res.json().catch(() => null);
            if (!(res && res.ok && js && js.success)) {
                const err = js && js.error ? String(js.error) : 'send_failed';
                if (err === 'telegram_not_linked') {
                    alert('Telegram не подключен (нужно привязать чат)');
                } else {
                    alert('Не удалось отправить отчет');
                }
                return;
            }
            alert('Отчет отправлен');
        } catch (e) {
            alert('Не удалось отправить отчет');
        } finally {
            this._telegramSendBusy = false;
            try {
                if (btn) {
                    btn.disabled = false;
                    btn.style.opacity = '';
                    btn.style.cursor = '';
                }
            } catch (e) {}
        }
    }

    getCurrentUserId() {
        try {
            if (window.UM && typeof window.UM.getCurrentUser === 'function') {
                const id = Number(window.UM.getCurrentUser()?.id);
                return Number.isFinite(id) ? id : null;
            }
        } catch (e) {
        }
        try {
            if (window.UM && window.UM.userData && window.UM.userData.id != null) {
                const id = Number(window.UM.userData.id);
                return Number.isFinite(id) ? id : null;
            }
        } catch (e) {
        }
        return null;
    }

    getSelectedUserIdFromUI() {
        let userId = this.selectedUserId;
        try {
            const userSelect = document.getElementById('planfactUserSelect');
            if (userSelect && String(userSelect.value || '').trim() !== '') {
                const parsed = parseInt(String(userSelect.value || ''), 10);
                if (Number.isFinite(parsed)) {
                    userId = parsed;
                }
            }
        } catch (e) {
        }
        return userId;
    }

    scheduleUpdate(delayMs = 150) {
        try {
            if (this._updateTimer) {
                clearTimeout(this._updateTimer);
                this._updateTimer = null;
            }
            this._updateTimer = setTimeout(() => {
                this._updateTimer = null;
                this.updateReport();
            }, Math.max(0, Number(delayMs) || 0));
        } catch (e) {
            this.updateReport();
        }
    }

    initLanguageSelector() {
        try {
            const wrap = document.getElementById('planfactLanguagePicker');
            if (!wrap) return;
            if (this._languageSelectorInited) return;
            if (typeof LanguageSelector === 'undefined') return;

            const raw = this.getLanguageData() || {};
            const dataWithAll = { all: { language_ru: 'Все языки', language_en: 'All languages' }, ...raw };
            const codes = ['all', ...Object.keys(raw || {}).map(k => String(k).toLowerCase()).filter(Boolean).sort()];

            new LanguageSelector({
                container: wrap,
                mode: 'report-selector',
                languageData: dataWithAll,
                nativeLanguage: 'all',
                learningLanguages: codes,
                currentLearning: String(this.selectedLanguage || 'all').trim().toLowerCase() || 'all',
                onLanguageChange: ({ currentLearning }) => {
                    this.selectedLanguage = String(currentLearning || 'all').trim().toLowerCase() || 'all';
                    this.scheduleUpdate(0);
                }
            });
            this._languageSelectorInited = true;
        } catch (e) {
        }
    }

    getTokenSafe() {
        try {
            if (window.UM && window.UM.token) return window.UM.token;
        } catch (e) {
        }
        try {
            const t = localStorage.getItem('token');
            if (t) return t;
        } catch (e) {
        }
        try {
            const t = localStorage.getItem('jwt_token');
            if (t) return t;
        } catch (e) {
        }
        return null;
    }

    formatIsoDate(d) {
        try {
            const dt = (d instanceof Date) ? d : new Date(d);
            if (Number.isNaN(dt.getTime())) return '';
            const y = dt.getFullYear();
            const m = String(dt.getMonth() + 1).padStart(2, '0');
            const day = String(dt.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        } catch (e) {
            return '';
        }
    }

    getWeekdayShort(dateIso) {
        try {
            const s = String(dateIso || '');
            if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)) return '';
            const dt = new Date(s);
            const jsDay = dt.getDay();
            const map = { 1: 'пн', 2: 'вт', 3: 'ср', 4: 'чт', 5: 'пт', 6: 'сб', 0: 'вс' };
            return map[jsDay] || '';
        } catch (e) {
            return '';
        }
    }

    getWeekdayBadgeStyle(dateIso) {
        try {
            const s = String(dateIso || '');
            if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)) return 'background: var(--bg-hover, rgba(31,41,51,0.08)); color: var(--text-secondary, rgba(31,41,51,0.75)); font-weight: 400; font-size: 13px; line-height: 1; padding-top: 1px;';
            const dt = new Date(s);
            const jsDay = dt.getDay();
            const isWeekend = (jsDay === 0 || jsDay === 6);
            if (isWeekend) {
                return 'background: rgba(255, 143, 171, 0.28); color: var(--text-error, rgba(127, 29, 29, 0.85)); font-weight: 400; font-size: 13px; line-height: 1; padding-top: 1px;';
            }
            const tone = (jsDay % 2 === 0)
                ? 'background: var(--bg-hover-panel, rgba(31,41,51,0.16)); color: var(--text-primary, rgba(31,41,51,0.85));'
                : 'background: var(--bg-subtle, rgba(31,41,51,0.10)); color: var(--text-primary, rgba(31,41,51,0.80));';
            return `${tone} font-weight: 400; font-size: 13px; line-height: 1; padding-top: 1px;`;
        } catch (e) {
            return 'background: var(--bg-hover, rgba(31,41,51,0.08)); color: var(--text-secondary, rgba(31,41,51,0.75)); font-weight: 400; font-size: 13px; line-height: 1; padding-top: 1px;';
        }
    }

    getLanguageData() {
        try {
            if (window.LanguageManager && typeof window.LanguageManager.getLanguageData === 'function') {
                return window.LanguageManager.getLanguageData() || {};
            }
        } catch (e) {
        }
        try {
            return (window.LANGUAGE_DATA && typeof window.LANGUAGE_DATA === 'object') ? window.LANGUAGE_DATA : {};
        } catch (e) {
        }
        return {};
    }

    getToken() {
        try {
            if (typeof window !== 'undefined' && window && window.UM && window.UM.token) {
                return window.UM.token;
            }
        } catch (e) {
        }
        try {
            const t = localStorage.getItem('token');
            if (t) return t;
        } catch (e) {
        }
        return null;
    }

    avatarUrlForUser(userId) {
        try {
            const id = encodeURIComponent(String(userId));
            return `/user/api/avatar?user_id=${id}&size=small`;
        } catch (e) {
            return '/static/icons/default-avatar-small.svg';
        }
    }

    formatDateForInput(dt) {
        try {
            const d = (dt instanceof Date) ? dt : new Date(dt);
            if (Number.isNaN(d.getTime())) return '';
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        } catch (e) {
            return '';
        }
    }

    escapeHtml(v) {
        const s = String(v || '');
        return s
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#39;');
    }

    toggleUserDropdown() {
        if (this._userDropdownOpen) {
            this.closeUserDropdown();
        } else {
            this.openUserDropdown();
        }
    }

    openUserDropdown() {
        try {
            const menu = document.getElementById('planfactUserPickerMenu');
            if (!menu) return;
            menu.style.display = 'block';
            this._userDropdownOpen = true;
        } catch (e) {
        }
    }

    closeUserDropdown() {
        try {
            const menu = document.getElementById('planfactUserPickerMenu');
            if (!menu) return;
            menu.style.display = 'none';
            this._userDropdownOpen = false;
        } catch (e) {
        }
    }

    updateUserPickerUI() {
        try {
            const labelEl = document.getElementById('planfactUserPickerLabel');
            const avatarEl = document.getElementById('planfactUserPickerAvatar');
            if (!labelEl || !avatarEl) return;

            const u = (this._activityUsers || []).find(x => Number(x && x.id) === Number(this.selectedUserId));
            const label = String(u && u.label ? u.label : '');
            labelEl.textContent = label;
            const uid = Number(u && u.id);
            avatarEl.src = Number.isFinite(uid) ? this.avatarUrlForUser(uid) : '/static/icons/default-avatar-small.svg';
            avatarEl.onerror = function () {
                try { this.onerror = null; this.src = '/static/icons/default-avatar-small.svg'; } catch (e) {}
            };
        } catch (e) {
        }
    }

    async ensureUsersLoaded() {
        try {
            if (!this.history || typeof this.history.listActivityReportUsers !== 'function') return;
            const userSelect = document.getElementById('planfactUserSelect');
            if (!userSelect) return;
            if (userSelect.options && userSelect.options.length > 0) return;

            const users = await this.history.listActivityReportUsers();
            if (!Array.isArray(users) || users.length === 0) return;

            this._activityUsers = users;

            const opts = [];
            for (const u of users) {
                const id = Number(u && u.id);
                if (!Number.isFinite(id)) continue;
                const label = String(u && u.label ? u.label : (u && u.username ? u.username : `User #${id}`));
                opts.push({ id, label });
            }
            if (!opts.length) return;

            userSelect.innerHTML = opts
                .map(o => `<option value="${o.id}">${this.escapeHtml(o.label)}</option>`)
                .join('');

            if (this.selectedUserId == null) {
                this.selectedUserId = opts[0].id;
            }
            userSelect.value = String(this.selectedUserId);

            try {
                const menu = document.getElementById('planfactUserPickerMenu');
                if (menu) {
                    menu.innerHTML = opts.map(o => {
                        const url = this.avatarUrlForUser(o.id);
                        const active = Number(o.id) === Number(this.selectedUserId);
                        return `
                            <button type="button" data-user-id="${o.id}" style="width:100%; display:flex; align-items:center; gap: 10px; padding: 8px 10px; border: 0; background: ${active ? 'var(--bg-info, rgba(35, 99, 235, 0.08))' : 'transparent'}; border-radius: 10px; cursor: pointer; text-align:left; font-size: 14px; font-weight: 400;">
                                <img src="${url}" alt="" style="width: 28px; height: 28px; border-radius: 50%; object-fit: cover; background: var(--bg-subtle, #e9eef5); flex: 0 0 auto;" onerror="this.onerror=null; this.src='/static/icons/default-avatar-small.svg';">
                                <span style="overflow:hidden; text-overflow: ellipsis; white-space: nowrap;">${this.escapeHtml(o.label)}</span>
                            </button>
                        `;
                    }).join('');

                    menu.querySelectorAll('button[data-user-id]').forEach(btn => {
                        btn.addEventListener('click', (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const uid = parseInt(String(btn.getAttribute('data-user-id') || ''), 10);
                            if (!Number.isFinite(uid)) return;
                            this.selectedUserId = uid;
                            try { userSelect.value = String(uid); } catch (e2) {}
                            this.updateUserPickerUI();
                            this.closeUserDropdown();
                            this.scheduleUpdate(0);
                        });
                    });
                }
            } catch (e) {
            }

            try {
                this.updateUserPickerUI();
            } catch (e) {
            }
        } catch (e) {
        }
    }

    validateAndNormalizeCustomRange() {
        const startInput = document.getElementById('planfactStartDate');
        const endInput = document.getElementById('planfactEndDate');
        if (!startInput || !endInput) return;

        // Защита от «нереальных» дат (например, 01.01.0001): ограничиваем
        // диапазон и не даём повесить страницу бесконечным циклом по дням.
        if (window.DateRangeUtils) {
            DateRangeUtils.applyLimits(startInput);
            DateRangeUtils.applyLimits(endInput);
            DateRangeUtils.normalizeRange(startInput, endInput);
        } else {
            const s = String(startInput.value || '');
            const e = String(endInput.value || '');
            if (!s || !e) return;
            const sd = new Date(s);
            const ed = new Date(e);
            if (Number.isNaN(sd.getTime()) || Number.isNaN(ed.getTime())) return;
            if (sd.getTime() > ed.getTime()) {
                endInput.value = s;
            } else if (ed.getTime() < sd.getTime()) {
                startInput.value = e;
            }
        }
    }

    createModal() {
        let modal = document.getElementById('planfact-modal');
        if (modal) {
            this.modal = modal;
            return;
        }

        modal = document.createElement('div');
        modal.id = 'planfact-modal';
        modal.className = 'modal';
        modal.style.display = 'none';
        modal.style.position = 'fixed';
        modal.style.left = '0';
        modal.style.top = '0';
        modal.style.width = '100%';
        modal.style.height = '100%';
        modal.style.alignItems = 'center';
        modal.style.justifyContent = 'center';
        modal.style.backgroundColor = 'var(--overlay, rgba(0, 0, 0, 0.5))';
        modal.style.backdropFilter = 'blur(4px)';
        modal.style.overflow = 'hidden';
        modal.style.zIndex = '10150';

        modal.innerHTML = `
            <div class="modal-content statistics-modal-content">
                <div class="statistics-header" style="display:flex; align-items:center; gap: 10px;">
                    <div style="display:flex; align-items:center; gap: 10px; min-width: 0; flex: 1 1 auto;">
                        <h2 style="margin: 0; white-space: nowrap;">План‑Факт</h2>
                    </div>

                    <div style="display:flex; align-items:center; gap: 10px; flex-shrink: 0;">
                        <button class="action-btn" id="sendPlanFactTelegramBtn" title="Отправить в Telegram" style="display:flex; align-items:center; justify-content:center; padding-left: 10px; padding-right: 10px;">
                            <i data-lucide="send"></i>
                        </button>
                        <button class="action-btn" id="refreshPlanFactBtn" title="Обновить" style="display:flex; align-items:center; justify-content:center; padding-left: 10px; padding-right: 10px;">
                            <i data-lucide="rotate-cw"></i>
                        </button>
                        <button class="close-statistics-btn" id="closePlanFactBtn">
                            <i data-lucide="x"></i>
                        </button>
                    </div>
                </div>

                <div class="statistics-controls">
                    <div style="display:flex; align-items:center; gap: 12px; flex-wrap: wrap;">
                        <div style="display:flex; align-items:center; gap: 10px;">
                            <div id="planfactUserPicker" style="position: relative; min-width: 220px;">
                                <button id="planfactUserPickerBtn" type="button" class="group-select" style="width: 100%; display:flex; align-items:center; gap: 10px; justify-content: space-between; font-size: 16px; font-weight: 500;">
                                    <span style="display:flex; align-items:center; gap: 10px; min-width: 0;">
                                        <img id="planfactUserPickerAvatar" src="" alt="" style="width: 28px; height: 28px; border-radius: 50%; object-fit: cover; background: var(--bg-subtle, #e9eef5); flex: 0 0 auto;">
                                        <span id="planfactUserPickerLabel" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;"></span>
                                    </span>
                                    <i data-lucide="chevron-down" style="width: 18px; height: 18px; flex: 0 0 auto;"></i>
                                </button>
                                <div id="planfactUserPickerMenu" style="display:none; position:absolute; left:0; top: calc(100% + 6px); width: 100%; max-height: 300px; overflow:auto; background: var(--bg-surface, #fff); border: 1px solid var(--border, rgba(0,0,0,0.12)); border-radius: 12px; box-shadow: 0 10px 30px var(--shadow, rgba(0,0,0,0.12)); z-index: 5; padding: 6px;"></div>
                            </div>
                            <select id="planfactUserSelect" class="group-select" style="display:none;"></select>
                        </div>

                        <div id="planfactLanguagePicker" style="position: relative; min-width: 210px;"></div>

                        <div class="date-range-controls" style="margin-left: auto;">
                            <input type="date" id="planfactStartDate" class="date-input" style="width: 128px; padding-right: 20px;">
                            <span>—</span>
                            <input type="date" id="planfactEndDate" class="date-input" style="width: 128px; padding-right: 20px;">
                        </div>
                    </div>
                </div>

                <div class="statistics-chart" id="planfactRoot" style="overflow-y:auto;"></div>
            </div>
        `;

        try {
            const content = modal.querySelector('.modal-content');
            if (content) {
                content.style.zIndex = '10151';
                content.style.maxHeight = '90vh';
                content.style.height = '90vh';
                content.style.display = 'flex';
                content.style.flexDirection = 'column';
                content.style.overflow = 'hidden';
                content.style.boxSizing = 'border-box';
            }

            const root = modal.querySelector('#planfactRoot');
            if (root) {
                root.style.flex = '1 1 auto';
                root.style.minHeight = '0';
            }
        } catch (e) {
        }

        document.body.appendChild(modal);
        this.modal = modal;

        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }

        const closeBtn = document.getElementById('closePlanFactBtn');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => this.hide());
        }

        const refreshBtn = document.getElementById('refreshPlanFactBtn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => this.updateReport());
        }

        try {
            const sendBtn = document.getElementById('sendPlanFactTelegramBtn');
            if (sendBtn) {
                sendBtn.addEventListener('click', () => {
                    this.sendTelegramSelfReportFromPlanFact();
                });
            }
        } catch (e) {
        }

        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                this.hide();
            }
        });

        const endDate = new Date();
        const startDate = new Date();
        startDate.setTime(endDate.getTime());
        try {
            const startInput = document.getElementById('planfactStartDate');
            const endInput = document.getElementById('planfactEndDate');
            if (startInput) startInput.value = this.formatDateForInput(startDate);
            if (endInput) endInput.value = this.formatDateForInput(endDate);
        } catch (e) {
        }

        try {
            const userSelect = document.getElementById('planfactUserSelect');
            if (userSelect) {
                userSelect.addEventListener('change', () => {
                    const raw = userSelect.value;
                    const parsed = parseInt(String(raw || ''), 10);
                    this.selectedUserId = Number.isFinite(parsed) ? parsed : null;
                    try {
                        this.updateUserPickerUI();
                    } catch (e) {
                    }
                    this.scheduleUpdate(0);
                });
            }
        } catch (e) {
        }

        try {
            const btn = document.getElementById('planfactUserPickerBtn');
            const menu = document.getElementById('planfactUserPickerMenu');
            if (btn && menu) {
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.toggleUserDropdown();
                });

                document.addEventListener('click', (e) => {
                    if (!this._userDropdownOpen) return;
                    const root = document.getElementById('planfactUserPicker');
                    if (root && !root.contains(e.target)) {
                        this.closeUserDropdown();
                    }
                });
            }
        } catch (e) {
        }

        try {
            const startInput = document.getElementById('planfactStartDate');
            const endInput = document.getElementById('planfactEndDate');
            const onDateChange = () => {
                this.validateAndNormalizeCustomRange();
                this.scheduleUpdate(150);
            };
            if (startInput) startInput.addEventListener('change', onDateChange);
            if (endInput) endInput.addEventListener('change', onDateChange);
        } catch (e) {
        }
    }

    async show() {
        if (!this.modal) {
            this.createModal();
        }
        this.modal.style.display = 'flex';
        try {
            this.initLanguageSelector();
        } catch (e) {
        }
        try {
            await this.ensureUsersLoaded();
        } catch (e) {
        }
        await this.updateReport();
    }

    hide() {
        if (this.modal) {
            this.modal.style.display = 'none';
        }
    }

    getPositionsLabel(positions) {
        try {
            if (positions == null) return 'все предложения';
            const arr = Array.isArray(positions) ? positions : [];
            if (!arr.length) return 'все предложения';
            const uniq = [...new Set(arr.map(x => Number(x)).filter(n => Number.isFinite(n)))].sort((a, b) => a - b);
            if (!uniq.length) return 'все предложения';
            const ranges = [];
            let start = null;
            let prev = null;
            for (const n of uniq) {
                if (start == null) {
                    start = n;
                    prev = n;
                    continue;
                }
                if (n === prev + 1) {
                    prev = n;
                    continue;
                }
                ranges.push(start === prev ? String(start) : `${start}-${prev}`);
                start = n;
                prev = n;
            }
            if (start != null && prev != null) {
                ranges.push(start === prev ? String(start) : `${start}-${prev}`);
            }
            const compact = ranges.join(',');
            return compact ? `(${compact})` : 'все предложения';
        } catch (e) {
            return '';
        }
    }

    renderReport(days) {
        const root = document.getElementById('planfactRoot');
        if (!root) return;

        try {
            this._lastDays = Array.isArray(days) ? days : [];
            const startInput = document.getElementById('planfactStartDate');
            const endInput = document.getElementById('planfactEndDate');
            this._lastRange = {
                start: (startInput && startInput.value) ? String(startInput.value) : null,
                end: (endInput && endInput.value) ? String(endInput.value) : null,
            };
        } catch (e) {
        }

        let list = Array.isArray(days) ? days : [];
        try {
            // if backend returns ASC for some reason, keep newest on top
            if (list.length >= 2) {
                const a = String(list[0]?.date || '');
                const b = String(list[list.length - 1]?.date || '');
                if (a && b && a < b) list = [...list].reverse();
            }
        } catch (e) {
        }

        try {
            const startInput = document.getElementById('planfactStartDate');
            const endInput = document.getElementById('planfactEndDate');
            const startIso = String(startInput && startInput.value ? startInput.value : '').trim();
            const endIso = String(endInput && endInput.value ? endInput.value : '').trim();
            if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(startIso) && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(endIso)) {
                const sd = new Date(startIso);
                const ed = new Date(endIso);
                if (!Number.isNaN(sd.getTime()) && !Number.isNaN(ed.getTime())) {
                    const start = sd.getTime() <= ed.getTime() ? sd : ed;
                    const end = sd.getTime() <= ed.getTime() ? ed : sd;

                    const map = new Map();
                    for (const d of list) {
                        const k = String(d && d.date ? d.date : '').trim();
                        if (k) map.set(k, d);
                    }

                    const out = [];
                    const cur = new Date(end);
                    cur.setHours(0, 0, 0, 0);
                    const startDay = new Date(start);
                    startDay.setHours(0, 0, 0, 0);
                    while (cur.getTime() >= startDay.getTime()) {
                        const k = this.formatIsoDate(cur);
                        out.push(map.get(k) || { date: k, items: [], extra_activity: [] });
                        cur.setDate(cur.getDate() - 1);
                    }
                    list = out;
                }
            }
        } catch (e) {
        }

        if (!list.length) {
            root.innerHTML = '<p class="no-data">Нет данных</p>';
            return;
        }

        const selectedUserId = this.getSelectedUserIdFromUI();
        const selectedUserLabel = (() => {
            try {
                const u = (this._activityUsers || []).find(x => Number(x && x.id) === Number(selectedUserId));
                const label = String(u && u.label ? u.label : (u && u.username ? u.username : ''));
                if (label) return label;
            } catch (e) {
            }
            return (selectedUserId != null) ? `User #${selectedUserId}` : '';
        })();

        const teacherLabel = (() => {
            try {
                if (window.UM && typeof window.UM.getCurrentUser === 'function') {
                    const u = window.UM.getCurrentUser();
                    const nm = String(u && (u.username || u.name || u.full_name) ? (u.username || u.name || u.full_name) : '').trim();
                    if (nm) return nm;
                }
            } catch (e) {
            }
            try {
                const nm = String(window.UM && window.UM.userData && (window.UM.userData.username || window.UM.userData.name) ? (window.UM.userData.username || window.UM.userData.name) : '').trim();
                if (nm) return nm;
            } catch (e) {
            }
            return '';
        })();

        const range = this._lastRange || {};
        const startLabel = range.start ? String(range.start) : '';
        const endLabel = range.end ? String(range.end) : '';

        const htmlDays = list.map(d => {
            const dateLabel = String(d && d.date ? d.date : '');
            const items = Array.isArray(d && d.items) ? d.items : [];
            const extra = Array.isArray(d && d.extra_activity) ? d.extra_activity : [];

            const rows = items.map(it => {
                const dictTitleRaw = String(it && it.dictation_title ? it.dictation_title : '');
                const titleFallback = it?.dictation_id ? `Диктант ${it.dictation_id}` : 'Диктант';
                const title = this.escapeHtml(dictTitleRaw || titleFallback);
                const did = Number(it && it.dictation_id) || 0;
                const coverUrl = String(it && it.dictation_cover_url ? it.dictation_cover_url : '');
                const level = this.escapeHtml(String(it && it.dictation_level ? it.dictation_level : ''));
                const req = Number(
                    (it && (it.required_completions ?? it.plan_required_completions ?? it.plan_count ?? it.required ?? it.plan))
                ) || 0;
                const done = Number(
                    (it && (it.successes_done ?? it.done ?? it.successes_count ?? it.completions_done ?? it.completions ?? it.fact))
                ) || 0;
                const completed = (req > 0) ? (done >= req) : (done > 0);
                const hasProgress = (done > 0 && !completed);
                const group = this.escapeHtml(String(it && it.group_title ? it.group_title : ''));
                const positionsLabel = this.escapeHtml(this.getPositionsLabel(it && it.selected_sentence_positions));
                const langCode = String(it && (it.dictation_language_code || it.dictation_language_code_norm || it.dictation_language) ? (it.dictation_language_code || it.dictation_language_code_norm || it.dictation_language) : '');
                const posArr = Array.isArray(it && it.selected_sentence_positions) ? it.selected_sentence_positions : null;
                const posCsv = Array.isArray(posArr) ? posArr.map(x => Number(x)).filter(n => Number.isFinite(n)).join(',') : '';

                const totalSentences = Number(it && (it.dictation_sentences_count ?? it.sentences_count ?? it.sentences_total)) || 0;
                const selCount = Array.isArray(posArr) ? posArr.length : 0;
                const sentencesLabel = (selCount > 0 && totalSentences > 0) ? `(${selCount}/${totalSentences})` : '';

                const activity = it && it.activity ? it.activity : null;
                const perfect = Number(activity && activity.perfect != null ? activity.perfect : (it && it.perfect)) || 0;
                const corrected = Number(activity && activity.corrected != null ? activity.corrected : (it && it.corrected)) || 0;
                const audio = Number(activity && activity.audio != null ? activity.audio : (it && it.audio)) || 0;
                const badgeText = completed ? 'выполнено' : (hasProgress ? 'частично' : 'не выполнено');
                const badgeBg = completed
                    ? 'var(--color-button-lightgreen, #bbf1ca)'
                    : (hasProgress ? 'var(--color-button-yellow, rgb(252, 235, 163))' : 'var(--color-button-gray, #eeede8)');
                const badgeColor = completed
                    ? 'var(--color-button-text-lightgreen, #366f40)'
                    : (hasProgress ? 'var(--color-button-text-yellow, rgb(255, 198, 9))' : 'var(--color-button-text-gray, rgb(162, 161, 153))');

                const ratio = (req > 0) ? Math.max(0, Math.min(1, done / req)) : 0;
                const ratioPct = Math.round(ratio * 100);
                const barBg = 'var(--color-cesh-text, rgb(162, 161, 153))';
                const barDone = 'var(--color-button-yellow, rgb(252, 235, 163))';

                return `
                    <div data-action="planfact-launch" data-date="${this.escapeHtml(dateLabel)}" data-dictation-id="${this.escapeHtml(String(did || ''))}" data-dictation-lang="${this.escapeHtml(String(langCode || ''))}" data-dictation-title="${this.escapeHtml(String(dictTitleRaw || titleFallback))}" data-dictation-cover-url="${this.escapeHtml(String(coverUrl || ''))}" data-selected-positions="${this.escapeHtml(String(posCsv || ''))}" data-required-completions="${this.escapeHtml(String(req || 0))}" style="display:flex; align-items:flex-start; gap: 10px; padding: 10px 12px; border-radius: 12px; background: var(--bg-hover, rgba(31,41,51,0.04)); cursor: default;">
                        <img src="${this.escapeHtml(coverUrl || '/static/data/covers/cover_en.webp')}" alt="" style="width: 44px; height: 44px; border-radius: 10px; object-fit: cover; background: var(--bg-subtle, #e9eef5); flex: 0 0 auto;" onerror="this.onerror=null; this.src='/static/data/covers/cover_en.webp';">
                        <div style="flex: 1 1 auto; min-width: 0;">
                            <div style="display:flex; align-items:center; gap: 10px;">
                                <div style="font-weight: 700; overflow:hidden; text-overflow: ellipsis; white-space: nowrap;">${title}${langCode ? ` · ${this.escapeHtml(String(langCode).trim().toLowerCase())}` : ''}${level ? ` ${level}` : ''}${sentencesLabel ? ` ${sentencesLabel}` : ''}</div>
                                <span style="margin-left: auto; flex: 0 0 auto; padding: 4px 8px; border-radius: 999px; background: ${badgeBg}; color: ${badgeColor}; font-weight: 700; font-size: 13px;">${badgeText}</span>
                            </div>
                            <div style="margin-top: 4px; display:flex; gap: 10px; flex-wrap: wrap; color: var(--text-secondary, rgba(31,41,51,0.75)); font-size: 13px;">
                                <span>${group}</span>
                                <span>${positionsLabel}</span>
                            </div>
                        </div>

                        <div style="flex: 0 0 auto; display:flex; flex-direction: column; align-items: flex-end; gap: 6px; padding-top: 2px;">
                            <div style="display:flex; align-items:center; gap: 10px;">
                                <div style="display:flex; align-items:center; gap: 6px; color: var(--color-button-mint, #aae7e4);">
                                    <i data-lucide="star" style="width: 16px; height: 16px;"></i>
                                    <span style="font-weight: 800;">${perfect}</span>
                                </div>
                                <div style="display:flex; align-items:center; gap: 6px; color: var(--color-button-lightgreen, #bbf1ca);">
                                    <i data-lucide="star-half" style="width: 16px; height: 16px;"></i>
                                    <span style="font-weight: 800;">${corrected}</span>
                                </div>
                                <div style="display:flex; align-items:center; gap: 6px; color: var(--color-panel-text-purple, rgb(152, 154, 224));">
                                    <i data-lucide="mic" style="width: 16px; height: 16px;"></i>
                                    <span style="font-weight: 800;">${audio}</span>
                                </div>
                            </div>
                            <div style="display:flex; align-items:center; gap: 8px; color: var(--text-secondary, rgba(31,41,51,0.75)); font-size: 13px;">
                                <span style="display:inline-block; width: 176px; height: 10px; border-radius: 999px; background: ${barBg}; overflow: hidden;">
                                    <span style="display:block; height: 100%; width: ${ratioPct}%; background: ${barDone};"></span>
                                </span>
                                <span style="font-weight: 700;">${done}/${req}</span>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');

            const extrasHtml = extra.length
                ? `
                    <div style="margin-top: 10px; padding: 10px 12px; border-radius: 12px; background: var(--bg-warning, rgba(251, 191, 36, 0.10)); border: 1px solid var(--border-warning, rgba(251, 191, 36, 0.25));">
                        <div style="font-weight: 700; margin-bottom: 6px;">Другая активность (вне плана)</div>
                        ${extra.map(x => {
                            const did = Number(x && x.dictation_id) || 0;
                            const dictTitleRaw = String(x && x.dictation_title ? x.dictation_title : '');
                            const titleFallback = did ? `Диктант ${did}` : 'Диктант';
                            const title = this.escapeHtml(dictTitleRaw || titleFallback);
                            const level = this.escapeHtml(String(x && x.dictation_level ? x.dictation_level : ''));
                            const langCode = String(x && (x.dictation_language_code || x.dictation_language_code_norm || x.dictation_language) ? (x.dictation_language_code || x.dictation_language_code_norm || x.dictation_language) : '');
                            const coverUrl = String(x && x.dictation_cover_url ? x.dictation_cover_url : '');
                            const act = x && x.activity ? x.activity : {};
                            const perfect = Number(act && act.perfect) || 0;
                            const corrected = Number(act && act.corrected) || 0;
                            const audio = Number(act && act.audio) || 0;
                            return `
                                <div style="display:flex; align-items:center; gap: 10px; padding: 6px 0; color: var(--text-primary, rgba(31,41,51,0.8));">
                                    <img src="${this.escapeHtml(coverUrl || '/static/data/covers/cover_en.webp')}" alt="" style="width: 34px; height: 34px; border-radius: 9px; object-fit: cover; background: var(--bg-subtle, #e9eef5); flex: 0 0 auto;" onerror="this.onerror=null; this.src='/static/data/covers/cover_en.webp';">
                                    <div style="flex: 1 1 auto; min-width: 0; font-weight: 700; overflow:hidden; text-overflow: ellipsis; white-space: nowrap;">${title}${langCode ? ` · ${this.escapeHtml(String(langCode).trim().toLowerCase())}` : ''}${level ? ` ${level}` : ''}</div>
                                    <div style="display:flex; align-items:center; gap: 10px;">
                                        <div style="display:flex; align-items:center; gap: 6px; color: var(--color-button-mint, #aae7e4);">
                                            <i data-lucide="star" style="width: 16px; height: 16px;"></i>
                                            <span style="font-weight: 800;">${perfect}</span>
                                        </div>
                                        <div style="display:flex; align-items:center; gap: 6px; color: var(--color-button-lightgreen, #bbf1ca);">
                                            <i data-lucide="star-half" style="width: 16px; height: 16px;"></i>
                                            <span style="font-weight: 800;">${corrected}</span>
                                        </div>
                                        <div style="display:flex; align-items:center; gap: 6px; color: var(--color-panel-text-purple, rgb(152, 154, 224));">
                                            <i data-lucide="mic" style="width: 16px; height: 16px;"></i>
                                            <span style="font-weight: 800;">${audio}</span>
                                        </div>
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                `
                : '';

            const hasAny = Boolean((items && items.length) || (extra && extra.length));
            const rowsHtml = rows || '';
            const itemsBlock = (rowsHtml && String(rowsHtml).trim())
                ? `<div style="display:flex; flex-direction: column; gap: 10px;">${rowsHtml}</div>`
                : '';

            return `
                <div style="margin-bottom: 14px;">
                    <div style="display:flex; align-items:center; gap: 10px; margin: 10px 2px;">
                        <span style="display:inline-flex; align-items:center; justify-content:center; min-width: 34px; height: 22px; padding: 0 8px; border-radius: 999px; ${this.getWeekdayBadgeStyle(dateLabel)}">${this.escapeHtml(this.getWeekdayShort(dateLabel))}</span>
                        <div style="font-weight: 800; font-size: 16px;">${this.escapeHtml(dateLabel)}</div>
                        <div style="flex: 1 1 auto; height: 1px; background: var(--border, rgba(31,41,51,0.12));"></div>
                    </div>
                    ${hasAny ? `${itemsBlock}${extrasHtml}` : ''}
                </div>
            `;
        }).join('');

        root.innerHTML = `<div class="chart-container" style="display:flex; flex-direction: column;">${htmlDays}</div>`;
        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }

        try {
            let planTotal = 0;
            let factTotal = 0;
            let perfectTotal = 0;
            let correctedTotal = 0;
            let audioTotal = 0;
            let sentencesSelectedTotal = 0;
            let sentencesAllTotal = 0;

            const lines = [];
            lines.push('<b>Отчет План‑Факт</b>');
            if (selectedUserLabel) lines.push(selectedUserLabel);
            if (startLabel && endLabel) lines.push(`${startLabel} — ${endLabel}`);
            lines.push('');

            // Итоги считаем по плановым строкам
            for (const d of list) {
                const items = Array.isArray(d && d.items) ? d.items : [];
                for (const it of items) {
                    const req = Number(it && (it.required_completions ?? it.plan_required_completions ?? it.plan_count ?? it.required ?? it.plan)) || 0;
                    const done = Number(it && (it.successes_done ?? it.done ?? it.successes_count ?? it.completions_done ?? it.completions ?? it.fact)) || 0;
                    planTotal += req;
                    factTotal += done;

                    try {
                        const posArr = Array.isArray(it && it.selected_sentence_positions) ? it.selected_sentence_positions : null;
                        const totalSentences = Number(it && (it.dictation_sentences_count ?? it.sentences_count ?? it.sentences_total)) || 0;
                        const selCount = Array.isArray(posArr) ? posArr.length : 0;
                        if (selCount > 0) sentencesSelectedTotal += selCount;
                        if (totalSentences > 0) sentencesAllTotal += totalSentences;
                    } catch (e) {
                    }

                    const act = it && it.activity ? it.activity : null;
                    perfectTotal += Number(act && act.perfect != null ? act.perfect : (it && it.perfect)) || 0;
                    correctedTotal += Number(act && act.corrected != null ? act.corrected : (it && it.corrected)) || 0;
                    audioTotal += Number(act && act.audio != null ? act.audio : (it && it.audio)) || 0;
                }
            }

            lines.push(`Итоги: ${perfectTotal} - ${correctedTotal} - ${audioTotal}`);
            if (sentencesSelectedTotal > 0 && sentencesAllTotal > 0) {
                lines.push(`(sentences/all) ${sentencesSelectedTotal}/${sentencesAllTotal}`);
            }
            lines.push(`fakt/plan ${factTotal}/${planTotal}`);
            lines.push('(sentenses/all)  fakt/plan  ⭐ Perfect -  ⭐½ Corrected - 🎤 Audio');
            lines.push('');

            for (const d of list) {
                const dateIso = String(d && d.date ? d.date : '').trim();
                const items = Array.isArray(d && d.items) ? d.items : [];
                const extra = Array.isArray(d && d.extra_activity) ? d.extra_activity : [];
                if (!dateIso || (!items.length && !extra.length)) continue;

                const dow = this.getWeekdayShort(dateIso);
                lines.push(`${dow ? dow + ' ' : ''}${dateIso} -------------------`);

                for (const it of items) {
                    const dictTitleRaw = String(it && it.dictation_title ? it.dictation_title : '');
                    const titleFallback = it?.dictation_id ? `Диктант ${it.dictation_id}` : 'Диктант';
                    const title = (dictTitleRaw || titleFallback).trim();
                    const level = String(it && it.dictation_level ? it.dictation_level : '').trim();
                    const langCode = String(it && (it.dictation_language_code || it.dictation_language_code_norm || it.dictation_language) ? (it.dictation_language_code || it.dictation_language_code_norm || it.dictation_language) : '').trim().toLowerCase();
                    const posArr = Array.isArray(it && it.selected_sentence_positions) ? it.selected_sentence_positions : null;
                    const posLabel = this.getPositionsLabel(it && it.selected_sentence_positions);
                    const totalSentences = Number(it && (it.dictation_sentences_count ?? it.sentences_count ?? it.sentences_total)) || 0;
                    const selCount = Array.isArray(posArr) ? posArr.length : 0;
                    const sentencesLabel = (selCount > 0 && totalSentences > 0) ? `(${selCount}/${totalSentences})` : '';

                    const req = Number(it && (it.required_completions ?? it.plan_required_completions ?? it.plan_count ?? it.required ?? it.plan)) || 0;
                    const done = Number(it && (it.successes_done ?? it.done ?? it.successes_count ?? it.completions_done ?? it.completions ?? it.fact)) || 0;
                    const act = it && it.activity ? it.activity : null;
                    const perfect = Number(act && act.perfect != null ? act.perfect : (it && it.perfect)) || 0;
                    const corrected = Number(act && act.corrected != null ? act.corrected : (it && it.corrected)) || 0;
                    const audio = Number(act && act.audio != null ? act.audio : (it && it.audio)) || 0;

                    const nameParts = [posLabel, title, langCode, level].filter(Boolean).join(' ');
                    const left = `${nameParts} ${sentencesLabel}`.trim();
                    lines.push(`${left}    ${done}/${req}   ${perfect} - ${corrected} - ${audio}`.trim());
                }

                if (items.length && extra.length) {
                    lines.push('---');
                }

                for (const it of extra) {
                    const dictTitleRaw = String(it && it.dictation_title ? it.dictation_title : '');
                    const titleFallback = it?.dictation_id ? `Диктант ${it.dictation_id}` : 'Диктант';
                    const title = (dictTitleRaw || titleFallback).trim();
                    const level = String(it && it.dictation_level ? it.dictation_level : '').trim();
                    const langCode = String(it && (it.dictation_language_code || it.dictation_language_code_norm || it.dictation_language) ? (it.dictation_language_code || it.dictation_language_code_norm || it.dictation_language) : '').trim().toLowerCase();
                    const act = it && it.activity ? it.activity : null;
                    const perfect = Number(act && act.perfect != null ? act.perfect : (it && it.perfect)) || 0;
                    const corrected = Number(act && act.corrected != null ? act.corrected : (it && it.corrected)) || 0;
                    const audio = Number(act && act.audio != null ? act.audio : (it && it.audio)) || 0;

                    const nameParts = [title, langCode, level].filter(Boolean).join(' ');
                    lines.push(`${nameParts}   ${perfect} - ${corrected} - ${audio}`.trim());
                }

                if (!extra.length) {
                    lines.push('---');
                }
                lines.push('');
            }

            this._planfactTelegramText = lines.join('\n').trim();
        } catch (e) {
            this._planfactTelegramText = null;
        }

        try {
            const currentUserId = this.getCurrentUserId();
            const todayIso = this.formatIsoDate(new Date());

            root.querySelectorAll('[data-action="planfact-launch"]').forEach(el => {
                el.addEventListener('dblclick', (e) => {
                    try {
                        e.preventDefault();
                        e.stopPropagation();
                    } catch (e2) {
                    }

                    try {
                        if (currentUserId == null || selectedUserId == null || Number(selectedUserId) !== Number(currentUserId)) {
                            alert('Нельзя запускать диктант за другого пользователя');
                            return;
                        }

                        const dictationId = Number(el.getAttribute('data-dictation-id') || 0) || 0;
                        if (!dictationId) return;
                        const dateIso = String(el.getAttribute('data-date') || '').trim();
                        const lang = String(el.getAttribute('data-dictation-lang') || '').trim();
                        const title = String(el.getAttribute('data-dictation-title') || '').trim();
                        const coverUrl = String(el.getAttribute('data-dictation-cover-url') || '').trim();
                        const posCsv = String(el.getAttribute('data-selected-positions') || '').trim();
                        const req = Number(el.getAttribute('data-required-completions') || 0) || 0;
                        const positions = posCsv
                            ? posCsv.split(',').map(x => Number(String(x || '').trim())).filter(n => Number.isFinite(n))
                            : [];
                        const isToday = Boolean(dateIso && todayIso && dateIso === todayIso);

                        if (isToday) {
                            try {
                                if (typeof _setAssignmentLaunchContext === 'function') {
                                    _setAssignmentLaunchContext({
                                        assignment_id: null,
                                        dictation_id: dictationId,
                                        source_group_id: null,
                                        source_group_title: null,
                                        selected_sentence_positions: positions.length ? positions : null,
                                        required_completions: req,
                                    });
                                }
                            } catch (e3) {
                            }
                            try {
                                if (typeof _studentPlanOpenDictation === 'function') {
                                    _studentPlanOpenDictation(dictationId, lang);
                                    return;
                                }
                            } catch (e3) {
                            }
                            try {
                                const langNorm = String(lang || 'en').trim().toLowerCase() || 'en';
                                const native = (window.USER_LANGUAGE_DATA && window.USER_LANGUAGE_DATA.nativeLanguage)
                                    ? String(window.USER_LANGUAGE_DATA.nativeLanguage).toLowerCase()
                                    : '';
                                const openUrl = `/dictation/dict_${Number(dictationId)}/${langNorm}/${(native || langNorm || 'en')}`;
                                window.location.href = openUrl;
                            } catch (e3) {
                            }
                            return;
                        }

                        if (typeof openStudentPlanLaunchConfirmModal !== 'function') {
                            alert('Запуск недоступен: модальное окно не загружено');
                            return;
                        }

                        openStudentPlanLaunchConfirmModal({
                            assignment_id: null,
                            dictation_id: dictationId,
                            dictation_language_code: lang,
                            dictation_title: title,
                            dictation_cover_url: coverUrl,
                            plan_date: dateIso,
                            source_group_id: null,
                            source_group_title: null,
                            selected_sentence_positions: positions.length ? positions : null,
                            required_completions: req,
                        });
                    } catch (err) {
                        try { console.log('[planfact] launch failed', err); } catch (e2) {}
                    }
                });
            });
        } catch (e) {
        }
    }

    async updateReport() {
        const seq = ++this._updateSeq;
        const root = document.getElementById('planfactRoot');
        if (root) {
            root.innerHTML = '<p class="no-data">Формируем отчет…</p>';
        }

        const token = this.getToken();
        if (!token) {
            if (root) root.innerHTML = '<p class="no-data">Не найден токен</p>';
            return;
        }

        const startInput = document.getElementById('planfactStartDate');
        const endInput = document.getElementById('planfactEndDate');
        if (!startInput || !endInput) return;
        this.validateAndNormalizeCustomRange();

        let userId = this.selectedUserId;
        try {
            const userSelect = document.getElementById('planfactUserSelect');
            if (userSelect && String(userSelect.value || '').trim() !== '') {
                const parsed = parseInt(String(userSelect.value || ''), 10);
                if (Number.isFinite(parsed)) {
                    userId = parsed;
                    this.selectedUserId = parsed;
                }
            }
        } catch (e) {
        }

        const startDate = String(startInput.value || '');
        const endDate = String(endInput.value || '');
        if (!startDate || !endDate) {
            if (root) root.innerHTML = '<p class="no-data">Выберите даты</p>';
            return;
        }

        let days = [];
        try {
            let languageCode = null;
            try {
                languageCode = String(this.selectedLanguage || 'all').trim().toLowerCase() || 'all';
            } catch (e) {
                languageCode = null;
            }
            const res = await fetch('/api/statistics/planfact', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    user_id: userId,
                    start_date: startDate,
                    end_date: endDate,
                    ...(languageCode && languageCode !== 'all' ? { language_code: languageCode } : {}),
                })
            });
            const js = await res.json().catch(() => null);
            if (!(res && res.ok && js && js.success && Array.isArray(js.days))) {
                days = [];
            } else {
                days = js.days;
            }
        } catch (e) {
            days = [];
        }

        if (seq !== this._updateSeq) return;
        this.renderReport(days);
    }

    static async open(activityHistory) {
        const rep = new PlanFactReport(activityHistory);
        await rep.show();
    }
}

class ActivityTrackerReport {
    constructor(activityHistory, options = {}) {
        this.history = activityHistory;
        this.modal = null;
        this._groups = [];
        this._users = [];
        this._selfId = null;
        this._selectedGroupId = options.groupId ? String(options.groupId) : null;
        this._selectedUserId = options.userId || null;
        this._selectedLanguageCode = options.language || '';
        this._languagesData = null;
        this.selectedYear = Number(options.year) || (new Date()).getFullYear();
        this._dataDaysByIso = {};
        this._bounds = { minYear: null, maxYear: null };
        this._updateSeq = 0;
        this._selectedIso = '';
    }

    getTokenSafe() {
        try {
            if (window.UM && window.UM.token) return window.UM.token;
        } catch (e) {
        }
        try {
            const t = localStorage.getItem('token');
            if (t) return t;
        } catch (e) {
        }
        try {
            const t = localStorage.getItem('jwt_token');
            if (t) return t;
        } catch (e) {
        }
        return null;
    }

    getLanguageData() {
        try {
            if (window.LanguageManager && typeof window.LanguageManager.getLanguageData === 'function') {
                return window.LanguageManager.getLanguageData() || {};
            }
        } catch (e) {
        }
        try {
            return (window.LANGUAGE_DATA && typeof window.LANGUAGE_DATA === 'object') ? window.LANGUAGE_DATA : {};
        } catch (e) {
        }
        return {};
    }

    formatIsoLocal(d) {
        try {
            const dt = (d instanceof Date) ? d : new Date(d);
            if (Number.isNaN(dt.getTime())) return '';
            const y = dt.getFullYear();
            const m = String(dt.getMonth() + 1).padStart(2, '0');
            const day = String(dt.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        } catch (e) {
            return '';
        }
    }

    formatDurationHMS(ms) {
        let v = 0;
        try {
            v = Number(ms || 0);
        } catch (e) {
            v = 0;
        }
        if (!Number.isFinite(v) || v <= 0) return '00:00:00';
        const totalSec = Math.max(0, Math.floor(v / 1000));
        const h = Math.floor(totalSec / 3600);
        const m = Math.floor((totalSec % 3600) / 60);
        const s = totalSec % 60;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    createModal() {
        const modal = document.getElementById('activity-tracker-modal');
        if (!modal) {
            throw new Error('activity-tracker-modal not found (reports_modal.html not included)');
        }
        this.modal = modal;

        try {
            const closeBtn = document.getElementById('closeActivityTrackerBtn');
            if (closeBtn && !closeBtn.__activityTrackerBound) {
                closeBtn.__activityTrackerBound = true;
                closeBtn.addEventListener('click', () => this.hide());
            }
        } catch (e) {
        }

        try {
            const updateBtn = document.getElementById('updateActivityTrackerBtn');
            if (updateBtn && !updateBtn.__activityTrackerBound) {
                updateBtn.__activityTrackerBound = true;
                updateBtn.addEventListener('click', async () => {
                    await this.reloadData({ force: true });
                });
            }
        } catch (e) {
        }

        // NOTE: we intentionally do NOT close on overlay click for this modal.

        try {
            const prevBtn = document.getElementById('activityTrackerYearPrev');
            const nextBtn = document.getElementById('activityTrackerYearNext');
            if (prevBtn && !prevBtn.__activityTrackerBound) {
                prevBtn.__activityTrackerBound = true;
                prevBtn.addEventListener('click', () => {
                    const nextYear = Number(this.selectedYear) - 1;
                    if (this._bounds.minYear != null && nextYear < this._bounds.minYear) return;
                    this.selectedYear = nextYear;
                    this.reloadData({ force: false });
                });
            }
            if (nextBtn && !nextBtn.__activityTrackerBound) {
                nextBtn.__activityTrackerBound = true;
                nextBtn.addEventListener('click', () => {
                    const nextYear = Number(this.selectedYear) + 1;
                    if (this._bounds.maxYear != null && nextYear > this._bounds.maxYear) return;
                    this.selectedYear = nextYear;
                    this.reloadData({ force: false });
                });
            }
        } catch (e) {
        }

        try {
            const root = document.getElementById('activityTrackerGrid');
            if (root && !root.__activityTrackerClickBound) {
                root.__activityTrackerClickBound = true;
                root.addEventListener('click', (e) => {
                    try {
                        const cell = e && e.target ? e.target.closest('.reports-tracker-cell[data-iso]') : null;
                        if (!cell) return;
                        const iso = String(cell.getAttribute('data-iso') || '').trim();
                        if (!iso) return;
                        this.setSelectedIso(iso);
                    } catch (e2) {
                    }
                });
            }
        } catch (e) {
        }
    }

    setSelectedIso(iso) {
        this._selectedIso = String(iso || '').trim();
        try {
            const root = document.getElementById('activityTrackerGrid');
            if (!root) return;
            const prev = root.querySelector('.reports-tracker-cell--active');
            if (prev) prev.classList.remove('reports-tracker-cell--active');
            const next = root.querySelector(`.reports-tracker-cell[data-iso="${CSS.escape(this._selectedIso)}"]`);
            if (next) next.classList.add('reports-tracker-cell--active');
        } catch (e) {
        }
        this.renderSelectedDetails();
    }

    renderSelectedDetails() {
        const box = document.getElementById('activityTrackerDetails');
        if (!box) return;

        const iso = String(this._selectedIso || '').trim();
        if (!iso) {
            box.innerHTML = '';
            return;
        }

        const row = (this._dataDaysByIso && this._dataDaysByIso[iso]) ? this._dataDaysByIso[iso] : null;
        const ms = row && row.ms != null ? Number(row.ms) || 0 : 0;
        const money = row && row.money_dt != null ? Number(row.money_dt) || 0 : 0;
        const mistakes = row && row.mistakes != null ? Number(row.mistakes) || 0 : 0;
        const chars = row && row.chars != null ? Number(row.chars) || 0 : 0;

        box.innerHTML = `
            <div class="reports-tracker-details-line">${this.escapeHtml(iso)}</div>
            <div class="reports-tracker-details-line">${this.escapeHtml(this.formatDurationHMS(ms))}</div>
            <div class="reports-tracker-details-line"><span class="lucide-icon-inline" data-lucide="dollar-sign"></span> ${this.escapeHtml(String(money))}</div>
            <div class="reports-tracker-details-line"><span class="lucide-icon-inline" data-lucide="bug"></span> ${this.escapeHtml(String(mistakes))} / ${this.escapeHtml(String(chars))}</div>
        `;
        try {
            if (typeof lucide !== 'undefined') {
                lucide.createIcons({ root: box });
            }
        } catch (e) {
        }
    }

    async reloadData({ force }) {
        const seq = ++this._updateSeq;
        try {
            await this.loadYearData({ force });
        } catch (e) {
        }
        if (seq !== this._updateSeq) return;
        this.renderYear();
        this.updateYearButtons();
    }

    updateYearButtons() {
        try {
            const prevBtn = document.getElementById('activityTrackerYearPrev');
            const nextBtn = document.getElementById('activityTrackerYearNext');
            const y = Number(this.selectedYear) || (new Date()).getFullYear();
            if (prevBtn) {
                prevBtn.disabled = (this._bounds.minYear != null) ? (y <= this._bounds.minYear) : false;
            }
            if (nextBtn) {
                nextBtn.disabled = (this._bounds.maxYear != null) ? (y >= this._bounds.maxYear) : false;
            }
        } catch (e) {
        }
    }

    async loadYearData({ force }) {
        const t = this.getTokenSafe();
        if (!t) {
            this._dataDaysByIso = {};
            this._bounds = { minYear: null, maxYear: null };
            return;
        }

        const y = Number(this.selectedYear) || (new Date()).getFullYear();
        const cacheKey = `${String(this._selectedUserId || '')}::${String(this._selectedLanguageCode || '')}::${String(y)}`;
        if (!force && this._lastCacheKey === cacheKey && this._dataDaysByIso) {
            return;
        }

        const body = {
            user_id: this._selectedUserId,
            year: y,
            language_code: String(this._selectedLanguageCode || ''),
        };

        const res = await fetch('/api/statistics/activity/tracker', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${t}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body),
        });

        const js = await res.json().catch(() => null);
        if (!(res && res.ok && js && js.success)) {
            this._dataDaysByIso = {};
            this._bounds = { minYear: null, maxYear: null };
            return;
        }

        const minY = (js.min_year == null) ? null : Number(js.min_year);
        const maxY = (js.max_year == null) ? null : Number(js.max_year);
        this._bounds = {
            minYear: Number.isFinite(minY) ? minY : null,
            maxYear: Number.isFinite(maxY) ? maxY : null,
        };

        try {
            const srvYear = Number(js.year);
            if (Number.isFinite(srvYear)) this.selectedYear = srvYear;
        } catch (e) {
        }

        const map = {};
        const days = Array.isArray(js.days) ? js.days : [];
        for (const d of days) {
            try {
                const iso = String(d.date || '').slice(0, 10);
                if (!iso) continue;
                map[iso] = {
                    ms: Number(d.lead_time || 0) || 0,
                    money_dt: Number(d.money_dt || 0) || 0,
                    mistakes: Number(d.mistakes || 0) || 0,
                    chars: Number(d.chars || 0) || 0,
                };
            } catch (e) {
            }
        }
        this._dataDaysByIso = map;
        this._lastCacheKey = cacheKey;
    }

    hide() {
        if (this.modal) {
            this.modal.style.display = 'none';
        }
    }

    async ensureGroupsLoaded() {
        try {
            if (Array.isArray(this._groups) && this._groups.length) return;
            const token = this.getTokenSafe();
            if (!token) return;
            const res = await fetch('/api/statistics/dictation-report/groups', {
                method: 'GET',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const js = await res.json().catch(() => null);
            if (js && js.success && Array.isArray(js.groups)) {
                this._groups = js.groups;
                this._selfId = js.self_id || null;
                if (this._groups.length > 0 && this._selectedGroupId == null) {
                    this._selectedGroupId = String(this._groups[0].id ?? 'self');
                }
            } else {
                this._groups = [];
            }
        } catch (e) {
            this._groups = [];
        }
    }

    _findGroupById(id) {
        return (Array.isArray(this._groups) ? this._groups : []).find(g => String(g.id ?? 'self') === String(id)) || null;
    }

    async ensureUserLanguagesLoaded() {
        if (this._languagesData != null) return;
        this._languagesData = [];
        if (this._selectedUserId == null) return;
        const token = this.getTokenSafe();
        if (!token) return;
        try {
            const res = await fetch(`/api/statistics/dictation-report/languages?user_id=${encodeURIComponent(this._selectedUserId)}`, {
                method: 'GET',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const js = await res.json().catch(() => null);
            if (js && js.success && Array.isArray(js.languages)) {
                this._languagesData = js.languages;
            }
        } catch (e) {
            this._languagesData = [];
        }
    }

    async renderSelects() {
        const container = document.getElementById('activityTrackerSelects');
        if (!container) return;

        const groupSel = document.createElement('select');
        groupSel.className = 'dictation-report-select';
        groupSel.title = 'Группа';

        const userSel = document.createElement('select');
        userSel.className = 'dictation-report-select';
        userSel.title = 'Пользователь';

        const langSel = document.createElement('select');
        langSel.className = 'dictation-report-select';
        langSel.title = 'Язык';

        const fillGroupSelect = () => {
            groupSel.innerHTML = '';
            for (const g of (Array.isArray(this._groups) ? this._groups : [])) {
                const opt = document.createElement('option');
                opt.value = String(g.id ?? 'self');
                opt.textContent = g.title || 'Без названия';
                groupSel.appendChild(opt);
            }
            groupSel.value = String(this._selectedGroupId);
        };

        const fillUserSelect = () => {
            const group = this._findGroupById(this._selectedGroupId);
            const users = (group && Array.isArray(group.users)) ? group.users : [];
            this._users = users;
            userSel.innerHTML = '';
            for (const u of users) {
                const opt = document.createElement('option');
                opt.value = String(u.id);
                opt.textContent = u.username || `User #${u.id}`;
                userSel.appendChild(opt);
            }
            if (users.length > 0) {
                if (this._selectedUserId == null || !users.some(u => String(u.id) === String(this._selectedUserId))) {
                    this._selectedUserId = users[0].id;
                }
                userSel.value = String(this._selectedUserId);
            } else {
                this._selectedUserId = null;
            }
        };

        const fillLanguageSelect = async () => {
            langSel.innerHTML = '';
            const allOpt = document.createElement('option');
            allOpt.value = '';
            allOpt.textContent = 'Все языки';
            langSel.appendChild(allOpt);

            if (this._selectedUserId == null) {
                langSel.value = '';
                this._selectedLanguageCode = '';
                return;
            }

            await this.ensureUserLanguagesLoaded();
            for (const l of (Array.isArray(this._languagesData) ? this._languagesData : [])) {
                const opt = document.createElement('option');
                opt.value = l.code || '';
                opt.textContent = l.label || (l.code || '').toUpperCase();
                langSel.appendChild(opt);
            }

            const codes = Array.from(langSel.options).map(o => o.value);
            if (!codes.includes(String(this._selectedLanguageCode || ''))) {
                this._selectedLanguageCode = '';
            }
            langSel.value = String(this._selectedLanguageCode || '');
        };

        groupSel.addEventListener('change', async () => {
            this._selectedGroupId = groupSel.value;
            this._selectedUserId = null;
            this._selectedLanguageCode = '';
            this._languagesData = null;
            fillUserSelect();
            await fillLanguageSelect();
            await this.reloadData({ force: true });
        });

        userSel.addEventListener('change', async () => {
            this._selectedUserId = userSel.value ? Number(userSel.value) : null;
            this._selectedLanguageCode = '';
            this._languagesData = null;
            await fillLanguageSelect();
            await this.reloadData({ force: true });
        });

        langSel.addEventListener('change', () => {
            this._selectedLanguageCode = langSel.value || '';
            this.reloadData({ force: true });
        });

        fillGroupSelect();
        fillUserSelect();
        await fillLanguageSelect();

        container.innerHTML = '';
        container.appendChild(groupSel);
        container.appendChild(userSel);
        container.appendChild(langSel);
    }

    async _mountFilterPanel(container) {
        const target = container || document.getElementById('activityTrackerSelects');
        if (!target || typeof ReportFilterPanel === 'undefined') return;
        if (this._filterPanel) {
            this._filterPanel.render();
            return;
        }
        this._filterPanel = new ReportFilterPanel({
            container: target,
            withLanguage: true,
            onChange: ({ userId, languageCode }) => {
                this._selectedUserId = (userId != null) ? Number(userId) : null;
                this._selectedLanguageCode = languageCode || '';
                this._languagesData = null;
                this.reloadData({ force: true });
            }
        });
        await this._filterPanel.init({
            userId: this._selectedUserId,
            groupId: this._selectedGroupId,
            languageCode: this._selectedLanguageCode,
        });
        this._selectedUserId = (this._filterPanel.getSelectedUserId() != null)
            ? Number(this._filterPanel.getSelectedUserId())
            : null;
        this._selectedLanguageCode = this._filterPanel.getSelectedLanguageCode() || '';
    }

    renderYear() {
        const year = Number(this.selectedYear) || (new Date()).getFullYear();
        const yearLabel = document.getElementById('activityTrackerYearLabel');
        if (yearLabel) yearLabel.textContent = String(year);

        const root = document.getElementById('activityTrackerGrid');
        if (!root) return;

        const weeks = this.buildYearWeeks(year);
        const monthMarkers = this.buildMonthMarkers(year, weeks);

        const monthParts = [];
        monthParts.push(`<div class="reports-tracker-months" style="grid-template-columns: 40px repeat(${weeks.length}, 12px);">`);
        monthParts.push('<div></div>');
        let lastM = '';
        for (let w = 0; w < weeks.length; w++) {
            const m = monthMarkers[w];
            if (m && m !== lastM) {
                monthParts.push(`<div class="reports-tracker-month">${this.escapeHtml(m)}</div>`);
                lastM = m;
            } else {
                monthParts.push('<div></div>');
            }
        }
        monthParts.push('</div>');

        const weekdays = ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'];
        const dayParts = [];
        dayParts.push(`<div class="reports-tracker-days" style="grid-template-columns: 40px repeat(${weeks.length}, 12px);">`);
        for (let d = 0; d < 7; d++) {
            dayParts.push(`<div class="reports-tracker-weekday">${this.escapeHtml(weekdays[d])}</div>`);
            for (let w = 0; w < weeks.length; w++) {
                const day = weeks[w][d];
                if (!day) {
                    dayParts.push('<div></div>');
                    continue;
                }
                const isInYear = day.getFullYear() === year;
                const iso = this.formatIsoLocal(day);
                if (!isInYear) {
                    dayParts.push(`<div class="reports-tracker-cell reports-tracker-cell--out" title="${this.escapeHtml(iso)}"></div>`);
                    continue;
                }

                const row = (this._dataDaysByIso && this._dataDaysByIso[iso]) ? this._dataDaysByIso[iso] : null;
                const ms = row && row.ms != null ? Number(row.ms) || 0 : 0;
                const money = row && row.money_dt != null ? Number(row.money_dt) || 0 : 0;
                const mistakes = row && row.mistakes != null ? Number(row.mistakes) || 0 : 0;
                const chars = row && row.chars != null ? Number(row.chars) || 0 : 0;
                const minutes = ms / 60000;
                let cls = 'reports-tracker-cell';
                if (minutes > 0 && minutes < 15) {
                    cls += ' reports-tracker-cell--white';
                } else if (minutes >= 15) {
                    const capped = Math.min(180, minutes);
                    const idx = Math.min(12, Math.floor((capped - 15) / 15) + 1);
                    cls += ` reports-tracker-cell--l${idx}`;
                }
                const title = `${iso} ${this.formatDurationHMS(ms)} $${money} 🐛${mistakes}/${chars}`;
                const active = (this._selectedIso && this._selectedIso === iso) ? ' reports-tracker-cell--active' : '';
                dayParts.push(`<div class="${cls}${active}" data-iso="${this.escapeHtml(iso)}" title="${this.escapeHtml(title)}"></div>`);
            }
        }
        dayParts.push('</div>');

        root.innerHTML = `${monthParts.join('')}${dayParts.join('')}`;
        this.renderSelectedDetails();
    }

    buildYearWeeks(year) {
        const jan1 = new Date(year, 0, 1);
        const day = jan1.getDay();
        const mondayIndex = (day + 6) % 7;
        const start = new Date(jan1);
        start.setDate(jan1.getDate() - mondayIndex);

        const weeks = [];
        const cursor = new Date(start);
        for (let w = 0; w < 54; w++) {
            const week = [];
            for (let d = 0; d < 7; d++) {
                week.push(new Date(cursor));
                cursor.setDate(cursor.getDate() + 1);
            }
            weeks.push(week);
        }

        let lastIdx = weeks.length - 1;
        while (lastIdx >= 0) {
            const wk = weeks[lastIdx];
            const anyInYear = wk.some(dt => dt && dt.getFullYear && dt.getFullYear() === year);
            if (anyInYear) break;
            lastIdx--;
        }
        return weeks.slice(0, lastIdx + 1);
    }

    buildMonthMarkers(year, weeks) {
        const labels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const markers = new Array(weeks.length).fill('');
        for (let m = 0; m < 12; m++) {
            const first = new Date(year, m, 1);
            let idx = -1;
            for (let w = 0; w < weeks.length; w++) {
                const wk = weeks[w];
                if (!wk) continue;
                const has = wk.some(dt => dt && dt.getFullYear() === year && dt.getMonth() === m);
                if (has) {
                    idx = w;
                    break;
                }
            }
            if (idx >= 0) markers[idx] = labels[m];
        }
        return markers;
    }

    escapeHtml(text) {
        return String(text || '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#39;');
    }

    async show() {
        if (!this.modal) {
            this.createModal();
        }

        // Show modal immediately (avoid "appears later" effect).
        this.modal.style.display = 'flex';
        // Render an empty year grid immediately, then load data in background.
        try {
            this.renderYear();
            this.updateYearButtons();
        } catch (e) {
        }

        // Load groups and render the unified filter panel (group → user → language + admin tab).
        (async () => {
            try {
                await this.ensureGroupsLoaded();
                await this._mountFilterPanel();
            } catch (e) {
            }

            try {
                if (typeof lucide !== 'undefined') {
                    lucide.createIcons({ root: this.modal });
                }
            } catch (e) {
            }

            try {
                await this.reloadData({ force: true });
            } catch (e) {
            }
        })();
    }

    static async open(activityHistory) {
        const rep = new ActivityTrackerReport(activityHistory);
        await rep.show();
    }
}


/**
 * Отчёт по диктантам — иерархическая таблица: язык → книга → раздел → диктант → упражнение.
 * Слева блок диктантов, справа — колонки повторений (1, 2, 3…).
 * В каждой ячейке: время, деньги, ошибки/символы (настраиваемые чекбоксы).
 */
class DictationReport {
    constructor() {
        this._modalId = 'dictation-report-modal';
        this._token = null;
        this._groups = [];
        this._users = [];
        this._selfId = null;
        this._selectedGroupId = null;
        this._selectedUserId = null;
        this._selectedLanguageCode = '';
        this._languagesData = null;
        this._startDate = null;
        this._endDate = null;
        this._showTime = true;
        this._showMoney = true;
        this._showErrors = true;
        this._showBooks = false;
        this._loading = false;
    }

    /* ---------- helpers ---------- */

    getToken() {
        if (this._token) return this._token;
        try {
            // Пробуем через UserManager
            if (typeof window !== 'undefined' && window.UM && window.UM.token) {
                this._token = window.UM.token;
                return this._token;
            }
            // Пробуем из localStorage (ключ jwt_token)
            const raw = localStorage.getItem('jwt_token');
            if (raw) {
                this._token = raw;
                return this._token;
            }
        } catch (e) { /* ignore */ }
        return this._token;
    }

    escapeHtml(v) {
        if (v == null) return '';
        return String(v)
            .replace(/&/g, '&')
            .replace(/</g, '<')
            .replace(/>/g, '>')
            .replace(/"/g, '"')
            .replace(/'/g, '&#039;');
    }

    t(key) {
        const fullKey = 'dictation_report.' + key;
        try {
            if (window.I18n && typeof window.I18n.t === 'function') {
                const v = window.I18n.t(fullKey);
                if (v && v !== fullKey) return v;
            }
        } catch (e) {}
        const ru = {
            title: 'Отчет по диктантам',
            close: 'Закрыть',
            refresh: 'Обновить',
            show_books: 'Отображать книги',
            from: 'С',
            to: 'По',
            time: 'Время',
            money: 'Деньги',
            errors: 'Ошибки/символы',
            no_data: 'Нет данных за выбранный период',
            loading: 'Загрузка...',
            auth_error: 'Ошибка авторизации',
            select_dates: 'Выберите даты',
            load_error: 'Ошибка загрузки',
            network_error: 'Ошибка сети',
            column_dictation: 'Диктант',
            column_total: 'Итого',
            unfinished: '↳ незаконченные',
            all_languages: 'Все языки',
            language: 'Язык',
            no_title: 'Без названия',
            exercise: 'Упражнение',
        };
        return ru[key] || fullKey;
    }

    formatDateForInput(dt) {
        if (!dt) return '';
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, '0');
        const d = String(dt.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    formatDurationHhMmSs(ms) {
        if (!ms || ms <= 0) return '';
        const totalSec = Math.floor(ms / 1000);
        const h = Math.floor(totalSec / 3600);
        const m = Math.floor((totalSec % 3600) / 60);
        const s = totalSec % 60;
        if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        return `${m}:${String(s).padStart(2, '0')}`;
    }

    formatMoney(val) {
        if (val == null || val === 0) return '—';
        return String(val);
    }

    formatSymbols(val) {
        if (val == null || val === 0) return '—';
        return String(val);
    }

    avatarUrlForUser(userId) {
        return `/user/api/avatar?user_id=${userId}&size=small`;
    }

    /* ---------- cascading selects (group → user → language) ---------- */

    async ensureGroupsLoaded() {
        if (this._groups.length > 0) return;
        const token = this.getToken();
        if (!token) return;
        try {
            const res = await fetch('/api/statistics/dictation-report/groups', {
                method: 'GET',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const js = await res.json().catch(() => null);
            if (js && js.success && Array.isArray(js.groups)) {
                this._groups = js.groups;
                this._selfId = js.self_id || null;
                // Первая группа — персональная группа самого пользователя.
                if (this._groups.length > 0 && this._selectedGroupId == null) {
                    this._selectedGroupId = String(this._groups[0].id ?? 'self');
                }
            } else {
                console.warn('[DictationReport] Ошибка загрузки групп:', js?.error || 'неизвестная ошибка');
            }
        } catch (e) {
            console.warn('[DictationReport] Failed to load groups for dictation report', e);
        }
    }

    _findGroupById(id) {
        return this._groups.find(g => String(g.id ?? 'self') === String(id)) || null;
    }

    _renderSelects(container) {
        container.innerHTML = '';
        const wrapper = document.createElement('div');
        wrapper.className = 'dictation-report-selects';

        // Группа
        const groupSel = document.createElement('select');
        groupSel.className = 'dictation-report-select';
        groupSel.title = 'Группа';

        // Пользователь
        const userSel = document.createElement('select');
        userSel.className = 'dictation-report-select';
        userSel.title = 'Пользователь';

        // Язык
        const langSel = document.createElement('select');
        langSel.className = 'dictation-report-select';
        langSel.title = 'Язык';

        const fillGroupSelect = () => {
            groupSel.innerHTML = '';
            for (const g of this._groups) {
                const opt = document.createElement('option');
                opt.value = String(g.id ?? 'self');
                opt.textContent = g.title || 'Без названия';
                groupSel.appendChild(opt);
            }
            groupSel.value = String(this._selectedGroupId);
        };

        const fillUserSelect = () => {
            const group = this._findGroupById(this._selectedGroupId);
            const users = (group && Array.isArray(group.users)) ? group.users : [];
            this._users = users;
            userSel.innerHTML = '';
            for (const u of users) {
                const opt = document.createElement('option');
                opt.value = String(u.id);
                opt.textContent = u.username || `User #${u.id}`;
                userSel.appendChild(opt);
            }
            if (users.length > 0) {
                if (this._selectedUserId == null || !users.some(u => String(u.id) === String(this._selectedUserId))) {
                    this._selectedUserId = users[0].id;
                }
                userSel.value = String(this._selectedUserId);
            } else {
                this._selectedUserId = null;
            }
        };

        const fillLanguageSelect = async () => {
            langSel.innerHTML = '';

            // «Все языки» всегда доступен.
            const allOpt = document.createElement('option');
            allOpt.value = '';
            allOpt.textContent = 'Все языки';
            langSel.appendChild(allOpt);

            if (!this._selectedUserId) {
                langSel.value = '';
                this._selectedLanguageCode = '';
                return;
            }

            const token = this.getToken();
            if (!token) return;

            try {
                const res = await fetch(`/api/statistics/dictation-report/languages?user_id=${encodeURIComponent(this._selectedUserId)}`, {
                    method: 'GET',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                const js = await res.json().catch(() => null);
                if (js && js.success && Array.isArray(js.languages)) {
                    this._languagesData = js.languages;
                    for (const l of js.languages) {
                        const opt = document.createElement('option');
                        opt.value = l.code || '';
                        opt.textContent = l.label || (l.code || '').toUpperCase();
                        langSel.appendChild(opt);
                    }
                }
            } catch (e) {
                console.warn('[DictationReport] Failed to load languages', e);
            }

            const codes = Array.from(langSel.options).map(o => o.value);
            if (!codes.includes(String(this._selectedLanguageCode || ''))) {
                this._selectedLanguageCode = '';
            }
            langSel.value = String(this._selectedLanguageCode || '');
        };

        groupSel.addEventListener('change', async () => {
            this._selectedGroupId = groupSel.value;
            this._selectedUserId = null;
            this._selectedLanguageCode = '';
            fillUserSelect();
            await fillLanguageSelect();
            this._loadData();
        });

        userSel.addEventListener('change', async () => {
            this._selectedUserId = userSel.value ? Number(userSel.value) : null;
            this._selectedLanguageCode = '';
            await fillLanguageSelect();
            this._loadData();
        });

        langSel.addEventListener('change', () => {
            this._selectedLanguageCode = langSel.value || '';
            this._loadData();
        });

        fillGroupSelect();
        fillUserSelect();
        fillLanguageSelect();

        wrapper.appendChild(groupSel);
        wrapper.appendChild(userSel);
        wrapper.appendChild(langSel);
        container.appendChild(wrapper);
    }

    async _mountFilterPanel(container) {
        const target = container || this._userPickerContainer;
        if (!target || typeof ReportFilterPanel === 'undefined') return;
        if (this._filterPanel) {
            this._filterPanel.render();
            await this._refreshResultRow();
            return;
        }
        this._filterPanel = new ReportFilterPanel({
            container: target,
            withLanguage: false,
            onChange: ({ userId }) => {
                this._selectedUserId = (userId != null) ? Number(userId) : null;
                this._selectedLanguageCode = '';
                this._languagesData = null;
                this._refreshResultRow();
                this._loadData();
            }
        });
        await this._filterPanel.init({
            userId: this._selectedUserId,
            groupId: this._selectedGroupId,
            languageCode: this._selectedLanguageCode,
        });
        this._selectedUserId = (this._filterPanel.getSelectedUserId() != null)
            ? Number(this._filterPanel.getSelectedUserId())
            : null;
        this._selectedLanguageCode = '';
        await this._refreshResultRow();
    }

    _refreshResultRow() {
        if (!this._resultLabel) return;
        const u = this._filterPanel ? this._filterPanel.getSelectedUser() : null;
        if (!u) {
            this._resultLabel.innerHTML = '';
            this._fillResultLanguage();
            return;
        }
        const email = u.email ? this.escapeHtml(u.email) : '';
        const name = u.username ? this.escapeHtml(u.username) : '';
        if (email && name) {
            this._resultLabel.innerHTML = `${email} (<strong>${name}</strong>)`;
        } else if (name) {
            this._resultLabel.innerHTML = `<strong>${name}</strong>`;
        } else if (email) {
            this._resultLabel.innerHTML = email;
        } else {
            this._resultLabel.innerHTML = '';
        }
        this._fillResultLanguage();
    }

    async _fillResultLanguage() {
        const sel = this._langSelect;
        if (!sel) return;
        sel.innerHTML = '';
        const allOpt = document.createElement('option');
        allOpt.value = '';
        allOpt.textContent = this.t('all_languages');
        sel.appendChild(allOpt);

        const uid = this._selectedUserId;
        if (uid == null) {
            sel.value = '';
            this._selectedLanguageCode = '';
            return;
        }
        const token = this.getToken();
        if (!token) return;
        try {
            const res = await fetch(`/api/statistics/dictation-report/languages?user_id=${encodeURIComponent(uid)}`, {
                method: 'GET',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const js = await res.json().catch(() => null);
            if (js && js.success && Array.isArray(js.languages)) {
                this._languagesData = js.languages;
                for (const l of js.languages) {
                    const opt = document.createElement('option');
                    opt.value = l.code || '';
                    opt.textContent = l.label || (l.code || '').toUpperCase();
                    sel.appendChild(opt);
                }
            }
        } catch (e) {
            console.warn('[DictationReport] Failed to load languages', e);
        }
        const codes = Array.from(sel.options).map(o => o.value);
        if (!codes.includes(String(this._selectedLanguageCode || ''))) {
            this._selectedLanguageCode = '';
        }
        sel.value = String(this._selectedLanguageCode || '');
    }

    /* ---------- modal ---------- */

    createModal() {
        const existing = document.getElementById(this._modalId);
        if (existing) return;

        const modal = document.createElement('div');
        modal.id = this._modalId;
        modal.className = 'modal dictation-report-modal';
        modal.style.cssText = `
            position: fixed; left: 0; top: 0; width: 100%; height: 100%;
            align-items: flex-start; justify-content: center;
            background-color: var(--overlay, rgba(0,0,0,0.5)); backdrop-filter: blur(4px);
            overflow: hidden; z-index: 10150; padding-top: 20px;
        `;

        const content = document.createElement('div');
        content.className = 'modal-content statistics-modal-content';
        content.style.cssText = `
            max-width: 95vw; width: 1400px; margin: 0 auto;
            display: flex; flex-direction: column;
            max-height: calc(100vh - 20px - var(--sw-status-bar-height, 0px) - 5mm);
        `;

        // Строка 1: заголовок + период (слева) и крестик (справа)
        const header = document.createElement('div');
        header.className = 'dictation-report-header';

        const headerLeft = document.createElement('div');
        headerLeft.className = 'dictation-report-header-left';

        const title = document.createElement('h2');
        title.className = 'reports-modal-title';
        title.textContent = this.t('title');

        // Период — сразу после названия, переносится вниз под название при сужении окна.
        // Разделитель «—» не требует локализации.
        const dateRange = document.createElement('div');
        dateRange.className = 'dictation-report-date-range';

        const dateFromInput = document.createElement('input');
        dateFromInput.type = 'date';
        dateFromInput.id = 'dictation-report-date-from';
        const now = new Date();
        dateFromInput.value = this.formatDateForInput(now);

        const dateSep = document.createElement('span');
        dateSep.textContent = '—';
        dateSep.style.cssText = 'font-size: 14px; font-weight: 600; color: var(--text-secondary, rgba(31, 41, 51, 0.7));';

        const dateToInput = document.createElement('input');
        dateToInput.type = 'date';
        dateToInput.id = 'dictation-report-date-to';
        dateToInput.value = this.formatDateForInput(now);

        // Защита от «нереальных» дат: ограничиваем диапазон выбора.
        if (window.DateRangeUtils) {
            DateRangeUtils.applyLimits(dateFromInput);
            DateRangeUtils.applyLimits(dateToInput);
        }

        dateRange.appendChild(dateFromInput);
        dateRange.appendChild(dateSep);
        dateRange.appendChild(dateToInput);

        headerLeft.appendChild(title);
        headerLeft.appendChild(dateRange);

        const closeBtn = document.createElement('button');
        closeBtn.className = 'close-statistics-btn';
        closeBtn.type = 'button';
        closeBtn.title = this.t('close');
        const closeIcon = document.createElement('i');
        closeIcon.setAttribute('data-lucide', 'x');
        closeBtn.appendChild(closeIcon);
        closeBtn.addEventListener('click', () => this.hide());

        header.appendChild(headerLeft);
        header.appendChild(closeBtn);

        // Строка 3: панель отборов (ReportFilterPanel)
        const filterContainer = document.createElement('div');
        filterContainer.id = 'dictation-report-user-picker';

        // Строка 4: результат отбора + кнопка языков
        const resultRow = document.createElement('div');
        resultRow.className = 'dictation-report-result-row';

        const resultLabel = document.createElement('div');
        resultLabel.className = 'dictation-report-result-label';

        const langWrap = document.createElement('div');
        langWrap.className = 'dictation-report-selects dictation-report-lang-wrap';
        const langSel = document.createElement('select');
        langSel.className = 'dictation-report-select';
        langSel.title = this.t('language');
        langWrap.appendChild(langSel);
        langSel.addEventListener('change', () => {
            this._selectedLanguageCode = langSel.value || '';
            this._loadData();
        });

        resultRow.appendChild(resultLabel);
        resultRow.appendChild(langWrap);

        // Строка 5: слева тумблеры (время/деньги/ошибки), справа книги + обновить
        const optionsRow = document.createElement('div');
        optionsRow.className = 'dictation-report-options-row';

        const colOptions = document.createElement('div');
        colOptions.className = 'dictation-report-column-options';

        const timeOpt = this._makeColOption('time', 'clock', this.t('time'), this._showTime);
        const moneyOpt = this._makeColOption('money', 'dollar-sign', this.t('money'), this._showMoney);
        const errorsOpt = this._makeColOption('errors', 'bug', this.t('errors'), this._showErrors);

        timeOpt.querySelector('input').addEventListener('change', (e) => {
            this._showTime = e.target.checked;
            this._renderTable();
        });
        moneyOpt.querySelector('input').addEventListener('change', (e) => {
            this._showMoney = e.target.checked;
            this._renderTable();
        });
        errorsOpt.querySelector('input').addEventListener('change', (e) => {
            this._showErrors = e.target.checked;
            this._renderTable();
        });

        colOptions.appendChild(timeOpt);
        colOptions.appendChild(moneyOpt);
        colOptions.appendChild(errorsOpt);

        const rightOptions = document.createElement('div');
        rightOptions.className = 'dictation-report-options-right';

        // Флаг «Отображать книги»
        const booksToggle = document.createElement('button');
        booksToggle.className = 'dictation-report-books-toggle';
        booksToggle.type = 'button';
        booksToggle.title = this.t('show_books');
        const booksIcon = document.createElement('i');
        booksIcon.setAttribute('data-lucide', this._showBooks ? 'circle-check-big' : 'circle');
        const booksLabel = document.createElement('span');
        booksLabel.textContent = this.t('show_books');
        booksToggle.appendChild(booksIcon);
        booksToggle.appendChild(booksLabel);
        if (this._showBooks) booksToggle.classList.add('active');
        booksToggle.addEventListener('click', () => {
            this._showBooks = !this._showBooks;
            booksToggle.classList.toggle('active', this._showBooks);
            booksIcon.setAttribute('data-lucide', this._showBooks ? 'circle-check-big' : 'circle');
            if (typeof lucide !== 'undefined') lucide.createIcons({ root: booksToggle });
            this._renderTable();
        });

        // Кнопка «Обновить»
        const refreshBtn = document.createElement('button');
        refreshBtn.className = 'dictation-report-refresh-btn';
        refreshBtn.title = this.t('refresh');
        refreshBtn.type = 'button';
        const refreshIcon = document.createElement('i');
        refreshIcon.setAttribute('data-lucide', 'rotate-cw');
        refreshBtn.appendChild(refreshIcon);
        refreshBtn.addEventListener('click', () => this._onRefresh());

        rightOptions.appendChild(booksToggle);
        rightOptions.appendChild(refreshBtn);

        optionsRow.appendChild(colOptions);
        optionsRow.appendChild(rightOptions);

        // Body (table wrapper)
        const body = document.createElement('div');
        body.className = 'statistics-content reports-modal-body';
        const tableWrapper = document.createElement('div');
        tableWrapper.id = 'dictation-report-table-wrapper';
        tableWrapper.className = 'dictation-report-table-wrapper';
        body.appendChild(tableWrapper);

        content.appendChild(header);
        content.appendChild(filterContainer);
        content.appendChild(resultRow);
        content.appendChild(optionsRow);
        content.appendChild(body);
        modal.appendChild(content);
        document.body.appendChild(modal);

        if (typeof lucide !== 'undefined') {
            lucide.createIcons({ root: content });
        }

        // Date change handlers
        dateFromInput.addEventListener('change', () => this._onDateChange());
        dateToInput.addEventListener('change', () => this._onDateChange());

        // Store refs
        this._modal = modal;
        this._tableWrapper = tableWrapper;
        this._dateFromInput = dateFromInput;
        this._dateToInput = dateToInput;
        this._userPickerContainer = filterContainer;
        this._resultLabel = resultLabel;
        this._langSelect = langSel;
    }

    _makeColOption(id, iconName, label, checked) {
        const labelEl = document.createElement('label');
        labelEl.className = 'col-option';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checked;
        const icon = document.createElement('i');
        icon.setAttribute('data-lucide', iconName);
        labelEl.appendChild(cb);
        labelEl.appendChild(icon);
        labelEl.appendChild(document.createTextNode(label));
        return labelEl;
    }

    /* ---------- show / hide ---------- */

    async show() {
        this.createModal();
        this._modal.style.display = 'flex';

        // Load groups and render the unified filter panel (group → user → language + admin tab).
        await this.ensureGroupsLoaded();
        try {
            await this._mountFilterPanel(this._userPickerContainer);
        } catch (e) {
        }
        await this._refreshResultRow();
        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }

        await this._loadData();
    }

    hide() {
        if (this._modal) {
            this._modal.style.display = 'none';
        }
    }

    /* ---------- data loading ---------- */

    _onDateChange() {
        this._loadData();
    }

    _onRefresh() {
        this._loadData();
    }

    async _loadData() {
        if (this._loading) return;
        this._loading = true;

        const wrapper = this._tableWrapper;
        wrapper.innerHTML = `
            <div class="dictation-report-loading">
                <i data-lucide="loader-2"></i>
                <span>${this.t('loading')}</span>
            </div>
        `;
        if (typeof lucide !== 'undefined') {
            lucide.createIcons({ root: wrapper });
        }

        const token = this.getToken();
        if (!token) {
            wrapper.innerHTML = `<div class="dictation-report-empty"><p>${this.t('auth_error')}</p></div>`;
            this._loading = false;
            return;
        }

        // Всегда синхронизируем выбранного пользователя с панелью отборов:
        // при смене даты пересчёт должен идти по человеку из фильтра,
        // а не по владельцу отчёта (лейба отбора может показывать другого).
        if (this._filterPanel) {
            try {
                const uid = this._filterPanel.getSelectedUserId();
                this._selectedUserId = (uid != null) ? Number(uid) : null;
            } catch (e) {
            }
        }

        // Защита от «нереальных» дат: нормализуем диапазон перед запросом.
        if (window.DateRangeUtils && this._dateFromInput && this._dateToInput) {
            DateRangeUtils.normalizeRange(this._dateFromInput, this._dateToInput);
        }

        const userId = this._selectedUserId;
        const startDate = this._dateFromInput ? this._dateFromInput.value : '';
        const endDate = this._dateToInput ? this._dateToInput.value : '';

        if (!startDate || !endDate) {
            wrapper.innerHTML = `<div class="dictation-report-empty"><p>${this.t('select_dates')}</p></div>`;
            this._loading = false;
            return;
        }

        try {
            const res = await fetch('/api/statistics/dictation-report/data', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    user_id: userId,
                    start_date: startDate,
                    end_date: endDate,
                    language_code: this._selectedLanguageCode || ''
                })
            });
            const js = await res.json().catch(() => null);
            if (js && js.success) {
                this._data = js.languages || [];
                this._renderTable();
            } else {
                let errMsg = js?.error || this.t('load_error');
                if (js?.traceback) {
                    errMsg += '<br><br><pre style="font-size:11px;text-align:left;background: var(--bg-error, #fdd);padding:8px;border-radius:4px;max-height:300px;overflow:auto;">' + this.escapeHtml(js.traceback) + '</pre>';
                }
                wrapper.innerHTML = `<div class="dictation-report-empty"><p>${errMsg}</p></div>`;
                console.error('[DictationReport] Ошибка сервера:', js);
            }
        } catch (e) {
            wrapper.innerHTML = `<div class="dictation-report-empty"><p>${this.t('network_error')}</p></div>`;
            console.warn('DictationReport load error', e);
        } finally {
            this._loading = false;
        }
    }

    /* ---------- table rendering ---------- */

    _renderTable() {
        const wrapper = this._tableWrapper;
        if (!this._data || this._data.length === 0) {
            wrapper.innerHTML = `
                <div class="dictation-report-empty">
                    <i data-lucide="file-text"></i>
                    <p>${this.t('no_data')}</p>
                </div>
            `;
            if (typeof lucide !== 'undefined') {
                lucide.createIcons({ root: wrapper });
            }
            return;
        }

        // Собираем уникальные номера попыток (number_successes) из всех упражнений.
        const attemptSet = new Set();
        for (const lang of this._data) {
            for (const book of (lang.books || [])) {
                const collectFromDictations = (dictations) => {
                    for (const d of (dictations || [])) {
                        for (const ex of (d.exercises || [])) {
                            for (const rep of (ex.repeats || [])) {
                                const a = Number(rep.attempt);
                                if (Number.isFinite(a) && a > 0) attemptSet.add(a);
                            }
                        }
                    }
                };
                collectFromDictations(book.dictations);
                for (const sec of (book.sections || [])) {
                    collectFromDictations(sec.dictations);
                }
            }
        }
        // Сортируем по возрастанию; колонки — реальные номера попыток (например 4 / 10 / 40).
        const attempts = Array.from(attemptSet).sort((a, b) => a - b);

        const table = document.createElement('table');
        table.className = 'dictation-report-table';

        // THEAD
        const thead = document.createElement('thead');
        const headerRow = document.createElement('tr');

        // First column: Dictation block
        const thDict = document.createElement('th');
        thDict.className = 'dictation-report-th-sticky';
        thDict.textContent = this.t('column_dictation');
        thDict.style.textAlign = 'left';
        headerRow.appendChild(thDict);

        // Totals column (right after the sticky first column)
        const thTotal = document.createElement('th');
        thTotal.className = 'dictation-report-total-header';
        thTotal.textContent = this.t('column_total');
        headerRow.appendChild(thTotal);

        // Value columns header (time, money, errors)
        const valueCols = [];
        if (this._showTime) valueCols.push('time');
        if (this._showMoney) valueCols.push('money');
        if (this._showErrors) valueCols.push('errors');

        // Колонка на каждый номер попытки.
        for (const a of attempts) {
            const th = document.createElement('th');
            th.className = 'repeat-header';
            th.textContent = String(a);
            headerRow.appendChild(th);
        }

        thead.appendChild(headerRow);
        table.appendChild(thead);

        // TBODY
        const tbody = document.createElement('tbody');

        // Аккумулятор для итоговой строки «Итого» внизу таблицы (только по столбцу «Итого»).
        const grand = {
            total: { lead_time: 0, money: 0, mistakes: 0, symbols: 0 },
        };

        const appendSpacerCells = (row) => {
            const totalTd = document.createElement('td');
            totalTd.className = 'dictation-report-total-cell';
            row.appendChild(totalTd);
            for (let i = 0; i < attempts.length; i++) {
                const td = document.createElement('td');
                td.textContent = '';
                row.appendChild(td);
            }
        };

        for (const lang of this._data) {
            // Language row
            const langRow = document.createElement('tr');
            langRow.className = 'level-language';
            const langTd = document.createElement('td');
            langTd.className = 'dictation-report-td-sticky';
            langTd.textContent = `🌐 ${(lang.language || '').toUpperCase()}`;
            langTd.style.textAlign = 'left';
            langRow.appendChild(langTd);
            appendSpacerCells(langRow);
            tbody.appendChild(langRow);

            for (const book of (lang.books || [])) {
                if (this._showBooks) {
                    // Book row
                    const bookRow = document.createElement('tr');
                    bookRow.className = 'level-book';
                    const bookTd = document.createElement('td');
                    bookTd.className = 'dictation-report-td-sticky';
                    bookTd.style.textAlign = 'left';

                    const bookCover = document.createElement('img');
                    bookCover.className = 'book-cover-thumb';
                    bookCover.src = book.cover_url || '';
                    bookCover.alt = '';
                    bookCover.onerror = function () { this.style.display = 'none'; };
                    bookTd.appendChild(bookCover);
                    bookTd.appendChild(document.createTextNode(book.title || this.t('no_title')));
                    bookRow.appendChild(bookTd);
                    appendSpacerCells(bookRow);
                    tbody.appendChild(bookRow);
                }

                // Dictations directly in book
                for (const d of (book.dictations || [])) {
                    this._appendDictationRow(tbody, d, valueCols, attempts, 'dictation', grand);
                }

                // Sections
                for (const sec of (book.sections || [])) {
                    if (this._showBooks) {
                        // Section row
                        const secRow = document.createElement('tr');
                        secRow.className = 'level-section';
                        const secTd = document.createElement('td');
                        secTd.className = 'dictation-report-td-sticky';
                        secTd.style.textAlign = 'left';
                        secTd.textContent = `📂 ${sec.title || this.t('no_title')}`;
                        secRow.appendChild(secTd);
                        appendSpacerCells(secRow);
                        tbody.appendChild(secRow);
                    }

                    for (const d of (sec.dictations || [])) {
                        this._appendDictationRow(tbody, d, valueCols, attempts, 'dictation', grand);
                    }
                }
            }
        }

        // Итоговая строка «Итого» внизу таблицы: сумма по каждому столбцу.
        const totalRow = document.createElement('tr');
        totalRow.className = 'level-total';
        const totalLabelTd = document.createElement('td');
        totalLabelTd.className = 'dictation-report-td-sticky';
        totalLabelTd.textContent = this.t('column_total');
        totalLabelTd.style.textAlign = 'left';
        totalLabelTd.style.fontWeight = '800';
        totalRow.appendChild(totalLabelTd);

        const grandTotalTd = document.createElement('td');
        grandTotalTd.className = 'dictation-report-total-cell';
        const grandLines = this._cellLines(grand.total);
        if (grandLines.some(l => l !== '')) {
            grandTotalTd.innerHTML = grandLines.map(l => `<div>${l}</div>`).join('');
        }
        totalRow.appendChild(grandTotalTd);

        for (const a of attempts) {
            const cell = document.createElement('td');
            cell.className = 'value-cell';
            totalRow.appendChild(cell);
        }
        tbody.appendChild(totalRow);

        table.appendChild(tbody);
        wrapper.innerHTML = '';
        wrapper.appendChild(table);
        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }
    }

    _cellLines(rep) {
        const lines = [];
        if (this._showTime) {
            const t = rep.lead_time || 0;
            lines.push(t > 0 ? this.formatDurationHhMmSs(t) : '');
        }
        if (this._showMoney) {
            const m = rep.money || 0;
            lines.push(m > 0 ? `$${m}` : '');
        }
        if (this._showErrors) {
            lines.push(`${rep.mistakes || 0}/${rep.symbols || 0}`);
        }
        return lines;
    }

    _appendDictationRow(tbody, d, valueCols, attempts, level, grand) {
        const exercises = d.exercises || [];

        const emptyCellLines = () => ({
            lead_time: 0, money: 0, mistakes: 0, symbols: 0,
        });
        const sumReps = (reps) => {
            const t = emptyCellLines();
            for (const rep of (reps || [])) {
                t.lead_time += rep.lead_time || 0;
                t.money += rep.money || 0;
                t.mistakes += rep.mistakes || 0;
                t.symbols += rep.symbols || 0;
            }
            return t;
        };
        const attemptKey = (rep, idx) => {
            const a = Number(rep.attempt);
            return Number.isFinite(a) && a > 0 ? a : idx + 1;
        };
        const accumulateGrand = (rep) => {
            if (!grand) return;
            grand.total.lead_time += rep.lead_time || 0;
            grand.total.money += rep.money || 0;
            grand.total.mistakes += rep.mistakes || 0;
            grand.total.symbols += rep.symbols || 0;
        };

        if (exercises.length === 0) {
            // Dictation without exercises — одна строка, без попыток
            const row = document.createElement('tr');
            row.className = 'level-dictation';
            const td = document.createElement('td');
            td.className = 'dictation-report-td-sticky';
            td.style.textAlign = 'left';

            const cover = document.createElement('img');
            cover.className = 'dict-cover-thumb';
            cover.src = d.cover_url || '';
            cover.alt = '';
            cover.onerror = function () { this.style.display = 'none'; };
            td.appendChild(cover);
            td.appendChild(document.createTextNode(d.title || this.t('no_title')));
            row.appendChild(td);

            const totalTd = document.createElement('td');
            totalTd.className = 'dictation-report-total-cell';
            row.appendChild(totalTd);

            for (let i = 0; i < attempts.length; i++) {
                const cell = document.createElement('td');
                cell.className = 'value-cell';
                row.appendChild(cell);
            }
            tbody.appendChild(row);
            return;
        }

        // Суммы по всему диктанту (все упражнения, включая «незаконченные») —
        // для строки-заголовка диктанта.
        const dictTotals = emptyCellLines();
        const addToDictTotals = (t) => {
            dictTotals.lead_time += t.lead_time || 0;
            dictTotals.money += t.money || 0;
            dictTotals.mistakes += t.mistakes || 0;
            dictTotals.symbols += t.symbols || 0;
        };
        for (const ex of exercises) {
            if (ex.is_unfinished) {
                addToDictTotals(ex.unfinished || emptyCellLines());
            } else {
                for (const rep of (ex.repeats || [])) {
                    addToDictTotals(rep);
                }
            }
        }

        const finished = exercises.filter(ex => !ex.is_unfinished);
        const unfinishedList = exercises.filter(ex => !!ex.is_unfinished);

        let headerRendered = false;

        const renderExerciseRow = (ex, asHeader) => {
            const isUnfinished = !!ex.is_unfinished;
            const repeats = isUnfinished ? [] : (ex.repeats || []);
            // Карта: номер попытки → повторение. Если attempt отсутствует,
            // используем порядковый номер (fallback для старых данных).
            const repByAttempt = new Map();
            repeats.forEach((rep, idx) => {
                repByAttempt.set(attemptKey(rep, idx), rep);
            });

            // Итог по конкретной строке: для «незаконченных» — накопленный
            // агрегат сессий без отметки окончания, иначе сумма повторов.
            let exTotals;
            if (isUnfinished) {
                const u = ex.unfinished || {};
                exTotals = {
                    lead_time: u.lead_time || 0,
                    money: u.money || 0,
                    mistakes: u.mistakes || 0,
                    symbols: u.symbols || 0,
                };
            } else {
                exTotals = sumReps(repeats);
            }

            const row = document.createElement('tr');
            const td = document.createElement('td');
            td.className = 'dictation-report-td-sticky';
            td.style.textAlign = 'left';

            if (asHeader) {
                // Заголовок диктанта (обложка + название).
                headerRendered = true;
                row.className = 'level-dictation';
                const cover = document.createElement('img');
                cover.className = 'dict-cover-thumb';
                cover.src = d.cover_url || '';
                cover.alt = '';
                cover.onerror = function () { this.style.display = 'none'; };
                td.appendChild(cover);
                td.appendChild(document.createTextNode(d.title || this.t('no_title')));
            } else if (isUnfinished) {
                row.className = 'level-exercise';
                td.textContent = this.t('unfinished');
            } else {
                row.className = 'level-exercise';
                td.textContent = `↳ ${ex.title || this.t('exercise')}`;
            }
            row.appendChild(td);

            // Колонка «Итого»: у заголовка диктанта — сумма по всему диктанту,
            // у строки «↳ ...» — сумма по этой строке.
            const totalTd = document.createElement('td');
            totalTd.className = 'dictation-report-total-cell';
            const totalForRow = asHeader ? dictTotals : exTotals;
            const totalLines = this._cellLines(totalForRow);
            if (totalLines.some(l => l !== '')) {
                totalTd.innerHTML = totalLines.map(l => `<div>${l}</div>`).join('');
            }
            row.appendChild(totalTd);

            // Колонки по номерам попыток. В каждой ячейке — строки: время, деньги, ош/символы.
            for (const a of attempts) {
                const cell = document.createElement('td');
                cell.className = 'value-cell';

                const rep = repByAttempt.get(a);
                if (rep) {
                    const lines = this._cellLines(rep);
                    const hasAny = lines.some(l => l !== '');
                    if (hasAny) {
                        cell.innerHTML = lines.map(l => `<div>${l}</div>`).join('');
                    }
                }

                row.appendChild(cell);
            }

            // Накопление в глобальный итог (нижняя строка «Итого»).
            if (isUnfinished) {
                accumulateGrand(exTotals);
            } else {
                repeats.forEach((rep) => accumulateGrand(rep));
            }

            tbody.appendChild(row);
        };

        // Завершённые упражнения: первое — заголовок диктанта.
        for (let i = 0; i < finished.length; i++) {
            renderExerciseRow(finished[i], i === 0 && !headerRendered);
        }
        // Строка «↳ незаконченные» (если завершённых нет — она становится заголовком диктанта).
        for (const ex of unfinishedList) {
            renderExerciseRow(ex, !headerRendered);
        }
    }

}
