window.Desktop = window.Desktop || {
  /** Активный язык для фильтрации стола */
  _activeLanguage: null,

  /** Экземпляр LanguageSelector для левой панели */
  _langSelector: null,

  /** Все загруженные items рабочего стола (для переключения языка без запроса) */
  _allDeskItems: [],

  ensureDictationKartDeps() {
    try {
      if (typeof window.escapeHtml !== 'function') {
        window.escapeHtml = (s) => {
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
        };
      }
    } catch (e) {
    }

    try {
      if (typeof window.libT !== 'function') {
        window.libT = (key, _params, fallback) => {
          try {
            return fallback != null ? String(fallback) : String(key || '');
          } catch (e) {
            return '';
          }
        };
      }
    } catch (e) {
    }

    try {
      if (typeof window.maybeCacheBustDictationCover !== 'function') {
        window.maybeCacheBustDictationCover = (url) => {
          try {
            return String(url || '');
          } catch (e) {
            return '';
          }
        };
      }
    } catch (e) {
    }
  },

  renderLucide(root) {
    try {
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons(root ? { root: root } : undefined);
      }
    } catch (e) {
    }
  },

  getDeskZoneEl() {
    try {
      return document.getElementById('desktopDeskZone') || document.querySelector('.desk-zone');
    } catch (e) {
      return null;
    }
  },

  applyDeskZoom(zoom) {
    try {
      const deskZone = this.getDeskZoneEl();
      if (!deskZone) return;
      const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
      const z = clamp(Number(zoom) || 1, 0.6, 1.8);
      deskZone.style.setProperty('--desk-zoom', String(z));
      try {
        localStorage.setItem('desk_zoom', String(z));
      } catch (e2) {
      }
    } catch (e) {
    }
  },

  loadSavedDeskZoom() {
    try {
      const saved = localStorage.getItem('desk_zoom');
      if (saved) this.applyDeskZoom(saved);
    } catch (e) {
    }
  },

  getDeskCardPosStorageKey(deskItemId) {
    return `dictafan:desk:pos:${String(deskItemId || '')}`;
  },

  readDeskCardPos(deskItemId) {
    try {
      const raw = localStorage.getItem(this.getDeskCardPosStorageKey(deskItemId));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const x = Number(parsed.x);
      const y = Number(parsed.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x, y };
    } catch (e) {
      return null;
    }
  },

  writeDeskCardPos(deskItemId, x, y) {
    try {
      const payload = { x: Number(x) || 0, y: Number(y) || 0, updatedAt: Date.now() };
      localStorage.setItem(this.getDeskCardPosStorageKey(deskItemId), JSON.stringify(payload));
    } catch (e) {
    }
  },

  isDeskFreeLayoutEnabled() {
    try {
      return String(localStorage.getItem('dictafan:desk:layout') || '') === 'free';
    } catch (e) {
      return false;
    }
  },

  setDeskFreeLayoutEnabled(enabled) {
    try {
      localStorage.setItem('dictafan:desk:layout', enabled ? 'free' : 'grid');
    } catch (e) {
    }
  },

  hasAnyDeskCardPositions(container) {
    try {
      const cards = container.querySelectorAll('.desk-card[data-desk-item-id]');
      for (const card of cards) {
        const deskItemId = card.getAttribute('data-desk-item-id');
        if (!deskItemId) continue;
        if (this.readDeskCardPos(deskItemId)) return true;
      }
    } catch (e) {
    }
    return false;
  },

  updateDeskLayoutToggleButtonState(btn) {
    try {
      if (!btn) return;
      const enabled = this.isDeskFreeLayoutEnabled();
      btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      const tr = (key, fallback) => {
        try {
          if (window.I18n && typeof window.I18n.t === 'function') {
            const v = window.I18n.t(key);
            if (v && v !== key) return String(v);
          }
        } catch (e) {
        }
        return fallback;
      };
      btn.title = enabled
        ? tr('desktop.tooltips.layout_free', 'Свободный стол: можно таскать карточки')
        : tr('desktop.tooltips.layout_grid', 'Обычный стол: карточки в ряд (таскать нельзя)');

      const iconName = enabled ? 'move' : 'grip-vertical';
      btn.innerHTML = `<i data-lucide="${iconName}"></i>`;
      this.renderLucide(btn);

      if (enabled) {
        btn.classList.add('active');
        btn.style.background = 'var(--bg-hover, rgba(0,0,0,0.08))';
        btn.style.border = '1px solid var(--border-strong, rgba(0,0,0,0.18))';
      } else {
        btn.classList.remove('active');
        btn.style.background = '';
        btn.style.border = '';
      }
    } catch (e) {
    }
  },

  updateThemeToggleButton() {
    try {
      const btn = document.getElementById('btnThemeToggle');
      if (!btn) return;
      const isDark = !!(window.ThemeManager && window.ThemeManager.current() === 'dark');
      const tr = (key, fallback) => {
        try {
          if (window.I18n && typeof window.I18n.t === 'function') {
            const v = window.I18n.t(key);
            if (v && v !== key) return String(v);
          }
        } catch (e) {
        }
        return fallback;
      };
      btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      // Показываем иконку той темы, которая СЕЙЧАС НЕ активна (что включится по клику).
      btn.title = isDark
        ? tr('desktop.tooltips.theme_light', 'Включить светлую тему')
        : tr('desktop.tooltips.theme_dark', 'Включить тёмную тему');
      const iconName = isDark ? 'sun' : 'moon';
      btn.innerHTML = `<i data-lucide="${iconName}"></i>`;
      this.renderLucide(btn);
    } catch (e) {
    }
  },

  toggleTheme() {
    try {
      if (window.ThemeManager && typeof window.ThemeManager.toggle === 'function') {
        window.ThemeManager.toggle();
      }
    } catch (e) {
    }
    this.updateThemeToggleButton();
  },

  enableDeskFreeLayout(container) {
    try {
      const grid = container.querySelector('.shorts-grid');
      if (!grid) return null;
      grid.dataset.deskLayoutMode = 'free';
      grid.style.position = 'relative';
      grid.style.display = 'block';
      grid.style.minHeight = grid.style.minHeight || '240px';

      const cards = grid.querySelectorAll('.desk-card[data-desk-item-id]');
      let maxBottom = 0;
      let maxRight = 0;

      cards.forEach((card, idx) => {
        const deskItemId = card.getAttribute('data-desk-item-id');
        const pos = deskItemId ? this.readDeskCardPos(deskItemId) : null;

        const x = pos ? pos.x : (idx * 220);
        const y = pos ? pos.y : 0;

        card.style.position = 'absolute';
        card.style.left = '0px';
        card.style.top = '0px';
        card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        card.style.willChange = 'transform';
        card.dataset.deskX = String(x);
        card.dataset.deskY = String(y);
        card.style.touchAction = 'none';

        try {
          const rect = card.getBoundingClientRect();
          const w = rect && rect.width ? rect.width : 180;
          const h = rect && rect.height ? rect.height : 220;
          maxRight = Math.max(maxRight, x + w);
          maxBottom = Math.max(maxBottom, y + h);
        } catch (e) {
          maxRight = Math.max(maxRight, x + 180);
          maxBottom = Math.max(maxBottom, y + 220);
        }
      });

      if (maxBottom > 0) {
        grid.style.minHeight = `${Math.ceil(maxBottom + 40)}px`;
      }
      if (maxRight > 0) {
        grid.style.minWidth = `${Math.ceil(maxRight + 40)}px`;
      }

      // В свободном режиме карточки могут уезжать за правый/нижний край видимой
      // области — включаем прокрутку у скролл-контейнера, чтобы до них можно было дотащиться.
      const scroll = container.closest('.desk-scroll-container') || container.parentElement;
      if (scroll) {
        scroll.style.overflowX = 'auto';
        scroll.style.overflowY = 'auto';
      }

      return grid;
    } catch (e) {
      return null;
    }
  },

  disableDeskFreeLayout(container) {
    try {
      const grid = container.querySelector('.shorts-grid');
      if (!grid) return;

      grid.dataset.deskLayoutMode = 'grid';
      grid.dataset.deskDndInstalled = '';
      grid.style.position = '';
      grid.style.display = '';
      grid.style.minHeight = '';
      grid.style.minWidth = '';

      grid.querySelectorAll('.desk-card[data-desk-item-id]').forEach((card) => {
        card.style.position = '';
        card.style.left = '';
        card.style.top = '';
        card.style.transform = '';
        card.style.willChange = '';
        card.style.touchAction = '';
        card.style.zIndex = '';
        delete card.dataset.deskX;
        delete card.dataset.deskY;
        delete card.dataset.deskJustDragged;
      });

      const scroll = container.closest('.desk-scroll-container') || container.parentElement;
      if (scroll) {
        scroll.style.overflowX = '';
        scroll.style.overflowY = '';
      }
    } catch (e) {
    }
  },

  installDeskDragAndDrop(container) {
    try {
      const grid = container.querySelector('.shorts-grid');
      if (!grid) return;
      if (grid.dataset.deskDndInstalled === '1') return;
      if (grid.dataset.deskLayoutMode !== 'free') return;
      grid.dataset.deskDndInstalled = '1';

      try {
        grid.querySelectorAll('img').forEach((img) => {
          if (img.dataset && img.dataset.deskNoNativeDrag === '1') return;
          if (img.dataset) img.dataset.deskNoNativeDrag = '1';
          img.addEventListener('dragstart', (ev) => {
            try {
              ev.preventDefault();
            } catch (e2) {
            }
            return false;
          });
        });
      } catch (e) {
      }

      let dragging = null;

      const onPointerDown = (e) => {
       try {
         if (!e || (e.button !== undefined && e.button !== 0)) return;
         if (grid.dataset.deskLayoutMode !== 'free') return;
         const thumb = e.target && e.target.closest ? e.target.closest('.desk-card .short-thumb') : null;
          if (!thumb) return;
          const card = thumb.closest('.desk-card[data-desk-item-id]');
          if (!card) return;
          if (e.target.closest('button')) return;

          const deskItemId = card.getAttribute('data-desk-item-id');
          if (!deskItemId) return;

          const gridRect = grid.getBoundingClientRect();
          const cardRect = card.getBoundingClientRect();
          const startX = Number(card.dataset.deskX) || 0;
          const startY = Number(card.dataset.deskY) || 0;
          const pointerX = (e.clientX - gridRect.left);
          const pointerY = (e.clientY - gridRect.top);
          const cardLeft = (cardRect.left - gridRect.left);
          const cardTop = (cardRect.top - gridRect.top);
          const offsetX = pointerX - cardLeft;
          const offsetY = pointerY - cardTop;

          dragging = {
            deskItemId,
            card,
            gridRect,
            offsetX,
            offsetY,
            startX,
            startY,
            moved: false,
            active: false,
            pointerId: e.pointerId,
          };

          card.style.zIndex = '999';
        } catch (err) {
        }
      };

      const onPointerMove = (e) => {
        try {
          if (!dragging) return;
          const gridRect = dragging.gridRect || grid.getBoundingClientRect();
          const x = (e.clientX - gridRect.left) - dragging.offsetX;
          const y = (e.clientY - gridRect.top) - dragging.offsetY;
          const nx = Math.max(-2000, Math.min(20000, x));
          const ny = Math.max(-2000, Math.min(20000, y));
          if (Math.abs(nx - dragging.startX) > 3 || Math.abs(ny - dragging.startY) > 3) {
            dragging.moved = true;
          }
          if (dragging.moved) {
            if (!dragging.active) {
              dragging.active = true;
              if (dragging.card && dragging.card.setPointerCapture) {
                try { dragging.card.setPointerCapture(dragging.pointerId); } catch (err) { }
              }
            }
            dragging.card.style.transform = `translate(${Math.round(nx)}px, ${Math.round(ny)}px)`;
            dragging.card.dataset.deskX = String(nx);
            dragging.card.dataset.deskY = String(ny);

            // Расширяем область стола, если карточку тянут за правый/нижний край,
            // чтобы она не уезжала в невидимую зону и появлялась прокрутка.
            try {
              const cardRect = dragging.card.getBoundingClientRect();
              const gridRect = grid.getBoundingClientRect();
              const right = nx + (cardRect && cardRect.width ? cardRect.width : 180);
              const bottom = ny + (cardRect && cardRect.height ? cardRect.height : 220);
              if (right + 40 > gridRect.width) {
                grid.style.minWidth = `${Math.ceil(right + 40)}px`;
              }
              if (bottom + 40 > gridRect.height) {
                grid.style.minHeight = `${Math.ceil(bottom + 40)}px`;
              }
            } catch (err) {
            }

            e.preventDefault();
          }
        } catch (err) {
        }
      };

      const onPointerUp = (e) => {
        try {
          if (!dragging) return;
          if (!dragging.active) {
            dragging.card.style.zIndex = '';
            dragging = null;
            return;
          }
          const x = Number(dragging.card.dataset.deskX) || 0;
          const y = Number(dragging.card.dataset.deskY) || 0;
          this.writeDeskCardPos(dragging.deskItemId, x, y);
          if (dragging.moved) {
            dragging.card.dataset.deskJustDragged = '1';
          }
          dragging.card.style.zIndex = '';
          dragging = null;
          e.preventDefault();
        } catch (err) {
          dragging = null;
        }
      };

      const onClickCapture = (e) => {
        try {
          const card = e.target && e.target.closest ? e.target.closest('.desk-card[data-desk-item-id]') : null;
          if (!card) return;
          const moved = card.dataset && card.dataset.deskJustDragged === '1';
          if (moved) {
            card.dataset.deskJustDragged = '';
            e.preventDefault();
            e.stopPropagation();
          }
        } catch (err) {
        }
      };

      grid.addEventListener('pointerdown', onPointerDown, { passive: false });
      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp, { passive: false });
      grid.addEventListener('click', onClickCapture, true);
    } catch (e) {
    }
  },

  applyDeskLayoutIfNeeded() {
    try {
      const container = document.getElementById('deskCardsContainer');
      if (!container) return;

      const btn = document.getElementById('btnDeskFreeLayoutToggle');
      if (btn) this.updateDeskLayoutToggleButtonState(btn);

      if (this.isDeskFreeLayoutEnabled()) {
        this.enableDeskFreeLayout(container);
        this.installDeskDragAndDrop(container);
      } else {
        this.disableDeskFreeLayout(container);
      }
    } catch (e) {
    }
  },

  stubAction(name) {
    try {
      if (name === 'desktop-menu-logout') {
        try {
          if (window.UM && typeof window.UM.logout === 'function') {
            window.UM.logout();
          } else {
            localStorage.removeItem('jwt_token');
            window.location.reload();
          }
        } catch (e) {
          try { localStorage.removeItem('jwt_token'); } catch (e2) {}
        }
        return;
      }
      if (name === 'desktop-menu-profile') {
        try {
          const modal = document.getElementById('user-profile-modal');
          if (!modal) return;

          const close = () => {
            try { modal.style.display = 'none'; } catch (e0) {}
            try { modal.classList.remove('show'); } catch (e1) {}
          };

          modal.style.display = 'flex';
          modal.classList.add('show');

          try {
            const closeBtn = document.getElementById('userProfileModalClose');
            if (closeBtn && closeBtn.dataset.boundClick !== '1') {
              closeBtn.dataset.boundClick = '1';
              closeBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                // Проверяем несохранённые изменения
                try {
                  if (window.hasUnsavedChanges) {
                    if (window.DesktopConfirmModal && typeof window.DesktopConfirmModal.open === 'function') {
                      window.DesktopConfirmModal.open({
                        title: window.profileT ? window.profileT('profile.common.unsaved_title', null, 'Несохранённые изменения') : 'Несохранённые изменения',
                        message: window.profileT ? window.profileT('profile.common.unsaved_message', null, 'У вас есть несохранённые изменения. Выйти без сохранения?') : 'У вас есть несохранённые изменения. Выйти без сохранения?',
                        showSave: true,
                        onDiscard: function () { close(); },
                        onSave: function () {
                          if (window.saveProfile && typeof window.saveProfile === 'function') {
                            window.saveProfile({ afterSave: close });
                          }
                        }
                      });
                      return;
                    }
                  }
                } catch (e2) { }
                close();
              });
            }
          } catch (e2) {
          }

          try {
            if (modal.dataset.boundOverlay !== '1') {
              modal.dataset.boundOverlay = '1';
              const confirmClose = () => {
                try {
                  if (window.hasUnsavedChanges) {
                    if (window.DesktopConfirmModal && typeof window.DesktopConfirmModal.open === 'function') {
                      window.DesktopConfirmModal.open({
                        title: window.profileT ? window.profileT('profile.common.unsaved_title', null, 'Несохранённые изменения') : 'Несохранённые изменения',
                        message: window.profileT ? window.profileT('profile.common.unsaved_message', null, 'У вас есть несохранённые изменения. Выйти без сохранения?') : 'У вас есть несохранённые изменения. Выйти без сохранения?',
                        showSave: true,
                        onDiscard: function () { close(); },
                        onSave: function () {
                          if (window.saveProfile && typeof window.saveProfile === 'function') {
                            window.saveProfile({ afterSave: close });
                          }
                        }
                      });
                      return;
                    }
                  }
                } catch (e) { }
                close();
              };
              modal.addEventListener('click', (e) => {
                if (e && e.target === modal) confirmClose();
              });
              document.addEventListener('keydown', (e) => {
                if (e && e.key === 'Escape') confirmClose();
              });
            }
          } catch (e3) {
          }

          this.renderLucide(modal);

          // Инициализируем профиль при каждом открытии модалки
          try {
            if (window.UserProfile && typeof window.UserProfile.init === 'function') {
              window.UserProfile.init();
            }
          } catch (e4) {
          }

          return;
        } catch (e) {
          return;
        }
      }
      if (name === 'desktop-menu-tracker') {
        (async () => {
          try {
            if (typeof ActivityTrackerReport === 'undefined') {
              console.warn('[desktop] ActivityTrackerReport not available');
              return;
            }
            if (!window.__activityTrackerReport) {
              window.__activityTrackerReport = new ActivityTrackerReport(null);
            }
            await window.__activityTrackerReport.show();
          } catch (e) {
            console.error('[desktop] tracker error', e);
          }
        })();
        return;
      }
      if (name === 'desktop-menu-ratings') {
        (async () => {
          try {
            if (typeof RatingReport === 'undefined') {
              console.warn('[desktop] RatingReport not available');
              return;
            }
            await RatingReport.open();
          } catch (e) {
            console.error('[desktop] rating error', e);
          }
        })();
        return;
      }
      if (name === 'desktop-menu-activity-report') {
        (async () => {
          try {
            if (typeof StatisticsReport === 'undefined' || typeof UserActivityHistory === 'undefined') {
              console.warn('[desktop] StatisticsReport/UserActivityHistory not available');
              return;
            }
            if (!window.activityHistory) {
              window.activityHistory = new UserActivityHistory('/user/api');
            }
            await StatisticsReport.open(window.activityHistory);
          } catch (e) {
            console.error('[desktop] activity report error', e);
          }
        })();
        return;
      }
      if (name === 'desktop-menu-plan-fact') {
        (async () => {
          try {
            if (typeof PlanFactReport === 'undefined' || typeof UserActivityHistory === 'undefined') {
              console.warn('[desktop] PlanFactReport/UserActivityHistory not available');
              return;
            }
            if (!window.activityHistory) {
              window.activityHistory = new UserActivityHistory('/user/api');
            }
            await PlanFactReport.open(window.activityHistory);
          } catch (e) {
            console.error('[desktop] plan-fact report error', e);
          }
        })();
        return;
      }
      if (name === 'desktop-menu-dictation-report') {
        (async () => {
          try {
            if (typeof DictationReport === 'undefined') {
              console.warn('[desktop] DictationReport not available');
              return;
            }
            if (!window.__dictationReport) {
              window.__dictationReport = new DictationReport();
            }
            await window.__dictationReport.show();
          } catch (e) {
            console.error('[desktop] dictation report error', e);
          }
        })();
        return;
      }
      if (name === 'desktop-menu-license') {
        try {
          if (window.LicensePurchaseModal && typeof window.LicensePurchaseModal.open === 'function') {
            window.LicensePurchaseModal.open();
          }
        } catch (e) {
          console.error('[desktop] license purchase modal error', e);
        }
        return;
      }
      if (name === 'desktop-menu-info') {
        try {
          if (window.InfoModal && typeof window.InfoModal.open === 'function') {
            window.InfoModal.open();
          }
        } catch (e) {
          console.error('[desktop] info modal error', e);
        }
        return;
      }
      if (name === 'desktop-menu-admin-panel' || name === 'desktop-menu-admin-licenses' || name === 'desktop-admin-licenses') {
        // Управление лицензиями переехало на отдельную страницу администратора.
        // Открываем админ-панель в новой вкладке браузера.
        // Открываем с trailing slash, чтобы избежать 308-редиректа /admin → /admin/,
        // который за reverse-proxy мог генерироваться с http:// (см. ProxyFix в app.py).
        window.open('/admin/', '_blank', 'noopener');
        return;
      }
      if (name === 'desktop-new') {
        (async () => {
          try {
            // Знайти workbook (робочу зошит) користувача
            let wbId = window.__desktopWorkbookId;
            if (!wbId) {
              try {
                const token = window.UM && window.UM.token ? window.UM.token : localStorage.getItem('jwt_token');
                if (token) {
                  const resp = await fetch('/library/api/user-books', {
                    headers: { 'Authorization': 'Bearer ' + token }
                  });
                  const j = await resp.json();
                  const own = (j && j.success) ? (j.own_books || []) : [];
                  const wb = Array.isArray(own) ? own.find(function(b) { return b && b.is_workbook; }) : null;
                  wbId = wb && wb.id ? Number(wb.id) : null;
                  if (wbId) window.__desktopWorkbookId = wbId;
                }
              } catch (e0) {}
            }
            if (wbId) {
              try {
                sessionStorage.setItem('dictationTargetBook', JSON.stringify({ book_id: wbId }));
              } catch (e1) {}
            }

            // Резервируем ID диктанта на сервере (тот же порядок, что и в book_modal.js)
            var reservedId = '';
            var reservedDbId = null;
            try {
              var token = window.UM && window.UM.token ? window.UM.token : localStorage.getItem('jwt_token');
              if (token) {
                var reserveResp = await fetch('/api/dictation/reserve_id', {
                  headers: { 'Authorization': 'Bearer ' + token }
                });
                var reserveData = await reserveResp.json();
                if (reserveData.success && reserveData.dictation_id) {
                  reservedId = reserveData.dictation_id;
                  reservedDbId = reserveData.id;
                  console.log('[desktop] Зарезервирован ID диктанта:', reservedId);
                }
              }
            } catch (e2) {
              console.warn('[desktop] Ошибка резервирования ID диктанта:', e2);
            }

            if (!reservedId) {
              console.error('[desktop] Не удалось зарезервировать ID диктанта');
              return;
            }

            // Відкрити редактор для нового диктанта
            if (window.DictationEditorModal && typeof window.DictationEditorModal.open === 'function') {
              window.DictationEditorModal.open({
                isNewDictation: true,
                dictationId: reservedId,
                dbId: reservedDbId,
                // Язык оригинала для нового диктанта со стола — актуальный язык в шапке стола
                originalLanguage: (function () {
                  try {
                    var activeLang = window.Desktop && window.Desktop._activeLanguage
                      ? String(window.Desktop._activeLanguage).trim().toLowerCase()
                      : '';
                    if (activeLang) return activeLang;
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
          } catch (e) {
            console.error('[desktop] desktop-new error', e);
          }
        })();
        return;
      }
      console.log('[desktop] action', name);
    } catch (e) {
    }
  },

  /**
   * Инициализирует селектор языка на левой панели.
   * Собирает список языков: изучаемые языки пользователя + языки с рабочего стола.
   * Кеширует расширенный список в IDB для офлайн-доступа.
   */
  async initLangSelector() {
    const container = document.getElementById('desktopLangSelector');
    if (!container) return;

    try {
      if (!window.LanguageManager || !window.LanguageManager.getLanguageData) return;
    } catch (e) {
      return;
    }

    const languageData = window.LanguageManager.getLanguageData();
    if (!languageData) return;

    // 1. База — ТОЛЬКО изучаемые языки пользователя.
    // Языки, которых нет в профиле, на рабочем столе не показываем
    // (даже если по ним остались карточки в БД или старый кеш в IDB).
    let availableLangs = [];
    try {
      if (window.UM && window.UM.userData && Array.isArray(window.UM.userData.learning_languages)) {
        availableLangs = window.UM.userData.learning_languages.filter(Boolean);
      }
    } catch (e) {
    }

    // Устаревший кеш desk_lang_list больше не используем: он мог содержать
    // языки, убранные из профиля. Чтобы не «воскрешать» их после релиза,
    // чистим запись при каждом старте селектора.
    try {
      if (typeof window.idbRemove === 'function') {
        window.idbRemove('desk_items', 'desk_lang_list').catch(function () {});
      }
    } catch (e) {
    }

    // Если список пуст — показываем хотя бы currentLearning.
    // Если и его нет, оставляем 'en', чтобы выпадающий список гарантированно
    // содержал хотя бы одну строку (иначе клик по флагу «ничего не открывает»).
    if (availableLangs.length === 0) {
      try {
        if (window.UM && window.UM.userData && window.UM.userData.current_learning) {
          availableLangs = [window.UM.userData.current_learning];
        }
      } catch (e) {
      }
    }
    if (availableLangs.length === 0) {
      availableLangs = ['en'];
    }

    const currentLearning = (function () {
      try {
        if (window.UM && window.UM.userData && window.UM.userData.current_learning) {
          const cur = String(window.UM.userData.current_learning).trim().toLowerCase();
          // Активный язык должен быть среди изучаемых, иначе выбор
          // «зависнет» на языке, которого нет в селекторе (баг на телефоне).
          if (cur && availableLangs.map(function (x) { return String(x).trim().toLowerCase(); }).indexOf(cur) !== -1) {
            return cur;
          }
        }
      } catch (e) {
      }
      return availableLangs[0] || 'en';
    })();

    this._activeLanguage = currentLearning;

    try {
      this._langSelector = new LanguageSelector({
        container: container,
        mode: 'flag-pair-dropdown-left',
        nativeLanguage: (function () {
          try { return window.UM.userData.native_language || 'ru'; } catch (e) { return 'ru'; }
        })(),
        learningLanguages: availableLangs,
        currentLearning: currentLearning,
        learningAvailableLanguages: availableLangs,
        languageData: languageData,
        onLanguageChange: (function (self) {
          return function (data) {
            if (data && data.currentLearning) {
              self._activeLanguage = data.currentLearning;

              // Язык оригинала изменился — обновляем изучаемый язык (current_learning)
              // в профиле пользователя. Клиент применяет изменение сразу (оптимистично),
              // а доставку на сервер гарантирует Service Worker: если сети нет, запрос
              // попадёт в офлайн-очередь и отправится по Background Sync.
              self._syncCurrentLearningToProfile(data.currentLearning);

              self.updateLangCounter();

              // Оповещаем остальные части приложения (например, открытые модалки
              // библиотек), что язык оригинала в шапке изменился — чтобы они
              // пересчитали отбор книг без собственного селектора языка.
              try {
                window.dispatchEvent(new CustomEvent('desktop:learning-language-changed', {
                  detail: { currentLearning: data.currentLearning }
                }));
              } catch (e) {}

              if (self._allDeskItems && self._allDeskItems.length > 0) {
                // Показываем спиннер, потом с небольшой задержкой перерисовываем
                try {
                  if (window.DictationKart && typeof window.DictationKart._showLoadingIndicator === 'function') {
                    window.DictationKart._showLoadingIndicator('Зміна мови…');
                  }
                } catch (e) {
                }
                // setTimeout(0) даёт браузеру отрисовать спиннер до синхронной перерисовки
                setTimeout(function () {
                  self.renderDeskCards(self._allDeskItems);
                  try {
                    if (window.DictationKart && typeof window.DictationKart._hideLoadingIndicator === 'function') {
                      window.DictationKart._hideLoadingIndicator();
                    }
                  } catch (e) {
                  }
                }, 0);
              } else {
                self.loadDeskItems().catch(function () {});
              }
            }
          };
        })(this),
      });
      this._langSelector.render();
    } catch (e) {
      // fallback: если LanguageSelector не загружен, просто показываем флаг через простой HTML
      try {
        const flagCode = (function () {
          try {
            if (window.LanguageManager && typeof window.LanguageManager.getCountryCode === 'function') {
              return window.LanguageManager.getCountryCode(currentLearning);
            }
          } catch (e) {}
          return currentLearning;
        })();
        container.innerHTML = '<div class="tool-palette-lang-fallback" style="width:40px;height:40px;display:flex;align-items:center;justify-content:center;">'
          + '<img src="/static/flags/' + flagCode + '.svg" style="width:20px;height:15px;border-radius:2px;object-fit:cover;" alt="">'
          + '</div>';
      } catch (e2) {
      }
    }
  },

  /**
   * Синхронизирует изучаемый язык (current_learning) с профилем пользователя.
   *
   * На клиенте применяем изменение сразу (оптимистично): обновляем in-memory
   * userData и локальный кеш. На сервер отправляем через Service Worker —
   * если интернета нет, SW положит PUT /user/api/profile в офлайн-очередь и
   * отправит его по Background Sync, как только сеть появится.
   */
  _syncCurrentLearningToProfile(currentLearning) {
    const code = String(currentLearning || '').trim();
    if (!code) return;

    try {
      if (window.UM) {
        if (!window.UM.userData || typeof window.UM.userData !== 'object') {
          window.UM.userData = {};
        }
        // Пропускаем лишний сетевой/очередной запрос, если значение уже актуально.
        if (String(window.UM.userData.current_learning || '').trim().toLowerCase() === code.toLowerCase()) {
          return;
        }
        window.UM.userData.current_learning = code;
        if (typeof window.UM._saveUserCache === 'function') {
          window.UM._saveUserCache(window.UM.userData);
        }
      }
    } catch (e) {
    }

    const token = (function () {
      try {
        if (window.UM && typeof window.UM.getToken === 'function') {
          return window.UM.getToken() || '';
        }
      } catch (e) {
      }
      try {
        return localStorage.getItem('jwt_token') || '';
      } catch (e) {
        return '';
      }
    })();

    if (!token) return;

    const payload = { current_learning: code };

    // Основной путь — через Service Worker (офлайн-устойчивая очередь + Background Sync).
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          action: 'queueProfileUpdate',
          token: token,
          payload: payload
        });
        return;
      }
    } catch (e) {
    }

    // Фолбэк: SW недоступен (нет controller) — пробуем отправить напрямую.
    try {
      if (window.UM && typeof window.UM.updateProfile === 'function') {
        window.UM.updateProfile(payload).catch(function () {});
      } else {
        fetch('/user/api/profile', {
          method: 'PUT',
          headers: {
            'Authorization': 'Bearer ' + token,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(payload)
        }).catch(function () {});
      }
    } catch (e) {
    }
  },

  /**
   * Проверяет, что селектор языков отображает ТОЛЬКО изучаемые языки
   * пользователя. Раньше сюда подмешивались языки карточек рабочего стола
   * и кешировались в IDB, из-за чего языки, убранные из профиля, продолжали
   * показываться на столе.
   */
  _supplementLangListFromItems(items) {
    try {
      const userLangs = Array.isArray(window.UM && window.UM.userData && window.UM.userData.learning_languages)
        ? window.UM.userData.learning_languages.filter(Boolean)
        : [];

      if (userLangs.length === 0) return;

      if (this._langSelector) {
        this._langSelector.options.learningAvailableLanguages = userLangs;
        this._langSelector.options.learningLanguages = userLangs;
        this._langSelector.render();
      }
    } catch (e) {
    }
  },

  /**
   * После сохранения профиля (например, добавили изучаемые языки) обновляем
   * селектор языков на левой панели БЕЗ полной перерисовки рабочего стола.
   * Если текущий выбранный язык исчез из изучаемых — переключаемся на актуальный
   * и только тогда перерисовываем стол.
   */
  syncLangSelectorAfterProfileSave() {
    try {
      if (!this._langSelector) return;
      const sel = this._langSelector;
      const opts = sel.options || {};

      const normalize = (arr) => Array.from(new Set(
        (Array.isArray(arr) ? arr : []).map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
      ));

      const userLangs = normalize(
        (window.UM && window.UM.userData && window.UM.userData.learning_languages) || []
      );

      // Селектор показывает ТОЛЬКО изучаемые языки. Языки со стола,
      // которых нет в профиле, сюда не подмешиваем.
      const merged = userLangs;

      const nextCurrent = (function () {
        const cur = String((window.UM && window.UM.userData && window.UM.userData.current_learning) || '').trim().toLowerCase();
        if (cur && userLangs.includes(cur)) return cur;
        return userLangs[0] || cur || 'en';
      })();

      const currentMissing = !userLangs.includes(String(this._activeLanguage || '').trim().toLowerCase());

      opts.learningLanguages = merged;
      opts.learningAvailableLanguages = merged;
      opts.currentLearning = nextCurrent;
      opts.nativeLanguage = (function () {
        try {
          const n = String((window.UM && window.UM.userData && window.UM.userData.native_language) || '').trim().toLowerCase();
          return n || 'ru';
        } catch (e) {
          return 'ru';
        }
      })();

      try {
        sel.render();
      } catch (e) {
      }

      if (currentMissing) {
        this._activeLanguage = nextCurrent;
        if (this._allDeskItems && this._allDeskItems.length > 0) {
          this.renderDeskCards(this._allDeskItems);
        } else {
          this.loadDeskItems().catch(function () {});
        }
      } else {
        this.updateLangCounter();
      }
    } catch (e) {
    }
  },

  initUserMenu() {
    const toggle = document.getElementById('desktopUserMenuToggle');
    const dropdown = document.getElementById('desktopUserMenuDropdown');
    const wrapper = document.getElementById('desktopUserMenuWrapper');
    if (!toggle || !dropdown) return;

    const close = () => {
      try { dropdown.classList.remove('show'); } catch (e0) {}
      try {
        toggle.setAttribute('aria-expanded', 'false');
      } catch (e) {
      }
    };

    const open = () => {
      try { dropdown.classList.add('show'); } catch (e0) {}
      try {
        toggle.setAttribute('aria-expanded', 'true');
      } catch (e) {
      }
      this.renderLucide(dropdown);
    };

    const isOpen = () => {
      try { return dropdown.classList.contains('show'); } catch (e) { return false; }
    };

    toggle.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (isOpen()) close();
      else open();
    });

    document.addEventListener('click', (e) => {
      try {
        if (wrapper && wrapper.contains(e.target)) return;
      } catch (e2) {
      }
      close();
    });

    document.addEventListener('keydown', (e) => {
      if (e && e.key === 'Escape') close();
    });

    dropdown.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const action = btn.getAttribute('data-action');
        close();
        this.stubAction(action);
      });
    });
  },

  applyToolPaletteTooltips() {
    const tr = (key, fallback) => {
      try {
        if (window.I18n && typeof window.I18n.t === 'function') {
          const v = window.I18n.t(key);
          if (v && v !== key) return String(v);
        }
      } catch (e) {
      }
      return fallback;
    };

    const map = {
      'desktop-new': ['desktop.tooltips.new', 'Новый диктант'],
      'desktop-home': ['desktop.tooltips.home', 'Моя библиотека'],
      'desktop-public': ['desktop.tooltips.public', 'Глобальная библиотека'],
      'desktop-all-dictations': ['desktop.tooltips.all_dictations', 'Все диктанты'],
      'desktop-plan': ['desktop.tooltips.plan', 'План'],
      'desktop-plan-journal': ['desktop.tooltips.plan_journal', 'Журнал планов'],
      'desktop-zoom-in': ['desktop.tooltips.zoom_in', 'Увеличить'],
      'desktop-zoom-out': ['desktop.tooltips.zoom_out', 'Уменьшить'],
    };

    try {
      document.querySelectorAll('[data-action^="desktop-"]').forEach((btn) => {
        const action = btn.getAttribute('data-action');
        const entry = map[action];
        if (!entry) return;
        btn.title = tr(entry[0], entry[1]);
      });
    } catch (e) {
    }
  },

  initToolPalette() {
    this.loadSavedDeskZoom();
    this.applyDeskLayoutIfNeeded();

    this.applyToolPaletteTooltips();
    this.updateThemeToggleButton();

    try {
      window.addEventListener('ui-language-changed', () => {
        this.applyToolPaletteTooltips();
        this.applyDeskLayoutIfNeeded();
        this.updateThemeToggleButton();
      });
    } catch (e) {
    }

    try {
      window.addEventListener('theme-changed', () => {
        this.updateThemeToggleButton();
      });
    } catch (e) {
    }

    document.querySelectorAll('[data-action^="desktop-"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const action = btn.getAttribute('data-action');

        // Исключаем действия, которые уже обрабатываются в initUserMenu
        if (action === 'desktop-menu-profile' || action === 'desktop-menu-license' || action === 'desktop-menu-admin-panel' || action === 'desktop-menu-logout' || action === 'desktop-menu-info') {
          return;
        }

        if (action === 'desktop-home') {
          try {
            if (window.PrivateLibraryModal && typeof window.PrivateLibraryModal.open === 'function') {
              window.PrivateLibraryModal.open();
              return;
            }
          } catch (e2) {
          }
        }

        if (action === 'desktop-public') {
          try {
            if (window.GlobalLibraryModal && typeof window.GlobalLibraryModal.open === 'function') {
              window.GlobalLibraryModal.open();
              return;
            }
          } catch (e2) {
          }
        }

        if (action === 'desktop-all-dictations') {
          try {
            if (window.AllDictationsModal && typeof window.AllDictationsModal.open === 'function') {
              window.AllDictationsModal.open();
              return;
            }
          } catch (e2) {
          }
        }

        if (action === 'desktop-plan') {
          try {
            if (window.StudentPlanPanel && typeof window.StudentPlanPanel.open === 'function') {
              window.StudentPlanPanel.open();
            } else {
              console.warn('[desktop] StudentPlanPanel not available');
            }
          } catch (e2) {
            console.error('[desktop] desktop-plan error', e2);
          }
          return;
        }

        if (action === 'desktop-plan-journal') {
          try {
            if (window.PlanJournalModal && typeof window.PlanJournalModal.open === 'function') {
              window.PlanJournalModal.open();
            } else {
              console.warn('[desktop] PlanJournalModal not available');
            }
          } catch (e2) {
            console.error('[desktop] desktop-plan-journal error', e2);
          }
          return;
        }

        if (action === 'desktop-zoom-in' || action === 'desktop-zoom-out') {
          const deskZone = this.getDeskZoneEl();
          if (!deskZone) return;
          const current = Number(getComputedStyle(deskZone).getPropertyValue('--desk-zoom')) || 1;
          const step = 0.1;
          this.applyDeskZoom(action === 'desktop-zoom-in' ? (current + step) : (current - step));
          return;
        }

        if (action === 'desktop-layout-toggle') {
          const enabled = !this.isDeskFreeLayoutEnabled();
          this.setDeskFreeLayoutEnabled(enabled);
          this.applyDeskLayoutIfNeeded();
          return;
        }

        if (action === 'desktop-theme-toggle') {
          this.toggleTheme();
          return;
        }

        this.stubAction(action);
      });
    });
  },

  /**
   * Обновляет счётчик «N/25» под флагами оригинала/перевода в шапке.
   * Считает диктанты на рабочем столе для текущего активного языка оригинала.
   */
  updateLangCounter() {
    try {
      const el = document.getElementById('desktopLangCounter');
      if (!el) return;
      const activeLang = this._activeLanguage;
      const items = Array.isArray(this._allDeskItems) ? this._allDeskItems : [];
      let count = 0;
      if (activeLang) {
        items.forEach(function (item) {
          try {
            if (item && item.language_code && String(item.language_code).toLowerCase() === String(activeLang).toLowerCase()) {
              count += 1;
            }
          } catch (e) {
          }
        });
      }
      el.textContent = count + '/25';
    } catch (e) {
    }
  },

  renderDeskCards(items) {
    const container = document.getElementById('deskCardsContainer');
    if (!container) return;

    this.updateLangCounter();

    if (!Array.isArray(items) || items.length === 0) {
      container.innerHTML = '<div style="padding: 20px; color: var(--color-text-secondary);">Рабочий стол пуст</div>';
      return;
    }

    // Фильтруем по активному языку, если он выбран
    const activeLang = this._activeLanguage;
    let filteredItems = items;
    if (activeLang) {
      filteredItems = items.filter(function (item) {
        try {
          return item && item.language_code && String(item.language_code).toLowerCase() === String(activeLang).toLowerCase();
        } catch (e) {
          return true;
        }
      });
    }

    if (filteredItems.length === 0) {
      container.innerHTML = '<div style="padding: 20px; color: var(--color-text-secondary);">Немає диктантів для цієї мови</div>';
      return;
    }

    this.ensureDictationKartDeps();

    container.innerHTML = '';
    const grid = document.createElement('div');
    grid.className = 'shorts-grid';

    for (const item of filteredItems) {
      const isBookItem = !!(item && (item.item_type === 'book' || item.book_id != null));
      try {
        if (isBookItem && window.DictationKart && typeof window.DictationKart.createBookDeskCardElement === 'function') {
          const el = window.DictationKart.createBookDeskCardElement(item);
          if (el) {
            grid.appendChild(el);
            continue;
          }
        }
      } catch (e) {
      }

      try {
        if (!isBookItem && window.DictationKart && typeof window.DictationKart.createDeskCardElement === 'function') {
          const el = window.DictationKart.createDeskCardElement(item);
          if (el) {
            grid.appendChild(el);
            continue;
          }
        }
      } catch (e) {
      }

      try {
        if (window.DictationKart && typeof window.DictationKart.render === 'function') {
          const html = window.DictationKart.render(item, { context: 'desk' });
          if (html) {
            grid.insertAdjacentHTML('beforeend', html);
            continue;
          }
        }
      } catch (e) {
      }

      try {
        const dictationId = (item && (item.dictation_id != null)) ? String(item.dictation_id) : '';
        const title = (item && item.title != null) ? String(item.title) : 'Без названия';
        grid.insertAdjacentHTML(
          'beforeend',
          `<div class="short-card desk-card" data-dictation-id="${window.escapeHtml(dictationId)}"><div style="padding:12px;">${window.escapeHtml(title)}</div></div>`
        );
      } catch (e2) {
      }
    }

    container.appendChild(grid);
    this.renderLucide(container);
    this.applyDeskLayoutIfNeeded();
    // Загружаем медальки для карточек
    try {
      if (window.DictationKart && typeof window.DictationKart.loadCardMedals === 'function') {
        window.DictationKart.loadCardMedals();
      }
    } catch (e) {
    }
    // Загружаем блоки кружков кривой запоминания
    try {
      if (window.DictationKart && typeof window.DictationKart.loadMemoryCurveStates === 'function') {
        window.DictationKart.loadMemoryCurveStates();
      }
    } catch (e) {
    }
  },

  /**
   * Добавляет ОДНУ новую карточку на стол без полной перерисовки.
   * Используется после добавления диктанта на свой стол, чтобы не дёргать
   * /desk/api/items (и, как следствие, платные B2-проверки всех обложек).
   */
  addDeskCard(item) {
    if (!item) return;
    const container = document.getElementById('deskCardsContainer');
    if (!container) return;

    const isBookItem = !!(item.item_type === 'book' || item.book_id != null);
    const itemKey = isBookItem ? String(item.book_id) : String(item.dictation_id);

    this.ensureDictationKartDeps();

    // Соблюдаем фильтр активного языка, как в renderDeskCards.
    const activeLang = this._activeLanguage;
    if (activeLang && item.language_code && String(item.language_code).toLowerCase() !== String(activeLang).toLowerCase()) {
      return;
    }

    // Обновляем память всех items (для переключения языка без запроса).
    try {
      if (!Array.isArray(this._allDeskItems)) this._allDeskItems = [];
      const idx = this._allDeskItems.findIndex(function (x) {
        if (!x) return false;
        if (isBookItem) {
          return (x.item_type === 'book' || x.book_id != null) && Number(x.book_id) === Number(item.book_id);
        }
        return Number(x.dictation_id) === Number(item.dictation_id);
      });
      if (idx === -1) {
        this._allDeskItems.unshift(item);
      } else {
        this._allDeskItems[idx] = item;
      }
    } catch (e) {
    }

    this.updateLangCounter();

    // Убираем плейсхолдер «Рабочий стол пуст» / «Немає диктантів…».
    try {
      if (container.firstElementChild && !container.firstElementChild.classList.contains('shorts-grid')) {
        container.innerHTML = '';
      }
    } catch (e) {
    }

    let grid = container.querySelector('.shorts-grid');
    if (!grid) {
      grid = document.createElement('div');
      grid.className = 'shorts-grid';
      container.appendChild(grid);
    }

    // Не дублируем уже существующую карточку.
    let existing = null;
    if (isBookItem) {
      existing = grid.querySelector(`.desk-card[data-book-id="${itemKey}"]`);
    }
    if (!existing) {
      existing = grid.querySelector(`.desk-card[data-dictation-id="${itemKey}"]`);
    }
    if (existing) return;

    try {
      if (isBookItem && window.DictationKart && typeof window.DictationKart.createBookDeskCardElement === 'function') {
        const el = window.DictationKart.createBookDeskCardElement(item);
        if (el) {
          // Новые записи идут первыми (как ORDER BY created_at DESC).
          grid.insertBefore(el, grid.firstChild);
          this.renderLucide(container);
          this.applyDeskLayoutIfNeeded();
          return;
        }
      }
    } catch (e) {
    }

    try {
      if (!isBookItem && window.DictationKart && typeof window.DictationKart.createDeskCardElement === 'function') {
        const el = window.DictationKart.createDeskCardElement(item);
        if (el) {
          // Новые записи идут первыми (как ORDER BY created_at DESC).
          grid.insertBefore(el, grid.firstChild);
          this.renderLucide(container);
          this.applyDeskLayoutIfNeeded();
          try {
            if (window.DictationKart && typeof window.DictationKart.loadCardMedals === 'function') {
              window.DictationKart.loadCardMedals();
            }
          } catch (e) {
          }
          try {
            if (window.DictationKart && typeof window.DictationKart.loadMemoryCurveStates === 'function') {
              window.DictationKart.loadMemoryCurveStates();
            }
          } catch (e) {
          }
          return;
        }
      }
    } catch (e) {
    }

    try {
      if (window.DictationKart && typeof window.DictationKart.render === 'function') {
        const html = window.DictationKart.render(item, { context: 'desk' });
        if (html) {
          grid.insertAdjacentHTML('afterbegin', html);
        }
      }
    } catch (e) {
    }

    this.renderLucide(container);
    this.applyDeskLayoutIfNeeded();
  },

  /**
   * Убирает ОДНУ карточку со стола без полной перерисовки.
   * Используется после «Убрать с рабочего стола», чтобы не дёргать
   * /desk/api/items (и, как следствие, платные B2-проверки всех обложек).
   */
  removeDeskCard(itemId, dictationId, bookId) {
    const container = document.getElementById('deskCardsContainer');
    if (!container) return;

    const sItemId = itemId == null ? '' : String(itemId);
    const sDictationId = dictationId == null ? '' : String(dictationId);
    const sBookId = bookId == null ? '' : String(bookId);

    // Удаляем карточку из DOM (по desk-item-id, затем fallback по dictation-id/book-id).
    try {
      const grid = container.querySelector('.shorts-grid');
      if (grid) {
        let card = null;
        if (sItemId) {
          card = grid.querySelector(`.desk-card[data-desk-item-id="${sItemId}"]`);
        }
        if (!card && sDictationId) {
          card = grid.querySelector(`.desk-card[data-dictation-id="${sDictationId}"]`);
        }
        if (!card && sBookId) {
          card = grid.querySelector(`.desk-card[data-book-id="${sBookId}"]`);
        }
        if (card) card.remove();
      }
    } catch (e) {
    }

    // Удаляем элемент из памяти всех items (для переключения языка без запроса).
    try {
      if (Array.isArray(this._allDeskItems)) {
        this._allDeskItems = this._allDeskItems.filter(function (x) {
          if (!x) return false;
          if (sItemId && Number(x.id) === Number(itemId)) return false;
          if (sDictationId && Number(x.dictation_id) === Number(dictationId)) return false;
          if (sBookId && Number(x.book_id) === Number(bookId)) return false;
          return true;
        });
      }
    } catch (e) {
    }

    this.updateLangCounter();

    // Если отрисованных карточек не осталось — возвращаем плейсхолдер,
    // повторяя логику renderDeskCards (пустой стол vs. фильтр по языку).
    try {
      const grid = container.querySelector('.shorts-grid');
      if (grid && grid.querySelectorAll('.desk-card').length === 0) {
        const remaining = Array.isArray(this._allDeskItems)
          ? this._allDeskItems.filter(Boolean)
          : [];
        if (remaining.length === 0) {
          container.innerHTML = '<div style="padding: 20px; color: var(--color-text-secondary);">Рабочий стол пуст</div>';
        } else {
          const activeLang = this._activeLanguage;
          const hasVisible = !activeLang || remaining.some(function (item) {
            try {
              return item.language_code && String(item.language_code).toLowerCase() === String(activeLang).toLowerCase();
            } catch (e) {
              return true;
            }
          });
          if (!hasVisible) {
            container.innerHTML = '<div style="padding: 20px; color: var(--color-text-secondary);">Немає диктантів для цієї мови</div>';
          }
        }
      }
    } catch (e) {
    }

    this.applyDeskLayoutIfNeeded();
  },

  async loadDeskItems() {
    const token = (() => {
      try { return localStorage.getItem('jwt_token'); } catch (e) { return null; }
    })();
    if (!token) return;

    // stage 0: IDB cache
    try {
      if (typeof window.idbGet === 'function') {
        const cached = await window.idbGet('desk_items', 'latest');
        const items = cached && Array.isArray(cached.items) ? cached.items : [];
        if (items.length) {
          this._allDeskItems = items;
          this.renderDeskCards(items);
        }
      }
    } catch (e) {
    }

    // stage 1: server
    try {
      if (window.DictationKart && typeof window.DictationKart._showLoadingIndicator === 'function') {
        window.DictationKart._showLoadingIndicator('Завантаження…');
      }
    } catch (e) {
    }

    try {
      const data = await (async () => {
        const res = await fetch('/desk/api/items', {
          method: 'GET',
          credentials: 'include',
          headers: {
            'Authorization': `Bearer ${token}`,
          },
        });

        if (!res.ok) {
          let errText = '';
          try { errText = await res.text(); } catch (e2) { }
          console.error('[Desktop.loadDeskItems] /desk/api/items HTTP', res.status, errText);
          return null;
        }

        try {
          return await res.json();
        } catch (e) {
          console.error('[Desktop.loadDeskItems] failed to parse JSON from /desk/api/items');
          return null;
        }
      })();
      if (!data) {
        console.warn('[Desktop.loadDeskItems] no data (server returned non-OK or non-JSON)');
      } else if (!data.success) {
        console.error('[Desktop.loadDeskItems] server error:', data && data.error ? data.error : data);
      } else if (!Array.isArray(data.items)) {
        console.warn('[Desktop.loadDeskItems] success but items is not array:', data);
      }
      if (data && data.success && Array.isArray(data.items)) {
        // Обновляем кеш ID диктантов на столе для isDictationOnDesk
        try {
          window.__deskItemIds = data.items
            .filter(function (item) { return !(item.item_type === 'book' || item.book_id != null); })
            .map(function (item) { return Number(item.dictation_id); })
            .filter(function (id) { return Number.isFinite(id) && id > 0; });
        } catch (e) {
        }

        // Обновляем кеш ID книг на столе для isBookOnDesk и быстрого удаления
        try {
          const bookItems = data.items.filter(function (item) { return item.item_type === 'book' || item.book_id != null; });
          window.__deskBookItemIds = bookItems.map(function (item) { return Number(item.book_id); }).filter(function (id) { return Number.isFinite(id) && id > 0; });
          window.__deskBookItemsMap = {};
          bookItems.forEach(function (item) {
            if (item.id != null && item.book_id != null) window.__deskBookItemsMap[Number(item.book_id)] = Number(item.id);
          });
        } catch (e) {
        }

        this._allDeskItems = data.items;
        this.renderDeskCards(data.items);

        // Держим селектор строго в рамках изучаемых языков пользователя.
        try {
          this._supplementLangListFromItems(data.items);
        } catch (e) {
        }

        // Сохраняем в IDB уже отфильтрованный сервером список карточек.
        try {
          if (typeof window.idbPut === 'function') {
            await window.idbPut('desk_items', { key: 'latest', updatedAt: Date.now(), items: data.items });
          }
        } catch (e2) {
        }

        // Prefetch коверы диктантов в SW кеш для офлайн-доступа
        try {
          const coverUrls = data.items
            .map(item => item.cover_url ? String(item.cover_url).trim() : '')
            .filter(Boolean);
          if (coverUrls.length > 0 && navigator.serviceWorker && navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({
              action: 'prefetch',
              urls: coverUrls,
            });
          }
        } catch (e3) {
        }
      }
    } catch (e) {
      console.error('[Desktop.loadDeskItems] exception:', e);
      // keep cache render
    }

    try {
      if (window.DictationKart && typeof window.DictationKart._hideLoadingIndicator === 'function') {
        window.DictationKart._hideLoadingIndicator();
      }
    } catch (e) {
    }
  },

  initDeskLoad() {
    const tryLoad = () => {
      try {
        if (!window.UM || typeof window.UM.isAuthenticated !== 'function') return false;
        if (!window.UM.isInitialized) return false;
        if (!window.UM.isAuthenticated()) return false;
        this.initLangSelector().catch(function () {});
        this.loadDeskItems().catch(() => { });
        return true;
      } catch (e) {
        return false;
      }
    };

    if (!tryLoad()) {
      const t = setInterval(() => {
        if (tryLoad()) clearInterval(t);
      }, 100);
    }

    window.addEventListener('user-logged-in', () => {
      try {
        const a = document.querySelector('#user-section .user-avatar-small');
        if (a && !a.style.backgroundImage) a.style.backgroundImage = 'url(/static/icons/default-avatar-small.svg)';
      } catch (e) {
      }
      this.initLangSelector().catch(function () {});
      this.loadDeskItems().catch(() => { });
    });

    window.addEventListener('profile-saved', () => {
      this.syncLangSelectorAfterProfileSave();
    });
  },

  initStatsPanel() {
    const tryInit = () => {
      try {
        if (!window.DesktopStatsPanel || typeof window.DesktopStatsPanel.init !== 'function') return false;
        const container = document.querySelector('.topbar');
        if (!container) return false;
        window.DesktopStatsPanel.init(container);
        return true;
      } catch (e) {
        return false;
      }
    };

    if (!tryInit()) {
      const t = setInterval(() => {
        if (tryInit()) clearInterval(t);
      }, 200);
    }
  },

  init() {
    this.initUserMenu();
    this.initToolPalette();
    this.initDeskLoad();
    this.initStatsPanel();
    this.ensureDictationKartDeps();
    this.renderLucide(document.body);

    // Предзагружаем таблицы чисел для языков пользователя
    this._preloadNumberTables();
  },

  /**
   * Предзагружает JSON-таблицы чисел для языков пользователя.
   * Загружает currentLearning (изучаемый) и nativeLanguage (родной),
   * чтобы при первом диктанте не было задержки на загрузку.
   */
  _preloadNumberTables() {
    try {
      const mgr = window.__numberTableManager;
      if (!mgr) return;
      const langData = window.USER_LANGUAGE_DATA;
      if (!langData) return;

      const langs = new Set();
      if (langData.currentLearning) langs.add(langData.currentLearning);
      if (langData.nativeLanguage) langs.add(langData.nativeLanguage);

      if (langs.size > 0) {
        // Загружаем все языки пользователя параллельно
        Promise.all(
          Array.from(langs).map(code => mgr.ensureLanguage(code).catch(() => {}))
        ).catch(() => {});
      }
    } catch (e) {
      // Предзагрузка не критична
    }
  },
};

try {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => window.Desktop.init());
  } else {
    window.Desktop.init();
  }
} catch (e) {
}
