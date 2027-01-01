// Локальный escapeHtml на случай, если window.escapeHtml ещё не определён
function _localEscapeHtml(s) {
  try {
    return String(s ?? '')
      .replace(/&/g, '&')
      .replace(/</g, '<')
      .replace(/>/g, '>')
      .replace(/"/g, '"')
      .replace(/'/g, '&#x27;');
  } catch (e) {
    return '';
  }
}

function _escapeHtml(s) {
  if (typeof window.escapeHtml === 'function') return window.escapeHtml(s);
  return _localEscapeHtml(s);
}

/**
 * Возвращает родной язык пользователя в нижнем регистре.
 * Использует window.USER_LANGUAGE_DATA (уст. при открытии профиля)
 * с fallback на window.UM.userData.native_language (доступен всегда).
 * Возвращает пустую строку, если язык не определён.
 */
function _getUserNativeLang() {
  try {
    if (window.USER_LANGUAGE_DATA && window.USER_LANGUAGE_DATA.nativeLanguage) {
      return String(window.USER_LANGUAGE_DATA.nativeLanguage).toLowerCase();
    }
  } catch (e) {}
  try {
    if (window.UM && window.UM.userData && window.UM.userData.native_language) {
      return String(window.UM.userData.native_language).toLowerCase();
    }
  } catch (e) {}
  return '';
}

window.DictationKart = window.DictationKart || {
  _createElementFromHtml(html) {
    const wrap = document.createElement('div');
    wrap.innerHTML = String(html || '').trim();
    return wrap.firstElementChild;
  },

  _renderLucide(root) {
    try {
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons(root ? { root: root } : undefined);
      }
    } catch (e) {
    }
  },

  _showToast(message, opts) {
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
  },

  _showLoadingIndicator(message) {
    try {
      if (window.DesktopLoadingModal && typeof window.DesktopLoadingModal.show === 'function') {
        window.DesktopLoadingModal.show(message || 'Загрузка…');
        return;
      }
    } catch (e) {
    }

    try {
      if (typeof window.setSwBarProgress === 'function') {
        const msg = String(message || '').trim();
        window.setSwBarProgress(msg || 'Загрузка…', null, 'cache');
        return;
      }
    } catch (e) {
    }

    let overlay = document.getElementById('loading-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'loading-overlay';
      overlay.innerHTML = `
        <div class="loading-content">
          <div class="loading-spinner"></div>
          <div class="loading-text"></div>
        </div>
      `;
      document.body.appendChild(overlay);
    }

    try {
      const t = overlay.querySelector('.loading-text');
      if (t) t.textContent = String(message || 'Загрузка…');
    } catch (e) {
    }

    overlay.style.display = 'flex';
  },

  _hideLoadingIndicator() {
    try {
      if (window.DesktopLoadingModal && typeof window.DesktopLoadingModal.hide === 'function') {
        window.DesktopLoadingModal.hide();
        return;
      }
    } catch (e) {
    }

    try {
      if (typeof window.setSwBarProgress === 'function') {
        window.setSwBarProgress('', null, '');
      }
    } catch (e) {
    }

    const overlay = document.getElementById('loading-overlay');
    if (overlay) overlay.style.display = 'none';
  },

  _completeLoadingIndicator(message, durationMs) {
    try {
      this._showLoadingIndicator(message);
    } catch (e) {
    }
    const ms = typeof durationMs === 'number' ? durationMs : 1200;
    window.setTimeout(() => {
      try { this._hideLoadingIndicator(); } catch (e) { }
    }, Math.max(0, ms));
  },

  _getDraftUserIdForKey() {
    try {
      const um = window.UM;
      const id = um && um.userData ? um.userData.id : null;
      return id ? String(id) : 'anon';
    } catch (e) {
      return 'anon';
    }
  },

  _normalizeLangCodeSafe(v) {
    try {
      const s = String(v || '').trim().toLowerCase();
      return s || '';
    } catch (e) {
      return '';
    }
  },

  _dictationIdToDictKey(dictationId) {
    const raw = String(dictationId || '').trim();
    if (!raw) return '';
    return raw.startsWith('dict_') ? raw : `dict_${raw}`;
  },

  _buildSentencesUrl(dictKey, langOrig, langTr) {
    const d = this._dictationIdToDictKey(dictKey);
    const lo = this._normalizeLangCodeSafe(langOrig);
    const lt = this._normalizeLangCodeSafe(langTr);
    if (!d || !lo || !lt) return '';
    return `/api/dictation/${encodeURIComponent(d)}/${encodeURIComponent(lo)}/${encodeURIComponent(lt)}/sentences`;
  },

  async _fetchSentencesFromServer(dictKey, langOrig, langTr, timeoutMs = 10000) {
    const url = this._buildSentencesUrl(dictKey, langOrig, langTr);
    if (!url) throw new Error('bad_sentences_url');

    const controller = new AbortController();
    const timeoutId = setTimeout(function () { controller.abort(); }, timeoutMs);

    var res;
    try {
      res = await fetch(url, { method: 'GET', cache: 'no-store', signal: controller.signal });
    } catch (fetchErr) {
      clearTimeout(timeoutId);
      throw fetchErr;
    }
    clearTimeout(timeoutId);

    if (!res.ok) {
      if (res.status === 502 || res.status === 503) {
        throw new Error(`storage_unavailable_${res.status}`);
      }
      let t = '';
      try { t = await res.text(); } catch (e) { }
      throw new Error(`fetch_sentences_failed_${res.status}_${t}`);
    }
    const data = await res.json();
    const sentences = (data && Array.isArray(data.sentences)) ? data.sentences : [];
    if (!sentences.length) throw new Error('empty_sentences');
    sentences.sort((a, b) => {
      const ap = (a && a.position !== undefined && a.position !== null && isFinite(Number(a.position))) ? Number(a.position) : null;
      const bp = (b && b.position !== undefined && b.position !== null && isFinite(Number(b.position))) ? Number(b.position) : null;
      if (ap !== null && bp !== null) return ap - bp;
      if (ap !== null) return -1;
      if (bp !== null) return 1;
      const ak = a && a.key ? String(a.key) : '';
      const bk = b && b.key ? String(b.key) : '';
      return ak.localeCompare(bk);
    });
    return {
      sentences: sentences,
      audio_user_shared: (data && data.audio_user_shared) ? String(data.audio_user_shared) : null,
      audio_order: (data && data.audio_order) ? String(data.audio_order) : '',
      author_materials_url: (data && data.author_materials_url) ? String(data.author_materials_url) : null,
      grammar_description: (data && data.grammar_description) ? String(data.grammar_description) : null,
      title: (data && data.title) ? String(data.title) : null,
      updated_at: (data && data.updated_at) ? String(data.updated_at) : null,
      critical_error_count: (data && data.critical_error_count !== undefined && data.critical_error_count !== null) ? Number(data.critical_error_count) : null,
      critical_error_author_overridden: (data && data.critical_error_author_overridden) ? true : false,
    };
  },

  /**
   * Загружает предложения из IndexedDB cache (если есть).
   * Ключ кеша: `${userId}:${dictKey}:${langOrig}:${langTr}`
   */
  async _loadSentencesFromCache(dictKey, langOrig, langTr) {
    try {
      const idb = window.IdbManager;
      if (!idb || typeof idb.idbGet !== 'function') return null;
      const userId = String(this._getDraftUserIdForKey());
      const cacheKey = userId + ':' + dictKey + ':' + langOrig + ':' + langTr;
      const cached = await idb.idbGet('dictations', cacheKey);
      if (cached && Array.isArray(cached.sentences) && cached.sentences.length) {
        return {
          sentences: cached.sentences,
          audio_user_shared: cached.audio_user_shared || null,
          author_materials_url: cached.author_materials_url || null,
          grammar_description: cached.grammar_description || null,
          title: cached.title || null,
          updated_at: cached.updated_at || null,
        };
      }
      // Пробуем анонимный ключ
      const anonKey = 'anon:' + dictKey + ':' + langOrig + ':' + langTr;
      if (anonKey !== cacheKey) {
        const anonCached = await idb.idbGet('dictations', anonKey);
        if (anonCached && Array.isArray(anonCached.sentences) && anonCached.sentences.length) {
          return {
            sentences: anonCached.sentences,
            audio_user_shared: anonCached.audio_user_shared || null,
            author_materials_url: anonCached.author_materials_url || null,
            grammar_description: anonCached.grammar_description || null,
            title: anonCached.title || null,
            updated_at: anonCached.updated_at || null,
          };
        }
      }

      // Поле grammar_description (и прочая текстовая информация) относится ко
      // ВСЕМУ диктанту, а не к конкретной языковой паре, поэтому сохранение
      // (dictation_editor_modal.js _refreshDictationCacheAfterSave) пишет его под
      // безъязыковыми ключами. Читаем и их — как fallback, если под lang-ключами
      // свежих данных нет.
      const normalizedDictKey = this._dictationIdToDictKey(dictKey);
      const numericId = normalizedDictKey.replace(/^dict_/, '');
      const langlessKeys = [];
      if (normalizedDictKey) {
        langlessKeys.push(userId + ':' + normalizedDictKey);
        langlessKeys.push(userId + ':' + numericId);
        langlessKeys.push(userId + ':dict_' + numericId);
        langlessKeys.push('anon:dict_' + numericId);
      }
      const triedKeys = [cacheKey, anonKey];
      for (let k = 0; k < langlessKeys.length; k++) {
        const key = langlessKeys[k];
        if (triedKeys.indexOf(key) !== -1) continue;
        triedKeys.push(key);
        const fallbackCached = await idb.idbGet('dictations', key);
        if (fallbackCached && Array.isArray(fallbackCached.sentences) && fallbackCached.sentences.length) {
          return {
            sentences: fallbackCached.sentences,
            audio_user_shared: fallbackCached.audio_user_shared || null,
            author_materials_url: fallbackCached.author_materials_url || null,
            grammar_description: fallbackCached.grammar_description || null,
            title: fallbackCached.title || null,
            updated_at: fallbackCached.updated_at || null,
          };
        }
      }
    } catch (e) {
      console.warn('[dictation_kart] _loadSentencesFromCache error', e);
    }
    return null;
  },

  _collectAudioUrlsFromSentences({ dictKey, langOrig, langTr, sentences, includeOriginal = true, includeTranslation = true }) {
    const urls = [];
    try {
      const am = window.AudioManager;
      if (!am || typeof am.buildDictationAudioUrl !== 'function') {
        return [];
      }
      const dictId = this._dictationIdToDictKey(dictKey);
      const lo = this._normalizeLangCodeSafe(langOrig);
      const lt = this._normalizeLangCodeSafe(langTr);
      const list = Array.isArray(sentences) ? sentences : [];
      for (const s of list) {
        if (!s || typeof s !== 'object') continue;
        // Поля audio / audio_a — уже готовые URL (с сервера)
        const audio = s.audio != null ? String(s.audio || '').trim() : '';
        const audioA = s.audio_a != null ? String(s.audio_a || '').trim() : '';
        // Поля audio_tr — уже готовый URL для перевода
        const audioTr = s.audio_tr != null ? String(s.audio_tr || '').trim() : '';
        // Поля audio_m / audio_mic — имена файлов микрофона, строим URL
        const audioM = s.audio_m != null ? String(s.audio_m || '').trim() : '';
        const audioMic = s.audio_mic != null ? String(s.audio_mic || '').trim() : '';
        // Поля audio_f / audio_file — имена загруженных файлов, строим URL
        const audioF = s.audio_f != null ? String(s.audio_f || '').trim() : '';
        const audioFile = s.audio_file != null ? String(s.audio_file || '').trim() : '';

        if (includeOriginal) {
          if (audio) urls.push(audio);
          else if (audioA) urls.push(audioA);
          // audio_mic / audio_file — имена файлов, строим URL через AudioManager
          const micName = audioMic || audioM;
          if (micName) urls.push(am.buildDictationAudioUrl(dictId, lo, micName));
          const fileName = audioFile || audioF;
          if (fileName) urls.push(am.buildDictationAudioUrl(dictId, lo, fileName));
        }
        if (includeTranslation) {
          if (audioTr) urls.push(audioTr);
          // Для перевода тоже могут быть audio_mic / audio_file
          const micNameTr = s.audio_mic_tr || s.audio_m_tr || '';
          if (micNameTr) urls.push(am.buildDictationAudioUrl(dictId, lt, micNameTr));
          const fileNameTr = s.audio_file_tr || s.audio_f_tr || '';
          if (fileNameTr) urls.push(am.buildDictationAudioUrl(dictId, lt, fileNameTr));
        }
      }
    } catch (e) {
    }
    return Array.from(new Set(urls.filter(Boolean)));
  },

  async _fetchExercisesFromServer(dictationId) {
    try {
      const url = `/api/dictation/${encodeURIComponent(String(dictationId))}/exercises`;
      const res = await fetch(url, { method: 'GET', cache: 'no-store' });
      const data = res && res.ok ? await res.json() : null;
      const raw = data && data.success && Array.isArray(data.exercises) ? data.exercises : [];
      return raw.map((x) => {
        const p = x && typeof x.positions === 'string'
          ? (() => { try { return JSON.parse(x.positions); } catch (e) { return []; } })()
          : (x && Array.isArray(x.positions) ? x.positions : []);
        return { id: x && x.id != null ? x.id : null, positions: p };
      });
    } catch (e) {
      return null;
    }
  },

  async _loadExercisesFromCache(dictationId) {
    try {
      const idb = window.IdbManager;
      if (!idb || typeof idb.idbGet !== 'function') return null;
      const cacheKey = `exercises:${String(dictationId)}`;
      const cached = await idb.idbGet('dictations', cacheKey);
      if (cached && Array.isArray(cached.exercises) && cached.exercises.length) {
        return cached.exercises;
      }
    } catch (e) {
    }
    return null;
  },

  async _cacheExercises(dictationId, exercises) {
    try {
      const idb = window.IdbManager;
      if (!idb || typeof idb.idbPut !== 'function') return;
      const cacheKey = `exercises:${String(dictationId)}`;
      await idb.idbPut('dictations', {
        key: cacheKey,
        dictationId: String(dictationId),
        exercises,
        updatedAt: Date.now(),
      });
    } catch (e) {
    }
  },

  async _swRequest(action, payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) {
      throw new Error('Service Worker не активен');
    }

    try {
      if (typeof window.setSwStatus === 'function') {
        window.setSwStatus(`SW: ${String(action)} …`, { durationMs: 0 });
      }
    } catch (e) {
    }

    const timeoutMs = typeof p.timeoutMs === 'number' ? p.timeoutMs : 15000;
    const message = { action, ...p };
    delete message.timeoutMs;

    return await new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const requestId = `${Date.now()}_${Math.random().toString(16).slice(2)}`;

      const timeout = setTimeout(() => {
        reject(new Error('SW timeout'));
      }, timeoutMs);

      channel.port1.onmessage = (event) => {
        const data = event.data || {};
        if (data.requestId !== requestId) return;
        clearTimeout(timeout);
        if (data && data.success) {
          try {
            if (typeof window.setSwStatus === 'function') {
              window.setSwStatus(`SW: ${String(action)} ok`);
            }
          } catch (e) {
          }
          resolve(data);
        } else {
          try {
            if (typeof window.setSwStatus === 'function') {
              window.setSwStatus(`SW: ${String(action)} error`);
            }
          } catch (e) {
          }
          reject(new Error(data && data.error ? data.error : 'sw_error'));
        }
      };

      navigator.serviceWorker.controller.postMessage({ ...message, requestId }, [channel.port2]);
    });
  },

  async prefetchDictationToCache({ dictationId, langOrig, translationLanguages, coverUrl }) {
    const numericId = String(dictationId || '').trim().replace(/^dict_/, '').trim();
    const dictKey = this._dictationIdToDictKey(numericId);
    const lo = this._normalizeLangCodeSafe(langOrig);
    const langs = Array.isArray(translationLanguages)
      ? translationLanguages.map((x) => this._normalizeLangCodeSafe(x)).filter(Boolean)
      : [];
    const finalLangs = Array.from(new Set([lo, ...langs])).filter(Boolean);
    if (!dictKey || !lo) {
      throw new Error('missing_dictation_params');
    }

    this._showLoadingIndicator('Получаем в кеш…');

    try {
      try {
        await this._swRequest('purgeDictation', { dictationId: dictKey });
      } catch (e) {
      }
      try {
        const idb = window.IdbManager;
        if (idb && typeof idb.idbDeleteDictationCache === 'function') {
          await idb.idbDeleteDictationCache(dictKey);
        }
      } catch (e) {
      }

      const userId = String(this._getDraftUserIdForKey());
      const updatedAt = Date.now();

      const allAudioUrls = [];
      let cachedPairs = 0;

      try {
        const msg = `Текст: ${lo} → ${lo}`;
        try {
          const overlay = document.getElementById('loading-overlay');
          const textEl = overlay ? overlay.querySelector('.loading-text') : null;
          if (textEl) textEl.textContent = msg;
        } catch (e) {
        }

        const sentencesResp = await this._fetchSentencesFromServer(dictKey, lo, lo);
        const sentences = sentencesResp.sentences;
        const sharedAudioFilename = sentencesResp.audio_user_shared;
        const authorMaterialsUrl = sentencesResp.author_materials_url || null;
        const grammarDescription = sentencesResp.grammar_description || null;
        const title = sentencesResp.title || null;
        const serverUpdatedAt = sentencesResp.updated_at || null;
        const keysToWrite = new Set();
        keysToWrite.add(`${userId}:${dictKey}:${lo}:${lo}`);
        keysToWrite.add(`anon:${dictKey}:${lo}:${lo}`);
        try {
          const n = parseInt(dictKey.replace(/^dict_/, ''), 10);
          if (Number.isFinite(n)) {
            keysToWrite.add(`${userId}:${n}:${lo}:${lo}`);
            keysToWrite.add(`${userId}:dict_${n}:${lo}:${lo}`);
            keysToWrite.add(`anon:dict_${n}:${lo}:${lo}`);
          }
        } catch (e) {
        }

        const idb = window.IdbManager;
        if (!idb || typeof idb.idbPut !== 'function') throw new Error('idb_unavailable');
        for (const key of keysToWrite) {
          await idb.idbPut('dictations', {
            key,
            dictationId: dictKey,
            langOrig: lo,
            langTr: lo,
            sentences,
            audio_user_shared: sharedAudioFilename || null,
            author_materials_url: authorMaterialsUrl,
            grammar_description: grammarDescription,
            title,
            updated_at: serverUpdatedAt,
            critical_error_count: (sentencesResp.critical_error_count !== undefined && sentencesResp.critical_error_count !== null)
              ? Number(sentencesResp.critical_error_count)
              : null,
            updatedAt,
          });
        }
        cachedPairs += 1;

        const audioUrls = this._collectAudioUrlsFromSentences({
          dictKey,
          langOrig: lo,
          langTr: lo,
          sentences,
          includeOriginal: true,
          includeTranslation: false,
        });
        for (const u of audioUrls) allAudioUrls.push(u);

        // Добавляем shared audio (audio_user_shared) — имя файла, строим URL
        if (sharedAudioFilename) {
          try {
            const am = window.AudioManager;
            if (am && typeof am.buildDictationAudioUrl === 'function') {
              const sharedUrl = am.buildDictationAudioUrl(dictKey, lo, sharedAudioFilename);
              if (sharedUrl) allAudioUrls.push(sharedUrl);
            }
          } catch (e) {}
        }
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        throw new Error(`cache_text_failed_${msg}`);
      }

      for (const lt of finalLangs) {
        if (lt === lo) continue;
        try {
          const msg = `Текст: ${lo} → ${lt}`;
          try {
            const overlay = document.getElementById('loading-overlay');
            const textEl = overlay ? overlay.querySelector('.loading-text') : null;
            if (textEl) textEl.textContent = msg;
          } catch (e) {
          }

          const sentencesResp = await this._fetchSentencesFromServer(dictKey, lo, lt);
          const sentences = sentencesResp.sentences;
          const sharedAudioFilename = sentencesResp.audio_user_shared;
          const authorMaterialsUrl = sentencesResp.author_materials_url || null;
          const grammarDescription = sentencesResp.grammar_description || null;
          const title = sentencesResp.title || null;
          const serverUpdatedAt = sentencesResp.updated_at || null;
          const keysToWrite = new Set();
          keysToWrite.add(`${userId}:${dictKey}:${lo}:${lt}`);
          keysToWrite.add(`anon:${dictKey}:${lo}:${lt}`);
          try {
            const n = parseInt(dictKey.replace(/^dict_/, ''), 10);
            if (Number.isFinite(n)) {
              keysToWrite.add(`${userId}:${n}:${lo}:${lt}`);
              keysToWrite.add(`${userId}:dict_${n}:${lo}:${lt}`);
              keysToWrite.add(`anon:dict_${n}:${lo}:${lt}`);
            }
          } catch (e) {
          }

          const idb = window.IdbManager;
          if (!idb || typeof idb.idbPut !== 'function') throw new Error('idb_unavailable');
          for (const key of keysToWrite) {
            await idb.idbPut('dictations', {
              key,
              dictationId: dictKey,
              langOrig: lo,
              langTr: lt,
              sentences,
              audio_user_shared: sharedAudioFilename || null,
              author_materials_url: authorMaterialsUrl,
              grammar_description: grammarDescription,
              title,
              updated_at: serverUpdatedAt,
              critical_error_count: (sentencesResp.critical_error_count !== undefined && sentencesResp.critical_error_count !== null)
                ? Number(sentencesResp.critical_error_count)
                : null,
              updatedAt,
            });
          }
          cachedPairs += 1;

          const audioUrls = this._collectAudioUrlsFromSentences({
            dictKey,
            langOrig: lo,
            langTr: lt,
            sentences,
            includeOriginal: false,
            includeTranslation: true,
          });
          for (const u of audioUrls) allAudioUrls.push(u);

          // Добавляем shared audio (audio_user_shared) — имя файла, строим URL
          if (sharedAudioFilename) {
            try {
              const am = window.AudioManager;
              if (am && typeof am.buildDictationAudioUrl === 'function') {
                const sharedUrl = am.buildDictationAudioUrl(dictKey, lo, sharedAudioFilename);
                if (sharedUrl) allAudioUrls.push(sharedUrl);
              }
            } catch (e) {}
          }
        } catch (e) {
          const msg = e && e.message ? e.message : String(e);
          throw new Error(`cache_text_failed_${msg}`);
        }
      }

      // Кешируем задания (exercises) для этого диктанта
      try {
        const numericId = String(dictationId || '').trim().replace(/^dict_/, '').trim();
        const exercises = await this._fetchExercisesFromServer(numericId);
        if (Array.isArray(exercises) && exercises.length) {
          await this._cacheExercises(numericId, exercises);
        }
      } catch (e) {
        // Не фатально, если не удалось закешировать задания
      }

      const uniqueAudio = Array.from(new Set(allAudioUrls.filter(Boolean)));

      try {
       const coverPath = (coverUrl && String(coverUrl).trim())
         ? String(coverUrl).trim()
         : (numericId
             ? `/api/dictations_covers/${encodeURIComponent(numericId)}.webp`
             : '');
       const coverToFetch = coverPath
         ? `${coverPath}${coverPath.includes('?') ? '&' : '?'}ts=${Date.now()}`
         : '';

        try {
          const overlay = document.getElementById('loading-overlay');
          const textEl = overlay ? overlay.querySelector('.loading-text') : null;
          if (textEl) textEl.textContent = 'Обложка…';
        } catch (e) {
        }

        if (coverToFetch) {
          await this._swRequest('prefetchStrict', { urls: [coverToFetch], ignoreLimit: true });
        }
      } catch (e) {
      }

      try {
        if (uniqueAudio.length) {
          try {
            const overlay = document.getElementById('loading-overlay');
            const textEl = overlay ? overlay.querySelector('.loading-text') : null;
            if (textEl) textEl.textContent = `Аудио… (${uniqueAudio.length})`;
          } catch (e) {
          }

          if (window.AudioManager && typeof window.AudioManager.prefetchMediaUrls === 'function') {
            await window.AudioManager.prefetchMediaUrls(uniqueAudio, { concurrency: 4 });
          } else {
            await this._swRequest('prefetchStrict', { urls: uniqueAudio, ignoreLimit: true });
          }
        }
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        throw new Error(`cache_audio_failed_${msg}`);
      }

      this._completeLoadingIndicator(`В кеше: ${cachedPairs} языков, аудио ${uniqueAudio.length}`, 1200);
      return { ok: true, cachedPairs, audio: uniqueAudio.length, coverUrl: coverUrl || '' };
    } finally {
      try { this._hideLoadingIndicator(); } catch (e) { }
    }
  },

  _bindHandlers(cardEl) {
    if (!cardEl) return;

    const thumb = cardEl.querySelector('.short-thumb');
    if (thumb && thumb.hasAttribute('data-href')) {
      const open = (e) => {
        try {
          const href = thumb.getAttribute('data-href');
          if (!href) return;
          e.preventDefault();
          e.stopPropagation();
          const dictationId = Number(cardEl.getAttribute('data-dictation-id'));
          const title = cardEl.querySelector('.short-title');
          const dictationTitle = title ? String(title.textContent || '').trim() : '';

          // Читаем языки перевода из data-атрибутов карточки
          var rawTranslations = cardEl.getAttribute('data-available-translations') || '[]';
          var availableTranslations = [];
          try { availableTranslations = JSON.parse(rawTranslations); } catch (e3) { availableTranslations = []; }
          if (!Array.isArray(availableTranslations)) availableTranslations = [];

          var langOriginal = (cardEl.getAttribute('data-lang-original') || '').toLowerCase();

          // Показываем модалку выбора языка перевода (даже если язык один — хороший стиль)
          var match = href.match(/\/dictation\/(dict_\d+)\//);
          var dictIdFormatted = match ? match[1] : ('dict_' + dictationId);

          if (availableTranslations.length >= 1 && window.DictationLanguageModal && typeof window.DictationLanguageModal.open === 'function') {
            window.DictationLanguageModal.open({
              dictationId: dictIdFormatted,
              langOriginal: langOriginal,
              translationLanguages: availableTranslations,
              cardEl: cardEl,
            });
            return;
          }

          // Fallback: если модалка не загружена — открываем сразу
          if (Number.isFinite(dictationId) && dictationId > 0 && typeof window.openDictationLaunch === 'function') {
            window.openDictationLaunch(dictationId, href, cardEl, dictationTitle);
          } else {
            console.warn('[dictation_kart] openDictationLaunch не загружен, невозможно открыть диктант');
          }
        } catch (e2) {
        }
      };
      thumb.addEventListener('click', open);
      thumb.addEventListener('keydown', (e) => {
        if (!e || (e.key !== 'Enter' && e.key !== ' ')) return;
        open(e);
      });
    }

    // Двойной клик по картинке в карточке книги:
    // добавляем диктант на рабочий стол (если его там ещё нет) и запускаем диктант —
    // аналогично двойному клику по картинке на рабочем столе.
    if (thumb && cardEl.classList.contains('dictation-kart--book-row') && !thumb.dataset.boundBookDbl) {
      thumb.dataset.boundBookDbl = '1';
      thumb.addEventListener('dblclick', async (e) => {
        try {
          e.preventDefault();
          e.stopPropagation();
          const dbId = Number(cardEl.getAttribute('data-dictation-id'));
          if (!Number.isFinite(dbId) || dbId <= 0) return;

          // 1. Добавляем на стол, если ещё нет
          try {
            if (!window.DictationKart.isDictationOnDesk(dbId)) {
              await window.DictationKart.addToDesk(dbId);
            }
          } catch (e2) {
          }

          // 2. Запускаем диктант (выбор языка перевода или сразу весь диктант)
          const langOriginal = (cardEl.getAttribute('data-lang-original') || '').toLowerCase();
          var rawTranslations = cardEl.getAttribute('data-available-translations') || '[]';
          var availableTranslations = [];
          try { availableTranslations = JSON.parse(rawTranslations); } catch (e3) { availableTranslations = []; }
          if (!Array.isArray(availableTranslations)) availableTranslations = [];

          const titleEl = cardEl.querySelector('.short-title');
          const dictationTitle = titleEl ? String(titleEl.textContent || '').trim() : '';
          const dictIdFormatted = 'dict_' + dbId;

          if (availableTranslations.length >= 1 && window.DictationLanguageModal && typeof window.DictationLanguageModal.open === 'function') {
            window.DictationLanguageModal.open({
              dictationId: dictIdFormatted,
              langOriginal: langOriginal,
              translationLanguages: availableTranslations,
              cardEl: cardEl,
            });
            return;
          }

          const nativeLang = _getUserNativeLang();
          const langTranslation = availableTranslations[0] || nativeLang || langOriginal || 'en';
          const href = '/dictation/' + encodeURIComponent(dictIdFormatted) + '/' + encodeURIComponent(langOriginal) + '/' + encodeURIComponent(langTranslation);
          if (typeof window.openDictationLaunch === 'function') {
            window.openDictationLaunch(dbId, href, cardEl, dictationTitle);
          } else if (window.DictationModal && typeof window.DictationModal.open === 'function') {
            window.DictationModal.open(href, { cardEl, subsetPositions: null });
          }
        } catch (e4) {
        }
      });
    }

    // Клик по картинке в карточке книги: если есть ссылка на материалы автора —
    // открываем её в новой вкладке. Чтобы не конфликтовать с двойным кликом
    // (добавление на стол + запуск диктанта), откладываем открытие на короткий
    // таймаут и отменяем его, если следом пришёл второй клик (dblclick).
    if (thumb && cardEl.classList.contains('dictation-kart--book-row') && !thumb.dataset.boundBookAuthor) {
      thumb.dataset.boundBookAuthor = '1';
      thumb.addEventListener('click', (e) => {
        try {
          if (cardEl.__bookThumbClickTimer) {
            clearTimeout(cardEl.__bookThumbClickTimer);
            cardEl.__bookThumbClickTimer = null;
            return;
          }
          const url = String(cardEl.getAttribute('data-author-materials-url') || '').trim();
          if (!url) return;
          e.preventDefault();
          e.stopPropagation();
          cardEl.__bookThumbClickTimer = setTimeout(() => {
            cardEl.__bookThumbClickTimer = null;
            window.open(url, '_blank', 'noopener,noreferrer');
          }, 260);
        } catch (e5) {
        }
      });
    }

    try {
      const launchBtn = cardEl.querySelector('[data-action="launch-assignment"]');
      const launchMenu = cardEl.querySelector('.dictation-kart-launch-menu');
      const closeLaunchMenu = () => {
        try {
          if (!launchMenu) return;
          launchMenu.classList.remove('show');
          launchMenu.style.display = 'none';
          cardEl.classList.remove('short-card--menu-open');
        } catch (e) {
        }
      };

      const openLaunchMenu = () => {
        try {
          if (!launchMenu) return;
          // Закрываем другие выпадающие списки на этой карточке
          document.querySelectorAll('.dictation-kart-launch-menu').forEach((m) => {
            try {
              if (m !== launchMenu) {
                m.classList.remove('show');
                m.style.display = 'none';
              }
            } catch (e0) {
            }
          });
          // Закрываем меню "...", если открыто
          const actionsMenu = cardEl.querySelector('.short-card-actions-menu:not(.dictation-kart-launch-menu)');
          if (actionsMenu) {
            try {
              actionsMenu.classList.remove('show');
              actionsMenu.style.display = 'none';
            } catch (e0) {}
          }
          cardEl.classList.add('short-card--menu-open');
          launchMenu.classList.add('show');
          launchMenu.style.display = 'block';
          this._renderLucide(launchMenu);
        } catch (e) {
        }
      };

      const normalizePositions = (pos) => {
        const arr = Array.isArray(pos) ? pos : [];
        const uniq = Array.from(new Set(arr.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)));
        uniq.sort((a, b) => a - b);
        return uniq;
      };

      const positionsToLabel = (positions) => {
        const arr = normalizePositions(positions);
        if (!arr.length) return 'весь диктант';
        const ranges = [];
        let start = arr[0];
        let prev = arr[0];
        for (let i = 1; i < arr.length; i++) {
          const cur = arr[i];
          if (cur === prev + 1) {
            prev = cur;
            continue;
          }
          ranges.push(start === prev ? String(start) : `${start}-${prev}`);
          start = cur;
          prev = cur;
        }
        ranges.push(start === prev ? String(start) : `${start}-${prev}`);
        return ranges.join(', ');
      };

      const openDictationModal = (subsetPositions) => {
        try {
          const href = thumb ? String(thumb.getAttribute('data-href') || '').trim() : '';
          if (!href) {
            return;
          }
          if (window.DictationModal && typeof window.DictationModal.open === 'function') {
            window.DictationModal.open(href, { cardEl, subsetPositions: subsetPositions && subsetPositions.length ? subsetPositions : null });
            return;
          }
          console.warn('[dictation_kart] DictationModal не загружен, невозможно открыть диктант');
        } catch (e) {
        }
      };

      if (launchBtn && launchMenu && launchBtn.dataset.boundLaunchAssignment !== '1') {
        launchBtn.dataset.boundLaunchAssignment = '1';
        launchBtn.addEventListener('click', async (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }

          const dictationId = Number(cardEl.getAttribute('data-dictation-id'));
          if (!Number.isFinite(dictationId) || dictationId <= 0) {
            openDictationModal(null);
            return;
          }

          let exercises = [];
          try {
            // Сначала проверяем кеш
            const cached = await this._loadExercisesFromCache(dictationId);
            if (Array.isArray(cached) && cached.length) {
              exercises = cached.map((x) => ({
                id: x && x.id != null ? x.id : null,
                positions: normalizePositions(x && Array.isArray(x.positions) ? x.positions : []),
              }));
            } else {
              // Нет в кеше — грузим с сервера и сразу кешируем
              const url = `/api/dictation/${encodeURIComponent(String(dictationId))}/exercises`;
              const res = await fetch(url, { method: 'GET', cache: 'no-store' });
              const data = res && res.ok ? await res.json() : null;
              const raw = data && data.success && Array.isArray(data.exercises) ? data.exercises : [];
              exercises = raw.map((x) => {
                const p = x && typeof x.positions === 'string' ? (() => { try { return JSON.parse(x.positions); } catch (e) { return []; } })() : x.positions;
                return { id: x && x.id != null ? x.id : null, positions: normalizePositions(p) };
              });
              // Кешируем полученные с сервера задания
              if (Array.isArray(exercises) && exercises.length) {
                this._cacheExercises(dictationId, exercises).catch(() => {});
              }
            }
          } catch (e1) {
            exercises = [];
          }

          const visible = exercises.filter((x) => x && x.id != null);
          const uniqueBySig = new Map();
          for (const ex of visible) {
            const sig = ex.positions && ex.positions.length ? ex.positions.join(',') : '';
            if (!uniqueBySig.has(sig)) uniqueBySig.set(sig, ex);
          }
          const list = Array.from(uniqueBySig.values());

          // Перышко ВСЕГДА показывает выпадающий список со всеми упражнениями
          try {
            launchMenu.innerHTML = list.map((ex) => {
              const pos = Array.isArray(ex.positions) ? ex.positions : [];
              const sig = pos.length ? pos.join(',') : '';
              const label = positionsToLabel(pos);
              return `
                <button class="dropdown-menu-item" type="button" data-action="launch-assignment-item" data-positions="${_escapeHtml(sig)}">
                  <i data-lucide="play"></i>
                  <span>${_escapeHtml(label)}</span>
                  <span class="launch-menu-medal" data-dictation-id="${dictationId}" data-positions="${_escapeHtml(sig)}" style="margin-left:auto;display:inline-flex;align-items:center;gap:3px;font-size:12px;color:var(--color-button-gray);">
                    <i data-lucide="medal" style="width:14px;height:14px;"></i>
                    <span class="launch-menu-medal-count">...</span>
                  </span>
                </button>
              `;
            }).join('');
          } catch (e2) {
          }

          openLaunchMenu();

          // Асинхронно загружаем количество завершений для каждого упражнения
          (async () => {
            try {
              const token = (() => { try { return localStorage.getItem('jwt_token'); } catch (e) { return null; } })();
              if (!token) return;
              const medalSpans = launchMenu.querySelectorAll('.launch-menu-medal');
              if (!medalSpans.length) return;
              // Для каждого упражнения делаем запрос
              for (const span of medalSpans) {
                const dId = Number(span.getAttribute('data-dictation-id'));
                const posStr = String(span.getAttribute('data-positions') || '').trim();
                const positions = posStr ? posStr.split(',').map(Number).filter((x) => Number.isFinite(x) && x > 0) : [];
                try {
                  const resp = await fetch('/api/statistics/success/count_subset', {
                    method: 'POST',
                    headers: {
                      'Authorization': 'Bearer ' + token,
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                      dictation_id: dId,
                      selected_sentence_positions: positions.length ? positions : null,
                    }),
                  });
                  if (resp.ok) {
                    const data = await resp.json();
                    const count = Number(data.count) || 0;
                    const countEl = span.querySelector('.launch-menu-medal-count');
                    if (countEl) countEl.textContent = String(count);
                    if (count > 0) {
                      span.style.color = 'var(--color-gold, #f59e0b)';
                    }
                  }
                } catch (e) {
                  // Если нет интернета — пробуем кеш localStorage
                  try {
                    const userId = window.UM?.userId || null;
                    if (userId) {
                      const cacheKey = 'history_current:' + userId + ':' + dId + ':' + (positions.length ? positions.join(',') : '');
                      const cached = localStorage.getItem(cacheKey);
                      if (cached) {
                        const entry = JSON.parse(cached);
                        const count = Number(entry.count) || 0;
                        const countEl = span.querySelector('.launch-menu-medal-count');
                        if (countEl) countEl.textContent = String(count);
                        if (count > 0) {
                          span.style.color = 'var(--color-gold, #f59e0b)';
                        }
                      }
                    }
                  } catch (e2) {}
                }
              }
            } catch (e) {}
          })();
        });

        launchMenu.addEventListener('click', (e) => {
          try {
            const btn = e.target && e.target.closest ? e.target.closest('[data-action="launch-assignment-item"]') : null;
            if (!btn) return;
            e.preventDefault();
            e.stopPropagation();

            const posStr = String(btn.getAttribute('data-positions') || '').trim();
            const positions = posStr
              ? posStr.split(',').map((x) => Number(String(x).trim())).filter((x) => Number.isFinite(x) && x > 0)
              : [];
            closeLaunchMenu();
            openDictationModal(positions.length ? positions : null);
          } catch (e3) {
          }
        });

        document.addEventListener('click', (e) => {
          try {
            if (!launchMenu || !launchBtn) return;
            if (launchMenu.contains(e.target) || launchBtn.contains(e.target)) return;
          } catch (e4) {
          }
          closeLaunchMenu();
        });
      }
    } catch (e) {
    }

    // Кнопка «толстая стрелка» в карточке книги: открывает модалку «Добавить на рабочий стол»
    // (себе или ученикам выбранной группы) — независимо от того, есть диктант на столе или нет.
    const assignBtn = cardEl.querySelector('[data-action="toggle-desk-explicit"]');
    if (assignBtn && !assignBtn.dataset.boundAssign) {
      assignBtn.dataset.boundAssign = '1';
      assignBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        const dbId = Number(assignBtn.getAttribute('data-dictation-id'));
        if (!Number.isFinite(dbId) || dbId <= 0) return;
        if (typeof window.openAddToDeskModal === 'function') {
          window.openAddToDeskModal(dbId);
        } else {
          try {
            window.DictationKart._showToast('Модалка добавления на стол не загружена', { durationMs: 2500 });
          } catch (e2) {}
        }
      });
    }

    const kebabBtn = cardEl.querySelector('[data-action="toggle-card-actions"]');
    const menu = cardEl.querySelector('.short-card-actions-menu:not(.dictation-kart-launch-menu)');
    if (!kebabBtn || !menu) {
      return;
    }

    const closeMenu = () => {
      try {
        menu.classList.remove('show');
        menu.style.display = 'none';
        cardEl.classList.remove('short-card--menu-open');
      } catch (e) {
      }
    };

    const openMenu = () => {
      try {
        document.querySelectorAll('.short-card-actions-menu').forEach((m) => {
          try {
            if (m !== menu) {
              m.classList.remove('show');
              m.style.display = 'none';
            }
          } catch (e0) {
          }
        });
        document.querySelectorAll('.short-card.short-card--menu-open').forEach((c) => {
          try {
            if (c !== cardEl) c.classList.remove('short-card--menu-open');
          } catch (e0) {
          }
        });

        // Закрываем меню перышка, если открыто
        try {
          const lm = cardEl.querySelector('.dictation-kart-launch-menu');
          if (lm) {
            lm.classList.remove('show');
            lm.style.display = 'none';
          }
        } catch (e0) {}

        menu.classList.add('show');
        menu.style.display = 'block';
        cardEl.classList.add('short-card--menu-open');
        this._renderLucide(menu);
      } catch (e) {
      }
    };

    kebabBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const isOpen = menu.classList.contains('show');
      if (isOpen) closeMenu();
      else openMenu();
    });

    document.addEventListener('click', (e) => {
      try {
        if (menu.contains(e.target) || kebabBtn.contains(e.target)) return;
      } catch (e2) {
      }
      closeMenu();
    });

    menu.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const action = btn.getAttribute('data-action');
        if (!action) return;

        if (action === 'edit-dictation') {
          const editUrl = String(btn.getAttribute('data-edit-url') || '').trim();
          if (editUrl) {
            closeMenu();
            window.location.href = editUrl;
            return;
          }
        }

        if (action === 'edit-dictation-v2') {
          closeMenu();
          console.log('[dictation_kart] edit-dictation-v2 clicked, DictationEditorModal=', !!window.DictationEditorModal);
          try {
            const dictationId = btn.getAttribute('data-dictation-id') || '';
            const langOriginal = btn.getAttribute('data-lang-original') || '';
            const langTranslation = btn.getAttribute('data-lang-translation') || '';
            const title = btn.getAttribute('data-title') || '';
            const level = btn.getAttribute('data-level') || '';
            const coverUrl = btn.getAttribute('data-cover-url') || '';
            const authorMaterialsUrl = btn.getAttribute('data-author-materials-url') || '';
            const isDialog = btn.getAttribute('data-is-dialog') === 'true';
            const audioOrder = btn.getAttribute('data-audio-order') || '';
            const isFirstLoad = btn.getAttribute('data-is-first-load') === 'true';

            console.log('[dictation_kart] edit-dictation-v2 data:', { dictationId, langOriginal, langTranslation, title, level, coverUrl });

            if (window.DictationEditorModal && typeof window.DictationEditorModal.open === 'function') {
              console.log('[dictation_kart] calling DictationEditorModal.open');

              // Стратегия редактора: интернет ОБЯЗАТЕЛЕН.
              // 1. Нет интернета → показываем toast и НЕ открываем редактирование.
              // 2. Есть интернет → сравниваем updated_at сервера (/meta) с кешем.
              //    - версии совпали → открываем из кеша (source=cache)
              //    - версии разошлись (или кеша нет) → открываем с сервера (source=server)
              // 3. Если сервер недоступен → показываем toast и НЕ открываем редактор.
              var numericId = String(dictationId || '').trim().replace(/^dict_/, '');

              if (!navigator.onLine) {
                console.warn('[dictation_kart] Editor: offline — блокируем открытие');
                if (typeof window.DictationKart._showToast === 'function') {
                  window.DictationKart._showToast('Немає інтернету. Редагування недоступне без підключення.', { type: 'warning', durationMs: 4000 });
                }
                return;
              }

              var cacheResult = null;
              if (window.DictationKart && typeof window.DictationKart._loadSentencesFromCache === 'function') {
                try {
                  cacheResult = await window.DictationKart._loadSentencesFromCache(dictationId, langOriginal, langTranslation);
                } catch (e) {
                  cacheResult = null;
                }
              }

              var openEditor = function (result, source) {
                window.DictationEditorModal.open({
                  dictationId: dictationId,
                  originalLanguage: langOriginal,
                  translationLanguage: langTranslation,
                  title: title,
                  level: level,
                  coverUrl: coverUrl,
                  authorMaterialsUrl: authorMaterialsUrl,
                  grammarDescription: result ? result.grammar_description : null,
                  criticalErrorCount: result ? result.critical_error_count : null,
                  criticalErrorAuthorOverridden: result ? !!result.critical_error_author_overridden : false,
                  is_dialog: isDialog,
                  is_first_load: isFirstLoad,
                  sentences: (result && Array.isArray(result.sentences)) ? result.sentences : [],
                  audio_user_shared: result ? result.audio_user_shared : null,
                  audio_order: audioOrder,
                  updatedAt: result ? result.updated_at : null,
                  source: source,
                });
              };

              var serverMeta = null;
              try {
                var metaResp = await fetch('/api/dictation/' + encodeURIComponent(numericId) + '/meta', { method: 'GET', cache: 'no-store' });
                if (metaResp.ok) {
                  var metaJson = await metaResp.json();
                  if (metaJson && metaJson.success) {
                    serverMeta = String(metaJson.updated_at || '');
                  }
                }
              } catch (e) {
                console.warn('[dictation_kart] Editor: /meta request failed', e);
              }

              var hasCache = !!(cacheResult && Array.isArray(cacheResult.sentences) && cacheResult.sentences.length);
              var cachedUpdatedAt = cacheResult && cacheResult.updated_at ? String(cacheResult.updated_at) : '';

              if (hasCache && serverMeta && cachedUpdatedAt === serverMeta) {
                // Версии совпали → работаем из кеша
                console.log('[dictation_kart] Editor: cache version matches server, opening from cache');
                openEditor(cacheResult, 'cache');
                return;
              }

              // Версии разошлись (или кеша нет) → грузим полные данные с сервера
              try {
                var serverResult = await window.DictationKart._fetchSentencesFromServer(dictationId, langOriginal, langTranslation);
                console.log('[dictation_kart] Editor: opening from server (fresh)');
                openEditor(serverResult, 'server');
                return;
              } catch (err) {
                console.warn('[dictation_kart] Editor: server failed', err && err.message ? err.message : err);
                if (typeof window.DictationKart._showToast === 'function') {
                  window.DictationKart._showToast('Не вдалося завантажити дані з сервера. Перевірте підключення до інтернету.', { type: 'warning', durationMs: 4000 });
                }
                return;
              }
            } else {
              console.warn('[dictation_kart] DictationEditorModal not available!');
            }
          } catch (e) {
            console.warn('[dictation_kart] edit-dictation-v2 error', e);
          }
          return;
        }

        closeMenu();

        try {
          if (action === 'remove-from-desk' && typeof window.removeFromDesk === 'function') {
            const itemId = btn.getAttribute('data-desk-item-id');
            const dictationId = btn.getAttribute('data-dictation-id');
            if (itemId && dictationId) {
              await window.removeFromDesk(itemId, dictationId);
              return;
            }
          }
        } catch (e2) {
        }

        try {
          if (action === 'create-assignment' && typeof window.openCreateAssignmentModal === 'function') {
            const dictationId = btn.getAttribute('data-dictation-id');
            if (dictationId) window.openCreateAssignmentModal(dictationId);
            return;
          }
        } catch (e2) {
        }

        try {
          if (action === 'plan-tasks' && typeof window.openPlanTasksModal === 'function') {
            const dictationId = btn.getAttribute('data-dictation-id');
            if (dictationId) window.openPlanTasksModal(dictationId);
            return;
          }
        } catch (e2) {
        }

        try {
          if (action === 'show-in-book') {
            const dictationId = btn.getAttribute('data-dictation-id');
            if (dictationId && window.BookModal && typeof window.BookModal.showDictationInBook === 'function') {
              await window.BookModal.showDictationInBook(dictationId);
              return;
            }
          }
        } catch (e2) {
        }

        try {
          if (action === 'move-dictation') {
            const dictationId = btn.getAttribute('data-dictation-id');
            if (!dictationId) return;

            const langOriginal = btn.getAttribute('data-lang-original') || '';

            if (window.BookModal && typeof window.BookModal.openMoveDictation === 'function') {
              await window.BookModal.openMoveDictation(dictationId, langOriginal);
              return;
            }

            if (typeof window.openMoveDictationModal === 'function') {
              window.openMoveDictationModal(dictationId, langOriginal);
              return;
            }

            try {
              console.warn('[dictation_kart] move-dictation: no modal opener found');
            } catch (e0) {
            }
            return;
          }
        } catch (e2) {
        }

        try {
          if (action === 'toggle-memory-tracking') {
            const dictationId = btn.getAttribute('data-dictation-id');
            if (dictationId) {
              await this._toggleMemoryTracking(dictationId, cardEl);
            }
            return;
          }
        } catch (e2) {
        }

        try {
          if (action === 'prefetch-dictation-cache') {
            const dictationId = btn.getAttribute('data-dictation-id');
            const langOriginal = btn.getAttribute('data-lang-original');
            const coverUrl = btn.getAttribute('data-cover-url');
            const trRaw = btn.getAttribute('data-translation-langs');
            const translationLanguages = String(trRaw || '')
              .split(',')
              .map((x) => String(x || '').trim())
              .filter(Boolean);

            const card = btn && btn.closest ? btn.closest('.short-card') : null;
            try {
              if (card) card.classList.remove('short-card--cached');
            } catch (e0) {
            }

            try {
              await this.prefetchDictationToCache({
                dictationId,
                langOrig: langOriginal,
                translationLanguages,
                coverUrl,
              });
              try {
                if (card) card.classList.add('short-card--cached');
              } catch (e1) {
              }
              try {
                this._showToast('Скачано в кэш', { durationMs: 2200 });
              } catch (e3) {
              }
            } catch (err) {
              try {
                const msg = err && err.message ? String(err.message) : 'Не удалось скачать в кэш';
                this._showToast(msg, { durationMs: 3500 });
              } catch (e4) {
              }
            }
            return;
          }
        } catch (e2) {
        }

        try {
          if (action === 'delete-dictation') {
            const dictationId = btn.getAttribute('data-dictation-id');
            if (!dictationId) return;

            // Читаем обложку и название из data-атрибутов кнопки
            const coverUrl = btn.getAttribute('data-cover-url') || '';
            const dictationTitle = btn.getAttribute('data-title') || '';

            // Показываем подтверждение
            if (typeof window.DesktopConfirmModal !== 'undefined' && typeof window.DesktopConfirmModal.open === 'function') {
              await new Promise(function (resolveConfirm) {
                window.DesktopConfirmModal.open({
                  title: 'Видалити диктант',
                  message: 'Ви впевнені, що хочете видалити цей диктант? Цю дію неможливо скасувати.',
                  coverUrl: coverUrl,
                  dictationTitle: dictationTitle,
                  buttons: [
                    {
                      text: 'Видалити',
                      type: 'primary',
                      onClick: function () { resolveConfirm(true); }
                    }
                  ],
                  onClose: function () { resolveConfirm(false); }
                });
              });
            } else {
              // Fallback: просто confirm()
              var confirmed = confirm('Ви впевнені, що хочете видалити цей диктант?');
              if (!confirmed) return;
            }

            try {
              var token = (window.UM && window.UM.token) || localStorage.getItem('jwt_token');
              if (!token) {
                this._showToast('Помилка: немає токена авторизації', { durationMs: 3000 });
                return;
              }

              var deleteResp = await fetch('/api/dictations/' + encodeURIComponent(String(dictationId)), {
                method: 'DELETE',
                headers: {
                  'Authorization': 'Bearer ' + token
                }
              });

              // Логируем ответ сервера для диагностики
              var deleteResultText = await deleteResp.text();
              console.log('[dictation_kart] delete response:', deleteResp.status, deleteResultText);
              var deleteResult = null;
              try {
                deleteResult = JSON.parse(deleteResultText);
              } catch (e) {
                console.warn('[dictation_kart] delete response not JSON:', deleteResultText);
              }

              if (deleteResp.ok && deleteResult && deleteResult.success) {
                this._showToast('Диктант видалено', { durationMs: 2200 });

                // Очищаем кеш SW для этого диктанта
                try {
                  await this._swRequest('purgeDictation', { dictationId: dictationId });
                } catch (swErr) {
                  console.warn('[dictation_kart] purgeDictation error:', swErr);
                }

                // Удаляем карточку из DOM
                try {
                  var card = btn && btn.closest ? btn.closest('.short-card') : null;
                  if (card && card.parentNode) {
                    card.parentNode.removeChild(card);
                  }
                } catch (domErr) {
                  console.warn('[dictation_kart] remove card error:', domErr);
                }

                // Обновляем десктоп — удаляем диктант с десктопа
                try {
                  // Сначала очищаем IDB кэш desk_items, чтобы loadDeskItems не отрендерил старые данные
                  if (typeof window.idbRemove === 'function') {
                    window.idbRemove('desk_items', 'latest').catch(function () {});
                  }
                  if (window.Desktop && typeof window.Desktop.loadDeskItems === 'function') {
                    window.Desktop.loadDeskItems();
                  }
                } catch (deskErr) {
                  console.warn('[dictation_kart] loadDeskItems error:', deskErr);
                }

              } else {
                var errMsg = (deleteResult && deleteResult.error) ? deleteResult.error : 'Не вдалося видалити диктант';
                this._showToast(errMsg, { durationMs: 3000 });
              }
            } catch (fetchErr) {
              console.error('[dictation_kart] delete-dictation fetch error:', fetchErr);
              this._showToast('Помилка з\'єднання', { durationMs: 3000 });
            }
            return;
          }
        } catch (e2) {
        }

        try {
          console.log('[dictation_kart] menu action', action);
        } catch (e2) {
        }
      });
    });

    // Виджет рейтинга диктанта (звезда + 10 звёзд в попапе)
    this._bindRatingHandlers(cardEl);

  },

  /**
   * Форматирует средний балл диктанта из кэша points/points_max.
   * @param {number} points - сумма оценок
   * @param {number} pointsMax - сумма максимумов (голосов * 10)
   * @returns {string} строка с одним знаком после запятой (или '–')
   */
  _formatRating(points, pointsMax) {
    const p = Number(points) || 0;
    const m = Number(pointsMax) || 0;
    return m > 0 ? this._formatRatingValue(p * 10 / m) : '–';
  },

  /**
   * Форматирует значение рейтинга: целые числа без дробной части (10),
   * дробные — с одним знаком после запятой (8.8).
   * @param {number} value
   * @returns {string}
   */
  _formatRatingValue(value) {
    const v = Number(value) || 0;
    return Number.isInteger(v) ? String(v) : v.toFixed(1);
  },

  /**
   * Обновляет бейдж рейтинга на карточке из ответа сервера.
   * @param {HTMLElement} badge - элемент .card-rating-badge
   * @param {object} data - {rating, user_points, points, points_max}
   */
  _updateRatingBadge(badge, data) {
    if (!badge) return;
    const rating = Number(data && data.rating) || 0;
    const userPoints = (data && data.user_points !== null && data.user_points !== undefined)
      ? Number(data.user_points)
      : null;
    const scoreEl = badge.querySelector('.card-rating-score');
    if (scoreEl) scoreEl.textContent = rating > 0 ? this._formatRatingValue(rating) : '–';
    badge.style.display = 'inline-flex';
    if (userPoints && userPoints > 0) {
      badge.classList.add('card-rating-badge--voted');
      badge.setAttribute('title', 'Ваша оценка: ' + userPoints);
    } else {
      badge.classList.remove('card-rating-badge--voted');
      badge.setAttribute('title', 'Оценить');
    }
  },

  /**
   * Заполняет звёзды в попапе: выбранная и все слева — закрашенные.
   * @param {HTMLElement} popup - элемент .card-rating-popup
   * @param {number} value - выбранное значение (0 = сброс)
   */
  _fillRatingStars(popup, value) {
    if (!popup) return;
    const stars = popup.querySelectorAll('.card-rating-star');
    stars.forEach((star) => {
      const v = Number(star.getAttribute('data-rating-value')) || 0;
      const active = value > 0 && v <= value;
      star.classList.toggle('card-rating-star--filled', active);
      star.textContent = active ? '★' : '☆';
    });
    const hint = popup.querySelector('.card-rating-popup__hint');
    if (hint) hint.textContent = value > 0 ? String(value) + ' / 10' : '';
  },

  /**
   * Закрывает все открытые попапы рейтинга.
   * @param {HTMLElement} [exceptPopup] - попап, который не нужно закрывать
   */
  _closeAllRatingPopups(exceptPopup) {
    document.querySelectorAll('.card-rating-popup').forEach((p) => {
      if (p !== exceptPopup && p.style.display !== 'none') {
        p.style.display = 'none';
      }
    });
  },

  /**
   * Собирает обработчики виджета рейтинга на карточке.
   * Вызывается из _bindHandlers.
   * @param {HTMLElement} cardEl - корневой элемент карточки
   */
  _bindRatingHandlers(cardEl) {
    if (!cardEl || cardEl.__ratingBound) return;
    const badge = cardEl.querySelector('.card-rating-badge');
    const popup = cardEl.querySelector('.card-rating-popup');
    if (!badge || !popup) return;
    cardEl.__ratingBound = true;

    const dictationId = Number(cardEl.getAttribute('data-dictation-id')) || Number(badge.getAttribute('data-dictation-id')) || 0;

    badge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const isOpen = popup.style.display !== 'none';
      this._closeAllRatingPopups(popup);
      if (isOpen) {
        popup.style.display = 'none';
        return;
      }
      this._openRatingPopup(cardEl, popup, dictationId);
    });

    // Hover — временно подсвечиваем звёзды слева.
    popup.addEventListener('mouseover', (e) => {
      const star = e.target.closest ? e.target.closest('.card-rating-star') : null;
      if (star) {
        const v = Number(star.getAttribute('data-rating-value')) || 0;
        this._fillRatingStars(popup, v);
      }
    });
    popup.addEventListener('mouseleave', () => {
      const current = Number(popup.getAttribute('data-current-value')) || 0;
      this._fillRatingStars(popup, current);
    });

    // Клик по звезде — отправляем голос.
    popup.addEventListener('click', (e) => {
      const star = e.target.closest ? e.target.closest('.card-rating-star') : null;
      if (!star) return;
      e.preventDefault();
      e.stopPropagation();
      const value = Number(star.getAttribute('data-rating-value')) || 0;
      this._submitRating(cardEl, badge, popup, dictationId, value);
    });
  },

  /**
   * Открывает попап рейтинга и подтягивает актуальный рейтинг с сервера.
   * @param {HTMLElement} cardEl
   * @param {HTMLElement} popup
   * @param {number} dictationId
   */
  async _openRatingPopup(cardEl, popup, dictationId) {
    if (!popup || !Number.isFinite(dictationId) || dictationId <= 0) return;

    // Предварительно показываем текущее значение из data-атрибутов бейджа.
    const badge = cardEl.querySelector('.card-rating-badge');
    const current = badge ? (Number(badge.getAttribute('data-user-points')) || 0) : 0;
    this._fillRatingStars(popup, current);

    const token = (() => { try { return localStorage.getItem('jwt_token'); } catch (e) { return null; } })();
    if (!token) {
      popup.style.display = 'flex';
      const hint = popup.querySelector('.card-rating-popup__hint');
      if (hint) hint.textContent = 'Войдите, чтобы оценить';
      return;
    }

    try {
      const resp = await fetch('/api/dictation/' + dictationId + '/rating', {
        method: 'GET',
        headers: { 'Authorization': 'Bearer ' + token },
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.success) {
          popup.setAttribute('data-current-value', String(data.user_points || 0));
          this._fillRatingStars(popup, Number(data.user_points) || 0);
          if (badge) {
            badge.setAttribute('data-user-points', String(data.user_points || 0));
            this._updateRatingBadge(badge, data);
          }
        }
      }
    } catch (e) {
      // Офлайн — остаёмся на локальном состоянии.
    }
    popup.style.display = 'flex';
  },

  /**
   * Отправляет голос на сервер и обновляет бейдж/звёзды.
   * @param {HTMLElement} cardEl
   * @param {HTMLElement} badge
   * @param {HTMLElement} popup
   * @param {number} dictationId
   * @param {number} value
   */
  async _submitRating(cardEl, badge, popup, dictationId, value) {
    if (!Number.isFinite(value) || value < 1 || value > 10) return;
    const token = (() => { try { return localStorage.getItem('jwt_token'); } catch (e) { return null; } })();
    if (!token) {
      this._showToast('Войдите, чтобы оценить', { durationMs: 3000 });
      return;
    }

    // Оптимистичное обновление UI.
    popup.setAttribute('data-current-value', String(value));
    this._fillRatingStars(popup, value);

    try {
      const resp = await fetch('/api/dictation/' + dictationId + '/rating', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ points: value }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.success) {
          if (badge) {
            badge.setAttribute('data-user-points', String(data.user_points || 0));
            badge.setAttribute('data-points', String(data.points || 0));
            badge.setAttribute('data-points-max', String(data.points_max || 0));
            this._updateRatingBadge(badge, data);
          }
          popup.setAttribute('data-current-value', String(data.user_points || 0));
          this._fillRatingStars(popup, Number(data.user_points) || 0);
          this._showToast('Спасибо за оценку!', { durationMs: 2000 });
        } else {
          this._showToast((data && data.error) || 'Ошибка сохранения оценки', { durationMs: 3000 });
        }
      } else {
        let msg = 'Ошибка сохранения оценки';
        try {
          const errData = await resp.json();
          if (errData && errData.error) msg = errData.error;
        } catch (e) {}
        this._showToast(msg, { durationMs: 3000 });
      }
    } catch (e) {
      this._showToast('Ошибка соединения', { durationMs: 3000 });
    }
  },

  /**
   * Определяет, может ли текущий пользователь редактировать диктант.
   * Редактировать можно только СВОИ диктанты (владелец) либо любые — если админ.
   * Данные берутся из оперативной памяти (window.UM.userData), без запросов к серверу.
   * @param {number|string|null|undefined} ownerId - owner_id диктанта
   * @returns {boolean}
   */
  _canEditDictation(ownerId) {
    try {
      const ud = (window.UM && window.UM.userData) || null;
      if (!ud) return false;

      const isAdmin = String(ud.role_code || '').toLowerCase() === 'admin';
      if (isAdmin) return true;

      const currentUserId = (ud.id === null || ud.id === undefined) ? null : Number(ud.id);
      if (currentUserId === null || !isFinite(currentUserId)) return false;

      const oid = (ownerId === null || ownerId === undefined || ownerId === '') ? null : Number(ownerId);
      if (oid === null || !isFinite(oid)) return false;

      return currentUserId === oid;
    } catch (e) {
      return false;
    }
  },

  buildMenuItems(context, opts = {}) {
    const canEdit = this._canEditDictation(opts.ownerId);
    const editItem = { action: 'edit-dictation-v2', icon: 'sparkles', labelKey: 'private_library.dictation_card_actions.editor', labelFallback: 'Редактор' };

    if (context === 'desk') {
      const items = [
        { action: 'create-assignment', icon: 'clipboard-list', labelKey: 'private_library.dictation_card_actions.create_assignment_new', labelFallback: 'Все упражнения' },
        { action: 'plan-tasks', icon: 'calendar-plus', labelKey: 'private_library.dictation_card_actions.plan', labelFallback: 'Запланировать' },
        { action: 'toggle-memory-tracking', icon: 'circle-pause', labelKey: null, labelFallback: 'Призупинити контроль' },
        { action: 'prefetch-dictation-cache', icon: 'download', labelKey: 'private_library.dictation_card_actions.cache', labelFallback: 'Скачать в кэш' },
      ];
      if (canEdit) items.push(editItem);
      items.push(
        { action: 'show-in-book', icon: 'book-marked', labelKey: 'private_library.dictation_card_actions.show_in_book', labelFallback: 'Показать в книге' },
        { action: 'remove-from-desk', icon: 'arrow-big-down-dash', labelKey: 'private_library.dictation_card_actions.remove_from_desk', labelFallback: 'Убрать со стола' },
      );
      return items;
    }

    const items = [];
    if (canEdit) items.push(editItem);
    items.push(
      { action: 'create-assignment', icon: 'clipboard-list', labelKey: 'private_library.dictation_card_actions.create_assignment', labelFallback: 'Все упражнения' },
      { action: 'plan-tasks', icon: 'calendar-plus', labelKey: 'private_library.dictation_card_actions.plan', labelFallback: 'Запланировать' },
      { action: 'toggle-memory-tracking', icon: 'circle-pause', labelKey: null, labelFallback: 'Призупинити контроль' },
      { action: 'move-dictation', icon: 'folder-symlink', labelKey: 'private_library.dictation_card_actions.move', labelFallback: 'Переместить' },
      { action: 'delete-dictation', icon: 'trash-2', labelKey: 'private_library.dictation_card_actions.delete', labelFallback: 'Удалить', danger: true },
    );
    return items;
  },

  renderMenuHtml({ context, dictationId, deskItemId, editUrl, editV2Url, langOriginal, coverUrl, availableTranslations, title, level, langTranslation, isDialog, audioOrder, isFirstLoad, authorMaterialsUrl, ownerId }) {
    const items = this.buildMenuItems(context, { ownerId });

    const t = (key, fallback) => {
      try {
        if (typeof window.libT === 'function') return window.escapeHtml(window.libT(key, null, fallback));
      } catch (e) {
      }
      try {
        return window.escapeHtml(fallback);
      } catch (e2) {
        return String(fallback);
      }
    };

    return `
      <div class="dropdown-menu-wrapper short-actions-menu-wrapper">
        <button class="short-action-btn short-action-btn--kebab" data-action="toggle-card-actions" title="${t('private_library.dictation_card_actions.title', 'Действия')}" aria-label="${t('private_library.dictation_card_actions.title', 'Действия')}">
          <i data-lucide="more-vertical"></i>
        </button>
        <div class="dropdown-menu short-card-actions-menu" style="display: none;">
          ${items
            .map((it) => {
              const cls = it.danger ? 'dropdown-menu-item dropdown-menu-item-danger' : 'dropdown-menu-item';
              const attrs = [];
              attrs.push(`class="${cls}"`);
              attrs.push(`data-action="${it.action}"`);

              if (it.action === 'edit-dictation') {
                attrs.push(`type="button"`);
                attrs.push(`data-edit-url="${window.escapeHtml(String(editUrl || ''))}"`);
              } else if (it.action === 'edit-dictation-v2') {
                attrs.push(`type="button"`);
                attrs.push(`data-dictation-id="${window.escapeHtml(String(dictationId || ''))}"`);
                attrs.push(`data-lang-original="${window.escapeHtml(String(langOriginal || ''))}"`);
                attrs.push(`data-lang-translation="${window.escapeHtml(String(langTranslation || ''))}"`);
                attrs.push(`data-title="${window.escapeHtml(String(title || ''))}"`);
                attrs.push(`data-level="${window.escapeHtml(String(level || ''))}"`);
                attrs.push(`data-cover-url="${window.escapeHtml(String(coverUrl || ''))}"`);
                attrs.push(`data-is-dialog="${isDialog ? 'true' : 'false'}"`);
                attrs.push(`data-audio-order="${window.escapeHtml(String(audioOrder || ''))}"`);
                attrs.push(`data-is-first-load="${isFirstLoad ? 'true' : 'false'}"`);
                attrs.push(`data-author-materials-url="${window.escapeHtml(String(authorMaterialsUrl || ''))}"`);
              } else if (it.action === 'remove-from-desk') {
                attrs.push(`data-desk-item-id="${window.escapeHtml(String(deskItemId || ''))}"`);
                attrs.push(`data-dictation-id="${window.escapeHtml(String(dictationId || ''))}"`);
              } else if (it.action === 'move-dictation') {
                attrs.push(`data-dictation-id="${window.escapeHtml(String(dictationId || ''))}"`);
                attrs.push(`data-lang-original="${window.escapeHtml(String(langOriginal || ''))}"`);
              } else if (it.action === 'prefetch-dictation-cache') {
                attrs.push(`type="button"`);
                attrs.push(`data-dictation-id="${window.escapeHtml(String(dictationId || ''))}"`);
                attrs.push(`data-lang-original="${window.escapeHtml(String(langOriginal || ''))}"`);
                attrs.push(`data-cover-url="${window.escapeHtml(String(coverUrl || ''))}"`);
                attrs.push(`data-translation-langs="${window.escapeHtml(String((availableTranslations || []).join(','))) }"`);
              } else if (it.action === 'delete-dictation') {
                attrs.push(`data-dictation-id="${window.escapeHtml(String(dictationId || ''))}"`);
                attrs.push(`data-cover-url="${window.escapeHtml(String(coverUrl || ''))}"`);
                attrs.push(`data-title="${window.escapeHtml(String(title || ''))}"`);
              } else {
                attrs.push(`data-dictation-id="${window.escapeHtml(String(dictationId || ''))}"`);
              }

              return `
                <button ${attrs.join(' ')}>
                  <i data-lucide="${it.icon}"></i>
                  <span>${t(it.labelKey, it.labelFallback)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  },

  renderDeskCard(item) {
    const dictationId = item.dictation_id;
    const dictationIdFormatted = `dict_${dictationId}`;

    const langOriginal = item.language_original || item.language_code || 'en';
    const nativeLang = _getUserNativeLang();

    const availableTranslations = Array.isArray(item.translation_languages)
      ? item.translation_languages.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
      : [];

    const preferredTrLang = nativeLang && availableTranslations.includes(nativeLang)
      ? nativeLang
      : (availableTranslations.length ? availableTranslations[0] : '');
    const langTranslation = preferredTrLang || item.language_translation || nativeLang || langOriginal || 'en';
    const openUrl = `/dictation/${dictationIdFormatted}/${langOriginal}/${langTranslation}`;
    const editUrl = `/dictation_editor/${dictationIdFormatted}/${langOriginal}/${langTranslation}`;
    const editV2Url = `/editor_v2/${dictationIdFormatted}/${langOriginal}/${langTranslation}`;

    const coverUrl = window.maybeCacheBustDictationCover ? window.maybeCacheBustDictationCover(item.cover_url) : (item.cover_url || '');

    const sentencesCount = typeof item.sentences_count === 'number' ? item.sentences_count : (parseInt(item.sentences_count, 10) || 0);
    const langPair = `${langOriginal}`;

    const coverSrc = coverUrl || '/static/data/covers/cover_en.webp';
    const coverLoading = 'lazy';

    const points = Number(item.points) || 0;
    const pointsMax = Number(item.points_max) || 0;
    const ratingScoreText = pointsMax > 0 ? this._formatRatingValue(points * 10 / pointsMax) : '–';

    const menu = this.renderMenuHtml({
      context: 'desk',
      dictationId,
      deskItemId: item.id,
      editUrl,
      editV2Url,
      langOriginal,
      coverUrl,
      availableTranslations,
      title: item.title,
      level: item.level,
      langTranslation,
      isDialog: item.is_dialog,
      audioOrder: item.audio_order,
      isFirstLoad: item.is_first_load,
      authorMaterialsUrl: item.author_materials_url,
      ownerId: item.owner_id,
    });

    return `
      <div class="short-card dictation-kart desk-card" data-dictation-id="${dictationId}" data-desk-item-id="${item.id}" data-lang-original="${langOriginal}" data-available-translations="${window.escapeHtml(JSON.stringify(availableTranslations))}" data-author-materials-url="${window.escapeHtml(String(item.author_materials_url || ''))}" data-cover-url="${window.escapeHtml(String(coverUrl || ''))}">
        <div class="short-thumb" data-href="${openUrl}" role="link" tabindex="0">
          <img src="${coverSrc}" data-cover-url="${coverUrl || ''}" alt="" class="short-cover" loading="${coverLoading}" decoding="async" draggable="false" onerror="this.onerror=null;this.src='/static/data/covers/cover_en.webp'">
          <div class="card-progress-stats">
            <span class="card-medal-badge" data-dictation-id="${dictationId}" style="display:none;">
              <i data-lucide="medal" style="width:14px;height:14px;"></i>
              <span class="card-medal-count">0</span>
            </span>
          </div>
          <button type="button" class="card-rating-badge" data-action="rating-toggle" data-dictation-id="${dictationId}" data-points="${points}" data-points-max="${pointsMax}" title="Оценить" aria-label="Оценить">
            <i data-lucide="star" style="width:13px;height:13px;"></i>
            <span class="card-rating-score">${ratingScoreText}</span>
          </button>
          <div class="card-rating-popup" data-dictation-id="${dictationId}" style="display:none;">
            <div class="card-rating-popup__stars">
              <button type="button" class="card-rating-star" data-rating-value="1" title="1">☆</button>
              <button type="button" class="card-rating-star" data-rating-value="2" title="2">☆</button>
              <button type="button" class="card-rating-star" data-rating-value="3" title="3">☆</button>
              <button type="button" class="card-rating-star" data-rating-value="4" title="4">☆</button>
              <button type="button" class="card-rating-star" data-rating-value="5" title="5">☆</button>
              <button type="button" class="card-rating-star" data-rating-value="6" title="6">☆</button>
              <button type="button" class="card-rating-star" data-rating-value="7" title="7">☆</button>
              <button type="button" class="card-rating-star" data-rating-value="8" title="8">☆</button>
              <button type="button" class="card-rating-star" data-rating-value="9" title="9">☆</button>
              <button type="button" class="card-rating-star" data-rating-value="10" title="10">☆</button>
            </div>
            <div class="card-rating-popup__hint"></div>
          </div>
        </div>
        <h3 class="short-title" title="${window.escapeHtml(item.title || 'Без названия')}">${item.title || 'Без названия'}</h3>

        <div class="short-meta short-meta--row">
          <div class="short-meta-left">
            <span class="short-lang-flags">${langPair}</span>
            <span class="short-level">${item.level || '—'}</span>
          </div>
          <div class="short-meta-right">
            <div class="short-dikt-block">
              <span class="short-dikt-number">${dictationIdFormatted}</span>
            </div>
            <div class="short-sentences-count" title="Количество предложений">
              <i data-lucide="layers"></i><span>${sentencesCount}</span>
            </div>
          </div>
        </div>

        <div class="short-stats" data-dictation-id="${dictationId}">
          <div class="stats-placeholder"></div>
        </div>

        <div class="short-memory-curve" data-slot="memoryCurve" style="display:none;"></div>

        <div class="short-footer">
          ${menu}
        </div>
      </div>
    `;
  },

  renderBookCard(item) {
    const d = item;
    const coverUrl = d.cover_url || '/static/data/covers/cover_en.webp';

    const langOriginal = d.language_original || d.language_code || 'en';
    const nativeLang = _getUserNativeLang();

    const availableTranslations = Array.isArray(d.translation_languages)
      ? d.translation_languages.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
      : [];

    const preferredNative = nativeLang && availableTranslations.includes(nativeLang) ? nativeLang : '';
    const langTranslation = preferredNative || d.language_translation || nativeLang || d.language_code || 'en';

    const dictationId = d.dictation_id || `dict_${d.id}`;
    const dbId = d.db_id || d.id;

    const editUrl = `/dictation_editor/${dictationId}/${langOriginal}/${langTranslation}`;
    const editV2Url = `/editor_v2/${dictationId}/${langOriginal}/${langTranslation}`;

    const isOnDesk = window.isDictationOnDesk ? window.isDictationOnDesk(dbId) : false;

    const langPair = `${langOriginal}`;
    const sentencesCount = typeof d.sentences_count === 'number' ? d.sentences_count : (parseInt(d.sentences_count, 10) || 0);

    const menu = this.renderMenuHtml({
      context: 'book',
      dictationId: dbId,
      deskItemId: null,
      editUrl,
      editV2Url,
      langOriginal,
      coverUrl,
      availableTranslations,
      title: d.title,
      level: d.level,
      langTranslation,
      isDialog: d.is_dialog,
      audioOrder: d.audio_order,
      isFirstLoad: d.is_first_load,
      authorMaterialsUrl: d.author_materials_url,
      ownerId: d.owner_id,
    });

    return `
      <div class="short-card dictation-kart dictation-kart--book-row ${isOnDesk ? 'short-card--on-desk' : 'short-card--off-desk'}" data-dictation-id="${dbId}" data-action="toggle-desk" data-edit-url="${editUrl}" data-lang-original="${langOriginal}" data-available-translations="${window.escapeHtml(JSON.stringify(availableTranslations))}" data-author-materials-url="${window.escapeHtml(String(d.author_materials_url || ''))}" data-cover-url="${window.escapeHtml(String(coverUrl || ''))}">
        <div class="dictation-kart-book-row__main">
          <div class="short-thumb">
            <img src="${coverUrl}" alt="${d.title || 'Обложка диктанта'}" loading="lazy" onerror="this.src='/static/data/covers/cover_en.webp'">
          </div>
          <div class="dictation-kart-book-row__content">
            <div class="dictation-kart-book-row__text">
              <h3 class="short-title">${d.title || 'Без названия'}</h3>
              <div class="dictation-kart-book-row__meta">
                <span class="short-lang-flags">${langPair}</span>
                <span class="short-level">${d.level || '—'}</span>
              </div>
              <div class="short-memory-curve" data-slot="memoryCurve" style="display:none;"></div>
            </div>
            <div class="dictation-kart-book-row__side">
              <div class="dictation-kart-book-row__side-top">
                <div class="short-dikt-block">
                  <span class="short-dikt-number">${dictationId}</span>
                </div>
                <div class="short-sentences-count" title="Количество предложений">
                  <i data-lucide="layers"></i><span>${sentencesCount}</span>
                </div>
              </div>
              <div class="dictation-kart-book-row__side-bottom">
                <button class="short-action-btn short-action-btn--kebab short-desk-toggle-btn" data-action="toggle-desk-explicit" data-dictation-id="${dbId}" title="" aria-label="">
                  <i data-lucide="${isOnDesk ? 'arrow-big-down-dash' : 'arrow-big-up-dash'}"></i>
                </button>
                ${menu}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  },

  render(item, opts = {}) {
    const context = opts && opts.context ? String(opts.context) : 'book';
    if (context === 'desk') {
      if (item && (item.item_type === 'book' || item.book_id != null)) return this.renderBookDeskCard(item);
      return this.renderDeskCard(item);
    }
    return this.renderBookCard(item);
  },

  createDeskCardElement(item) {
    const tpl = document.getElementById('dictationKartDeskTemplate');
    if (!tpl || !tpl.content || !tpl.content.firstElementChild) {
      const el = this._createElementFromHtml(this.renderDeskCard(item));
      this._bindHandlers(el);
      this._renderLucide(el);
      return el;
    }

    const node = tpl.content.firstElementChild.cloneNode(true);

    const dictationId = item.dictation_id;
    const dictationIdFormatted = `dict_${dictationId}`;

    const langOriginal = item.language_original || item.language_code || 'en';
    const nativeLang = _getUserNativeLang();

    const availableTranslations = Array.isArray(item.translation_languages)
      ? item.translation_languages.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
      : [];

    const preferredTrLang = nativeLang && availableTranslations.includes(nativeLang)
      ? nativeLang
      : (availableTranslations.length ? availableTranslations[0] : '');
    const langTranslation = preferredTrLang || item.language_translation || nativeLang || langOriginal || 'en';
    const openUrl = `/dictation/${dictationIdFormatted}/${langOriginal}/${langTranslation}`;
    const editUrl = `/dictation_editor/${dictationIdFormatted}/${langOriginal}/${langTranslation}`;
    const editV2Url = `/editor_v2/${dictationIdFormatted}/${langOriginal}/${langTranslation}`;

    const coverUrl = window.maybeCacheBustDictationCover
      ? window.maybeCacheBustDictationCover(item.cover_url)
      : (item.cover_url || '');
    const coverSrc = coverUrl || '/static/data/covers/cover_en.webp';

    const sentencesCount = typeof item.sentences_count === 'number'
      ? item.sentences_count
      : (parseInt(item.sentences_count, 10) || 0);

    node.setAttribute('data-dictation-id', String(dictationId || ''));
    node.setAttribute('data-desk-item-id', String(item.id || ''));
    node.setAttribute('data-lang-original', String(langOriginal || ''));
    node.setAttribute('data-available-translations', String(JSON.stringify(availableTranslations)));
    node.setAttribute('data-author-materials-url', String(item.author_materials_url || ''));
    node.setAttribute('data-cover-url', String(coverUrl || ''));

    const thumb = node.querySelector('.short-thumb');
    if (thumb) {
      thumb.setAttribute('data-href', openUrl);
    }

    const img = node.querySelector('img.short-cover');
    if (img) {
      img.src = coverSrc;
      img.setAttribute('data-cover-url', String(coverUrl || ''));
    }

    const titleSlot = node.querySelector('[data-slot="title"]');
    if (titleSlot) {
      titleSlot.textContent = item.title || 'Без названия';
      titleSlot.setAttribute('title', item.title || 'Без названия');
    }

    const langPairSlot = node.querySelector('[data-slot="langPair"]');
    if (langPairSlot) langPairSlot.textContent = `${langOriginal}`;

    const levelSlot = node.querySelector('[data-slot="level"]');
    if (levelSlot) levelSlot.textContent = item.level || '—';

    const sentencesSlot = node.querySelector('[data-slot="sentencesCount"]');
    if (sentencesSlot) sentencesSlot.textContent = String(sentencesCount);

    const diktNumSlot = node.querySelector('[data-slot="dictationIdFormatted"]');
    if (diktNumSlot) diktNumSlot.textContent = dictationIdFormatted;

    const stats = node.querySelector('.short-stats');
    if (stats) stats.setAttribute('data-dictation-id', String(dictationId || ''));

    // Устанавливаем dictation-id на медальку в правом верхнем углу
    const medalBadge = node.querySelector('.card-medal-badge');
    if (medalBadge) {
      medalBadge.setAttribute('data-dictation-id', String(dictationId || ''));
    }

    // Рейтинг диктанта (звезда + балл) в правом верхнем углу карточки
    const ratingBadge = node.querySelector('.card-rating-badge');
    if (ratingBadge) {
      ratingBadge.setAttribute('data-dictation-id', String(dictationId || ''));
      const points = Number(item.points) || 0;
      const pointsMax = Number(item.points_max) || 0;
      ratingBadge.setAttribute('data-points', String(points));
      ratingBadge.setAttribute('data-points-max', String(pointsMax));
      const scoreEl = ratingBadge.querySelector('.card-rating-score');
      if (scoreEl) scoreEl.textContent = pointsMax > 0 ? this._formatRatingValue(points * 10 / pointsMax) : '–';
      ratingBadge.style.display = 'inline-flex';
    }
    const ratingPopup = node.querySelector('.card-rating-popup');
    if (ratingPopup) {
      ratingPopup.setAttribute('data-dictation-id', String(dictationId || ''));
    }

    const menuSlot = node.querySelector('[data-slot="menu"]');
    if (menuSlot) {
      menuSlot.innerHTML = this.renderMenuHtml({
        context: 'desk',
        dictationId,
        deskItemId: item.id,
        editUrl,
        editV2Url,
        langOriginal,
        coverUrl,
        availableTranslations,
        title: item.title,
        level: item.level,
        langTranslation,
        isDialog: item.is_dialog,
        audioOrder: item.audio_order,
        isFirstLoad: item.is_first_load,
        authorMaterialsUrl: item.author_materials_url,
        ownerId: item.owner_id,
      });
    }

    this._bindHandlers(node);
    this._renderLucide(node);
    return node;
  },

  renderBookDeskCard(item) {
    const bookId = item.book_id;
    const langOriginal = item.language_code || 'en';
    const coverUrl = item.cover_url || '/static/data/covers/cover_en.webp';
    const title = item.title || 'Без названия';

    return `
      <div class="short-card dictation-kart desk-card desk-card--book" data-book-id="${bookId}" data-desk-item-id="${item.id}" data-lang-original="${_escapeHtml(String(langOriginal))}">
        <div class="short-thumb" role="link" tabindex="0" title="${_escapeHtml(title)}">
          <img src="${_escapeHtml(coverUrl)}" alt="${_escapeHtml(title)}" class="short-cover" loading="lazy" decoding="async" draggable="false" onerror="this.onerror=null;this.src='/static/data/covers/cover_en.webp'">
        </div>
        <h3 class="short-title" title="${_escapeHtml(title)}">${_escapeHtml(title)}</h3>
        <div class="short-meta short-meta--row">
          <div class="short-meta-left">
            <span class="short-lang-flags">${_escapeHtml(String(langOriginal))}</span>
          </div>
          <div class="short-meta-right">
            <div class="short-dikt-block">
              <span class="short-dikt-number">${bookId}</span>
            </div>
          </div>
        </div>
        <div class="short-footer">
          <div class="dropdown-menu-wrapper short-actions-menu-wrapper">
            <button class="short-action-btn short-action-btn--kebab" data-action="toggle-book-desk-actions" title="Действия" aria-label="Действия">
              <i data-lucide="more-vertical"></i>
            </button>
            <div class="dropdown-menu short-card-actions-menu" style="display:none;">
              <button class="dropdown-menu-item" data-action="remove-book-from-desk" data-book-id="${bookId}" data-desk-item-id="${item.id}">
                <i data-lucide="arrow-big-down-dash"></i>
                <span>Убрать со стола</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  },

  createBookDeskCardElement(item) {
    const el = this._createElementFromHtml(this.renderBookDeskCard(item));
    if (!el) return null;

    const bookId = Number(el.getAttribute('data-book-id'));

    const thumb = el.querySelector('.short-thumb');
    if (thumb) {
      const openBook = () => {
        try {
          if (Number.isFinite(bookId) && bookId > 0 && window.BookModal && typeof window.BookModal.openBook === 'function') {
            window.BookModal.openBook(bookId, false);
          }
        } catch (e) {
        }
      };
      thumb.addEventListener('click', (e) => {
        try {
          e.preventDefault();
          e.stopPropagation();
          openBook();
        } catch (e2) {
        }
      });
      thumb.addEventListener('keydown', (e) => {
        if (!e || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        openBook();
      });
    }

    const kebab = el.querySelector('[data-action="toggle-book-desk-actions"]');
    const menu = el.querySelector('.short-card-actions-menu');
    if (kebab && menu) {
      kebab.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const isOpen = menu.classList.contains('show');
        try {
          document.querySelectorAll('.short-card-actions-menu.show').forEach((m) => {
            if (m !== menu) {
              m.classList.remove('show');
              m.style.display = 'none';
            }
          });
        } catch (e2) {
        }
        if (isOpen) {
          menu.classList.remove('show');
          menu.style.display = 'none';
        } else {
          menu.classList.add('show');
          menu.style.display = 'block';
          this._renderLucide(menu);
        }
      });

      document.addEventListener('click', (e) => {
        try {
          if (menu.contains(e.target) || kebab.contains(e.target)) return;
        } catch (e2) {
        }
        menu.classList.remove('show');
        menu.style.display = 'none';
      });

      menu.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const action = btn.getAttribute('data-action');
          if (action === 'remove-book-from-desk') {
            menu.classList.remove('show');
            menu.style.display = 'none';
            const bid = btn.getAttribute('data-book-id');
            if (bid) {
              try {
                await this.removeBookFromDesk(bid);
              } catch (err) {
              }
            }
          }
        });
      });
    }

    this._renderLucide(el);
    return el;
  },

  createBookCardElement(item) {
    const tpl = document.getElementById('dictationKartBookTemplate');
    if (!tpl || !tpl.content || !tpl.content.firstElementChild) {
      const el = this._createElementFromHtml(this.renderBookCard(item));
      this._bindHandlers(el);
      this._renderLucide(el);
      return el;
    }

    const node = tpl.content.firstElementChild.cloneNode(true);

    const d = item;
    const coverUrl = d.cover_url || '';
    const coverSrc = coverUrl || '/static/data/covers/cover_en.webp';

    const langOriginal = d.language_original || d.language_code || 'en';
    const nativeLang = _getUserNativeLang();

    const availableTranslations = Array.isArray(d.translation_languages)
      ? d.translation_languages.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
      : [];

    const preferredNative = nativeLang && availableTranslations.includes(nativeLang) ? nativeLang : '';
    const langTranslation = preferredNative || d.language_translation || nativeLang || d.language_code || 'en';

    const dictationId = d.dictation_id || `dict_${d.id}`;
    const dbId = d.db_id || d.id;
    const editUrl = `/dictation_editor/${dictationId}/${langOriginal}/${langTranslation}`;
    const editV2Url = `/editor_v2/${dictationId}/${langOriginal}/${langTranslation}`;

    const isOnDesk = window.isDictationOnDesk ? window.isDictationOnDesk(dbId) : false;
    const sentencesCount = typeof d.sentences_count === 'number' ? d.sentences_count : (parseInt(d.sentences_count, 10) || 0);

    node.setAttribute('data-dictation-id', String(dbId || ''));
    node.setAttribute('data-edit-url', editUrl);
    node.setAttribute('data-lang-original', String(langOriginal || ''));
    node.setAttribute('data-available-translations', String(JSON.stringify(availableTranslations)));
    node.setAttribute('data-author-materials-url', String(d.author_materials_url || ''));
    node.setAttribute('data-cover-url', String(coverUrl || ''));

    const img = node.querySelector('.short-thumb img');
    if (img) {
      img.src = coverSrc;
      img.alt = d.title || 'Обложка диктанта';
    }

    const titleSlot = node.querySelector('[data-slot="title"]');
    if (titleSlot) titleSlot.textContent = d.title || 'Без названия';

    const langPairSlot = node.querySelector('[data-slot="langPair"]');
    if (langPairSlot) langPairSlot.textContent = `${langOriginal}`;

    const levelSlot = node.querySelector('[data-slot="level"]');
    if (levelSlot) levelSlot.textContent = d.level || '—';

    const sentencesSlot = node.querySelector('[data-slot="sentencesCount"]');
    if (sentencesSlot) sentencesSlot.textContent = String(sentencesCount);

    const diktNumSlot = node.querySelector('[data-slot="dictationId"]');
    if (diktNumSlot) diktNumSlot.textContent = String(dictationId || '');

    const toggleBtn = node.querySelector('[data-action="toggle-desk-explicit"]');
    if (toggleBtn) {
      toggleBtn.setAttribute('data-dictation-id', String(dbId || ''));
      const icon = toggleBtn.querySelector('i[data-lucide]');
      if (icon) icon.setAttribute('data-lucide', isOnDesk ? 'arrow-big-down-dash' : 'arrow-big-up-dash');
    }

    try {
      if (isOnDesk) {
        node.classList.add('short-card--on-desk');
        node.classList.remove('short-card--off-desk');
      } else {
        node.classList.add('short-card--off-desk');
        node.classList.remove('short-card--on-desk');
      }
    } catch (e) {
    }

    const menuSlot = node.querySelector('[data-slot="menu"]');
    if (menuSlot) {
      menuSlot.innerHTML = this.renderMenuHtml({
        context: 'book',
        dictationId: dbId,
        deskItemId: null,
        editUrl,
        editV2Url,
        langOriginal,
        coverUrl,
        availableTranslations,
        title: d.title,
        level: d.level,
        langTranslation,
        isDialog: d.is_dialog,
        audioOrder: d.audio_order,
        isFirstLoad: d.is_first_load,
        authorMaterialsUrl: d.author_materials_url,
        ownerId: d.owner_id,
      });
    }

    this._bindHandlers(node);
    this._renderLucide(node);
    return node;
  },

  /**
   * Проверяет, находится ли диктант на рабочем столе.
   * Читает из IDB кеша desk_items.
   * @param {number|string} dbId - ID диктанта в БД
   * @returns {boolean}
   */
  isDictationOnDesk(dbId) {
    try {
      // Синхронная проверка: читаем из памяти, если есть
      if (Array.isArray(window.__deskItemIds)) {
        return window.__deskItemIds.indexOf(Number(dbId)) !== -1;
      }
    } catch (e) {
    }
    return false;
  },

  /**
   * Добавляет диктант на рабочий стол.
   * @param {number|string} dbId - ID диктанта в БД
   * @returns {Promise<object>}
   */
  async addToDesk(dbId) {
    var token = (function () {
      try { return localStorage.getItem('jwt_token'); } catch (e) { return null; }
    })();
    if (!token) throw new Error('No auth token');

    var resp = await fetch('/desk/api/items', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + token
      },
      body: JSON.stringify({ dictation_id: Number(dbId) })
    });
    var data = await resp.json();
    if (!data.success) {
      if (data.error === 'desk_limit_reached') {
        var limitMsg = data.message
          ? String(data.message)
          : 'Достигнут лимит карточек на рабочем столе';
        try {
          this._showToast(limitMsg, { durationMs: 6000 });
        } catch (e) {
        }
        throw new Error('desk_limit_reached');
      }
      throw new Error(data.error || 'Failed to add to desk');
    }

    // Обновляем кеш ID диктантов на столе
    try {
      if (Array.isArray(window.__deskItemIds)) {
        window.__deskItemIds.push(Number(dbId));
      } else {
        window.__deskItemIds = [Number(dbId)];
      }
    } catch (e) {
    }

    // Показываем тост
    try {
      this._showToast('Диктант додано на робочий стіл', { durationMs: 2200 });
    } catch (e) {
    }

    // Обновляем UI десктопа
    try {
      if (window.Desktop && typeof window.Desktop.loadDeskItems === 'function') {
        window.Desktop.loadDeskItems();
      }
    } catch (e) {
    }

    return data;
  },

  /**
   * Убирает диктант с рабочего стола.
   * @param {number|string} itemId - ID записи в desk_items
   * @param {number|string} dictationId - ID диктанта
   * @returns {Promise<object>}
   */
  async removeFromDesk(itemId, dictationId) {
    var token = (function () {
      try { return localStorage.getItem('jwt_token'); } catch (e) { return null; }
    })();
    if (!token) throw new Error('No auth token');

    var resp = await fetch('/desk/api/item/' + Number(itemId), {
      method: 'DELETE',
      headers: {
        'Authorization': 'Bearer ' + token
      }
    });
    var data = await resp.json();
    if (!data.success) throw new Error(data.error || 'Failed to remove from desk');

    // Обновляем кеш ID диктантов на столе
    try {
      if (Array.isArray(window.__deskItemIds)) {
        var idx = window.__deskItemIds.indexOf(Number(dictationId));
        if (idx !== -1) window.__deskItemIds.splice(idx, 1);
      }
    } catch (e) {
    }

    // Обновляем UI десктопа: убираем только одну карточку без полной перерисовки
    // (полная перерисовка дёргает /desk/api/items → платные B2-проверки всех обложек)
    try {
      if (window.Desktop && typeof window.Desktop.removeDeskCard === 'function') {
        window.Desktop.removeDeskCard(itemId, dictationId);
      } else if (window.Desktop && typeof window.Desktop.loadDeskItems === 'function') {
        window.Desktop.loadDeskItems();
      }
    } catch (e) {
    }

    return data;
  },

  /**
   * Проверяет, находится ли книга на рабочем столе.
   * @param {number|string} bookId - ID книги в БД
   * @returns {boolean}
   */
  isBookOnDesk(bookId) {
    try {
      if (Array.isArray(window.__deskBookItemIds)) {
        return window.__deskBookItemIds.indexOf(Number(bookId)) !== -1;
      }
    } catch (e) {
    }
    return false;
  },

  /**
   * Переключает книгу на рабочем столе (добавить/убрать).
   * @param {number|string} bookId - ID книги в БД
   * @returns {Promise<object|null>}
   */
  async toggleBookOnDesk(bookId) {
    try {
      if (this.isBookOnDesk(bookId)) {
        return await this.removeBookFromDesk(bookId);
      }
      return await this.addBookToDesk(bookId);
    } catch (e) {
      return null;
    }
  },

  /**
   * Добавляет книгу на рабочий стол.
   * @param {number|string} bookId - ID книги в БД
   * @returns {Promise<object>}
   */
  async addBookToDesk(bookId) {
    var token = (function () {
      try { return localStorage.getItem('jwt_token'); } catch (e) { return null; }
    })();
    if (!token) throw new Error('No auth token');

    var resp = await fetch('/library/api/book/' + Number(bookId) + '/add-to-desk', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + token
      },
      body: JSON.stringify({})
    });
    var data = await resp.json();
    if (!data.success) {
      if (data.error === 'desk_limit_reached') {
        var limitMsg = data.message
          ? String(data.message)
          : 'Достигнут лимит карточек на рабочем столе';
        try {
          this._showToast(limitMsg, { durationMs: 6000 });
        } catch (e) {
        }
        throw new Error('desk_limit_reached');
      }
      throw new Error(data.error || 'Failed to add book to desk');
    }

    // Обновляем кеш ID книг на столе
    try {
      if (!Array.isArray(window.__deskBookItemIds)) window.__deskBookItemIds = [];
      var n = Number(bookId);
      if (window.__deskBookItemIds.indexOf(n) === -1) window.__deskBookItemIds.push(n);
    } catch (e) {
    }
    try {
      if (!window.__deskBookItemsMap) window.__deskBookItemsMap = {};
      if (data.item && data.item.id != null) window.__deskBookItemsMap[Number(bookId)] = Number(data.item.id);
    } catch (e) {
    }

    // Показываем тост
    try {
      this._showToast(data.added === false ? 'Книга вже на робочому столі' : 'Книгу додано на робочий стіл', { durationMs: 2200 });
    } catch (e) {
    }

    // Обновляем UI десктопа
    try {
      if (data.item && window.Desktop && typeof window.Desktop.addDeskCard === 'function') {
        window.Desktop.addDeskCard(data.item);
      } else if (window.Desktop && typeof window.Desktop.loadDeskItems === 'function') {
        window.Desktop.loadDeskItems();
      }
    } catch (e) {
    }

    return data;
  },

  /**
   * Убирает книгу с рабочего стола.
   * @param {number|string} bookId - ID книги
   * @returns {Promise<object>}
   */
  async removeBookFromDesk(bookId) {
    var token = (function () {
      try { return localStorage.getItem('jwt_token'); } catch (e) { return null; }
    })();
    if (!token) throw new Error('No auth token');

    var n = Number(bookId);
    var itemId = null;
    try {
      if (window.__deskBookItemsMap && window.__deskBookItemsMap[n]) itemId = window.__deskBookItemsMap[n];
    } catch (e) {
    }
    if (!itemId) {
      try {
        if (window.Desktop && typeof window.Desktop.loadDeskItems === 'function') window.Desktop.loadDeskItems();
      } catch (e) {
      }
      throw new Error('Desk item id not found');
    }

    var resp = await fetch('/desk/api/item/' + Number(itemId), {
      method: 'DELETE',
      headers: {
        'Authorization': 'Bearer ' + token
      }
    });
    var data = await resp.json();
    if (!data.success) throw new Error(data.error || 'Failed to remove book from desk');

    // Обновляем кеш ID книг на столе
    try {
      if (Array.isArray(window.__deskBookItemIds)) {
        var idx = window.__deskBookItemIds.indexOf(n);
        if (idx !== -1) window.__deskBookItemIds.splice(idx, 1);
      }
    } catch (e) {
    }
    try {
      if (window.__deskBookItemsMap) delete window.__deskBookItemsMap[n];
    } catch (e) {
    }

    // Обновляем UI десктопа: убираем только одну карточку без полной перерисовки
    try {
      if (window.Desktop && typeof window.Desktop.removeDeskCard === 'function') {
        window.Desktop.removeDeskCard(itemId, null, n);
      } else if (window.Desktop && typeof window.Desktop.loadDeskItems === 'function') {
        window.Desktop.loadDeskItems();
      }
    } catch (e) {
    }

    try {
      this._showToast('Книгу прибрано з робочого столу', { durationMs: 2200 });
    } catch (e) {
    }

    return data;
  },

  /**
   * Загружает количество завершений для медалек на всех карточках рабочего стола.
   * Вызывается после renderDeskCards().
   */
  // Обновляет DOM только одной медальки (бейджа), не трогая остальную карточку.
  _applyMedalCount(badge, count) {
    if (!badge) return;
    const value = Number(count) || 0;
    const countEl = badge.querySelector('.card-medal-count');
    if (countEl) countEl.textContent = String(value);
    badge.style.display = value > 0 ? 'inline-flex' : 'none';
  },

  // Обновляет медальку конкретного диктанта по уже известному count.
  // Работает только с DOM медальки — без сети и без перерисовки карточки.
  updateCardMedal(dictationId, count) {
    const id = Number(dictationId);
    if (!Number.isFinite(id) || id <= 0) return;
    const badges = document.querySelectorAll('.card-medal-badge[data-dictation-id="' + id + '"]');
    if (!badges.length) return;
    const self = this;
    badges.forEach((badge) => self._applyMedalCount(badge, count));
  },

  async loadCardMedals() {
    try {
      const badges = document.querySelectorAll('.card-medal-badge');
      if (!badges.length) return;

      const token = (() => { try { return localStorage.getItem('jwt_token'); } catch (e) { return null; } })();
      if (!token) return;

      // Собираем все dictation_id
      const ids = [];
      const badgeMap = {};
      badges.forEach((badge) => {
        const id = Number(badge.getAttribute('data-dictation-id'));
        if (Number.isFinite(id) && id > 0) {
          ids.push(id);
          if (!badgeMap[id]) badgeMap[id] = [];
          badgeMap[id].push(badge);
        }
      });

      if (!ids.length) return;

      // Запрашиваем counts для всех диктантов одним запросом
      try {
        const resp = await fetch('/api/statistics/success/count', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ dictation_ids: ids }),
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data.success && data.counts) {
            for (const dictIdStr in data.counts) {
              const count = Number(data.counts[dictIdStr]) || 0;
              const list = badgeMap[Number(dictIdStr)];
              if (list) {
                list.forEach((badge) => this._applyMedalCount(badge, count));
              }
            }
            return;
          }
        }
      } catch (e) {
        // Нет интернета — пробуем кеш
      }

      // Режим 2: нет интернета — пробуем localStorage кеш
      const userId = window.UM?.userId || null;
      if (!userId) return;
      for (const id of ids) {
        const cacheKey = 'history_current:' + userId + ':' + id + ':';
        try {
          const cached = localStorage.getItem(cacheKey);
          if (cached) {
            const entry = JSON.parse(cached);
            const count = Number(entry.count) || 0;
            const list = badgeMap[id];
            if (list) {
              list.forEach((badge) => this._applyMedalCount(badge, count));
            }
          }
        } catch (e) {}
      }
    } catch (e) {
      console.warn('[DictationKart] loadCardMedals error', e);
    }
  },

  // Точечное обновление одной медальки (количество проходов) конкретного диктанта.
  // Используется после завершения диктанта, чтобы не пересчитывать все карточки стола.
  async refreshCardMedal(dictationId) {
    const id = Number(dictationId);
    if (!Number.isFinite(id) || id <= 0) {
      await this.loadCardMedals();
      return;
    }
    try {
      const badges = document.querySelectorAll('.card-medal-badge[data-dictation-id="' + id + '"]');
      if (!badges.length) return;

      const token = (() => { try { return localStorage.getItem('jwt_token'); } catch (e) { return null; } })();
      if (!token) return;

      const resp = await fetch('/api/statistics/success/count', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ dictation_ids: [id] }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.success && data.counts && data.counts[String(id)] !== undefined) {
          this.updateCardMedal(id, data.counts[String(id)]);
          return;
        }
      }
    } catch (e) {
      // Нет интернета — пробуем кеш ниже
    }

    // Фолбэк: офлайн-кеш для конкретного диктанта
    const userId = window.UM?.userId || null;
    if (!userId) return;
    const cacheKey = 'history_current:' + userId + ':' + id + ':';
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const entry = JSON.parse(cached);
        this.updateCardMedal(id, Number(entry.count) || 0);
      }
    } catch (e2) {}
  },

  // ---------------------------------------------------------------------------
  // Блок кубиков кривой забывания (цели 0–4) на карточке.
  // Визуал: скруглённые прямоугольники ~5мм x 2.5мм с номером внутри (0–4).
  // Состояния (корпоративные цвета табло итогов) — всегда 5 кубиков, текст не выводим,
  // пояснение живёт только в tooltip (атрибут title):
  //   мятный закрашенный      — цель выполнена идеально (0 ошибок);
  //   светло-зелёный закраш.  — цель выполнена (есть 1+ ошибок);
  //   жёлтый закрашенный      — можно идти делать цель N (время забывания пришло);
  //   розовый закрашенный     — время по кривой забывания ещё не пришло;
  //   серый закрашенный       — эти этапы ещё впереди;
  //   серый (все 5)           — контроль приостановлен (paused/not_tracking);
  //   розовый (все 5)         — кривая сорвалась (failed).
  // Число внутри — цветом фона (эффект «дырки»).
  // ---------------------------------------------------------------------------

  _memoryCurveOffsets() {
    return [0, 1, 3, 10, 40];
  },

  // Плановая дата цели i от startDate в миллисекундах.
  // Зеркалит логику бэкенда _plan_datetime:
  //   цель 0 — момент усвоения;
  //   цель 1 — следующий день, но не раньше +12 часов;
  //   цели 2–4 — начало соответствующего дня (00:00).
  _planCurveMs(startDate, i, offsets) {
    if (i === 0) return startDate.getTime();
    if (i === 1) {
      const plus12h = startDate.getTime() + 12 * 3600000;
      const nextDayStart = new Date(
        startDate.getFullYear(),
        startDate.getMonth(),
        startDate.getDate() + 1,
        0, 0, 0, 0
      ).getTime();
      return Math.max(nextDayStart, plus12h);
    }
    return new Date(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate() + offsets[i],
      0, 0, 0, 0
    ).getTime();
  },

  _computeCurveDisplay(state) {
    if (!state) return null;

    const offsets = this._memoryCurveOffsets();
    const goals = Array.isArray(state.goals) ? state.goals : [];

    // Контроль приостановлен: 5 серых кубиков, пояснение — только в тултипе.
    if (state.state === 'paused' || state.state === 'not_tracking') {
      const cubes = [];
      for (let i = 0; i < 5; i++) {
        cubes.push({ num: i, cls: 'mc-cube mc-cube-filled mc-paused', title: 'Контроль призупинено' });
      }
      return { cubes, status: null, date: null, firstUnachieved: -1 };
    }

    // Кривая сорвалась: 5 серых закрашенных кубиков.
    // Текущая цель (0) акцентируется, остальные (1–4) — обычный серый;
    // в тёмной теме акцент и фон меняются местами (см. CSS .mc-failed / .mc-failed-rest).
    if (state.state === 'failed') {
      const cubes = [];
      for (let i = 0; i < 5; i++) {
        cubes.push({
          num: i,
          cls: i === 0 ? 'mc-cube mc-cube-filled mc-failed' : 'mc-cube mc-cube-filled mc-failed-rest',
          title: i === 0 ? 'Сорвалось: начни заново' : 'Ціль ' + (i + 1) + ': скинута'
        });
      }
      return { cubes, status: null, date: null, firstUnachieved: -1 };
    }

    // closed / in_progress: рисуем кубики по фактическим целям.
    // closed — все цели выполнены, поэтому кубики выйдут мятными/светло-зелёными.
    const startDate = state.start_date ? new Date(state.start_date) : null;
    const now = Date.now();

    let firstUnachieved = -1;
    for (let i = 0; i < 5; i++) {
      const g = goals[i];
      if (!(g && g.result_datetime != null)) {
        firstUnachieved = i;
        break;
      }
    }

    const cubes = [];
    let nextDate = null;
    for (let i = 0; i < 5; i++) {
      const g = goals[i];
      const done = !!(g && g.result_datetime != null);
      if (done) {
        // Цель выполнена: 0 ошибок — мятный закрашенный, иначе светло-зелёный закрашенный.
        const perfect = Number(g && g.result) === 0;
        cubes.push({
          num: i,
          cls: perfect ? 'mc-cube mc-cube-filled mc-done-perfect' : 'mc-cube mc-cube-filled mc-done-errors',
          title: perfect ? 'Ціль ' + (i + 1) + ': виконана ідеально' : 'Ціль ' + (i + 1) + ': виконана з помилками'
        });
        continue;
      }

      if (i === firstUnachieved && startDate && !isNaN(startDate.getTime())) {
        const plan = this._planCurveMs(startDate, i, offsets);
        nextDate = new Date(plan);
        if (now >= plan) {
          cubes.push({ num: i, cls: 'mc-cube mc-cube-filled mc-due', title: 'Ціль ' + (i + 1) + ': час пройти' });
        } else {
          cubes.push({ num: i, cls: 'mc-cube mc-cube-filled mc-wait', title: 'Ціль ' + (i + 1) + ': ще не час' });
        }
        continue;
      }

      cubes.push({ num: i, cls: 'mc-cube mc-cube-filled mc-ahead', title: 'Ціль ' + (i + 1) + ': ще попереду' });
    }

    return { cubes, status: null, date: nextDate, firstUnachieved };
  },

  _formatCurveDate(date, withTime = true) {
    if (!date) return '';
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const base = dd + '.' + mm + '.' + date.getFullYear();
    if (withTime === false) return base;
    const hh = String(date.getHours()).padStart(2, '0');
    const mi = String(date.getMinutes()).padStart(2, '0');
    // Европейский формат со временем: 29.12.2026 12-00 (без времени: 29.12.2026)
    return base + ' ' + hh + '-' + mi;
  },

  _renderMemoryCurveHtml(state, opts) {
    const d = this._computeCurveDisplay(state);
    if (!d) return '';
    const compact = !!(opts && opts.mode === 'compact');
    // Время показываем только для цели 1 (розовой/жёлтой); цели 2–4 — начало дня.
    const withTime = d.firstUnachieved === 1;
    if (d.status) {
      return '<span class="' + d.status.cls + '" title="' + _escapeHtml(d.status.text) + '">' + _escapeHtml(d.status.text) + '</span>';
    }
    let cubes = d.cubes;
    // Компактный режим (карточка диктанта на столе): для цели 1 оставляем только
    // два кубика (0 и 1), чтобы дата со временем поместилась в карточку.
    if (compact && d.firstUnachieved === 1 && cubes.length > 2) {
      cubes = cubes.slice(0, 2);
    }
    const date = d.date ? '<span class="mc-date">' + this._formatCurveDate(d.date, withTime) + '</span>' : '';
    const cubesHtml = cubes
      .map((c) => '<span class="' + c.cls + '" title="' + _escapeHtml(c.title) + '">' + c.num + '</span>')
      .join('');
    return '<span class="mc-cubes">' + cubesHtml + '</span>' + date;
  },

  _refreshMemoryToggleButton(cardEl, state) {
    if (!cardEl) return;
    const btn = cardEl.querySelector('[data-action="toggle-memory-tracking"]');
    if (!btn) return;
    const isPaused = !!(state && (state.state === 'paused' || state.state === 'not_tracking'));
    const icon = btn.querySelector('i[data-lucide]');
    if (icon) icon.setAttribute('data-lucide', isPaused ? 'circle-play' : 'circle-pause');
    const span = btn.querySelector('span');
    if (span) span.textContent = isPaused ? 'Відновити контроль' : 'Призупинити контроль';
    this._renderLucide(btn);
  },

  _applyMemoryCurveToCard(cardEl, state) {
    if (!cardEl) return;
    const slot = cardEl.querySelector('[data-slot="memoryCurve"]');
    if (!slot) return;
    // Карточка стола узкая → компактный режим; карточка книги широкая → полный.
    const compact = !!(cardEl.classList && cardEl.classList.contains('desk-card'));
    const html = this._renderMemoryCurveHtml(state, { mode: compact ? 'compact' : 'full' });
    if (html) {
      slot.innerHTML = html;
      slot.style.display = '';
      slot.setAttribute('data-memory-state', state ? String(state.state || '') : '');
      this._renderLucide(slot);
    } else {
      slot.innerHTML = '';
      slot.style.display = 'none';
      slot.removeAttribute('data-memory-state');
    }
    this._refreshMemoryToggleButton(cardEl, state);
  },

  async loadMemoryCurveStates() {
    try {
      const token = (() => { try { return localStorage.getItem('jwt_token'); } catch (e) { return null; } })();
      if (!token) return;

      const resp = await fetch('/api/memory_curve/my', {
        method: 'GET',
        headers: { 'Authorization': 'Bearer ' + token },
      });
      if (!resp.ok) return;

      const data = await resp.json();
      if (!data.success || !Array.isArray(data.states)) return;

      const byId = {};
      data.states.forEach((s) => {
        if (s && s.dictation_id != null) byId[String(s.dictation_id)] = s;
      });

      document.querySelectorAll('.short-card.dictation-kart').forEach((card) => {
        const id = card.getAttribute('data-dictation-id');
        if (id == null) return;
        this._applyMemoryCurveToCard(card, byId[String(id)] || null);
      });
    } catch (e) {
      console.warn('[DictationKart] loadMemoryCurveStates error', e);
    }
  },

  async refreshCardMemoryCurve(dictationId) {
    const id = Number(dictationId);
    if (!Number.isFinite(id) || id <= 0) {
      await this.loadMemoryCurveStates();
      return;
    }
    try {
      const token = (() => { try { return localStorage.getItem('jwt_token'); } catch (e) { return null; } })();
      if (!token) return;

      const resp = await fetch('/api/memory_curve/' + encodeURIComponent(String(id)), {
        method: 'GET',
        headers: { 'Authorization': 'Bearer ' + token },
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.success) {
          document.querySelectorAll('.short-card.dictation-kart[data-dictation-id="' + id + '"]').forEach((card) => {
            this._applyMemoryCurveToCard(card, data.state || null);
          });
          return;
        }
      }
    } catch (e) {
      // fallback к полной перезагрузке
    }
    await this.loadMemoryCurveStates();
  },

  async _toggleMemoryTracking(dictationId, cardEl) {
    try {
      const token = (() => { try { return localStorage.getItem('jwt_token'); } catch (e) { return null; } })();
      if (!token) {
        this._showToast('Помилка: немає токена авторизації', { durationMs: 3000 });
        return;
      }

      const slot = cardEl ? cardEl.querySelector('[data-slot="memoryCurve"]') : null;
      const current = slot ? slot.getAttribute('data-memory-state') : '';
      const nextPaused = current !== 'paused' && current !== 'not_tracking';

      const resp = await fetch('/api/memory_curve/' + encodeURIComponent(String(dictationId)) + '/toggle', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ paused: nextPaused }),
      });

      if (resp.ok) {
        const data = await resp.json();
        if (data.success) {
          if (cardEl) {
            this._applyMemoryCurveToCard(cardEl, data.state || null);
          } else {
            await this.refreshCardMemoryCurve(dictationId);
          }
          this._showToast(nextPaused ? 'Контроль призупинено' : 'Контроль відновлено', { durationMs: 2200 });
          return;
        }
      }
      this._showToast('Не вдалося змінити контроль', { durationMs: 3000 });
    } catch (e) {
      this._showToast('Помилка з\'єднання', { durationMs: 3000 });
    }
  },
};

