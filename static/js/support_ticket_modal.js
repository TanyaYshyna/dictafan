/**
 * Виджет «Сообщение администратору» (support tickets).
 *
 * Логика плавающей кнопки и выезжающего окошка:
 *  - открытие/закрытие, переключение вкладок «Новое обращение» / «Мои обращения»;
 *  - авто-подстановка build (window.__APP_BUILD) и текущего URL;
 *  - отправка обращения (POST /api/support/tickets, Bearer JWT);
 *  - загрузка скриншотов по presigned PUT (Вариант А):
 *        POST /api/support/attachments/put-url  → {attachment_id, uploadUrl, headers}
 *        PUT  файла в R2 по uploadUrl с Content-Type
 *        POST /api/support/attachments/<id>/confirm
 *  - список «Мои обращения» (GET /api/support/tickets/mine) с раскрытием переписки;
 *  - работа только при наличии сети (navigator.onLine + обработка сетевых ошибок).
 */

(function () {
    'use strict';

    const MAX_ATTACHMENTS = 5;
    const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
    const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

    const CATEGORY_LABELS = {
        interface: 'Интерфейс / ошибка',
        content: 'Содержание диктанта',
        other: 'Другое',
    };

    const STATUS_LABELS = {
        open: 'Открыто',
        closed: 'Закрыто',
        rejected: 'Отклонено',
        duplicate: 'Дубликат',
    };

    class SupportTicketWidget {
        // --- i18n helper (fallback на русский) ---
        static t(key, fallback, params) {
            try {
                if (window.I18n && typeof window.I18n.t === 'function') {
                    const v = window.I18n.t(key, params);
                    if (v && v !== key) return v;
                }
            } catch (e) {
            }
            return (fallback != null) ? String(fallback) : String(key || '');
        }

        static getToken() {
            try {
                if (window.UM && typeof window.UM.getToken === 'function') {
                    const t = window.UM.getToken();
                    if (t) return t;
                }
            } catch (e) {
            }
            try {
                return localStorage.getItem('jwt_token') || '';
            } catch (e) {
                return '';
            }
        }

        static isOnline() {
            try {
                if (typeof navigator !== 'undefined' && 'onLine' in navigator) {
                    return navigator.onLine !== false;
                }
            } catch (e) {
            }
            return true;
        }

        // --- построение payload ---
        static getBuild() {
            try {
                const v = (window && window.__APP_BUILD) ? String(window.__APP_BUILD) : '';
                return v.trim();
            } catch (e) {
                return '';
            }
        }

        static getPageUrl() {
            try {
                return window.location.href;
            } catch (e) {
                return '';
            }
        }

        // Пытаемся вычислить dictation_id из URL: /dictation/123 или /dictation/dict_123
        static getDictationId() {
            try {
                const m = String(window.location.pathname || '').match(/\/dictation\/(?:dict_)?(\d+)/i);
                return m ? m[1] : '';
            } catch (e) {
                return '';
            }
        }

        // --- DOM ---
        static el(id) {
            return document.getElementById(id);
        }

        static ensureEls() {
            const ids = [
                'support-ticket-fab', 'support-ticket-panel', 'supportTicketCloseBtn',
                'supportTicketPanelTitle', 'supportTicketTabNew', 'supportTicketTabMine',
                'supportTicketViewNew', 'supportTicketViewMine',
                'supportTicketCategory', 'supportTicketSubject', 'supportTicketBody',
                'supportTicketAttachBtn', 'supportTicketFileInput',
                'supportTicketAttachments', 'supportTicketAttachHint', 'supportTicketAttachLabel',
                'supportTicketBuildValue', 'supportTicketUrlLabel',
                'supportTicketError', 'supportTicketSendBtn', 'supportTicketSendLabel',
                'supportTicketMyList',
                'supportTicketLabelCategory', 'supportTicketLabelSubject',
                'supportTicketLabelBody', 'supportTicketLabelAttachments',
            ];
            const missing = ids.filter((id) => !document.getElementById(id));
            if (missing.length) {
                throw new Error('support_ticket_modal.html not fully included: ' + missing.join(', '));
            }
        }

        constructor() {
            this.files = [];
            this.busy = false;
            this.init();
        }

        init() {
            SupportTicketWidget.ensureEls();

            this.fab = SupportTicketWidget.el('support-ticket-fab');
            this.panel = SupportTicketWidget.el('support-ticket-panel');
            this.closeBtn = SupportTicketWidget.el('supportTicketCloseBtn');
            this.tabNew = SupportTicketWidget.el('supportTicketTabNew');
            this.tabMine = SupportTicketWidget.el('supportTicketTabMine');
            this.viewNew = SupportTicketWidget.el('supportTicketViewNew');
            this.viewMine = SupportTicketWidget.el('supportTicketViewMine');
            this.category = SupportTicketWidget.el('supportTicketCategory');
            this.subject = SupportTicketWidget.el('supportTicketSubject');
            this.body = SupportTicketWidget.el('supportTicketBody');
            this.attachBtn = SupportTicketWidget.el('supportTicketAttachBtn');
            this.fileInput = SupportTicketWidget.el('supportTicketFileInput');
            this.attachments = SupportTicketWidget.el('supportTicketAttachments');
            this.attachHint = SupportTicketWidget.el('supportTicketAttachHint');
            this.attachLabel = SupportTicketWidget.el('supportTicketAttachLabel');
            this.buildValue = SupportTicketWidget.el('supportTicketBuildValue');
            this.urlLabel = SupportTicketWidget.el('supportTicketUrlLabel');
            this.error = SupportTicketWidget.el('supportTicketError');
            this.sendBtn = SupportTicketWidget.el('supportTicketSendBtn');
            this.sendLabel = SupportTicketWidget.el('supportTicketSendLabel');
            this.myList = SupportTicketWidget.el('supportTicketMyList');

            this.applyTranslations();
            this.fillMeta();
            this.bindEvents();
        }

        applyTranslations() {
            const set = (id, key, fallback) => {
                const el = SupportTicketWidget.el(id);
                if (el) el.textContent = SupportTicketWidget.t(key, fallback);
            };
            set('supportTicketPanelTitle', 'support_ticket.title', 'Сообщение администратору');
            set('supportTicketTabNew', 'support_ticket.tab_new', 'Новое обращение');
            set('supportTicketTabMine', 'support_ticket.tab_mine', 'Мои обращения');
            set('supportTicketLabelCategory', 'support_ticket.label_category', 'Категория');
            set('supportTicketLabelSubject', 'support_ticket.label_subject', 'Тема');
            set('supportTicketLabelBody', 'support_ticket.label_body', 'Описание');
            set('supportTicketLabelAttachments', 'support_ticket.label_attachments', 'Скриншоты');
            set('supportTicketAttachLabel', 'support_ticket.attach', 'Прикрепить скриншот');
            set('supportTicketAttachHint', 'support_ticket.attach_hint', 'PNG, JPG, WEBP, GIF — до 5 файлов');
            set('supportTicketSendLabel', 'support_ticket.send', 'Отправить');

            try {
                const cat = this.category;
                if (cat) {
                    const opts = cat.options;
                    for (let i = 0; i < opts.length; i++) {
                        const v = opts[i].value;
                        const label = SupportTicketWidget.t('support_ticket.category_' + v, CATEGORY_LABELS[v] || v);
                        opts[i].textContent = label;
                    }
                }
            } catch (e) {
            }
        }

        fillMeta() {
            const build = SupportTicketWidget.getBuild();
            if (this.buildValue) this.buildValue.textContent = build || '—';
            if (this.urlLabel) {
                this.urlLabel.textContent = SupportTicketWidget.t('support_ticket.url_auto', 'URL будет добавлен автоматически');
            }
        }

        bindEvents() {
            if (this.fab && !this.fab.__stBound) {
                this.fab.__stBound = true;
                this.fab.addEventListener('click', () => this.toggle());
            }
            if (this.closeBtn && !this.closeBtn.__stBound) {
                this.closeBtn.__stBound = true;
                this.closeBtn.addEventListener('click', () => this.close());
            }
            if (this.tabNew && !this.tabNew.__stBound) {
                this.tabNew.__stBound = true;
                this.tabNew.addEventListener('click', () => this.switchView('new'));
            }
            if (this.tabMine && !this.tabMine.__stBound) {
                this.tabMine.__stBound = true;
                this.tabMine.addEventListener('click', () => {
                    this.switchView('mine');
                    this.loadMine();
                });
            }
            if (this.attachBtn && !this.attachBtn.__stBound) {
                this.attachBtn.__stBound = true;
                this.attachBtn.addEventListener('click', () => {
                    if (this.fileInput) this.fileInput.click();
                });
            }
            if (this.fileInput && !this.fileInput.__stBound) {
                this.fileInput.__stBound = true;
                this.fileInput.addEventListener('change', (e) => this.handleFiles(e.target.files));
            }
            if (this.sendBtn && !this.sendBtn.__stBound) {
                this.sendBtn.__stBound = true;
                this.sendBtn.addEventListener('click', () => this.send());
            }

            // Esc закрывает окошко
            if (!this.__keyBound) {
                this.__keyBound = true;
                document.addEventListener('keydown', (e) => {
                    if (e.key === 'Escape' && this.isOpen()) this.close();
                });
            }
        }

        isOpen() {
            try {
                return this.panel && this.panel.getAttribute('aria-hidden') === 'false';
            } catch (e) {
                return false;
            }
        }

        open() {
            if (!this.panel) return;
            this.panel.setAttribute('aria-hidden', 'false');
            this.panel.classList.add('support-ticket-panel--open');
            if (this.fab) this.fab.classList.add('support-ticket-fab--hidden');
            this.refreshIcons();
        }

        close() {
            if (!this.panel) return;
            this.panel.setAttribute('aria-hidden', 'true');
            this.panel.classList.remove('support-ticket-panel--open');
            if (this.fab) this.fab.classList.remove('support-ticket-fab--hidden');
        }

        toggle() {
            if (this.isOpen()) this.close();
            else this.open();
        }

        switchView(view) {
            const isNew = view === 'new';
            if (this.viewNew) this.viewNew.classList.toggle('active', isNew);
            if (this.viewMine) this.viewMine.classList.toggle('active', !isNew);
            if (this.tabNew) this.tabNew.classList.toggle('active', isNew);
            if (this.tabMine) this.tabMine.classList.toggle('active', !isNew);
        }

        refreshIcons() {
            try {
                if (window.lucide && typeof window.lucide.createIcons === 'function') {
                    window.lucide.createIcons({ root: this.panel });
                }
            } catch (e) {
            }
        }

        // --- прикрепление файлов ---
        handleFiles(fileList) {
            const incoming = Array.from(fileList || []);
            for (const file of incoming) {
                if (!ALLOWED_TYPES.includes(file.type)) {
                    this.setError(SupportTicketWidget.t('support_ticket.error_type', 'Недопустимый тип файла: ') + (file.name || ''));
                    continue;
                }
                if (file.size > MAX_FILE_BYTES) {
                    this.setError(SupportTicketWidget.t('support_ticket.error_size', 'Файл слишком большой (до 10 МБ): ') + (file.name || ''));
                    continue;
                }
                if (this.files.length >= MAX_ATTACHMENTS) {
                    this.setError(SupportTicketWidget.t('support_ticket.error_limit', 'Можно прикрепить не более 5 файлов'));
                    break;
                }
                this.files.push(file);
            }
            if (this.fileInput) this.fileInput.value = '';
            this.clearError();
            this.renderAttachments();
        }

        renderAttachments() {
            if (!this.attachments) return;
            this.attachments.innerHTML = '';

            this.files.forEach((file, idx) => {
                const item = document.createElement('div');
                item.className = 'support-ticket-attach-item';

                const thumb = document.createElement('img');
                thumb.className = 'support-ticket-attach-item__thumb';
                thumb.alt = file.name;
                try {
                    thumb.src = URL.createObjectURL(file);
                } catch (e) {
                }

                const name = document.createElement('span');
                name.className = 'support-ticket-attach-item__name';
                name.textContent = file.name;

                const rm = document.createElement('button');
                rm.className = 'support-ticket-attach-item__remove';
                rm.type = 'button';
                rm.setAttribute('aria-label', 'Удалить');
                rm.innerHTML = '<i data-lucide="x"></i>';
                rm.addEventListener('click', () => {
                    try { URL.revokeObjectURL(thumb.src); } catch (e) {}
                    this.files.splice(idx, 1);
                    this.renderAttachments();
                });

                item.appendChild(thumb);
                item.appendChild(name);
                item.appendChild(rm);
                this.attachments.appendChild(item);
            });

            this.refreshIcons();
            if (this.attachLabel) {
                this.attachLabel.textContent = this.files.length
                    ? SupportTicketWidget.t('support_ticket.attach_more', 'Добавить ещё')
                    : SupportTicketWidget.t('support_ticket.attach', 'Прикрепить скриншот');
            }
        }

        clearForm() {
            if (this.subject) this.subject.value = '';
            if (this.body) this.body.value = '';
            if (this.category) this.category.value = 'interface';
            this.files.forEach((f) => { /* no-op, объектные URL очищаются в renderAttachments */ });
            this.files = [];
            this.renderAttachments();
            this.clearError();
        }

        setError(msg) {
            if (!this.error) return;
            this.error.textContent = msg || '';
            this.error.style.display = msg ? 'block' : 'none';
        }

        clearError() {
            this.setError('');
        }

        setBusy(busy) {
            this.busy = busy;
            if (this.sendBtn) this.sendBtn.disabled = busy;
            if (this.sendLabel) {
                this.sendLabel.textContent = busy
                    ? SupportTicketWidget.t('support_ticket.sending', 'Отправка…')
                    : SupportTicketWidget.t('support_ticket.send', 'Отправить');
            }
        }

        // --- API helpers ---
        apiHeaders() {
            const headers = { 'Content-Type': 'application/json' };
            const token = SupportTicketWidget.getToken();
            if (token) headers['Authorization'] = 'Bearer ' + token;
            return headers;
        }

        async apiPost(url, body) {
            const res = await fetch(url, {
                method: 'POST',
                headers: this.apiHeaders(),
                body: JSON.stringify(body || {}),
            });
            return res;
        }

        async apiGet(url) {
            const headers = {};
            const token = SupportTicketWidget.getToken();
            if (token) headers['Authorization'] = 'Bearer ' + token;
            const res = await fetch(url, { method: 'GET', headers });
            return res;
        }

        async readJson(res) {
            try {
                return await res.json();
            } catch (e) {
                return {};
            }
        }

        // --- отправка обращения ---
        async send() {
            if (this.busy) return;

            const subject = (this.subject ? this.subject.value : '').trim();
            const body = (this.body ? this.body.value : '').trim();
            if (!subject && !body) {
                this.setError(SupportTicketWidget.t('support_ticket.error_empty', 'Введите тему или описание'));
                return;
            }

            if (!SupportTicketWidget.isOnline()) {
                this.setError(SupportTicketWidget.t('support_ticket.error_offline', 'Нет соединения с интернетом — сообщение отправить нельзя'));
                return;
            }

            this.clearError();
            this.setBusy(true);

            try {
                const payload = {
                    category: this.category ? this.category.value : 'interface',
                    subject,
                    body,
                    build: SupportTicketWidget.getBuild(),
                    page_url: SupportTicketWidget.getPageUrl(),
                };
                const dictationId = SupportTicketWidget.getDictationId();
                if (dictationId) payload.dictation_id = dictationId;

                const res = await this.apiPost('/api/support/tickets', payload);
                const data = await this.readJson(res);

                if (!res.ok || !data.success) {
                    throw new Error(data.error || ('HTTP ' + res.status));
                }

                const ticketId = data.ticket_id;

                // Загружаем скриншоты (после создания тикета — нужен ticket_id).
                let uploaded = 0;
                if (this.files.length) {
                    for (const file of this.files) {
                        try {
                            await this.uploadAttachment(ticketId, file);
                            uploaded++;
                        } catch (e) {
                            // Не ломаем отправку из-за одного скриншота.
                            console.warn('[support] attachment upload failed:', file.name, e);
                        }
                    }
                }

                this.clearForm();
                const created = data.created;
                const msg = created
                    ? SupportTicketWidget.t('support_ticket.sent', 'Обращение отправлено. Спасибо!')
                    : SupportTicketWidget.t('support_ticket.sent_duplicate', 'Похожее обращение уже есть — ваше сообщение добавлено к нему.');
                this.setError('');
                this.switchView('mine');
                await this.loadMine();

                // Короткий успех — отдельной строкой не показываем, просто очищаем.
                this.flashInfo(msg);
            } catch (e) {
                if (!SupportTicketWidget.isOnline() || (e && (e.name === 'TypeError' || /fetch|network|failed to fetch/i.test(String(e))))) {
                    this.setError(SupportTicketWidget.t('support_ticket.error_network', 'Ошибка сети — проверьте соединение с интернетом'));
                } else {
                    this.setError(String((e && e.message) || e || 'Ошибка'));
                }
            } finally {
                this.setBusy(false);
            }
        }

        flashInfo(msg) {
            // Показываем сообщение в поле ошибки зелёным цветом — упрощённый feedback.
            if (!this.error) return;
            this.error.textContent = msg || '';
            this.error.style.display = msg ? 'block' : 'none';
            this.error.classList.add('support-ticket-error--success');
            setTimeout(() => {
                try {
                    this.error.classList.remove('support-ticket-error--success');
                    this.error.style.display = 'none';
                } catch (e) {}
            }, 4000);
        }

        async uploadAttachment(ticketId, file) {
            if (!SupportTicketWidget.isOnline()) {
                throw new Error('offline');
            }
            // 1) получаем presigned PUT URL
            const res = await this.apiPost('/api/support/attachments/put-url', {
                ticket_id: ticketId,
                filename: file.name,
                size_bytes: file.size,
            });
            const data = await this.readJson(res);
            if (!res.ok || !data.success) {
                throw new Error(data.error || ('HTTP ' + res.status));
            }

            // 2) PUT файла напрямую в R2
            const putHeaders = {};
            if (data.headers && data.headers['Content-Type']) {
                putHeaders['Content-Type'] = data.headers['Content-Type'];
            }
            const putRes = await fetch(data.uploadUrl, {
                method: 'PUT',
                headers: putHeaders,
                body: file,
            });
            if (!putRes.ok && putRes.status !== 200) {
                throw new Error('upload failed: ' + putRes.status);
            }

            // 3) подтверждаем загрузку
            const confirmRes = await this.apiPost('/api/support/attachments/' + data.attachment_id + '/confirm', {});
            const confirmData = await this.readJson(confirmRes);
            if (!confirmRes.ok || !confirmData.success) {
                throw new Error(confirmData.error || ('confirm failed: ' + confirmRes.status));
            }
            return data.attachment_id;
        }

        // --- Мои обращения ---
        async loadMine() {
            if (!this.myList) return;
            if (!SupportTicketWidget.isOnline()) {
                this.myList.innerHTML = '<div class="support-ticket-empty">' +
                    SupportTicketWidget.t('support_ticket.error_offline', 'Нет соединения с интернетом — сообщение отправить нельзя') +
                    '</div>';
                return;
            }

            this.myList.innerHTML = '<div class="support-ticket-empty">…</div>';
            try {
                const res = await this.apiGet('/api/support/tickets/mine');
                const data = await this.readJson(res);
                if (!res.ok || !data.success) {
                    throw new Error(data.error || ('HTTP ' + res.status));
                }
                this.renderMineList(data.tickets || []);
            } catch (e) {
                this.myList.innerHTML = '<div class="support-ticket-empty">' +
                    SupportTicketWidget.t('support_ticket.error_network', 'Ошибка сети — проверьте соединение с интернетом') +
                    '</div>';
            }
        }

        renderMineList(tickets) {
            if (!this.myList) return;
            if (!tickets.length) {
                this.myList.innerHTML = '<div class="support-ticket-empty">' +
                    SupportTicketWidget.t('support_ticket.empty', 'Обращений пока нет') +
                    '</div>';
                return;
            }

            const wrap = document.createElement('div');
            wrap.className = 'support-ticket-list-inner';

            tickets.forEach((t) => {
                const item = document.createElement('div');
                item.className = 'support-ticket-item';
                item.setAttribute('data-id', t.id);

                const head = document.createElement('button');
                head.type = 'button';
                head.className = 'support-ticket-item__head';

                const left = document.createElement('div');
                left.className = 'support-ticket-item__main';

                const subject = document.createElement('div');
                subject.className = 'support-ticket-item__subject';
                subject.textContent = '#' + t.id + ' ' + (t.subject || '');

                const meta = document.createElement('div');
                meta.className = 'support-ticket-item__meta';
                const cat = CATEGORY_LABELS[t.category] || t.category || '';
                const status = STATUS_LABELS[t.status] || t.status || '';
                const date = SupportTicketWidget.formatDate(t.created_at);
                meta.textContent = [cat, status, date, '💬 ' + (t.messages_count || 0)].filter(Boolean).join(' · ');

                left.appendChild(subject);
                left.appendChild(meta);

                const chevron = document.createElement('i');
                chevron.setAttribute('data-lucide', 'chevron-down');
                chevron.className = 'support-ticket-item__chevron';

                head.appendChild(left);
                head.appendChild(chevron);
                item.appendChild(head);

                const detail = document.createElement('div');
                detail.className = 'support-ticket-item__detail';
                detail.style.display = 'none';
                item.appendChild(detail);

                head.addEventListener('click', async () => {
                    const open = detail.style.display !== 'none';
                    if (open) {
                        detail.style.display = 'none';
                        chevron.setAttribute('data-lucide', 'chevron-down');
                        SupportTicketWidget.refreshIconsStatic(wrap);
                        return;
                    }
                    detail.style.display = 'block';
                    chevron.setAttribute('data-lucide', 'chevron-up');
                    SupportTicketWidget.refreshIconsStatic(wrap);
                    if (!detail.dataset.loaded) {
                        detail.innerHTML = '<div class="support-ticket-empty">…</div>';
                        await this.loadThread(t.id, detail);
                        detail.dataset.loaded = '1';
                    }
                });

                wrap.appendChild(item);
            });

            this.myList.innerHTML = '';
            this.myList.appendChild(wrap);
            SupportTicketWidget.refreshIconsStatic(wrap);
        }

        static refreshIconsStatic(root) {
            try {
                if (window.lucide && typeof window.lucide.createIcons === 'function') {
                    window.lucide.createIcons({ root });
                }
            } catch (e) {
            }
        }

        async loadThread(ticketId, container) {
            try {
                const res = await this.apiGet('/api/support/tickets/' + ticketId);
                const data = await this.readJson(res);
                if (!res.ok || !data.success) {
                    throw new Error(data.error || ('HTTP ' + res.status));
                }
                this.renderThread(container, data);
            } catch (e) {
                container.innerHTML = '<div class="support-ticket-empty">' +
                    SupportTicketWidget.t('support_ticket.error_network', 'Ошибка сети — проверьте соединение с интернетом') +
                    '</div>';
            }
        }

        renderThread(container, data) {
            container.innerHTML = '';
            const frag = document.createDocumentFragment();

            const messages = data.messages || [];
            messages.forEach((m) => {
                const row = document.createElement('div');
                row.className = 'support-ticket-msg' + (m.is_admin_reply ? ' support-ticket-msg--admin' : '');

                const who = document.createElement('div');
                who.className = 'support-ticket-msg__who';
                who.textContent = m.is_admin_reply
                    ? SupportTicketWidget.t('support_ticket.admin', 'Администратор')
                    : ((m.author_username || m.author_email) || SupportTicketWidget.t('support_ticket.you', 'Вы'));

                const text = document.createElement('div');
                text.className = 'support-ticket-msg__text';
                text.textContent = m.body || '';

                const when = document.createElement('div');
                when.className = 'support-ticket-msg__date';
                when.textContent = SupportTicketWidget.formatDate(m.created_at);

                row.appendChild(who);
                row.appendChild(text);
                row.appendChild(when);
                frag.appendChild(row);
            });

            const atts = (data.attachments || []).filter((a) => a.status === 'uploaded' && a.download_url);
            if (atts.length) {
                const attWrap = document.createElement('div');
                attWrap.className = 'support-ticket-thread-attachments';
                atts.forEach((a) => {
                    const link = document.createElement('a');
                    link.className = 'support-ticket-thread-attach';
                    link.href = a.download_url;
                    link.target = '_blank';
                    link.rel = 'noopener,noreferrer';
                    link.textContent = a.filename || ('Файл #' + a.id);
                    attWrap.appendChild(link);
                });
                frag.appendChild(attWrap);
            }

            container.appendChild(frag);
        }

        static formatDate(dateStr) {
            if (!dateStr) return '';
            try {
                const d = new Date(dateStr);
                if (isNaN(d.getTime())) return String(dateStr);
                const pad = (n) => String(n).padStart(2, '0');
                return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() +
                    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
            } catch (e) {
                return String(dateStr);
            }
        }
    }

    // Инициализируем после готовности DOM; скрипт подключается в конце body,
    // но на случай асинхронной загрузки страхуемся.
    function boot() {
        try {
            if (document.getElementById('support-ticket-fab')) {
                window.SupportTicketWidget = new SupportTicketWidget();
            }
        } catch (e) {
            console.warn('[support] widget init failed:', e);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
