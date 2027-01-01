(function () {
  try {
    if (window.BookModal) return;

    function escapeHtml(s) {
      try {
        return String(s ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      } catch (e) {
        return '';
      }
    }

    function tr(key, fallback, params) {
      try {
        if (window.I18n && typeof window.I18n.t === 'function') {
          const v = window.I18n.t(key, params);
          if (v && v !== key) return String(v);
        }
      } catch (e) {
      }
      try {
        let out = String(fallback);
        if (params && typeof params === 'object') {
          Object.keys(params).forEach((k) => {
            out = out.split('{' + k + '}').join(String(params[k]));
          });
        }
        return out;
      } catch (e) {
        return String(fallback);
      }
    }

    function applyStaticI18n() {
      try {
        document.querySelectorAll('[data-i18n]').forEach((el) => {
          const key = el.getAttribute('data-i18n');
          if (!key) return;
          const fallback = el.getAttribute('data-i18n-fallback') || (el.textContent || '').trim();
          el.textContent = tr(key, fallback);
        });
        document.querySelectorAll('[data-i18n-title]').forEach((el) => {
          const key = el.getAttribute('data-i18n-title');
          if (!key) return;
          el.setAttribute('title', tr(key, el.getAttribute('title') || ''));
        });
        document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
          const key = el.getAttribute('data-i18n-aria');
          if (!key) return;
          el.setAttribute('aria-label', tr(key, el.getAttribute('aria-label') || ''));
        });
        document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
          const key = el.getAttribute('data-i18n-placeholder');
          if (!key) return;
          el.setAttribute('placeholder', tr(key, el.getAttribute('placeholder') || ''));
        });
      } catch (e) {
      }
    }

    function withCacheBust(url) {
      try {
        if (window.CoverManager && typeof window.CoverManager.withCacheBust === 'function') {
          return window.CoverManager.withCacheBust(url);
        }
      } catch (e) {
      }
      return String(url || '');
    }

    function withCacheBustVersion(url, version) {
      try {
        if (window.CoverManager && typeof window.CoverManager.withCacheBustVersion === 'function') {
          return window.CoverManager.withCacheBustVersion(url, version);
        }
      } catch (e) {
      }
      return withCacheBust(url);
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
        throw new Error(tr('private_library.common.auth_required', 'Требуется авторизация'));
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
        throw new Error(errorData.error || `HTTP ${response.status}`);
      }

      return response.json();
    }

    function showToast(message, opts) {
      try {
        if (window.DictationKart && typeof window.DictationKart._showToast === 'function') {
          window.DictationKart._showToast(message, opts);
          return;
        }
      } catch (e) {
      }

      const o = opts && typeof opts === 'object' ? opts : {};
      const durationMs = typeof o.durationMs === 'number' ? o.durationMs : 4000;
      const sticky = o && o.sticky === true;

      let el = document.getElementById('auto-toast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'auto-toast';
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
        }, Math.max(0, durationMs));
      }
    }

    function showLoadingIndicator(message) {
      try {
        if (window.DesktopLoadingModal && typeof window.DesktopLoadingModal.show === 'function') {
          window.DesktopLoadingModal.show(message || 'Загрузка…');
          return;
        }
      } catch (e) {
      }

      try {
        if (window.DictationKart && typeof window.DictationKart._showLoadingIndicator === 'function') {
          window.DictationKart._showLoadingIndicator(message);
          return;
        }
      } catch (e) {
      }
    }

    function hideLoadingIndicator() {
      try {
        if (window.DesktopLoadingModal && typeof window.DesktopLoadingModal.hide === 'function') {
          window.DesktopLoadingModal.hide();
          return;
        }
      } catch (e) {
      }

      try {
        if (window.DictationKart && typeof window.DictationKart._hideLoadingIndicator === 'function') {
          window.DictationKart._hideLoadingIndicator();
          return;
        }
      } catch (e) {
      }
    }

    function getBookViewCacheKey(bookId, isWorkbook) {
      return `book_view:${Number(bookId)}:${isWorkbook ? 'wb' : 'book'}`;
    }

    function getSectionDictationsCacheKey(sectionId) {
      return `book_view:section:${Number(sectionId)}`;
    }

    async function readBookViewCache(bookId, isWorkbook) {
      try {
        const idb = window.IdbManager;
        if (!idb || typeof idb.idbGet !== 'function') return null;
        const row = await idb.idbGet('book_view', getBookViewCacheKey(bookId, isWorkbook));
        return (row && row.data) ? row.data : null;
      } catch (e) {
        return null;
      }
    }

    async function writeBookViewCache(bookId, isWorkbook, data) {
      try {
        const idb = window.IdbManager;
        if (!idb || typeof idb.idbPut !== 'function') return;
        await idb.idbPut('book_view', {
          key: getBookViewCacheKey(bookId, isWorkbook),
          data,
          updatedAt: Date.now(),
        });
      } catch (e) {
      }
    }

    async function readSectionDictationsCache(sectionId) {
      try {
        const idb = window.IdbManager;
        if (!idb || typeof idb.idbGet !== 'function') return null;
        const row = await idb.idbGet('book_view', getSectionDictationsCacheKey(sectionId));
        return (row && Array.isArray(row.data)) ? row.data : null;
      } catch (e) {
        return null;
      }
    }

    async function writeSectionDictationsCache(sectionId, dictations) {
      try {
        const idb = window.IdbManager;
        if (!idb || typeof idb.idbPut !== 'function') return;
        await idb.idbPut('book_view', {
          key: getSectionDictationsCacheKey(sectionId),
          data: dictations,
          updatedAt: Date.now(),
        });
      } catch (e) {
      }
    }

    const state = {
      activeBookId: null,
      activeBookIsWorkbook: false,
      bookViewActiveBookId: null,
      /** Язык оригинала открытой книги — используется при создании нового диктанта из книги/раздела. */
      activeBookOriginalLanguage: null,
      selectedDictationCard: null,
      /** Запоминаем, что редактор нового диктанта открыт из этой книги/раздела,
       *  чтобы после сохранения сразу обновить список в уже открытой модалке книги. */
      pendingNewDictation: null,

      bookEditDirty: false,
      bookLanguageSelector: null,
      /** Текущий выбранный язык оригинала в модалке (дублируется в state,
       *  чтобы при сохранении не зависеть от асинхронной инициализации селектора). */
      bookLanguageSelected: null,

      lastLoadedBook: null,

      /** true, когда в модалке редактируется новая книга с уже зарезервированным id */
      bookEditIsNewReserved: false,

      /** Панель закладок в модалке: 'description' (Описание) или 'toc' (оглавление). */
      activeBookTab: 'description',

      /** Панель оглавлений (books_sections) в модалке редактирования книги. */
      tocBookId: null,
      tocList: [],
      activeTocId: null,
      activeTocSections: [],
      selectedTocSectionId: null,
      /** Выбранный оглавление/режим в окне просмотра книги: null = весь список. */
      bookViewTocId: null,
      bookViewTocList: [],
      bookViewTocListLoadedFor: null,
    };

    function initStaticTexts() {
      try {
        const setTextIfEmptyById = (id, text) => {
          const el = document.getElementById(id);
          if (!el) return;
          el.textContent = text;
        };

        const setTextIfEmpty = (selector, text) => {
          const el = document.querySelector(selector);
          if (!el) return;
          el.textContent = text;
        };

        setTextIfEmptyById('book-cover-upload-btn', tr('private_library.book_edit.cover_upload', 'Загрузить обложку'));

        setTextIfEmpty('label[for="book-title-input"]', tr('private_library.book_edit.book_title', 'Название'));
        setTextIfEmpty('label[for="book-author-text-input"]', tr('private_library.book_edit.author', 'Автор'));
        setTextIfEmpty('label[for="book-author-materials-url-input"]', tr('private_library.book_edit.author_materials_url', 'Ссылка на материалы автора'));
        setTextIfEmpty('label[for="book-theme-input"]', tr('private_library.book_edit.theme', 'Тема'));

        setTextIfEmpty('label[for="section-number-input"]', tr('private_library.section_edit.number', 'Номер'));
        setTextIfEmpty('label[for="section-title-input"]', tr('private_library.section_edit.name', 'Название'));
        // Кнопка «Сохранить» в модалке раздела: i18n-словарь загружается
        // асинхронно, поэтому на момент initStaticTexts() t('private_library.common.save')
        // может вернуть сырой ключ. Обновляем подпись и после фактической загрузки.
        try {
          const applySectionSaveLabel = () => {
            const btn = document.getElementById('section-edit-save');
            if (!btn) return;
            const raw = (window.I18n && typeof window.I18n.t === 'function')
              ? window.I18n.t('private_library.common.save')
              : 'Сохранить';
            const text = (raw && raw !== 'private_library.common.save') ? String(raw) : 'Сохранить';
            btn.textContent = text;
            btn.title = text;
            btn.setAttribute('aria-label', text);
          };
          applySectionSaveLabel();
          if (window.I18n && typeof window.I18n.ensureLoaded === 'function') {
            window.I18n.ensureLoaded()
              .then(applySectionSaveLabel)
              .catch(applySectionSaveLabel);
          }
        } catch (e) {
        }

        try {
          const applyHeaderSaveTooltip = () => {
            const btn = document.querySelector('.book-edit-save-header');
            if (!btn) return;
            const raw = (window.I18n && typeof window.I18n.t === 'function')
              ? window.I18n.t('private_library.common.save')
              : 'Сохранить';
            const text = (raw && raw !== 'private_library.common.save') ? String(raw) : 'Сохранить';
            btn.title = text;
            btn.setAttribute('aria-label', text);
          };
          applyHeaderSaveTooltip();
          if (window.I18n && typeof window.I18n.ensureLoaded === 'function') {
            window.I18n.ensureLoaded()
              .then(applyHeaderSaveTooltip)
              .catch(applyHeaderSaveTooltip);
          }
        } catch (e) {
        }

        try {
          const h = document.querySelector('#move-dictation-modal .modal-header h3');
          if (h && !(h.textContent || '').trim()) h.textContent = tr('private_library.move_dictation.title', 'Переместить диктант');
        } catch (e) {
        }
        try {
          const close = document.getElementById('move-dictation-close');
          if (close) {
            const closeText = tr('private_library.common.close', 'Закрыть');
            if (!close.getAttribute('aria-label')) close.setAttribute('aria-label', closeText);
            if (!close.getAttribute('title')) close.setAttribute('title', closeText);
          }
        } catch (e) {
        }
        setTextIfEmpty('#move-dictation-form label[for="move-target-book"]', tr('private_library.move_dictation.book', 'Книга'));
        setTextIfEmpty('#move-dictation-sections-container > label', tr('private_library.move_dictation.sections', 'Разделы'));
        try {
          const opt = document.querySelector('#move-target-book option[value=""]');
          if (opt && !(opt.textContent || '').trim()) opt.textContent = tr('private_library.move_dictation.choose_book', 'Выберите книгу');
        } catch (e) {
        }
        setTextIfEmpty('.move-dictation-submit', tr('private_library.move_dictation.move', 'Переместить'));

        setTextIfEmptyById('crop-confirm', tr('private_library.crop.crop', 'Обрезать'));
        setTextIfEmpty('#crop-drop-hint span', tr('private_library.crop.drop_hint', 'Перетащите сюда картинку'));

        applyStaticI18n();
      } catch (e) {
      }
    }

    function openSectionModal(section, parentId) {
      const modal = document.getElementById('section-edit-modal');
      const titleEl = document.getElementById('section-edit-title');
      const idInput = document.getElementById('section-id-input');
      const parentIdInput = document.getElementById('section-parent-id-input');
      const rootIdInput = document.getElementById('section-root-id-input');
      const bookIdInput = document.getElementById('section-book-id-input');
      const parentInfo = document.getElementById('section-edit-parent-info');
      const titleInput = document.getElementById('section-title-input');
      if (!modal || !titleEl || !idInput || !parentIdInput || !titleInput) return;

      // Контекст: либо панель оглавлений в модалке редактирования книги,
      // либо (устаревший путь) книга в окне просмотра.
      const bookId = (state.tocBookId != null)
        ? state.tocBookId
        : (state.bookViewActiveBookId != null ? state.bookViewActiveBookId : null);

      if (section) {
        titleEl.textContent = tr('private_library.section_edit.title_edit', 'Редактирование раздела');
        idInput.value = section.id != null ? String(section.id) : '';
        parentIdInput.value = section.parent_id != null ? String(section.parent_id) : '';
        if (rootIdInput) rootIdInput.value = section.root_section_id != null ? String(section.root_section_id) : (state.activeTocId != null ? String(state.activeTocId) : '');
        if (bookIdInput) bookIdInput.value = section.book_id != null ? String(section.book_id) : (bookId != null ? String(bookId) : '');
        titleInput.value = section.title != null ? String(section.title) : '';
        if (parentInfo) parentInfo.textContent = section.parent_id != null ? tr('private_library.section_edit.child_section', 'Дочерний раздел') : tr('private_library.section_edit.toc_section', 'Раздел оглавления');
      } else {
        titleEl.textContent = tr('private_library.section_edit.title_new', 'Новый раздел');
        idInput.value = '';
        parentIdInput.value = parentId != null ? String(parentId) : '';
        if (rootIdInput) rootIdInput.value = state.activeTocId != null ? String(state.activeTocId) : '';
        if (bookIdInput) bookIdInput.value = bookId != null ? String(bookId) : '';
        titleInput.value = '';
        if (parentInfo) {
          if (parentId != null && state.activeTocId != null && String(parentId) === String(state.activeTocId)) {
            parentInfo.textContent = tr('private_library.section_edit.toc_section', 'Раздел оглавления');
          } else if (parentId != null) {
            parentInfo.textContent = tr('private_library.section_edit.child_section_parent_selected', 'Дочерний раздел (родитель выбран)');
          } else {
            parentInfo.textContent = tr('private_library.section_edit.top_level_section', 'Раздел верхнего уровня оглавления');
          }
        }
      }

      modal.style.display = 'flex';
      modal.classList.add('show');
      try { titleInput.focus(); } catch (e) { }

      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons(modal ? { root: modal } : undefined);
        }
      } catch (e) {
      }
    }

    function closeSectionModal() {
      const modal = document.getElementById('section-edit-modal');
      if (!modal) return;
      modal.style.display = 'none';
      modal.classList.remove('show');
    }

    // ==================== Перемещение диктанта ====================

    function closeMoveDictationModal() {
      const modal = document.getElementById('move-dictation-modal');
      if (modal) {
        modal.classList.remove('show');
        modal.style.display = 'none';

        const form = document.getElementById('move-dictation-form');
        if (form) {
          try { form.reset(); } catch (e) { }
        }

        const sectionsContainer = document.getElementById('move-dictation-sections-container');
        const sectionsList = document.getElementById('move-dictation-sections-list');
        if (sectionsContainer) sectionsContainer.style.display = 'none';
        if (sectionsList) {
          sectionsList.innerHTML = '';
          try { sectionsList._selectedSectionIds = new Set(); } catch (e) { }
        }

        try {
          document.querySelectorAll('.move-dictation-section-item').forEach((el) => el.classList.remove('selected'));
        } catch (e) {
        }
      }
    }

    function toggleMoveSectionChildren(sectionId, itemElement) {
      const toggle = itemElement.querySelector('.move-dictation-section-toggle');
      const childrenContainer = itemElement.nextElementSibling;

      if (!childrenContainer || !childrenContainer.classList.contains('move-dictation-section-children')) {
        return;
      }

      const isExpanded = childrenContainer.classList.contains('expanded');
      if (isExpanded) {
        childrenContainer.classList.remove('expanded');
        if (toggle) toggle.classList.remove('expanded');
      } else {
        childrenContainer.classList.add('expanded');
        if (toggle) toggle.classList.add('expanded');
      }

      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons();
        }
      } catch (e) {
      }
    }

    function renderMoveSectionItem(section, sections, container, level, selectedIds) {
      const id = Number(section && section.id);
      if (!Number.isFinite(id)) return;
      const hasChildren = sections.some((s) => Number(s && s.parent_id) === id);

      const item = document.createElement('div');
      item.className = 'move-dictation-section-item';
      item.setAttribute('data-level', String(level || 0));
      item.setAttribute('data-section-id', String(id));
      if (selectedIds.has(id)) item.classList.add('selected');

      item.innerHTML = `
        ${hasChildren ? `
          <div class="move-dictation-section-toggle" data-section-id="${escapeHtml(String(id))}">
            <i data-lucide="chevron-right"></i>
          </div>
        ` : '<div style="width: 20px;"></div>'}
        <span class="move-dictation-section-title">${escapeHtml(String(section.title || tr('private_library.common.untitled', 'Без названия')))}</span>
      `;

      item.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('.move-dictation-section-toggle')) {
          e.stopPropagation();
          toggleMoveSectionChildren(id, item);
          return;
        }
        item.classList.toggle('selected');
        if (item.classList.contains('selected')) {
          selectedIds.add(id);
        } else {
          selectedIds.delete(id);
        }
      });

      container.appendChild(item);

      if (hasChildren) {
        const childrenContainer = document.createElement('div');
        childrenContainer.className = 'move-dictation-section-children';
        childrenContainer.setAttribute('data-parent-id', String(id));
        container.appendChild(childrenContainer);
        const children = sections
          .filter((s) => Number(s && s.parent_id) === id)
          .sort((a, b) => (Number(a && a.order_index) || 0) - (Number(b && b.order_index) || 0));
        for (const ch of children) {
          renderMoveSectionItem(ch, sections, childrenContainer, (level || 0) + 1, selectedIds);
        }
      }
    }

    function renderMoveTocGroups({ groups, container, selectedIds }) {
      if (!container) return;
      container.innerHTML = '';
      const ids = selectedIds instanceof Set ? selectedIds : new Set();

      for (const g of (groups || [])) {
        const toc = g.toc || {};
        const sections = Array.isArray(g.sections) ? g.sections : [];

        const tocHeader = document.createElement('div');
        tocHeader.className = 'move-dictation-toc-header';
        tocHeader.innerHTML = `<i data-lucide="list"></i><span>${escapeHtml(String(toc.title || tr('private_library.book_edit.toc', 'Оглавление')))}</span>`;
        container.appendChild(tocHeader);

        const sorted = sections.slice().sort((a, b) => (Number(a && a.order_index) || 0) - (Number(b && b.order_index) || 0));
        const topLevel = sorted.filter((s) => Number(s && s.parent_id) === Number(toc.id));
        for (const s of topLevel) {
          renderMoveSectionItem(s, sorted, container, 0, ids);
        }
      }

      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          setTimeout(() => window.lucide.createIcons(), 0);
        }
      } catch (e) {
      }
    }

    async function openMoveDictationModal(dictationId, langOriginal) {
      const modal = document.getElementById('move-dictation-modal');
      const dictIdInput = document.getElementById('move-dictation-id');
      const bookSelect = document.getElementById('move-target-book');
      const sectionsContainer = document.getElementById('move-dictation-sections-container');
      const sectionsList = document.getElementById('move-dictation-sections-list');
      const sectionInput = document.getElementById('move-target-section');

      if (!modal || !dictIdInput || !bookSelect) return;

      dictIdInput.value = String(dictationId || '');
      if (sectionInput) sectionInput.value = '';

      if (sectionsContainer) sectionsContainer.style.display = 'none';
      if (sectionsList) sectionsList.innerHTML = '';

      // Язык оригинала перемещаемого диктанта — показываем только книги с тем же языком.
      const dictationLang = String(langOriginal || '').trim().toLowerCase();

      showLoadingIndicator(tr('private_library.move_dictation.loading_books', 'Загрузка книг...'));
      try {
        const booksData = await apiRequest('/library/api/user-books');
        const own = (booksData && booksData.success) ? (booksData.own_books || []) : [];
        const books = Array.isArray(own)
          ? own.filter((b) => {
              if (!b || b.is_workbook) return false;
              if (!dictationLang) return true;
              const bookLang = String(b.original_language || '').trim().toLowerCase();
              return !bookLang || bookLang === dictationLang;
            })
          : [];

        bookSelect.innerHTML = '<option value=""></option>';
        for (const b of books) {
          if (!b || !b.id) continue;
          const option = document.createElement('option');
          option.value = String(b.id);
          option.textContent = String(b.title || tr('private_library.common.untitled', 'Без названия'));
          bookSelect.appendChild(option);
        }

        bookSelect.onchange = async function () {
          const selectedBookId = String(this.value || '').trim();
          const selectedBookIdInt = parseInt(selectedBookId, 10);

          if (!selectedBookId || !selectedBookIdInt || !isFinite(selectedBookIdInt)) {
            if (sectionsContainer) sectionsContainer.style.display = 'none';
            if (sectionsList) {
              sectionsList.innerHTML = '';
              try { sectionsList._selectedSectionIds = new Set(); } catch (e) { }
            }
            return;
          }

          if (sectionsList) {
            sectionsList.innerHTML = '';
            try { sectionsList._selectedSectionIds = new Set(); } catch (e) { }
          }

          showLoadingIndicator(tr('private_library.move_dictation.loading_sections', 'Загрузка разделов...'));
          try {
            const tocsData = await apiRequest(`/library/api/book/${encodeURIComponent(String(selectedBookIdInt))}/tocs`);
            const tocs = (tocsData && tocsData.success && Array.isArray(tocsData.tocs)) ? tocsData.tocs : [];
            const groups = [];
            for (const toc of tocs) {
              const tid = Number(toc && toc.id);
              if (!Number.isFinite(tid)) continue;
              const treeData = await apiRequest(`/library/api/section/${encodeURIComponent(String(tid))}/tree`);
              const treeSections = (treeData && treeData.success && Array.isArray(treeData.sections)) ? treeData.sections : [];
              groups.push({ toc, sections: treeSections });
            }

            if (sectionsList) {
              sectionsList._selectedSectionIds = new Set();
              renderMoveTocGroups({ groups, container: sectionsList, selectedIds: sectionsList._selectedSectionIds });
            }
            if (sectionsContainer) sectionsContainer.style.display = 'block';
          } catch (e) {
            if (sectionsList) sectionsList.innerHTML = '';
          } finally {
            hideLoadingIndicator();
          }
        };

        modal.classList.add('show');
        modal.style.display = 'flex';

        try {
          if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons(modal ? { root: modal } : undefined);
          }
        } catch (e) {
        }
      } finally {
        hideLoadingIndicator();
      }
    }

    async function handleMoveDictation(event) {
      try {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
      } catch (e) {
      }

      const dictationId = document.getElementById('move-dictation-id')?.value;
      const bookId = document.getElementById('move-target-book')?.value;
      const sectionsList = document.getElementById('move-dictation-sections-list');

      if (!dictationId || !bookId) {
        showToast(tr('private_library.move_dictation.choose_book_required', 'Выберите книгу'), { durationMs: 2500 });
        return;
      }

      const selectedIds = (sectionsList && sectionsList._selectedSectionIds instanceof Set)
        ? Array.from(sectionsList._selectedSectionIds)
        : [];

      const payload = { book_id: parseInt(String(bookId), 10) };
      if (selectedIds.length) payload.section_ids = selectedIds;

      showLoadingIndicator(tr('private_library.move_dictation.moving', 'Перемещение...'));
      try {
        const data = await apiRequest(`/library/api/dictation/${encodeURIComponent(String(dictationId))}/move-to-book`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        if (data && data.success) {
          showToast(tr('private_library.move_dictation.moved', 'Диктант перемещён'));
          closeMoveDictationModal();

          if (state.bookViewActiveBookId) {
            await openBookViewBook(state.bookViewActiveBookId, !!state.activeBookIsWorkbook);
          }
          return;
        }

        showToast(tr('private_library.move_dictation.move_failed', 'Не удалось переместить диктант'), { durationMs: 3500 });
      } catch (e) {
        showToast(tr('private_library.move_dictation.move_error', 'Ошибка перемещения диктанта'), { durationMs: 3500 });
      } finally {
        hideLoadingIndicator();
      }
    }

    async function handleSaveSection(event) {
      try {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
      } catch (e) {
      }

      const idInput = document.getElementById('section-id-input');
      const parentIdInput = document.getElementById('section-parent-id-input');
      const rootIdInput = document.getElementById('section-root-id-input');
      const bookIdInput = document.getElementById('section-book-id-input');
      const titleInput = document.getElementById('section-title-input');

      const sectionId = idInput && idInput.value ? parseInt(String(idInput.value), 10) : null;
      const parentIdRaw = parentIdInput ? String(parentIdInput.value || '').trim() : '';
      const parentId = parentIdRaw ? parseInt(parentIdRaw, 10) : null;
      const rootId = rootIdInput && rootIdInput.value ? parseInt(String(rootIdInput.value), 10) : null;
      const bookId = bookIdInput && bookIdInput.value ? parseInt(String(bookIdInput.value), 10) : null;
      const title = titleInput ? String(titleInput.value || '').trim() : '';

      if (!title) {
        showToast(tr('private_library.section_edit.title_required', 'Введите название раздела'));
        return;
      }

      if (!bookId || !Number.isFinite(bookId)) {
        showToast(tr('private_library.section_edit.no_book_error', 'Ошибка: не выбрана книга для раздела'), { durationMs: 2500 });
        return;
      }

      if (!rootId || !Number.isFinite(rootId)) {
        showToast(tr('private_library.section_edit.no_toc_error', 'Ошибка: не выбрано оглавление'), { durationMs: 2500 });
        return;
      }

      showLoadingIndicator(tr('private_library.section_edit.saving', 'Сохранение раздела...'));
      try {
        let data;
        if (sectionId) {
          data = await apiRequest(`/library/api/section/${encodeURIComponent(String(sectionId))}`, {
            method: 'PATCH',
            body: JSON.stringify({ title }),
          });
        } else {
          data = await apiRequest('/library/api/section', {
            method: 'POST',
            body: JSON.stringify({
              book_id: bookId,
              root_section_id: rootId,
              parent_id: parentId,
              title,
            }),
          });
        }

        if (!data || !data.success) {
          showToast((data && (data.error || data.message)) ? String(data.error || data.message) : tr('private_library.section_edit.save_failed', 'Ошибка сохранения раздела'));
          return;
        }

        // Изменение структуры оглавления — тоже «грязное» состояние книги:
        // звезда под дискетой должна появиться, а при закрытии — диалог.
        setBookEditDirty(true);

        closeSectionModal();
        if (state.tocBookId != null && state.activeTocId != null) {
          await loadTocSections(state.tocBookId, state.activeTocId);
        } else if (state.bookViewActiveBookId) {
          await openBookViewBook(state.bookViewActiveBookId, state.activeBookIsWorkbook);
        }
      } catch (e) {
        showToast(tr('private_library.section_edit.save_failed', 'Ошибка сохранения раздела'));
      } finally {
        hideLoadingIndicator();
      }
    }

    // ==================== Панель оглавлений (books_sections) ====================

    async function loadTocs(bookId) {
      const idNum = Number(bookId);
      if (!Number.isFinite(idNum) || idNum <= 0) return;
      state.tocBookId = idNum;
      state.tocList = [];
      state.activeTocId = null;
      state.activeTocSections = [];
      state.selectedTocSectionId = null;

      try {
        const data = await apiRequest(`/library/api/book/${encodeURIComponent(String(idNum))}/tocs`);
        const tocs = (data && data.success && Array.isArray(data.tocs)) ? data.tocs : [];
        state.tocList = tocs;
        if (tocs.length) {
          state.activeTocId = Number(tocs[0].id);
        }
      } catch (e) {
        state.tocList = [];
        state.activeTocId = null;
      }

      renderTocTabs();
      if (state.activeTocId != null) {
        await loadTocSections(idNum, state.activeTocId);
      } else {
        state.activeTocSections = [];
        renderTocSections();
      }
    }

    async function loadTocSections(bookId, tocId) {
      const bookIdNum = Number(bookId);
      const tocIdNum = Number(tocId);
      if (!Number.isFinite(bookIdNum) || !Number.isFinite(tocIdNum)) return;
      state.activeTocSections = [];
      try {
        const data = await apiRequest(`/library/api/section/${encodeURIComponent(String(tocIdNum))}/tree`);
        const sections = (data && data.success && Array.isArray(data.sections)) ? data.sections : [];
        state.activeTocSections = sections;
      } catch (e) {
        state.activeTocSections = [];
      }
      renderTocSections();

      const titleInput = document.getElementById('book-edit-toc-root-title');
      if (titleInput) {
        const active = state.tocList.find(t => Number(t && t.id) === tocIdNum);
        titleInput.value = active && active.title != null ? String(active.title) : '';
      }
    }

    function renderTocTabs() {
      const tabs = document.getElementById('book-edit-tabs');
      const descContent = document.getElementById('book-edit-tab-description');
      const tocContent = document.getElementById('book-edit-tab-toc');
      const deleteBtn = document.getElementById('book-edit-toc-delete');
      if (!tabs) return;

      const isDescriptionActive = state.activeBookTab !== 'toc';
      const hasActiveToc = state.activeTocId != null && Number.isFinite(Number(state.activeTocId));

      tabs.innerHTML = '';

      // Фиксированная закладка «Описание» — всегда первая.
      const descBtn = document.createElement('button');
      descBtn.type = 'button';
      descBtn.className = 'book-edit-tab';
      descBtn.setAttribute('data-book-tab', 'description');
      if (isDescriptionActive) descBtn.classList.add('active');
      descBtn.textContent = tr('private_library.book_edit.description', 'Описание');
      descBtn.addEventListener('click', () => selectDescriptionTab());
      tabs.appendChild(descBtn);

      for (const toc of state.tocList) {
        const id = Number(toc && toc.id);
        if (!Number.isFinite(id)) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'book-edit-tab';
        btn.setAttribute('data-toc-id', String(id));
        if (!isDescriptionActive && id === Number(state.activeTocId)) btn.classList.add('active');
        btn.textContent = String(toc.title || tr('private_library.book_edit.toc', 'Оглавление'));
        btn.addEventListener('click', () => selectTocTab(id));
        tabs.appendChild(btn);
      }

      if (descContent) descContent.classList.toggle('active', isDescriptionActive);
      if (tocContent) tocContent.classList.toggle('active', !isDescriptionActive);

      // Кнопка удаления оглавления доступна только на закладке конкретного оглавления.
      if (deleteBtn) deleteBtn.disabled = isDescriptionActive || !hasActiveToc;

      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons({ root: tabs.parentElement || tabs });
        }
      } catch (e) {
      }
    }

    function selectDescriptionTab() {
      state.activeBookTab = 'description';
      renderTocTabs();
    }

    async function selectTocTab(tocId) {
      const idNum = Number(tocId);
      if (!Number.isFinite(idNum)) return;
      state.activeBookTab = 'toc';
      state.activeTocId = idNum;
      state.selectedTocSectionId = null;
      renderTocTabs();
      await loadTocSections(state.tocBookId, idNum);
    }

    function _sortTocSections(arr) {
      return (arr || []).slice().sort((a, b) => {
        const ao = (a && a.order_index != null) ? Number(a.order_index) : 0;
        const bo = (b && b.order_index != null) ? Number(b.order_index) : 0;
        if (ao !== bo) return ao - bo;
        const ai = (a && a.id != null) ? Number(a.id) : 0;
        const bi = (b && b.id != null) ? Number(b.id) : 0;
        return ai - bi;
      });
    }

    function renderTocSections() {
      const table = document.getElementById('book-edit-toc-table');
      if (!table) return;
      table.innerHTML = '';

      const sections = state.activeTocSections || [];
      if (!sections.length) {
        table.innerHTML = '<div class="book-edit-toc-empty">' + escapeHtml(tr('private_library.book_edit.no_sections', 'Разделов нет')) + '</div>';
        return;
      }

      const rootId = state.activeTocId;
      const buildRow = (section, level) => {
        const id = Number(section.id);
        const row = document.createElement('div');
        row.className = 'book-edit-toc-row';
        row.setAttribute('data-section-id', String(id));
        row.setAttribute('data-level', String(level || 0));
        row.style.paddingLeft = `${Math.max(0, level || 0) * 16}px`;
        row.innerHTML = `<span class="book-edit-toc-row-title">${escapeHtml(String(section.title || ''))}</span>`;

        if (id === state.selectedTocSectionId) row.classList.add('selected');
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          state.selectedTocSectionId = id;
          table.querySelectorAll('.book-edit-toc-row.selected').forEach((el) => el.classList.remove('selected'));
          row.classList.add('selected');
        });
        row.addEventListener('dblclick', () => {
          state.selectedTocSectionId = id;
          openSectionModal(section, null);
        });

        table.appendChild(row);

        const children = _sortTocSections(sections.filter(s => Number(s && s.parent_id) === id));
        for (const ch of children) {
          buildRow(ch, (level || 0) + 1);
        }
      };

      const topLevel = _sortTocSections(sections.filter(s => Number(s && s.parent_id) === Number(rootId)));
      for (const s of topLevel) {
        buildRow(s, 0);
      }
    }

    async function handleTocAdd() {
      const bookId = state.tocBookId;
      if (!bookId || !Number.isFinite(Number(bookId))) {
        showToast(tr('private_library.book_edit.save_first', 'Сначала сохраните книгу'), { durationMs: 2500 });
        return;
      }
      const nextIndex = (state.tocList || []).length + 1;
      const title = tr('private_library.book_edit.toc_named', `Оглавление ${nextIndex}`, { n: String(nextIndex) });
      showLoadingIndicator(tr('private_library.book_edit.toc_creating', 'Создание оглавления...'));
      try {
        const data = await apiRequest('/library/api/toc', {
          method: 'POST',
          body: JSON.stringify({ book_id: Number(bookId), title }),
        });
        if (!data || !data.success) {
          showToast((data && (data.error || data.message)) ? String(data.error || data.message) : tr('private_library.book_edit.toc_create_failed', 'Ошибка создания оглавления'));
          return;
        }
        await loadTocs(Number(bookId));
        if (data.toc && data.toc.id != null) {
          await selectTocTab(Number(data.toc.id));
        }
      } catch (e) {
        showToast(tr('private_library.book_edit.toc_create_failed', 'Ошибка создания оглавления'));
      } finally {
        hideLoadingIndicator();
      }
    }

    async function handleTocDelete() {
      const tocId = state.activeTocId;
      if (!tocId || !Number.isFinite(Number(tocId))) return;
      const active = state.tocList.find(t => Number(t && t.id) === Number(tocId));
      const name = active && active.title ? String(active.title) : tr('private_library.book_edit.toc', 'Оглавление');
      const doDelete = async () => {
        showLoadingIndicator(tr('private_library.book_edit.toc_deleting', 'Удаление оглавления...'));
        try {
          const data = await apiRequest(`/library/api/section/${encodeURIComponent(String(tocId))}`, {
            method: 'DELETE',
            body: JSON.stringify({}),
          });
          if (!data || !data.success) {
            showToast((data && (data.error || data.message)) ? String(data.error || data.message) : tr('private_library.book_edit.toc_delete_failed', 'Ошибка удаления оглавления'));
            return;
          }
          await loadTocs(state.tocBookId);
        } catch (e) {
          showToast(tr('private_library.book_edit.toc_delete_failed', 'Ошибка удаления оглавления'));
        } finally {
          hideLoadingIndicator();
        }
      };

      try {
        if (window.DesktopConfirmModal && typeof window.DesktopConfirmModal.confirm === 'function') {
          window.DesktopConfirmModal.confirm({
            title: tr('private_library.book_edit.toc_delete_title', 'Удалить оглавление'),
            message: tr('private_library.book_edit.toc_delete_confirm', `Удалить оглавление «${name}» и все его разделы?`, { name }),
            confirmText: tr('private_library.common.delete', 'Удалить'),
            cancelText: tr('private_library.common.cancel', 'Отмена'),
            confirmButtonClass: 'btn-danger',
            onConfirm: doDelete,
          });
          return;
        }
      } catch (e) {
      }
      if (confirm(tr('private_library.book_edit.toc_delete_confirm', `Удалить оглавление «${name}» и все его разделы?`, { name }))) {
        doDelete();
      }
    }

    function handleTocSectionAdd() {
      // Новый раздел должен создаваться внутри текущего оглавления (activeTocId),
      // а не в корне книги. parent_id = activeTocId делает его разделом верхнего
      // уровня выбранного оглавления. Если выделен конкретный раздел — создаём
      // дочерний раздел под ним.
      const parentId = state.selectedTocSectionId != null
        ? state.selectedTocSectionId
        : (state.activeTocId != null ? state.activeTocId : null);
      openSectionModal(null, parentId);
    }

    async function handleTocSectionMove(direction) {
      const sectionId = state.selectedTocSectionId;
      if (!sectionId || !Number.isFinite(Number(sectionId))) {
        showToast(tr('private_library.section_edit.select_to_move', 'Выберите раздел для перемещения'), { durationMs: 2500 });
        return;
      }
      try {
        const data = await apiRequest(`/library/api/section/${encodeURIComponent(String(sectionId))}/move`, {
          method: 'POST',
          body: JSON.stringify({ direction }),
        });
        if (!data || !data.success) {
          showToast((data && (data.error || data.message)) ? String(data.error || data.message) : tr('private_library.section_edit.move_failed', 'Ошибка перемещения раздела'));
          return;
        }
        setBookEditDirty(true);
        await loadTocSections(state.tocBookId, state.activeTocId);
      } catch (e) {
        showToast(tr('private_library.section_edit.move_failed', 'Ошибка перемещения раздела'));
      }
    }

    async function handleTocSectionDelete() {
      const sectionId = state.selectedTocSectionId;
      if (!sectionId || !Number.isFinite(Number(sectionId))) {
        showToast(tr('private_library.section_edit.select_to_delete', 'Выберите раздел для удаления'), { durationMs: 2500 });
        return;
      }
      const section = (state.activeTocSections || []).find(s => Number(s && s.id) === Number(sectionId));
      const name = section && section.title ? String(section.title) : tr('private_library.section_edit.section', 'Раздел');
      const doDelete = async () => {
        showLoadingIndicator(tr('private_library.section_edit.deleting', 'Удаление раздела...'));
        try {
          const data = await apiRequest(`/library/api/section/${encodeURIComponent(String(sectionId))}`, {
            method: 'DELETE',
            body: JSON.stringify({}),
          });
          if (!data || !data.success) {
            showToast((data && (data.error || data.message)) ? String(data.error || data.message) : tr('private_library.section_edit.delete_failed', 'Ошибка удаления раздела'));
            return;
          }
          state.selectedTocSectionId = null;
          setBookEditDirty(true);
          await loadTocSections(state.tocBookId, state.activeTocId);
        } catch (e) {
          showToast(tr('private_library.section_edit.delete_failed', 'Ошибка удаления раздела'));
        } finally {
          hideLoadingIndicator();
        }
      };

      try {
        if (window.DesktopConfirmModal && typeof window.DesktopConfirmModal.confirm === 'function') {
          window.DesktopConfirmModal.confirm({
            title: tr('private_library.section_edit.delete_title', 'Удалить раздел'),
            message: tr('private_library.section_edit.delete_confirm', `Удалить раздел «${name}» и его подразделы?`, { name }),
            confirmText: tr('private_library.common.delete', 'Удалить'),
            cancelText: tr('private_library.common.cancel', 'Отмена'),
            confirmButtonClass: 'btn-danger',
            onConfirm: doDelete,
          });
          return;
        }
      } catch (e) {
      }
      if (confirm(tr('private_library.section_edit.delete_confirm', `Удалить раздел «${name}» и его подразделы?`, { name }))) {
        doDelete();
      }
    }

    async function handleTocRootTitleChange() {
      const tocId = state.activeTocId;
      const input = document.getElementById('book-edit-toc-root-title');
      if (!tocId || !Number.isFinite(Number(tocId)) || !input) return;
      const title = String(input.value || '').trim();
      if (!title) {
        const active = state.tocList.find(t => Number(t && t.id) === Number(tocId));
        input.value = active && active.title ? String(active.title) : '';
        return;
      }
      try {
        const data = await apiRequest(`/library/api/toc/${encodeURIComponent(String(tocId))}`, {
          method: 'PATCH',
          body: JSON.stringify({ title }),
        });
        if (!data || !data.success) {
          showToast((data && (data.error || data.message)) ? String(data.error || data.message) : tr('private_library.book_edit.toc_rename_failed', 'Ошибка переименования оглавления'));
          return;
        }
        const idx = state.tocList.findIndex(t => Number(t && t.id) === Number(tocId));
        if (idx >= 0 && data.section) state.tocList[idx] = data.section;
        setBookEditDirty(true);
        renderTocTabs();
      } catch (e) {
        showToast(tr('private_library.book_edit.toc_rename_failed', 'Ошибка переименования оглавления'));
      }
    }

    async function renderBookViewTocSelector(bookId) {
      const selector = document.getElementById('bookViewTocSelector');
      const select = document.getElementById('book-view-toc-select');
      if (!selector || !select) return;
      if (state.activeBookIsWorkbook) {
        selector.style.display = 'none';
        return;
      }
      const bookKey = Number(bookId);
      let tocs = state.bookViewTocList || [];
      if (state.bookViewTocListLoadedFor !== bookKey) {
        try {
          const data = await apiRequest(`/library/api/book/${encodeURIComponent(String(bookId))}/tocs`);
          tocs = (data && data.success && Array.isArray(data.tocs)) ? data.tocs : [];
        } catch (e) {
          tocs = [];
        }
        state.bookViewTocList = tocs;
        state.bookViewTocListLoadedFor = bookKey;
      }

      select.innerHTML = '';
      const allOpt = document.createElement('option');
      allOpt.value = '';
      allOpt.textContent = 'Весь список';
      select.appendChild(allOpt);
      for (const toc of tocs) {
        const id = Number(toc && toc.id);
        if (!Number.isFinite(id)) continue;
        const opt = document.createElement('option');
        opt.value = String(id);
        opt.textContent = String(toc.title || 'Оглавление');
        select.appendChild(opt);
      }

      const ids = tocs.map(t => Number(t && t.id));
      if (state.bookViewTocId != null && !ids.includes(Number(state.bookViewTocId))) {
        state.bookViewTocId = null;
      }
      select.value = state.bookViewTocId != null ? String(state.bookViewTocId) : '';
      selector.style.display = '';
    }

    async function renderBookViewGoal0Progress(bookId) {
      const wrap = document.getElementById('bookViewGoal0Progress');
      const fill = document.getElementById('bookViewGoal0ProgressFill');
      const label = document.getElementById('bookViewGoal0ProgressLabel');
      if (!wrap) return;
      if (state.activeBookIsWorkbook) {
        wrap.style.display = 'none';
        return;
      }
      let doneRows = 0;
      let totalRows = 0;
      try {
        const data = await apiRequest(`/library/api/book/${encodeURIComponent(String(bookId))}/goal0-progress`);
        doneRows = (data && data.success) ? Number(data.done_rows) || 0 : 0;
        totalRows = (data && data.success) ? Number(data.total_rows) || 0 : 0;
      } catch (e) {
        doneRows = 0;
        totalRows = 0;
      }
      if (label) label.textContent = `${doneRows}/${totalRows}`;
      if (fill) fill.style.width = totalRows > 0 ? `${Math.round((doneRows / totalRows) * 100)}%` : '0%';
      wrap.style.display = '';
    }

    async function deleteBook(bookId) {
      const idNum = Number(bookId);
      if (!Number.isFinite(idNum) || idNum <= 0) return;

      showLoadingIndicator(tr('private_library.book_edit.book_deleting', 'Удаление книги...'));
      try {
        const data = await apiRequest(`/library/api/book/${encodeURIComponent(String(idNum))}`, {
          method: 'DELETE',
          body: JSON.stringify({}),
        });

        if (!data || !data.success) {
          showToast((data && (data.error || data.message)) ? String(data.error || data.message) : tr('private_library.book_edit.book_delete_failed', 'Ошибка удаления книги'));
          return;
        }

        try { closeBookViewModal(); } catch (e) { }
        showToast(tr('private_library.book_edit.book_deleted', 'Книга удалена'), { durationMs: 1800 });

        // 0. Чистим обложку книги из SW-кеша (все версии filename).
        try {
          if (navigator.serviceWorker && navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({ action: 'purgeBookCover', bookId: String(idNum) });
          }
        } catch (e) {
          // purge не критичен
        }

        // 1. Удаляем карточку из списка приватной библиотеки без полной перерисовки.
        try {
          if (window.PrivateLibraryModal && typeof window.PrivateLibraryModal.removeBook === 'function') {
            window.PrivateLibraryModal.removeBook(idNum);
          } else if (window.PrivateLibraryModal && typeof window.PrivateLibraryModal.reload === 'function') {
            window.PrivateLibraryModal.reload().catch(() => { });
          }
        } catch (e2) {
        }

        // 2. Чистим кеш книг и диктантов в IndexedDB.
        try {
          const idb = window.IdbManager;
          const deletedBookIds = Array.isArray(data.deleted_book_ids) ? data.deleted_book_ids : [idNum];
          const deletedDictationIds = Array.isArray(data.deleted_dictation_ids) ? data.deleted_dictation_ids : [];
          if (idb && typeof idb.idbDelete === 'function') {
            for (const bid of deletedBookIds) {
              const b = Number(bid);
              if (!Number.isFinite(b)) continue;
              await idb.idbDelete('book_view', getBookViewCacheKey(b, false));
              await idb.idbDelete('book_view', getBookViewCacheKey(b, true));
              await idb.idbDelete('book_view', getSectionDictationsCacheKey(b));
            }
          }
          if (idb && typeof idb.idbDeleteDictationCache === 'function') {
            for (const did of deletedDictationIds) {
              await idb.idbDeleteDictationCache(`dict_${did}`);
            }
          }
        } catch (e2) {
        }
      } catch (e) {
        showToast(tr('private_library.book_edit.book_delete_failed', 'Ошибка удаления книги'));
      } finally {
        hideLoadingIndicator();
      }
    }

    function setDictationTargetBook(bookId) {
      try {
        // Формат должен совпадать с desktop.js и ожиданиями _handleSave():
        // JSON-объект { book_id: <number> }, а не голая строка "123".
        var id = Number(bookId);
        if (id > 0) {
          sessionStorage.setItem('dictationTargetBook', JSON.stringify({ book_id: id }));
        }
      } catch (e) {
      }
    }

    /**
     * Открыть редактор нового диктанта с зарезервированным на сервере ID.
     * Устаревшая схема dict_temp_* больше не используется: при создании
     * диктанта сразу резервируется реальный dict_<id> через /api/dictation/reserve_id
     * (точно так же, как это делает desktop.js для рабочей тетради).
     */
    async function openNewDictationWithReservedId(targetBookId) {
      var reservedId = '';
      var reservedDbId = null;
      try {
        var token = getToken();
        if (token) {
          var reserveResp = await fetch('/api/dictation/reserve_id', {
            headers: { 'Authorization': 'Bearer ' + token }
          });
          var reserveData = await reserveResp.json();
          if (reserveData.success && reserveData.dictation_id) {
            reservedId = reserveData.dictation_id;
            reservedDbId = reserveData.id;
            console.log('[bookModal] Зарезервирован ID диктанта:', reservedId);
          }
        }
      } catch (e2) {
        console.warn('[bookModal] Ошибка резервирования ID диктанта:', e2);
      }

      if (!reservedId) {
        console.error('[bookModal] Не удалось зарезервировать ID диктанта');
        showToast(tr('private_library.book_edit.dictation_create_failed', 'Не удалось создать диктант. Проверьте подключение и попробуйте ещё раз.'), { durationMs: 4000 });
        return;
      }

      if (typeof setDictationTargetBook === 'function' && targetBookId) {
        setDictationTargetBook(targetBookId);
      }

      // Запоминаем, что редактор нового диктанта открыт из этой книги/раздела,
      // чтобы после сохранения сразу обновить список в уже открытой модалке книги.
      state.pendingNewDictation = {
        bookId: targetBookId ? parseInt(String(targetBookId), 10) : null,
        dictationId: reservedId,
        dbId: reservedDbId,
        openedAt: Date.now(),
      };

      if (window.DictationEditorModal && typeof window.DictationEditorModal.open === 'function') {
        window.DictationEditorModal.open({
          isNewDictation: true,
          dictationId: reservedId,
          dbId: reservedDbId,
          // Язык оригинала нового диктанта — язык книги, из которой создаём диктант.
          // Фолбэк — актуальный язык в шапке рабочего стола.
          originalLanguage: (function () {
            try {
              var bookLang = state.activeBookOriginalLanguage
                ? String(state.activeBookOriginalLanguage).trim().toLowerCase()
                : '';
              if (bookLang) return bookLang;
            } catch (e) {}
            try {
              if (window.Desktop && window.Desktop._activeLanguage) {
                var v = String(window.Desktop._activeLanguage).trim().toLowerCase();
                if (v) return v;
              }
            } catch (e) {}
            try {
              var ud = window.UM && window.UM.userData ? window.UM.userData : null;
              if (ud && ud.current_learning) return String(ud.current_learning).trim().toLowerCase();
            } catch (e) {}
            return '';
          })(),
          translationLanguage: '',
          title: '',
          level: '',
          coverUrl: '',
          sentences: [],
          audio_user_shared: null,
          audio_order: '',
        });
      }
    }

    function setBookEditDirty(nextDirty) {
      state.bookEditDirty = !!nextDirty;
      const star = document.getElementById('book-edit-unsaved-star');
      if (star) {
        star.style.display = state.bookEditDirty ? '' : 'none';
      }

      // Общий механизм: одна звезда под дискеткой (цвет наследуется от кнопки).
      try {
        const saveBtn = document.querySelector('#book-edit-modal .book-edit-save-header');
        if (!saveBtn || !window.UnsavedStars || typeof window.UnsavedStars.attach !== 'function') return;
        if (!saveBtn.__bookUnsavedStarsCtrl) {
          saveBtn.__bookUnsavedStarsCtrl = window.UnsavedStars.attach(saveBtn, 1);
        }
        saveBtn.__bookUnsavedStarsCtrl.setStates([{ on: state.bookEditDirty, color: '' }]);
      } catch (e) {
        try { console.warn('[BookModal] setBookEditDirty stars error:', e); } catch (e2) {}
      }
    }

    function getDefaultOriginalLanguageForNewBook() {
      // Язык оригинала новой книги по умолчанию — актуальный язык в шапке рабочего стола
      // (window.Desktop._activeLanguage). Если его нет — изучаемый язык пользователя,
      // затем родной язык, и только в самом конце 'en'.
      try {
        if (window.Desktop && window.Desktop._activeLanguage) {
          const v = String(window.Desktop._activeLanguage).trim().toLowerCase();
          if (v) return v;
        }
      } catch (e) {}
      try {
        if (window.USER_LANGUAGE_DATA && window.USER_LANGUAGE_DATA.currentLearning) {
          const v = String(window.USER_LANGUAGE_DATA.currentLearning).toLowerCase();
          if (v) return v;
        }
      } catch (e) {}
      try {
        const ud = window.UM && window.UM.userData ? window.UM.userData : null;
        if (ud && ud.current_learning) return String(ud.current_learning).toLowerCase();
      } catch (e) {}
      try {
        const v = window.USER_LANGUAGE_DATA && window.USER_LANGUAGE_DATA.nativeLanguage
          ? String(window.USER_LANGUAGE_DATA.nativeLanguage).toLowerCase()
          : '';
        if (v) return v;
      } catch (e) {}
      return 'en';
    }

    function getBookCroppedCoverBlob() {
      try {
        const m = window.CoverManager;
        if (m && typeof m.getCroppedBlob === 'function') {
          return m.getCroppedBlob('book');
        }
      } catch (e) {
      }
      return null;
    }

    function clearBookCroppedCoverBlob() {
      try {
        const m = window.CoverManager;
        if (m && typeof m.clearCroppedBlob === 'function') {
          m.clearCroppedBlob('book');
        }
      } catch (e) {
      }
    }

    function renderBookVisibilityToggle() {
      const btn = document.getElementById('book-visibility-toggle');
      const hidden = document.getElementById('book-visibility-input');
      if (!btn) return;
      const isPublic = hidden && hidden.value === 'public';

      const t = (key, fallback) => {
        try {
          if (window.I18n && typeof window.I18n.t === 'function') {
            const v = window.I18n.t(key);
            if (v && v !== key) return String(v);
          }
        } catch (e) {
        }
        return fallback;
      };

      const shortLabel = isPublic
        ? t('private_library.book_edit.visibility_public_short', 'Публичная')
        : t('private_library.book_edit.visibility_private_short', 'Приватная');
      const fullLabel = isPublic
        ? t('private_library.book_edit.visibility_public', 'Публичная')
        : t('private_library.book_edit.visibility_private', 'Приватная');

      const labelEl = document.getElementById('book-visibility-label');
      if (labelEl) labelEl.textContent = shortLabel;

      btn.dataset.checked = isPublic ? '1' : '0';
      btn.setAttribute('aria-pressed', isPublic ? 'true' : 'false');
      btn.title = fullLabel;
      btn.setAttribute('aria-label', fullLabel);
      btn.innerHTML = '<i data-lucide="' + (isPublic ? 'circle-check-big' : 'circle') + '"></i>';
      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons({ root: btn });
        }
      } catch (e) {
      }
    }

    function toggleBookVisibility() {
      const btn = document.getElementById('book-visibility-toggle');
      const hidden = document.getElementById('book-visibility-input');
      if (!hidden) return;
      const nextPublic = hidden.value !== 'public';
      hidden.value = nextPublic ? 'public' : 'private';
      if (btn) btn.dataset.checked = nextPublic ? '1' : '0';
      renderBookVisibilityToggle();
      setBookEditDirty(true);
    }

    function _normalizeBookAuthorUrl(url) {
      const raw = String(url || '').trim();
      if (!raw) return '';
      if (!/^https?:\/\//i.test(raw)) {
        return 'https://' + raw;
      }
      return raw;
    }

    function updateBookAuthorUrlCheckButton() {
      const input = document.getElementById('book-author-materials-url-input');
      const btn = document.getElementById('book-author-url-check');
      if (!btn) return;
      const url = _normalizeBookAuthorUrl(input ? input.value : '');
      btn.disabled = !url;
    }

    function openBookAuthorUrlInNewTab() {
      const input = document.getElementById('book-author-materials-url-input');
      const url = _normalizeBookAuthorUrl(input ? input.value : '');
      if (!url) return;
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      try {
        a.click();
      } finally {
        document.body.removeChild(a);
      }
    }

    function bindCoverHandlers() {
      try {
        const m = window.CoverManager;
        if (!m || typeof m.bind !== 'function') return;

        // Защита от повторного биндинга при повторных открытиях модалки
        const uploadBtn = document.getElementById('book-cover-upload-btn');
        if (uploadBtn && uploadBtn.getAttribute('data-cover-bound') === '1') return;
        if (uploadBtn) uploadBtn.setAttribute('data-cover-bound', '1');

        m.bind({
          kind: 'book',
          fileInputId: 'book-cover-upload',
          uploadBtnId: 'book-cover-upload-btn',
          clickableId: 'book-cover-clickable',
          previewImgId: 'book-cover-preview',
          placeholderId: 'book-cover-placeholder',
          modalId: 'crop-modal',
          cropImageId: 'crop-image',
          closeBtnId: 'crop-close',
          cancelBtnId: 'crop-cancel',
          confirmBtnId: 'crop-confirm',
          aspectRatio: 1,
          outputWidth: 200,
          outputHeight: 200,
          outputType: 'image/webp',
          outputQuality: 0.9,
          maxFileSizeBytes: 5 * 1024 * 1024,
          successToast: tr('private_library.crop.ready', 'Обложка готова к сохранению'),
          onDirty: () => {
            try { setBookEditDirty(true); } catch (e) { }
          },
          onConfirm: () => {
            try { setBookEditDirty(true); } catch (e) { }
          },
        });
      } catch (e) {
      }
    }

    function openBookViewModal() {
      const modal = document.getElementById('book-view-modal');
      if (!modal) {
        try { console.warn('[BookModal] Missing #book-view-modal element in DOM'); } catch (e) {}
        try { showToast(tr('private_library.book_edit.missing_view_modal', 'Не найдено окно книги (book-view-modal)'), { durationMs: 3500 }); } catch (e) {}
        return;
      }
      modal.style.display = 'flex';
      modal.classList.add('show');
      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons(modal ? { root: modal } : undefined);
        }
      } catch (e) {
      }
    }

    function closeBookViewModal() {
      const modal = document.getElementById('book-view-modal');
      if (!modal) return;
      modal.style.display = 'none';
      modal.classList.remove('show');
    }

    /**
     * После сохранения нового диктанта перечитываем список в уже открытой модалке книги,
     * чтобы свежесозданный диктант появился без переоткрытия модалки.
     */
    function refreshOpenBookViewForNewDictation() {
      var pending = state.pendingNewDictation;
      state.pendingNewDictation = null;
      if (!pending) return;

      var modal = document.getElementById('book-view-modal');
      if (!modal || modal.style.display === 'none') return;

      // Пока редактор открыт, модалка книги остаётся открытой позади него,
      // поэтому обновляем именно её — новый диктант появится сразу в списке.
      if (state.bookViewActiveBookId && isFinite(state.bookViewActiveBookId)) {
        openBookViewBook(state.bookViewActiveBookId, state.activeBookIsWorkbook);
      }
    }

    async function openNewBookWithReservedId() {
      let reservedBookId = null;
      try {
        const token = getToken();
        if (!token) {
          showToast(tr('private_library.common.auth_required', 'Требуется авторизация'), { durationMs: 2500 });
          return;
        }
        const reserveResp = await fetch('/library/api/book/reserve_id', {
          method: 'GET',
          headers: { 'Authorization': 'Bearer ' + token },
          cache: 'no-store',
        });
        const reserveData = await reserveResp.json().catch(() => null);
        if (reserveData && reserveData.success && reserveData.id != null) {
          reservedBookId = Number(reserveData.id);
        }
      } catch (e) {
        console.warn('[BookModal] Ошибка резервирования id книги:', e);
      }

      if (!reservedBookId) {
        showToast(tr('private_library.book_edit.create_failed', 'Не удалось создать книгу. Проверьте соединение и попробуйте ещё раз.'), { durationMs: 4000 });
        return;
      }

      openBookModal({
        __isNewReserved: true,
        id: reservedBookId,
        title: '',
        author_text: '',
        theme: '',
        visibility: 'private',
        short_description: '',
        author_materials_url: '',
        cover_url: '',
        original_language: null,
      });
    }

    function openBookModal(book) {
      try {
        setBookEditDirty(false);
        state.bookEditIsNewReserved = !!(book && book.__isNewReserved);

        const modal = document.getElementById('book-edit-modal');
        const titleEl = document.getElementById('book-edit-title');
        const devIdEl = document.getElementById('book-edit-dev-id');
        const idInput = document.getElementById('book-id-input');
        const titleInput = document.getElementById('book-title-input');
        const authorInput = document.getElementById('book-author-text-input');
        const themeInput = document.getElementById('book-theme-input');
        const visibilityInput = document.getElementById('book-visibility-input');
        const descInput = document.getElementById('book-description-input');
        const authorMaterialsUrlInput = document.getElementById('book-author-materials-url-input');
        const coverPreview = document.getElementById('book-cover-preview');
        const coverPlaceholder = document.getElementById('book-cover-placeholder');
        const coverUploadInput = document.getElementById('book-cover-upload');

        if (!modal) {
          try { console.warn('[BookModal] Missing #book-edit-modal element in DOM'); } catch (e1) { }
          try { showToast(tr('private_library.book_edit.missing_modal', 'Не найдено окно редактирования книги (book-edit-modal)'), { durationMs: 3500 }); } catch (e2) { }
          return;
        }

        state.lastLoadedBook = book || null;

        if (book) {
          if (titleEl) titleEl.textContent = tr('private_library.book_edit.title_edit', 'Редактирование книги');
          if (idInput) idInput.value = book.id;
          if (devIdEl) devIdEl.textContent = book.id != null ? `ID: ${String(book.id)}` : '';
          if (titleInput) titleInput.value = book.title || '';
          if (authorInput) authorInput.value = book.author_text || '';
          if (themeInput) themeInput.value = book.theme || '';
          if (visibilityInput) visibilityInput.value = book.visibility || 'private';
          if (descInput) descInput.value = book.short_description || '';
          if (authorMaterialsUrlInput) authorMaterialsUrlInput.value = book.author_materials_url || '';

          if (coverPreview && coverPlaceholder) {
            if (book.cover_url) {
              coverPreview.src = book.cover_url;
              coverPreview.style.display = 'block';
              coverPlaceholder.style.display = 'none';
            } else {
              coverPreview.style.display = 'none';
              coverPlaceholder.style.display = 'flex';
            }
          }
        } else {
          if (titleEl) titleEl.textContent = tr('private_library.book_edit.title_new', 'Новая книга');
          if (idInput) idInput.value = book && book.id != null ? String(book.id) : '';
          if (devIdEl) devIdEl.textContent = book && book.id != null ? `ID: ${String(book.id)}` : '';
          if (titleInput) titleInput.value = book ? (book.title || '') : '';
          if (authorInput) authorInput.value = book ? (book.author_text || '') : '';
          if (themeInput) themeInput.value = book ? (book.theme || '') : '';
          if (visibilityInput) visibilityInput.value = book ? (book.visibility || 'private') : 'private';
          if (descInput) descInput.value = book ? (book.short_description || '') : '';
          if (authorMaterialsUrlInput) authorMaterialsUrlInput.value = book ? (book.author_materials_url || '') : '';
          if (coverPreview && coverPlaceholder) {
            coverPreview.style.display = 'none';
            coverPlaceholder.style.display = 'flex';
            coverPreview.src = '';
          }
          if (coverUploadInput) coverUploadInput.value = '';
        }

        modal.style.display = 'flex';
        modal.classList.add('show');

        // Панель закладок видна всегда (минимум закладка «Описание»).
        // Оглавления доступны только для уже сохранённой книги: для новой
        // (зарезервированной) книги кнопка «+» (добавить оглавление) недоступна.
        const tocPanel = document.getElementById('book-edit-tabs-panel');
        const isNewReserved = state.bookEditIsNewReserved;
        const hasRealId = book && book.id != null && !isNewReserved;
        if (tocPanel) {
          tocPanel.style.display = '';
        }
        const tocAddBtn = document.getElementById('book-edit-toc-add');
        if (tocAddBtn) {
          tocAddBtn.disabled = !hasRealId;
        }
        state.activeBookTab = 'description';
        if (hasRealId) {
          loadTocs(Number(book.id));
        } else {
          state.tocBookId = null;
          state.tocList = [];
          state.activeTocId = null;
          state.activeTocSections = [];
          state.selectedTocSectionId = null;
          renderTocTabs();
          renderTocSections();
        }

        renderBookVisibilityToggle();
        updateBookAuthorUrlCheckButton();

        // Для новой книги (book.__isNewReserved с original_language: null) берём дефолт
        // из активного языка в шапке стола, а не из профильного значения.
        const defaultLang = (book && book.original_language) ? book.original_language : getDefaultOriginalLanguageForNewBook();
        state.bookLanguageSelected = defaultLang ? String(defaultLang).trim().toLowerCase() : '';
        initBookLanguageSelector(defaultLang);

        try {
          const trackIds = [
            'book-title-input',
            'book-author-text-input',
            'book-author-materials-url-input',
            'book-theme-input',
            'book-visibility-input',
            'book-description-input',
          ];
          trackIds.forEach((id) => {
            const el = document.getElementById(id);
            if (!el) return;
            if (el.dataset && el.dataset.bookDirtyBound === '1') return;
            if (el.dataset) el.dataset.bookDirtyBound = '1';
            el.addEventListener('input', () => setBookEditDirty(true));
            el.addEventListener('change', () => setBookEditDirty(true));
          });
        } catch (e) {
        }

        try {
          if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons(modal ? { root: modal } : undefined);
          }
        } catch (e) {
        }

        try {
          if (window.CoverManager) {
            bindCoverHandlers();
          }
        } catch (e) {
        }
      } catch (e) {
        try { console.warn('[BookModal] openBookModal failed', e); } catch (e2) { }
        try { showToast(tr('private_library.book_edit.open_failed', 'Ошибка открытия окна редактирования книги'), { durationMs: 3500 }); } catch (e3) { }
      }
    }

    function _doCloseBookModalNow() {
      const modal = document.getElementById('book-edit-modal');
      if (modal) {
        modal.style.display = 'none';
        modal.classList.remove('show');
      }
      setBookEditDirty(false);
      clearBookCroppedCoverBlob();
    }

    function requestCloseBookModal() {
      if (!state.bookEditDirty) {
        _doCloseBookModalNow();
        return;
      }

      try {
        if (window.DesktopConfirmModal && typeof window.DesktopConfirmModal.open === 'function') {
          window.DesktopConfirmModal.open({
            title: tr('private_library.book_edit.save_changes_confirm', 'Сохранить изменения?'),
            showSave: true,
            onDiscard: () => {
              _doCloseBookModalNow();
            },
            onSave: async () => {
              const ok = await handleSaveBook();
              if (ok) _doCloseBookModalNow();
            },
          });
          return;
        }
      } catch (e) {
      }

      _doCloseBookModalNow();
    }

    function closeBookModal() {
      requestCloseBookModal();
    }

    function initBookLanguageSelector(selectedLanguage) {
      const container = document.getElementById('book-language-selector');
      if (!container) return;
      container.innerHTML = '';

      const initSelector = () => {
        if (!window.LanguageManager || !window.LanguageManager.isInitialized) {
          setTimeout(initSelector, 100);
          return;
        }

        const languageData = window.LanguageManager.getLanguageData();
        if (!languageData) return;

        const defaultLanguage = selectedLanguage || (window.USER_LANGUAGE_DATA && window.USER_LANGUAGE_DATA.nativeLanguage) || 'en';

        if (typeof window.initLanguageSelector === 'function') {
          state.bookLanguageSelector = window.initLanguageSelector('book-language-selector', {
            mode: 'native-selector',
            nativeLanguage: defaultLanguage,
            languageData: languageData,
            onLanguageChange: function (values) {
              try {
                const v = values && values.nativeLanguage ? String(values.nativeLanguage).trim().toLowerCase() : '';
                if (v) {
                  state.bookLanguageSelected = v;
                }
                setBookEditDirty(true);
              } catch (e) {
              }
            },
          });
        }
      };

      initSelector();
    }

    async function handleSaveBook(evt) {
      try {
        if (evt && typeof evt.preventDefault === 'function') evt.preventDefault();
      } catch (e) {
      }

      const idInput = document.getElementById('book-id-input');
      const titleInput = document.getElementById('book-title-input');
      const authorInput = document.getElementById('book-author-text-input');
      const themeInput = document.getElementById('book-theme-input');
      const visibilityInput = document.getElementById('book-visibility-input');
      const descInput = document.getElementById('book-description-input');
      const authorMaterialsUrlInput = document.getElementById('book-author-materials-url-input');
      const coverUploadInput = document.getElementById('book-cover-upload');

      const bookId = idInput && idInput.value ? parseInt(idInput.value, 10) : null;

      if (!titleInput || !String(titleInput.value || '').trim()) {
        showToast(tr('private_library.book_edit.title_required', 'Введите название книги'), { durationMs: 2500 });
        return false;
      }

      // Читаем язык оригинала из явно отслеживаемого состояния, затем из селектора.
      // Если селектор ещё не инициализирован (асинхронно) — берём последнее загруженное
      // значение книги, чтобы не отправить пустую строку (backend отбрасывает пустое).
      let originalLanguage = '';
      if (state.bookLanguageSelected) {
        originalLanguage = String(state.bookLanguageSelected);
      } else if (state.bookLanguageSelector && typeof state.bookLanguageSelector.getValues === 'function') {
        try {
          const values = state.bookLanguageSelector.getValues();
          originalLanguage = (values && values.nativeLanguage) ? String(values.nativeLanguage).trim().toLowerCase() : '';
        } catch (e) {
        }
      }
      if (!originalLanguage && state.lastLoadedBook && state.lastLoadedBook.original_language) {
        originalLanguage = String(state.lastLoadedBook.original_language).trim().toLowerCase();
      }

      showLoadingIndicator(tr('private_library.book_edit.saving', 'Сохранение книги...'));

      try {
        let data;
        const token = getToken();

        const croppedBlob = getBookCroppedCoverBlob();
        const hasCover = croppedBlob || (coverUploadInput && coverUploadInput.files && coverUploadInput.files[0]);

        if (hasCover) {
          const formData = new FormData();
          formData.append('title', String(titleInput.value || '').trim());
          formData.append('author_text', String(authorInput && authorInput.value ? authorInput.value : '').trim());
          formData.append('original_language', String(originalLanguage || ''));
          formData.append('theme', String(themeInput && themeInput.value ? themeInput.value : '').trim());
          formData.append('visibility', String(visibilityInput && visibilityInput.value ? visibilityInput.value : 'private'));
          formData.append('short_description', String(descInput && descInput.value ? descInput.value : '').trim());
          if (authorMaterialsUrlInput) {
            formData.append('author_materials_url', String(authorMaterialsUrlInput.value || '').trim());
          }

          if (croppedBlob) {
            formData.append('cover', croppedBlob, 'cover.webp');
          } else {
            formData.append('cover', coverUploadInput.files[0]);
          }

          const headers = {};
          if (token) headers.Authorization = `Bearer ${token}`;

          if (bookId) {
            const response = await fetch(`/library/api/book/${bookId}`, {
              method: 'PATCH',
              headers,
              body: formData,
            });
            data = await response.json();
          } else {
            const response = await fetch('/library/api/book', {
              method: 'POST',
              headers,
              body: formData,
            });
            data = await response.json();
          }
        } else {
          const payload = {
            title: String(titleInput.value || '').trim(),
            author_text: String(authorInput && authorInput.value ? authorInput.value : '').trim(),
            original_language: String(originalLanguage || ''),
            theme: String(themeInput && themeInput.value ? themeInput.value : '').trim(),
            visibility: String(visibilityInput && visibilityInput.value ? visibilityInput.value : 'private'),
            short_description: String(descInput && descInput.value ? descInput.value : '').trim(),
          };

          if (authorMaterialsUrlInput) {
            payload.author_materials_url = String(authorMaterialsUrlInput.value || '').trim() || null;
          }

          if (bookId) {
            data = await apiRequest(`/library/api/book/${bookId}`, {
              method: 'PATCH',
              body: JSON.stringify(payload),
            });
          } else {
            data = await apiRequest('/library/api/book', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
          }
        }

        if (!data || !data.success) {
          hideLoadingIndicator();
          showToast((data && data.error) ? data.error : tr('private_library.book_edit.save_failed', 'Ошибка сохранения книги'));
          return false;
        }

        // Обложка могла измениться (новая версия filename) — чистим старые
        // варианты из SW-кеша, чтобы не показывать устаревшее изображение.
        const savedBookId = data && data.book ? data.book.id : bookId;
        if (savedBookId && hasCover) {
          try {
            if (navigator.serviceWorker && navigator.serviceWorker.controller) {
              navigator.serviceWorker.controller.postMessage({ action: 'purgeBookCover', bookId: String(savedBookId) });
            }
          } catch (e) {
            // purge не критичен
          }
        }

        setBookEditDirty(false);
        clearBookCroppedCoverBlob();

        const wasNewReserved = !!state.bookEditIsNewReserved;
        state.bookEditIsNewReserved = false;

        // После сохранения книга получает реальный id — активируем панель оглавлений.
        if (savedBookId && Number(savedBookId) > 0) {
          const tocPanel = document.getElementById('book-edit-tabs-panel');
          if (tocPanel) tocPanel.style.display = '';
          const tocAddBtn = document.getElementById('book-edit-toc-add');
          if (tocAddBtn) tocAddBtn.disabled = false;
          if (idInput) idInput.value = String(savedBookId);
          await loadTocs(Number(savedBookId));
        }

        try {
          if (bookId && state.bookViewActiveBookId && Number(bookId) === Number(state.bookViewActiveBookId)) {
            await openBookViewBook(state.bookViewActiveBookId, state.activeBookIsWorkbook);
          }
        } catch (e) {
        }

        // Новая книга: добавляем карточку в приватную библиотеку без полной перерисовки.
        if (wasNewReserved && data && data.book) {
          try {
            if (window.PrivateLibraryModal && typeof window.PrivateLibraryModal.addBook === 'function') {
              window.PrivateLibraryModal.addBook(data.book);
            } else if (window.PrivateLibraryModal && typeof window.PrivateLibraryModal.reload === 'function') {
              window.PrivateLibraryModal.reload().catch(() => { });
            }
          } catch (e2) {
          }
        }

        hideLoadingIndicator();
        showToast(tr('private_library.common.saved', 'Сохранено'), { durationMs: 1500 });
        return true;
      } catch (error) {
        hideLoadingIndicator();
        showToast(tr('private_library.book_edit.save_failed', 'Ошибка сохранения книги'));
        return false;
      }
    }

    function renderActiveBookCard(book, container, options) {
      const target = container || document.getElementById('bookViewCardInner');
      if (!target) return;

      const opts = options && typeof options === 'object' ? options : {};

      const bookTitle = book && book.title ? String(book.title) : 'Книга';
      const creatorName = book && (book.creator_username || book.creator_name) ? String(book.creator_username || book.creator_name) : '';
      const creatorUserId = book && book.creator_user_id ? Number(book.creator_user_id) : null;
      const finalAvatarUrl = creatorUserId
        ? withCacheBust(`/user/api/avatar?user_id=${encodeURIComponent(String(creatorUserId))}&size=small`)
        : '';

      const coverUrlRaw = book && book.cover_url ? String(book.cover_url) : '';
      const coverV = coverUrlRaw && coverUrlRaw.includes('/library/api/book-cover')
        ? (book.updated_at || Date.now())
        : (window.__APP_BUILD || '1');
      const coverUrl = coverUrlRaw ? withCacheBustVersion(coverUrlRaw, coverV) : '';
      const visibility = book && book.visibility ? String(book.visibility) : '';

      const visibilityBadge = visibility
        ? `<span class="badge badge--${escapeHtml(visibility)}">${escapeHtml(visibility)}</span>`
        : '';

      const closeButton = '<button class="btn-close-active-book" type="button" aria-label="Закрыть" title="Закрыть"><i data-lucide="x"></i></button>';

      const coverContent = coverUrl
        ? `<img src="${escapeHtml(coverUrl)}" alt="" class="book-card-max-cover-img" onerror="this.onerror=null;this.src='/static/data/covers/cover_en.webp'">`
        : `<div class="book-card-max-cover-placeholder"><i data-lucide="image"></i></div>`;

      const cardBookId = book && book.id != null ? Number(book.id) : null;
      const isBookOnDesk = cardBookId != null
        && window.DictationKart && typeof window.DictationKart.isBookOnDesk === 'function'
        ? window.DictationKart.isBookOnDesk(cardBookId)
        : false;

      target.innerHTML = `
        <div class="book-card-max">
          ${closeButton}
          <div class="book-card-max-cover-wrapper">
            <div class="book-card-max-cover">${coverContent}</div>
            <div class="book-card-max-creator">
              <div class="book-card-max-creator-avatar">
                ${finalAvatarUrl
                  ? `<img src="${escapeHtml(finalAvatarUrl)}" alt="${escapeHtml(creatorName)}" onerror="this.parentElement.innerHTML='<i data-lucide=\\'user\\'></i>'; if (window.lucide) lucide.createIcons();">`
                  : '<i data-lucide="user"></i>'
                }
              </div>
              <div class="book-card-max-creator-name">${escapeHtml(creatorName)}</div>
            </div>
          </div>

          <div class="book-card-max-info">
            <div class="book-card-max-header">
              <div class="book-card-max-header-left">
                ${visibilityBadge}
                <div class="book-card-max-title-author-wrapper">
                  <h2 class="book-card-max-title">${escapeHtml(bookTitle)}</h2>
                  ${book && book.author_text ? `<p class="book-card-max-author">${escapeHtml(book.author_text)}</p>` : ''}
                </div>
              </div>
            </div>

            ${book && book.short_description ? `<p class="book-card-max-description">${escapeHtml(book.short_description)}</p>` : ''}

            <div class="book-card-max-actions">
              <div class="book-view-goal0-progress" id="bookViewGoal0Progress" style="display: none;">
                <div class="book-view-goal0-progress-bar">
                  <div class="book-view-goal0-progress-fill" id="bookViewGoal0ProgressFill"></div>
                </div>
                <div class="book-view-goal0-progress-label" id="bookViewGoal0ProgressLabel"></div>
              </div>

              <div class="book-card-max-actions-row">
                <div class="book-view-toc-selector" id="bookViewTocSelector" style="display: none;">
                  <label for="book-view-toc-select"></label>
                  <select id="book-view-toc-select" class="form-control"></select>
                </div>

                ${cardBookId != null
                  ? `<button type="button" class="book-card-max-desk-btn ${isBookOnDesk ? 'on-desk' : ''}" data-book-desk-toggle="${escapeHtml(String(cardBookId))}" title="${isBookOnDesk ? 'Убрать с рабочего стола' : 'Добавить на рабочий стол'}" aria-label="${isBookOnDesk ? 'Убрать с рабочего стола' : 'Добавить на рабочий стол'}"><i data-lucide="${isBookOnDesk ? 'arrow-big-down-dash' : 'arrow-big-up-dash'}"></i></button>`
                  : ''}

                <div class="dropdown-menu-wrapper">
                  <button class="book-card-max-btn dropdown-toggle btn-book-actions" type="button" title="Действия">
                    <i data-lucide="more-vertical"></i>
                  </button>
                  <div class="dropdown-menu book-actions-menu" style="display: none;">
                    <button class="dropdown-menu-item" data-action="add-dictation" type="button">
                      <i data-lucide="plus"></i>
                      <span>Добавить диктант</span>
                    </button>
                    <button class="dropdown-menu-item" data-action="edit-book" type="button">
                      <i data-lucide="edit-3"></i>
                      <span>Редактировать книгу</span>
                    </button>
                    <button class="dropdown-menu-item" data-action="toggle-book-on-desk" type="button">
                      <i data-lucide="arrow-big-up-dash"></i>
                      <span>${isBookOnDesk ? 'Убрать с рабочего стола' : 'Добавить на рабочий стол'}</span>
                    </button>
                    <button class="dropdown-menu-item dropdown-menu-item-danger" data-action="delete-book" type="button">
                      <i data-lucide="trash-2"></i>
                      <span>Удалить книгу</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;

      const closeBtn = target.querySelector('.btn-close-active-book');
      if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (typeof opts.onClose === 'function') opts.onClose();
        });
      }

      const deskToggleBtn = target.querySelector('.book-card-max-desk-btn');
      if (deskToggleBtn) {
        deskToggleBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const id = Number(deskToggleBtn.getAttribute('data-book-desk-toggle'));
          if (!Number.isFinite(id)) return;
          const isOn = window.DictationKart && typeof window.DictationKart.isBookOnDesk === 'function'
            ? window.DictationKart.isBookOnDesk(id)
            : false;

          if (isOn) {
            // Убираем книгу со своего стола напрямую.
            try {
              if (window.DictationKart && typeof window.DictationKart.removeBookFromDesk === 'function') {
                await window.DictationKart.removeBookFromDesk(id);
              }
            } catch (e2) {
            }
          } else {
            // Добавление — через модалку (себе или ученикам группы).
            try {
              if (window.AddToDeskModal && typeof window.AddToDeskModal.open === 'function') {
                window.AddToDeskModal.open(id, { type: 'book' });
              }
            } catch (e2) {
            }
            return;
          }

          try {
            const nowOn = window.DictationKart && typeof window.DictationKart.isBookOnDesk === 'function'
              ? window.DictationKart.isBookOnDesk(id)
              : false;
            deskToggleBtn.classList.toggle('on-desk', nowOn);
            deskToggleBtn.setAttribute('title', nowOn ? 'Убрать с рабочего стола' : 'Добавить на рабочий стол');
            deskToggleBtn.setAttribute('aria-label', nowOn ? 'Убрать с рабочего стола' : 'Добавить на рабочий стол');
            const icon = deskToggleBtn.querySelector('i[data-lucide]');
            if (icon) icon.setAttribute('data-lucide', nowOn ? 'arrow-big-down-dash' : 'arrow-big-up-dash');
            if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons(deskToggleBtn ? { root: deskToggleBtn } : undefined);
          } catch (e2) {
          }
        });
      }

      const tocSelect = target.querySelector('#book-view-toc-select');
      if (tocSelect && tocSelect.dataset.bound !== '1') {
        tocSelect.dataset.bound = '1';
        tocSelect.addEventListener('change', (e) => {
          const val = e && e.target ? e.target.value : '';
          state.bookViewTocId = (val === '' || val == null) ? null : Number(val);
          if (state.bookViewActiveBookId != null) {
            openBookViewBook(state.bookViewActiveBookId, false);
          }
        });
      }

      const bookActionsBtn = target.querySelector('.btn-book-actions');
      const bookActionsMenu = target.querySelector('.book-actions-menu');
      if (bookActionsBtn && bookActionsMenu) {
        bookActionsBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const isVisible = bookActionsMenu.classList.contains('show');
          if (isVisible) {
            bookActionsMenu.classList.remove('show');
            bookActionsMenu.style.display = 'none';
          } else {
            bookActionsMenu.classList.add('show');
            bookActionsMenu.style.display = 'block';
            setTimeout(() => {
              const closeMenuHandler = function (ev) {
                if (!bookActionsMenu.contains(ev.target) && !bookActionsBtn.contains(ev.target)) {
                  bookActionsMenu.classList.remove('show');
                  bookActionsMenu.style.display = 'none';
                  document.removeEventListener('click', closeMenuHandler);
                }
              };
              document.addEventListener('click', closeMenuHandler);
            }, 0);
          }
        });

        bookActionsMenu.addEventListener('click', async (e) => {
          const item = e.target.closest('.dropdown-menu-item');
          if (!item) return;
          e.preventDefault();
          e.stopPropagation();

          const action = item.getAttribute('data-action');
          bookActionsMenu.classList.remove('show');
          bookActionsMenu.style.display = 'none';

          if (action === 'add-dictation') {
            // Резервируем dict_<id> на сервере и открываем редактор
            const id = (book && book.id != null) ? Number(book.id) : state.bookViewActiveBookId;
            openNewDictationWithReservedId(id);
            return;
          }
          if (action === 'edit-book') {
            openBookModal(book);
            return;
          }
          if (action === 'toggle-book-on-desk') {
            const id = (book && book.id != null) ? Number(book.id) : state.bookViewActiveBookId;
            if (id != null) {
              const isOn = window.DictationKart && typeof window.DictationKart.isBookOnDesk === 'function'
                ? window.DictationKart.isBookOnDesk(Number(id))
                : false;
              if (isOn) {
                try {
                  if (window.DictationKart && typeof window.DictationKart.removeBookFromDesk === 'function') {
                    await window.DictationKart.removeBookFromDesk(Number(id));
                  }
                } catch (e2) {
                }
                // Перерисовываем карточку книги, чтобы значок/пункт меню обновили состояние.
                try {
                  renderActiveBookCard(book, target, opts);
                } catch (e2) {
                }
              } else {
                try {
                  if (window.AddToDeskModal && typeof window.AddToDeskModal.open === 'function') {
                    window.AddToDeskModal.open(Number(id), { type: 'book' });
                  }
                } catch (e2) {
                }
              }
            }
            return;
          }
          if (action === 'delete-book') {
            try {
              if (window.DesktopConfirmModal && typeof window.DesktopConfirmModal.confirm === 'function') {
                window.DesktopConfirmModal.confirm({
                  title: 'Удалить книгу',
                  message: `Вы уверены, что хотите удалить книгу "${String(book && book.title ? book.title : 'книгу')}"?`,
                  confirmText: 'Удалить',
                  cancelText: 'Отмена',
                  confirmButtonClass: 'btn-danger',
                  onConfirm: () => deleteBook(book && book.id != null ? book.id : state.bookViewActiveBookId),
                });
                return;
              }
            } catch (e3) {
            }

            if (confirm(`Вы уверены, что хотите удалить книгу "${String(book && book.title ? book.title : 'книгу')}"?`)) {
              deleteBook(book && book.id != null ? book.id : state.bookViewActiveBookId);
            }
            return;
          }
        });
      }

      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons(target ? { root: target } : undefined);
        }
      } catch (e) {
      }
    }

    function renderBookContentTo(container, sections, dictations, isWorkbook, rootId) {
      if (!container) return;

      const sList = Array.isArray(sections) ? sections : [];
      const dList = Array.isArray(dictations) ? dictations : [];

      if (!sList.length && !dList.length) {
        container.innerHTML = '<div style="padding: 20px; text-align: center; color: var(--color-text-secondary);">В этой книге нет разделов и диктантов</div>';
        return;
      }

      const frag = document.createDocumentFragment();

      if (!isWorkbook && sList.length) {
        const wrap = document.createElement('div');
        wrap.className = 'book-structure-list';

        const byParent = new Map();
        for (const s of sList) {
          if (!s || s.id == null) continue;
          const p = (s.parent_id == null) ? null : Number(s.parent_id);
          const key = String(p);
          if (!byParent.has(key)) byParent.set(key, []);
          byParent.get(key).push(s);
        }

        const sortSections = (arr) => (arr || []).slice().sort((a, b) => {
          const ao = (a && a.order_index != null) ? Number(a.order_index) : 0;
          const bo = (b && b.order_index != null) ? Number(b.order_index) : 0;
          if (ao !== bo) return ao - bo;
          const ai = (a && a.id != null) ? Number(a.id) : 0;
          const bi = (b && b.id != null) ? Number(b.id) : 0;
          return ai - bi;
        });

        const buildSectionNode = (section, level) => {
          const id = Number(section.id);
          const div = document.createElement('div');
          div.className = 'structure-item structure-section';
          div.setAttribute('data-section-id', String(id));
          div.setAttribute('data-level', String(level || 0));
          div.style.paddingLeft = `${Math.max(0, level || 0) * 14}px`;

          const sectionNumber = section && section.order_index ? `§ ${section.order_index}. ` : '§ ';

          div.innerHTML = `
            <div class="structure-item-header">
              <button class="structure-item-toggle" data-section-id="${escapeHtml(String(id))}" type="button" title="Развернуть/свернуть">
                <i data-lucide="chevron-right"></i>
              </button>
              <span class="structure-item-title">${escapeHtml(sectionNumber)}${escapeHtml(String(section.title || ''))}</span>
              <div class="dropdown-menu-wrapper" style="margin-left:auto;">
                <button class="structure-item-menu-btn" type="button" title="Дії">
                  <i data-lucide="more-vertical"></i>
                </button>
                <div class="dropdown-menu section-actions-menu" style="display:none;">
                  <button class="dropdown-menu-item" data-action="section-add-group" type="button">
                    <i data-lucide="folder-plus"></i> <span>Нова група</span>
                  </button>
                  <button class="dropdown-menu-item" data-action="section-add-dictation" type="button">
                    <i data-lucide="plus"></i> <span>Новий диктант</span>
                  </button>
                  <button class="dropdown-menu-item" data-action="section-edit" type="button">
                    <i data-lucide="edit-3"></i> <span>Редагувати розділ</span>
                  </button>
                </div>
              </div>
            </div>
            <div class="structure-item-content" data-section-content-id="${escapeHtml(String(id))}" style="display: none;">
              <div class="structure-children" data-section-children-id="${escapeHtml(String(id))}"></div>
              <div class="structure-dictations" data-section-dictations-id="${escapeHtml(String(id))}"></div>
            </div>
          `;

          const childWrap = div.querySelector(`.structure-children[data-section-children-id="${CSS.escape(String(id))}"]`);
          const children = sortSections(byParent.get(String(id)) || []);
          if (childWrap && children.length) {
            for (const ch of children) {
              childWrap.appendChild(buildSectionNode(ch, (level || 0) + 1));
            }
          }

          // Додаємо обробники для меню "..."
          const menuBtn = div.querySelector('.structure-item-menu-btn');
          const menu = div.querySelector('.section-actions-menu');
          if (menuBtn && menu) {
            menuBtn.addEventListener('click', function(e) {
              e.preventDefault();
              e.stopPropagation();
              var isVisible = menu.classList.contains('show');
              if (isVisible) {
                menu.classList.remove('show');
                menu.style.display = 'none';
              } else {
                menu.classList.add('show');
                menu.style.display = 'block';
                setTimeout(function() {
                  var closeHandler = function(ev) {
                    if (!menu.contains(ev.target) && !menuBtn.contains(ev.target)) {
                      menu.classList.remove('show');
                      menu.style.display = 'none';
                      document.removeEventListener('click', closeHandler);
                    }
                  };
                  document.addEventListener('click', closeHandler);
                }, 0);
              }
            });

            menu.addEventListener('click', function(e) {
              var item = e.target.closest('.dropdown-menu-item');
              if (!item) return;
              e.preventDefault();
              e.stopPropagation();
              menu.classList.remove('show');
              menu.style.display = 'none';

              var action = item.getAttribute('data-action');
              var sectionId = Number(section.id);
              var bookId = (state && state.bookViewActiveBookId != null) ? Number(state.bookViewActiveBookId) : null;

              if (action === 'section-add-group') {
                // Нова група (підгрупа в поточній групі)
                if (typeof openSectionModal === 'function') {
                  openSectionModal(null, sectionId);
                }
                return;
              }
              if (action === 'section-add-dictation') {
                // Новий диктант в розділі/групі: привязываем к секции
                openNewDictationWithReservedId(sectionId);
                return;
              }
              if (action === 'section-edit') {
                // Редагувати розділ
                if (typeof openSectionModal === 'function') {
                  openSectionModal(section, bookId);
                }
                return;
              }
            });
          }

          return div;
        };

        const rootIdForTree = (rootId != null)
          ? Number(rootId)
          : ((state && state.bookViewActiveBookId != null) ? Number(state.bookViewActiveBookId) : null);
        const topLevel = sortSections(byParent.get(String(rootIdForTree)) || []);
        for (const section of topLevel) {
          wrap.appendChild(buildSectionNode(section, 0));
        }

        frag.appendChild(wrap);
      }

      if (dList.length) {
        const grid = document.createElement('div');
        grid.className = 'shorts-grid';
        for (const d of dList) {
          try {
            if (window.DictationKart && typeof window.DictationKart.createBookCardElement === 'function') {
              const el = window.DictationKart.createBookCardElement(d);
              if (el) {
                grid.appendChild(el);
                continue;
              }
            }
          } catch (e) {
          }

          try {
            if (window.DictationKart && typeof window.DictationKart.render === 'function') {
              const html = window.DictationKart.render(d, { context: 'book' });
              const el = window.DictationKart._createElementFromHtml(html);
              if (el) grid.appendChild(el);
            }
          } catch (e) {
          }
        }
        frag.appendChild(grid);
      }

      container.innerHTML = '';
      container.appendChild(frag);

      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons(container ? { root: container } : undefined);
        }
      } catch (e) {
      }

      // Загружаем блоки кружков кривой запоминания на карточках книги.
      try {
        if (window.DictationKart && typeof window.DictationKart.loadMemoryCurveStates === 'function') {
          window.DictationKart.loadMemoryCurveStates();
        }
      } catch (e) {
      }

      // section toggles: lazy-load dictations per section
      try {
        container.querySelectorAll('.structure-item-toggle').forEach((btn) => {
          btn.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            const id = btn.getAttribute('data-section-id');
            const content = container.querySelector(`.structure-item-content[data-section-content-id="${CSS.escape(String(id))}"]`);
            if (!id || !content) return;

            const isOpen = content.style.display !== 'none';
            if (isOpen) {
              content.style.display = 'none';
              btn.classList.remove('expanded');
              return;
            }

            btn.classList.add('expanded');
            content.style.display = 'block';

            const dictationsContainer = content.querySelector(`.structure-dictations[data-section-dictations-id="${CSS.escape(String(id))}"]`);
            if (!dictationsContainer) return;

            if (dictationsContainer.dataset.loaded === '1') return;
            dictationsContainer.dataset.loaded = '1';

            // Принцип «сначала кеш»: показываем диктанты раздела из IndexedDB мгновенно,
            // а свежие данные подтягиваем в фоне и обновляем DOM только при изменениях.
            try {
              const cachedSection = await readSectionDictationsCache(id);
              if (cachedSection && cachedSection.length) {
                renderBookContentTo(dictationsContainer, [], cachedSection, true);
                (async () => {
                  try {
                    const dictationsData = await apiRequest(`/library/api/section/${encodeURIComponent(String(id))}/dictations`);
                    const freshDictations = dictationsData && dictationsData.success ? (dictationsData.dictations || []) : [];
                    if (JSON.stringify(freshDictations) !== JSON.stringify(cachedSection)) {
                      renderBookContentTo(dictationsContainer, [], freshDictations, true);
                    }
                    await writeSectionDictationsCache(id, freshDictations);
                  } catch (err) {
                  }
                })();
                return;
              }
            } catch (e) {
            }

            dictationsContainer.innerHTML = '<div class="section-dictations-loading" style="padding: 10px; text-align: center; color: var(--color-text-secondary);">Загрузка...</div>';

            try {
              const dictationsData = await apiRequest(`/library/api/section/${encodeURIComponent(String(id))}/dictations`);
              const dictations = dictationsData && dictationsData.success ? (dictationsData.dictations || []) : [];
              renderBookContentTo(dictationsContainer, [], dictations, true);
              await writeSectionDictationsCache(id, dictations);
            } catch (err) {
              dictationsContainer.innerHTML = '<div style="padding: 10px; text-align: center; color: var(--color-text-secondary);">Ошибка загрузки</div>';
            }
          });
        });
      } catch (e) {
      }
    }

    async function openBookViewBook(bookId, isWorkbook) {
      const idNum = parseInt(String(bookId || ''), 10);
      if (!idNum || !isFinite(idNum)) return;

      openBookViewModal();

      state.bookViewActiveBookId = idNum;
      state.activeBookId = idNum;
      state.activeBookIsWorkbook = !!isWorkbook;

      const card = document.getElementById('bookViewCardInner');
      const structure = document.getElementById('bookViewStructure');
      if (!card || !structure) {
        try { console.warn('[BookModal] Missing #bookViewCardInner or #bookViewStructure element in DOM'); } catch (e) {}
        try { showToast(tr('private_library.book_edit.missing_view_elements', 'Не найдены элементы окна книги (bookViewCardInner/bookViewStructure)'), { durationMs: 3500 }); } catch (e) {}
        try { closeBookViewModal(); } catch (e) {}
        return;
      }

      const wbFlag = !!isWorkbook;

      const selectedTocId = (state.bookViewTocId != null && !wbFlag) ? Number(state.bookViewTocId) : null;

      // Принцип «сначала кеш»: если данные книги уже есть в IndexedDB —
      // отрисовываем мгновенно БЕЗ спиннера, а свежие данные подтягиваем в фоне.
      // Кеш хранит плоский список диктантов (вид «Весь список»), поэтому
      // используется только когда конкретное оглавление не выбрано.
      const cached = await readBookViewCache(idNum, wbFlag);
      let renderedFromCache = false;
      if (cached && cached.book && selectedTocId == null) {
        try {
          try {
            if (cached.book.original_language) {
              state.activeBookOriginalLanguage = cached.book.original_language;
            }
          } catch (e) {}
          renderActiveBookCard(cached.book, card, { onClose: closeBookViewModal });
          await renderBookViewTocSelector(idNum);
          await renderBookViewGoal0Progress(idNum);
          renderBookContentTo(structure, [], cached.dictations || [], wbFlag, null);
          renderedFromCache = true;
        } catch (e) {
          renderedFromCache = false;
        }
      }

      if (!renderedFromCache) {
        showLoadingIndicator(tr('private_library.book_edit.book_loading', 'Загрузка книги...'));
      }

      try {
        const bookData = await apiRequest(`/library/api/book/${idNum}`);
        const freshBook = (bookData && bookData.success && bookData.book) ? bookData.book : null;

        let sections = [];
        let dictations = [];

        // Плоский список диктантов нужен и для вида «Весь список», и для тетради.
        if (wbFlag || selectedTocId == null) {
          const dictationsData = await apiRequest(`/library/api/book/${idNum}/dictations`);
          dictations = dictationsData && dictationsData.success ? (dictationsData.dictations || []) : [];
        }

        // При выбранном оглавлении подгружаем его дерево разделов.
        if (selectedTocId != null) {
          const sectionsData = await apiRequest(`/library/api/section/${encodeURIComponent(String(selectedTocId))}/tree`);
          sections = sectionsData && sectionsData.success ? (sectionsData.sections || []) : [];
        }

        const fresh = { book: freshBook, sections, dictations };
        try {
          if (freshBook && freshBook.original_language) {
            state.activeBookOriginalLanguage = freshBook.original_language;
          }
        } catch (e) {}
        const cachedStr = cached
          ? JSON.stringify({ book: cached.book, sections: [], dictations: cached.dictations || [] })
          : '';
        const freshStr = JSON.stringify(fresh);

        // Перерисовываем DOM только если данных ещё нет на экране или они изменились.
        if (!renderedFromCache || freshStr !== cachedStr) {
          if (freshBook) {
            renderActiveBookCard(freshBook, card, { onClose: closeBookViewModal });
          }
          await renderBookViewTocSelector(idNum);
          await renderBookViewGoal0Progress(idNum);
          renderBookContentTo(structure, sections, dictations, wbFlag, selectedTocId);
        }

        // Кешируем только плоский список диктантов (вид «Весь список»).
        if (selectedTocId == null && (freshBook || dictations.length)) {
          await writeBookViewCache(idNum, wbFlag, { book: freshBook, sections: [], dictations });
        }
      } finally {
        hideLoadingIndicator();
      }
    }

    async function showDeskDictationInBook(dictationId) {
      showLoadingIndicator(tr('private_library.book_edit.book_loading', 'Загрузка книги...'));
      try {
        const raw = String(dictationId || '').trim();
        if (!raw) return;

        const numId = raw.startsWith('dict_')
          ? parseInt(raw.replace('dict_', ''), 10)
          : parseInt(raw, 10);
        if (!numId || !isFinite(numId)) {
          try { showToast(tr('private_library.book_edit.invalid_dictation_id', 'Некорректный id диктанта'), { durationMs: 2500 }); } catch (e) { }
          return;
        }

        const data = await apiRequest(`/library/api/dictation/${numId}/book`);
        if (!data || !data.success || !data.book_id) {
          try {
            let wbId = state.__workbookBookId;
            if (!wbId) {
              const booksData = await apiRequest('/library/api/user-books');
              const own = (booksData && booksData.success) ? (booksData.own_books || []) : [];
              const wb = Array.isArray(own) ? own.find(b => b && b.is_workbook) : null;
              wbId = wb && wb.id ? Number(wb.id) : null;
              if (wbId) state.__workbookBookId = wbId;
            }
            if (wbId) {
              await openBookViewBook(wbId, true);
              setTimeout(() => {
                try {
                  const card = document.querySelector(`#book-view-modal .short-card[data-dictation-id="dict_${CSS.escape(String(numId))}"]`)
                    || document.querySelector(`#book-view-modal .short-card[data-dictation-id="${CSS.escape(String(raw))}"]`);
                  if (card) {
                    try {
                      if (state.selectedDictationCard && state.selectedDictationCard !== card) {
                        state.selectedDictationCard.classList.remove('short-card--selected');
                      }
                      card.classList.add('short-card--selected');
                      state.selectedDictationCard = card;
                    } catch (e2) {
                    }
                    try {
                      card.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
                    } catch (e3) {
                      card.scrollIntoView();
                    }
                  }
                } catch (e) {
                }
              }, 150);
              return;
            }
          } catch (e) {
          }

          try { showToast(tr('private_library.book_edit.dictation_not_in_book', 'Этот диктант не находится ни в одной книге'), { durationMs: 2500 }); } catch (e) { }
          return;
        }

        const directBookId = Number(data.book_id) || null;
        if (!directBookId) {
          try { showToast(tr('private_library.book_edit.book_not_determined', 'Не удалось определить книгу для диктанта'), { durationMs: 2500 }); } catch (e) { }
          return;
        }

        await openBookViewBook(directBookId, false);

        setTimeout(() => {
          try {
            const card = document.querySelector(`#book-view-modal .short-card[data-dictation-id="dict_${CSS.escape(String(numId))}"]`)
              || document.querySelector(`#book-view-modal .short-card[data-dictation-id="${CSS.escape(String(raw))}"]`);
            if (card) {
              try {
                if (state.selectedDictationCard && state.selectedDictationCard !== card) {
                  state.selectedDictationCard.classList.remove('short-card--selected');
                }
                card.classList.add('short-card--selected');
                state.selectedDictationCard = card;
              } catch (e2) {
              }
              try {
                card.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
              } catch (e3) {
                card.scrollIntoView();
              }
            }
          } catch (e) {
          }
        }, 200);
      } catch (e) {
      }
      finally {
        hideLoadingIndicator();
      }
    }

    function _bindOnce() {
      initStaticTexts();

      // i18n-словарь грузится асинхронно: на момент первого initStaticTexts()
      // t() может вернуть русский fallback. Повторно применяем статические
      // подписи/подсказки после фактической загрузки словаря, чтобы лейблы
      // («Название», «Автор», «Ссылка на материалы автора», «Загрузить обложку»)
      // и tooltips у кнопок +/-/ведра не оставались на русском.
      if (window.I18n && typeof window.I18n.ensureLoaded === 'function') {
        window.I18n.ensureLoaded()
          .then(() => initStaticTexts())
          .catch(() => {});
      }

      try {
        window.addEventListener('ui-language-changed', () => {
          initStaticTexts();
          renderBookVisibilityToggle();
        });
      } catch (e) {
      }

      const viewModal = document.getElementById('book-view-modal');
      if (viewModal && viewModal.dataset.bound !== '1') {
        viewModal.dataset.bound = '1';
        viewModal.addEventListener('click', (e) => {
          if (e && e.target === viewModal) closeBookViewModal();
        });
      }

      const editClose = document.getElementById('book-edit-close');
      if (editClose && editClose.dataset.bound !== '1') {
        editClose.dataset.bound = '1';
        editClose.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeBookModal();
        });
      }

      const editModal = document.getElementById('book-edit-modal');
      if (editModal && editModal.dataset.bound !== '1') {
        editModal.dataset.bound = '1';
        editModal.addEventListener('click', (e) => {
          if (e && e.target === editModal) closeBookModal();
        });
      }

      const form = document.getElementById('book-edit-form');
      if (form && form.dataset.bound !== '1') {
        form.dataset.bound = '1';
        form.addEventListener('submit', handleSaveBook);

        // Enter в текстовых полях не должен отправлять форму и сохранять книгу —
        // только регистрировать изменение (звезда под дискетой).
        form.addEventListener('keydown', (e) => {
          if (!e || e.key !== 'Enter') return;
          const tgt = e && e.target;
          if (tgt && tgt.tagName && String(tgt.tagName).toLowerCase() === 'input') {
            e.preventDefault();
          }
        });

        // Делегированный слушатель изменений на уровне формы — гарантирует
        // регистрацию «грязного» состояния (звезда + диалог при закрытии),
        // даже если отдельные поля не были привязаны в openBookModal.
        form.addEventListener('input', (e) => {
          const tgt = e && e.target;
          if (tgt && tgt.id && tgt.id !== 'book-language-selector') {
            setBookEditDirty(true);
          }
        });
        form.addEventListener('change', (e) => {
          const tgt = e && e.target;
          if (tgt && tgt.id && tgt.id !== 'book-language-selector') {
            setBookEditDirty(true);
          }
        });
      }

      const visibilityToggle = document.getElementById('book-visibility-toggle');
      if (visibilityToggle && visibilityToggle.dataset.bound !== '1') {
        visibilityToggle.dataset.bound = '1';
        visibilityToggle.addEventListener('click', toggleBookVisibility);
      }

      const authorUrlInput = document.getElementById('book-author-materials-url-input');
      if (authorUrlInput && authorUrlInput.dataset.urlBound !== '1') {
        authorUrlInput.dataset.urlBound = '1';
        authorUrlInput.addEventListener('input', updateBookAuthorUrlCheckButton);
        authorUrlInput.addEventListener('change', updateBookAuthorUrlCheckButton);
      }

      const authorUrlCheck = document.getElementById('book-author-url-check');
      if (authorUrlCheck && authorUrlCheck.dataset.bound !== '1') {
        authorUrlCheck.dataset.bound = '1';
        authorUrlCheck.addEventListener('click', openBookAuthorUrlInNewTab);
      }

      const tocAdd = document.getElementById('book-edit-toc-add');
      if (tocAdd && tocAdd.dataset.bound !== '1') {
        tocAdd.dataset.bound = '1';
        tocAdd.addEventListener('click', handleTocAdd);
      }

      const tocDelete = document.getElementById('book-edit-toc-delete');
      if (tocDelete && tocDelete.dataset.bound !== '1') {
        tocDelete.dataset.bound = '1';
        tocDelete.addEventListener('click', handleTocDelete);
      }

      const tocSectionUp = document.getElementById('book-edit-toc-section-up');
      if (tocSectionUp && tocSectionUp.dataset.bound !== '1') {
        tocSectionUp.dataset.bound = '1';
        tocSectionUp.addEventListener('click', () => handleTocSectionMove('up'));
      }

      const tocSectionDown = document.getElementById('book-edit-toc-section-down');
      if (tocSectionDown && tocSectionDown.dataset.bound !== '1') {
        tocSectionDown.dataset.bound = '1';
        tocSectionDown.addEventListener('click', () => handleTocSectionMove('down'));
      }

      const tocSectionAdd = document.getElementById('book-edit-toc-section-add');
      if (tocSectionAdd && tocSectionAdd.dataset.bound !== '1') {
        tocSectionAdd.dataset.bound = '1';
        tocSectionAdd.addEventListener('click', handleTocSectionAdd);
      }

      const tocSectionDelete = document.getElementById('book-edit-toc-section-delete');
      if (tocSectionDelete && tocSectionDelete.dataset.bound !== '1') {
        tocSectionDelete.dataset.bound = '1';
        tocSectionDelete.addEventListener('click', handleTocSectionDelete);
      }

      const tocRootTitle = document.getElementById('book-edit-toc-root-title');
      if (tocRootTitle && tocRootTitle.dataset.bound !== '1') {
        tocRootTitle.dataset.bound = '1';
        tocRootTitle.addEventListener('change', handleTocRootTitleChange);
      }

      const sectionClose = document.getElementById('section-edit-close');
      if (sectionClose && sectionClose.dataset.bound !== '1') {
        sectionClose.dataset.bound = '1';
        sectionClose.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeSectionModal();
        });
      }

      const sectionModal = document.getElementById('section-edit-modal');
      if (sectionModal && sectionModal.dataset.bound !== '1') {
        sectionModal.dataset.bound = '1';
        sectionModal.addEventListener('click', (e) => {
          if (e && e.target === sectionModal) closeSectionModal();
        });
      }

      const sectionForm = document.getElementById('section-edit-form');
      if (sectionForm && sectionForm.dataset.bound !== '1') {
        sectionForm.dataset.bound = '1';
        sectionForm.addEventListener('submit', handleSaveSection);
      }

      const sectionSaveBtn = document.getElementById('section-edit-save');
      if (sectionSaveBtn && sectionSaveBtn.dataset.bound !== '1') {
        sectionSaveBtn.dataset.bound = '1';
        sectionSaveBtn.addEventListener('click', handleSaveSection);
      }

      const moveCloseBtn = document.getElementById('move-dictation-close');
      if (moveCloseBtn && moveCloseBtn.dataset.bound !== '1') {
        moveCloseBtn.dataset.bound = '1';
        moveCloseBtn.addEventListener('click', closeMoveDictationModal);
      }

      const moveForm = document.getElementById('move-dictation-form');
      if (moveForm && moveForm.dataset.bound !== '1') {
        moveForm.dataset.bound = '1';
        moveForm.addEventListener('submit', handleMoveDictation);
      }

      const moveModal = document.getElementById('move-dictation-modal');
      if (moveModal && moveModal.dataset.bound !== '1') {
        moveModal.dataset.bound = '1';
        moveModal.addEventListener('click', (e) => {
          if (e && e.target === moveModal) closeMoveDictationModal();
        });
      }
    }

    try {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', _bindOnce);
      } else {
        _bindOnce();
      }
    } catch (e) {
    }

    window.BookModal = {
      openBook: (bookId, isWorkbook) => openBookViewBook(bookId, !!isWorkbook),
      showDictationInBook: (dictationId) => showDeskDictationInBook(dictationId),
      openEdit: (book) => {
        if (book && book.id != null) {
          openBookModal(book);
        } else {
          openNewBookWithReservedId();
        }
      },
      openMoveDictation: (dictationId, langOriginal) => openMoveDictationModal(dictationId, langOriginal),
      closeView: () => closeBookViewModal(),
      closeEdit: () => closeBookModal(),
      onNewDictationSaved: () => refreshOpenBookViewForNewDictation(),
      deleteBook: (bookId) => deleteBook(bookId),
    };
  } catch (e) {
  }
})();