// При завершении диктанта обновляем медальку (количество проходов) на карточке
// рабочего стола. Событие приходит как при показе окна победы, так и при закрытии
// завершённого диктанта (возврат на стол).
// Если в событии передан уже посчитанный count для полного диктанта — обновляем
// только медальку мгновенно (без сети и без перерисовки карточки). Иначе точечно
// догружаем count конкретного диктанта с сервера; если ID нет — обновляем все.
try {
  document.addEventListener('dictation-completed', (event) => {
    try {
      if (!window.DictationKart || typeof window.DictationKart.loadCardMedals !== 'function') return;
      const detail = (event && event.detail) || {};
      const dictationId = detail.dictationId ? Number(detail.dictationId) : null;
      const directCount = (detail.isFull && detail.count != null) ? Number(detail.count) : null;

      // Быстрый путь: count уже посчитан — медальку обновляем мгновенно (без сети),
      // но кубики кривой всё равно перезапрашиваем с сервера (иначе устареют).
      if (dictationId && directCount != null && directCount >= 0 && typeof window.DictationKart.updateCardMedal === 'function') {
        window.DictationKart.updateCardMedal(dictationId, directCount);
        setTimeout(() => {
          try {
            if (typeof window.DictationKart.refreshCardMemoryCurve === 'function') {
              window.DictationKart.refreshCardMemoryCurve(dictationId);
            }
          } catch (e) {}
        }, 600);
        return;
      }

      // Медленный путь: небольшой задержки, чтобы outbox успел отправить successes
      // на сервер (flushAll вызывается асинхронно в момент завершения диктанта).
      setTimeout(() => {
        try {
          if (dictationId && typeof window.DictationKart.refreshCardMedal === 'function') {
            window.DictationKart.refreshCardMedal(dictationId);
          } else {
            window.DictationKart.loadCardMedals();
          }
        } catch (e) {}
        try {
          // Обновляем блок кубиков кривой запоминания для этого диктанта.
          if (typeof window.DictationKart.refreshCardMemoryCurve === 'function') {
            if (dictationId) {
              window.DictationKart.refreshCardMemoryCurve(dictationId);
            } else {
              window.DictationKart.loadMemoryCurveStates();
            }
          }
        } catch (e) {}
      }, 600);
    } catch (e) {}
  });
} catch (e) {}

// Глобальные функции для обратной совместимости
window.isDictationOnDesk = function (dbId) {
  return window.DictationKart.isDictationOnDesk(dbId);
};
window.addToDesk = function (dbId) {
  return window.DictationKart.addToDesk(dbId);
};
window.removeFromDesk = function (itemId, dictationId) {
  return window.DictationKart.removeFromDesk(itemId, dictationId);
};
