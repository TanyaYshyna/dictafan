(function () {
  try {
    if (window.AddToDeskModal) return;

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
        throw new Error('Требуется авторизация');
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
        const err = new Error(errorData.message || errorData.error || `HTTP ${response.status}`);
        err.data = errorData || {};
        throw err;
      }

      return response.json();
    }

    function showToast(message, opts) {
      const o = opts && typeof opts === 'object' ? opts : {};
      const durationMs = typeof o.durationMs === 'number' ? o.durationMs : 3000;
      try {
        if (window.DictationKart && typeof window.DictationKart._showToast === 'function') {
          window.DictationKart._showToast(message || '', { durationMs });
          return;
        }
      } catch (e) {
      }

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
        el.style.display = 'none';
        document.body.appendChild(el);
      }
      el.textContent = message || '';
      el.style.display = 'block';
      if (el._hideTimer) window.clearTimeout(el._hideTimer);
      el._hideTimer = window.setTimeout(() => {
        try { el.style.display = 'none'; } catch (e) { }
      }, durationMs);
    }

    function getTodayIsoDate() {
      const d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }

    async function loadGroups() {
      const res = await apiRequest('/groups/api/my', { method: 'GET' });
      if (!res || !res.success) return [];
      const groups = Array.isArray(res.groups) ? res.groups : [];

      // «Мой стол» — это личная группа пользователя, она дублируется первой опцией select.
      // Поэтому в списке оставляем только учебные группы учителя.
      const activeTeacher = groups.filter(g => g && !g.archived_at && g.is_personal !== true);

      return activeTeacher;
    }

    function fillTargetSelect(groups) {
      const sel = document.getElementById('add-to-desk-target');
      if (!sel) return;
      sel.innerHTML = '';

      // Первая опция — свой рабочий стол.
      const ownOpt = document.createElement('option');
      ownOpt.value = 'own';
      ownOpt.textContent = 'Мой стол';
      sel.appendChild(ownOpt);

      (Array.isArray(groups) ? groups : []).forEach(g => {
        const opt = document.createElement('option');
        opt.value = String(g && g.id != null ? g.id : '');
        const title = g && g.title ? String(g.title) : '';
        opt.textContent = title || 'Группа';
        sel.appendChild(opt);
      });

      // По умолчанию — свой стол.
      if (ownOpt) sel.value = 'own';
    }

    function readModalItem() {
      const idInput = document.getElementById('add-to-desk-item-id');
      const typeInput = document.getElementById('add-to-desk-item-type');
      const rawId = idInput ? String(idInput.value || '').trim() : '';
      const idNum = Number(rawId.replace(/^dict_/, '').trim());
      const type = typeInput ? String(typeInput.value || '').trim() : 'dictation';
      return {
        id: Number.isFinite(idNum) && idNum > 0 ? idNum : 0,
        type: type === 'book' ? 'book' : 'dictation',
      };
    }

    async function loadDictationMeta(dictationId) {
      const id = Number(String(dictationId || '').replace(/^dict_/, '').trim());
      if (!Number.isFinite(id) || id <= 0) return null;
      return apiRequest(`/api/dictation/${encodeURIComponent(id)}`, { method: 'GET' });
    }

    async function loadBookMeta(bookId) {
      const id = Number(String(bookId || '').trim());
      if (!Number.isFinite(id) || id <= 0) return null;
      const res = await apiRequest(`/library/api/book/${encodeURIComponent(id)}`, { method: 'GET' });
      return res && res.book ? res.book : null;
    }

    function closeModal() {
      const modal = document.getElementById('add-to-desk-modal');
      if (!modal) return;
      modal.style.display = 'none';
    }

    function updateBookOnDeskIndicators(bookId) {
      try {
        window.__deskBookItemIds = window.__deskBookItemIds || [];
        if (window.__deskBookItemIds.indexOf(bookId) === -1) {
          window.__deskBookItemIds.push(bookId);
        }
      } catch (e) {
      }

      const applyToButton = (btn) => {
        if (!btn) return;
        btn.classList.add('on-desk');
        btn.setAttribute('title', 'Убрать с рабочего стола');
        btn.setAttribute('aria-label', 'Убрать с рабочего стола');
        const icon = btn.querySelector('i[data-lucide]');
        if (icon) icon.setAttribute('data-lucide', 'arrow-big-down-dash');
        try {
          if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons({ root: btn });
          }
        } catch (e) {
        }
      };

      document.querySelectorAll(`.book-card-mini-desk-btn[data-book-id="${String(bookId)}"]`).forEach(applyToButton);
      document.querySelectorAll(`.book-card-max-desk-btn[data-book-desk-toggle="${String(bookId)}"]`).forEach(applyToButton);
    }

    async function submitAdd() {
      const { id, type } = readModalItem();
      if (!id) {
        showToast(type === 'book' ? 'Неизвестная книга' : 'Неизвестный диктант', { durationMs: 2500 });
        return;
      }

      const sel = document.getElementById('add-to-desk-target');
      const target = sel ? String(sel.value || '').trim() : '';

      const saveBtn = document.getElementById('add-to-desk-save');
      const plannedDate = getTodayIsoDate();

      try {
        if (saveBtn) saveBtn.disabled = true;

        if (!target || target === 'own') {
          // Добавляем на свой рабочий стол.
          if (type === 'book') {
            const res = await apiRequest(`/library/api/book/${encodeURIComponent(String(id))}/add-to-desk`, {
              method: 'POST',
              body: JSON.stringify({ planned_date: plannedDate }),
            });
            showToast('Книга добавлена на ваш рабочий стол', { durationMs: 3000 });

            try {
              window.__deskBookItemsMap = window.__deskBookItemsMap || {};
              if (res && res.item && res.item.id != null) {
                window.__deskBookItemsMap[String(id)] = Number(res.item.id);
              }
            } catch (e) {
            }
            updateBookOnDeskIndicators(id);
            try {
              if (res && res.item && window.Desktop && typeof window.Desktop.addDeskCard === 'function') {
                window.Desktop.addDeskCard(res.item);
              }
            } catch (e) {
            }
          } else {
            const res = await apiRequest(`/library/api/dictation/${encodeURIComponent(String(id))}/add-to-desk`, {
              method: 'POST',
              body: JSON.stringify({ planned_date: plannedDate }),
            });
            showToast('Диктант добавлен на ваш рабочий стол', { durationMs: 3000 });

            // Обновляем индикацию «на столе» и добавляем ТОЛЬКО новую карточку.
            // Полную перезагрузку (/desk/api/items) не вызываем: она перечитывает
            // и проверяет в B2 обложки ВСЕХ диктантов на столе (платные запросы).
            try {
              window.__deskItemIds = window.__deskItemIds || [];
              if (window.__deskItemIds.indexOf(id) === -1) {
                window.__deskItemIds.push(id);
              }
            } catch (e) {
            }
            try {
              if (res && res.item && window.Desktop && typeof window.Desktop.addDeskCard === 'function') {
                window.Desktop.addDeskCard(res.item);
              }
            } catch (e) {
            }
            try {
              const bookCard = document.querySelector(`.dictation-kart--book-row[data-dictation-id="${String(id)}"]`);
              if (bookCard) {
                bookCard.classList.add('short-card--on-desk');
                bookCard.classList.remove('short-card--off-desk');
                const btn = bookCard.querySelector('[data-action="toggle-desk-explicit"]');
                if (btn) {
                  const icon = btn.querySelector('i[data-lucide]');
                  if (icon) icon.setAttribute('data-lucide', 'arrow-big-down-dash');
                  if (window.lucide && typeof window.lucide.createIcons === 'function') {
                    window.lucide.createIcons({ root: bookCard });
                  }
                }
              }
            } catch (e) {
            }
          }
        } else {
          const groupIdNum = Number(target);
          if (!Number.isFinite(groupIdNum) || groupIdNum <= 0) {
            showToast('Выберите группу', { durationMs: 2500 });
            return;
          }
          if (type === 'book') {
            await apiRequest(`/library/api/book/${encodeURIComponent(String(id))}/add-to-desk-group`, {
              method: 'POST',
              body: JSON.stringify({ group_id: groupIdNum, planned_date: plannedDate }),
            });
            showToast('Книга добавлена ученикам группы', { durationMs: 3000 });
          } else {
            await apiRequest(`/library/api/dictation/${encodeURIComponent(String(id))}/add-to-desk-group`, {
              method: 'POST',
              body: JSON.stringify({ group_id: groupIdNum, planned_date: plannedDate }),
            });
            showToast('Диктант добавлен ученикам группы', { durationMs: 3000 });
          }
        }

        closeModal();
      } catch (err) {
        const isLimit = !!(err && err.data && err.data.error === 'desk_limit_reached');
        const message = err && err.message ? String(err.message) : 'Ошибка добавления';
        showToast(message, { durationMs: isLimit ? 6000 : 3500 });
      } finally {
        try {
          if (saveBtn) saveBtn.disabled = false;
        } catch (e) {
        }
      }
    }

    async function openAddToDeskModal(itemId, opts) {
      const modal = document.getElementById('add-to-desk-modal');
      if (!modal) return;

      const type = opts && opts.type === 'book' ? 'book' : 'dictation';
      const idNormalized = String(itemId == null ? '' : itemId).trim();
      const idNum = Number(idNormalized.replace(/^dict_/, '').trim());

      const idInput = document.getElementById('add-to-desk-item-id');
      const typeInput = document.getElementById('add-to-desk-item-type');
      if (idInput) idInput.value = String(idNum || '');
      if (typeInput) typeInput.value = type;

      try {
        let title = '';
        let coverUrl = '';
        let metaText = '';

        if (type === 'book') {
          const meta = await loadBookMeta(idNum);
          if (meta) {
            title = meta.title ? String(meta.title) : '';
            coverUrl = meta.cover_url || meta.coverUrl || '';
            const author = meta.creator_username || meta.author_text || '';
            const lang = meta.original_language || '';
            metaText = [author, lang].filter(Boolean).join(' · ');
          }
        } else {
          const meta = await loadDictationMeta(idNum);
          if (meta) {
            title = meta.title ? String(meta.title) : '';
            coverUrl = meta.cover_url || meta.coverUrl || '';
            metaText = meta.metaText ? String(meta.metaText) : '';
          }
        }

        const titleEl = document.getElementById('add-to-desk-item-title');
        const coverImg = document.getElementById('add-to-desk-cover-img');
        const coverMeta = document.getElementById('add-to-desk-cover-meta');

        if (titleEl) titleEl.textContent = title;
        if (coverImg) {
          const numericId = String(idNum || '').trim();
          const canonicalCover = numericId ? `/api/dictations_covers/${encodeURIComponent(numericId)}.webp` : '';
          coverImg.src = coverUrl || canonicalCover || '';
          coverImg.onerror = () => { coverImg.src = '/static/data/covers/cover_en.webp'; };
        }
        if (coverMeta) coverMeta.textContent = metaText;
      } catch (e) {
      }

      try {
        const groups = await loadGroups();
        fillTargetSelect(groups);
      } catch (e) {
        fillTargetSelect([]);
      }

      if (!modal.dataset.listenersAttached) {
        modal.dataset.listenersAttached = '1';
        const closeBtn = document.getElementById('add-to-desk-close');
        const saveBtn = document.getElementById('add-to-desk-save');

        if (closeBtn) {
          closeBtn.addEventListener('click', closeModal);
        }
        if (saveBtn) {
          saveBtn.addEventListener('click', submitAdd);
        }
        // Клик по подложке закрывает модалку.
        modal.addEventListener('click', (e) => {
          try {
            if (e.target === modal) closeModal();
          } catch (e2) {
          }
        });
      }

      modal.style.display = 'flex';

      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons({ root: modal });
        }
      } catch (e) {
      }
    }

    window.AddToDeskModal = {
      open: openAddToDeskModal,
      close: closeModal,
    };

    if (!window.openAddToDeskModal) {
      window.openAddToDeskModal = openAddToDeskModal;
    }
  } catch (e) {
  }
})();
