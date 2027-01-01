  const MODAL_ID = 'dictationModal';
  const BODY_ID = 'dictationModalBody';

  const DICTATION_SCRIPT_DEPS = [
    '/static/js/idb_manager.js',
    '/static/js/desktop_confirm_modal.js',
    '/static/js/language_manager.js',
    '/static/js/language_selector.js',
    '/static/js/cover_manager.js',
    '/static/js/audio_manager.js',
    '/static/js/audio_player_visual.js',
    '/static/js/user_activity_history.js',
    '/static/js/progress_panel.js',
    '/static/js/dictation_runtime/dictation_store.js',
    '/static/js/dictation_runtime/proverka_na_oshibki.js',
    '/static/js/dictation_runtime/proverka_renderer.js',
    '/static/js/dictation_runtime/speech_recognition_panel.js',
    '/static/js/outbox_batcher.js',
  ];

  const dictationModalState = {
    isOpen: false,
    currentUrl: null,
    depsLoaded: false,
    opening: false,
    dictationStarted: false,
    rewardCycleId: 0,
    // Флаг: отсчёт времени диктанта начат (первая набранная буква или первая аудиозапись).
    // До этого момента таймер не идёт — пользователь считается бездельничающим.
    _timeStarted: false,
    // Контекст открытия start-modal: 'open' (из карточки), 'navigator' (btn-new-circle), 'success' (completion)
    startModalContext: 'open',
    // Для корректного расчёта времени предложения при перезаходах:
    // _sentenceTimeAccumulatedAtStart — session.getElapsedMs() на момент входа в предложение
    // _sentencePreviousAccumulatedTime — st.time_count на момент входа в предложение
    _sentenceTimeAccumulatedAtStart: 0,
    _sentencePreviousAccumulatedTime: 0,
    // Ключ предложения, для которого актуальны _sentenceTimeAccumulatedAtStart и
    // _sentencePreviousAccumulatedTime. Нужен, чтобы _flushCurrentSentenceTime не
    // записал время новому предложению по устаревшим аккумуляторам предыдущего
    // (источник двойного суммирования времени при переходе «Далее»/«Назад»).
    _sentenceTimeKey: null,
    // Доступные языки перевода (из карточки data-available-translations)
    _availableTranslations: [],
    // Ссылка на материалы автора (из карточки data-author-materials-url)
    authorMaterialsUrl: '',
    // Правильный URL обложки диктанта (из карточки data-cover-url).
    // Используется в renderModalCover, чтобы в шапке показывать именно
    // кастомную обложку (версионированный cover_filename), а не заглушку по языку.
    coverUrl: '',
    // Описание грамматики (HTML с whitelist b/i/u/span), из кеша/сервера
    grammarDescription: '',
    // Критический порог ошибок (critical_error_count) — из кеша/сервера
    criticalErrorCount: null,
    // Инстанс languageSelector для флагов в шапке
    _headerLangPairSelector: null,
    // Начальный язык перевода, вычисленный в renderModalLangPair (применяется к сессии после её создания)
    _initialTranslationLang: '',
    // Ключ предложения, активного на момент начала аудиозаписи.
    // Хранится в state, а не в замыкании панели, т.к. панель переиспользуется
    // между диктантами (см. ensureSpeechPanel).
    _recordingSentenceKey: null,
    // Blob и object URL последней записи пользователя.
    // Храним ровно один blob (последнюю запись) — при новой записи старый URL
    // отзывается, при смене предложения blob очищается.
    _userAudioBlob: null,
    _userAudioObjectUrl: null,
    // Локальный (в рамках текущего диктанта) режим распознавания, установленный
    // кликом по иконке. Не персистится: при новом открытии диктанта сбрасывается.
    _speechRecModeOverride: null,
    // Таймер обратного отсчёта 3-2-1-Пуск при автозапуске диктанта
    _countdownTimer: null,
    // resolve текущего Promise отсчёта (создаётся createDictationCountdown)
    _countdownResolve: null,
    // Флаг: поле ввода сейчас показывает подсказку оригинала (режим «лише аудіо»).
    // Нужен, чтобы при смене режима убрать текст подсказки из поля ввода.
    _audioOnlyOriginalShown: false,
    // Последнее полное завершение диктанта (для мгновенного обновления медальки
    // на карточке рабочего стола при закрытии модалки без лишнего запроса).
    _lastFullCompletion: null,
  };

  /**
   * Доступ к менеджеру мультфильмов победы (см. static/js/mult_manager.js).
   * Проигрыватель вынесен в отдельный модуль window.MultManager.
   */
  function getMultPlayer() {
    return window.MultManager || null;
  }

  function startNewRewardCycle() {
    try {
      dictationModalState.rewardCycleId = (Number(dictationModalState.rewardCycleId) || 0) + 1;
    } catch (e) {
    }
  }

  // --- Вспомогательные функции, перенесённые из script_dictation.js ---

  /** Получить язык оригинала диктанта из текущего URL */
  function _getDictationLanguageCode() {
    try {
      const url = dictationModalState.currentUrl;
      if (!url) return null;
      const parsed = parseDictationHref(url);
      return parsed ? parsed.langOriginal : null;
    } catch (e) {
      return null;
    }
  }

  /** Получить выбранные позиции предложений из активной сессии */
  function _getSelectedSentencePositions(session) {
    try {
      if (!session) return null;
      const activeKeys = Array.isArray(session.activeKeys) ? session.activeKeys : [];
      const content = session.content;
      if (!content || typeof content.getSentence !== 'function') return null;

      // Если выбраны все предложения — возвращаем null (полный диктант)
      const allKeys = typeof content.getAllKeys === 'function' ? content.getAllKeys() : [];
      if (allKeys.length > 0 && activeKeys.length === allKeys.length) {
        return null;
      }

      const positions = [];
      for (const key of activeKeys) {
        const sentence = content.getSentence(key);
        if (sentence && sentence.position != null) {
          positions.push(Number(sentence.position));
        }
      }
      return positions.length > 0 ? positions : null;
    } catch (e) {
      return null;
    }
  }

  /** Получить время выполнения из сессии в миллисекундах */
  /**
   * Установить dateStart сессии, если он ещё не установлен.
   * Вызывается один раз при старте диктанта (кнопка "Старт").
   * После установки dateStart больше не меняется в течение всей сессии.
   * Это гарантирует, что все активности (текст и аудио) используют один и тот же dateStart,
   * и в outbox_batcher не создаются дублирующие записи с разными dateStart.
   */
  function _ensureDateStart(session) {
    try {
      if (!session) return;
      if (!session.dateStart) {
        const d = new Date();
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const hh = String(d.getHours()).padStart(2, '0');
        const mi = String(d.getMinutes()).padStart(2, '0');
        const ss = String(d.getSeconds()).padStart(2, '0');
        session.dateStart = `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
      }
    } catch (e) {
    }
  }

  /**
   * Суммарное время диктанта по предложениям (sum of st.time_count) —
   * ровно то, что отображается в колонке «Время» модалки выбора предложений.
   * Это ЕДИНСТВЕННЫЙ источник времени для отчёта (lead_time в history_by_day).
   */
  function _getSessionSentenceTimeTotalMs(session) {
    try {
      if (!session) return 0;
      const keys = (session.activeKeys && session.activeKeys.length > 0)
        ? session.activeKeys
        : (session.content ? session.content.getAllKeys() : []);
      let total = 0;
      for (const k of keys) {
        const st = session.getState ? session.getState(k) : null;
        total += Number(st && st.time_count) || 0;
      }
      return Math.floor(total);
    } catch (e) {
      return 0;
    }
  }

  /**
   * Есть ли у сессии «настоящий» прогресс: хотя бы одна звезда, исправление
   * или аудиозапись. Используется для различения «продолжить» (continue) и
   * «новая игра» (fresh start) — ровно та же логика, что и в updateStartButton.
   */
  function _sessionHasRealProgress(session) {
    try {
      if (!session || !session.content) return false;
      const keys = session.content.getAllKeys();
      for (const key of keys) {
        const st = session.getState(key);
        if (st && (Number(st.number_of_perfect) > 0 || Number(st.number_of_corrected) > 0 || Number(st.number_of_audio) > 0)) {
          return true;
        }
      }
    } catch (e) {}
    return false;
  }

  /**
   * «Живое» суммарное время диктанта по предложениям для табло.
   * Сначала сбрасывает текущее живое время предложения в st.time_count
   * (идемпотентно), затем возвращает сумму всех time_count.
   * Это тот же источник, что и lead_time в history_by_day и Telegram-отчёт.
   */
  function _getLiveDictationTimeMs(session) {
    try {
      if (!session) return 0;
      if (dictationModalState.dictationStarted && dictationModalState._timeStarted) {
        _flushCurrentSentenceTime(session);
      }
      return _getSessionSentenceTimeTotalMs(session);
    } catch (e) {
      return 0;
    }
  }

  function getCurrentDictationIdForDb() {
    try {
      const session = window.__dictationModalActiveSession;
      if (session && session.dictationId) {
        const parsed = parseInt(String(session.dictationId).replace(/^dict_/, ''), 10);
        if (Number.isFinite(parsed)) return parsed;
      }
    } catch (e) {
    }
    return null;
  }

  function escapeHtml(str) {
    const s = String(str || '');
    return s
      .replaceAll('&', '&')
      .replaceAll('<', '<')
      .replaceAll('>', '>')
      .replaceAll('"', '"')
      .replaceAll("'", '&#39;');
  }

  // ---------------------------------------------------------------------------
  // Менеджер блока кубиков кривой забывания в табло модалки диктанта.
  // Использует общий рендер из window.DictationKart (_renderMemoryCurveHtml),
  // чтобы визуал был идентичен карточкам на столе / в списке книги / плане.
  // ---------------------------------------------------------------------------

  function getModalMemoryCurveSlots() {
    const root = document.getElementById('dictationModal');
    if (!root) return [];
    return Array.prototype.slice.call(root.querySelectorAll('[data-memory-curve-slot]'));
  }

  function renderModalMemoryCurve(state) {
    const slots = getModalMemoryCurveSlots();
    if (!slots.length) return;
    const kart = window.DictationKart;
    let html = '';
    if (kart && typeof kart._renderMemoryCurveHtml === 'function') {
      html = kart._renderMemoryCurveHtml(state);
    }
    slots.forEach(function (slot) {
      if (html) {
        slot.innerHTML = html;
        slot.style.display = '';
        if (kart && typeof kart._renderLucide === 'function') {
          try { kart._renderLucide(slot); } catch (e) {}
        }
      } else {
        slot.innerHTML = '';
        slot.style.display = 'none';
      }
    });
  }

  async function loadModalMemoryCurve() {
    const slots = getModalMemoryCurveSlots();
    slots.forEach(function (slot) {
      slot.innerHTML = '';
      slot.style.display = 'none';
    });
    const dictationId = getCurrentDictationIdForDb();
    if (!dictationId) return;
    try {
      const token = window.UM?.token || localStorage.getItem('jwt_token');
      if (!token) return;
      const resp = await fetch('/api/memory_curve/' + encodeURIComponent(String(dictationId)), {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token,
        },
      });
      if (resp && resp.ok) {
        const data = await resp.json().catch(() => null);
        renderModalMemoryCurve(data && data.state ? data.state : null);
      }
    } catch (e) {
    }
  }

  function dictationT(key, fallback, params) {
    try {
      if (!window.I18n || typeof window.I18n.t !== 'function') return fallback;
      const fullKey = key.startsWith('dictation.') ? key : `dictation.${key}`;
      const translated = window.I18n.t(fullKey, params);
      if (typeof translated === 'string' && translated !== fullKey) return translated;
      if (fallback == null) return fullKey;
      const text = String(fallback);
      if (!params) return text;
      return text.replace(/\{(\w+)\}/g, (m, name) => {
        if (Object.prototype.hasOwnProperty.call(params, name)) return String(params[name]);
        return m;
      });
    } catch (e) {
      return fallback;
    }
  }


  async function autoSendTeacherReportAfterSuccess({
    completionCountAfter,
    errorWords,
    perfectCount,
    correctedCount,
    audioCount,
    attemptsTotal,
    errorCount,
    timeMs,
    completedAtMs,
    completedAtTzOffsetMin,
    sentencesData,
    settingsJson,
    reportHeaderMode,
    totalChars,
    moneyEarned,
    dateStartIso,
    selectedSentencePositions,
  }) {
    const token = window.UM?.token || localStorage.getItem('jwt_token');
    if (!token) return;

    const dictationIdForDb = getCurrentDictationIdForDb();
    if (!dictationIdForDb) return;

    // Если параметры не переданы (промежуточный отчёт), собираем снапшот из сессии
    let snapshot = null;
    try {
      const needSnapshot = (
        perfectCount == null || correctedCount == null || audioCount == null ||
        attemptsTotal == null || errorCount == null || timeMs == null ||
        completedAtMs == null || completedAtTzOffsetMin == null ||
        sentencesData == null || settingsJson == null || errorWords == null ||
        completionCountAfter === undefined
      );

      if (needSnapshot) {
        let totalPerfect = 0;
        let totalCorrected = 0;
        let totalAudio = 0;
        let totalAttempts = 0;
        let totalErrors = 0;

        const sentences_data = [];
        try {
          const session = window.__dictationModalActiveSession;
          if (session) {
            const allKeys = session.content ? session.content.getAllKeys() : [];
            for (const key of allKeys) {
              const st = session.getState(key);
              const p = Number(st.number_of_perfect) || 0;
              const c = Number(st.number_of_corrected) || 0;
              const a = Number(st.number_of_audio) || 0;
              const at = Number(st.attempts_total) || 0;
              const er = Number(st.mistake_count) || 0;

              totalPerfect += p;
              totalCorrected += c;
              totalAudio += a;
              totalAttempts += at;
              totalErrors += er;

              const tac = Number(st.text_activity_count) || 0;
              if (p > 0 || c > 0 || a > 0) {
                sentences_data.push({
                  sentence_key: key,
                  perfect_count: p,
                  corrected_count: c,
                  audio_count: a,
                  attempts_total: at,
                  mistake_count: er,
                  text_activity_count: tac,
                  selection_state: st.selection_state || 'unchecked',
                });
              }
            }
          }
        } catch (e2) {
        }

        // Единый источник времени — сумма времени по предложениям (time_count),
        // с предварительным сбросом живого времени текущего предложения.
        let totalTimeMs = 0;
        try {
          const s = window.__dictationModalActiveSession;
          if (s) {
            totalTimeMs = _getLiveDictationTimeMs(s) || 0;
          }
        } catch (eTimer) {
        }
        if (!totalTimeMs) {
          const timerSnapshot = getProgressTimerSnapshot();
          totalTimeMs = timerSnapshot.accumulatedMs || 0;
        }
        const nowMs = Date.now();
        const tzOffsetMin = -new Date().getTimezoneOffset();

        // Собираем настройки из DOM модального окна
        let settings_json = null;
        try {
          const seq = typeof getPlaySequenceStartValue === 'function' ? getPlaySequenceStartValue() : 'oto';
          const repeatsEl = document.getElementById('modal-audioRepeatsInput');
          const repeats = repeatsEl && repeatsEl.value != null && String(repeatsEl.value).trim() ? String(repeatsEl.value).trim() : '3';
          settings_json = JSON.stringify({
            audio: {
              start: seq,
              repeats: repeats,
            },
          });
        } catch (e3) {
          settings_json = null;
        }

        // Берём completionCount из сессии (если есть)
        let snapCompletionCount = null;
        try {
          const s = window.__dictationModalActiveSession;
          if (s) snapCompletionCount = Number(s.completionCount) || 0;
        } catch (e) {
        }
        snapshot = {
          completionCountAfter: snapCompletionCount,
          errorWords: null,
          perfectCount: totalPerfect,
          correctedCount: totalCorrected,
          audioCount: totalAudio,
          attemptsTotal: totalAttempts,
          errorCount: totalErrors,
          timeMs: totalTimeMs,
          completedAtMs: nowMs,
          completedAtTzOffsetMin: tzOffsetMin,
          sentencesData: sentences_data,
          settingsJson: settings_json,
          totalChars: null,
          moneyEarned: null,
        };
      }
    } catch (e1) {
      snapshot = null;
    }

    try {
      const finalCompletionCountAfter = completionCountAfter != null ? completionCountAfter : (snapshot ? snapshot.completionCountAfter : null);
      const finalErrorWords = (typeof errorWords === 'object' && errorWords) ? errorWords : (snapshot ? snapshot.errorWords : null);
      const finalPerfect = perfectCount != null ? perfectCount : (snapshot ? snapshot.perfectCount : null);
      const finalCorrected = correctedCount != null ? correctedCount : (snapshot ? snapshot.correctedCount : null);
      const finalAudio = audioCount != null ? audioCount : (snapshot ? snapshot.audioCount : null);
      const finalAttempts = attemptsTotal != null ? attemptsTotal : (snapshot ? snapshot.attemptsTotal : null);
      const finalErrors = errorCount != null ? errorCount : (snapshot ? snapshot.errorCount : null);
      const finalTimeMs = timeMs != null ? timeMs : (snapshot ? snapshot.timeMs : null);
      const finalCompletedAtMs = completedAtMs != null ? completedAtMs : (snapshot ? snapshot.completedAtMs : null);
      const finalCompletedAtTzOffsetMin = completedAtTzOffsetMin != null ? completedAtTzOffsetMin : (snapshot ? snapshot.completedAtTzOffsetMin : null);
      const finalSentencesData = Array.isArray(sentencesData) ? sentencesData : (snapshot ? snapshot.sentencesData : null);
      const finalSettingsJson = settingsJson != null ? settingsJson : (snapshot ? snapshot.settingsJson : null);
      const finalTotalChars = totalChars != null ? totalChars : (snapshot ? snapshot.totalChars : null);
      const finalMoneyEarned = moneyEarned != null ? moneyEarned : (snapshot ? snapshot.moneyEarned : null);

      // Получаем dateStart из сессии
      let finalDateStartIso = dateStartIso;
      if (!finalDateStartIso) {
        try {
          const session = window.__dictationModalActiveSession;
          if (session && session.dateStart) {
            finalDateStartIso = String(session.dateStart).trim();
          }
        } catch (e) {
        }
      }

      // Получаем selectedSentencePositions из сессии
      let finalSelectedSentencePositions = selectedSentencePositions;
      if (!finalSelectedSentencePositions) {
        try {
          const session = window.__dictationModalActiveSession;
          if (session) {
            finalSelectedSentencePositions = _getSelectedSentencePositions(session);
          }
        } catch (e) {
        }
      }

      // Сервер сам определит всех учителей (через list_teacher_recipients_for_student_manual_report)
      // независимо от переданных teacher_user_ids (см. teacher_report_send).
      // Отправляем всегда, даже если нет учителя (отправится себе)
      const send_to_self = true;

      await fetch('/api/statistics/teacher_report/send', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dictation_id: dictationIdForDb,
          teacher_user_ids: [],
          send_to_self,
          report_header_mode: (reportHeaderMode != null ? String(reportHeaderMode) : 'success'),
          completion_count_after: finalCompletionCountAfter,
          perfect_count: finalPerfect,
          corrected_count: finalCorrected,
          audio_count: finalAudio,
          attempts_total: finalAttempts,
          mistake_count: finalErrors,
          time_ms: finalTimeMs,
          completed_at_ms: finalCompletedAtMs,
          completed_at_tz_offset_min: finalCompletedAtTzOffsetMin,
          sentences_data: finalSentencesData,
          settings_json: finalSettingsJson,
          error_words: finalErrorWords,
          total_chars: finalTotalChars,
          money_earned: finalMoneyEarned,
          date_start_iso: finalDateStartIso,
          selected_sentence_positions: finalSelectedSentencePositions,
        }),
      });
    } catch (e) {
    }
  }

  // --- Конец вспомогательных функций ---

  function positionsToLabel(positions) {

    try {
      const arr = Array.isArray(positions) ? positions : [];
      const uniq = Array.from(new Set(arr.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)));
      uniq.sort((a, b) => a - b);
      if (!uniq.length) return '';
      const ranges = [];
      let start = uniq[0];
      let prev = uniq[0];
      for (let i = 1; i < uniq.length; i++) {
        const cur = uniq[i];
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
    } catch (e) {
      return '';
    }
  }

  try {
    if (!window.DictafanPricing) {
      window.DictafanPricing = {
        values: {
          star_reward: 3,
          half_star_reward: 2,
          text_activity_reward: 1,
          audio_activity_reward: 1,
          half_star_purchase_cost: 3,
          audio_purchase_cost: 3,
        },
      };
    }
  } catch (e) {
  }

  function getPricingValue(key, fallback) {
    try {
      const v = window.DictafanPricing && window.DictafanPricing.values ? window.DictafanPricing.values[key] : undefined;
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    } catch (e) {
    }
    return Number(fallback);
  }

  const INACTIVITY_TIMEOUT_DEFAULT = 60000; // 1 минута — таймер бездействия
  const AUDIO_CHECK_TIMEOUT = 30000; // 30 секунд — таймер проверки аудио

  function normalizeAudioExerciseModeValue(mode) {
    const v = String(mode || '');
    if (v === 'audio-only-no-hint' || v === 'audio-only-hint') return 'audio-only';
    if (v === 'record' || v === 'no-record' || v === 'audio-only') return v;
    return 'record';
  }

  function getExerciseMode() {
    try {
      const mode = window.audioExerciseMode || '';
      return normalizeAudioExerciseModeValue(mode);
    } catch (e) {
    }
    return 'record';
  }

  function getExerciseHintOriginal() {
    try {
      return !!window.audioExerciseHintOriginal;
    } catch (e) {
      return false;
    }
  }

  function getExerciseHintTranslation() {
    try {
      return !!window.audioExerciseHintTranslation;
    } catch (e) {
      return false;
    }
  }

  function applyExerciseMode(session) {
    try {
      const mode = getExerciseMode();
      const textBlock = document.querySelector('#dictationModal .result-panel');
      const audioPanel = document.querySelector('#dictationModal .audio-user-panel');
      const input = document.getElementById('userInput');
      const correctAnswer = document.getElementById('correctAnswer');
      const checkBtn = document.getElementById('checkBtn');
      const checkGroup = document.querySelector('#dictationModal .check-group');

      if (mode === 'record') {
        // p1: стандартный режим — аудио по необходимости, текст доступен
        if (textBlock) textBlock.style.display = '';
        if (checkGroup) checkGroup.style.display = '';
        // Поле ввода доступно, пока по предложению не получена звезда.
        // (если звезда уже есть — resetSentenceUiFromSession показал оригинал и запретил ввод)
        try {
          const st = getCurrentSentenceStateFromSession(session);
          const perfect = Number(st && st.number_of_perfect) || 0;
          if (input && perfect < 1) {
            input.setAttribute('contenteditable', 'true');
            // Если поле ввода показывало подсказку оригинала (режим «лише аудіо»),
            // то при переходе на другой режим убираем её.
            if (dictationModalState._audioOnlyOriginalShown) {
              input.textContent = '';
              dictationModalState._audioOnlyOriginalShown = false;
            }
          }
        } catch (eInputMode) {
        }
        updateAudioUserPanelVisibilityFromSession(session);
        // НЕ очищаем input/correctAnswer — они могут содержать результаты проверки
        return;
      }

      if (mode === 'no-record') {
        // p2: аудио скрыто, только текст.
        // При включённой «подсказке перевода» показываем перевод над полем ввода.
        if (audioPanel) {
          audioPanel.style.visibility = 'hidden';
          audioPanel.style.pointerEvents = 'none';
        }
        if (textBlock) textBlock.style.display = '';
        if (checkGroup) checkGroup.style.display = '';
        // Поле ввода доступно, пока по предложению не получена звезда.
        try {
          const st = getCurrentSentenceStateFromSession(session);
          const perfect = Number(st && st.number_of_perfect) || 0;
          if (input && perfect < 1) {
            input.setAttribute('contenteditable', 'true');
            // Если поле ввода показывало подсказку оригинала (режим «лише аудіо»),
            // то при переходе на другой режим убираем её.
            if (dictationModalState._audioOnlyOriginalShown) {
              input.textContent = '';
              dictationModalState._audioOnlyOriginalShown = false;
            }
          }
        } catch (eInputMode) {
        }
        try {
          renderSentenceExplanation(session);
        } catch (eHintNoRecord) {
        }
        // НЕ очищаем input/correctAnswer — они могут содержать результаты проверки
        return;
      }

      if (mode === 'audio-only') {
        // p3/p4: только аудио. Флаг «подсказка оригинала» показывает оригинал в поле ввода,
        // флаг «подсказка перевода» показывает перевод над полем ввода (склеенный с explanation).
        if (audioPanel) {
          audioPanel.style.visibility = 'visible';
          audioPanel.style.pointerEvents = 'auto';
        }

        const view = getCurrentSentenceViewFromSession(session);
        const originalText = String(view && view.text_original != null ? view.text_original : (view && view.text != null ? view.text : ''));
        const hintOriginal = getExerciseHintOriginal();

        if (hintOriginal) {
          if (textBlock) textBlock.style.display = '';
          if (checkGroup) checkGroup.style.display = 'none';
          if (input) {
            input.setAttribute('contenteditable', 'false');
            input.textContent = originalText;
          }
          if (correctAnswer) {
            correctAnswer.textContent = '';
            correctAnswer.style.display = 'none';
          }
          dictationModalState._audioOnlyOriginalShown = true;
        } else {
          if (textBlock) textBlock.style.display = 'none';
          if (input) {
            input.setAttribute('contenteditable', 'false');
            input.textContent = '';
          }
          dictationModalState._audioOnlyOriginalShown = false;
          if (correctAnswer) {
            correctAnswer.textContent = '';
            correctAnswer.style.display = 'none';
          }
        }

        try {
          renderSentenceExplanation(session);
        } catch (eHint) {
        }
        return;
      }
    } catch (e) {
    }
  }

  function updateAudioUserPanelVisibilityFromSession(session) {
    try {
      const panel = document.querySelector('#dictationModal .audio-user-panel');
      if (!panel) return;
      const mode = getExerciseMode();
      // В режиме «только аудио» аудио-панель всегда видна
      if (mode === 'audio-only') {
        panel.style.visibility = 'visible';
        panel.style.pointerEvents = 'auto';
        return;
      }
      // В режиме p2 аудио-панель всегда скрыта
      if (mode === 'no-record') {
        panel.style.visibility = 'hidden';
        panel.style.pointerEvents = 'none';
        return;
      }
      const st = getCurrentSentenceStateFromSession(session);
      if (!st) {
        panel.style.visibility = 'hidden';
        panel.style.pointerEvents = 'none';
        return;
      }
      const requiresAudio = getRequiredAudioRepeatsValue();
      const audioDone = Number(st && st.number_of_audio) || 0;
      const shouldShow = (requiresAudio > 0) && (audioDone < requiresAudio);
      panel.style.visibility = shouldShow ? 'visible' : 'hidden';
      panel.style.pointerEvents = shouldShow ? 'auto' : 'none';
    } catch (e) {
    }
  }

  /**
   * Освобождает blob-URL и очищает последнюю запись пользователя.
   * Кнопки проигрывания и сохранения становятся серыми/недоступными.
   */
  function clearUserAudioBlob() {
    try {
      if (dictationModalState._userAudioObjectUrl) {
        URL.revokeObjectURL(dictationModalState._userAudioObjectUrl);
      }
    } catch (e) {
    }
    dictationModalState._userAudioObjectUrl = null;
    dictationModalState._userAudioBlob = null;
    updateUserAudioButtonsFromState();
  }

  /**
   * Сохраняет последнюю запись пользователя как единственный blob.
   * Старый blob-URL отзывается, чтобы не накапливать blob'ы.
   */
  function setUserAudioBlob(blob) {
    try {
      if (dictationModalState._userAudioObjectUrl) {
        URL.revokeObjectURL(dictationModalState._userAudioObjectUrl);
      }
    } catch (e) {
    }
    dictationModalState._userAudioBlob = blob || null;
    dictationModalState._userAudioObjectUrl = null;
    if (blob) {
      try {
        dictationModalState._userAudioObjectUrl = URL.createObjectURL(blob);
      } catch (e) {
        dictationModalState._userAudioObjectUrl = null;
      }
    }
    updateUserAudioButtonsFromState();
  }

  /**
   * Обновляет состояние кнопок проигрывания/сохранения аудио юзера:
   * пока нет аудио — серые и недоступные (как кнопка "Далее"), иначе фиолетовые.
   */
  function updateUserAudioButtonsFromState() {
    const hasAudio = !!(dictationModalState._userAudioObjectUrl);
    try {
      const playBtn = document.getElementById('userAudioPlayButton');
      if (playBtn) {
        playBtn.disabled = !hasAudio;
        playBtn.classList.remove('button-color-purple', 'button-color-gray');
        playBtn.classList.add(hasAudio ? 'button-color-purple' : 'button-color-gray');
      }
    } catch (e) {
    }
    try {
      const saveBtn = document.getElementById('userAudioSaveButton');
      if (saveBtn) {
        saveBtn.disabled = !hasAudio;
        saveBtn.classList.remove('button-color-purple', 'button-color-gray');
        saveBtn.classList.add(hasAudio ? 'button-color-purple' : 'button-color-gray');
      }
    } catch (e) {
    }
    try {
      const telegramBtn = document.getElementById('userAudioTelegramButton');
      if (telegramBtn) {
        telegramBtn.disabled = !hasAudio;
        telegramBtn.classList.remove('button-color-purple', 'button-color-gray');
        telegramBtn.classList.add(hasAudio ? 'button-color-purple' : 'button-color-gray');
      }
    } catch (e) {
    }
  }

  /**
   * Строит имя файла для сохранения записи пользователя:
   * dict_<id>_<код строки диктанта>_<дата и время>
   */
  function buildUserAudioFilename(session) {
    let dictId = '';
    try {
      const dictationData = document.getElementById('dictation-data');
      dictId = dictationData ? String(dictationData.getAttribute('data-dictation-id') || '').trim() : '';
    } catch (e) {
    }
    if (!dictId) {
      try {
        const parsed = parseDictationHref(dictationModalState.currentUrl);
        if (parsed) dictId = parsed.dictationIdFormatted;
      } catch (e) {
      }
    }
    if (!dictId) dictId = 'dict';

    let sentenceKey = '';
    try {
      const view = getCurrentSentenceViewFromSession(session);
      if (view && view.key != null) sentenceKey = String(view.key);
    } catch (e) {
    }
    if (!sentenceKey) sentenceKey = '000';

    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date();
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;

    return `${dictId}_${sentenceKey}_${stamp}.webm`;
  }

  /**
   * Показывает короткое уведомление через стандартный тост — жёлтая плашка
   * внизу экрана (класс .toast-notice из style.css). Это обычный плавающий
   * элемент без модального оверлея: он НЕ блокирует ввод и дальнейшую работу,
   * просто сам исчезает по таймеру.
   */
  function showDictationToast(message, durationMs) {
    const dur = Number.isFinite(Number(durationMs)) ? Number(durationMs) : 3000;
    try {
      // Устаревший тост диктанта (#toastMessage), если он вдруг есть в разметке.
      const toast = document.getElementById('toastMessage');
      if (toast) {
        toast.textContent = String(message || '');
        toast.style.display = 'block';
        clearTimeout(showDictationToast._timer);
        showDictationToast._timer = setTimeout(() => {
          toast.style.display = 'none';
        }, dur);
        return;
      }
    } catch (e) {
    }
    try {
      // Единый стандартный тост на жёлтом фоне внизу экрана.
      let el = document.getElementById('dictation-toast-notice');
      if (!el) {
        el = document.createElement('div');
        el.id = 'dictation-toast-notice';
        el.className = 'toast-notice';
        // Чтобы плашка гарантированно не перехватывала клики.
        el.style.pointerEvents = 'none';
        document.body.appendChild(el);
      }
      el.textContent = String(message || '');
      clearTimeout(showDictationToast._timer);
      el.classList.remove('visible');
      void el.offsetWidth; // перезапуск CSS-перехода, чтобы тост показался заново
      el.classList.add('visible');
      showDictationToast._timer = setTimeout(() => {
        try { el.classList.remove('visible'); } catch (e) { }
      }, dur);
      return;
    } catch (e) {
    }
    try {
      if (typeof window.showToast === 'function') {
        window.showToast(message);
        return;
      }
    } catch (e) {
    }
    try {
      alert(message);
    } catch (e) {
    }
  }

  /**
   * Привязывает кнопки проигрывания и сохранения аудио пользователя.
   */
  function bindUserAudioButtons() {
    const playBtn = document.getElementById('userAudioPlayButton');
    if (playBtn && playBtn.dataset.boundDictationModal !== '1') {
      playBtn.dataset.boundDictationModal = '1';
      playBtn.addEventListener('click', (e) => {
        try {
          e.preventDefault();
          e.stopPropagation();
        } catch (e0) {
        }
        try {
          if (!dictationModalState.dictationStarted) return;
          const u = dictationModalState._userAudioObjectUrl;
          if (!u) return;
          if (window.AudioManager && typeof window.AudioManager.play === 'function') {
            window.AudioManager.play(playBtn, u);
          }
        } catch (e1) {
        }
      });
    }

    const saveBtn = document.getElementById('userAudioSaveButton');
    if (saveBtn && saveBtn.dataset.boundDictationModal !== '1') {
      saveBtn.dataset.boundDictationModal = '1';
      saveBtn.addEventListener('click', (e) => {
        try {
          e.preventDefault();
          e.stopPropagation();
        } catch (e0) {
        }
        try {
          if (!dictationModalState.dictationStarted) return;
          const u = dictationModalState._userAudioObjectUrl;
          if (!u) return;
          const session = window.__dictationModalActiveSession;
          const filename = buildUserAudioFilename(session);
          const a = document.createElement('a');
          a.href = u;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          try { document.body.removeChild(a); } catch (e1) {}
        } catch (e1) {
        }
      });
    }

    const telegramBtn = document.getElementById('userAudioTelegramButton');
    if (telegramBtn && telegramBtn.dataset.boundDictationModal !== '1') {
      telegramBtn.dataset.boundDictationModal = '1';
      telegramBtn.addEventListener('click', async (e) => {
        try {
          e.preventDefault();
          e.stopPropagation();
        } catch (e0) {
        }
        try {
          if (!dictationModalState.dictationStarted) return;
          const blob = dictationModalState._userAudioBlob;
          if (!blob) return;
          const token = window.UM?.token || localStorage.getItem('jwt_token');
          if (!token) return;
          const session = window.__dictationModalActiveSession;
          const filename = buildUserAudioFilename(session);
          const formData = new FormData();
          formData.append('audio', blob, filename);
          telegramBtn.disabled = true;
          const resp = await fetch('/user/api/telegram/send_audio', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
            },
            body: formData,
          });
          let data = null;
          try { data = await resp.json(); } catch (eJson) {}
          const ok = resp.ok && data && data.success;
          if (ok) {
            showDictationToast('✅ Аудио отправлено в Telegram');
          } else {
            const err = (data && data.error) ? String(data.error) : 'send_failed';
            if (err === 'telegram_not_linked') {
              showDictationToast('⚠️ Telegram не подключен (нужно привязать чат)');
            } else if (err === 'telegram_disabled') {
              showDictationToast('⚠️ Telegram недоступен');
            } else {
              showDictationToast('⚠️ Не удалось отправить аудио в Telegram');
            }
          }
        } catch (e1) {
          showDictationToast('⚠️ Не удалось отправить аудио в Telegram');
        } finally {
          updateUserAudioButtonsFromState();
        }
      });
    }
  }

  function hideCompletionModal() {
    try {
      const completionModal = document.getElementById('completionModal');
      if (completionModal) completionModal.style.display = 'none';
    } catch (e) {
    }
    try {
      const mgr = getMultPlayer();
      if (mgr && typeof mgr.stop === 'function') mgr.stop('multCanvas');
    } catch (e) {
    }
  }

  /**
   * Обновить отображение медальки в шапке диктанта.
   * @param {number} count - количество успешных завершений
   */
  function updateMedalDisplay(count) {
    try {
      const medalEl = document.getElementById('dictationModalMedal');
      const countEl = document.getElementById('dictationModalMedalCount');
      if (!medalEl || !countEl) return;
      const n = Number(count) || 0;
      countEl.textContent = String(n);
      medalEl.style.display = n > 0 ? 'flex' : 'none';
    } catch (e) {
    }
  }

  /**
   * Получить ключ для кеша history_current в localStorage.
   */
  function _historyCurrentCacheKey(userId, dictationId, positions) {
    const posStr = Array.isArray(positions) ? positions.join(',') : '';
    return `history_current:${userId}:${dictationId}:${posStr}`;
  }

  /**
   * Сохранить completionCount в localStorage (кеш для офлайн-режима).
   */
  function _cacheCompletionCount(userId, dictationId, positions, count) {
    try {
      const key = _historyCurrentCacheKey(userId, dictationId, positions);
      const entry = {
        count: Number(count) || 0,
        updatedAt: Date.now(),
      };
      localStorage.setItem(key, JSON.stringify(entry));
    } catch (e) {
      // localStorage может быть переполнен
    }
  }

  /**
   * Прочитать completionCount из localStorage (кеш для офлайн-режима).
   */
  function _getCachedCompletionCount(userId, dictationId, positions) {
    try {
      const key = _historyCurrentCacheKey(userId, dictationId, positions);
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const entry = JSON.parse(raw);
      return Number(entry.count) || 0;
    } catch (e) {
      return null;
    }
  }

  /**
   * Загрузить completionCount из БД (через history_current) и обновить сессию + медальку.
   * Если интернета нет — используем кеш localStorage, затем session.completionCount.
   */
  /**
   * Загрузить количество завершений (completionCount) для текущего диктанта.
   *
   * Режимы работы (приоритет актуальной информации):
   * 1. Если есть интернет — запрашиваем с сервера (БД), кешируем в localStorage.
   * 2. Если сервер недоступен (network error) — используем кеш localStorage.
   * 3. Если кеша нет — оставляем текущее значение session.completionCount.
   */
  async function loadCompletionCount(session) {
    if (!session) return;
    const dictationId = getCurrentDictationIdForDb();
    if (!dictationId) return;

    const selectedSentencePositions = _getSelectedSentencePositions(session);
    const userId = window.UM?.userId || null;

    try {
      const token = window.UM?.token || localStorage.getItem('jwt_token');
      if (!token) return;

      const body = { dictation_id: dictationId };
      if (Array.isArray(selectedSentencePositions) && selectedSentencePositions.length > 0) {
        body.selected_sentence_positions = selectedSentencePositions;
      }

      const resp = await fetch('/api/statistics/success/count_subset', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (resp.ok) {
        const data = await resp.json();
        const count = Number(data.count) || 0;
        session.completionCount = count;
        updateMedalDisplay(count);

        // Кешируем в localStorage для офлайн-доступа
        if (userId) {
          _cacheCompletionCount(userId, dictationId, selectedSentencePositions, count);
        }
        return;
      }
      // Если сервер вернул ошибку — не обновляем, пробуем кеш ниже
    } catch (e) {
      // Нет интернета — пробуем кеш localStorage
    }

    // Режим 2: сервер недоступен — используем кеш localStorage
    if (userId) {
      const cachedCount = _getCachedCompletionCount(userId, dictationId, selectedSentencePositions);
      if (cachedCount != null) {
        session.completionCount = cachedCount;
        updateMedalDisplay(cachedCount);
        return;
      }
    }

    // Режим 3: ничего нет — оставляем текущее значение
    updateMedalDisplay(session.completionCount || 0);
  }
  async function showCompletionModal() {
    const completionModal = document.getElementById('completionModal');
    if (!completionModal) return;

    // Сбрасываем сообщение на значение по умолчанию перед каждым показом
    try {
      const msgEl = document.getElementById('completionMessage');
      if (msgEl) {
        msgEl.textContent = dictationT('completion_modal.message', 'Вы успешно завершили диктант!');
      }
    } catch (eMsgReset) {
    }

    // Помечаем сессию как завершённую — при закрытии диктанта
    // будет очищен кеш сессии (close(true)).
    try {
      const session = window.__dictationModalActiveSession;
      if (session) {
        session.completed = true;
      }
    } catch (eFlag) {
    }

    // Сохраняем время текущего предложения перед показом completion modal,
    // т.к. showCompletionModal может быть вызвана из updateTaskProgressFromSession
    // (через checkText или onRecognitionComplete) до того, как пользователь нажмёт "Далее",
    // и _saveSentenceTime не будет вызвана для последнего предложения.
    try {
      const session = window.__dictationModalActiveSession;
      if (session && typeof _saveSentenceTime === 'function') {
        _saveSentenceTime(session);
      }
    } catch (e0save) {
    }

    try {
      clearInactivityTimer();
    } catch (e0) {
    }

    try {
      stopAllAudios();
    } catch (e1) {
    }

    try {
      dictationModalState._pauseDisabled = true;
    } catch (e1b) {
    }

    try {
      const pp = window.progressPanel;
      if (pp && typeof pp.stopTimer === 'function') pp.stopTimer();
    } catch (e1c) {
    }

    // Останавливаем таймер СЕССИИ тоже. Раньше останавливался только
    // progressPanel, а session.timer продолжал тикать (настенное время),
    // из-за чего getElapsedMs() «раздувал» lead_time после завершения.
    try {
      const session = window.__dictationModalActiveSession;
      if (session && typeof session.stopTimer === 'function') session.stopTimer();
    } catch (e1d) {
    }

    try {
      const rewardIcon = document.getElementById('completionRewardIcon');
      if (rewardIcon) rewardIcon.setAttribute('data-lucide', 'award');
    } catch (e2) {
    }

    // Увеличиваем completionCount в сессии и обновляем медальки
    let completionCountAfter = 0;
    let needSuccessWrite = false;
    try {
      const session = window.__dictationModalActiveSession;
      if (session) {
        // Если завершение произошло по «обходному» пути (кнопка «Далее» /
        // обмен монет), handleActivity мог не выполниться, и successes не был
        // записан в outbox. Проверяем это ДО инкремента и записываем ниже
        // ровно один раз за цикл выполнения.
        try {
          needSuccessWrite = !session._successRecordedThisCycle && _isDictationFullyCompleted(session);
        } catch (eNeedSuccess) {
          needSuccessWrite = false;
        }

        session.completionCount = (Number(session.completionCount) || 0) + 1;
        completionCountAfter = session.completionCount;
        updateMedalDisplay(session.completionCount);

        // Обновляем кеш в localStorage
        try {
          const userId = window.UM?.userId || null;
          const dictationId = getCurrentDictationIdForDb();
          const selectedSentencePositions = _getSelectedSentencePositions(session);
          if (userId && dictationId) {
            _cacheCompletionCount(userId, dictationId, selectedSentencePositions, session.completionCount);
          }
        } catch (eCache) {
          // не критично
        }
      }
    } catch (eCc) {
    }

    try {
      const medalCount = document.getElementById('completionMedalCount');
      if (medalCount) {
        medalCount.textContent = String(completionCountAfter);
        medalCount.style.display = completionCountAfter > 0 ? '' : 'none';
      }
    } catch (e3) {
    }

    // Гарантируем запись successes в outbox, если завершение диктанта прошло
    // без handleActivity (кнопка «Далее» или обмен монет). Тип 'completion'
    // не инкрементирует счётчики, но записывает completionCount → successes.
    if (needSuccessWrite) {
      try {
        const session = window.__dictationModalActiveSession;
        const st = session ? getCurrentSentenceStateFromSession(session) : null;
        const key = (session && typeof session.getCurrentKey === 'function') ? session.getCurrentKey() : null;
        if (session && st && key != null) {
          await handleActivity('completion', st, key, session, 0, 0, 0, 1, completionCountAfter);
        }
      } catch (eSuccessWrite) {
        console.warn('[DM] не удалось записать successes при завершении:', eSuccessWrite);
      }
    }

    try {
      completionModal.style.display = 'flex';
      renderLucide(completionModal);
    } catch (e4) {
    }

    // Кубики кривой забывания: показываем пользователю, где он на прямой Эббингауза
    loadModalMemoryCurve();

    try {
      const resultsBtn = document.getElementById('completionResultsBtn');
      if (resultsBtn && typeof resultsBtn.focus === 'function') {
        // Фокусируем кнопку "Результаты" отложенно (setTimeout),
        // чтобы фокус гарантированно установился ПОСЛЕ всех синхронных операций,
        // которые могут сработать после showCompletionModal (например,
        // updateNavigatorFromSession из checkText или фокус из onRecognitionComplete)
        // и перехватить фокус.
        setTimeout(function () {
          try {
            const cm = document.getElementById('completionModal');
            if (cm && cm.style.display === 'none') return;
            if (typeof resultsBtn.focus === 'function') resultsBtn.focus();
          } catch (eFocus) {
          }
        }, 0);
      }
    } catch (e5) {
    }

    // Автоматическая отправка отчёта в Telegram при успешном завершении диктанта
    try {
      const session = window.__dictationModalActiveSession;
      if (session && typeof autoSendTeacherReportAfterSuccess === 'function') {
        const allKeys = session.content ? session.content.getAllKeys() : [];
        let totalPerfect = 0;
        let totalCorrected = 0;
        let totalAudio = 0;
        let totalErrors = 0;
        const sentencesData = [];

        for (const key of allKeys) {
          const st = session.getState(key);
          const p = Number(st.number_of_perfect) || 0;
          const c = Number(st.number_of_corrected) || 0;
          const a = Number(st.number_of_audio) || 0;
          const er = Number(st.mistake_count) || 0;

          totalPerfect += p;
          totalCorrected += c;
          totalAudio += a;
          totalErrors += er;

          const tac = Number(st.text_activity_count) || 0;
          if (p > 0 || c > 0 || a > 0) {
            sentencesData.push({
              sentence_key: key,
              perfect_count: p,
              corrected_count: c,
              audio_count: a,
              attempts_total: 0,
              mistake_count: er,
              text_activity_count: tac,
              selection_state: st.selection_state || 'unchecked',
            });
          }
        }

        // Единый источник времени — сумма времени по предложениям (time_count),
        // ровно то, что уходит в lead_time (history_by_day) для «Отчёта по диктантам».
        let totalTimeMs = 0;
        try {
          totalTimeMs = _getSessionSentenceTimeTotalMs(session) || 0;
        } catch (e) {
          totalTimeMs = session.timer ? (session.timer.accumulatedMs || 0) : 0;
        }
        const nowMs = Date.now();
        const tzOffsetMin = -new Date().getTimezoneOffset();

        // Собираем settingsJson из данных, доступных в контексте модального окна
        let modalSettingsJson = null;
        try {
          const seq = typeof getPlaySequenceStartValue === 'function' ? getPlaySequenceStartValue() : (window.playSequenceStart != null ? String(window.playSequenceStart) : 'oto');
          const repeatsEl = document.getElementById('modal-audioRepeatsInput');
          const repeats = repeatsEl && repeatsEl.value != null && String(repeatsEl.value).trim() ? String(repeatsEl.value).trim() : '3';
          modalSettingsJson = JSON.stringify({
            audio: {
              start: seq,
              repeats: repeats,
            },
          });
        } catch (eSettings) {
          modalSettingsJson = null;
        }

        // Собираем totalChars и moneyEarned для отчёта
        let totalChars = 0;
        let totalMoneyEarned = 0;
        for (const key of allKeys) {
          const st = session.getState(key);
          totalChars += Number(st.number_of_characters) || 0;
          totalMoneyEarned += Number(st.money_earned) || 0;
        }

        const selectedSentencePositions = _getSelectedSentencePositions(session);

        autoSendTeacherReportAfterSuccess({
          completionCountAfter: completionCountAfter,
          errorWords: null,
          perfectCount: totalPerfect,
          correctedCount: totalCorrected,
          audioCount: totalAudio,
          attemptsTotal: 0,
          errorCount: totalErrors,
          timeMs: totalTimeMs,
          completedAtMs: nowMs,
          completedAtTzOffsetMin: tzOffsetMin,
          sentencesData: sentencesData,
          settingsJson: modalSettingsJson,
          totalChars: totalChars,
          moneyEarned: totalMoneyEarned,
          dateStartIso: session.dateStart || null,
          selectedSentencePositions: selectedSentencePositions,
        });
      }
    } catch (e6) {
    }

    // Сначала устанавливаем слушатель события рекорда (до enqueueActivity с completionCount,
    // т.к. enqueueActivity диспатчит событие рекорда через _checkAndSaveRecord)
    try {
      const recordHandler = function(e) {
        try {
          const detail = e.detail || {};
          if (detail.is_record) {
            const msgEl = document.getElementById('completionMessage');
            if (msgEl) {
              if (detail.is_first) {
                msgEl.textContent = dictationT('completion_modal.record_first', '🏆 Новый рекорд! Это ваш лучший результат!');
              } else {
                msgEl.textContent = dictationT('completion_modal.record_again', '🏆 Новый рекорд! Вы побили свой предыдущий лучший результат!');
              }
            }
            // Обновляем лейбл рекорда под заголовком
            _updateDictationRecordLabel();
          }
        } catch (eInner) {
        }
        document.removeEventListener('dictation-record', recordHandler);
      };
      document.addEventListener('dictation-record', recordHandler);
      // Таймаут на случай, если событие не пришло
      setTimeout(function() {
        document.removeEventListener('dictation-record', recordHandler);
      }, 10000);
    } catch (e9) {
    }

    // Запуск мультфильма победы ПЕРВЫМ — без ожидания сетевых запросов,
    // чтобы не было задержки между появлением окна и стартом анимации.
    // Номер мультфильма определяется количеством побед, которое уже подсчитано
    // выше (completionCountAfter) до показа окна победы.
    try {
      const mgr = getMultPlayer();
      if (mgr && typeof mgr.play === 'function') {
        mgr.play('multCanvas', completionCountAfter);
      }
    } catch (eMult) {
      console.error('[DM] Не удалось запустить мультфильм победы:', eMult);
    }

    // Success уже отправлен в последнем activity (звезда/полузвезда/аудио)
    // с параметрами completionCount=1 и successNumber.
    // Здесь принудительно отправляем всё накопленное (flushAll) в фоне,
    // НЕ блокируя показ мультфильма (запущен выше).
    try {
      const ob = window.OutboxBatcher;
      if (ob && typeof ob.flushAll === 'function') {
        ob.flushAll().catch((eFlush) => { console.warn('[DM] flushAll error:', eFlush); });
      }
    } catch (e7) {
    }

    // Уведомляем панель статистики «Время / Деньги» об обновлении,
    // а рабочий стол — о необходимости обновить медальку конкретной карточки.
    // Для полного диктанта (без выбранного подмножества предложений) передаём
    // уже посчитанный count — рабочий стол обновит медальку мгновенно, без сети.
    try {
      const completedId = getCurrentDictationIdForDb();
      const session = window.__dictationModalActiveSession;
      const positions = session ? _getSelectedSentencePositions(session) : null;
      const isFull = !Array.isArray(positions) || positions.length === 0;
      // Запоминаем только ПОЛНОЕ завершение; для подмножества сбрасываем, чтобы
      // при закрытии не подставить устаревший count от предыдущего полного прохода.
      dictationModalState._lastFullCompletion = (isFull && completedId)
        ? { dictationId: completedId, count: completionCountAfter }
        : null;
      document.dispatchEvent(new CustomEvent('dictation-completed', {
        detail: {
          dictationId: completedId,
          isFull: isFull,
          count: (isFull ? completionCountAfter : null),
        },
      }));
    } catch (e8) {
    }

  }

  function setupCompletionModalHandlers() {
    const completionModal = document.getElementById('completionModal');
    const exitBtn = document.getElementById('completionExitBtn');
    const resultsBtn = document.getElementById('completionResultsBtn');
    const closeBtn = document.getElementById('completionCloseBtn');
    if (!completionModal || !exitBtn) return;

    // Фокус-ловушка: Tab перемещает фокус между "Крестик", "Результаты" и "Выйти"
    // и обратно, не уходя на элементы под модальным окном.
    try {
      if (completionModal.dataset.boundFocusTrap !== '1') {
        completionModal.dataset.boundFocusTrap = '1';
        completionModal.addEventListener('keydown', (e) => {
          try {
            if (completionModal.style.display === 'none') return;
            if (!e || e.key !== 'Tab') return;
            const cBtn = document.getElementById('completionCloseBtn');
            const rBtn = document.getElementById('completionResultsBtn');
            const eBtn = document.getElementById('completionExitBtn');
            const focusables = [cBtn, rBtn, eBtn].filter(Boolean);
            if (!focusables.length) return;
            const active = document.activeElement;
            const idx = focusables.indexOf(active);

            if (e.shiftKey) {
              if (idx <= 0) {
                e.preventDefault();
                focusables[focusables.length - 1].focus();
              }
            } else {
              if (idx === focusables.length - 1 || idx === -1) {
                e.preventDefault();
                focusables[0].focus();
              }
            }
          } catch (eTrap) {
          }
        });
      }
    } catch (e) {
    }

    try {
      if (completionModal.dataset.boundDictafanCompletionModal !== '1') {
        completionModal.dataset.boundDictafanCompletionModal = '1';
        completionModal.addEventListener('click', (e) => {
          try {
            if (e && e.target === completionModal) {
              return;
            }
          } catch (e2) {
          }
        });
      }
    } catch (e) {
    }

    try {
      if (closeBtn && closeBtn.dataset.boundDictafanCompletionModal !== '1') {
        closeBtn.dataset.boundDictafanCompletionModal = '1';
        closeBtn.addEventListener('click', () => {
          // Просто закрываем модалку победы БЕЗ перерисовки и БЕЗ сброса
          // текущего задания: пользователь возвращается на последнее
          // выполненное предложение и может сохранить/отправить аудио.
          hideCompletionModal();
        });
      }
    } catch (e) {
    }

    try {
      if (resultsBtn && resultsBtn.dataset.boundDictafanCompletionModal !== '1') {
        resultsBtn.dataset.boundDictafanCompletionModal = '1';
        resultsBtn.addEventListener('click', () => {
          hideCompletionModal();
          try {
            const session = window.__dictationModalActiveSession;
            if (session) {
              renderStartModalSentencesTable(session);
              dictationModalState.startModalContext = 'success';
              showStartModal();
              updateNavigatorFromSession(session);
            }
          } catch (e1) {
          }
        });
      }
    } catch (e) {
    }

    try {
      if (exitBtn.dataset.boundDictafanCompletionModal !== '1') {
        exitBtn.dataset.boundDictafanCompletionModal = '1';
        exitBtn.addEventListener('click', async () => {
          hideCompletionModal();
          try {
            // clearSession=true — удаляем сессию из store и IDB,
            // чтобы при повторном открытии не подхватывалась старая
            await close(true);
          } catch (e0) {
          }
        });
      }
    } catch (e) {
    }
  }

  /**
   * Сбрасывает UI предложения (поле ввода, подсветку ошибок, кнопки) на основе состояния сессии.
   * mistake_count_current сбрасывается в 0 (см. строку ~1064).
   * @param {Object} session - сессия диктанта
   */
  function renderSentenceExplanation(session) {
    try {
      const el = document.getElementById('userInputExplanation');
      if (!el) return;
      const view = getCurrentSentenceViewFromSession(session);
      const explanation = view ? String(view.explanation != null ? view.explanation : '') : '';

      // В режиме «только текст» при включённой «подсказке перевода» показываем перевод
      // над полем ввода, склеивая его с per-sentence explanation.
      let translation = '';
      if (getExerciseMode() === 'no-record' && getExerciseHintTranslation()) {
        translation = view ? String(view.text_translation != null ? view.text_translation : (view.translation != null ? view.translation : '')) : '';
      }

      const parts = [];
      if (translation) parts.push(translation);
      if (explanation) parts.push(explanation);
      const text = parts.join(' — ');
      if (text) {
        el.textContent = text;
        el.style.display = 'block';
      } else {
        el.textContent = '';
        el.style.display = 'none';
      }
    } catch (e) {
    }
  }

  function resetSentenceUiFromSession(session) {
    // При переходе на другое предложение очищаем последнюю запись пользователя:
    // blob больше недоступен (кнопки становятся серыми), чтобы не накапливать blob'ы.
    try {
      clearUserAudioBlob();
    } catch (eClearAudio) {
    }
    try {
      // Пояснение к предложению показываем над полем ввода (если оно задано)
      try {
        renderSentenceExplanation(session);
      } catch (eExpl) {
      }
      // If user navigates to an already completed sentence, show it as completed instead of
      // wiping the input/state. (Repeat button starts a new attempt and will reset anyway.)
      const view = getCurrentSentenceViewFromSession(session);
      const st0 = getCurrentSentenceStateFromSession(session);
      const perfect0 = Number(st0 && st0.number_of_perfect) || 0;
      const corrected0 = Number(st0 && st0.number_of_corrected) || 0;
      const isCompletedText = (perfect0 >= 1);
      if (view && isCompletedText) {
        const originalText = String(view.text_original != null ? view.text_original : (view.text != null ? view.text : ''));
        const translationText = String(view.text_translation != null ? view.text_translation : (view.translation != null ? view.translation : ''));

        try {
          const input = document.getElementById('userInput');
          if (input) {
            input.textContent = originalText;
            input.setAttribute('contenteditable', 'false');
          }
        } catch (e0c0) {
        }

        try {
          const correct = document.getElementById('correctAnswer');
          if (correct) {
            correct.textContent = translationText;
            correct.style.display = 'block';
            try {
              correct.style.color = 'var(--color-button-text-gray)';
            } catch (e0c1) {
            }
          }
        } catch (e0c2) {
        }

        try {
          setCheckButtonState('star');
        } catch (e0c3) {
        }

        try {
          updateAudioUserPanelVisibilityFromSession(session);
        } catch (e0c4) {
        }

        try {
          applyExerciseMode(session);
        } catch (e0c5) {
        }

        // Если предложение полностью выполнено (звезда + аудио в зависимости от режима),
        // останавливаем таймер — пользователь больше ничего не может сделать в этом предложении.
        try {
          const completion = computeSentenceCompletionState(st0);
          if (completion.textOk && completion.audioOk) {
            _pauseDictationTimer();
          }
        } catch (e0comp) {
        }

        return;
      }
    } catch (e0completed) {
    }

    // Сбрасываем флаг _completionShown при переходе на новое предложение.
    // Это нужно, чтобы при завершении всех предложений (allDictationCompleted)
    // модалка victory могла появиться, даже если updateTaskProgressFromSession
    // уже пыталась её показать ранее (но не показала из-за открытой start-modal).
    try {
      dictationModalState._completionShown = false;
    } catch (eResetCompletion) {
    }

    // Если мы сбрасываем UI для нового предложения (не выполненного),
    // возобновляем таймер — он мог быть остановлен при завершении предыдущего предложения.
    try {
      _resumeDictationTimer();
    } catch (eResume) {
    }

    try {
      const st = getCurrentSentenceStateFromSession(session);
      if (st) {
        st.mistake_count_current = 0;
        // Сбрасываем audio_activity50_count при смене предложения,
        // чтобы счётчик 50-80% записей начинался с 0 для нового предложения.
        st.audio_activity50_count = 0;
        // Сбрасываем маркер последней проверки: при новой попытке (повтор/смена
        // предложения) повторная проверка без изменений снова должна быть заблокирована,
        // но уже для нового текста.
        st._lastCheckedUserTextNorm = null;
        st._lastCheckHadErrors = false;
      }
    } catch (e0) {
    }

    try {
      const view = getCurrentSentenceViewFromSession(session);
      if (view) view._textAllCorrect = false;
    } catch (e0x) {
    }

    try {
      const st = getCurrentSentenceStateFromSession(session);
      if (st) st._textAllCorrect = false;
    } catch (e0y) {
    }

    try {
      const view = getCurrentSentenceViewFromSession(session);
      if (view) view._charsAddedThisAttempt = false;
    } catch (e0c) {
    }
    try {
      const st = getCurrentSentenceStateFromSession(session);
      if (st) st._charsAddedThisAttempt = false;
    } catch (e0d) {
    }

    try {
      const input = document.getElementById('userInput');
      if (input) input.setAttribute('contenteditable', 'true');
    } catch (e0x) {
    }

    try {
      const el = document.getElementById('errorCountLabel');
      const len = _ensureExpectedCharsLen(session);
      if (el) el.textContent = len > 0 ? `0/${len}` : '';
    } catch (e1) {
    }

    try {
      setCheckButtonState('ready');
    } catch (e2) {
    }

    try {
      const input = document.getElementById('userInput');
      if (input) input.textContent = '';
    } catch (e3) {
    }

    try {
      const correct = document.getElementById('correctAnswer');
      if (correct) {
        correct.textContent = '';
        correct.style.display = 'none';
      }
      // Сбрасываем слепок подсказки с ошибками при смене предложения/попытке.
      dictationModalState._correctAnswerShownTextNorm = null;
    } catch (e4) {
    }

    try {
      // Сбрасываем кнопку "Проверить-повторить" в исходное состояние (ready)
      setCheckButtonState('ready');
    } catch (e5a) {
    }

    try {
      updateAudioUserPanelVisibilityFromSession(session);
    } catch (e5) {
    }

    try {
      applyExerciseMode(session);
    } catch (e6) {
    }

  }

  try {
    // Wrap existing global navigation functions (if any) so reward cycles work even when
    // legacy scripts define startGame/nextSentence/previousSentence before this file.
    {
      const prevStartGame = typeof window.startGame === 'function' ? window.startGame : null;
      window.startGame = () => {
        try { startNewRewardCycle(); } catch (e00c) {}
        if (prevStartGame) {
          try { return prevStartGame(); } catch (e0) { return; }
        }
        try {
          const session = window.__dictationModalActiveSession;
          if (session) {
            try { dictationModalState.dictationStarted = true; } catch (e0) {}
            // Устанавливаем дату и время начала диктанта (локальная дата+время).
            // _ensureDateStart устанавливает dateStart только если его нет — это позволяет различать:
            //   - Продолжить (continue): dateStart уже есть, не меняем
            //   - Новая игра / СТАРТ после сброса: dateStart сброшен в null,
            //     поэтому устанавливается новая дата
            _ensureDateStart(session);
            // Время НЕ стартуем здесь. По требованию: отсчёт начинается только с
            // первой набранной буквы (или первой аудиозаписи). До этого пользователь
            // считается бездельничающим, поэтому таймер останавливаем и ждём первую
            // активность (см. _autoResumeTimer).
            try { dictationModalState._timeStarted = false; } catch (e0ts) {}
            _pauseDictationTimer();
            try { resetInactivityTimer(); } catch (e2) {}
            try {
              const m = document.getElementById('start-modal');
              if (m) m.style.display = 'none';
            } catch (e3) {}
            session.ensureDefaultSelection();
            // Переходим на первое предложение, которое ещё не закрыто (нет звезды или не закрыт микрофон)
            session.currentSelectedIndex = findFirstIncompleteIndex(session);
            try { resetSentenceUiFromSession(session); } catch (e00) {}
            // Запоминаем время старта первого предложения
            try { _initSentenceTime(session); } catch (e0t) {}
            // Обновляем информацию о диктанте (теперь известна дата старта)
            try { updateDictationSessionInfo(session); } catch (eInfo) {}
            updateNavigatorFromSession(session);
          }
        } catch (e0) {
        }
      };

      const prevNextSentence = typeof window.nextSentence === 'function' ? window.nextSentence : null;
      window.nextSentence = () => {
        try { startNewRewardCycle(); } catch (e00c) {}
        if (prevNextSentence) {
          try { return prevNextSentence(); } catch (e0) { return; }
        }
        try {
          const session = window.__dictationModalActiveSession;
          if (!session) return;
          // Сохраняем время текущего предложения перед уходом
          try { _saveSentenceTime(session); } catch (e0st) {}
          // Сохраняем сессию в IDB (кеш состояния диктанта) — моментально, без очереди
          try { _persistSessionToIdb(); } catch (e0ps) {}
          
          // Проверяем, все ли предложения завершены.
          // Если все — показываем completion modal, не переходя на следующее.
          try {
            const allKeys = session.activeKeys && session.activeKeys.length > 0
              ? session.activeKeys
              : (session.content ? session.content.getAllKeys() : []);
            if (Array.isArray(allKeys) && allKeys.length > 0) {
              let allDone = true;
              for (const k of allKeys) {
                const st = session.getState ? session.getState(k) : null;
                if (!st) { allDone = false; break; }
                const { textOk, audioOk } = computeSentenceCompletionState(st);
                if (!textOk || !audioOk) { allDone = false; break; }
              }
              if (allDone && dictationModalState.dictationStarted && !dictationModalState._completionShown) {
                dictationModalState._completionShown = true;
                showCompletionModal();
                return;
              }
            }
          } catch (eAllCheck) {
          }
          
          // Переходим на следующее предложение, которое ещё не закрыто (нет звезды или не закрыт микрофон)
          const prevIdx = session.currentSelectedIndex != null ? session.currentSelectedIndex : 0;
          goNextIncomplete(session);
          const newIdx = session.currentSelectedIndex != null ? session.currentSelectedIndex : 0;
          // Если перейти некуда (индекс не изменился) — ничего не делаем:
          // не перерисовываем предложение и не сбрасываем записанное аудио
          // (важно после закрытия модалки победы крестиком на последнем предложении).
          if (newIdx === prevIdx) return;
          try { resetSentenceUiFromSession(session); } catch (e00) {}
          // Запоминаем время старта нового предложения
          try { _initSentenceTime(session); } catch (e0it) {}
          updateNavigatorFromSession(session);
        } catch (e) {
        }
      };

      const prevPrevSentence = typeof window.previousSentence === 'function' ? window.previousSentence : null;
      window.previousSentence = () => {
        try { startNewRewardCycle(); } catch (e00c) {}
        if (prevPrevSentence) {
          try { return prevPrevSentence(); } catch (e0) { return; }
        }
        try {
          const session = window.__dictationModalActiveSession;
          if (!session) return;
          // Сохраняем время текущего предложения перед уходом
          try { _saveSentenceTime(session); } catch (e0st) {}
          // Сохраняем сессию в IDB (кеш состояния диктанта) — моментально, без очереди
          try { _persistSessionToIdb(); } catch (e0ps) {}
          session.goPrev();
          try { resetSentenceUiFromSession(session); } catch (e00) {}
          // Запоминаем время старта нового предложения
          try { _initSentenceTime(session); } catch (e0it) {}
          updateNavigatorFromSession(session);
        } catch (e) {
        }
      };
    }
    if (typeof window.checkText !== 'function') {
      window.checkText = async () => {
        try {
          if (!dictationModalState.dictationStarted) {
            return;
          }
        } catch (e0) {
        }

        // В режимах p3 и p4 проверка текста не используется
        try {
          const mode = getExerciseMode();
          if (mode === 'audio-only') return;
        } catch (e0mode) {
        }

        const session = window.__dictationModalActiveSession;
        if (!session) return;

        const view = getCurrentSentenceViewFromSession(session);
        if (!view) return;

        // Если текст уже засчитан как правильный (allCorrect), не даём
        // повторно запускать проверку — это предотвращает дублирование
        // кружков активности (text_activity_count) при повторном нажатии Enter.
        try {
          const st = getCurrentSentenceStateFromSession(session);
          if (st && st._textAllCorrect) return;
        } catch (e0pre) {
        }
        try {
          if (view._textAllCorrect) return;
        } catch (e0pre2) {
        }

        // Блокируем повторную проверку без изменений, если предыдущая проверка
        // завершилась ошибками: ошибки уже зарегистрированы, а повторный клик
        // по «Проверить» (или залипшая клавиша Enter) не должен регистрировать
        // их снова, пока пользователь не изменит текст.
        {
          const stPre = getCurrentSentenceStateFromSession(session);
          if (stPre && stPre._lastCheckHadErrors) {
            try {
              if (typeof normalizeForCheck !== 'function') {
                const checkerPre = dictationModalState._typoChecker;
                if (checkerPre && typeof checkerPre.normalizeForMinLength === 'function') {
                  window.normalizeForCheck = (t) => checkerPre.normalizeForMinLength(String(t || ''));
                }
              }
              if (typeof window.normalizeForCheck === 'function') {
                const curNorm = window.normalizeForCheck(document.getElementById('userInput') ? String(document.getElementById('userInput').textContent || '') : '');
                if (stPre._lastCheckedUserTextNorm != null && curNorm === stPre._lastCheckedUserTextNorm) {
                  showDictationToast('Исправь ошибки в тексте, затем проверь снова', 3000);
                  return;
                }
              }
            } catch (eGuard) {
            }
          }
        }

        const originalText = String(view.text_original != null ? view.text_original : (view.text != null ? view.text : ''));
        const userInputEl = document.getElementById('userInput');
        const userText = userInputEl ? String(userInputEl.textContent || '') : '';

        let langOrig = '';
        try {
          const dictationData = document.getElementById('dictation-data');
          langOrig = dictationData ? String(dictationData.getAttribute('data-language-original') || '').trim() : '';
        } catch (e1) {
        }

        let checker = null;
        try {
          checker = dictationModalState._typoChecker;
        } catch (e2) {
        }
        if (!checker) {
          try {
            if (window.ПроверкаНаОшибки) {
              checker = new window.ПроверкаНаОшибки();
              dictationModalState._typoChecker = checker;
            }
          } catch (e3) {
          }
        }
        if (!checker || typeof checker.analyze !== 'function') return;

        let renderer = null;
        try {
          renderer = dictationModalState._typoRenderer;
        } catch (e10) {
        }
        if (!renderer) {
          try {
            if (window.РендерПроверки) {
              renderer = new window.РендерПроверки(checker);
              dictationModalState._typoRenderer = renderer;
            }
          } catch (e11) {
          }
        }

        // prevPerfect/prevCorrected читаем из st (сохраняется между вызовами),
        // т.к. view пересоздаётся при каждом getSentenceView().
        let prevPerfect = 0;
        let prevCorrected = 0;
        try {
          const st = getCurrentSentenceStateFromSession(session);
          if (st) {
            prevPerfect = Number(st.number_of_perfect) || 0;
            prevCorrected = Number(st.number_of_corrected) || 0;
          } else {
            prevPerfect = Number(view.number_of_perfect) || 0;
            prevCorrected = Number(view.number_of_corrected) || 0;
          }
        } catch (ePC) {
          prevPerfect = Number(view.number_of_perfect) || 0;
          prevCorrected = Number(view.number_of_corrected) || 0;
        }

        let requiredPassedStarHalf = null;
        try {
          const el = document.getElementById('modal-requiredPassedStarHalfInput');
          if (el && el.value != null && String(el.value).trim()) {
            requiredPassedStarHalf = Number(el.value);
          }
        } catch (e4) {
        }

        let totalMistakeCount = 0;
        let textAttemptCount = 0;
        try {
          const st = getCurrentSentenceStateFromSession(session);
          if (st) {
            totalMistakeCount = Number(st.mistake_count) || 0;
            // Используем mistake_count_current — он уже правильно инкрементируется
            // при каждой проверке с ошибками (см. строки ~1472-1476) и сбрасывается
            // в 0 при повторе (см. строку ~1064).
            textAttemptCount = Number(st.mistake_count_current) || 0;
          }
        } catch (eMC) {
        }

        const res = checker.analyze({
          originalText,
          userText,
          langOriginal: langOrig,
          textAttemptCount,
          prevPerfect,
          prevCorrected,
          requiredPassedStarHalf,
          totalMistakeCount,
          checkCase: getCheckCaseSetting(),
          checkPunctuation: getCheckPunctuationSetting(),
        });

        try {
          // Сообщение об ошибке ввода показываем стандартным тостом (жёлтая плашка
          // внизу экрана на 5 секунд), как и прочие всплывающие уведомления.
          // Лейбл #userInputNotice под полем ввода не трогаем — он используется
          // для других целей.
          if (res && res.okToCheck === false && res.noticeMessage) {
            showDictationToast(String(res.noticeMessage), 5000);
          }
        } catch (e5) {
        }

        if (!res || res.okToCheck === false) return;

        // Запоминаем результат проверки, чтобы блокировать повторную проверку
        // без изменений текста (защита от «залипания» Enter / двойного клика).
        try {
          const stGuard = session && view && view.key != null ? session.getState(String(view.key)) : null;
          if (stGuard) {
            let normForGuard = null;
            try {
              if (checker && typeof checker.normalizeForMinLength === 'function') {
                normForGuard = checker.normalizeForMinLength(userText);
              }
            } catch (eNorm) {
            }
            stGuard._lastCheckedUserTextNorm = normForGuard;
            stGuard._lastCheckHadErrors = !!(res && !res.allCorrect);
          }
        } catch (eGuardSave) {
        }

        try {
          const expectedLen = _ensureExpectedCharsLen(session);
          if (expectedLen > 0) {
            const stForChars = session && view && view.key != null ? session.getState(String(view.key)) : null;
            const already = !!(view && view._charsAddedThisAttempt);
            if (!already) {
              view._charsAddedThisAttempt = true;
              if (stForChars) stForChars._charsAddedThisAttempt = true;
              if (stForChars) {
                stForChars.number_of_characters = (Number(stForChars.number_of_characters) || 0) + expectedLen;
              }
            }
          }
        } catch (eChars) {
        }

        try {
          const inputField = document.getElementById('userInput');
          if (inputField) {
            if (res && res.allCorrect) {
              // Идеальное состояние: показываем эталонный текст без подсветки ошибок.
              // Это покрывает и случай, когда различия были только в пробелах —
              // ввод переводится в "идеальное состояние", как при звезде/полузвезде/активности.
              inputField.textContent = originalText;
            } else if (
              renderer &&
              typeof renderer.renderToEditable === 'function' &&
              Array.isArray(res.verified) &&
              res.verified.length
            ) {
              renderer.renderToEditable(res.verified, inputField);
            }
          }
        } catch (e12) {
        }

        try {
          const correctAnswerDiv = document.getElementById('correctAnswer');
          if (renderer && typeof renderer.renderResult === 'function' && correctAnswerDiv) {
            renderer.renderResult(originalText, res.verified, correctAnswerDiv);
            if (!res.allCorrect) {
              correctAnswerDiv.style.display = 'block';
              try {
                // Запоминаем нормализованный текст, при котором показана подсказка
                // с ошибками. Подсказка будет скрыта только когда пользователь
                // реально изменит текст, а не при повторном Enter/клике.
                let shownNorm = null;
                try {
                  if (checker && typeof checker.normalizeForMinLength === 'function') {
                    shownNorm = checker.normalizeForMinLength(userText);
                  }
                } catch (eNorm) {
                }
                dictationModalState._correctAnswerShownTextNorm = shownNorm;
              } catch (e0h) {
              }
            }
          }
        } catch (e13) {
        }

        try {
          const inputField = document.getElementById('userInput');
          if (inputField) {
            if (res && res.allCorrect) {
              inputField.setAttribute('contenteditable', 'false');
            } else {
              inputField.setAttribute('contenteditable', 'true');
            }
          }
        } catch (e13b) {
        }

        try {
          if (res && !res.allCorrect) {
            const stForErr = session && view && view.key != null ? session.getState(String(view.key)) : null;
            const prevAttemptsWithErrors = Number(stForErr && stForErr.mistake_count_current) || 0;
            const nextAttemptsWithErrors = prevAttemptsWithErrors + 1;
            if (stForErr) stForErr.mistake_count_current = nextAttemptsWithErrors;
            const el = document.getElementById('errorCountLabel');
            const expectedLen = _ensureExpectedCharsLen(session);
            if (el) {
              if (expectedLen > 0) el.textContent = `${nextAttemptsWithErrors}/${expectedLen}`;
              else el.textContent = nextAttemptsWithErrors > 0 ? String(nextAttemptsWithErrors) : '';
            }
          }
        } catch (e6) {
        }

        try {
          if (res && res.allCorrect) {
            view.number_of_perfect = res.nextPerfect;
            view.number_of_corrected = res.nextCorrected;
            if (res.starOutcome === 'perfect') {
              setCheckButtonState('star');
            } else if (res.starOutcome === 'half' || res.starOutcome === 'corrected') {
              setCheckButtonState('half');
            } else {
              // Текст исправлен, но результат — activity (2+ проверок с ошибками).
              // Показываем оранжевую кнопку "Повторить набор текста".
              setCheckButtonState('repeat_activity');
            }
          } else {
            setCheckButtonState('ready');
          }
        } catch (e7b) {
        }

        try {
          const key = view && view.key != null ? String(view.key) : '';
          if (key && session && typeof session.getState === 'function') {
            const st = session.getState(key);
            const prevAllCorrect = !!(st && st._textAllCorrect);
            const prevPerfectSt = Number(st && st.number_of_perfect) || 0;
            const prevCorrectedSt = Number(st && st.number_of_corrected) || 0;

            try {
              st._textAllCorrect = !!(res && res.allCorrect);
              view._textAllCorrect = !!(res && res.allCorrect);
            } catch (e0ac) {
            }

            try {
              if (res && res.allCorrect) {
                // Берём максимум из предыдущего и нового результата.
                // Звезда > полузвезды > активности.
                // Если уже была звезда — оставляем звезду.
                // Если была полузвезда, а новый результат не звезда — оставляем полузвезду.
                const hadPerfect = Number(st.number_of_perfect) >= 1;
                const hadCorrected = Number(st.number_of_corrected) > 0;
                const newPerfect = Number(res.nextPerfect) || 0;
                const newCorrected = Number(res.nextCorrected) || 0;

                if (hadPerfect) {
                  // Уже есть звезда — ничего не меняем
                } else if (hadCorrected && newPerfect < 1) {
                  // Была полузвезда, новый результат не звезда — оставляем полузвезду
                  st.number_of_corrected = 1;
                  st.number_of_perfect = 0;
                } else {
                  // Новый результат выше или равен предыдущему
                  st.number_of_perfect = newPerfect;
                  st.number_of_corrected = newCorrected;
                }

                const prevOutcome = st && st._lastStarOutcome != null ? String(st._lastStarOutcome) : '';
                const nextOutcome = res.starOutcome != null ? String(res.starOutcome) : '';

                const cycleId = Number(dictationModalState.rewardCycleId) || 0;
                const paidCycleId = Number(st && st._paidTextRewardCycleId) || 0;

                let reward = 0;
                const perfectNow = Number(st && st.number_of_perfect) || 0;
                const correctedNow = Number(st && st.number_of_corrected) || 0;
                if (perfectNow >= 1) {
                  reward = getPricingValue('star_reward', 3);
                } else if (correctedNow > 0) {
                  reward = getPricingValue('half_star_reward', 2);
                } else {
                  // Активность — больше 1 ошибки, текст исправлен
                  reward = getPricingValue('text_activity_reward', 1);
                  try {
                    st.text_activity_count = (Number(st.text_activity_count) || 0) + 1;
                  } catch (e0ac0) {
                  }
                }

                // Начисляем деньги только если reward > 0 и ещё не платили за этот цикл.
                // Условие cycleId > 0 убрано: деньги начисляются за каждую звезду/полузвезду,
                // независимо от номера цикла. Защита от дублей — только paidCycleId !== cycleId.
                let moneyToAdd = 0;
                if (reward > 0 && paidCycleId !== cycleId) {
                  try {
                    st.money_count = (Number(st.money_count) || 0) + reward;
                    st.money_earned = (Number(st.money_earned) || 0) + reward;
                  } catch (e0ac1) {
                  }
                  st._paidTextRewardCycleId = cycleId;
                  moneyToAdd = reward;
                  try {
                    playUiSound('coins_plus_audio');
                  } catch (e0sa) {
                  }
                }

                // handleActivity вызывается ВСЕГДА при allCorrect, независимо от награды.
                // Каждое действие (звезда/полузвезда) должно отправляться в outbox.
                const typeActivity = perfectNow >= 1 ? 'perfect' : (correctedNow > 0 ? 'corrected' : 'activity');
                if (typeActivity) {
                  // Дельта: символы за эту попытку
                  const charsThisAttempt = _ensureExpectedCharsLen(session);
                  // Дельта: ошибки за эту попытку (mistake_count_current сбрасывается при resetSentenceUiFromSession)
                  const mistakesThisAttempt = Number(st && st.mistake_count_current) || 0;

                  // Проверяем, будет ли это действие последним (завершает ли диктант).
                  let compCount = 0;
                  let succNumber = 0;
                  try {
                    if (_isDictationFullyCompleted(session)) {
                      compCount = 1;
                      succNumber = (Number(session.completionCount) || 0) + 1;
                    }
                  } catch (eCompDetect) {
                  }

                  await handleActivity(typeActivity, st, key, session, moneyToAdd, mistakesThisAttempt, charsThisAttempt, compCount, succNumber);
                }

                if (nextOutcome && nextOutcome !== prevOutcome) {
                  st._lastStarOutcome = nextOutcome;
                }

                // После обновления результата текста проверяем, выполнен ли
                // академический минимум для предложения. Если да — обновляем
                // кнопку "Далее" и ставим таймер на паузу.
                try {
                  const completion = computeSentenceCompletionState(st);
                  if (completion.textOk && completion.audioOk) {
                    updateNextButtonVisibilityFromSession(session);
                    _pauseDictationTimer();
                  }
                } catch (eComp) {
                }
              }
            } catch (e0star) {
            }

            // Обновляем строку в таблице стартового модального окна (ПОСЛЕ обновления всех полей st)
            try {
              updateStartModalSentenceRow(session, key);
            } catch (eRow) {
            }
            try {
              if (view && view.mistake_count != null) st.mistake_count = view.mistake_count;
            } catch (e0) {
            }

            try {
              if (res && !res.allCorrect) {
                if (st && st.mistake_count_current != null) {
                  st.mistake_count_current = (Number(st.mistake_count_current) || 0);
                }
              }
            } catch (e0b) {
            }
            try {
              // Rewards are paid in the block above (res.allCorrect), once per reward cycle.
            } catch (e2) {
            }

            try {
              if (res && !res.allCorrect) {
                st.mistake_count = (Number(st.mistake_count) || 0) + 1;
                view.mistake_count = st.mistake_count;
              }
            } catch (e3) {
            }

            try {
              if (res && res.allCorrect) {
              }
            } catch (e3b) {
            }
          }
        } catch (e15) {
        }

        try {
          if (res.allCorrect) {
            const correctAnswerDiv = document.getElementById('correctAnswer');
            if (correctAnswerDiv) {
              correctAnswerDiv.style.display = 'block';
              correctAnswerDiv.textContent = String(view.text_translation != null ? view.text_translation : (view.translation != null ? view.translation : ''));
              try {
                correctAnswerDiv.style.color = 'var(--color-button-text-gray)';
              } catch (e0) {
              }
            }
          }
        } catch (e8) {
        }

        try {
          updateNextButtonVisibilityFromSession(session);
        } catch (e10) {
        }

        try {
          // Передаём ключ предложения напрямую, чтобы tablo обновилось для правильного предложения
          updateSentenceTabloFromSession(session, key);
          updateTaskProgressFromSession(session);
        } catch (e10b) {
        }

        try {
          // Фокус после проверки (новый алгоритм):
          // 1) если есть ошибки (!allCorrect) — фокус на userInput (поле ввода), чтобы сразу исправить
          // 2) если текст исправлен (allCorrect), но нет звезды/полузвезды (textOk=false) — фокус на checkBtn (кнопка повтора)
          // 3) если есть полузвезда (textOk, corrected>0, perfect<1) — фокус на checkBtn (кнопка повтора в режиме half)
          // 4) если есть звезда (textOk, perfect>=1) и требуется микрофон, но он ещё не выполнен — фокус на запись.
          // 5) если текст + микрофон выполнены — фокус на "Далее" (resultNextBtn)
          {
            const st = getCurrentSentenceStateFromSession(session);
            const { textOk, audioOk, requiresAudio } = computeSentenceCompletionState(st);
            const allCorrect = !!(res && res.allCorrect);
            const perfect = Number(st && st.number_of_perfect) || 0;
            const corrected = Number(st && st.number_of_corrected) || 0;

            // Случай: есть ошибки — фокус на поле ввода, чтобы пользователь мог сразу исправить
            if (!allCorrect) {
              const input = document.getElementById('userInput');
              if (input && typeof input.focus === 'function') {
                try {
                  dictationModalState._skipNavigatorFocusOnce = true;
                } catch (e0skip) {
                }
                input.focus();
              }
            } else if (allCorrect && !textOk) {
              // Случай: текст исправлен, но звезды/полузвезды нет — фокус на checkBtn (кнопка повтора)
              const checkBtn = document.getElementById('checkBtn');
              if (checkBtn && !checkBtn.disabled && typeof checkBtn.focus === 'function') {
                try {
                  dictationModalState._skipNavigatorFocusOnce = true;
                } catch (e0skip) {
                }
                checkBtn.focus();
              }
            } else if (textOk && corrected > 0 && perfect < 1 && !dictationModalState._completionShown) {
              // Есть полузвезда. Куда ведём фокус — зависит от способа учёта звёзд:
              // - 'star' (перфекционист): фокус на checkBtn (кнопка повтора), чтобы добиться целой звезды.
              // - 'half': полузвезды достаточно — сразу переходим к записи аудио или кнопке "Далее".
              const starCounting = getStarCountingMode();
              if (starCounting === 'half') {
                if (!audioOk && requiresAudio > 0) {
                  try {
                    updateAudioUserPanelVisibilityFromSession(session);
                  } catch (e00) {
                  }
                  const rb = document.getElementById('recordButton');
                  if (rb && typeof rb.focus === 'function') {
                    try {
                      dictationModalState._skipNavigatorFocusOnce = true;
                    } catch (e0x) {
                    }
                    rb.focus();
                  }
                } else {
                  const nb = document.getElementById('resultNextBtn');
                  if (nb && !nb.disabled && typeof nb.focus === 'function') {
                    try {
                      dictationModalState._skipNavigatorFocusOnce = true;
                    } catch (e0y) {
                    }
                    nb.focus();
                  }
                }
              } else {
                // Полузвезда — фокус на checkBtn (кнопка повтора в режиме half)
                const checkBtn = document.getElementById('checkBtn');
                if (checkBtn && !checkBtn.disabled && typeof checkBtn.focus === 'function') {
                  try {
                    dictationModalState._skipNavigatorFocusOnce = true;
                  } catch (e0skip) {
                  }
                  checkBtn.focus();
                }
              }
            } else if (textOk && !audioOk && requiresAudio > 0) {
              try {
                updateAudioUserPanelVisibilityFromSession(session);
              } catch (e00) {
              }
              const rb = document.getElementById('recordButton');
              if (rb && typeof rb.focus === 'function') {
                try {
                  dictationModalState._skipNavigatorFocusOnce = true;
                } catch (e0x) {
                }
                rb.focus();
              }
            } else if (textOk && audioOk) {
              // Если диктант завершён и показано победное окно — фокус уже
              // переведён на completionResultsBtn, не перебиваем его фокусом
              // на кнопку "Далее" модального окна диктанта.
              const completionShown = !!dictationModalState._completionShown;
              if (!completionShown) {
                const nb = document.getElementById('resultNextBtn');
                if (nb && !nb.disabled && typeof nb.focus === 'function') {
                  try {
                    dictationModalState._skipNavigatorFocusOnce = true;
                  } catch (e0y) {
                  }
                  nb.focus();
                }
              }
            }
          }
        } catch (e11) {
        }

        try {
          updateNavigatorFromSession(session);
        } catch (e9) {
        }

        // Сохраняем сессию в IDB после проверки текста (на случай, если handleActivity не был вызван,
        // например при reward === 0 или при отсутствии allCorrect, но изменении mistake_count).
        try { await _persistSessionToIdb(); } catch (ePersist) {}
      };
    }
  } catch (e) {
  }

  function getProgressPanelInstance() {
    try {
      const p = window.progressPanel;
      if (p && typeof p.getTimerSnapshot === 'function') return p;
    } catch (e) {
    }
    return null;
  }

  function getProgressTimerSnapshot() {
    try {
      const p = getProgressPanelInstance();
      if (p) return p.getTimerSnapshot();
    } catch (e) {
    }
    return { mode: 'clock', isRunning: false, elapsedMs: 0, countdownRemainingMs: 0, accumulatedMs: 0 };
  }

  function formatHhMmSs(ms) {
    try {
      const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
      const h = Math.floor(totalSec / 3600);
      const m = Math.floor((totalSec % 3600) / 60);
      const s = totalSec % 60;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    } catch (e) {
      return '00:00:00';
    }
  }

  function formatMmSs(ms) {
    try {
      const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    } catch (e) {
      return '00:00';
    }
  }

  function getTimerDisplayMs(snapshot = getProgressTimerSnapshot()) {
    try {
      if (snapshot && snapshot.mode === 'countdown') {
        return Number(snapshot.countdownRemainingMs) || 0;
      }
      return Number(snapshot.elapsedMs) || 0;
    } catch (e) {
      return 0;
    }
  }

  function stopAllAudios() {
    // Сбрасываем отложенный запуск цепочки аудио (playAudioSequence через setTimeout).
    // Иначе при открытии модалки (например, списка предложений) таймер может сработать
    // уже после stop() и снова запустить комбинацию файлов.
    try {
      clearTimeout(dictationModalState._startSequenceTimer);
      dictationModalState._startSequenceTimer = null;
    } catch (eTimer) {
    }
    try {
      const am = window.AudioManager;
      if (am && typeof am.stop === 'function') {
        am.stop();
      } else if (am && typeof am.pause === 'function') {
        am.pause();
      }
    } catch (e) {
    }
  }

  function preloadUiSounds() {
    try {
      if (
        window.__dictafanUiSounds &&
        window.__dictafanUiSounds.coins_plus_audio &&
        window.__dictafanUiSounds.coins_plus_audio.audio
      ) {
        return;
      }
      window.__dictafanUiSounds = {
        coins_minus: { url: '/static/data/sounds/coins/coins_minus.wav', audio: null },
        coins_plus_text: { url: '/static/data/sounds/coins/coins_plus_text.wav', audio: null },
        coins_plus_audio: { url: '/static/data/sounds/coins/coins_plus_audio.wav', audio: null },
      };
      for (const k of Object.keys(window.__dictafanUiSounds)) {
        try {
          const entry = window.__dictafanUiSounds[k];
          const a = new Audio(entry.url);
          a.preload = 'auto';
          a.volume = 1;
          a.load();
          entry.audio = a;
        } catch (e0) {
        }
      }
    } catch (e) {
    }
  }

  function playUiSound(key) {
    try {
      const map = window.__dictafanUiSounds;
      const entry = map && map[key];
      if (!entry) return;

      let a = null;
      if (entry.audio && typeof entry.audio.play === 'function') {
        a = entry.audio;
      } else if (entry.url) {
        a = new Audio(String(entry.url));
        entry.audio = a;
      }
      if (!a) return;

      a.volume = 1;
      try {
        // Перематываем в начало, чтобы повторное воспроизведение играло звук заново.
        if (typeof a.currentTime === 'number') a.currentTime = 0;
      } catch (e0) {
      }
      a.play().catch(() => {});
    } catch (e) {
    }
  }

  function bindUserInputScriptGuards() {
    let input = null;
    try {
      input = document.getElementById('userInput');
    } catch (e0) {
    }
    if (!input) return;

    const saveCursorPosition = (containerEl) => {
      try {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return null;
        const range = sel.getRangeAt(0);
        const preRange = range.cloneRange();
        preRange.selectNodeContents(containerEl);
        preRange.setEnd(range.startContainer, range.startOffset);
        return preRange.toString().length;
      } catch (e) {
        return null;
      }
    };

    const restoreCursorPosition = (containerEl, offset) => {
      try {
        if (offset === null || offset === undefined) return;
        const range = document.createRange();
        const sel = window.getSelection();
        if (!sel) return;
        let currentOffset = 0;
        const walk = (node) => {
          if (!node) return false;
          if (node.nodeType === Node.TEXT_NODE) {
            const nextOffset = currentOffset + node.length;
            if (offset <= nextOffset) {
              range.setStart(node, Math.max(0, offset - currentOffset));
              range.collapse(true);
              sel.removeAllRanges();
              sel.addRange(range);
              return true;
            }
            currentOffset = nextOffset;
            return false;
          }
          const kids = node.childNodes || [];
          for (let i = 0; i < kids.length; i++) {
            if (walk(kids[i])) return true;
          }
          return false;
        };
        walk(containerEl);
      } catch (e) {
      }
    };

    try {
      if (input.dataset.boundDictationModalScriptGuards === '1') return;
      input.dataset.boundDictationModalScriptGuards = '1';
    } catch (e1) {
    }

    const showInputScriptNoticeOnce = (script) => {
      try {
        const now = Date.now();
        const last = Number(dictationModalState._lastScriptHintAt || 0) || 0;
        if (now - last < 1500) return;
        dictationModalState._lastScriptHintAt = now;
      } catch (e0) {
      }
      try {
        const hint = script === 'cyrillic' ? 'RU/UK' : (script === 'arabic' ? 'AR' : 'EN');
        showDictationToast(`Для этого диктанта включи раскладку ${hint}`, 5000);
      } catch (e1) {
      }
    };

    const getChecker = () => {
      try {
        if (dictationModalState._typoChecker) return dictationModalState._typoChecker;
      } catch (e0) {
      }
      try {
        if (window.ПроверкаНаОшибки) {
          dictationModalState._typoChecker = new window.ПроверкаНаОшибки();
          return dictationModalState._typoChecker;
        }
      } catch (e1) {
      }
      return null;
    };

    const getScript = () => {
      let langOrig = '';
      try {
        const dictationData = document.getElementById('dictation-data');
        langOrig = dictationData ? String(dictationData.getAttribute('data-language-original') || '').trim() : '';
      } catch (e0) {
      }
      const checker = getChecker();
      if (!checker || typeof checker.getDictationScript !== 'function') return 'latin';
      return checker.getDictationScript(langOrig);
    };

    const hasDisallowedChars = (text, script) => {
      const checker = getChecker();
      if (!checker || typeof checker.hasDisallowedChars !== 'function') return false;
      return checker.hasDisallowedChars(text, script);
    };

    const stripDisallowedChars = (text, script) => {
      const checker = getChecker();
      if (!checker || typeof checker.stripDisallowedChars !== 'function') return String(text || '');
      return checker.stripDisallowedChars(text, script);
    };

    input.addEventListener('input', () => {
      try {
        // Начало набора текста возобновляет таймер, если он был остановлен бездействием
        _autoResumeTimer();
      } catch (e0) {
      }

      try {
        // Скрываем подсказку с ошибками только когда пользователь действительно
        // изменил текст, а не при повторном Enter/клике по «Проверить».
        // (повторная проверка без изменений больше не должна стирать подсказку).
        const correct = document.getElementById('correctAnswer');
        if (correct && correct.style.display !== 'none') {
          const shownNorm = dictationModalState._correctAnswerShownTextNorm;
          if (shownNorm != null) {
            const checkerForHide = getChecker();
            if (checkerForHide && typeof checkerForHide.normalizeForMinLength === 'function') {
              const curNorm = checkerForHide.normalizeForMinLength(String(input.textContent || ''));
              if (curNorm !== shownNorm) {
                correct.textContent = '';
                correct.style.display = 'none';
                dictationModalState._correctAnswerShownTextNorm = null;
              }
            }
          }
        }
      } catch (e0h) {
      }

      try {
        const html = input.innerHTML;
        if (typeof html === 'string' && html.indexOf('<') !== -1) {
          const plainText = input.textContent || '';
          const cursorPos = saveCursorPosition(input);
          input.textContent = plainText;
          restoreCursorPosition(input, cursorPos);
        }

        const currentText = String(input.textContent || '');
        const script = getScript();
        if (hasDisallowedChars(currentText, script)) {
          const sanitized = stripDisallowedChars(currentText, script);
          const cursorPos = saveCursorPosition(input);
          input.textContent = sanitized;
          restoreCursorPosition(input, cursorPos);
          showInputScriptNoticeOnce(script);
        }
      } catch (e1) {
      }
    });

    input.addEventListener('beforeinput', (event) => {
      try {
        const t = event && typeof event.data === 'string' ? event.data : '';
        if (!t) return;
        const script = getScript();
        if (hasDisallowedChars(t, script)) {
          event.preventDefault();
          showInputScriptNoticeOnce(script);
        }
      } catch (e) {
      }
    });

    input.addEventListener('paste', (event) => {
      try {
        if (!dictationModalState.dictationStarted) return;
        if (event) {
          event.preventDefault();
          event.stopPropagation();
        }
      } catch (e) {
      }
    }, true);
  }

  function isStartModalOpen() {
    try {
      const m = document.getElementById('start-modal');
      return !!(m && (m.style.display === 'flex' || m.style.display === 'block'));
    } catch (e) {
      return false;
    }
  }

  function clearInactivityTimer() {
    try {
      if (dictationModalState._inactivityTimer) clearTimeout(dictationModalState._inactivityTimer);
    } catch (e) {
    }
    dictationModalState._inactivityTimer = null;
  }

  function clearAudioCheckTimer() {
    try {
      if (dictationModalState._audioCheckTimer) clearTimeout(dictationModalState._audioCheckTimer);
    } catch (e) {
    }
    dictationModalState._audioCheckTimer = null;
  }

  function clearAllRecordingTimers() {
    clearInactivityTimer();
    clearAudioCheckTimer();
  }

  function resetInactivityTimer() {
    try {
      if (!dictationModalState.dictationStarted) return;
      const snap = getProgressTimerSnapshot();
      if (!snap || !snap.isRunning) {
        clearInactivityTimer();
        return;
      }
      clearInactivityTimer();
      if (isStartModalOpen()) return;
      const timeout = Number(dictationModalState._currentInactivityTimeout || 0) || INACTIVITY_TIMEOUT_DEFAULT;
      dictationModalState._inactivityTimer = setTimeout(() => {
        try {
          pauseGame(true);
        } catch (e) {
        }
      }, timeout);
    } catch (e) {
    }
  }

  function startAudioCheckTimer() {
    try {
      clearAudioCheckTimer();
      dictationModalState._audioCheckTimer = setTimeout(() => {
        try {
          // Таймер аудио сработал — проверяем аудио через панель распознавания
          const panel = dictationModalState._speechPanel;
          if (panel && typeof panel.stopRecording === 'function') {
            panel.stopRecording('audio_check');
          }
        } catch (e) {
        }
      }, AUDIO_CHECK_TIMEOUT);
    } catch (e) {
    }
  }

  function pauseGame(isInactivityPause = false) {
    try {
      if (!dictationModalState.dictationStarted) return;
      if (dictationModalState._pauseDisabled) return;

      const snap = getProgressTimerSnapshot();
      if (!snap || !snap.isRunning) return;

      // Тихо останавливаем таймер (часы становятся серыми), без модального окна.
      _pauseDictationTimer();

      // Останавливаем проигрывание диктанта (схема аудио и т.п.) при нажатии
      // «стоп» на часах. Возобновлять не нужно — пользователь сам запустит повторно.
      try {
        stopAllAudios();
      } catch (eStopAudio) {
      }

      if (isInactivityPause) {
        try {
          const inactivityTime = Number(dictationModalState._currentInactivityTimeout || 0) || INACTIVITY_TIMEOUT_DEFAULT;
          const p = getProgressPanelInstance();
          if (p && p.timerState) {
            p.timerState.dictationAccumulatedMs = Math.max(0, (Number(p.timerState.dictationAccumulatedMs) || 0) - inactivityTime);
          }
          // Убираем лишнюю минуту и из сессионного таймера, чтобы время предложений
          // и сохраняемое время тоже не учитывали бездействие.
          const session = window.__dictationModalActiveSession;
          if (session && session.timer) {
            session.timer.accumulatedMs = Math.max(0, (Number(session.timer.accumulatedMs) || 0) - inactivityTime);
          }
          
        } catch (e) {
        }
      }

      clearAllRecordingTimers();
    } catch (e) {
    }
  }

  function resumeGame() {
    // Возобновляем таймер через общую процедуру (часы снова жёлтые и работают).
    _resumeDictationTimer();

    try {
      resetInactivityTimer();
    } catch (e) {
    }

    try {
      const input = document.getElementById('userInput');
      if (input && typeof input.focus === 'function') input.focus();
    } catch (e) {
    }
  }

  function _autoResumeTimer() {
    try {
      if (!dictationModalState.dictationStarted) {
        try { resetInactivityTimer(); } catch (e) {}
        return;
      }
    } catch (e0) {
    }
    try {
      // Первая набранная буква или первая аудиозапись — с этого момента
      // начинается отсчёт времени диктанта. До этого пользователь считается
      // бездельничающим и время не идёт.
      if (!dictationModalState._timeStarted) {
        dictationModalState._timeStarted = true;
        
      }
    } catch (eLog) {
    }
    try {
      const snap = getProgressTimerSnapshot();
      if (!snap || !snap.isRunning) {
        _resumeDictationTimer();
      }
    } catch (e) {
    }
    try {
      resetInactivityTimer();
    } catch (e) {
    }
  }

  try {
    if (typeof window.pauseGame !== 'function') window.pauseGame = pauseGame;
    if (typeof window.resumeGame !== 'function') window.resumeGame = resumeGame;
  } catch (e) {
  }

  function bindDictationModalHotkeys() {
    try {
      if (document.body.dataset.boundDictationModalHotkeys === '1') return;
      document.body.dataset.boundDictationModalHotkeys = '1';
    } catch (e0) {
    }

    document.addEventListener('keydown', (event) => {
      try {
        if (!dictationModalState.isOpen) return;
        if (!event) return;

        if ((event.ctrlKey || event.metaKey) && (event.key === 'v' || event.key === 'V' || event.code === 'KeyV')) {
          const active = document.activeElement;
          const isUserInput = active && (active.id === 'userInput' || (active.closest && active.closest('#userInput')));
          if (isUserInput && dictationModalState.dictationStarted) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }

        if (!event.ctrlKey) return;

        switch (event.code) {
          case 'Escape': {
            // ctrl+esc — закрыть диктант
            close();
            event.preventDefault();
            break;
          }
          case 'Digit0': {
            // ctrl+0 — открыть меню выбора предложений
            if (!dictationModalState.dictationStarted) return;
            try {
              const session = window.__dictationModalActiveSession;
              if (!session) return;
              _saveSentenceTime(session);
            } catch (e0) {
            }
            dictationModalState.startModalContext = 'navigator';
            showStartModal();
            event.preventDefault();
            break;
          }
          case 'Digit1': {
            if (!dictationModalState.dictationStarted) {  return; }
            const visual = window.__dictationModalOriginalAudioVisual;
            
            if (visual && visual.playButton) visual.playButton.click();
            event.preventDefault();
            break;
          }
          case 'Digit2': {
            if (!dictationModalState.dictationStarted) {  return; }
            const btn = document.getElementById('translationPlayButton');
            
            if (btn) btn.click();
            event.preventDefault();
            break;
          }
          case 'Digit3': {
            // ctrl+3 — проиграть аудио, записанное пользователем (фиолетовая кнопка с треугольником)
            if (!dictationModalState.dictationStarted) return;
            const btn = document.getElementById('userAudioPlayButton');
            if (btn && !btn.disabled && dictationModalState._userAudioObjectUrl) btn.click();
            event.preventDefault();
            break;
          }
          case 'Digit4': {
            // ctrl+4 — предыдущее предложение
            if (!dictationModalState.dictationStarted) return;
            if (typeof window.previousSentence === 'function') window.previousSentence();
            event.preventDefault();
            break;
          }
          case 'Digit8': {
            // ctrl+8 — обмен 3 текстовых кружочков на полузвезду (без модального окна)
            if (!dictationModalState.dictationStarted) return;
            try {
              if (typeof performCoinExchange === 'function') performCoinExchange('text');
            } catch (eExchange) {
            }
            event.preventDefault();
            break;
          }
          case 'Digit9': {
            // ctrl+9 — обмен 3 аудио-кружочков (50-80%) на микрофон (без модального окна)
            if (!dictationModalState.dictationStarted) return;
            try {
              if (typeof performCoinExchange === 'function') performCoinExchange('audio');
            } catch (eExchange) {
            }
            event.preventDefault();
            break;
          }
          case 'Digit5': {
            // ctrl+5 — следующее предложение
            if (!dictationModalState.dictationStarted) return;
            if (typeof window.nextSentence === 'function') window.nextSentence();
            event.preventDefault();
            break;
          }
          default:
            break;
        }
      } catch (e) {
      }
    });
  }

  function bindInactivityWatchers() {
    try {
      if (document.body.dataset.boundDictationModalInactivity === '1') return;
      document.body.dataset.boundDictationModalInactivity = '1';
    } catch (e) {
    }

    const bump = () => {
      try {
        resetInactivityTimer();
      } catch (e) {
      }
    };

    try {
      document.addEventListener('keydown', bump, true);
      document.addEventListener('mousemove', bump, true);
      document.addEventListener('mousedown', bump, true);
      document.addEventListener('touchstart', bump, true);
      document.addEventListener('scroll', bump, true);
    } catch (e) {
    }

    try {
      if (!window.__DICTATION_MODAL_VISIBILITY_PAUSE_BOUND) {
        window.__DICTATION_MODAL_VISIBILITY_PAUSE_BOUND = true;
        document.addEventListener('visibilitychange', () => {
          try {
            if (!dictationModalState.dictationStarted) return;
            if (!document.hidden) return;
            if (isStartModalOpen()) return;
            pauseGame(true);
          } catch (e) {
          }
        }, true);
      }
    } catch (e) {
    }
  }

  function getCurrentSentenceViewFromSession(session) {
    try {
      if (!session || !Array.isArray(session.selectedKeys) || session.selectedKeys.length === 0) return null;
      const idx = Number(session.currentSelectedIndex) || 0;
      const key = session.selectedKeys[Math.max(0, Math.min(session.selectedKeys.length - 1, idx))];
      return session.getSentenceView ? session.getSentenceView(key) : null;
    } catch (e) {
      return null;
    }
  }

  function getCurrentSentenceStateFromSession(session) {
    try {
      if (!session || !Array.isArray(session.selectedKeys) || session.selectedKeys.length === 0) return null;
      const idx = Number(session.currentSelectedIndex) || 0;
      const key = session.selectedKeys[Math.max(0, Math.min(session.selectedKeys.length - 1, idx))];
      return session.getState ? session.getState(key) : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * Сохраняет время, проведённое в текущем предложении, в st.time_count (накопительно).
   * Вызывается ПЕРЕД уходом с предложения (nextSentence, previousSentence, close, beforeunload).
   *
   * Алгоритм (с учётом перезаходов в предложение):
   *   newTime = (elapsed - timeAccumulatedAtStart) + previousAccumulatedTime
   * где:
   *   elapsed — session.getElapsedMs() (текущее учтённое время диктанта в целом)
   *   timeAccumulatedAtStart — session.getElapsedMs() на момент входа в предложение
   *   previousAccumulatedTime — st.time_count на момент входа в предложение
   *
   * Это корректно учитывает паузы (разница elapsed - timeAccumulatedAtStart
   * даёт чистое время работы в этом заходе) и перезаходы (previousAccumulatedTime
   * хранит время, уже накопленное в предыдущих заходах).
   */
  /**
   * Сбрасывает живое время текущего предложения в st.time_count (идемпотентно).
   * Не трогает DOM — используется как из _saveSentenceTime, так и из провайдера
   * табло (который вызывается на каждом тике прогресс-панели).
   */
  function _flushCurrentSentenceTime(session) {
    try {
      if (!session) return;
      if (!dictationModalState.dictationStarted) return;
      const key = session.getCurrentKey();
      if (key == null) return;
      // Защита от двойного суммирования: аккумуляторы
      // (_sentenceTimeAccumulatedAtStart/_sentencePreviousAccumulatedTime) валидны
      // ТОЛЬКО для ключа, запомненного в _initSentenceTime. Если текущий ключ уже
      // сменился (goNextIncomplete/goPrev), а _initSentenceTime ещё не успел
      // переинициализировать аккумуляторы, флаш по устаревшим значениям записал бы
      // в новое предложение всё накопленное время предыдущего. Пропускаем такой флаш.
      if (dictationModalState._sentenceTimeKey == null || String(dictationModalState._sentenceTimeKey) !== String(key)) {
        return;
      }
      const st = session.getState(key);
      if (!st) return;
      const elapsed = session.getElapsedMs();
      const prevAcc = Number(dictationModalState._sentenceTimeAccumulatedAtStart) || 0;
      const prevTimeCount = Number(dictationModalState._sentencePreviousAccumulatedTime) || 0;
      if (elapsed > prevAcc) {
        const delta = elapsed - prevAcc;
        st.time_count = prevTimeCount + delta;
      } else {
        // Если таймер не продвинулся — оставляем предыдущее накопленное значение
        st.time_count = prevTimeCount;
      }
    } catch (e) {
    }
  }

  function _saveSentenceTime(session) {
    _flushCurrentSentenceTime(session);
    try {
      if (!session) return;
      const key = session.getCurrentKey();
      if (key == null) return;
      // Обновляем время в строке таблицы модального окна выбора предложений
      try { updateStartModalSentenceRow(session, key); } catch (e0row) {}
    } catch (e) {
    }
  }

  /**
   * Запоминает учтённое время диктанта на момент входа в предложение,
   * а также уже накопленное время для этого предложения (для корректного учёта перезаходов).
   * Вызывается ПОСЛЕ входа в новое предложение (startGame, nextSentence, previousSentence).
   */
  function _initSentenceTime(session) {
    try {
      if (!session) return;
      const accStart = session.getElapsedMs();
      dictationModalState._sentenceTimeAccumulatedAtStart = accStart;
      // Запоминаем уже накопленное время для этого предложения (если мы уже заходили в него)
      const key = session.getCurrentKey();
      // Фиксируем ключ, для которого актуальны аккумуляторы — см. guard в
      // _flushCurrentSentenceTime (защита от двойного суммирования времени).
      dictationModalState._sentenceTimeKey = key;
      let prevCount = 0;
      if (key != null) {
        const st = session.getState(key);
        prevCount = Number(st && st.time_count) || 0;
        dictationModalState._sentencePreviousAccumulatedTime = prevCount;
      } else {
        dictationModalState._sentencePreviousAccumulatedTime = 0;
      }
    } catch (e) {
    }
  }

  /**
   * Сохраняет время текущего предложения и persist-ит сессию в IDB при уходе со страницы.
   * Вызывается из beforeunload и visibilitychange (при скрытии страницы).
   * Это гарантирует, что время не теряется, даже если пользователь не нажал "Далее".
   */
  function _saveSentenceTimeOnPageUnload() {
    try {
      if (!dictationModalState.isOpen) return;
      if (!dictationModalState.dictationStarted) return;
      const session = window.__dictationModalActiveSession;
      if (!session) return;
      // Сохраняем время текущего предложения
      _saveSentenceTime(session);
      // Persist-им сессию в IndexedDB
      const store = getRuntimeStore();
      if (store && typeof store.persistToIdb === 'function') {
        // Используем synchronous-like подход: запускаем, но не ждём,
        // т.к. beforeunload не любит асинхронность
        store.persistToIdb().catch(function(e){});
      }
    } catch (e) {
    }
  }

  /**
   * Останавливает таймер диктанта (сессия + прогресс-панель) без показа модалки паузы.
   * Используется при открытии модалок (start-modal, audio settings) и в pauseGame().
   */
  function _pauseDictationTimer() {
    try {
      const session = window.__dictationModalActiveSession;
      if (session && typeof session.stopTimer === 'function') {
        session.stopTimer();
      }
    } catch (e) {
    }
    try {
      const p = getProgressPanelInstance();
      if (p && typeof p.pauseTimer === 'function') {
        p.pauseTimer();
      }
    } catch (e) {
    }
  }

  /**
   * Возобновляет таймер диктанта (сессия + прогресс-панель) без скрытия модалки паузы.
   * Используется при закрытии модалок (start-modal, audio settings) и в resumeGame().
   */
  function _resumeDictationTimer() {
    try {
      // Отсчёт времени не должен начинаться, пока пользователь не набрал хотя бы
      // одну букву (или не начал аудиозапись). Все вызовы resume до этого момента
      // игнорируются — иначе таймер раздуется за счёт простоя/чтения задания.
      // Также не возобновляем, если диктант вообще не стартовал (например, при
      // закрытии стартовой модалки до нажатия СТАРТ).
      if (!dictationModalState.dictationStarted || !dictationModalState._timeStarted) {
        return;
      }
    } catch (eGuard) {
    }
    try {
      const session = window.__dictationModalActiveSession;
      if (session && typeof session.startTimer === 'function') {
        session.startTimer();
      }
    } catch (e) {
    }
    try {
      const p = getProgressPanelInstance();
      if (p && typeof p.resumeTimer === 'function') {
        p.resumeTimer();
      }
    } catch (e) {
    }
  }

  function getRequiredPassedStarHalfValue() {
    try {
      const el = document.getElementById('modal-requiredPassedStarHalfInput');
      if (el && el.value != null && String(el.value).trim()) {
        const n = Number(el.value);
        if (Number.isFinite(n) && n > 0) return n;
      }
    } catch (e) {
    }
    return 3;
  }

  function getRequiredAudioRepeatsValue() {
    try {
      const el = document.getElementById('modal-audioRepeatsInput');
      if (el && el.value != null && String(el.value).trim()) {
        const n = Number(el.value);
        if (Number.isFinite(n) && n >= 0) return n;
      }
    } catch (e) {
    }
    return 1;
  }

  /**
   * Эффективное требование повторов аудио с учётом режима упражнения.
   * - no-record (текст без аудио): аудио не требуется вовсе — кнопка "Далее"
   *   активируется только по тексту (звезда/полузвезда).
   * - audio-only (только аудио): аудио нужно выполнить
   *   ровно один раз. Механизм "повторы аудио" устарел и в этом режиме не используется.
   * - record (текст + аудио): значение берётся из настроек (getRequiredAudioRepeatsValue).
   */
  function getEffectiveRequiredAudioRepeatsValue(mode) {
    const m = (mode != null && String(mode)) ? String(mode) : getExerciseMode();
    if (m === 'no-record') return 0;
    if (m === 'audio-only') return 1;
    return getRequiredAudioRepeatsValue();
  }

  function focusUserInput() {
    try {
      const input = document.getElementById('userInput');
      if (input && typeof input.focus === 'function') input.focus();
    } catch (e) {
    }
  }

  function _computeComparableTextForChars(raw, langOrig = '') {
    try {
      let s = String(raw || '');
      // Keep spaces as characters; remove punctuation/diacritics/invisible.
      try {
        const checker = state && dictationModalState._typoChecker;
        if (checker && typeof checker.normalizeDictationInvisibleChars === 'function') {
          s = checker.normalizeDictationInvisibleChars(s);
        }
      } catch (e0) {
      }

      // Arabic: remove harakat/diacritics
      s = s.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '');

      // Latin: strip macrons (long-vowel marks), so typed "a" matches ideal "ā"
      s = s.replace(/[\u0100\u0101\u0112\u0113\u012A\u012B\u014C\u014D\u016A\u016B\u0232\u0233\u0304]/g, (ch) => {
        const map = {
          'Ā': 'A', 'ā': 'a',
          'Ē': 'E', 'ē': 'e',
          'Ī': 'I', 'ī': 'i',
          'Ō': 'O', 'ō': 'o',
          'Ū': 'U', 'ū': 'u',
          'Ȳ': 'Y', 'ȳ': 'y',
        };
        return map[ch] !== undefined ? map[ch] : '';
      });

      // Remove common punctuation (keep spaces)
      s = s.replace(/[.,!?:;"«»()\[\]{}—–\-]/g, '');

      // Normalize whitespace but keep single spaces
      s = s.replace(/\s+/g, ' ').trim();
      return s;
    } catch (e) {
      return String(raw || '').replace(/\s+/g, ' ').trim();
    }
  }

  function _ensureExpectedCharsLen(session) {
    try {
      const view = getCurrentSentenceViewFromSession(session);
      if (!view) return 0;
      if (Number.isFinite(Number(view._expectedCharsLen)) && Number(view._expectedCharsLen) > 0) {
        return Number(view._expectedCharsLen) || 0;
      }
      const originalText = String(view.text_original != null ? view.text_original : (view.text != null ? view.text : ''));
      const len = _computeComparableTextForChars(originalText).length;
      view._expectedCharsLen = len;
      try {
        const st = view.key != null && session && typeof session.getState === 'function' ? session.getState(String(view.key)) : null;
        if (st) st._expectedCharsLen = len;
      } catch (e1) {
      }
      return len;
    } catch (e) {
      return 0;
    }
  }

  function computeSentenceCompletionState(st) {
    const perfect = Number(st && st.number_of_perfect) || 0;
    const corrected = Number(st && st.number_of_corrected) || 0;
    const audioDone = Number(st && st.number_of_audio) || 0;
    const mode = getExerciseMode();
    const requiresAudio = getEffectiveRequiredAudioRepeatsValue(mode);
    // В режимах p3 и p4 текст не проверяется, поэтому textOk всегда true
    let textOk;
    if (mode === 'audio-only') {
      textOk = true;
    } else if (getStarCountingMode() === 'star') {
      // Перфекционист: для закрытия текста нужна целая звезда.
      // Полузвезда (corrected) НЕ считается — ни для кнопки "Далее",
      // ни для завершения диктанта.
      textOk = perfect >= 1;
    } else {
      textOk = (perfect >= 1 || corrected > 0);
    }
    const audioOk = requiresAudio <= 0 || audioDone >= requiresAudio;
    // 
    return { textOk, audioOk, requiresAudio };
  }

  /**
   * Проверить, все ли предложения диктанта полностью завершены (textOk && audioOk).
   * Используется для определения, нужно ли передавать completionCount/successNumber
   * в handleActivity() при последнем действии.
   */
  function _isDictationFullyCompleted(session) {
    try {
      if (!session) return false;
      const activeKeys = session.activeKeys;
      const allKeys = (activeKeys && activeKeys.length > 0) ? activeKeys : (session.content ? session.content.getAllKeys() : []);
      if (!Array.isArray(allKeys) || allKeys.length === 0) return false;
      for (const k of allKeys) {
        const st = session.getState ? session.getState(k) : null;
        if (!st) return false;
        const { textOk, audioOk } = computeSentenceCompletionState(st);
        if (!textOk || !audioOk) return false;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * Сильный критерий завершённости предложения: только звезда (perfect >= 1) + аудио.
   * Используется для визуального отображения (серый цвет строки, недоступность).
   * Полузвезда (corrected) НЕ считается — пользователь может улучшить до звезды.
   */
  function computeSentenceStrongCompletionState(st) {
    const perfect = Number(st && st.number_of_perfect) || 0;
    const audioDone = Number(st && st.number_of_audio) || 0;
    const mode = getExerciseMode();
    const requiresAudio = getEffectiveRequiredAudioRepeatsValue(mode);
    // В режиме «только аудио» текст не проверяется, поэтому textOk всегда true
    const textOk = (mode === 'audio-only') ? true : (perfect >= 1);
    const audioOk = requiresAudio <= 0 || audioDone >= requiresAudio;
    return !!(textOk && audioOk);
  }

  /**
   * Проверяет, полностью ли закрыто предложение (для определения завершённости диктанта).
   * Считается закрытым: звезда ИЛИ полузвезда (если режим без текста — то без текста)
   * И аудио (если требуется по режиму).
   */
  function isSentenceCompleted(key, session) {
    try {
      if (!key || !session || typeof session.getState !== 'function') return false;
      const st = session.getState(String(key));
      if (!st) return false;
      const { textOk, audioOk } = computeSentenceCompletionState(st);
      return !!(textOk && audioOk);
    } catch (e) {
      return false;
    }
  }

  /**
   * Проверяет, достаточно ли хорошо предложение для навигации (Старт/Далее).
   * Считается "достаточно хорошим": только звезда (полузвезда НЕ считается,
   * пользователь может улучшить до звезды) И аудио (если требуется).
   * Отличие от computeSentenceCompletionState: corrected (полузвезда) не учитывается.
   */
  function isSentenceGoodEnoughForNavigation(key, session) {
    try {
      if (!key || !session || typeof session.getState !== 'function') return false;
      const st = session.getState(String(key));
      if (!st) return false;
      const perfect = Number(st.number_of_perfect) || 0;
      const audioDone = Number(st.number_of_audio) || 0;
      const mode = getExerciseMode();
      const requiresAudio = getEffectiveRequiredAudioRepeatsValue(mode);
      // В режимах без текста текст всегда ок
      const textOk = (mode === 'audio-only') ? true : (perfect >= 1);
      const audioOk = requiresAudio <= 0 || audioDone >= requiresAudio;
      return !!(textOk && audioOk);
    } catch (e) {
      return false;
    }
  }

  /**
   * Ищет первый индекс в session.selectedKeys, для которого
   * isSentenceGoodEnoughForNavigation возвращает false.
   * Если все "достаточно хороши" — возвращает 0.
   */
  function findFirstIncompleteIndex(session) {
    try {
      const keys = session.selectedKeys || [];
      for (let i = 0; i < keys.length; i++) {
        if (!isSentenceGoodEnoughForNavigation(keys[i], session)) {
          return i;
        }
      }
    } catch (e) {
    }
    return 0;
  }

  /**
   * Переходит на следующее предложение, которое НЕ isSentenceGoodEnoughForNavigation
   * (начиная от текущего индекса + 1). Если все последующие "достаточно хороши" —
   * остаётся на текущем.
   */
  function goNextIncomplete(session) {
    try {
      const keys = session.selectedKeys || [];
      const startIdx = session.currentSelectedIndex != null ? session.currentSelectedIndex : 0;
      for (let i = startIdx + 1; i < keys.length; i++) {
        if (!isSentenceGoodEnoughForNavigation(keys[i], session)) {
          session.currentSelectedIndex = i;
          return session.getCurrentKey();
        }
      }
      // Все последующие закрыты — остаёмся на текущем
      return session.getCurrentKey();
    } catch (e) {
      return session ? session.goNext() : null;
    }
  }

  function _renderCoins(container, count, colorVar) {
    try {
      if (!container) return;
      const n = Math.max(0, Math.min(9, Number(count) || 0));
      const parts = [];
      for (let i = 0; i < n; i++) parts.push('<i data-lucide="candy"></i>');
      container.innerHTML = parts.join('');
      if (colorVar) {
        container.style.color = `var(${colorVar})`;
      }
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
      }
    } catch (e) {
    }
  }

  function _setIcon(wrap, iconName, colorVar, opacity = null) {
    try {
      if (!wrap) return;
      wrap.innerHTML = `<i data-lucide="${iconName}"></i>`;
      if (colorVar) {
        wrap.style.color = `var(${colorVar})`;
      }
      if (opacity != null) {
        wrap.style.opacity = String(opacity);
      }
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
      }
    } catch (e) {
    }
  }

  function setCheckButtonState(mode) {
    try {
      const checkBtn = document.getElementById('checkBtn');
      if (!checkBtn) return;

      checkBtn.classList.value = '';
      if (mode === 'ready') {
        checkBtn.disabled = false;
        checkBtn.innerHTML = `<i data-lucide="corner-down-left"></i>`;
        checkBtn.classList.add('button-color-yellow');
      } else if (mode === 'star') {
        checkBtn.disabled = true;
        checkBtn.innerHTML = `<i data-lucide="star" class="check-btn-icon"></i>`;
        checkBtn.classList.add('button-color-mint');
      } else if (mode === 'half') {
        // Полузвезда — кнопка зелёная, enabled, с иконками star-half + refresh-cw (повторить)
        checkBtn.disabled = false;
        checkBtn.innerHTML = `<i data-lucide="star-half" class="check-btn-icon"></i><i data-lucide="refresh-cw"></i>`;
        checkBtn.classList.add('button-color-lightgreen');
      } else if (mode === 'repeat_activity') {
        // Активность (кружочек) — кнопка оранжевая, enabled, с иконкой refresh-cw (повторить)
        checkBtn.disabled = false;
        checkBtn.innerHTML = `<i data-lucide="refresh-cw"></i>`;
        checkBtn.classList.add('button-color-orange');
      }

      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
      }
    } catch (e) {
    }
  }

  function updateNextButtonVisibilityFromSession(session) {
    try {
      const btn = document.getElementById('resultNextBtn');
      if (!btn) return;
      let st = null;
      let usedKey = null;
      try {
        const view = getCurrentSentenceViewFromSession(session);
        if (view && view.key != null && session && typeof session.getState === 'function') {
          usedKey = String(view.key);
          st = session.getState(usedKey);
        }
      } catch (e0s) {
      }
      if (!st) st = getCurrentSentenceStateFromSession(session);
      if (!st) {
        
        btn.disabled = true;
        btn.classList.remove('button-color-yellow');
        btn.classList.add('button-color-gray');
        return;
      }
      const perfect = Number(st.number_of_perfect) || 0;
      const corrected = Number(st.number_of_corrected) || 0;
      const audioDone = Number(st.number_of_audio) || 0;
      const { textOk, audioOk, requiresAudio } = computeSentenceCompletionState(st);

      // Кнопка "Далее" всегда видна, но доступна только когда textOk && audioOk
      const canNext = !!(textOk && audioOk);

      

      btn.disabled = !canNext;
      btn.classList.remove('button-color-yellow', 'button-color-gray');
      if (canNext) {
        btn.classList.add('button-color-yellow');
      } else {
        btn.classList.add('button-color-gray');
      }
    } catch (e) {
      console.error('[DM:updateNextBtn] error:', e);
    }
  }

  function updateSentenceTabloFromSession(session, optKey) {
    let st = null;
    // Если передан конкретный ключ — используем его, иначе получаем текущее предложение
    if (optKey != null && session && typeof session.getState === 'function') {
      st = session.getState(String(optKey));
    }
    if (!st) {
      try {
        const view = getCurrentSentenceViewFromSession(session);
        if (view && view.key != null && session && typeof session.getState === 'function') {
          st = session.getState(String(view.key));
        }
      } catch (e0s) {
      }
    }
    if (!st) st = getCurrentSentenceStateFromSession(session);
    if (!st) return;

    const mode = getExerciseMode();
    const requiredHalf = getRequiredPassedStarHalfValue();
    const perfect = Number(st.number_of_perfect) || 0;
    const corrected = Number(st.number_of_corrected) || 0;
    const audio = Number(st.number_of_audio) || 0;

    const textCoins = Number(st.text_activity_count) || 0;
    const audioCoins = Number(st.audio_activity50_count) || 0;

    try {
      const starWrap = document.getElementById('tablo_result_star');
      if (starWrap) {
        // В режиме «только аудио» текст не проверяется — показываем звезду как выполненную
        if (mode === 'audio-only') {
          _setIcon(starWrap, 'star', '--color-button-mint', 1);
        } else if (perfect >= 1) {
          _setIcon(starWrap, 'star', '--color-button-mint', 1);
        } else if (corrected > 0) {
          _setIcon(starWrap, 'star-half', '--color-button-lightgreen', 1);
        } else {
          _setIcon(starWrap, 'star-off', null, 0.25);
        }
      }
    } catch (e) {
    }

    try {
      const micWrap = document.getElementById('tablo_result_mic');
      if (micWrap) {
        // Если audio > 0 — микрофон выполнен, иначе — не выполнен
        if (audio > 0) {
          _setIcon(micWrap, 'mic', '--color-button-purple', 1);
        } else {
          _setIcon(micWrap, 'mic-off', null, 0.25);
        }
      }
    } catch (e) {
    }

    try {
      const wrap = document.getElementById('tablo_result_text_coins');
      if (wrap) {
        const n = Math.max(0, Number(textCoins) || 0);
        if (n > 0) {
          wrap.innerHTML = '<i data-lucide="candy"></i>' + String(n);
          wrap.style.display = '';
        } else {
          wrap.innerHTML = '';
          wrap.style.display = 'none';
        }
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons();
        }
      }
      const btn = document.getElementById('btn_coin_exchange_text');
      const cost = getPricingValue('half_star_purchase_cost', 3);
      // Показываем кнопку покупки, если активностей >= cost и ещё не покупали
      const alreadyBought = !!(st && st.text_exchange_half_star);
      if (btn) btn.style.display = (textCoins >= cost && !alreadyBought) ? 'inline-flex' : 'none';
    } catch (e) {
    }

    try {
      const wrap = document.getElementById('audio_result_coins');
      const alreadyBoughtAudio = !!(st && st.audio_exchange_mic);
      if (wrap) {
        if (alreadyBoughtAudio) {
          // После покупки микрофона кружочки не имеют смысла — скрываем
          wrap.innerHTML = '';
        } else {
          const n = Math.max(0, Number(audioCoins) || 0);
          if (n > 0) {
            wrap.innerHTML = '<i data-lucide="candy"></i>' + String(n);
          } else {
            wrap.innerHTML = '';
          }
        }
        wrap.style.color = 'var(--color-button-purple)';
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons();
        }
      }
      const btn = document.getElementById('btn_coin_exchange_audio');
      const cost = getPricingValue('audio_purchase_cost', 3);
      // Показываем кнопку покупки, если активностей >= cost и ещё не покупали
      if (btn) btn.style.display = (audioCoins >= cost && !alreadyBoughtAudio) ? 'inline-flex' : 'none';
    } catch (e) {
    }

    // Состояние кнопки "Проверить-повторить" НЕ обновляется здесь.
    // Эту кнопку устанавливает только checkText() на основе результата проверки текста.
    // Аудио-процедура (onRecognitionComplete) не должна влиять на кнопку "Проверить".

    try {
      updateNextButtonVisibilityFromSession(session);
    } catch (e1) {
    }
  }

  /**
   * Выполняет обмен кружочков на подсказку без модального окна.
   * Возвращает true, если обмен произошёл.
   * mode: 'text' — 3 текстовые активности → полузвезда;
   *       'audio' — 3 аудио-попытки (50-80%) → микрофон.
   * Используется и кнопками, и горячими клавишами (Ctrl+8 / Ctrl+9).
   */
  function performCoinExchange(mode) {
    const session = window.__dictationModalActiveSession;
    const st = getCurrentSentenceStateFromSession(session);
    if (!st) return false;
    if (mode !== 'text' && mode !== 'audio') return false;

    let cost = 0;
    if (mode === 'text') {
      cost = getPricingValue('half_star_purchase_cost', 3);
      const coins = Number(st.text_activity_count) || 0;
      // Обмен доступен только если кружочков достаточно и обмен ещё не делали
      if (coins < cost) return false;
      if (st.text_exchange_half_star) return false;
      st.text_activity_count = Math.max(0, coins - cost);
      st.number_of_corrected = Math.max(Number(st.number_of_corrected) || 0, 1);
      st.text_exchange_half_star = true;
      setCheckButtonState('half');
    } else {
      cost = getPricingValue('audio_purchase_cost', 3);
      const coins = Number(st.audio_activity50_count) || 0;
      if (coins < cost) return false;
      if (st.audio_exchange_mic) return false;
      st.audio_activity50_count = Math.max(0, coins - cost);
      const req = getRequiredAudioRepeatsValue();
      st.number_of_audio = Math.max(Number(st.number_of_audio) || 0, req);
      st.audio_exchange_mic = true;
    }

    // Кратко сообщаем о списании конфеток за обмен (2 секунды)
    showDictationToast('Списано ' + cost + ' конфеток за обмен', 2000);

    // Обновляем строку в таблице стартового модального окна
    let curKey = null;
    try {
      curKey = session.getCurrentKey();
      if (curKey != null) {
        updateStartModalSentenceRow(session, curKey);
      }
    } catch (eRow) {
    }

    updateSentenceTabloFromSession(session, curKey);
    updateTaskProgressFromSession(session);
    updateNextButtonVisibilityFromSession(session);

    // После обмена предложение может стать полностью выполненным (звезда + микрофон),
    // но, в отличие от checkText() и onRecognitionComplete(), здесь таймер не
    // останавливался. Останавливаем его, чтобы время не продолжало тикать,
    // когда работа с текущим предложением уже закончена.
    try {
      const completion = computeSentenceCompletionState(st);
      if (completion.textOk && completion.audioOk) {
        _pauseDictationTimer();
      }
    } catch (eCompExchange) {
    }

    try {
      if (mode === 'audio') {
        const rb = document.getElementById('recordButton');
        if (rb) {
          rb.disabled = false;
          rb.classList.remove('disabled');
          const wrap = rb.querySelector('#recordStateIcon') || rb;
          try {
            wrap.innerHTML = '<i data-lucide="mic"></i>';
          } catch (e0) {
          }
          if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons({ root: wrap });
          }
        }

        const perfect = Number(st && st.number_of_perfect) || 0;
        const corrected = Number(st && st.number_of_corrected) || 0;
        const checkBtn = document.getElementById('checkBtn');
        const nextBtn = document.getElementById('resultNextBtn');
        const shouldPreferRepeat = (corrected > 0 && perfect < 1);
        if (shouldPreferRepeat && checkBtn && !checkBtn.disabled && typeof checkBtn.focus === 'function') {
          checkBtn.focus();
        } else if (nextBtn && !nextBtn.disabled && typeof nextBtn.focus === 'function') {
          nextBtn.focus();
        } else if (checkBtn && typeof checkBtn.focus === 'function') {
          checkBtn.focus();
        }
      }
    } catch (e99) {
    }

    return true;
  }

  /**
   * Привязывает кнопки обмена кружочков (без модального окна — обмен сразу).
   */
  function bindCoinExchangeModal(session) {
    try {
      if (dictationModalState._coinExchangeBound) return;
      dictationModalState._coinExchangeBound = true;
    } catch (e0) {
    }

    const btnText = document.getElementById('btn_coin_exchange_text');
    const btnAudio = document.getElementById('btn_coin_exchange_audio');

    try {
      if (btnText) {
        btnText.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          performCoinExchange('text');
        });
      }
    } catch (e) {
    }

    try {
      if (btnAudio) {
        btnAudio.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          performCoinExchange('audio');
        });
      }
    } catch (e) {
    }
  }

  function updateTaskProgressFromSession(session) {
    try {
      if (!session || !Array.isArray(session.selectedKeys)) return;
      // Защита от «чужой» сессии: считаем только ключи, реально присутствующие
      // в контенте текущего диктанта. Восстановленная из IndexedDB сессия может
      // содержать ключи из другого (или отредактированного) диктанта, из-за чего
      // в шапке появляются звёзды/полузвёзды от предыдущего выполнения.
      const contentKeys = session.content && typeof session.content.getAllKeys === 'function'
        ? new Set(session.content.getAllKeys())
        : null;
      const keys = session.selectedKeys.filter((k) => !contentKeys || contentKeys.has(String(k)));
      const total = keys.length;
      let perfect = 0;
      let corrected = 0;
      let audio = 0;
      let passed = 0;
      let mistakesTotal = 0;
      let moneyEarned = 0;
      let charsTotal = 0;
      let allCompleted = (total > 0);
      for (const k of keys) {
        const st = session.getState ? session.getState(k) : null;
        if (!st) continue;
        const p = Number(st.number_of_perfect) || 0;
        const c = Number(st.number_of_corrected) || 0;
        const a = Number(st.number_of_audio) || 0;
        const m = Number(st.mistake_count) || 0;
        const ch = Number(st.number_of_characters) || 0;
        if (p >= 1) perfect += 1;
        if (c > 0) corrected += 1;
        if (a > 0) audio += 1;
        mistakesTotal += m;
        charsTotal += ch;

        try {
          const { textOk, audioOk } = computeSentenceCompletionState(st);
          if (textOk && audioOk) passed += 1;
          if (!textOk || !audioOk) allCompleted = false;
        } catch (e3c) {
          allCompleted = false;
        }

        try {
          moneyEarned += (Number(st.money_earned) || 0);
        } catch (e0) {
        }
      }

      // Определяем, все ли предложения диктанта (activeKeys) выполнены
      let allDictationCompleted = false;
      try {
        const activeKeys = session.activeKeys;
        const allKeys = (activeKeys && activeKeys.length > 0) ? activeKeys : (session.content ? session.content.getAllKeys() : []);
        if (Array.isArray(allKeys) && allKeys.length > 0) {
          allDictationCompleted = true;
          for (const k of allKeys) {
            const st = session.getState ? session.getState(k) : null;
            if (!st) { allDictationCompleted = false; break; }
            const { textOk, audioOk } = computeSentenceCompletionState(st);
            if (!textOk || !audioOk) { allDictationCompleted = false; break; }
          }
        }
      } catch (eAll) {
        allDictationCompleted = false;
      }

      try {
        const p = getProgressPanelInstance();
        if (p && typeof p.update === 'function') {
          const acc = charsTotal > 0 ? Math.max(0, Math.min(100, (1 - (mistakesTotal / charsTotal)) * 100)) : 100;
          const criticalErrors = (dictationModalState && typeof dictationModalState.criticalErrorCount === 'number' && Number.isFinite(dictationModalState.criticalErrorCount))
            ? dictationModalState.criticalErrorCount
            : (Number(dictationModalState && dictationModalState.criticalErrorCount) || 0);
          p.update({
            perfect,
            corrected,
            audio,
            errors: mistakesTotal,
            chars: charsTotal,
            accuracyPct: acc,
            criticalErrors,
            moneyEarned,
          });
        }
      } catch (e0) {
      }

      try {
        const fill = document.getElementById('dictationTaskProgressFill');
        const label = document.getElementById('dictationTaskProgressLabel');
        if (label) label.textContent = total > 0 ? `${passed}/${total}` : '';
        if (fill) fill.style.width = total > 0 ? `${Math.round((passed / total) * 100)}%` : '0%';
      } catch (e1) {
      }

      try {
        const el = document.getElementById('tablo_result_bug_count');
        if (el) el.textContent = mistakesTotal > 0 ? String(mistakesTotal) : '';
      } catch (e2) {
      }

      try {
        if (allCompleted && dictationModalState.dictationStarted && !dictationModalState._completionShown) {
          if (!isStartModalOpen()) {
            // Полное завершение диктанта — показываем окно победы сразу.
            // Кнопка-крестик в модалке позволяет закрыть её без сброса текущего
            // задания, поэтому пользователь может сохранить/отправить последнее аудио.
            if (allDictationCompleted) {
              dictationModalState._completionShown = true;
              showCompletionModal();
            } else {
              // Если выполнены только выбранные предложения (но не весь диктант),
              // проставляем completed/checked и показываем модалку выбора предложений.
              dictationModalState._completionShown = true;
              try {
                _markCompletedAndShowStartModal(session);
              } catch (eMark) {
                // fallback: показываем completion modal если что-то пошло не так
                showCompletionModal();
              }
            }
          }
        }
      } catch (e3) {
      }
    } catch (e) {
    }
  }

  /**
   * Проставляет selection_state='completed' для выполненных предложений
   * и selection_state='checked' для невыполненных, затем показывает startModal.
   * Вызывается, когда выбрана только часть предложений и они выполнены,
   * но не все предложения диктанта завершены.
   */
  function _markCompletedAndShowStartModal(session) {
    try {
      if (!session) return;
      const activeKeys = session.activeKeys;
      const allKeys = (activeKeys && activeKeys.length > 0) ? activeKeys : (session.content ? session.content.getAllKeys() : []);
      if (!Array.isArray(allKeys)) return;

      for (const k of allKeys) {
        const st = session.getState ? session.getState(k) : null;
        if (!st) continue;
        // Сильный критерий (звезда + аудио) — предложение полностью закрыто,
        // строка становится серой и недоступной для выбора
        if (computeSentenceStrongCompletionState(st)) {
          st.selection_state = 'completed';
        } else {
          // Невыполненное предложение — ставим галочку для выбора
          st.selection_state = 'checked';
        }
      }
      session._rebuildSelectedKeysFromStates();
      try { _persistSessionToIdb(); } catch (e) {}

      // Показываем startModal с контекстом success
      renderStartModalSentencesTable(session);
      dictationModalState.startModalContext = 'success';
      showStartModal();
      updateNavigatorFromSession(session);
    } catch (e) {
      console.error('[DM:_markCompletedAndShowStartModal] error:', e);
    }
  }

  /**
   * Обновляет отображение номера диктанта и даты старта внизу модалки.
   * Показывает информацию только если диктант уже начат (есть dateStart).
   */
  function updateDictationSessionInfo(session) {
    try {
      const container = document.getElementById('dictationSessionInfo');
      const textEl = document.getElementById('dictationSessionInfoText');
      if (!container || !textEl) return;
      if (!session) {
        container.style.display = 'none';
        return;
      }
      const dictId = session.dictationId || '';
      const dateStart = session.dateStart || '';
      let text = '';
      if (dictId) {
        text = dictId;
      }
      if (dateStart) {
        if (text) text += ' · ';
        text += dateStart;
      }
      if (!text) {
        container.style.display = 'none';
        return;
      }
      textEl.textContent = text;
      container.style.display = 'flex';
    } catch (e) {
    }
  }

  /**
   * Единая функция для записи активности любого типа:
   * - добавляет в outbox_batcher (enqueueActivity)
   * - сохраняет сессию в IndexedDB
   * - обновляет строку в таблице стартового модального окна
   * - обновляет табло предложения
   * - обновляет прогресс заданий (updateTaskProgressFromSession)
   * - обновляет видимость кнопки "Далее"
   *
   * @param {string} type — тип активности: 'perfect' | 'corrected' | 'activity' | 'audio'
   * @param {object} st — состояние предложения (session.getState)
   * @param {string} key — ключ предложения
   * @param {object} session — сессия диктанта
   * @param {number} [moneyCount=0] — дельта заработанных монет (сколько заработано этим действием)
   */
  async function handleActivity(type, st, key, session, moneyCount, mistakeCount, numberOfCharacters, completionCount = 0, successNumber = 0) {
    try {
      if (!type || !st || key == null || !session) {
        console.warn('[DM:handleActivity] пропущено: type=' + type + ' st=' + !!st + ' key=' + key + ' session=' + !!session);
        return;
      }
      
      // Фиксируем время текущего предложения ПЕРЕД отправкой, чтобы lead_time
      // в отчёте был равен сумме time_count из модалки выбора предложений
      // (и не зависел от «сырого» таймера сессии, который мог разойтись с модалкой).
      try { _saveSentenceTime(session); } catch (eSaveTime) {}

      const ob = window.OutboxBatcher;
     if (ob && typeof ob.enqueueActivity === 'function') {
        const dictationId = getCurrentDictationIdForDb();
        const dictationLanguageCode = _getDictationLanguageCode();
        const selectedSentencePositions = _getSelectedSentencePositions(session);
        const cc = Number(completionCount) || 0;
        const sn = Number(successNumber) || 0;
        // Помечаем, что successes за это завершение будет записан в outbox
        // (через enqueueActivity ниже). Флаг сбрасывается при сбросе прогресса,
        // чтобы при повторном выполнении successes записался снова.
        if (cc > 0) {
          try { session._successRecordedThisCycle = true; } catch (eFlagSuccess) {}
        }
        const enqueued = await ob.enqueueActivity({
          type: type,
          count: 1,
          leadTimeMs: _getSessionSentenceTimeTotalMs(session),
          dictationId,
          date: null,
          dictationLanguageCode,
          selectedSentencePositions,
          mistakeCount: Number(mistakeCount) || 0,
          numberOfCharacters: Number(numberOfCharacters) || 0,
          moneyCount: Number(moneyCount) || 0,
          dateStart: session.dateStart || null,
          sourceGroupId: session.sourceGroupId || null,
          planDate: session.planDate || null,
          completionCount: cc,
          successNumber: sn,
        });
        if (!enqueued) {
          console.warn('[DM:handleActivity] enqueueActivity вернул false', { type, dictationId });
        }
      } else {
        console.warn('[DM:handleActivity] OutboxBatcher не найден');
      }
    } catch (e0ob) {
      console.warn('[DM:handleActivity] enqueueActivity: ошибка', e0ob);
    }

    // Сохраняем сессию в IndexedDB после каждого действия.
    // Важно: используем await, чтобы гарантировать сохранение ДО того,
    // как пользователь может закрыть страницу. Сессия в IDB — это кеш
    // состояния диктанта, который не должен участвовать в очереди OutboxBatcher.
    // Данные должны сохраняться моментально после начисления денег.
    try {
      var _store = getRuntimeStore();
      if (_store && typeof _store.persistToIdb === 'function') {
        await _store.persistToIdb();
      }
    } catch (_ePersist) {
    }

    // Обновляем строку в таблице стартового модального окна
    try {
      updateStartModalSentenceRow(session, key);
    } catch (eRow) {
    }

    // Обновляем табло предложения
    try {
      updateSentenceTabloFromSession(session, key);
    } catch (eTablo) {
    }

    // Обновляем прогресс заданий (включает accuracy)
    try {
      updateTaskProgressFromSession(session);
    } catch (eTask) {
    }

    // Если это действие завершает диктант (completionCount > 0) —
    // принудительно отправляем все накопленные данные на сервер.
    // Важно: flushAll вызывается ПОСЛЕ updateTaskProgressFromSession,
    // чтобы showCompletionModal (вызванная из updateTaskProgressFromSession)
    // успела увеличить session.completionCount.
    // Это гарантирует, что флаг (Number(session.completionCount) || 0) === 0
    // сработает корректно при повторных доработках.
    if (Number(completionCount) > 0) {
      try {
        const ob = window.OutboxBatcher;
        if (ob && typeof ob.flushAll === 'function') {
          await ob.flushAll();
        }
      } catch (eFlush) {
        console.warn('[DM:handleActivity] ошибка flushAll:', eFlush);
      }
    }

    // Обновляем видимость кнопки "Далее" только для текстовых активностей.
    // Для аудио-активностей кнопка "Далее" обновляется отдельно в onRecognitionComplete
    // (только при ok=true, т.е. ≥80%). Это предотвращает ситуацию, когда аудио при 50-80%
    // включает кнопку "Далее" (если textOk уже true, а audioOk ещё false).
    if (type !== 'audio') {
      try {
        updateNextButtonVisibilityFromSession(session);
      } catch (eNext) {
      }
    }
  }

  function resolveAudioToUrl(rawValue, dictId, lang) {
    try {
      const am = window.AudioManager;
      const v = String(rawValue || '').trim();
      if (!v) return '';
      if (v.startsWith('blob:')) return v;
      if (v.startsWith('/api/') || v.startsWith('http://') || v.startsWith('https://')) {
        if (am && typeof am.normalizeMediaUrl === 'function') return am.normalizeMediaUrl(v);
        return v;
      }
      const name = v.split('?', 1)[0].split('/').pop();
      if (!name) return '';
      if (am && typeof am.buildDictationAudioUrl === 'function') {
        return am.buildDictationAudioUrl(dictId, String(lang), name);
      }
      return '';
    } catch (e) {
      return '';
    }
  }

  function getPlaySequenceStartValue() {
    // Приоритет 1: runtime-значение window.playSequenceStart — именно его обновляет
    // applyToRuntime() в настройках аудио диктанта при изменении схемы (t/o) в процессе
    // выполнения. Раньше первым читался input #playSequenceStart из модалки ПРОФИЛЯ,
    // который не меняется при изменении настроек диктанта, из-за чего схема не применялась.
    try {
      if (window.playSequenceStart != null) {
        // Явно установленное значение (в т.ч. пустая строка) имеет приоритет.
        // Пустая строка означает "без аудио" — не подменяем её значением по умолчанию.
        return String(window.playSequenceStart).trim();
      }
    } catch (e) {
    }
    // Приоритет 2: поле ввода схемы в настройках аудио самого диктанта
    try {
      const el = document.getElementById('modal-playSequenceStart');
      const v = el && el.value != null ? String(el.value) : '';
      if (v.trim()) {
        return v.trim();
      }
    } catch (e) {
    }
    // Приоритет 3: поле ввода схемы в модалке профиля (устаревший fallback)
    try {
      const el = document.getElementById('playSequenceStart');
      const v = el && el.value != null ? String(el.value) : '';
      if (v.trim()) {
        return v.trim();
      }
    } catch (e) {
    }
    return 'oto';
  }

  function getStarCountingMode() {
    // Возвращает предпочитаемый пользователем способ учёта звёзд:
    // 'star' — перфекционист (добиваться целой звезды, полузвезда не считается),
    // 'half' — достаточно полузвезды (сразу переходить к аудио и далее).
    try {
      const um = window.UM;
      if (um && um.userData && um.userData.settings_json) {
        const raw = String(um.userData.settings_json || '');
        if (raw) {
          const parsed = JSON.parse(raw);
          const mode = parsed && parsed.star_counting != null ? String(parsed.star_counting).trim() : '';
          if (mode === 'half') return 'half';
        }
      }
    } catch (e) {
    }
    return 'star';
  }

  function getCheckCaseSetting() {
    // Возвращает true, если пользователь включил проверку регистра (Aa).
    try {
      const um = window.UM;
      if (um && um.userData && um.userData.settings_json) {
        const raw = String(um.userData.settings_json || '');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.check_case != null) return !!parsed.check_case;
        }
      }
    } catch (e) {
    }
    return false;
  }

  function getCheckPunctuationSetting() {
    // Возвращает true, если пользователь включил проверку пунктуации.
    try {
      const um = window.UM;
      if (um && um.userData && um.userData.settings_json) {
        const raw = String(um.userData.settings_json || '');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.check_punctuation != null) return !!parsed.check_punctuation;
        }
      }
    } catch (e) {
    }
    return false;
  }

  function loadPlaySequenceStartFromUser() {
    try {
      const um = window.UM;
      if (um && um.userData && um.userData.settings_json) {
        const raw = String(um.userData.settings_json || '');
        if (raw) {
          const parsed = JSON.parse(raw);
          const audio = parsed && parsed.audio && typeof parsed.audio === 'object' ? parsed.audio : {};
          if (audio.start != null) {
            window.playSequenceStart = String(audio.start).trim();
          }
          // Загружаем режим упражнения из настроек пользователя
          if (audio.exercise_mode != null && String(audio.exercise_mode).trim()) {
            const mode = String(audio.exercise_mode).trim();
            window.audioExerciseMode = normalizeAudioExerciseModeValue(mode);
          }
          // Загружаем флаги подсказок (перевод/оригинал)
          window.audioExerciseHintTranslation = !!audio.hint_translation;
          window.audioExerciseHintOriginal = !!audio.hint_original;
          // Миграция старых значений: audio-only-hint → audio-only + подсказка оригинала
          if (audio.exercise_mode === 'audio-only-hint') {
            window.audioExerciseMode = 'audio-only';
            window.audioExerciseHintOriginal = true;
            window.audioExerciseHintTranslation = false;
          } else if (audio.exercise_mode === 'audio-only-no-hint') {
            window.audioExerciseMode = 'audio-only';
            window.audioExerciseHintOriginal = false;
            window.audioExerciseHintTranslation = false;
          }
          return;
        }
      }
    } catch (e) {
    }
    // fallback: если settings_json нет, пробуем audio_start
    try {
      const um = window.UM;
      if (um && um.userData && um.userData.audio_start != null) {
        // Явное значение (в т.ч. пустая строка) сохраняем как есть — пустая строка означает "без аудио".
        window.playSequenceStart = String(um.userData.audio_start).trim();
        return;
      }
    } catch (e) {
    }
    // если ничего не нашли, ставим oto
    window.playSequenceStart = 'oto';
  }

  function playAudioSequence(sequence, { originalUrl, translationUrl }) {
    try {
      const am = window.AudioManager;
      if (!am || typeof am.play !== 'function') return;
      const seq = String(sequence || '').trim().toLowerCase();
      if (!seq) {
         return;
      }


      let originalBtn = null;
      try {
        const v = window.__dictationModalOriginalAudioVisual;
        if (v && v.playButton) originalBtn = v.playButton;
      } catch (e0) {
      }

      const steps = [];
      for (const ch of seq) {
        if (ch === 'o' && originalUrl) steps.push({ url: originalUrl, button: originalBtn });
        if (ch === 't' && translationUrl) steps.push({ url: translationUrl, button: document.getElementById('translationPlayButton') });
      }
      if (!steps.length) {
        return;
      }

      let i = 0;
      const runNext = () => {
        try {
          const step = steps[i++];
          if (!step) return;
          am.play(step.button || null, step.url, () => {
            runNext();
          });
        } catch (e) {
        }
      };
      runNext();
    } catch (e) {
    }
  }

  function updateAudioPlayersFromSession(session) {
    const started = !!dictationModalState.dictationStarted;
    
    try {
      const startModal = document.getElementById('start-modal');
      if (startModal && (startModal.style.display === 'flex' || startModal.style.display === 'block')) {
        
        return;
      }
    } catch (e0) {
    }

    // Если предложение полностью выполнено (звезда + аудио в зависимости от режима),
    // не проигрываем аудио — пользователь уже выполнил это задание.
    try {
      const st = getCurrentSentenceStateFromSession(session);
      if (st) {
        const completion = computeSentenceCompletionState(st);
        if (completion.textOk && completion.audioOk) {
          return;
        }
      }
    } catch (e0comp) {
    }

    const view = getCurrentSentenceViewFromSession(session);
    if (!view) return;

    const sentenceKey = (() => {
      try {
        if (view && view.key != null) return String(view.key);
      } catch (e) {
      }
      return '';
    })();

    let dictId = '';
    let langOrig = '';
    let langTr = '';
    try {
      const dictationData = document.getElementById('dictation-data');
      dictId = dictationData ? String(dictationData.getAttribute('data-dictation-id') || '').trim() : '';
      langOrig = dictationData ? String(dictationData.getAttribute('data-language-original') || '').trim() : '';
      langTr = dictationData ? String(dictationData.getAttribute('data-language-translation') || '').trim() : '';
    } catch (e1) {
    }

    const originalUrl = resolveAudioToUrl((view.audio_original != null ? view.audio_original : view.audio), dictId, langOrig);
    const translationUrl = resolveAudioToUrl((view.audio_translation != null ? view.audio_translation : view.audio_tr), dictId, langTr);
    

    try {
      const visual = window.__dictationModalOriginalAudioVisual;
      if (visual && typeof visual.setAudioPaths === 'function') {
        visual.setAudioPaths({ audio: originalUrl || null, audio_a: null, audio_f: null, audio_m: null });
      }
    } catch (e2) {
    }

    try {
      const btn = document.getElementById('translationPlayButton');
      if (btn) {
        btn.dataset.audioUrl = translationUrl || '';
        if (btn.dataset.boundDictationModal !== '1') {
          btn.dataset.boundDictationModal = '1';
          btn.addEventListener('click', (e) => {
            try {
              e.preventDefault();
              e.stopPropagation();
            } catch (e0) {
            }
            try {
              if (!dictationModalState.dictationStarted) return;
              const u = String(btn.dataset.audioUrl || '').trim();
              if (!u) return;
              if (window.AudioManager && typeof window.AudioManager.play === 'function') {
                window.AudioManager.play(btn, u);
              }
            } catch (e1) {
            }
          });
        }
      }
    } catch (e3) {
    }

    try {
      clearTimeout(dictationModalState._startSequenceTimer);
    } catch (e4) {
    }
    try {
      if (started) {
        const lastKey = (state && dictationModalState._lastStartSequenceKey != null) ? String(dictationModalState._lastStartSequenceKey) : '';
        // Защита от повторного запуска: если ключ предложения совпадает с предыдущим — пропускаем.
        // Если ключ пустой, используем fallback-защиту через _startSequencePlayed флаг.
        if (sentenceKey) {
          if (sentenceKey === lastKey) {
            return;
          }
          dictationModalState._lastStartSequenceKey = sentenceKey;
          dictationModalState._startSequencePlayed = false;
        } else {
          // Если ключ пустой, используем флаг _startSequencePlayed для защиты от повторного запуска
          if (dictationModalState._startSequencePlayed) {
            return;
          }
          dictationModalState._startSequencePlayed = true;
        }

        dictationModalState._startSequenceTimer = setTimeout(() => {
          try {
            const seq = getPlaySequenceStartValue();
            playAudioSequence(seq, { originalUrl, translationUrl });
          } catch (e0) {
          }
        }, 300);
      }
    } catch (e5) {
    }
  }

  function ensureSpeechPanel(session, parsed) {
    try {
      if (!window.DictationSpeechRecognitionPanel) return null;
    } catch (e0) {
      return null;
    }

    let panel = null;
    try {
      panel = dictationModalState._speechPanel;
    } catch (e1) {
    }
    // Если панель уже существует — не создаём новую, но всё равно обновляем
    // её параметры ниже (язык, режим, ожидаемый текст и т.д.).
    // Ранний return убран, чтобы при смене диктанта язык распознавания
    // обновлялся на новый (см. panel.setLanguage ниже).
    // Ключ предложения, которое было активным на момент начала записи.
    // Захватывается в onRecordingStart, чтобы onRecognitionComplete
    // применялся к правильному предложению, даже если пользователь
    // переключился на другое во время записи.
    // Храним в dictationModalState, чтобы гарантированно сбрасывать при каждом
    // вызове ensureSpeechPanel (даже если panel уже существует). Замыкания ниже
    // НЕ должны захватывать session — панель переиспользуется между диктантами.
    try {
      dictationModalState._recordingSentenceKey = null;
    } catch (eResetKey) {
    }
    if (!panel) {
      try {
        panel = new window.DictationSpeechRecognitionPanel({
        minMatchPercent: 80,
        onRecordingStart: function () {
          // Берём активную сессию в момент вызова: панель переиспользуется
          // между диктантами, поэтому захват session из замыкания устаревает.
          var session = window.__dictationModalActiveSession;
          try {
            var _v = getCurrentSentenceViewFromSession(session);
            dictationModalState._recordingSentenceKey = (_v && _v.key != null) ? String(_v.key) : null;
          } catch (e) {
            dictationModalState._recordingSentenceKey = null;
          }
          // При старте записи запускаем оба таймера:
          // - таймер аудио (30с) — проверяет аудио через 30 секунд
          // - таймер бездействия (60с) — тихо останавливает часы через 60 секунд бездействия
          // Начало записи также возобновляет таймер, если он был остановлен бездействием.
          _autoResumeTimer();
          startAudioCheckTimer();
        },
        onRecognitionComplete: async ({ ok, percent, cause, audioBlob }) => {
          // Сохраняем последнюю запись пользователя (единственный blob).
          try {
            setUserAudioBlob(audioBlob || null);
          } catch (eBlob) {
          }
          // При завершении распознавания очищаем таймер аудио (он одноразовый).
          // Таймер бездействия НЕ сбрасываем — он был запущен при старте записи
          // и должен сработать через 60с после старта (если пользователь не активен).
          // Сброс таймера бездействия происходит только от действий пользователя
          // через bindInactivityWatchers (keydown, mousemove и т.д.).
          clearAudioCheckTimer();
          // Берём активную сессию в момент вызова. Панель переиспользуется между
          // диктантами, и если захватывать session из замыкания, аудио будет
          // засчитываться первому (уже завершённому) диктанту — отсюда ложное
          // «Поздравляем, игра окончена» и незасчитанный микрофон.
          var session = window.__dictationModalActiveSession;
          if (!session) {
            return;
          }
          try {
            var _key = dictationModalState._recordingSentenceKey;
            if (_key == null) {
              // fallback: если ключ не был захвачен, берём текущее предложение
              var _v = getCurrentSentenceViewFromSession(session);
              _key = (_v && _v.key != null) ? String(_v.key) : null;
             }
            if (_key == null) {
               return;
            }
            const st = session.getState(_key);
   
            const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
             if (ok) {
              const next = (Number(st.number_of_audio) || 0) + 1;
              st.number_of_audio = next;
              var _add = 0;
              try {
                _add = getPricingValue('audio_activity_reward', 1);
                // audio_activity50_count НЕ увеличивается при ok=true (≥80%).
                // Этот счётчик только для записей 50-80% (см. ветку else if ниже).
                st.money_count = (Number(st.money_count) || 0) + _add;
                st.money_earned = (Number(st.money_earned) || 0) + _add;
                playUiSound('coins_plus_audio');
              } catch (e0s) {
              }
              // Аудио: символы и ошибки не добавляются (0, 0)
              // Проверяем, будет ли это действие последним (завершает ли диктант).
              let audioCompCount = 0;
              let audioSuccNumber = 0;
              try {
                if (_isDictationFullyCompleted(session)) {
                  audioCompCount = 1;
                  audioSuccNumber = (Number(session.completionCount) || 0) + 1;
                }
              } catch (eCompDetectAudio) {
              }
              const haResult = await handleActivity('audio', st, _key, session, _add, 0, 0, audioCompCount, audioSuccNumber);

              // После успешного аудио проверяем, выполнен ли академический минимум.
              // Если да — обновляем кнопку "Далее" и ставим таймер на паузу.
              try {
                const completion = computeSentenceCompletionState(st);
                
                if (completion.textOk && completion.audioOk) {
                  updateNextButtonVisibilityFromSession(session);
                  _pauseDictationTimer();
                }
              } catch (eCompAudio) {
              }
            } else if (pct >= 50) {
              st.audio_activity50_count = (Number(st.audio_activity50_count) || 0) + 1;
            } else {
              try { window.__forceFocusRecordAfterRecognition = true; } catch (e00) { }
            }

            // Обновляем табло предложения и прогресс после любого результата распознавания,
            // чтобы отобразить накопленные audio_activity50_count (кружочки) и кнопку обмена
            try {
              updateSentenceTabloFromSession(session, _key);
            } catch (eTablo) {
            }
            try {
              updateTaskProgressFromSession(session);
            } catch (eTask) {
            }

            try {
              // Если победное окно уже показано (showCompletionModal был вызван из
              // updateTaskProgressFromSession выше) — не перебиваем фокус кнопками диктанта.
              const completionModalEl = document.getElementById('completionModal');
              const completionShown = !!(completionModalEl && completionModalEl.style.display !== 'none');
              if (!completionShown && ok) {
                const checkBtn = document.getElementById('checkBtn');
                const nextBtn = document.getElementById('resultNextBtn');

                // Способ учёта звёзд:
                // - 'star' (перфекционист): после записи аудио возвращаем фокус на полузвезду
                //   (checkBtn), чтобы добиться целой звезды.
                // - 'half': полузвезды достаточно — после аудио ведём на кнопку "Далее".
                const starCounting = getStarCountingMode();
                if (starCounting === 'half') {
                  if (nextBtn && !nextBtn.disabled && typeof nextBtn.focus === 'function') {
                    nextBtn.focus();
                  } else if (checkBtn && !checkBtn.disabled && typeof checkBtn.focus === 'function') {
                    checkBtn.focus();
                  } else if (nextBtn && typeof nextBtn.focus === 'function') {
                    nextBtn.focus();
                  }
                } else {
                  if (checkBtn && !checkBtn.disabled && typeof checkBtn.focus === 'function') {
                    checkBtn.focus();
                  } else if (nextBtn && !nextBtn.disabled && typeof nextBtn.focus === 'function') {
                    nextBtn.focus();
                  } else if (checkBtn && typeof checkBtn.focus === 'function') {
                    checkBtn.focus();
                  }
                }
              } else if (!completionShown) {
                const rb = document.getElementById('recordButton');
                if (rb && typeof rb.focus === 'function') rb.focus();
              }
            } catch (e0) {
            }

            // Сохраняем сессию в IDB после любого результата распознавания,
            // включая случаи pct >= 50 (где handleActivity не вызывается).
            try { await _persistSessionToIdb(); } catch (ePersist) {}
          } catch (e) {
          }
        },
        });
        dictationModalState._speechPanel = panel;
      } catch (e2) {
        return null;
      }
    }

    try {
      bindCoinExchangeModal(session);
    } catch (e00) {
    }

    try {
      let langOrig = '';
      if (parsed && parsed.langOriginal) {
        langOrig = String(parsed.langOriginal);
      } else {
        const dictationData = document.getElementById('dictation-data');
        langOrig = dictationData ? String(dictationData.getAttribute('data-language-original') || '') : '';
      }
      if (langOrig) panel.setLanguage(langOrig);
    } catch (e3) {
    }

    try {
      // Применяем эффективный режим (локальный override кликом по иконке имеет
      // приоритет над сохранённым дефолтом). Передаём полное значение
      // (например 'route-off|tiny'), т.к. speech_recognition_unified.js проверяет
      // offline именно по префиксу 'route-off|'.
      const speechRecMode = _getEffectiveSpeechRecMode();
      // Если сохранённый/override режим сейчас недоступен (нет сети / нет модели),
      // подставляем первый доступный. При полном отсутствии доступных способов
      // показываем предупреждающую иконку.
      const available = _computeAvailableSpeechRecModes();
      if (!available.length) {
        panel.setMode('route');
        _renderDictationRecModeWarning();
      } else if (available.indexOf(speechRecMode) === -1) {
        panel.setMode(available[0]);
        _renderDictationRecModeIcon(available[0]);
      } else {
        panel.setMode(speechRecMode);
        _renderDictationRecModeIcon(speechRecMode);
      }
    } catch (eSm2) {
    }

    try {
      const view = getCurrentSentenceViewFromSession(session);
      if (view) panel.setExpectedText(String(view.text_original != null ? view.text_original : (view.text != null ? view.text : '')));
    } catch (e4) {
    }

    try {
      const enabled = getRequiredAudioRepeatsValue() > 0;
      panel.setEnabled(enabled);
    } catch (e5) {
    }

    return panel;
  }

  function initModalOriginalAudioPlayer(parsed) {
    try {
      const container = document.getElementById('originalAudioPlayer');
      if (!container) return;
      if (typeof AudioPlayerVisual === 'undefined') return;
      if (container.dataset.boundAudioVisual === '1') return;

      const visual = new AudioPlayerVisual(container);
      try {
        visual.setLanguage(String(parsed && parsed.langOriginal ? parsed.langOriginal : '').trim().toLowerCase());
      } catch (e0) {
      }

      visual.setOnPlayClick(() => {
        try {
          if (!dictationModalState.dictationStarted) return;
          const audioPath = visual.getCurrentAudioPath();
          if (!audioPath) return;
          if (window.AudioManager && typeof window.AudioManager.play === 'function') {
            window.AudioManager.play(visual.playButton || null, audioPath);
          }
        } catch (e) {
        }
      });

      visual.setOnPauseClick(() => {
        try {
          if (window.AudioManager && typeof window.AudioManager.pause === 'function') {
            window.AudioManager.pause();
          }
        } catch (e) {
        }
      });

      visual.setOnSpeedChange((rate) => {
        try {
          if (window.AudioManager && typeof window.AudioManager.setPlaybackRate === 'function') {
            window.AudioManager.setPlaybackRate(rate);
          }
        } catch (e) {
        }
      });

      visual.setOnProgressSeek((time) => {
        try {
          if (!window.AudioManager || typeof window.AudioManager.setCurrentTime !== 'function') return;
          window.AudioManager.setCurrentTime(time);
        } catch (e) {
        }
      });

      try {
        if (window.AudioManager && typeof window.AudioManager.setAudioPlayerVisual === 'function') {
          window.AudioManager.setAudioPlayerVisual(visual);
        }
      } catch (e1) {
      }

      try {
        window.__dictationModalOriginalAudioVisual = visual;
      } catch (e2) {
      }

      container.dataset.boundAudioVisual = '1';
    } catch (e) {
    }
  }

  function renderLucideCheckboxButton(btn, checked, disabled) {
    if (!btn) return;
    btn.dataset.checked = checked ? '1' : '0';
    btn.dataset.disabled = disabled ? '1' : '0';
    btn.setAttribute('aria-pressed', checked ? 'true' : 'false');
    btn.disabled = Boolean(disabled);
    btn.innerHTML = `<i data-lucide="${checked ? 'circle-check-big' : 'circle'}"></i>`;
    try {
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons({ root: btn });
      }
    } catch (e) {
    }
  }

  function renderModalLangPair(parsed) {
    try {
      const pairContainer = document.getElementById('dictationLangPair');
      if (!pairContainer) return;
      if (!window.LanguageManager || typeof window.initLanguageSelector !== 'function') {
        pairContainer.textContent = String(parsed && parsed.langOriginal ? parsed.langOriginal : '');
        return;
      }
      const languageData = window.LanguageManager.getLanguageData && window.LanguageManager.getLanguageData();
      if (!languageData) {
        pairContainer.textContent = String(parsed && parsed.langOriginal ? parsed.langOriginal : '');
        return;
      }
      pairContainer.innerHTML = '';

      const langOriginal = String(parsed && parsed.langOriginal ? parsed.langOriginal : '').trim().toLowerCase();
      if (!langOriginal || !languageData[langOriginal]) {
        pairContainer.textContent = String(parsed && parsed.langOriginal ? parsed.langOriginal : '');
        return;
      }

      // Собираем доступные языки перевода: сначала пробуем из langBlocks контента,
      // затем из сохранённых availableTranslations, затем из parsed.langTranslation
      var translationLangs = [];
      var initialDisplayLang = '';

      // Пытаемся получить translationLangs из загруженного контента
      try {
        var store = getRuntimeStore();
        if (store && parsed && parsed.dictationIdFormatted) {
          var content = store.getContent({ dictationId: parsed.dictationIdFormatted });
          if (content && content.langBlocks && content.langBlocks.length > 1) {
            for (var i = 1; i < content.langBlocks.length; i++) {
              var bl = content.langBlocks[i];
              if (bl && bl.lang && bl.lang !== langOriginal) {
                var nl = String(bl.lang).trim().toLowerCase();
                if (translationLangs.indexOf(nl) === -1) {
                  translationLangs.push(nl);
                }
              }
            }
          }
        }
      } catch (e) {}

      // Fallback: используем availableTranslations из карточки
      if (translationLangs.length === 0) {
        var cardTr = dictationModalState._availableTranslations || [];
        translationLangs = cardTr.filter(function(l) { return l && l !== langOriginal; });
      }

      // Fallback: используем langTranslation из parsed
      if (translationLangs.length === 0) {
        var pt = String(parsed && parsed.langTranslation ? parsed.langTranslation : '').trim().toLowerCase();
        if (pt && pt !== langOriginal && languageData[pt]) {
          translationLangs = [pt];
        }
      }

      // ОПРЕДЕЛЯЕМ НАЧАЛЬНЫЙ ЯЗЫК ОТОБРАЖЕНИЯ
      if (translationLangs.length === 0) {
        // Нет переводов — показываем только флаг оригинала
        dictationModalState._headerLangPairSelector = window.initLanguageSelector('dictationLangPair', {
          mode: 'flag-single',
          currentLearning: langOriginal,
          nativeLanguage: langOriginal,
          languageData: languageData
        });
      } else if (translationLangs.length === 1) {
        // Один перевод — фиксированная пара
        initialDisplayLang = translationLangs[0];
        dictationModalState._headerLangPairSelector = window.initLanguageSelector('dictationLangPair', {
          mode: 'flag-pair-fixed',
          currentLearning: langOriginal,
          nativeLanguage: initialDisplayLang,
          languageData: languageData
        });
      } else {
        // Несколько переводов — dropdown справа
        // Приоритет: родной язык пользователя, иначе первый из списка
        // USER_LANGUAGE_DATA может быть не установлен (если профиль не открывался),
        // поэтому fallback на window.UM.userData.native_language
        var userNativeLang = '';
        try {
          if (window.USER_LANGUAGE_DATA && window.USER_LANGUAGE_DATA.nativeLanguage) {
            userNativeLang = String(window.USER_LANGUAGE_DATA.nativeLanguage).toLowerCase();
          }
        } catch (e) {}
        if (!userNativeLang) {
          try {
            if (window.UM && window.UM.userData && window.UM.userData.native_language) {
              userNativeLang = String(window.UM.userData.native_language).toLowerCase();
            }
          } catch (e) {}
        }
        

        if (userNativeLang && translationLangs.indexOf(userNativeLang) !== -1) {
          initialDisplayLang = userNativeLang;
        } else {
          initialDisplayLang = translationLangs[0];
        }

        dictationModalState._headerLangPairSelector = window.initLanguageSelector('dictationLangPair', {
          mode: 'flag-pair-dropdown-right',
          currentLearning: langOriginal,
          nativeLanguage: initialDisplayLang,
          nativeLanguages: translationLangs,
          languageData: languageData,
          onLanguageChange: function(values) {
            var newLang = values.nativeLanguage || '';
            if (!newLang) return;
            _onTranslationLanguageChanged(newLang);
          }
        });
      }

      // Сохраняем начальный язык перевода в состоянии — будет применён к сессии после её создания
      dictationModalState._initialTranslationLang = initialDisplayLang || '';

      // Обновляем translationLanguage в сессии, если она уже создана
      if (initialDisplayLang) {
        try {
          var sess = window.__dictationModalActiveSession;
          if (sess) {
            sess.translationLanguage = initialDisplayLang;
          }
        } catch (e) {}
        // Обновляем data-language-translation для аудио
        try {
          var dd = document.getElementById('dictation-data');
          if (dd) dd.setAttribute('data-language-translation', initialDisplayLang);
        } catch (e) {}
        // Обновляем лейбл языка перевода у кнопки
        try {
          var trLabel = document.getElementById('dictationTranslationLanguage');
          if (trLabel) trLabel.textContent = initialDisplayLang;
        } catch (e) {}
      }
    } catch (e) {
    }
  }

  /**
   * Обработчик переключения языка перевода.
   * Обновляет translationLanguage в сессии, перерисовывает таблицу предложений,
   * обновляет data-language-translation для аудио.
   */
  function _onTranslationLanguageChanged(newLang) {
    try {
      if (!newLang) return;
      newLang = String(newLang).trim().toLowerCase();
      

      // Обновляем data-language-translation
      try {
        var dd = document.getElementById('dictation-data');
        if (dd) dd.setAttribute('data-language-translation', newLang);
      } catch (e) {}

      // Обновляем лейбл языка перевода у кнопки
      try {
        var trLabel = document.getElementById('dictationTranslationLanguage');
        if (trLabel) trLabel.textContent = newLang;
      } catch (e) {}

      // Обновляем translationLanguage в активной сессии
      var session = window.__dictationModalActiveSession;
      if (session) {
        session.translationLanguage = newLang;
        

        // Перерисовываем таблицу предложений с новым языком перевода
        try {
          renderStartModalSentencesTable(session);
        } catch (e) {}

        // Обновляем аудио перевода для текущего предложения
        // Делаем это ВСЕГДА (не только когда dictationStarted),
        // чтобы кнопка была готова к моменту старта диктанта
        try {
          var key = session.getCurrentKey();
          if (key) {
            var view = session.getSentenceView(key);
            
            if (view) {
              var dictationData = document.getElementById('dictation-data');
              var dictId = dictationData ? String(dictationData.getAttribute('data-dictation-id') || '').trim() : '';
              var translationUrl = resolveAudioToUrl(view.audio_translation, dictId, newLang);
              var btn = document.getElementById('translationPlayButton');
              
              if (btn) {
                btn.dataset.audioUrl = translationUrl || '';
              }
            }
          }
        } catch (e) {}
        // Если диктант уже запущен — также обновляем аудиоплееры
        if (dictationModalState.dictationStarted) {
          try { updateAudioPlayersFromSession(session); } catch (eu) {}
        }

        // Сохраняем сессию в IDB
        try { _persistSessionToIdb(); } catch (e) {}
      } else {
        
      }
    } catch (e) {
      console.error('[DM:_onTranslationLanguageChanged] ошибка:', e);
    }
  }

  function bindCheckButtonAsRepeat() {
    try {
      const btn = document.getElementById('checkBtn');
      if (!btn || btn.dataset.boundCheckRepeat === '1') return;
      btn.dataset.boundCheckRepeat = '1';
      btn.addEventListener('click', (e) => {
        try {
          e.preventDefault();
          e.stopPropagation();
        } catch (e0) {
        }

        try {
          // Срабатываем только если кнопка не в режиме "ready" (проверка текста)
          // и не disabled (режим star). Режимы повтора: half, repeat_activity
          if (btn.disabled) return;
          const isRepeatMode = btn.classList.contains('button-color-lightgreen') || btn.classList.contains('button-color-orange');
          if (!isRepeatMode) return;

          const session = window.__dictationModalActiveSession;
          if (!session) return;

          try {
            startNewRewardCycle();
          } catch (e00c) {
          }

          resetSentenceUiFromSession(session);
          // Сбрасываем кнопку "Далее" в disabled-состояние
          try {
            const nb = document.getElementById('resultNextBtn');
            if (nb) {
              nb.disabled = true;
              nb.classList.remove('button-color-yellow');
              nb.classList.add('button-color-gray');
            }
          } catch (e1) {
          }
          updateNavigatorFromSession(session);

          try {
            if (!dictationModalState.dictationStarted) return;
            const view = getCurrentSentenceViewFromSession(session);
            if (!view) return;

            const dictationData = document.getElementById('dictation-data');
            const dictId = dictationData ? String(dictationData.getAttribute('data-dictation-id') || '').trim() : '';
            const langOrig = dictationData ? String(dictationData.getAttribute('data-language-original') || '').trim() : '';
            const langTr = dictationData ? String(dictationData.getAttribute('data-language-translation') || '').trim() : '';

            const originalUrl = resolveAudioToUrl((view.audio_original != null ? view.audio_original : view.audio), dictId, langOrig);
            const translationUrl = resolveAudioToUrl((view.audio_translation != null ? view.audio_translation : view.audio_tr), dictId, langTr);
            const seq = getPlaySequenceStartValue();
            playAudioSequence(seq, { originalUrl, translationUrl });
          } catch (e2) {
          }
        } catch (e1) {
        }
      });
    } catch (e) {
    }
  }

  function renderModalCover(parsed) {

    try {
      const img = document.getElementById('dictationModalCover');
      if (!img) return;
      const dictId = parsed && parsed.dictationIdFormatted ? String(parsed.dictationIdFormatted) : '';
      const lang = parsed && parsed.langOriginal ? String(parsed.langOriginal) : '';

      // Единый принцип: приоритет у КАСТОМНОЙ обложки (cover_url из карточки),
      // которая уже указывает на версионированный файл /api/dictations_covers/<name>.
      // Только если её нет — fallback на обложку по языку/ID через CoverManager.
      let src = '';
      try {
        const customCover = (parsed && parsed.coverUrl)
          ? String(parsed.coverUrl)
          : String(dictationModalState.coverUrl || '');
        if (customCover) {
          src = customCover;
        } else if (window.CoverManager && typeof window.CoverManager.getCoverUrl === 'function') {
          src = window.CoverManager.getCoverUrl(dictId, lang);
        } else if (window.ImageManager && typeof window.ImageManager.getCoverUrl === 'function') {
          src = window.ImageManager.getCoverUrl(dictId, lang);
        }
      } catch (e0) {
        src = '';
      }

      try {
        if (src && window.maybeCacheBustDictationCover) {
          src = window.maybeCacheBustDictationCover(src);
        }
      } catch (e1) {
      }
      img.src = src || '/static/data/covers/cover_en.webp';
      img.onerror = () => {
        try { img.onerror = null; } catch (e1) {}
        img.src = '/static/data/covers/cover_en.webp';
      };

      // Клик по обложке диктанта (возле логотипа) — открывает ссылку на материалы
      // автора в новой вкладке, если она есть. Биндим один раз.
      try {
        if (!img.dataset.boundAuthorLink) {
          img.dataset.boundAuthorLink = '1';
          img.addEventListener('click', (e) => {
            try {
              const url = String(dictationModalState.authorMaterialsUrl || '').trim();
              if (!url) return;
              e.preventDefault();
              e.stopPropagation();
              window.open(url, '_blank', 'noopener,noreferrer');
            } catch (e2) {
            }
          });
        }
        const authorUrl = String(dictationModalState.authorMaterialsUrl || '').trim();
        if (authorUrl) {
          img.style.cursor = 'pointer';
          img.setAttribute('title', authorUrl);
          img.setAttribute('role', 'link');
          img.setAttribute('tabindex', '0');
        } else {
          img.style.cursor = '';
          img.removeAttribute('title');
          img.removeAttribute('role');
          img.removeAttribute('tabindex');
        }
      } catch (e3) {
      }
    } catch (e) {
    }
  }

  function setColumnsVisibilityByClass({ className, visible }) {
    try {
      const table = document.getElementById('sentences-table');
      if (!table) return;
      const cls = String(className || '').trim();
      if (!cls) return;
      const map = {
        'col-star': 'hide-star',
        'col-mic': 'hide-mic',
        'col-half-stars': 'hide-half-stars',
        'col-activities': 'hide-activities',
        'col-time': 'hide-time',
        'col-characters': 'hide-characters',
        'col-mistakes': 'hide-mistakes',
        'col-money-dt': 'hide-money-dt',
        'col-money-kt': 'hide-money-kt',
        'col-text-original': 'hide-original',
        'col-text-translation': 'hide-translation',
      };
      const hideClass = map[cls];
      if (!hideClass) return;
      table.classList.toggle(hideClass, !visible);
    } catch (e) {
    }
  }

  function updateColumnToggleButtonIcon(buttonId, checked) {
    try {
      const btn = document.getElementById(buttonId);
      if (!btn) return;
      const icon = btn.querySelector('.sentence-col-flag-icon');
      if (!icon) return;
      icon.setAttribute('data-lucide', checked ? 'circle-check-big' : 'circle');
      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons({ root: btn });
        }
      } catch (e1) {
      }
    } catch (e) {
    }
  }

  /**
   * Обновляет одну строку в таблице стартового модального окна
   * для указанного ключа предложения: звезда, микрофон, полузвёзды, активности, время.
   * Если таблица не открыта — ничего не делает.
   */
  function updateStartModalSentenceRow(session, key) {
    try {
      if (!session || key == null) return;
      const table = document.getElementById('sentences-table');
      if (!table) return;
      const tbody = table.querySelector('tbody');
      if (!tbody) return;

      const tr = tbody.querySelector(`tr[data-sentence-key="${CSS.escape(String(key))}"]`);
      if (!tr) return;

      const st = session.getState(key);
      if (!st) return;

      // --- Звезда / Полузвезда ---
      const tdStar = tr.querySelector('td.col-star');
      if (tdStar) {
        const perfect = Number(st.number_of_perfect) || 0;
        const corrected = Number(st.number_of_corrected) || 0;
        let starWrap = tdStar.querySelector('.star-icon');
        if (!starWrap) {
          starWrap = document.createElement('span');
          starWrap.className = 'star-icon';
          tdStar.innerHTML = '';
          tdStar.appendChild(starWrap);
        }
        starWrap.className = 'star-icon';
        if (perfect >= 1) {
          starWrap.classList.add('star-icon--perfect');
          starWrap.innerHTML = '<i data-lucide="star"></i>';
        } else if (corrected > 0) {
          starWrap.classList.add('star-icon--half');
          starWrap.innerHTML = '<i data-lucide="star-half"></i>';
        } else {
          starWrap.classList.add('star-icon--none');
          starWrap.innerHTML = '<i data-lucide="star-off"></i>';
        }
      }

      // --- Микрофон ---
      const tdMic = tr.querySelector('td.col-mic');
      if (tdMic) {
        const audioDone = Number(st.number_of_audio) || 0;
        let micWrap = tdMic.querySelector('.mic-icon--done, .mic-icon--none');
        if (!micWrap) {
          micWrap = document.createElement('span');
          tdMic.innerHTML = '';
          tdMic.appendChild(micWrap);
        }
        if (audioDone > 0) {
          micWrap.className = 'mic-icon--done';
          micWrap.innerHTML = '<i data-lucide="mic"></i>';
        } else {
          micWrap.className = 'mic-icon--none';
          micWrap.innerHTML = '<i data-lucide="mic-off"></i>';
        }
      }

      // --- Полузвёзды (number_of_corrected) ---
      const tdHalfStars = tr.querySelector('td.col-half-stars');
      if (tdHalfStars) {
        const halfStarCount = Number(st.number_of_corrected) || 0;
        tdHalfStars.innerHTML = '';
        if (halfStarCount > 0) {
          const halfSpan = document.createElement('span');
          halfSpan.className = 'half-star-count';
          halfSpan.innerHTML = '<i data-lucide="star-half"></i>' + String(halfStarCount);
          tdHalfStars.appendChild(halfSpan);
        }
      }

      // --- Активности (text_activity_count) ---
      const tdActivities = tr.querySelector('td.col-activities');
      if (tdActivities) {
        const activityCount = Number(st.text_activity_count) || 0;
        tdActivities.innerHTML = '';
        if (activityCount > 0) {
          const actSpan = document.createElement('span');
          actSpan.className = 'activity-count';
          actSpan.innerHTML = '<i data-lucide="candy"></i>' + String(activityCount);
          tdActivities.appendChild(actSpan);
        }
      }

      // --- Время (накопительное, из time_count) ---
      const tdTime = tr.querySelector('td.col-time');
      if (tdTime) {
        const timeMs = Number(st.time_count) || 0;
        tdTime.textContent = timeMs > 0 ? formatMmSs(timeMs) : '';
      }

      // --- Символы (number_of_characters) ---
      const tdChars = tr.querySelector('td.col-characters');
      if (tdChars) {
        const charsCount = Number(st.number_of_characters) || 0;
        tdChars.textContent = charsCount > 0 ? String(charsCount) : '';
      }

      // --- Ошибки (mistake_count) ---
      const tdMistakes = tr.querySelector('td.col-mistakes');
      if (tdMistakes) {
        const mistakesCount = Number(st.mistake_count) || 0;
        tdMistakes.textContent = mistakesCount > 0 ? String(mistakesCount) : '';
      }

      // --- Дт — заработано монет (money_earned) ---
      const tdMoneyDt = tr.querySelector('td.col-money-dt');
      if (tdMoneyDt) {
        const moneyEarned = Number(st.money_earned) || 0;
        tdMoneyDt.textContent = moneyEarned > 0 ? String(moneyEarned) : '';
      }

      // Обновляем lucide-иконки в этой строке
      try {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons({ root: tr });
        }
      } catch (e1) {
      }
    } catch (e) {
    }
  }

  function updateStartModalColumnsForMode() {
    try {
      const mode = getExerciseMode();
      // Режимы record и no-record — показываем колонку звезды, скрываем микрофон
      // Режим audio-only — показываем колонку микрофона, скрываем звезду
      const showStar = (mode === 'record' || mode === 'no-record');
      const showMic = (mode === 'audio-only');
      setColumnsVisibilityByClass({ className: 'col-star', visible: showStar });
      setColumnsVisibilityByClass({ className: 'col-mic', visible: showMic });
    } catch (e) {
    }
  }

  function applyStartModalColumnsPreset(preset) {
    const p = preset && typeof preset === 'object' ? preset : {};
    const showProgress = Boolean(p.progress);
    const showOrig = Boolean(p.original);
    const showTr = Boolean(p.translation);

    // Колонки прогресса: star, mic, half-stars, activities, time, characters, mistakes, money
    setColumnsVisibilityByClass({ className: 'col-star', visible: showProgress });
    setColumnsVisibilityByClass({ className: 'col-mic', visible: showProgress });
    setColumnsVisibilityByClass({ className: 'col-half-stars', visible: showProgress });
    setColumnsVisibilityByClass({ className: 'col-activities', visible: showProgress });
    setColumnsVisibilityByClass({ className: 'col-time', visible: showProgress });
    setColumnsVisibilityByClass({ className: 'col-characters', visible: showProgress });
    setColumnsVisibilityByClass({ className: 'col-mistakes', visible: showProgress });
    setColumnsVisibilityByClass({ className: 'col-money-dt', visible: showProgress });
    setColumnsVisibilityByClass({ className: 'col-text-original', visible: showOrig });
    setColumnsVisibilityByClass({ className: 'col-text-translation', visible: showTr });

    updateColumnToggleButtonIcon('toggleProgressColumnsBtn', showProgress);
    updateColumnToggleButtonIcon('toggleOriginalColumnBtn', showOrig);
    updateColumnToggleButtonIcon('toggleTranslationColumnBtn', showTr);

    try {
      window.__dictationStartModalColumnPrefs = { progress: showProgress, original: showOrig, translation: showTr };
    } catch (e) {
    }
  }

  function renderLucideTriStateCheckboxButton(btn, state, disabled) {
    if (!btn) return;
    const s = String(state || 'unchecked');
    const isChecked = s === 'checked';
    const isMixed = s === 'mixed';
    btn.dataset.checked = isChecked ? '1' : '0';
    btn.dataset.mixed = isMixed ? '1' : '0';
    btn.dataset.disabled = disabled ? '1' : '0';
    btn.setAttribute('aria-pressed', isChecked ? 'true' : 'false');
    btn.disabled = Boolean(disabled);
    const icon = isMixed ? 'circle-alert' : (isChecked ? 'circle-check-big' : 'circle');
    btn.innerHTML = `<i data-lucide="${icon}"></i>`;
    try {
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons({ root: btn });
      }
    } catch (e) {
    }
  }

  function getModal() {
    return document.getElementById(MODAL_ID);
  }

  function getBody() {
    return document.getElementById(BODY_ID);
  }

  function setUsername() {
    try {
      const target = document.getElementById('dictationModalUsername');
      if (!target) return;
      const source = document.querySelector('.username-text');
      target.textContent = source ? (source.textContent || '').trim() : '';
    } catch (e) {
    }
  }

  function bindAudioSettingsModalControls() {
    try {
      const m = document.getElementById('audioSettingsModal');
      if (!m) return;

      const getAudioSettingsDirty = () => {
        try {
          if (typeof window.__dictafanAudioSettingsModalDirty === 'boolean') {
            return window.__dictafanAudioSettingsModalDirty;
          }
        } catch (e0) {
        }
        try {
          const star = document.getElementById('audioSettingsDirtyStar');
          if (!star) return false;
          const inline = (star.style && star.style.display) ? String(star.style.display) : '';
          if (inline) return inline !== 'none';
          // fallback: computed style
          const computed = window.getComputedStyle ? window.getComputedStyle(star) : null;
          if (!computed) return false;
          return String(computed.display || '') !== 'none';
        } catch (e) {
          return false;
        }
      };

      const closeAudioSettingsModalNow = () => {
        try {
          m.style.display = 'none';
        } catch (e1) {
        }
        try {
          if (typeof window.updateRecognitionModeIcon === 'function') {
            window.updateRecognitionModeIcon();
          }
        } catch (e2) {
        }
        // Возобновляем таймер при закрытии настроек (сохранено или без изменений)
        _resumeDictationTimer();
      };

      const closeAudioSettingsModalWithConfirm = () => {
        try {
          if (!getAudioSettingsDirty()) {
            closeAudioSettingsModalNow();
            return;
          }

          if (window.DesktopConfirmModal && typeof window.DesktopConfirmModal.open === 'function') {
            window.DesktopConfirmModal.open({
              showSave: true,
              onDiscard: () => {
                try {
                  if (typeof window.__dictafanRestoreAudioSettingsModalSnapshot === 'function') {
                    window.__dictafanRestoreAudioSettingsModalSnapshot();
                  }
                } catch (e0) {
                }
                closeAudioSettingsModalNow();
                // Таймер возобновляется внутри closeAudioSettingsModalNow
              },
              onSave: async () => {
                try {
                  if (typeof window.__dictafanSaveAudioSettingsModal === 'function') {
                    await window.__dictafanSaveAudioSettingsModal();
                  } else {
                    const saveBtn = document.getElementById('saveAudioSettingsModalBtn');
                    if (saveBtn) saveBtn.click();
                  }
                } catch (e) {
                }
                closeAudioSettingsModalNow();
                // Таймер возобновляется внутри closeAudioSettingsModalNow
              },
            });
            return;
          }

          // fallback без универсальной модалки
          const wantSave = window.confirm('Есть несохранённые изменения. Сохранить и выйти?');
          if (wantSave) {
            try {
              const saveBtn = document.getElementById('saveAudioSettingsModalBtn');
              if (saveBtn) saveBtn.click();
            } catch (e) {
            }
            return;
          }
          const wantDiscard = window.confirm('Выйти без сохранения?');
          if (wantDiscard) closeAudioSettingsModalNow();
        } catch (e) {
          closeAudioSettingsModalNow();
        }
      };

      const closeBtn = document.getElementById('closeAudioSettingsModal');
      if (closeBtn && closeBtn.dataset.boundDictationModal !== '1') {
        closeBtn.dataset.boundDictationModal = '1';
        closeBtn.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          closeAudioSettingsModalWithConfirm();
        });
      }

      if (m.dataset.boundDictationModalBackdrop !== '1') {
        m.dataset.boundDictationModalBackdrop = '1';
        m.addEventListener('click', (e) => {
          try {
            if (e && e.target === m) {
              closeAudioSettingsModalWithConfirm();
            }
          } catch (e2) {
          }
        });
      }
    } catch (e) {
    }
  }

  function setAvatar() {
    try {
      const target = document.getElementById('dictationModalAvatar');
      if (!target) return;

      const source = document.querySelector('.user-avatar-small');
      if (!source) return;

      // Copy inline styles (background-image is usually there)
      target.style.cssText = source.style.cssText || '';

      // Copy classes that may affect avatar rendering
      target.className = source.className;
      target.id = 'dictationModalAvatar';
    } catch (e) {
    }
  }

  function renderLucide(root) {
    try {
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons({ root: root || document });
      }
    } catch (e) {
    }
  }

  function parseDictationHref(href) {
    // expected: /dictation/dict_123/en/uk
    try {
      const s = String(href || '').trim();
      const u = new URL(s, window.location.origin);
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length < 4) return null;
      if (parts[0] !== 'dictation') return null;
      return {
        dictationIdFormatted: parts[1],
        langOriginal: parts[2],
        langTranslation: parts[3],
      };
    } catch (e) {
      return null;
    }
  }

  function getDraftUserIdForKey() {
    try {
      const um = window.UM;
      const id = um?.userData?.id;
      if (id != null && String(id).trim()) return String(id).trim();
    } catch (e) {
    }
    return 'anon';
  }

  function getRuntimeStore() {
    try {
      if (window.__dictationRuntimeStore) return window.__dictationRuntimeStore;
      if (!window.DictationRuntime || !window.DictationRuntime.DictationSessionsStore) return null;
      window.__dictationRuntimeStore = new window.DictationRuntime.DictationSessionsStore({
        maxSessions: window.DictationRuntime.MAX_OPEN_SESSIONS || 5,
      });
      // НЕ вызываем restoreFromIdb() здесь — контент ещё не загружен,
      // и restoreFromIdb() пропустит все сессии (проверка allKeys.length === 0).
      // restoreFromIdb() вызывается в open() ПОСЛЕ загрузки контента.
      return window.__dictationRuntimeStore;
    } catch (e) {
      return null;
    }
  }

  /**
   * Вспомогательная функция для моментального сохранения сессии в IndexedDB.
   * Сохранение сессии (кеш состояния диктанта) не должно участвовать в очереди OutboxBatcher.
   * Данные должны сохраняться сразу после изменения состояния, чтобы при перезагрузке
   * страницы пользователь мог продолжить с того же места.
   *
   * Используется в местах, где меняется состояние сессии, но не начисляются деньги:
   * - переключение между предложениями (nextSentence/previousSentence)
   * - изменение selection_state (чекбоксы)
   * - сброс прогресса диктанта
   */
  async function _persistSessionToIdb() {
    try {
      const store = getRuntimeStore();
      if (store && typeof store.persistToIdb === 'function') {
        await store.persistToIdb();
      }
    } catch (e) {
      // silent — сохранение в кеш не критично для работы приложения
    }
  }

  async function loadSentencesFromIndexedDb({ dictationId }) {
    try {
      const idb = window.IdbManager;
      if (!idb || typeof idb.idbGet !== 'function' || typeof idb.openDraftDb !== 'function') {
        return null;
      }

      const dictId = String(dictationId || '').trim();
      if (!dictId) {
        return null;
      }

      const rawUserId = String(getDraftUserIdForKey());
      const candidateKeys = [];
      candidateKeys.push(`${rawUserId}:${dictId}`);
      try {
        const numericId = parseInt(dictId.replace(/^dict_/, ''), 10);
        if (Number.isFinite(numericId)) {
          candidateKeys.push(`${rawUserId}:${numericId}`);
          candidateKeys.push(`${rawUserId}:dict_${numericId}`);
          candidateKeys.push(`anon:dict_${numericId}`);
        }
      } catch (e) {
      }

      let cached = null;
      for (const key of candidateKeys) {
        cached = await idb.idbGet('dictations', key);
        const sentences = cached && Array.isArray(cached.sentences) ? cached.sentences : [];
        if (sentences.length) break;
        cached = null;
      }

      if (!cached) {
        const db = await idb.openDraftDb();
        try {
          cached = await new Promise((resolve) => {
            const tx = db.transaction('dictations', 'readonly');
            const store = tx.objectStore('dictations');
            const req = store.openCursor();
            req.onsuccess = () => {
              const cursor = req.result;
              if (!cursor) return resolve(null);
              const v = cursor.value;
              if (v && v.dictationId === dictId) {
                return resolve(v);
              }
              cursor.continue();
            };
            req.onerror = () => resolve(null);
          });
        } finally {
          try {
            db.close();
          } catch (e) {
          }
        }
      }

      const sentences = cached && Array.isArray(cached.sentences) ? cached.sentences : [];
      if (!sentences.length) {
        return null;
      }
      return {
        sentences,
        author_materials_url: cached && cached.author_materials_url ? String(cached.author_materials_url) : null,
        grammar_description: cached && cached.grammar_description ? String(cached.grammar_description) : null,
        title: cached && cached.title ? String(cached.title) : null,
        updated_at: cached && cached.updated_at ? String(cached.updated_at) : null,
        critical_error_count: cached && cached.critical_error_count !== undefined && cached.critical_error_count !== null
          ? Number(cached.critical_error_count)
          : null,
      };
    } catch (e) {
      return null;
    }
  }

  async function fetchSentencesFromServerAndCache({ dictationId }) {
    const dictId = String(dictationId || '').trim();
    
    if (!dictId) {
      
      throw new Error('missing_dictation_params');
    }

    // Извлекаем числовой ID из формата "dict_40" или "40"
    const numericMatch = dictId.match(/^dict_(\d+)$/);
    const numericId = numericMatch ? numericMatch[1] : dictId;
    

    // Используем простой endpoint, который принимает только ID диктанта
    const url = `/api/dictation/${encodeURIComponent(numericId)}/sentences`;
    
    const response = await fetch(url, { method: 'GET', cache: 'no-store' });
    
    if (!response.ok) {
      const text = await response.text();
      
      throw new Error(`fetch_sentences_failed_${response.status}_${text}`);
    }
    const data = await response.json();
    
    const sentences = (data && Array.isArray(data.sentences)) ? data.sentences : [];
    if (!sentences.length) {
      
      throw new Error('empty_sentences');
    }
    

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

    const idb = window.IdbManager;
    if (idb && typeof idb.idbPut === 'function') {
      const userId = String(getDraftUserIdForKey());
      const key = `${userId}:${dictId}`;
      await idb.idbPut('dictations', {
        key,
        dictationId: dictId,
        sentences,
        audio_user_shared: (data && data.audio_user_shared) ? String(data.audio_user_shared) : null,
        author_materials_url: (data && data.author_materials_url) ? String(data.author_materials_url) : null,
        grammar_description: (data && data.grammar_description) ? String(data.grammar_description) : null,
        title: (data && data.title) ? String(data.title) : null,
        updated_at: (data && data.updated_at) ? String(data.updated_at) : null,
        critical_error_count: (data && data.critical_error_count !== undefined && data.critical_error_count !== null)
          ? Number(data.critical_error_count)
          : null,
        updatedAt: Date.now(),
      });
    }

    try {
      setTimeout(() => {
        try {
          const am = window.AudioManager;
          if (!am || typeof am.normalizeMediaUrl !== 'function' || typeof am.buildDictationAudioUrl !== 'function' || typeof am.prefetchMediaUrls !== 'function') return;
          const audioUrls = [];
          const resolveAudioToUrl = (rawValue, lang) => {
            const v = String(rawValue || '').trim();
            if (!v) return null;
            if (v.startsWith('blob:')) return v;
            if (v.startsWith('/api/')) return am.normalizeMediaUrl(v);
            if (v.startsWith('http://') || v.startsWith('https://')) return am.normalizeMediaUrl(v);
            const name = v.split('?', 1)[0].split('/').pop();
            if (!name) return null;
            return am.buildDictationAudioUrl(dictId, String(lang), name);
          };
          for (const s of sentences) {
            if (!s || typeof s !== 'object') continue;
            const lang = s.language_code || '';
            const u = resolveAudioToUrl(s.audio, lang);
            if (u) audioUrls.push(u);
          }
          const unique = Array.from(new Set(audioUrls.filter(Boolean)));
          if (unique.length) {
            am.prefetchMediaUrls(unique, { concurrency: 4 }).catch(() => {});
          }
        } catch (e) {
        }
      }, 0);
    } catch (e) {
    }

    return sentences;
  }

  async function ensureDictationContentLoadedToRuntime({ dictationIdFormatted, langOriginal }) {
    const store = getRuntimeStore();
    
    if (!store) {
     throw new Error('DictationRuntime_not_loaded');
    }

    const dictationId = String(dictationIdFormatted || '').trim();
    if (!dictationId) {
      throw new Error('missing_dictation_params');
    }

    const cachedMeta = await loadSentencesFromIndexedDb({ dictationId });
    let sentences = cachedMeta && Array.isArray(cachedMeta.sentences) ? cachedMeta.sentences : null;

    // Если в кеше есть author_materials_url/title — применяем их как fallback,
    // чтобы диктант открывался офлайн с теми же метаданными, что и онлайн.
    try {
      if (cachedMeta) {
        if (cachedMeta.critical_error_count !== undefined && cachedMeta.critical_error_count !== null) {
          dictationModalState.criticalErrorCount = Number(cachedMeta.critical_error_count);
        }
        if (cachedMeta.grammar_description && !dictationModalState.grammarDescription) {
          _applyGrammarDescription(String(cachedMeta.grammar_description));
        }
        if (cachedMeta.author_materials_url && !dictationModalState.authorMaterialsUrl) {
          dictationModalState.authorMaterialsUrl = String(cachedMeta.author_materials_url);
          const dictationData = document.getElementById('dictation-data');
          if (dictationData) dictationData.setAttribute('data-author-materials-url', dictationModalState.authorMaterialsUrl);
        }
        if (cachedMeta.title) {
          const dictationData = document.getElementById('dictation-data');
          if (dictationData) {
            const existing = String(dictationData.getAttribute('data-title-orig') || '').trim();
            if (!existing) {
              dictationData.setAttribute('data-title-orig', String(cachedMeta.title));
              _updateDictationTitle(String(cachedMeta.title));
            }
          }
        }
      }
    } catch (eMeta) {
    }

    // Если в кеше уже есть предложения — при наличии интернета проверяем,
    // не изменился ли диктант на сервере (учитель мог отредактировать и сохранить).
    // Сравниваем updated_at: если версии разошлись — перезагружаем кеш.
    if (Array.isArray(sentences) && sentences.length > 0) {
      try {
        const numericMatch = dictationId.match(/^dict_(\d+)$/);
        const numericId = numericMatch ? numericMatch[1] : String(dictationId).replace(/^dict_/, '');
        const metaResp = await fetch(`/api/dictation/${encodeURIComponent(numericId)}/meta`, { method: 'GET', cache: 'no-store' });
        if (metaResp.ok) {
          const meta = await metaResp.json();
          const serverUpdatedAt = meta && meta.success ? String(meta.updated_at || '') : '';
          const cachedUpdatedAt = cachedMeta && cachedMeta.updated_at ? String(cachedMeta.updated_at) : '';

          // Порог критических ошибок берём из свежего /meta ответа всегда,
          // даже если кеш предложений ещё актуален. Это покрывает старый кеш
          // (записанный до появления critical_error_count в IDB) и prefetch-кеш
          // из dictation_kart, где порог не сохранялся.
          if (meta && meta.success && meta.critical_error_count !== undefined && meta.critical_error_count !== null) {
            dictationModalState.criticalErrorCount = Number(meta.critical_error_count);
          }

          if (serverUpdatedAt && cachedUpdatedAt !== serverUpdatedAt) {
            
            await fetchSentencesFromServerAndCache({ dictationId });
            const freshMeta = await loadSentencesFromIndexedDb({ dictationId });
            sentences = freshMeta && Array.isArray(freshMeta.sentences) ? freshMeta.sentences : sentences;
            if (freshMeta) {
              if (freshMeta.critical_error_count !== undefined && freshMeta.critical_error_count !== null) {
                dictationModalState.criticalErrorCount = Number(freshMeta.critical_error_count);
              }
              if (freshMeta.grammar_description) {
                _applyGrammarDescription(String(freshMeta.grammar_description));
              }
              if (freshMeta.author_materials_url) {
                dictationModalState.authorMaterialsUrl = String(freshMeta.author_materials_url);
                const dd = document.getElementById('dictation-data');
                if (dd) dd.setAttribute('data-author-materials-url', dictationModalState.authorMaterialsUrl);
              }
              if (freshMeta.title) {
                const dd = document.getElementById('dictation-data');
                if (dd) {
                  dd.setAttribute('data-title-orig', String(freshMeta.title));
                  _updateDictationTitle(String(freshMeta.title));
                }
              }
            }
          }
        }
      } catch (e) {
        // Нет интернета или сервер недоступен — остаёмся на кешированной версии.
      }
    }

    if (!Array.isArray(sentences) || sentences.length === 0) {
      try {
        if (window.DesktopToast && typeof window.DesktopToast.show === 'function') {
          window.DesktopToast.show('Данных нет в кеше. Загружаю из интернета…', 'info', 2500);
        } else if (typeof window.showSaveToast === 'function') {
          window.showSaveToast('Данных нет в кеше. Загружаю из интернета…', 'info', 2500);
        }
      } catch (e) {
      }

      try {
        if (window.DesktopLoadingModal && typeof window.DesktopLoadingModal.show === 'function') {
          window.DesktopLoadingModal.show('Загрузка диктанта в кеш…');
        } else if (typeof window.showDictationCacheFetchOverlay === 'function') {
          window.showDictationCacheFetchOverlay('Загрузка диктанта в кеш…');
        }
      } catch (e) {
      }

      try {
        await fetchSentencesFromServerAndCache({ dictationId });
      } catch (e) {
        try {
          if (window.DesktopLoadingModal && typeof window.DesktopLoadingModal.hide === 'function') {
            window.DesktopLoadingModal.hide();
          } else if (typeof window.hideDictationCacheFetchOverlay === 'function') {
            window.hideDictationCacheFetchOverlay();
          }
        } catch (e0) {
        }

        try {
          const raw = e && e.message ? String(e.message) : String(e);
          const isStorage = raw.includes('fetch_sentences_failed_503')
            || raw.includes('fetch_sentences_failed_502')
            || raw.includes('_503_')
            || raw.includes('_502_');
          if (typeof window.showNoSelectionModal === 'function') {
            if (isStorage) {
              window.showNoSelectionModal('Хранилище временно недоступно. Попробуй ещё раз позже.');
            } else {
              window.showNoSelectionModal('Не удалось загрузить диктант. Проверь интернет и обнови страницу.');
            }
          }
        } catch (e1) {
        }

        throw e;
      }

      const freshMeta = await loadSentencesFromIndexedDb({ dictationId });
      sentences = freshMeta && Array.isArray(freshMeta.sentences) ? freshMeta.sentences : null;
      try {
        if (freshMeta && freshMeta.critical_error_count !== undefined && freshMeta.critical_error_count !== null) {
          dictationModalState.criticalErrorCount = Number(freshMeta.critical_error_count);
        }
      } catch (eCrit) {
      }
      try {
        if (window.DesktopLoadingModal && typeof window.DesktopLoadingModal.hide === 'function') {
          window.DesktopLoadingModal.hide();
        } else if (typeof window.hideDictationCacheFetchOverlay === 'function') {
          window.hideDictationCacheFetchOverlay();
        }
      } catch (e) {
      }
    }
    if (!Array.isArray(sentences) || sentences.length === 0) {
      try {
        if (typeof window.showNoSelectionModal === 'function') {
          window.showNoSelectionModal('Не удалось сохранить диктант в кеш. Обнови страницу.');
        }
      } catch (e) {
      }
      throw new Error('empty_sentences');
    }

    store.setContentSentences({ dictationId, sentences, originalLanguage: langOriginal });

    // ПРОВЕРЯЕМ СРАЗУ ПОСЛЕ УСТАНОВКИ
    try {
      const verifyContent = store.getContent({ dictationId });
      
    } catch (eVerify) {
      console.error('[DM:loadContent] ошибка проверки после setContentSentences:', eVerify);
    }

    return true;
  }

  function getOrCreateDefaultSessionFromParsed(parsed, subsetPositions = null, launchCtx = null) {
    const store = getRuntimeStore();
    
    if (!store) {
      console.warn('[DM:getOrCreateSession] store is null — DictationRuntime не загружен');
      return null;
    }

    const dictationId = String(parsed?.dictationIdFormatted || '').trim();
    if (!dictationId) {
      console.warn('[DM:getOrCreateSession] dictationId пустой');
      return null;
    }
    

    // Проверяем, что контент загружен и не пустой
    const content = store.getContent({ dictationId });
    const allKeys = content ? content.getAllKeys() : [];
    
    if (!allKeys.length) {
      // Контент не загружен — не создаём сессию с пустыми данными
      console.warn('[DM:getOrCreateSession] КОНТЕНТ ПУСТ — возвращаем null');
      return null;
    }

    // Извлекаем assignment launch context (plan_date, source_group_id)
    let sourceGroupId = null;
    let planDate = null;
    if (launchCtx) {
      sourceGroupId = launchCtx.source_group_id ? Number(launchCtx.source_group_id) : null;
      planDate = launchCtx.plan_date ? String(launchCtx.plan_date) : null;
    }

    const session = store.getOrCreateSession({
      dictationId,
      exerciseId: null,
      subsetPositions,
      subsetSignature: null,
      sourceGroupId,
      planDate,
    });
    

    // Если сессия была восстановлена из IndexedDB (у неё уже есть прогресс:
    // activeKeys установлен), возвращаем её как есть — пользователь продолжит
    // с того же места. Переинициализация выбора ниже сбросила бы весь прогресс.
    if (Array.isArray(session.activeKeys) && session.activeKeys.length > 0) {
      
      return session;
    }

    try {
      const hasSubset = Array.isArray(subsetPositions) && subsetPositions.length > 0;
      if (!hasSubset) {
        session.setActiveSubsetByKeys(allKeys);
        session.ensureDefaultSelection();
      } else {
        const wanted = new Set(subsetPositions.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0));
        const cores = content && typeof content.getAllSentenceCores === 'function' ? content.getAllSentenceCores() : [];
        let subsetKeys = Array.isArray(cores)
          ? cores
            .filter((c) => c && wanted.has(Number(c.position)))
            .map((c) => String(c.key))
            .filter(Boolean)
          : [];

        // Если ни одно предложение не имеет position (все position === null),
        // используем порядковые номера (index + 1) для фильтрации
        if (subsetKeys.length === 0 && cores.length > 0) {
          const hasAnyPosition = cores.some((c) => c && c.position != null);
          if (!hasAnyPosition) {
            subsetKeys = cores
              .filter((c, idx) => c && wanted.has(idx + 1))
              .map((c) => String(c.key))
              .filter(Boolean);
          }
        }

        session.setActiveSubsetByKeys(subsetKeys);
        for (const k of subsetKeys) {
          try { session.setSelectionState(k, 'checked'); } catch (e0) { }
        }
        session.ensureDefaultSelection();
      }
    } catch (e) {
    }

    return session;
  }

  function renderStartModalSentencesTable(session) {
    try {
      const table = document.getElementById('sentences-table');
      if (!table) return;
      const tbody = table.querySelector('tbody');
      if (!tbody) return;
      tbody.innerHTML = '';

      // activeKeys === null означает "весь диктант", используем все ключи
      // activeKeys === [] означает "пустой subset" — показываем все ключи как fallback
      const activeKeys = session && session.activeKeys;
      const keys = (activeKeys && activeKeys.length > 0) ? activeKeys : (session && session.content ? session.content.getAllKeys() : []);
      const list = Array.isArray(keys) ? keys : [];

      list.forEach((key, idx) => {
        const view = session.getSentenceView(key);
        if (!view) return;

        const st = session.getState(key);
        const isCompleted = st && String(st.selection_state) === 'completed';

        const tr = document.createElement('tr');
        tr.dataset.sentenceKey = String(view.key);
        if (isCompleted) {
          tr.style.opacity = '0.45';
          tr.style.pointerEvents = 'none';
        }

        const tdNum = document.createElement('td');
        const position = Number.isFinite(view.position) ? view.position : '';
        // Дробь (номер в упражнении / номер во всём диктанте) показываем ТОЛЬКО
        // когда запущено упражнение (subsetPositions непустой). Для всего диктанта
        // всегда показываем простую последовательную нумерацию 1, 2, 3...
        const isSubset = Array.isArray(session.subsetPositions) && session.subsetPositions.length > 0;
        let numText = String(idx + 1);
        if (isSubset && position) {
          numText = ((idx + 1) === position) ? String(idx + 1) : (String(idx + 1) + '/' + String(position));
        }
        tdNum.textContent = numText;

        const tdChoice = document.createElement('td');
        tdChoice.className = 'col-choice';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'all-checkbox-btn';
        btn.setAttribute('aria-label', 'Выбрать предложение');

        // selection_state хранится в сессии, а не в view (getSentenceView возвращает сырой объект предложения)
        const initialState = session.getState(key);
        const isChecked = initialState && initialState.selection_state === 'checked';
        renderLucideCheckboxButton(btn, isChecked, false);

        // Если предложение выполнено (completed) — кнопка неактивна
        if (isCompleted) {
          btn.disabled = true;
          btn.style.opacity = '0.5';
          btn.style.cursor = 'default';
        }

        btn.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }

          try {
            const st2 = session.getState(view.key);
            const cur = st2 && st2.selection_state ? String(st2.selection_state) : 'unchecked';
            // Не даём переключать completed-строки
            if (cur === 'completed') return;
            const next = (cur === 'checked') ? 'unchecked' : 'checked';
            session.setSelectionState(view.key, next);
            session.ensureDefaultSelection();
            const updatedState = session.getState(view.key);
            renderLucideCheckboxButton(btn, updatedState && updatedState.selection_state === 'checked', false);
            try {
              updateAllCheckboxButtonFromSession(session);
            } catch (e2) {
            }
            updateNavigatorFromSession(session);
            // Сохраняем сессию в IDB после изменения selection_state
            try { _persistSessionToIdb(); } catch (e3) {}
          } catch (e1) {
          }
        });

        tdChoice.appendChild(btn);

        // --- Колонка: Звезда / Полузвезда ---
        const tdStar = document.createElement('td');
        tdStar.className = 'col-star';
        const perfect = Number(st && st.number_of_perfect) || 0;
        const corrected = Number(st && st.number_of_corrected) || 0;
        const starWrap = document.createElement('span');
        starWrap.className = 'star-icon';
        if (perfect >= 1) {
          starWrap.classList.add('star-icon--perfect');
          starWrap.innerHTML = '<i data-lucide="star"></i>';
        } else if (corrected > 0) {
          starWrap.classList.add('star-icon--half');
          starWrap.innerHTML = '<i data-lucide="star-half"></i>';
        } else {
          starWrap.classList.add('star-icon--none');
          starWrap.innerHTML = '<i data-lucide="star-off"></i>';
        }
        tdStar.appendChild(starWrap);

        // --- Колонка: Микрофон ---
        const tdMic = document.createElement('td');
        tdMic.className = 'col-mic';
        const audioDone = Number(st && st.number_of_audio) || 0;
        const micWrap = document.createElement('span');
        if (audioDone > 0) {
          micWrap.className = 'mic-icon--done';
          micWrap.innerHTML = '<i data-lucide="mic"></i>';
        } else {
          micWrap.className = 'mic-icon--none';
          micWrap.innerHTML = '<i data-lucide="mic-off"></i>';
        }
        tdMic.appendChild(micWrap);

        // --- Колонка: Полузвёзды (number_of_corrected) ---
        const tdHalfStars = document.createElement('td');
        tdHalfStars.className = 'col-half-stars';
        const halfStarCount = Number(st && st.number_of_corrected) || 0;
        if (halfStarCount > 0) {
          const halfSpan = document.createElement('span');
          halfSpan.className = 'half-star-count';
          halfSpan.innerHTML = '<i data-lucide="star-half"></i>' + String(halfStarCount);
          tdHalfStars.appendChild(halfSpan);
        }

        // --- Колонка: Активности (text_activity_count) ---
        const tdActivities = document.createElement('td');
        tdActivities.className = 'col-activities';
        const activityCount = Number(st && st.text_activity_count) || 0;
        if (activityCount > 0) {
          const actSpan = document.createElement('span');
          actSpan.className = 'activity-count';
          actSpan.innerHTML = '<i data-lucide="candy"></i>' + String(activityCount);
          tdActivities.appendChild(actSpan);
        }

        // --- Колонка: Время (накопительное, из time_count) ---
        const tdTime = document.createElement('td');
        tdTime.className = 'col-time';
        const timeMs = st && Number(st.time_count) || 0;
        tdTime.textContent = timeMs > 0 ? formatMmSs(timeMs) : '';

        // --- Колонка: Символы (number_of_characters) ---
        const tdChars = document.createElement('td');
        tdChars.className = 'col-characters';
        const charsCount = Number(st && st.number_of_characters) || 0;
        tdChars.textContent = charsCount > 0 ? String(charsCount) : '';

        // --- Колонка: Ошибки (mistake_count) ---
        const tdMistakes = document.createElement('td');
        tdMistakes.className = 'col-mistakes';
        const mistakesCount = Number(st && st.mistake_count) || 0;
        tdMistakes.textContent = mistakesCount > 0 ? String(mistakesCount) : '';

        // --- Колонка: Дт — заработано монет (money_earned) ---
        const tdMoneyDt = document.createElement('td');
        tdMoneyDt.className = 'col-money-dt';
        const moneyEarned = Number(st && st.money_earned) || 0;
        tdMoneyDt.textContent = moneyEarned > 0 ? String(moneyEarned) : '';

        const tdOrig = document.createElement('td');
        tdOrig.className = 'col-text-original';
        tdOrig.textContent = String(view.text_original || '');

        const tdTr = document.createElement('td');
        tdTr.className = 'col-text-translation';
        tdTr.textContent = String(view.text_translation || '');

        tr.appendChild(tdNum);
        tr.appendChild(tdChoice);
        tr.appendChild(tdStar);
        tr.appendChild(tdMic);
        tr.appendChild(tdHalfStars);
        tr.appendChild(tdActivities);
        tr.appendChild(tdTime);
        tr.appendChild(tdChars);
        tr.appendChild(tdMistakes);
        tr.appendChild(tdMoneyDt);
        tr.appendChild(tdOrig);
        tr.appendChild(tdTr);

        tbody.appendChild(tr);
      });

      renderLucide(table);

      try {
        updateAllCheckboxButtonFromSession(session);
      } catch (e1) {
      }
    } catch (e) {
    }
  }

  function isHeaderToggleProtectedState(state) {
    try {
      const s = state && dictationModalState.selection_state ? String(dictationModalState.selection_state) : '';
      return s === 'completed';
    } catch (e) {
      return false;
    }
  }

  function computeAllCheckboxCheckedState(session) {
    try {
      // activeKeys === null означает "весь диктант", используем все ключи контента
      const activeKeys = session && session.activeKeys;
      const keys = (activeKeys && activeKeys.length > 0) ? activeKeys : (session && session.content ? session.content.getAllKeys() : []);
      const list = Array.isArray(keys) ? keys : [];
      let eligible = 0;
      let checked = 0;
      for (const k of list) {
        const st = session.getState(k);
        if (isHeaderToggleProtectedState(st)) continue;
        eligible += 1;
        if (st && String(st.selection_state) === 'checked') checked += 1;
      }
      if (!eligible) return false;
      return checked === eligible;
    } catch (e) {
      return false;
    }
  }

  function computeAllCheckboxTriState(session) {
    try {
      // activeKeys === null означает "весь диктант", используем все ключи контента
      const activeKeys = session && session.activeKeys;
      const keys = (activeKeys && activeKeys.length > 0) ? activeKeys : (session && session.content ? session.content.getAllKeys() : []);
      const list = Array.isArray(keys) ? keys : [];
      let eligible = 0;
      let checked = 0;
      let unchecked = 0;
      for (const k of list) {
        const st = session.getState(k);
        if (isHeaderToggleProtectedState(st)) continue;
        eligible += 1;
        const cur = st && st.selection_state ? String(st.selection_state) : 'unchecked';
        if (cur === 'checked') checked += 1;
        else unchecked += 1;
      }
      if (!eligible) return 'unchecked';
      if (checked === eligible) return 'checked';
      if (unchecked === eligible) return 'unchecked';
      return 'mixed';
    } catch (e) {
      return 'unchecked';
    }
  }

  function updateAllCheckboxButtonFromSession(session) {
    try {
      const btn = document.getElementById('allCheckbox');
      if (!btn) return;
      const state = computeAllCheckboxTriState(session);
      renderLucideTriStateCheckboxButton(btn, state, false);
    } catch (e) {
    }
  }

  function applyHeaderToggleToRows(session, targetState) {
    try {
      const table = document.getElementById('sentences-table');
      if (!table) return;
      const tbody = table.querySelector('tbody');
      if (!tbody) return;
      const rows = Array.from(tbody.querySelectorAll('tr'));

      for (const tr of rows) {
        const key = tr && tr.dataset ? String(tr.dataset.sentenceKey || '') : '';
        if (!key) continue;
        const st = session.getState(key);
        if (isHeaderToggleProtectedState(st)) continue;
        session.setSelectionState(key, targetState);
      }

      for (const tr of rows) {
        const key = tr && tr.dataset ? String(tr.dataset.sentenceKey || '') : '';
        if (!key) continue;
        const btn = tr.querySelector('button.all-checkbox-btn');
        if (!btn) continue;
        const st = session.getState(key);
        const isCompleted = isHeaderToggleProtectedState(st);
        const isChecked = st && String(st.selection_state) === 'checked';
        renderLucideCheckboxButton(btn, isChecked, false);
        try {
          if (isCompleted) {
            btn.title = 'Выполнено';
          } else {
            btn.title = 'Выбрать предложение';
          }
        } catch (e0) {
        }
      }

      updateAllCheckboxButtonFromSession(session);
      updateNavigatorFromSession(session);
    } catch (e) {
    }
  }

  function refreshSelectedCounters(session) {
    try {
      const totalEl = document.getElementById('sentenceTotalNumber');
      if (totalEl) totalEl.textContent = `/ ${session && Array.isArray(session.selectedKeys) ? session.selectedKeys.length : 0}`;
    } catch (e) {
    }
    try {
      const curEl = document.getElementById('sentenceCurrentNumber');
      if (curEl) curEl.textContent = '1';
    } catch (e) {
    }
  }

  function updateNavigatorFromSession(session) {
    try {
      const totalEl = document.getElementById('sentenceTotalNumber');
      if (totalEl) totalEl.textContent = `/ ${session && Array.isArray(session.selectedKeys) ? session.selectedKeys.length : 0}`;
    } catch (e) {
    }
    try {
      const curEl = document.getElementById('sentenceCurrentNumber');
      const cur = session && session.selectedKeys && session.selectedKeys.length ? (session.currentSelectedIndex + 1) : 0;
      if (curEl) curEl.textContent = String(cur || 0);
    } catch (e) {
    }

    try {
      updateAudioPlayersFromSession(session);
    } catch (e) {
    }

    try {
      const panel = ensureSpeechPanel(session);
      const view = getCurrentSentenceViewFromSession(session);
      if (panel && view) {
        panel.setExpectedText(String(view.text_original != null ? view.text_original : (view.text != null ? view.text : '')));
        panel.setEnabled(getRequiredAudioRepeatsValue() > 0);
      }
    } catch (e00) {
    }

    try {
      updateTaskProgressFromSession(session);
    } catch (e0) {
    }
    try {
      updateSentenceTabloFromSession(session);
    } catch (e1) {
    }

    try {
      updateNextButtonVisibilityFromSession(session);
    } catch (e2) {
    }

    try {
      applyExerciseMode(session);
    } catch (e2b) {
    }

    try {
      if (dictationModalState.dictationStarted && !isStartModalOpen()) {
        // Если показано победное окно — фокус уже на его кнопках
        // (showCompletionModal фокусирует completionResultsBtn).
        // Не перебиваем его фокусом на поле ввода / кнопки диктанта.
        try {
          const cm = document.getElementById('completionModal');
          if (cm && cm.style.display !== 'none') {
            return;
          }
        } catch (e0cm) {
        }

        try {
          if (dictationModalState._skipNavigatorFocusOnce) {
            dictationModalState._skipNavigatorFocusOnce = false;
            return;
          }
        } catch (e0x) {
        }

        // В режимах p3 и p4 фокус на кнопку записи аудио
        const mode = getExerciseMode();
        if (mode === 'audio-only') {
          const rb = document.getElementById('recordButton');
          if (rb && typeof rb.focus === 'function') {
            rb.focus();
          }
        } else {
          focusUserInput();
        }
      }
    } catch (e3) {
    }
  }

  function bindEnterToCheck() {
    try {
      const input = document.getElementById('userInput');
      if (!input || input.dataset.boundEnterToCheck === '1') return;
      input.dataset.boundEnterToCheck = '1';
      input.addEventListener('keydown', (e) => {
        try {
          if (!dictationModalState.isOpen) {
            return;
          }
          if (!dictationModalState.dictationStarted) {
            return;
          }
          if (!e) return;
          if (e.key !== 'Enter') return;
          if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
          // В режимах p3 и p4 Enter не запускает проверку текста
          const mode = getExerciseMode();
          if (mode === 'audio-only') return;
          e.preventDefault();
          e.stopPropagation();
          if (typeof window.checkText === 'function') window.checkText();
        } catch (e0) {
        }
      }, true);
    } catch (e) {
    }
  }

  function bindNextButton() {
    try {
      const btn = document.getElementById('resultNextBtn');
      if (!btn || btn.dataset.boundDictationModal === '1') return;
      btn.dataset.boundDictationModal = '1';
      btn.addEventListener('click', (e) => {
        try {
          e.preventDefault();
          e.stopPropagation();
        } catch (e0) {
        }
        try {
          try {
            startNewRewardCycle();
          } catch (e00c) {
          }
          if (typeof window.nextSentence === 'function') window.nextSentence();
        } catch (e1) {
        }
      });
    } catch (e) {
    }
  }

  function _updateDictationTitle(title) {
    // Устанавливает текст заголовка в обоих местах (модалка диктанта и start-modal)
    // и добавляет иконку короны, если сессия завершена.
    try {
      const session = window.__dictationModalActiveSession;
      const isCompleted = session && session.completed === true;

      const titleEl = document.getElementById('dictationTitle');
      const titleModalEl = document.getElementById('title-diktation');

      if (titleEl) {
        if (isCompleted) {
          titleEl.innerHTML = '<span class="crown-icon" data-lucide="crown" style="display:inline-block;vertical-align:middle;margin-right:6px;color:#ffc107;"></span>' + escapeHtml(title);
        } else {
          titleEl.textContent = title;
        }
      }
      if (titleModalEl) {
        if (isCompleted) {
          titleModalEl.innerHTML = '<span class="crown-icon" data-lucide="crown" style="display:inline-block;vertical-align:middle;margin-right:6px;color:#ffc107;"></span>' + escapeHtml(title);
        } else {
          titleModalEl.textContent = title;
        }
      }

      // Рендерим иконки Lucide, если добавили data-lucide
      if (isCompleted) {
        try { renderLucide(document.getElementById('dictationModal')); } catch (e) {}
      }
    } catch (e) {
    }
  }

  /** Лейблы с рекордной информацией временно отключены (элементы убраны из разметки). */
  async function _updateDictationRecordLabel() {
    return;
  }

  /** Заглушка: лейблы рекордов временно не отображаются. */
  function _applyRecordLabel(labelId, timeDisplayId, mistakesDisplayId, record) {
    return;
  }

  function applyDictationMetaFromCard({ href, cardEl }) {
    const parsed = parseDictationHref(href);
    if (!parsed) return;

    const dictationData = document.getElementById('dictation-data');
    if (dictationData) {
      dictationData.setAttribute('data-language-original', parsed.langOriginal);
      dictationData.setAttribute('data-language-translation', parsed.langTranslation);
      dictationData.setAttribute('data-dictation-id', parsed.dictationIdFormatted);
      dictationData.setAttribute('data-lang-notice', '');
      dictationData.setAttribute('data-is-dialog', 'false');
      dictationData.setAttribute('data-speakers', '[]');
      try {
        const authorUrl = cardEl ? String(cardEl.getAttribute('data-author-materials-url') || '') : '';
        dictationModalState.authorMaterialsUrl = authorUrl;
        dictationData.setAttribute('data-author-materials-url', authorUrl);
      } catch (e) {
        dictationModalState.authorMaterialsUrl = '';
      }

      // Читаем кастомную обложку из карточки (data-cover-url), чтобы шапка
      // выполнения диктанта показывала тот же ковер, что и карточка/редактор.
      try {
        const coverUrl = cardEl ? String(cardEl.getAttribute('data-cover-url') || '') : '';
        dictationModalState.coverUrl = coverUrl;
      } catch (e) {
        dictationModalState.coverUrl = '';
      }

      // Сбрасываем описание грамматики, чтобы оно не «протекало» между диктантами.
      // Актуальное значение придёт из кеша/сервера в ensureDictationContentLoadedToRuntime.
      dictationModalState.criticalErrorCount = null;
      try {
        dictationModalState.grammarDescription = '';
        const gBtn = document.getElementById('dictationGrammarInfoBtn');
        if (gBtn) gBtn.style.display = 'none';
        const gBody = document.getElementById('dictationGrammarInfoBody');
        if (gBody) gBody.innerHTML = '';
        _closeGrammarInfoPopup();
      } catch (e) {
      }

      try {
        let title = '';
        if (cardEl) {
          const t = cardEl.querySelector('[data-slot="title"], .short-title');
          if (t) title = String(t.textContent || '').trim();
        }
        dictationData.setAttribute('data-title-orig', title);
      } catch (e) {
      }
    }

    // Извлекаем available-translations из карточки и сохраняем в dictationModalState
    // для последующего использования в renderModalLangPair
    try {
      let availableTranslations = [];
      if (cardEl) {
        const raw = cardEl.getAttribute('data-available-translations');
        if (raw) {
          try { availableTranslations = JSON.parse(raw); } catch (e1) { availableTranslations = []; }
          if (!Array.isArray(availableTranslations)) availableTranslations = [];
        }
      }
      dictationModalState._availableTranslations = availableTranslations;
    } catch (e) {
      dictationModalState._availableTranslations = [];
    }

    try {
      const title = dictationData ? String(dictationData.getAttribute('data-title-orig') || '') : '';
      _updateDictationTitle(title);
    } catch (e) {
    }

    // НЕ затираем langPair — он будет перерисован в renderModalLangPair после загрузки контента
    try {
      const tr = document.getElementById('dictationTranslationLanguage');
      if (tr) tr.textContent = parsed.langTranslation;
    } catch (e) {
    }

    try {
      const idDisplay = document.getElementById('dictationIdDisplay');
      if (idDisplay) idDisplay.textContent = parsed.dictationIdFormatted;
    } catch (e) {
    }

    try {
      const badge = document.getElementById('startModalDiktNumber');
      if (badge) {
        const num = String(parsed.dictationIdFormatted || '').replace(/^dict_/, '');
        badge.textContent = num;
      }
    } catch (e) {
    }

  }

  function ensureScript(src) {
    return new Promise((resolve, reject) => {
      try {
        if (document.querySelector('script[data-dictation-dep="' + src + '"]')) {
          resolve();
          return;
        }

        try {
          const scripts = Array.from(document.scripts || []);
          for (const s of scripts) {
            const raw = s && s.src ? String(s.src) : '';
            if (!raw) continue;
            try {
              const u = new URL(raw, window.location.origin);
              if (u && u.pathname === src) {
                resolve();
                return;
              }
            } catch (e0) {
              // ignore
            }
          }
        } catch (e1) {
          // ignore
        }

        const s = document.createElement('script');
        s.src = src + (window.__APP_CACHE_REVISION ? ('?v=' + window.__APP_CACHE_REVISION) : '');
        s.async = false;
        s.defer = true;
        s.dataset.dictationDep = src;
        s.onload = () => resolve();
        s.onerror = () => reject(new Error('Failed loading ' + src));
        document.head.appendChild(s);
      } catch (e) {
        reject(e);
      }
    });
  }

  function updateStartButton() {
    try {
      const startBtn = document.getElementById('confirmStartBtn');
      if (!startBtn) return;

      const session = window.__dictationModalActiveSession;
      const context = dictationModalState.startModalContext || 'open';

      if (context === 'success') {
        // Из окна успехов — "Новая игра" / "New game"
        startBtn.textContent = dictationT('start_button.new_start', 'Н О В А   Г Р А');
        return;
      }

      if (context === 'navigator') {
        // Из навигатора — "Продолжить" / "Continue"
        startBtn.textContent = dictationT('start_button.continue', 'Г Р А Й М О      Д А Л І');
        return;
      }

      // context === 'open' — из карточки диктанта
      if (!session) {
        startBtn.textContent = dictationT('start_button.start', 'S T A R T');
        return;
      }

      const isCompleted = session.completed === true;
      const hasProgress = (() => {
        try {
          const keys = session.content ? session.content.getAllKeys() : [];
          for (const key of keys) {
            const st = session.getState(key);
            if (st && (Number(st.number_of_perfect) > 0 || Number(st.number_of_corrected) > 0 || Number(st.number_of_audio) > 0)) {
              return true;
            }
          }
        } catch (e) {}
        return false;
      })();

      if (isCompleted) {
        startBtn.textContent = dictationT('start_button.new_start', 'Н О В И Й     С Т А Р Т');
      } else if (hasProgress) {
        startBtn.textContent = dictationT('start_button.continue', 'Г Р А Й М О     Д А Л І');
      } else {
        startBtn.textContent = dictationT('start_button.start', 'S T A R T');
      }
    } catch (e) {
    }
  }

  function showStartModal() {
    try {
      const startModal = document.getElementById('start-modal');
      
      if (!startModal) {
        console.error('[DM:showStartModal] #start-modal НЕ НАЙДЕН В DOM!');
        return;
      }
      startModal.style.display = 'flex';
      
      renderLucide(startModal);

      // Кубики кривой забывания над панелью итогов в окне выбора предложений
      loadModalMemoryCurve();

      // Останавливаем плеер (в т.ч. цепочку из нескольких файлов), если он что-то играет
      try {
        stopAllAudios();
      } catch (eStopAudio) {
        console.warn('[DM:showStartModal] не удалось остановить аудио:', eStopAudio);
      }

      try {
        const prefs = window.__dictationStartModalColumnPrefs;
        if (prefs && typeof prefs === 'object') {
          applyStartModalColumnsPreset(prefs);
        } else {
          applyStartModalColumnsPreset({ progress: true, original: false, translation: false });
        }
      } catch (e1) {
        console.error('[DM:showStartModal] ошибка в applyStartModalColumnsPreset:', e1);
      }
    } catch (e) {
      console.error('[DM:showStartModal] исключение:', e);
    }

    // Обновляем текст кнопки в зависимости от контекста
    updateStartButton();

    // Устанавливаем фокус на кнопку СТАРТ при открытии модалки выбора предложений
    try {
      const startBtn = document.getElementById('confirmStartBtn');
      if (startBtn && typeof startBtn.focus === 'function') {
        setTimeout(() => {
          try {
            startBtn.focus();
          } catch (eFocus) {
            console.warn('[DM:showStartModal] не удалось установить фокус на confirmStartBtn:', eFocus);
          }
        }, 0);
      }
    } catch (e) {
      console.warn('[DM:showStartModal] ошибка при установке фокуса на confirmStartBtn:', e);
    }

    // Останавливаем таймер при открытии start-modal
    _pauseDictationTimer();
  }

  function hideStartModal() {
    try {
      const startModal = document.getElementById('start-modal');
      if (!startModal) return;
      startModal.style.display = 'none';
    } catch (e) {
    }

    // Возобновляем таймер при закрытии start-modal (X кнопка)
    _resumeDictationTimer();
  }

  // --- Обратный отсчёт 3-2-1-Пуск перед автозапуском диктанта ---
  // Экономная анимация: числа меняются через setTimeout, а ритм «сердца»
  // (увеличение/уменьшение) делает CSS-анимация через transform: scale() —
  // это GPU-композитинг, без перерисовки layout и reflow.

  function _restartCountdownBeat() {
    try {
      const num = document.getElementById('dictationCountdownNumber');
      if (!num) return;
      num.classList.remove('dictation-countdown__number--beat');
      // Принудительный reflow, чтобы перезапустить CSS-анимацию для нового числа
      void num.offsetWidth;
      num.classList.add('dictation-countdown__number--beat');
    } catch (e) {
    }
  }

  function _countdownStepsForMode(mode) {
    if (mode === 'continue') {
      // Продолжение диктанта — одна фраза вместо счёта 3-2-1
      return [{ text: dictationT('countdown.continue', 'Продолжаем'), ms: 1200, go: true, isContinue: true }];
    }
    return [
      { text: '3', ms: 900 },
      { text: '2', ms: 900 },
      { text: '1', ms: 900 },
      { text: dictationT('countdown.go', 'Пуск'), ms: 800, go: true },
    ];
  }

  function _finishDictationCountdown() {
    clearDictationCountdownTimer();
    hideDictationCountdown();
    if (dictationModalState._countdownResolve) {
      const resolve = dictationModalState._countdownResolve;
      dictationModalState._countdownResolve = null;
      try { resolve(); } catch (e) {
      }
    }
  }

  function showDictationCountdown(mode) {
    try {
      const el = document.getElementById('dictationCountdown');
      if (!el) return null;
      const modal = getModal();
      // Поднимаем #dictationModal над #desktopLoadingModal (z-index 100500),
      // чтобы отсчёт перекрывал жёлтый кружочек, пока контент ещё грузится.
      if (modal) modal.classList.add('dictation-modal--countdown');
      el.style.display = 'flex';
      const num = document.getElementById('dictationCountdownNumber');
      if (num) {
        num.classList.remove('dictation-countdown__number--go');
        num.classList.toggle('dictation-countdown__number--continue', mode === 'continue');
      }
      _restartCountdownBeat();
      return el;
    } catch (e) {
      return null;
    }
  }

  function hideDictationCountdown() {
    try {
      const el = document.getElementById('dictationCountdown');
      if (el) el.style.display = 'none';
      const modal = getModal();
      if (modal) modal.classList.remove('dictation-modal--countdown');
    } catch (e) {
    }
  }

  function clearDictationCountdownTimer() {
    try {
      if (dictationModalState._countdownTimer) {
        clearTimeout(dictationModalState._countdownTimer);
        dictationModalState._countdownTimer = null;
      }
    } catch (e) {
    }
  }

  // Создаёт Promise, который разрешится, когда текущая анимация отсчёта закончится.
  // Перезапуск через startDictationCountdown() не создаёт новый Promise — он просто
  // сбрасывает таймер и играет новую последовательность, а затем разрешает этот же Promise.
  function createDictationCountdown() {
    return new Promise((resolve) => {
      dictationModalState._countdownResolve = resolve;
    });
  }

  function startDictationCountdown(mode) {
    clearDictationCountdownTimer();
    const el = showDictationCountdown(mode);
    if (!el) {
      _finishDictationCountdown();
      return;
    }
    const steps = _countdownStepsForMode(mode);
    let idx = 0;
    const next = () => {
      if (idx >= steps.length) {
        _finishDictationCountdown();
        return;
      }
      const step = steps[idx++];
      const num = document.getElementById('dictationCountdownNumber');
      if (num) {
        num.textContent = step.text;
        // Слова длиннее цифр — уменьшаем кегль, чтобы не вылезало за экран
        if (step.go) {
          num.classList.add('dictation-countdown__number--go');
        } else {
          num.classList.remove('dictation-countdown__number--go');
        }
        if (step.isContinue) {
          num.classList.add('dictation-countdown__number--continue');
        }
      }
      _restartCountdownBeat();
      dictationModalState._countdownTimer = setTimeout(next, step.ms);
    };
    next();
  }

  try {
    if (typeof window.showStartModal !== 'function') window.showStartModal = showStartModal;
    if (typeof window.hideStartModal !== 'function') window.hideStartModal = hideStartModal;
  } catch (e) {
  }

  async function exitDictationFromStartModal() {
    try { hideStartModal(); } catch (e0) {}
    // Если диктант завершён — очищаем сессию
    try {
      const session = window.__dictationModalActiveSession;
      if (session && session.completed === true) {
        await close(true);
        return;
      }
    } catch (eCheck) {
    }
    try { await close(); } catch (e1) {}
  }

  const LS_SPEECH_REC_MODE_KEY = 'dictafan_speech_rec_mode';

  function _readSpeechRecModeFromLS() {
    try {
      const v = localStorage.getItem(LS_SPEECH_REC_MODE_KEY);
      if (v) return String(v);
    } catch (e) {}
    return 'route';
  }

  function _writeSpeechRecModeToLS(mode) {
    try {
      localStorage.setItem(LS_SPEECH_REC_MODE_KEY, String(mode || 'route'));
    } catch (e) {}
  }

  // Режим распознавания, который реально используется в текущем диктанте:
  // локальный override (клик по иконке) имеет приоритет над сохранённым дефолтом.
  function _getEffectiveSpeechRecMode() {
    try {
      if (dictationModalState._speechRecModeOverride) {
        return String(dictationModalState._speechRecModeOverride);
      }
    } catch (e) {}
    return _readSpeechRecModeFromLS();
  }

  function _applySpeechRecModeToPanel(mode) {
    try {
      const panel = dictationModalState._speechPanel;
      if (panel && typeof panel.setMode === 'function') {
        panel.setMode(mode);
      }
    } catch (e) {}
  }

  function _isDictationOffline() {
    try {
      return typeof navigator !== 'undefined' && navigator && navigator.onLine === false;
    } catch (e) {}
    return false;
  }

  // Проверяет, загружена ли модель Whisper на устройство (по любому из источников).
  function _isWhisperModelDownloaded() {
    // 1) Модель в памяти
    try {
      if (window.WhisperModels && window.WhisperModels.get) {
        const inMem = window.WhisperModels.get('whisper_model_tiny');
        if (inMem && (inMem.isReady || inMem.recognizer)) return true;
      }
    } catch (e) {}
    // 2) Маркер статуса в localStorage (whisper-model-manager.js)
    try {
      const status = localStorage.getItem('whisper_model_tiny');
      if (status === 'downloaded' || status === 'ready') return true;
    } catch (e) {}
    // 3) Model-centric список downloaded_models_v2 (LanguageSelector)
    try {
      const raw = localStorage.getItem('downloaded_models_v2');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (const key of Object.keys(parsed)) {
            if (String(key).includes('whisper-')) return true;
          }
        }
      }
    } catch (e) {}
    return false;
  }

  // Проверка, включён ли серверный TinyASR (env TINYASR_SERVER_ENABLED).
  function _isTinyAsrServerEnabled() {
    try {
      if (window.__DICTAFAN_TINYASR_SERVER_ENABLED === false) return false;
    } catch (e) {}
    return true;
  }

  // Поддерживает ли TinyASR язык текущего диктанта (по единому реестру).
  function _isTinyAsrLangSupported() {
    var lang = _getDictationLanguageCode();
    if (!lang) return true;
    try {
      if (window.TinyAsrPackages && typeof window.TinyAsrPackages.isSupportedSync === 'function') {
        var res = window.TinyAsrPackages.isSupportedSync(lang);
        if (res === true) return true;
        if (res === false) return false;
      }
    } catch (e) {}
    return true;
  }

  function _isWasmSupported() {
    try {
      if (window.TinyAsrModelManager && typeof window.TinyAsrModelManager.isSupported === 'function') {
        return window.TinyAsrModelManager.isSupported();
      }
    } catch (e) {}
    try {
      return typeof WebAssembly === 'object' && !!WebAssembly && typeof WebAssembly.instantiate === 'function';
    } catch (e) {}
    return false;
  }

  // Локальный TinyASR доступен: WASM + язык поддерживается + пакет для языка скачан.
  function _isTinyAsrLocalAvailable() {
    if (!_isWasmSupported()) return false;
    if (!_isTinyAsrLangSupported()) return false;
    var lang = _getDictationLanguageCode();
    if (!lang) return false;
    try {
      if (window.TinyAsrModelManager) {
        var mm = new window.TinyAsrModelManager();
        if (typeof mm.isLangAvailableSync === 'function') {
          return mm.isLangAvailableSync(lang) === true;
        }
      }
    } catch (e) {}
    return false;
  }

  // Список режимов распознавания, доступных прямо сейчас:
  // без интернета недоступны 'route' и 'server'; без загруженной модели
  // недоступен локальный 'route-off|tiny'; TinyASR-сервер только онлайн +
  // включён (env) + язык поддерживается; локальный TinyASR — если пакет
  // скачан + WASM + язык поддерживается (интернет не требуется).
  function _computeAvailableSpeechRecModes() {
    var online = !_isDictationOffline();
    var hasDevice = _isWhisperModelDownloaded();
    var available = [];
    if (online) available.push('route', 'server');
    if (online && _isTinyAsrServerEnabled() && _isTinyAsrLangSupported()) {
      available.push('tinyasr-server');
    }
    if (hasDevice) available.push('route-off|tiny');
    if (_isTinyAsrLocalAvailable()) available.push('route-off|tinyasr');
    return available;
  }

  function _dictationRecModeIconName(mode) {
    if (mode === 'server') return 'server';
    if (mode === 'tinyasr-server') return 'bot';
    if (mode === 'route-off|tinyasr' || String(mode).startsWith('route-off|tinyasr|')) return 'cpu';
    if (String(mode).startsWith('route-off')) return 'house-heart';
    return 'route';
  }

  function _dictationRecModeLabel(mode) {
    if (mode === 'server') return dictationT('models.method_server_whisper_tiny', 'На сервері Whisper Tiny');
    if (mode === 'tinyasr-server') return dictationT('models.method_server_tinyasr', 'Telegram — інтернет (Railway)');
    if (mode === 'route-off|tinyasr' || String(mode).startsWith('route-off|tinyasr|')) {
      return dictationT('models.method_device_tinyasr', 'Telegram — на пристрої');
    }
    if (String(mode).startsWith('route-off')) return dictationT('models.method_device_whisper_tiny', 'На пристрої Whisper Tiny') + ' · 75 MB';
    return dictationT('models.method_google', 'Google Сервіси');
  }

  // Отрисовывает иконку и подсказку конкретного режима распознавания.
  function _renderDictationRecModeIcon(mode) {
    try {
      var modeIcon = document.getElementById('recognitionModeIcon');
      if (!modeIcon) return;
      var iconName = _dictationRecModeIconName(mode);
      var label = _dictationRecModeLabel(mode);
      modeIcon.title = label;
      modeIcon.innerHTML = '<i data-lucide="' + iconName + '"></i>';
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
      }
    } catch (e) {}
  }

  // Показывает предупреждение, что распознавание сейчас недоступно
  // (нет интернета и не загружена локальная модель).
  function _renderDictationRecModeWarning() {
    try {
      var warnIcon = document.getElementById('recognitionModeIcon');
      if (warnIcon) {
        warnIcon.title = 'Нет доступных способов распознавания';
        warnIcon.innerHTML = '<i data-lucide="circle-alert"></i>';
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons();
        }
      }
    } catch (e) {}
  }

  // Клик по иконке режима распознавания в диктанте: циклически переключает режимы.
  // В отличие от профиля НЕ пишет в localStorage — значение живёт только в рамках
  // текущего диктанта (dictationModalState._speechRecModeOverride).
  function cycleDictationSpeechRecMode() {
    var available = _computeAvailableSpeechRecModes();
    var current = _getEffectiveSpeechRecMode();

    // Нет интернета и не загружена модель — распознавание недоступно: показываем предупреждение.
    if (!available.length) {
      try {
        dictationModalState._speechRecModeOverride = null;
      } catch (e) {}
      try {
        _applySpeechRecModeToPanel('route');
      } catch (e) {}
      _renderDictationRecModeWarning();
      try {
        showDictationToast('Нет доступных способов распознавания');
      } catch (e) {}
      return;
    }

    // Если текущий режим недоступен в текущих условиях — начинаем с первого доступного.
    var idx = available.indexOf(current);
    if (idx === -1 || idx >= available.length - 1) {
      idx = 0;
    } else {
      idx = idx + 1;
    }
    var next = available[idx];

    try {
      dictationModalState._speechRecModeOverride = next;
    } catch (e) {}

    _applySpeechRecModeToPanel(next);
    _renderDictationRecModeIcon(next);
  }

  function bindRecognitionModeIconClick() {
    try {
      const icon = document.getElementById('recognitionModeIcon');
      if (!icon) return;
      if (icon.dataset.boundDictationModeCycle === '1') return;
      icon.dataset.boundDictationModeCycle = '1';
      icon.style.cursor = 'pointer';
      icon.setAttribute('role', 'button');
      icon.addEventListener('click', (e) => {
        try {
          e.preventDefault();
          e.stopPropagation();
        } catch (e0) {}
        cycleDictationSpeechRecMode();
      });
    } catch (e) {}
  }

  function _getDownloadedWhisperSizes() {
    try {
      // LanguageSelector хранит downloaded_models_v2, а не dictafan_downloaded_models_v2
      const raw = localStorage.getItem('downloaded_models_v2');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const sizes = new Set();
      for (const key of Object.keys(parsed || {})) {
        // Поддерживается только одна модель — tiny. Любой скачанный whisper
        // (включая устаревшие base/small из localStorage) ведёт к режиму tiny.
        if (key.includes('whisper-')) sizes.add('tiny');
      }
      return Array.from(sizes);
    } catch (e) {
      return [];
    }
  }

  // Конфигурация device-режимов: размер → { icon, i18nKey, sizeLabel }
  // Поддерживается только одна модель — tiny. Название берётся из i18n
  // (profile.models.method_device_whisper_tiny), размер дописывается отдельно.
  var DEVICE_MODE_CONFIG = {
    tiny:  { icon: 'house-heart', i18nKey: 'profile.models.method_device_whisper_tiny', sizeLabel: '· 75 MB' },
  };

  function _deviceModeLabel(cfg) {
    var name = '';
    try {
      if (window.I18n && typeof window.I18n.t === 'function') {
        name = window.I18n.t(cfg.i18nKey);
        if (!name || name === cfg.i18nKey) name = '';
      }
    } catch (e) {}
    if (!name) name = 'Whisper Tiny';
    return name + ' ' + (cfg.sizeLabel || '');
  }

  function _renderDeviceModes() {
    try {
      var container = document.querySelector('#audioSettingsModal [data-role="device-modes-container"]');
      if (!container) return;
      var downloaded = _getDownloadedWhisperSizes();
      var html = '';
      for (var i = 0; i < downloaded.length; i++) {
        var size = downloaded[i];
        var cfg = DEVICE_MODE_CONFIG[size];
        if (!cfg) continue;
        var value = 'route-off|' + size;
        html += '<label class="dictation-settings-speech-rec-mode dictation-settings-speech-rec-mode-device" data-mode="route-off" data-model-size="' + size + '">';
        html += '<input type="radio" name="modal-speechRecMode" value="' + value + '" />';
        html += '<span class="dictation-settings-inline"><i data-lucide="' + cfg.icon + '"></i><span>' + escapeHtml(_deviceModeLabel(cfg)) + '</span></span>';
        html += '</label>';
      }
      container.innerHTML = html;
    } catch (e) {}
  }

  function _getSelectedSpeechRecMode() {
    try {
      const sel = _getDictationSpeechRecModeSelector();
      if (sel) return sel.getValue();
      const m = document.getElementById('audioSettingsModal');
      if (!m) return 'route';
      const checked = m.querySelector('input[name="modal-speechRecMode"]:checked');
      return checked ? String(checked.value || 'route') : 'route';
    } catch (e) {
      return 'route';
    }
  }

  // Общий радио-блок выбора режима распознавания (тот же класс, что и в профиле).
  // В настройках диктанта блок НЕ пишет в localStorage при клике — режим сохраняется
  // только при нажатии кнопки "Сохранить" (__dictafanSaveAudioSettingsModal).
  let _dictationSpeechRecModeSelector = null;
  function _getDictationSpeechRecModeSelector() {
    try {
      if (!_dictationSpeechRecModeSelector) {
        const container = document.querySelector('#audioSettingsModal [data-role="speech-rec-mode-selector"]');
        if (container && window.SpeechRecognitionModeSelector) {
          _dictationSpeechRecModeSelector = new window.SpeechRecognitionModeSelector({
            container: container,
            radioName: 'modal-speechRecMode',
            autoPersist: false,
            onChange: null,
            getLanguage: function () { return _getDictationLanguageCode(); },
          });
        }
      }
    } catch (e) {}
    return _dictationSpeechRecModeSelector || null;
  }

  async function initAudioSettingsModal() {
    try {
      const m = document.getElementById('audioSettingsModal');
      if (!m) return;

      if (m.dataset.dictafanInitAudioSettingsModal === '1') {
        return;
      }
      m.dataset.dictafanInitAudioSettingsModal = '1';

      // Гарантируем, что словарь локализации загружен до первого applyToUI,
      // иначе window.I18n.t() вернёт сырой ключ и подпись не обновится.
      try {
        if (window.I18n && typeof window.I18n.ensureLoaded === 'function') {
          await window.I18n.ensureLoaded();
        }
      } catch (e) {
      }

      const startInput = document.getElementById('modal-playSequenceStart');
      const rbRecord = document.getElementById('modal-audioExerciseModeRecord');
      const rbNoRecord = document.getElementById('modal-audioExerciseModeNoRecord');
      const rbOnly = document.getElementById('modal-audioExerciseModeAudioOnly');
      const hintTranslationToggle = document.getElementById('modal-audioExerciseHintTranslation');
      const hintOriginalToggle = document.getElementById('modal-audioExerciseHintOriginal');
      const starCountingToggle = document.getElementById('modal-starCountingToggle');
      const caseCheckToggle = document.getElementById('modal-caseCheckToggle');
      const punctuationCheckToggle = document.getElementById('modal-punctuationCheckToggle');
      const maxGoalToggle = document.getElementById('modal-maxGoalToggle');
      const star = document.getElementById('audioSettingsDirtyStar');
      const saveBtn = document.getElementById('saveAudioSettingsModalBtn');

      const defaults = {
        start: 'oto',
        exercise_mode: 'record',
        star_counting: 'star',
        check_case: false,
        check_punctuation: false,
        hint_translation: false,
        hint_original: false,
      };

      const setAudioHintToggleState = (toggleEl, isOn) => {
        if (!toggleEl) return;
        toggleEl.classList.toggle('is-on', !!isOn);
        toggleEl.setAttribute('aria-checked', isOn ? 'true' : 'false');
      };

      const getAudioHintToggleState = (toggleEl) => {
        if (!toggleEl) return false;
        return toggleEl.classList.contains('is-on');
      };

      // Тумблер подсказки виден только для «своего» режима.
      // При переключении на другой режим чек НЕ сбрасывается — только скрывается,
      // чтобы сохранить выбор пользователя.
      const syncHintTogglesForMode = (mode) => {
        const isNoRecord = mode === 'no-record';
        const isAudioOnly = mode === 'audio-only';
        if (hintTranslationToggle) {
          hintTranslationToggle.style.display = isNoRecord ? '' : 'none';
        }
        if (hintOriginalToggle) {
          hintOriginalToggle.style.display = isAudioOnly ? '' : 'none';
        }
      };

      const updateModalStarCountingToggleUI = (value) => {
        const toggle = starCountingToggle;
        if (!toggle) return;
        const isHalf = value === 'half';
        toggle.dataset.value = isHalf ? 'half' : 'star';
        toggle.setAttribute('aria-checked', isHalf ? 'true' : 'false');
        toggle.classList.toggle('is-half', isHalf);
        const icon = toggle.querySelector('[data-lucide]');
        if (icon) {
          icon.setAttribute('data-lucide', isHalf ? 'star-half' : 'star');
          try {
            if (window.lucide && typeof window.lucide.createIcons === 'function') {
              window.lucide.createIcons({ root: toggle });
            }
          } catch (e) {
          }
        }
        const text = toggle.querySelector('.dictation-settings-star-counting-text');
        if (text) {
          const key = 'profile.star_counting.' + (isHalf ? 'half' : 'star');
          let label = '';
          try {
            if (window.I18n && typeof window.I18n.t === 'function') {
              const translated = window.I18n.t(key);
              if (translated && translated !== key) label = translated;
            }
          } catch (e) {
          }
          // Без хардкода: не перезаписываем текст сырым ключом локализации.
          // Если словарь ещё не загружен — оставляем текущее значение
          // (оно уже переведено на сервере через Jinja t()).
          if (label) {
            text.textContent = label;
          }
        }
        // Подсказка (title/aria-label) — расширенный текст с пояснением
        // «(легкий режим)» / «(максимальное навантаження)».
        const hintKey = 'profile.star_counting.' + (isHalf ? 'half_hint' : 'star_hint');
        let hint = '';
        try {
          if (window.I18n && typeof window.I18n.t === 'function') {
            const translated = window.I18n.t(hintKey);
            if (translated && translated !== hintKey) hint = translated;
          }
        } catch (e) {
        }
        if (hint) {
          toggle.setAttribute('title', hint);
          toggle.setAttribute('aria-label', hint);
        }
      };

      const updateModalMaxGoalToggleUI = (value) => {
        const toggle = maxGoalToggle;
        if (!toggle) return;
        const isGoal4 = value !== 'goal0';
        toggle.dataset.value = isGoal4 ? 'goal4' : 'goal0';
        toggle.setAttribute('aria-checked', isGoal4 ? 'true' : 'false');
        toggle.classList.toggle('is-on', isGoal4);
        const icon = toggle.querySelector('[data-lucide]');
        if (icon) {
          icon.setAttribute('data-lucide', isGoal4 ? 'brain-circuit' : 'brain-off');
          try {
            if (window.lucide && typeof window.lucide.createIcons === 'function') {
              window.lucide.createIcons({ root: toggle });
            }
          } catch (e) {
          }
        }
        const text = toggle.querySelector('.dictation-settings-star-counting-text');
        if (text) {
          const key = 'profile.forgetting_curve.' + (isGoal4 ? 'goal4' : 'goal0');
          let label = '';
          try {
            if (window.I18n && typeof window.I18n.t === 'function') {
              const translated = window.I18n.t(key);
              if (translated && translated !== key) label = translated;
            }
          } catch (e) {
          }
          if (label) text.textContent = label;
        }
        const hintKey = 'profile.forgetting_curve.' + (isGoal4 ? 'goal4_hint' : 'goal0_hint');
        let hint = '';
        try {
          if (window.I18n && typeof window.I18n.t === 'function') {
            const translated = window.I18n.t(hintKey);
            if (translated && translated !== hintKey) hint = translated;
          }
        } catch (e) {
        }
        if (hint) {
          toggle.setAttribute('title', hint);
          toggle.setAttribute('aria-label', hint);
        }
      };

      const updateModalCaseCheckToggleUI = (value) => {
        const toggle = caseCheckToggle;
        if (!toggle) return;
        const isOn = value === 'on';
        toggle.dataset.value = isOn ? 'on' : 'off';
        toggle.setAttribute('aria-checked', isOn ? 'true' : 'false');
        toggle.classList.toggle('is-on', isOn);
        const icon = toggle.querySelector('[data-lucide]');
        if (icon) {
          icon.setAttribute('data-lucide', isOn ? 'case-sensitive' : 'case-lower');
          try {
            if (window.lucide && typeof window.lucide.createIcons === 'function') {
              window.lucide.createIcons({ root: toggle });
            }
          } catch (e) {
          }
        }
        const text = toggle.querySelector('.dictation-settings-star-counting-text');
        if (text) {
          const key = 'profile.text_check.' + (isOn ? 'case_on' : 'case_off');
          let label = '';
          try {
            if (window.I18n && typeof window.I18n.t === 'function') {
              const translated = window.I18n.t(key);
              if (translated && translated !== key) label = translated;
            }
          } catch (e) {
          }
          if (label) text.textContent = label;
        }
        const hintKey = 'profile.text_check.' + (isOn ? 'case_hint_on' : 'case_hint_off');
        let hint = '';
        try {
          if (window.I18n && typeof window.I18n.t === 'function') {
            const translated = window.I18n.t(hintKey);
            if (translated && translated !== hintKey) hint = translated;
          }
        } catch (e) {
        }
        if (hint) {
          toggle.setAttribute('title', hint);
          toggle.setAttribute('aria-label', hint);
        }
      };

      const updateModalPunctuationCheckToggleUI = (value) => {
        const toggle = punctuationCheckToggle;
        if (!toggle) return;
        const isOn = value === 'on';
        toggle.dataset.value = isOn ? 'on' : 'off';
        toggle.setAttribute('aria-checked', isOn ? 'true' : 'false');
        toggle.classList.toggle('is-on', isOn);
        const icon = toggle.querySelector('[data-lucide]');
        if (icon) {
          icon.setAttribute('data-lucide', isOn ? 'pilcrow' : 'remove-formatting');
          try {
            if (window.lucide && typeof window.lucide.createIcons === 'function') {
              window.lucide.createIcons({ root: toggle });
            }
          } catch (e) {
          }
        }
        const text = toggle.querySelector('.dictation-settings-star-counting-text');
        if (text) {
          const key = 'profile.text_check.' + (isOn ? 'punctuation_on' : 'punctuation_off');
          let label = '';
          try {
            if (window.I18n && typeof window.I18n.t === 'function') {
              const translated = window.I18n.t(key);
              if (translated && translated !== key) label = translated;
            }
          } catch (e) {
          }
          if (label) text.textContent = label;
        }
        const hintKey = 'profile.text_check.' + (isOn ? 'punctuation_hint_on' : 'punctuation_hint_off');
        let hint = '';
        try {
          if (window.I18n && typeof window.I18n.t === 'function') {
            const translated = window.I18n.t(hintKey);
            if (translated && translated !== hintKey) hint = translated;
          }
        } catch (e) {
        }
        if (hint) {
          toggle.setAttribute('title', hint);
          toggle.setAttribute('aria-label', hint);
        }
      };

      const readFromUser = () => {
        try {
          const um = window.UM;
          const raw = um && um.userData && um.userData.settings_json ? String(um.userData.settings_json || '') : '';
          if (raw) {
            const parsed = JSON.parse(raw);
            const audio = parsed && parsed.audio && typeof parsed.audio === 'object' ? parsed.audio : {};
            const starCounting = parsed && parsed.star_counting != null ? String(parsed.star_counting || '') : '';
            const rawMode = audio.exercise_mode != null ? String(audio.exercise_mode || '') : defaults.exercise_mode;
            let mode = normalizeAudioExerciseModeValue(rawMode);
            let hintTranslation = !!audio.hint_translation;
            let hintOriginal = !!audio.hint_original;
            // Миграция старых значений
            if (rawMode === 'audio-only-hint') {
              mode = 'audio-only'; hintOriginal = true; hintTranslation = false;
            } else if (rawMode === 'audio-only-no-hint') {
              mode = 'audio-only'; hintOriginal = false; hintTranslation = false;
            }
            return {
              start: audio.start != null ? String(audio.start || '') : defaults.start,
              exercise_mode: mode,
              hint_translation: hintTranslation,
              hint_original: hintOriginal,
              star_counting: starCounting === 'half' ? 'half' : defaults.star_counting,
              check_case: !!parsed.check_case,
              check_punctuation: !!parsed.check_punctuation,
            };
          }
        } catch (e) {
        }
        return {
          start: defaults.start,
          exercise_mode: defaults.exercise_mode,
          hint_translation: defaults.hint_translation,
          hint_original: defaults.hint_original,
          star_counting: defaults.star_counting,
          check_case: defaults.check_case,
          check_punctuation: defaults.check_punctuation,
        };
      };

      const settingsState = {
        snapshot: readFromUser(),
        dirty: false,
      };

      const setDirty = (isDirty) => {
        settingsState.dirty = !!isDirty;
        try {
          window.__dictafanAudioSettingsModalDirty = settingsState.dirty;
        } catch (e0) {
        }
        try {
          if (star) star.style.display = settingsState.dirty ? 'inline-flex' : 'none';
        } catch (e) {
        }
        try {
          if (saveBtn) saveBtn.disabled = !settingsState.dirty;
        } catch (e2) {
        }

        // Общий механизм: одна звезда под дискеткой (цвет наследуется от кнопки).
        try {
          if (saveBtn && window.UnsavedStars && typeof window.UnsavedStars.attach === 'function') {
            if (!saveBtn.__audioSettingsUnsavedStarsCtrl) {
              saveBtn.__audioSettingsUnsavedStarsCtrl = window.UnsavedStars.attach(saveBtn, 1);
            }
            saveBtn.__audioSettingsUnsavedStarsCtrl.setStates([{ on: settingsState.dirty, color: '' }]);
          }
        } catch (e3) {
        }
      };

      const getSelectedExerciseMode = () => {
        try {
          const el = m.querySelector('input[name="modal-audioExerciseMode"]:checked');
          const v = el ? String(el.value || '') : '';
          return v || defaults.exercise_mode;
        } catch (e) {
          return defaults.exercise_mode;
        }
      };

      const getSelectedStarCounting = () => {
        try {
          const v = starCountingToggle && starCountingToggle.dataset ? String(starCountingToggle.dataset.value || '') : '';
          return v === 'half' ? 'half' : defaults.star_counting;
        } catch (e) {
          return defaults.star_counting;
        }
      };

      const getSelectedMaxGoal = () => {
        try {
          const v = maxGoalToggle && maxGoalToggle.dataset ? String(maxGoalToggle.dataset.value || '') : '';
          return v === 'goal0' ? 'goal0' : 'goal4';
        } catch (e) {
          return 'goal4';
        }
      };

      const loadModalMaxGoal = async () => {
        try {
          let value = null;
          const dictationId = getCurrentDictationIdForDb();
          if (dictationId) {
            const token = window.UM?.token || localStorage.getItem('jwt_token');
            if (token) {
              const resp = await fetch('/api/memory_curve/' + encodeURIComponent(String(dictationId)), {
                method: 'GET',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': 'Bearer ' + token,
                },
              });
              if (resp && resp.ok) {
                const data = await resp.json().catch(() => null);
                const st = data && data.state ? data.state : null;
                if (st && (st.max_goal === 'goal0' || st.max_goal === 'goal4')) {
                  value = st.max_goal;
                }
              }
            }
          }
          if (!value) {
            const um = window.UM;
            const flag = um && um.userData ? um.userData.use_forgetting_curve : null;
            value = flag === false ? 'goal0' : 'goal4';
          }
          updateModalMaxGoalToggleUI(value);
        } catch (e) {
        }
      };

      window.__dictafanRefreshModalMaxGoal = loadModalMaxGoal;

      const getSelectedCheckCase = () => {
        try {
          const v = caseCheckToggle && caseCheckToggle.dataset ? String(caseCheckToggle.dataset.value || '') : '';
          return v === 'on';
        } catch (e) {
          return defaults.check_case;
        }
      };

      const getSelectedCheckPunctuation = () => {
        try {
          const v = punctuationCheckToggle && punctuationCheckToggle.dataset ? String(punctuationCheckToggle.dataset.value || '') : '';
          return v === 'on';
        } catch (e) {
          return defaults.check_punctuation;
        }
      };

      const applySpeechRecModeToUI = () => {
        try {
          const sel = _getDictationSpeechRecModeSelector();
          if (sel) {
            sel.refresh();
          } else {
            const mode = _readSpeechRecModeFromLS();
            const radios = m.querySelectorAll('input[name="modal-speechRecMode"]');
            let found = false;
            radios.forEach((r) => {
              if (String(r.value) === mode) {
                r.checked = true;
                found = true;
              }
            });
            if (!found) {
              const first = m.querySelector('input[name="modal-speechRecMode"][value="route"]');
              if (first) first.checked = true;
              _writeSpeechRecModeToLS('route');
            }
          }
        } catch (e) {}
      };

      const applyToUI = (settings) => {
        try {
          if (startInput) startInput.value = (settings && settings.start != null) ? String(settings.start || '') : defaults.start;
        } catch (e) {
        }

        const mode = (settings && settings.exercise_mode) ? String(settings.exercise_mode || '') : defaults.exercise_mode;
        try {
          if (rbRecord) rbRecord.checked = mode === 'record';
          if (rbNoRecord) rbNoRecord.checked = mode === 'no-record';
          if (rbOnly) rbOnly.checked = mode === 'audio-only';
        } catch (e2) {
        }

        try {
          setAudioHintToggleState(hintTranslationToggle, !!(settings && settings.hint_translation));
          setAudioHintToggleState(hintOriginalToggle, !!(settings && settings.hint_original));
        } catch (eHint) {
        }

        try {
          syncHintTogglesForMode(mode);
        } catch (eSync) {
        }

        const starCounting = (settings && settings.star_counting) ? String(settings.star_counting || '') : defaults.star_counting;
        try {
          updateModalStarCountingToggleUI(starCounting);
        } catch (e3) {
        }

        try {
          updateModalCaseCheckToggleUI((settings && settings.check_case) ? 'on' : 'off');
        } catch (eCase) {
        }

        try {
          updateModalPunctuationCheckToggleUI((settings && settings.check_punctuation) ? 'on' : 'off');
        } catch (ePunct) {
        }

        // Применяем режим распознавания из localStorage
        _getDictationSpeechRecModeSelector();
        applySpeechRecModeToUI();
      };

      const applyToRuntime = () => {
        try {
          const start = startInput ? String(startInput.value || '') : defaults.start;
          window.playSequenceStart = start;
        } catch (e) {
        }
        try {
          window.audioExerciseMode = normalizeAudioExerciseModeValue(getSelectedExerciseMode());
          window.audioExerciseHintTranslation = getAudioHintToggleState(hintTranslationToggle);
          window.audioExerciseHintOriginal = getAudioHintToggleState(hintOriginalToggle);
        } catch (e2) {
        }
        // Применяем режим упражнения к текущему UI
        try {
          const session = window.__dictationModalActiveSession;
          if (session) {
            applyExerciseMode(session);
          }
        } catch (e3) {
        }
      };

      const restoreSnapshot = () => {
        try {
          applyToUI(settingsState.snapshot);
        } catch (e) {
        }
        try {
          applyToRuntime();
        } catch (e2) {
        }
        setDirty(false);
      };

      window.__dictafanRestoreAudioSettingsModalSnapshot = restoreSnapshot;

      window.__dictafanSaveAudioSettingsModal = async () => {
        try {
          // Сохраняем speech_recognition_mode в localStorage
          const speechRecMode = _getSelectedSpeechRecMode();
          _writeSpeechRecModeToLS(speechRecMode);

          // Обновляем иконку режима распознавания в панели диктанта.
          // Сброс локального override: сохранение дефолта из настроек имеет приоритет.
          try {
            dictationModalState._speechRecModeOverride = null;
          } catch (eOverride) {
          }
          try {
            const panel = dictationModalState._speechPanel;
            if (panel && typeof panel.setMode === 'function') {
              const available = _computeAvailableSpeechRecModes();
              if (!available.length) {
                panel.setMode('route');
                _renderDictationRecModeWarning();
              } else if (available.indexOf(speechRecMode) === -1) {
                panel.setMode(available[0]);
                _renderDictationRecModeIcon(available[0]);
              } else {
                panel.setMode(speechRecMode);
                _renderDictationRecModeIcon(speechRecMode);
              }
            }
          } catch (ePanel) {
          }

          // Сохраняем остальные настройки на сервер
          const um = window.UM;
          if (!um || !um.userData || typeof um.updateProfile !== 'function') return;

          const settings = {
            start: startInput ? String(startInput.value || '') : defaults.start,
            exercise_mode: normalizeAudioExerciseModeValue(getSelectedExerciseMode()),
            hint_translation: getAudioHintToggleState(hintTranslationToggle),
            hint_original: getAudioHintToggleState(hintOriginalToggle),
            star_counting: getSelectedStarCounting(),
            check_case: getSelectedCheckCase(),
            check_punctuation: getSelectedCheckPunctuation(),
          };

          let merged = {};
          try {
            const raw = um.userData.settings_json ? String(um.userData.settings_json || '') : '';
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed && typeof parsed === 'object') merged = parsed;
            }
          } catch (e0) {
          }

          if (!merged.audio || typeof merged.audio !== 'object') merged.audio = {};
          merged.audio.start = settings.start;
          merged.audio.exercise_mode = settings.exercise_mode || defaults.exercise_mode;
          merged.audio.hint_translation = !!settings.hint_translation;
          merged.audio.hint_original = !!settings.hint_original;
          merged.star_counting = settings.star_counting || defaults.star_counting;
          merged.check_case = !!settings.check_case;
          merged.check_punctuation = !!settings.check_punctuation;

          await um.updateProfile({
            settings_json: JSON.stringify(merged),
            audio_start: merged.audio.start,
            audio_exercise_mode: merged.audio.exercise_mode,
          });

          try {
            settingsState.snapshot = {
              start: merged.audio.start,
              exercise_mode: merged.audio.exercise_mode,
              hint_translation: !!merged.audio.hint_translation,
              hint_original: !!merged.audio.hint_original,
              star_counting: merged.star_counting || defaults.star_counting,
              check_case: !!merged.check_case,
              check_punctuation: !!merged.check_punctuation,
            };
          } catch (e1) {
          }
          setDirty(false);

          // Применяем сохранённые настройки к текущему диктанту.
          try {
            applyToRuntime();
          } catch (eApply) {
          }
        } catch (e) {
        }
      };

      applyToUI(settingsState.snapshot);
      applyToRuntime();
      setDirty(false);

      try {
        await loadModalMaxGoal();
      } catch (e) {
      }

      const filterSeq = (v) => {
        try {
          const value = String(v || '').toLowerCase();
          return value.split('').filter((ch) => ch === 't' || ch === 'o').join('');
        } catch (e) {
          return '';
        }
      };

      const onAnyChange = () => {
        // Не применяем изменения к диктанту «на лету»: они должны отразиться
        // только после сохранения настроек (см. __dictafanSaveAudioSettingsModal).
        setDirty(true);
      };

      try {
        if (startInput) {
          startInput.addEventListener('input', (e) => {
            try {
              const filtered = filterSeq(e && e.target ? e.target.value : '');
              if (e && e.target && filtered !== e.target.value) e.target.value = filtered;
            } catch (e0) {
            }
            onAnyChange();
          });
          startInput.addEventListener('change', () => onAnyChange());
        }
      } catch (e) {
      }

      // Вставка токена 'o'/'t' в позицию текстового курсора (или в конец поля).
      const insertSeqToken = (token) => {
        if (!startInput) return;
        try {
          startInput.focus();
          const startPos = typeof startInput.selectionStart === 'number' ? startInput.selectionStart : (startInput.value ? startInput.value.length : 0);
          const endPos = typeof startInput.selectionEnd === 'number' ? startInput.selectionEnd : startPos;
          const value = startInput.value || '';
          const next = value.slice(0, startPos) + token + value.slice(endPos);
          const maxLen = parseInt(startInput.maxLength, 10) || 5;
          const filtered = filterSeq(next).slice(0, maxLen);
          const newCursor = Math.min(startPos + token.length, filtered.length);
          startInput.value = filtered;
          try {
            startInput.setSelectionRange(newCursor, newCursor);
          } catch (eSel) {
          }
          onAnyChange();
        } catch (e) {
        }
      };

      try {
        ['o', 't'].forEach((token) => {
          const btn = document.getElementById('modal-playSequenceAdd' + token.toUpperCase());
          if (!btn) return;
          btn.addEventListener('click', () => insertSeqToken(token));
        });
      } catch (e) {
      }

      try {
        const clearBtn = document.getElementById('modal-playSequenceClear');
        if (clearBtn && !clearBtn.dataset.boundDictafanClearSeq) {
          clearBtn.dataset.boundDictafanClearSeq = '1';
          clearBtn.addEventListener('click', () => {
            if (startInput) {
              startInput.value = '';
              try {
                startInput.focus();
              } catch (eFocus) {
              }
            }
            onAnyChange();
          });
        }
      } catch (e) {
      }

      try {
        [rbRecord, rbNoRecord, rbOnly].forEach((rb) => {
          if (!rb) return;
          rb.addEventListener('change', () => {
            syncHintTogglesForMode(getSelectedExerciseMode());
            onAnyChange();
          });
        });
      } catch (e) {
      }

      try {
        [hintTranslationToggle, hintOriginalToggle].forEach((toggle) => {
          if (!toggle || toggle.dataset.boundDictafanHintToggle === '1') return;
          toggle.dataset.boundDictafanHintToggle = '1';
          const activate = (ev) => {
            try {
              const isOn = toggle.classList.contains('is-on');
              setAudioHintToggleState(toggle, !isOn);
              onAnyChange();
              if (ev) ev.preventDefault();
            } catch (e) {
            }
          };
          toggle.addEventListener('click', activate);
          toggle.addEventListener('keydown', (ev) => {
            try {
              if (ev && (ev.key === 'Enter' || ev.key === ' ')) {
                activate(ev);
              }
            } catch (e) {
            }
          });
        });
      } catch (e) {
      }

      try {
        if (starCountingToggle && !starCountingToggle.dataset.boundDictafanStarToggle) {
          starCountingToggle.dataset.boundDictafanStarToggle = '1';
          starCountingToggle.addEventListener('click', () => {
            const current = (starCountingToggle.dataset && starCountingToggle.dataset.value === 'half') ? 'half' : 'star';
            updateModalStarCountingToggleUI(current === 'half' ? 'star' : 'half');
            onAnyChange();
          });
        }
      } catch (e) {
      }

      try {
        if (maxGoalToggle && !maxGoalToggle.dataset.boundDictafanMaxGoalToggle) {
          maxGoalToggle.dataset.boundDictafanMaxGoalToggle = '1';
          maxGoalToggle.addEventListener('click', async () => {
            let current = getSelectedMaxGoal();
            try {
              const next = current === 'goal4' ? 'goal0' : 'goal4';
              const dictationId = getCurrentDictationIdForDb();
              if (!dictationId) {
                showDictationToast('Нет активного диктанта', 3000);
                return;
              }
              const token = window.UM?.token || localStorage.getItem('jwt_token');
              if (!token) return;
              updateModalMaxGoalToggleUI(next);
              const resp = await fetch('/api/memory_curve/' + encodeURIComponent(String(dictationId)) + '/max_goal', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': 'Bearer ' + token,
                },
                body: JSON.stringify({ max_goal: next }),
              });
              if (!resp || !resp.ok) {
                updateModalMaxGoalToggleUI(current);
                showDictationToast('Не удалось сохранить настройку', 3000);
              }
            } catch (e) {
              updateModalMaxGoalToggleUI(current);
              showDictationToast('Не удалось сохранить настройку', 3000);
            }
          });
        }
      } catch (e) {
      }

      try {
        if (caseCheckToggle && !caseCheckToggle.dataset.boundDictafanCaseToggle) {
          caseCheckToggle.dataset.boundDictafanCaseToggle = '1';
          caseCheckToggle.addEventListener('click', () => {
            const current = (caseCheckToggle.dataset && caseCheckToggle.dataset.value === 'on') ? 'on' : 'off';
            updateModalCaseCheckToggleUI(current === 'on' ? 'off' : 'on');
            onAnyChange();
          });
        }
      } catch (e) {
      }

      try {
        if (punctuationCheckToggle && !punctuationCheckToggle.dataset.boundDictafanPunctToggle) {
          punctuationCheckToggle.dataset.boundDictafanPunctToggle = '1';
          punctuationCheckToggle.addEventListener('click', () => {
            const current = (punctuationCheckToggle.dataset && punctuationCheckToggle.dataset.value === 'on') ? 'on' : 'off';
            updateModalPunctuationCheckToggleUI(current === 'on' ? 'off' : 'on');
            onAnyChange();
          });
        }
      } catch (e) {
      }

      // Слушаем изменения радио для speech_recognition_mode.
      // Радио рендерится динамически классом SpeechRecognitionModeSelector,
      // поэтому используем делегирование на контейнер модального окна.
      try {
        if (!m.dataset.boundDictafanSpeechRecModeChange) {
          m.dataset.boundDictafanSpeechRecModeChange = '1';
          m.addEventListener('change', (e) => {
            try {
              const t = e && e.target;
              if (t && t.matches && t.matches('input[name="modal-speechRecMode"]')) {
                setDirty(true);
              }
            } catch (e2) {
            }
          });
        }
      } catch (e) {
      }

      try {
        if (saveBtn && saveBtn.dataset.boundDictafanAudioSettingsSave !== '1') {
          saveBtn.dataset.boundDictafanAudioSettingsSave = '1';
          saveBtn.addEventListener('click', async () => {
            try {
              if (typeof window.__dictafanSaveAudioSettingsModal === 'function') {
                await window.__dictafanSaveAudioSettingsModal();
              }
            } catch (e) {
            }
          });
        }
      } catch (e) {
      }
    } catch (e) {
    }
  }

  try {
    window.initAudioSettingsModal = initAudioSettingsModal;
  } catch (e) {
  }

  async function openAudioSettingsModal(sourceLabel = 'unknown') {
    try {
      bindAudioSettingsModalControls();
    } catch (e) {
    }

    try {
      if (typeof window.initAudioSettingsModal === 'function') {
        await window.initAudioSettingsModal();
      }
    } catch (e) {
    }

    try {
      if (typeof window.__dictafanRefreshModalMaxGoal === 'function') {
        await window.__dictafanRefreshModalMaxGoal();
      }
    } catch (e) {
    }

    try {
      const m = document.getElementById('audioSettingsModal');
      if (!m) return;
      // Обновляем доступность device-режимов при каждом открытии (модели могли измениться)
      const sel = _getDictationSpeechRecModeSelector();
      if (sel && typeof sel.refresh === 'function') sel.refresh();
      m.style.display = 'flex';
      renderLucide(m);
    } catch (e) {
    }

    // Останавливаем таймер при открытии настроек аудио
    _pauseDictationTimer();
  }

  async function resetDictationProgressForSession(session) {
    try {
      if (!session) return;

      // Сбрасываем флаг завершения диктанта
      try {
        session.completed = false;
      } catch (eFlag) {
      }

      // Сбрасываем completionCount — при следующем открытии loadCompletionCount перезагрузит с сервера
      try {
        session.completionCount = 0;
      } catch (eCc) {
      }

      // Сбрасываем флаг записи successes для нового цикла выполнения
      try {
        session._successRecordedThisCycle = false;
      } catch (eSr) {
      }

      // Сбрасываем dateStart, чтобы при следующем старте установилась новая дата/время
      try {
        session.dateStart = null;
      } catch (eDs) {
      }

      const keys = session.content ? session.content.getAllKeys() : [];
      for (const key of keys) {
        const st = session.getState(key);
        if (!st) continue;
        st.number_of_perfect = 0;
        st.number_of_corrected = 0;
        st.number_of_audio = 0;
        st.number_of_time = 0;
        st.mistake_count = 0;
        st.mistake_count_current = 0;
        st.text_activity_count = 0;
        st.audio_activity50_count = 0;
        st.money_count = 0;
        st.money_earned = 0;
        st.text_exchange_half_star = false;
        st.audio_exchange_mic = false;
        st.all_audio_completed = false;
        st.time_count = 0;
        st.number_of_characters = 0;
        // Ставим галочку на ВСЕ строки (кроме completed — их тоже сбрасываем в checked)
        st.selection_state = 'checked';
      }
      // Сбрасываем таймер сессии
      try {
        if (session.timer) {
          session.stopTimer();
          session.timer.accumulatedMs = 0;
        }
      } catch (e) {
      }
      // Сбрасываем currentSelectedIndex
      try {
        session.currentSelectedIndex = 0;
      } catch (e) {
      }
      // Перестраиваем selectedKeys
      try {
        session._rebuildSelectedKeysFromStates();
      } catch (e) {
      }
      // Обновляем таблицу
      try {
        renderStartModalSentencesTable(session);
      } catch (e) {
      }
      // Обновляем навигатор
      try {
        updateNavigatorFromSession(session);
      } catch (e) {
      }
      // Явно обновляем all-checkbox
      try {
        updateAllCheckboxButtonFromSession(session);
      } catch (e) {
      }
      // Сбрасываем панель прогресса (таймер, прогресс-бар)
      try {
        const p = getProgressPanelInstance();
        if (p) {
          if (typeof p.stopTimer === 'function') p.stopTimer();
          if (p.timerState) p.timerState.dictationAccumulatedMs = 0;
          if (typeof p.updateTimer === 'function') p.updateTimer();
          if (typeof p.resetAll === 'function') p.resetAll();
        }
      } catch (e) {
      }
      // Сбрасываем dictationModalState.dictationStarted, чтобы при следующем старте всё началось заново
      try {
        dictationModalState.dictationStarted = false;
      } catch (e) {
      }
      // Сбрасываем учёт времени: отсчёт начнётся заново с первой набранной буквы.
      try { dictationModalState._timeStarted = false; } catch (e) {}
      try { dictationModalState._sentenceTimeAccumulatedAtStart = 0; } catch (e) {}
      try { dictationModalState._sentencePreviousAccumulatedTime = 0; } catch (e) {}
      try { dictationModalState._sentenceTimeKey = null; } catch (e) {}
      // Сбрасываем dictationModalState._completionShown, чтобы окно успеха могло появиться снова
      try {
        dictationModalState._completionShown = false;
      } catch (e) {
      }
      // Сохраняем сессию в IDB после сброса прогресса
      try { await _persistSessionToIdb(); } catch (e) {}
    } catch (e) {
    }
  }

  function bindStartModalControls() {
    try {
      const closeBtn = document.getElementById('btnBackToList');
      if (closeBtn && closeBtn.dataset.boundDictationModal !== '1') {
        closeBtn.dataset.boundDictationModal = '1';
        closeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          hideStartModal();
        });
      }
    } catch (e) {
    }

    try {
      const allBtn = document.getElementById('allCheckbox');
      if (allBtn && allBtn.dataset.boundDictationModal !== '1') {
        allBtn.dataset.boundDictationModal = '1';
        allBtn.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }

          try {
            const session = window.__dictationModalActiveSession;
            if (!session) return;
            const curState = computeAllCheckboxTriState(session);
            const next = (curState === 'checked') ? 'unchecked' : 'checked';
            applyHeaderToggleToRows(session, next);
          } catch (e1) {
          }
        });
      }
    } catch (e) {
    }

    try {
      const btn = document.getElementById('toggleProgressColumnsBtn');
      if (btn && btn.dataset.boundDictationModal !== '1') {
        btn.dataset.boundDictationModal = '1';
        btn.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          try {
            const prefs = window.__dictationStartModalColumnPrefs || { progress: true, original: false, translation: false };
            applyStartModalColumnsPreset({ ...prefs, progress: !prefs.progress });
          } catch (e1) {
          }
        });
      }
    } catch (e) {
    }

    try {
      const btn = document.getElementById('toggleOriginalColumnBtn');
      if (btn && btn.dataset.boundDictationModal !== '1') {
        btn.dataset.boundDictationModal = '1';
        btn.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          try {
            const prefs = window.__dictationStartModalColumnPrefs || { progress: true, original: false, translation: false };
            applyStartModalColumnsPreset({ ...prefs, original: !prefs.original });
          } catch (e1) {
          }
        });
      }
    } catch (e) {
    }

    try {
      const btn = document.getElementById('toggleTranslationColumnBtn');
      if (btn && btn.dataset.boundDictationModal !== '1') {
        btn.dataset.boundDictationModal = '1';
        btn.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          try {
            const prefs = window.__dictationStartModalColumnPrefs || { progress: true, original: false, translation: false };
            applyStartModalColumnsPreset({ ...prefs, translation: !prefs.translation });
          } catch (e1) {
          }
        });
      }
    } catch (e) {
    }

    try {
      const doorBtn = document.getElementById('startModalExitToIndexBtn');
      if (doorBtn && doorBtn.dataset.boundDictationModal !== '1') {
        doorBtn.dataset.boundDictationModal = '1';
        doorBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          await exitDictationFromStartModal();
        });
      }
    } catch (e) {
    }

    // ВРЕМЕННО: кнопка самолётика отправляет тестовое сообщение в Telegram
    try {
      const interimBtn = document.getElementById('startModalSendInterimReportBtn');
      if (interimBtn && interimBtn.dataset.boundDictationModal !== '1') {
        interimBtn.dataset.boundDictationModal = '1';
        interimBtn.addEventListener('click', async (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          try {
            const token = window.UM?.token || localStorage.getItem('jwt_token');
            if (!token) {
              
              return;
            }

            // Собираем тестовую информацию из сессии
            const session = window.__dictationModalActiveSession;
            if (!session) {
              
              return;
            }

            const dictationIdForDb = getCurrentDictationIdForDb();
            const dictationTitle = document.getElementById('title-diktation')?.textContent || 'Диктант';

            // Собираем статистику по предложениям
            let totalPerfect = 0;
            let totalCorrected = 0;
            let totalAudio = 0;       // 🎤 — аудио (number_of_audio)
            let totalTextActivity = 0; // о — текстовая активность (text_activity_count)
            let totalAttempts = 0;
            let totalErrors = 0;
            let totalChars = 0;
            let totalMoneyEarned = 0;

            const allKeys = session.content ? session.content.getAllKeys() : [];
            for (const key of allKeys) {
              const st = session.getState(key);
              if (!st) continue;
              const p = Number(st.number_of_perfect) || 0;
              const c = Number(st.number_of_corrected) || 0;
              const a = Number(st.number_of_audio) || 0;
              const at = Number(st.text_activity_count) || 0;
              const aa = Number(st.audio_activity50_count) || 0;
              const e = Number(st.mistake_count) || 0;
              const ch = Number(st.number_of_characters) || 0;
              const me = Number(st.money_earned) || 0;
              totalPerfect += p;
              totalCorrected += c;
              totalAudio += a;
              totalTextActivity += at;
              totalAttempts += at + aa;
              totalErrors += e;
              totalChars += ch;
              totalMoneyEarned += me;
            }

            // Время из таймера сессии
            let timeMs = 0;
            try {
              if (session.timer) {
                timeMs = session.timer.accumulatedMs || 0;
              }
            } catch (eTimer) {
            }

            const durationStr = timeMs > 0
              ? `${Math.floor(timeMs / 60000)}:${String(Math.floor((timeMs % 60000) / 1000)).padStart(2, '0')}`
              : '0:00';

            // Получаем username из UM
            let username = '';
            try {
              const um = window.UM;
              if (um && um.userData && um.userData.username) {
                username = String(um.userData.username).trim();
              }
            } catch (eUser) {
            }

            // Получаем dateStart из сессии
            let dateStartStr = '';
            try {
              const s = window.__dictationModalActiveSession;
              if (s && s.dateStart) {
                dateStartStr = String(s.dateStart).trim();
              }
            } catch (eDs) {
            }

            // Текущая дата и время
            const now = new Date();
            const nowLocalStr = now.getFullYear() + '-' +
              String(now.getMonth() + 1).padStart(2, '0') + '-' +
              String(now.getDate()).padStart(2, '0') + ' ' +
              String(now.getHours()).padStart(2, '0') + ':' +
              String(now.getMinutes()).padStart(2, '0');

            // Дата начала (если отличается от даты окончания)
            const todayStr = now.getFullYear() + '-' +
              String(now.getMonth() + 1).padStart(2, '0') + '-' +
              String(now.getDate()).padStart(2, '0');
            const datePrefix = (dateStartStr && dateStartStr.slice(0, 10) !== todayStr)
              ? dateStartStr.slice(0, 10) + ' - '
              : '';

            // Точность
            let accuracyPct = '';
            if (totalChars > 0) {
              const pct = ((1 - totalErrors / totalChars) * 100).toFixed(1);
              accuracyPct = ` (${pct}%)`;
            }

            // Получаем схему аудио из сессии
            let audioScheme = '';
            try {
              const seq = typeof getPlaySequenceStartValue === 'function' ? getPlaySequenceStartValue() : (window.playSequenceStart != null ? String(window.playSequenceStart) : 'oto');
              if (seq) audioScheme = `Схема аудио: ${seq}`;
            } catch (eScheme) {
            }

            // Получаем выбранные позиции предложений
            let selectedPositionsLabel = '';
            try {
              const positions = _getSelectedSentencePositions(session);
              if (positions && positions.length > 0) {
                const label = positionsToLabel(positions);
                if (label) selectedPositionsLabel = `(${label})`;
              }
            } catch (ePos) {
            }

            const text = [
              `📊 Промежуточный результат ${datePrefix}${nowLocalStr}`,
              `${username}`,
              `${dictationTitle}`,
              `(id: ${dictationIdForDb})`,
              selectedPositionsLabel,
              audioScheme,
              ``,
              `Длительность: ${durationStr}`,
              `$: ${totalMoneyEarned}`,
              `🪲: ${totalErrors} / ${totalChars}${accuracyPct}`,
              ``,
              `⭐ - ${totalPerfect}`,
              `½⭐ - ${totalCorrected}`,
              `о - ${totalTextActivity}`,
              `🎤 - ${totalAudio}`,
            ].filter(line => line !== '').join('\n');

            
            

            const resp = await fetch('/user/api/telegram/test_send', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`,
              },
              body: JSON.stringify({ text }),
            });

            const result = await resp.json();
            

            if (result.success) {
              // Показываем toast об успехе
              try {
                const toast = document.getElementById('toastMessage');
                if (toast) {
                  toast.textContent = `✅ Отправлено (${result.sent || 0} получателей)`;
                  toast.style.display = 'block';
                  setTimeout(() => { toast.style.display = 'none'; }, 3000);
                }
              } catch (eToast) {
              }
            }
          } catch (eHandler) {
            
          }
        });
      }
    } catch (e) {
    }

    // Кнопка "Создать PDF": печать содержимого start-modal (таблица предложений + итоги)
    // с учётом текущих флагов видимости колонок. Имя PDF задаётся через document.title,
    // который браузер использует как имя файла в диалоге печати.
    try {
      const pdfBtn = document.getElementById('startModalCreatePdfBtn');
      if (pdfBtn && pdfBtn.dataset.boundDictationModal !== '1') {
        pdfBtn.dataset.boundDictationModal = '1';
        pdfBtn.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          try {
            // dict_<id>_YYYYMMDD_HHMMSS.pdf
            const now = new Date();
            const yyyy = now.getFullYear();
            const mm = String(now.getMonth() + 1).padStart(2, '0');
            const dd = String(now.getDate()).padStart(2, '0');
            const hh = String(now.getHours()).padStart(2, '0');
            const mi = String(now.getMinutes()).padStart(2, '0');
            const ss = String(now.getSeconds()).padStart(2, '0');
            const dictationId = getCurrentDictationIdForDb() || 'dictation';
            const pdfFileName = `dict_${dictationId}_${yyyy}${mm}${dd}_${hh}${mi}${ss}.pdf`;

            const prevTitle = document.title;
            document.title = pdfFileName;
            try {
              window.print();
            } finally {
              // Восстанавливаем заголовок после закрытия диалога печати.
              // В Chrome window.print() блокирует выполнение, поэтому восстановление
              // сработает сразу после закрытия диалога.
              setTimeout(() => {
                try { document.title = prevTitle; } catch (eRestore) {}
              }, 500);
            }
          } catch (eHandler) {
            
          }
        });
      }
    } catch (e) {
    }

    try {
      const settingsBtn = document.getElementById('startModalOpenSettingsBtn');
      if (settingsBtn && settingsBtn.dataset.boundDictationModal !== '1') {
        settingsBtn.dataset.boundDictationModal = '1';
        settingsBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openAudioSettingsModal('start-modal-gear');
        });
      }
    } catch (e) {
    }

    try {
      const startModal = document.getElementById('start-modal');
      if (startModal && startModal.dataset.boundDictationModalBackdrop !== '1') {
        startModal.dataset.boundDictationModalBackdrop = '1';
        startModal.addEventListener('click', (e) => {
          try {
            if (e && e.target === startModal) {
              return;
            }
          } catch (e2) {
          }
        });
      }
    } catch (e) {
    }

    // btn-new-circle — открытие модалки выбора предложений
    try {
      const newCircleBtn = document.getElementById('btn-new-circle');
      if (newCircleBtn && newCircleBtn.dataset.boundDictationModal !== '1') {
        newCircleBtn.dataset.boundDictationModal = '1';
        newCircleBtn.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          try {
            const session = window.__dictationModalActiveSession;
            if (!session) return;
            // Сохраняем время текущего предложения перед открытием таблицы
            // (updateStartModalSentenceRow вызывается внутри _saveSentenceTime)
            if (dictationModalState.dictationStarted) {
              _saveSentenceTime(session);
            }
            // Показываем модалку (она сама остановит таймер)
            dictationModalState.startModalContext = 'navigator';
            showStartModal();
          } catch (e1) {
          }
        });
      }
    } catch (e) {
    }

    // mixControl — перемешивание порядка предложений
    try {
      const mixBtn = document.getElementById('mixControl');
      if (mixBtn && mixBtn.dataset.boundDictationModal !== '1') {
        mixBtn.dataset.boundDictationModal = '1';
        // Устанавливаем начальное состояние, если ещё не установлено
        if (!mixBtn.dataset.checked) {
          mixBtn.dataset.checked = 'false';
        }
        mixBtn.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          try {
            const session = window.__dictationModalActiveSession;
            if (!session) return;
            const currentState = mixBtn.dataset.checked;
            const newState = currentState === 'true' ? 'false' : 'true';
            mixBtn.dataset.checked = newState;

            // Меняем иконку и подсказку (title)
            const iconName = newState === 'true' ? 'shuffle' : 'move-right';
            const textName = newState === 'true'
              ? 'Перемешать предложения'
              : 'Прямой порядок';
            mixBtn.innerHTML = '<i data-lucide="' + iconName + '"></i>';
            mixBtn.title = textName;
            mixBtn.setAttribute('aria-label', textName);

            // Перемешиваем или восстанавливаем порядок предложений
            const allKeys = session.content ? session.content.getAllKeys() : [];
            if (newState === 'true') {
              // Сохраняем оригинальный порядок при первом перемешивании
              if (!session._originalActiveKeys) {
                session._originalActiveKeys = session.activeKeys ? Array.from(session.activeKeys) : Array.from(allKeys);
              }
              // Перемешиваем activeKeys (алгоритм Фишера-Йетса)
              const shuffled = session.activeKeys ? Array.from(session.activeKeys) : Array.from(allKeys);
              for (let i = shuffled.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
              }
              session.activeKeys = shuffled;
            } else {
              // Восстанавливаем оригинальный порядок
              if (session._originalActiveKeys) {
                session.activeKeys = Array.from(session._originalActiveKeys);
              } else {
                session.activeKeys = Array.from(allKeys);
              }
              session._originalActiveKeys = null;
            }

            // Перестраиваем selectedKeys в том же порядке, что и activeKeys
            // (оставляем только checked, но сохраняем порядок из activeKeys)
            try {
              const newSelected = [];
              for (const k of session.activeKeys) {
                const st = session.getState(k);
                if (st && st.selection_state === 'checked') {
                  newSelected.push(k);
                }
              }
              session.selectedKeys = newSelected;
              if (session.currentSelectedIndex >= session.selectedKeys.length) {
                session.currentSelectedIndex = Math.max(0, session.selectedKeys.length - 1);
              }
            } catch (eRebuild) {
            }

            // Перерисовываем таблицу
            try {
              renderStartModalSentencesTable(session);
            } catch (e1) {
            }

            try {
              if (window.lucide && typeof window.lucide.createIcons === 'function') {
                window.lucide.createIcons({ root: mixBtn });
              }
            } catch (e1) {
            }
          } catch (e1) {
          }
        });
      }
    } catch (e) {
    }

    // resetProgressBtn — сброс прогресса диктанта
    try {
      const resetBtn = document.getElementById('resetProgressBtn');
      if (resetBtn && resetBtn.dataset.boundDictationModal !== '1') {
        resetBtn.dataset.boundDictationModal = '1';
        resetBtn.addEventListener('click', async (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          try {
            const session = window.__dictationModalActiveSession;
            if (!session) return;
            await resetDictationProgressForSession(session);
            // После сброса возвращаем контекст "из карточки", чтобы кнопка стала "СТАРТ"
            // (а не "Продолжить"/"Граймо далі", как из навигатора).
            try { dictationModalState.startModalContext = 'open'; } catch (eCtx) {}
            try { dictationModalState._timeStarted = false; } catch (eTs) {}
            // Обновляем текст кнопки после сброса прогресса
            updateStartButton();
          } catch (e1) {
          }
        });
      }
    } catch (e) {
    }

    // confirmStartBtn — обработчик клика на кнопку СТАРТ/ГРАЙМО ДАЛІ/НОВА ГРА
    try {
      const startBtn = document.getElementById('confirmStartBtn');
      if (startBtn && startBtn.dataset.boundDictationRuntime !== '1') {
        startBtn.dataset.boundDictationRuntime = '1';
        startBtn.addEventListener('click', async (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          try {
            const s = window.__dictationModalActiveSession;
            const ctx = dictationModalState.startModalContext || 'open';

            if (ctx === 'success') {
              // Из окна успехов или из модалки выбора после частичного выполнения
              if (s) {
                // Проверяем, есть ли completed-предложения (частичное выполнение)
                let hasCompletedSentences = false;
                try {
                  const allKeys = s.content ? s.content.getAllKeys() : [];
                  for (const k of allKeys) {
                    const st = s.getState(k);
                    if (st && String(st.selection_state) === 'completed') {
                      hasCompletedSentences = true;
                      break;
                    }
                  }
                } catch (eCheck) {}

                if (hasCompletedSentences) {
                  // Частичное выполнение: не сбрасываем прогресс completed-предложений,
                  // только сбрасываем флаги состояния
                  try { dictationModalState.dictationStarted = false; } catch (e) {}
                  try { dictationModalState._completionShown = false; } catch (e) {}
                  // Сбрасываем dateStart, чтобы startGame() установил новую дату
                  if (s) s.dateStart = null;
                } else {
                  // Полное выполнение (все предложения были завершены) — сбрасываем всё
                  await resetDictationProgressForSession(s);
                  if (s) s.dateStart = null;
                }
              }
            } else if (ctx === 'open') {
              // Из карточки диктанта: если сессия завершена — сбрасываем прогресс
              if (s && s.completed === true) {
                await resetDictationProgressForSession(s);
              }
            }
            // context === 'navigator' — ничего не сбрасываем, просто продолжаем

            // Вызываем startGame() — он запускает таймер, скрывает модалку, переходит к первому предложению
            if (typeof window.startGame === 'function') {
              window.startGame();
            }
          } catch (e1) {
          }
        });
      }
    } catch (e) {
    }
  }

  async function ensureDictationDepsLoaded() {
    if (dictationModalState.depsLoaded) return;
    for (const src of DICTATION_SCRIPT_DEPS) {
      await ensureScript(src);
    }
    dictationModalState.depsLoaded = true;
  }

  function cleanupPreviousDictationState() {
    // Keep DOM static; just drop runtime state markers.
    try {
      const dictationData = document.getElementById('dictation-data');
      if (dictationData) {
        dictationData.setAttribute('data-language-original', '');
        dictationData.setAttribute('data-language-translation', '');
        dictationData.setAttribute('data-dictation-id', '');
        dictationData.setAttribute('data-title-orig', '');
      }
    } catch (e) {
    }

    // Сбрасываем кастомную обложку предыдущего диктанта,
    // чтобы не показывать чужой ковер до применения нового.
    try {
      dictationModalState.coverUrl = '';
    } catch (eCover) {
    }

    // Очищаем поля ввода от предыдущего диктанта,
    // чтобы при закрытии start-модалки не показывался старый текст
    try {
      const input = document.getElementById('userInput');
      if (input) {
        input.textContent = '';
        input.setAttribute('contenteditable', 'true');
      }
    } catch (e) {
    }
    try {
      const correct = document.getElementById('correctAnswer');
      if (correct) {
        correct.textContent = '';
        correct.style.display = 'none';
      }
    } catch (e) {
    }
    try {
      const errorLabel = document.getElementById('errorCountLabel');
      if (errorLabel) errorLabel.textContent = '';
    } catch (e) {
    }
    // Сбрасываем привязку аккумуляторов времени к ключу предложения при открытии
    // нового диктанта. Иначе _flushCurrentSentenceTime мог бы записать устаревшее
    // время (по аккумуляторам предыдущего диктанта) в первое предложение нового.
    try {
      dictationModalState._sentenceTimeKey = null;
      dictationModalState._sentenceTimeAccumulatedAtStart = 0;
      dictationModalState._sentencePreviousAccumulatedTime = 0;
    } catch (e) {
    }
  }
 
  function _applyGrammarDescription(html) {
    dictationModalState.grammarDescription = String(html || '');
    const btn = document.getElementById('dictationGrammarInfoBtn');
    const body = document.getElementById('dictationGrammarInfoBody');
    if (body) {
      body.innerHTML = dictationModalState.grammarDescription;
    }
    if (btn) {
      btn.style.display = dictationModalState.grammarDescription ? '' : 'none';
    }
  }

  function _openGrammarInfoPopup() {
    const popup = document.getElementById('dictationGrammarInfoPopup');
    if (!popup) return;
    popup.style.display = 'flex';
  }

  function _closeGrammarInfoPopup() {
    const popup = document.getElementById('dictationGrammarInfoPopup');
    if (!popup) return;
    popup.style.display = 'none';
  }

  function bindHeaderButtons() {
    const grammarBtn = document.getElementById('dictationGrammarInfoBtn');
    if (grammarBtn && grammarBtn.dataset.bound !== '1') {
      grammarBtn.dataset.bound = '1';
      grammarBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (document.getElementById('dictationGrammarInfoPopup') && document.getElementById('dictationGrammarInfoPopup').style.display !== 'none') {
          _closeGrammarInfoPopup();
        } else {
          _openGrammarInfoPopup();
        }
      });
    }

    const grammarCloseBtn = document.getElementById('dictationGrammarInfoCloseBtn');
    if (grammarCloseBtn && grammarCloseBtn.dataset.bound !== '1') {
      grammarCloseBtn.dataset.bound = '1';
      grammarCloseBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        _closeGrammarInfoPopup();
      });
    }

    const closeBtn = document.getElementById('dictationModalCloseBtn');
    if (closeBtn && closeBtn.dataset.bound !== '1') {
      closeBtn.dataset.bound = '1';
      closeBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        try { await close(); } catch (eIgnore) {}
      });
    }
  }

  function bindOverlayClose() {
    const modal = getModal();
    if (!modal || modal.dataset.boundOverlay === '1') return;
    modal.dataset.boundOverlay = '1';

    // Закрытие по Escape — оставляем
    document.addEventListener('keydown', async (e) => {
      try {
        if (!dictationModalState.isOpen) return;
        if (e && e.key === 'Escape' && !e.ctrlKey && !e.metaKey) await close();
      } catch (e2) {
      }
    });
  }

  async function open(dictationUrl, opts = {}) {
     if (dictationModalState.opening) {
      return;
    }
    dictationModalState.opening = true;

    try {
      const modal = getModal();
      if (!modal) {
        return;
      }

      try {
        const prev = getProgressPanelInstance();
        if (prev && typeof prev.stopTimer === 'function') {
          prev.stopTimer();
        }
      } catch (e00) {
      }
      try {
        window.progressPanel = null;
      } catch (e01) {
      }

      try {
        dictationModalState.dictationStarted = false;
      } catch (e0) {
      }

      try {
        dictationModalState._pauseDisabled = false;
      } catch (e0b) {
      }

      const parsed = parseDictationHref(dictationUrl);
 
      setUsername();
      setAvatar();
      bindHeaderButtons();
      bindOverlayClose();

      modal.style.display = 'flex';
      modal.classList.add('show');
      dictationModalState.isOpen = true;

      // Запускаем обратный отсчёт 3-2-1-Пуск СРАЗУ, как только модалка показана.
      // Всё остальное (загрузка deps, контента, создание сессии) идёт параллельно,
      // чтобы между появлением модалки и стартом анимации не было паузы.
      let countdownPromise = null;
      let shouldAutoStart = false;
      if (parsed) {
        try {
          countdownPromise = createDictationCountdown();
          startDictationCountdown('start');
          
        } catch (eCountdown) {
          console.error('[DM:open] ошибка запуска отсчёта:', eCountdown);
        }
      }

      // Биндим сохранение времени предложения при закрытии/скрытии страницы
      try {
        if (!window.__dictationModalBeforeUnloadBound) {
          window.__dictationModalBeforeUnloadBound = true;
          window.addEventListener('beforeunload', () => {
            try { _saveSentenceTimeOnPageUnload(); } catch (e) {}
          });
          document.addEventListener('visibilitychange', () => {
            try {
              if (document.hidden) {
                // При скрытии страницы (переключение вкладки) сохраняем время и persist-им в IDB.
                // Используем await, т.к. при visibilitychange браузер даёт время на завершение.
                (async () => {
                  try { await _saveSentenceTimeOnPageUnload(); } catch (e) {}
                })();
              }
            } catch (e) {}
          });
        }
      } catch (e) {
      }

      cleanupPreviousDictationState();
      dictationModalState.currentUrl = dictationUrl;

      // Сбрасываем активную сессию перед загрузкой нового диктанта,
      // чтобы избежать утечки состояния от предыдущего диктанта
      try {
        window.__dictationModalActiveSession = null;
      } catch (e0s) {
      }

      // Сбрасываем локальный (в рамках диктанта) override режима распознавания —
      // эксперимент с иконкой не должен переходить на следующий диктант.
      try {
        dictationModalState._speechRecModeOverride = null;
      } catch (eOverrideReset) {
      }

      // Привязываем клик по иконке режима распознавания (если ещё не привязан)
      try {
        bindRecognitionModeIconClick();
      } catch (eBindIcon) {
      }

      try {
        applyDictationMetaFromCard({ href: dictationUrl, cardEl: opts.cardEl || null });
      } catch (e) {
      }

      try {
        const subsetPositions = opts && Array.isArray(opts.subsetPositions) ? opts.subsetPositions : null;
        const label = positionsToLabel(subsetPositions);
        if (label) {
          const dictationData = document.getElementById('dictation-data');
          const baseTitle = dictationData ? String(dictationData.getAttribute('data-title-orig') || '') : '';
          const decorated = baseTitle ? `${baseTitle} (${label})` : `(${label})`;
          _updateDictationTitle(decorated);
        }
      } catch (e) {
      }

      const _tDeps = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      await ensureDictationDepsLoaded();
      
 
      // Загружаем настройки схемы пользователя при открытии модалки диктанта
      try {
        loadPlaySequenceStartFromUser();
      } catch (e) {
      }

      try {
        if (parsed) {
          renderModalLangPair(parsed);
          renderModalCover(parsed);
          initModalOriginalAudioPlayer(parsed);
        }
      } catch (e) {
      }

      // Загружаем контент диктанта (предложения) в runtime.
      // Если загрузка не удалась — не создаём сессию, показываем ошибку.
      //
      // Обратный отсчёт 3-2-1-Пуск уже запущен выше (сразу после показа модалки)
      // и идёт ПАРАЛЛЕЛЬНО с этой загрузкой:
      //   - данные в кеше (быстро)  -> отсчёт доиграет и диктант стартует сразу;
      //   - данные с сервера (долго) -> отсчёт доиграет, а под ним уже
      //     показывается общий лоадер с жёлтым кружочком (DesktopLoadingModal).
      let contentLoaded = false;
      const _tContent = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      try {
        if (parsed) {
          
          await ensureDictationContentLoadedToRuntime(parsed);
          contentLoaded = true;
          

          // После загрузки контента перерисовываем флаги языков —
          // теперь доступны langBlocks для определения всех языков перевода
          try {
            renderModalLangPair(parsed);
          } catch (e) {}
        }
      } catch (e) {
        contentLoaded = false;
        console.error('[DM:open] ОШИБКА загрузки контента:', e && e.message ? e.message : e, 'стек:', e && e.stack ? e.stack.substring(0, 200) : '');
        try {
          if (typeof window.showNoSelectionModal === 'function') {
            window.showNoSelectionModal('Не удалось загрузить диктант. Проверь интернет и обнови страницу.');
          }
        } catch (e1) {
        }
        // Останавливаем отсчёт, чтобы он не висел поверх окна ошибки
        try {
          clearDictationCountdownTimer();
          hideDictationCountdown();
        } catch (eCd) {
        }
      }

      // Восстанавливаем сессию из IndexedDB ПОСЛЕ загрузки контента.
      // restoreFromIdb() пропускает сессии, у которых контент ещё не загружен
      // (внутри стоит проверка allKeys.length === 0), поэтому восстановление
      // вызываем только после успешной загрузки контента текущего диктанта.
      if (contentLoaded) {
        try {
          const store = getRuntimeStore();
          if (store && typeof store.restoreFromIdb === 'function') {
            
            await store.restoreFromIdb().catch(function(e){});
            
          }
        } catch (eReset) {
          console.error('[DM:open] ошибка restoreFromIdb:', eReset);
        }
      }

      // Читаем assignment launch context из localStorage (plan_date, source_group_id и т.д.)
      let launchCtx = null;
      try {
        const raw = localStorage.getItem('dictafan_assignment_launch_ctx');
        if (raw) {
          const parsed = JSON.parse(raw);
          // Проверяем, что контекст относится к этому диктанту
          if (parsed && parsed.dictation_id && parsed.dictation_id === parsed?.dictation_id) {
            launchCtx = parsed;
          }
          // В любом случае удаляем, чтобы не применился к следующему диктанту
          localStorage.removeItem('dictafan_assignment_launch_ctx');
        }
      } catch (eCtx) {
      }

      // Отправляем всё, что накопилось в outbox (если диктант выполнялся в несколько дней)
      try {
        const ob = window.OutboxBatcher;
        if (ob && typeof ob.flushAll === 'function') {
          ob.flushAll().catch(function(e){});
        }
      } catch (eFlush) {
      }

       try {
        const subsetPositions = opts && Array.isArray(opts.subsetPositions) ? opts.subsetPositions : null;
        const session = (parsed && contentLoaded) ? getOrCreateDefaultSessionFromParsed(parsed, subsetPositions, launchCtx) : null;

        // Старт неполного задания (упражнение/подмножество предложений) —
        // по модели (§7.3) это срыв полного цикла: кривая переводится в failed.
        // Отправляем через outbox, чтобы работало и офлайн.
        if (session && subsetPositions && subsetPositions.length > 0) {
          try {
            const ob = window.OutboxBatcher;
            const rawId = session && session.dictationId ? session.dictationId : null;
            const dictationId = rawId ? parseInt(String(rawId).replace(/^dict_/, ''), 10) : null;
            if (ob && typeof ob.enqueueCurvePartial === 'function' && Number.isFinite(dictationId)) {
              ob.enqueueCurvePartial(dictationId);
            }
          } catch (ePartial) {
            console.error('[DM:open] ошибка enqueueCurvePartial:', ePartial);
          }
        }
        
        if (session) {
          // Если сессия помечена как завершённая (например, страницу закрыли до очистки кеша),
          // сбрасываем прогресс как при нажатии «всё по новой»
          try {
            if (session.completed === true) {
               
               await resetDictationProgressForSession(session);
            }
          } catch (eReset) {
            console.error('[DM:open] ошибка resetDictationProgressForSession:', eReset);
          }

          // Если сессия восстановлена из IndexedDB как «незавершённая» (пользователь
          // просто закрыл модалку/вкладку, не дойдя до конца и не нажав «всё по новой»),
          // но реального прогресса в ней нет (ни одной звезды/исправления/аудио),
          // это брошенный диктант. Его устаревшее время (st.time_count и timer.accumulatedMs)
          // не должно подхватываться при новом входе: пользователь открывает диктант
          // заново и ожидает увидеть 0:00. Обнуляем только время, оставляя выбор предложений.
          try {
            const hasProgress = _sessionHasRealProgress(session);
            const staleTimeMs = _getSessionSentenceTimeTotalMs(session) + (Number(session.timer && session.timer.accumulatedMs) || 0);
            
            if (!hasProgress && staleTimeMs > 0) {
              
              try {
                const keys = session.content ? session.content.getAllKeys() : [];
                for (const key of keys) {
                  const st = session.getState(key);
                  if (st) st.time_count = 0;
                }
              } catch (eTime) {
                console.error('[DM:open] ошибка обнуления time_count:', eTime);
              }
              try {
                if (session.timer) {
                  session.stopTimer();
                  session.timer.accumulatedMs = 0;
                  session.timer.startedAtMs = 0;
                }
              } catch (eTimer) {
                console.error('[DM:open] ошибка обнуления timer:', eTimer);
              }
              // Сохраняем обнулённое время в IndexedDB, чтобы при следующем открытии
              // (или перезагрузке страницы) устаревшее время не подхватилось снова.
              try {
                await _persistSessionToIdb();
              } catch (ePersist) {
                console.error('[DM:open] ошибка persist после обнуления времени:', ePersist);
              }
            }
          } catch (eFresh) {
            console.error('[DM:open] ошибка fresh-start check:', eFresh);
          }

          try {
            window.__dictationModalActiveSession = session;
            
          } catch (e0) {
            console.error('[DM:open] ошибка установки activeSession:', e0);
          }

          // Применяем начальный язык перевода, вычисленный в renderModalLangPair
          try {
            var initTrLang = dictationModalState._initialTranslationLang;
            if (initTrLang && session) {
              session.translationLanguage = initTrLang;
              
            }
          } catch (eTr) {
            console.error('[DM:open] ошибка установки translationLanguage:', eTr);
          }

          try {
            renderStartModalSentencesTable(session);
            
          } catch (eRender) {
            console.error('[DM:open] ошибка в renderStartModalSentencesTable:', eRender);
          }

          dictationModalState.startModalContext = 'open';
          // Автозапуск: НЕ показываем панель выбора предложений.
          // Стартуем диктант сразу (как будто нажали СТАРТ) после того,
          // как обратный отсчёт 3-2-1-Пуск закончится.
          shouldAutoStart = true;

          // Если это ПРОДОЛЖЕНИЕ диктанта (в сессии уже есть прогресс),
          // вместо счёта 3-2-1-Пуск показываем анимацию с фразой «Продолжаем»
          // в корпоративном светло-зелёном цвете.
          try {
            const hasProgress = (() => {
              try {
                const keys = session && session.content ? session.content.getAllKeys() : [];
                for (const key of keys) {
                  const st = session.getState(key);
                  if (st && (Number(st.number_of_perfect) > 0 || Number(st.number_of_corrected) > 0 || Number(st.number_of_audio) > 0)) {
                    return true;
                  }
                }
              } catch (e) {}
              return false;
            })();
            if (hasProgress) {
              startDictationCountdown('continue');
              
            }
          } catch (eCont) {
            console.error('[DM:open] ошибка определения продолжения диктанта:', eCont);
          }

          try {
            updateNavigatorFromSession(session);
            
          } catch (eNav) {
            console.error('[DM:open] ошибка в updateNavigatorFromSession:', eNav);
          }

          try {
            ensureSpeechPanel(session, parsed);
          } catch (e0) {
            console.error('[DM:open] ошибка в ensureSpeechPanel:', e0);
          }

          try {
            bindCoinExchangeModal(session);
          } catch (e0b) {
            console.error('[DM:open] ошибка в bindCoinExchangeModal:', e0b);
          }

          // Показываем номер диктанта и дату старта внизу модалки
          try {
            updateDictationSessionInfo(session);
          } catch (eInfo) {
            console.error('[DM:open] ошибка в updateDictationSessionInfo:', eInfo);
          }

          // Загружаем completionCount из БД и обновляем медальку в шапке
          try {
            await loadCompletionCount(session);
          } catch (eCc) {
            console.error('[DM:open] ошибка в loadCompletionCount:', eCc);
          }

          // Загружаем и рендерим кубики кривой забывания над бегунком
          try {
            await loadModalMemoryCurve();
          } catch (eMc) {
            console.error('[DM:open] ошибка в loadModalMemoryCurve:', eMc);
          }

          // Предзагружаем мультфильм будущей победы параллельным процессом.
          // Номер будущей победы уже известен: текущий completionCount + 1
          // (showCompletionModal инкрементит счётчик перед показом окна).
          // Изображение попадает в imageCache менеджера, поэтому в момент
          // победы мультик показывается мгновенно, без сетевой задержки.
          try {
            const mgrPre = getMultPlayer();
            if (mgrPre && typeof mgrPre.preload === 'function') {
              const nextWins = (Number(session.completionCount) || 0) + 1;
              mgrPre.preload(nextWins);
            }
          } catch (ePre) {
            console.error('[DM:open] ошибка предзагрузки мультфильма:', ePre);
          }

          // Загружаем рекорд диктанта и показываем лейбл под заголовком
          try {
            _updateDictationRecordLabel();
          } catch (eRec) {
            console.error('[DM:open] ошибка в _updateDictationRecordLabel:', eRec);
          }

        } else {
          console.warn('[DM:open] СЕССИЯ НЕ СОЗДАНА — parsed=', !!parsed, 'contentLoaded=', contentLoaded);
        }
      } catch (e) {
        console.error('[DM:open] КРИТИЧЕСКАЯ ОШИБКА в блоке создания сессии:', e);
      }

      try {
        bindStartModalControls();
      } catch (e) {
      }

      // Автозапуск диктанта: дожидаемся конца отсчёта 3-2-1-Пуск,
      // затем стартуем сразу, как будто нажали СТАРТ.
      // (bindStartModalControls уже привязал обработчики, поэтому
      //  логика контекста 'open' идентична клику по confirmStartBtn.)
      try {
        if (shouldAutoStart) {
          if (countdownPromise) {
            try {
              await countdownPromise;
            } catch (eCd) {
            }
          }
          // Если контент всё ещё грузится — под отсчётом уже показан
          // общий лоадер с жёлтым кружочком; дожидаемся завершения загрузки.
          // (ensureDictationContentLoadedToRuntime сам скроет лоадер.)
          if (contentLoaded) {
            try {
              if (typeof window.startGame === 'function') {
                window.startGame();
              }
            } catch (eStart) {
            }
          }
        }
      } catch (eAuto) {
        console.error('[DM:open] ошибка автозапуска диктанта:', eAuto);
      } finally {
        try {
          clearDictationCountdownTimer();
          hideDictationCountdown();
        } catch (eCd) {
        }
      }

      // Legacy dictation runtime (script_dictation.js) intentionally not used here.

      try {
        const topSettings = document.getElementById('openDictationSettingsBtn');
        if (topSettings && topSettings.dataset.boundDictationModal !== '1') {
          topSettings.dataset.boundDictationModal = '1';
          topSettings.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openAudioSettingsModal('topbar-gear');
          });
        }
      } catch (e) {
      }

      // Some dictation UI bits are usually set in inline script in dictation.html.
      // We replicate the minimal critical part: create ProgressPanel if needed.
      try {
        if (typeof ProgressPanel !== 'undefined' && typeof UserActivityHistory !== 'undefined') {
          try {
            if (!window.activityHistory) {
              window.activityHistory = new UserActivityHistory('/user/api');
            }
          } catch (e0) {
          }

          const history = window.activityHistory;
          window.progressPanel = new ProgressPanel(history, { saveInterval: 5 });
          const inlineContainer = document.getElementById('progressPanelContainer');
          const modalContainer = document.getElementById('progressPanelModalContainer');
          if (inlineContainer) {
            window.progressPanel.render(inlineContainer, 'inline');
          }
          if (modalContainer) {
            window.progressPanel.render(modalContainer, 'modal');
          }

          // Восстанавливаем накопленное время диктанта из сессии в ProgressPanel
          try {
            const session = window.__dictationModalActiveSession;
            if (session && window.progressPanel) {
              const accMs = Number(session.timer && session.timer.accumulatedMs) || 0;
              
              if (accMs > 0) {
                window.progressPanel.timerState.dictationAccumulatedMs = accMs;
                window.progressPanel.updateTimer();
              }
            }
          } catch (eAcc) {
          }

          // Единый источник времени: сумма времени по предложениям (time_count).
          // Табло, Telegram-отчёт и lead_time теперь считаются из одного места.
          try {
            if (window.progressPanel && typeof window.progressPanel.setTimeProvider === 'function') {
              window.progressPanel.setTimeProvider(() => _getLiveDictationTimeMs(window.__dictationModalActiveSession));
            }
          } catch (eProv) {
          }

          // Обновляем панель прогресса данными из сессии (т.к. при создании
          // ProgressPanel данные могли быть ещё не готовы)
          try {
            const session = window.__dictationModalActiveSession;
            if (session) {
              updateTaskProgressFromSession(session);
            }
          } catch (eTask) {
          }
        }
      } catch (e) {
      }

      renderLucide(modal);
    } finally {
      dictationModalState.opening = false;
    }
  }

  async function close(clearSession = false) {
    const modal = getModal();
    if (!modal) return;

    // Гасим обратный отсчёт, если он вдруг ещё идёт
    try {
      clearDictationCountdownTimer();
      hideDictationCountdown();
    } catch (eCd) {
    }

    // Останавливаем проигрывание аудио диктанта при закрытии модалки,
    // чтобы незакрытое до конца предложение не продолжало звучать в фоне.
    try {
      stopAllAudios();
    } catch (eStopAudio) {
    }

    // Если диктант завершён (session.completed === true), всегда очищаем сессию
    let wasCompleted = false;
    let completedDictationId = null;
    try {
      const session = window.__dictationModalActiveSession;
      if (session && session.completed === true) {
        wasCompleted = true;
        completedDictationId = getCurrentDictationIdForDb();
        clearSession = true;
      }
    } catch (eCheck) {
    }

    try {
      modal.style.display = 'none';
    } catch (e) {
    }

    try {
      dictationModalState._pauseDisabled = false;
    } catch (e0) {
    }
    try {
      modal.classList.remove('show');
    } catch (e) {
    }

    // Освобождаем blob-URL последней записи пользователя при закрытии модалки.
    try {
      clearUserAudioBlob();
    } catch (eBlob) {
    }

    try {
      const p = getProgressPanelInstance();
      if (p && typeof p.stopTimer === 'function') {
        p.stopTimer();
      } else if (p && typeof p.pauseTimer === 'function') {
        p.pauseTimer();
      }
    } catch (e00) {
    }
    try {
      window.progressPanel = null;
    } catch (e01) {
    }

    try {
      clearAllRecordingTimers();
    } catch (e0) {
    }
    if (clearSession) {
      // При выходе из завершённого диктанта удаляем сессию из store и из IDB,
      // чтобы при повторном открытии не подхватывалась старая сессия
      try {
        const session = window.__dictationModalActiveSession;
        if (session) {
          const store = getRuntimeStore();
          if (store) {
            const dictationId = session.dictationId;
            const langTr = session.content ? session.content.langTr : '';
            const exerciseId = session.exerciseId;
            const subsetSignature = session.subsetSignature;
            store.removeSession({ dictationId, langTr, exerciseId, subsetSignature });
            await store.removeSessionFromIdb({ dictationId, langTr, exerciseId, subsetSignature });
          }
        }
      } catch (e) {
      }
      try {
        window.__dictationModalActiveSession = null;
      } catch (e) {
      }
    } else {
      // Останавливаем таймер сессии перед сохранением, чтобы в IDB не уехало
      // running=true со старым startedAtMs (иначе после восстановления время
      // «раздуется» до дней/часов).
      try {
        const session = window.__dictationModalActiveSession;
        
        if (session && typeof session.stopTimer === 'function') {
          session.stopTimer();
        }
        
      } catch (eStop) {
      }

      // Сохраняем время текущего предложения в сессию перед закрытием
      try {
        const session = window.__dictationModalActiveSession;
        if (session) {
          _saveSentenceTime(session);
        }
      } catch (eTime) {
      }

      // Сохраняем сессию в IndexedDB перед закрытием (если не чистим)
      try {
        const store = getRuntimeStore();
        if (store && typeof store.persistToIdb === 'function') {
          await store.persistToIdb();
        }
      } catch (e2) {
      }
    }

    dictationModalState.isOpen = false;

    // Если закрыли завершённый диктант — уведомляем рабочий стол, чтобы
    // карточка обновила количество проходов (медальку в левом верхнем углу).
    // Если завершение было полным диктантом, повторно передаём уже известный
    // count (мгновенно, без сети); иначе точечно перезапросим с сервера.
    if (wasCompleted) {
      try {
        const fullInfo = dictationModalState._lastFullCompletion || null;
        const isFull = !!(fullInfo && fullInfo.dictationId === completedDictationId);
        document.dispatchEvent(new CustomEvent('dictation-completed', {
          detail: {
            dictationId: completedDictationId,
            isFull: isFull,
            count: isFull ? (fullInfo ? fullInfo.count : null) : null,
          },
        }));
      } catch (eCompleted) {
      }
    }
  }

  function patchDictationCardOpenHandler() {
    if (document.body.dataset.dictationModalCardPatch === '1') return;
    document.body.dataset.dictationModalCardPatch = '1';

    document.addEventListener('click', (e) => {
      try {
        // Не перехватываем клики по виджету рейтинга диктанта (звезда + попап).
        if (e.target && e.target.closest && e.target.closest('.card-rating-badge, .card-rating-popup')) {
          return;
        }

        const thumb = e.target && e.target.closest ? e.target.closest('.short-thumb[data-href]') : null;
        if (!thumb) return;

        // Only for desk cards for now
        const card = thumb.closest('.desk-card');
        if (!card) return;

        const href = thumb.getAttribute('data-href');
        if (!href) return;

        

        e.preventDefault();
        e.stopPropagation();

        // Закрываем все выпадающие меню карточки (launch-menu и card-actions-menu)
        try {
          card.querySelectorAll('.dictation-kart-launch-menu, .short-card-actions-menu').forEach((m) => {
            m.classList.remove('show');
            m.style.display = 'none';
          });
          card.classList.remove('short-card--menu-open');
        } catch (e3) {
        }

        // Если есть launch modal — используем её для выбора упражнения
        const dictationId = Number(card.getAttribute('data-dictation-id'));
        const title = card.querySelector('.short-title');
        const dictationTitle = title ? String(title.textContent || '').trim() : '';
        if (Number.isFinite(dictationId) && dictationId > 0 && typeof window.openDictationLaunch === 'function') {
          
          window.openDictationLaunch(dictationId, href, card, dictationTitle);
        } else {
          
          open(href, { cardEl: card });
        }
      } catch (e2) {
        console.error('[DM:patchCardClick] error:', e2);
      }
    }, true);

    document.addEventListener('keydown', (e) => {
      try {
        const el = document.activeElement;
        if (!el) return;
        // Не перехватываем клавиатурные события от кнопок виджета рейтинга.
        if (el.closest && el.closest('.card-rating-badge, .card-rating-popup')) return;
        if (e && (e.key === 'Enter' || e.key === ' ')) {
          const thumb = el.closest ? el.closest('.short-thumb[data-href]') : null;
          if (!thumb) return;
          const card = thumb.closest('.desk-card');
          if (!card) return;
          const href = thumb.getAttribute('data-href');
          if (!href) return;
          e.preventDefault();
          e.stopPropagation();

          // Если есть launch modal — используем её для выбора упражнения
          const dictationId = Number(card.getAttribute('data-dictation-id'));
          const title = card.querySelector('.short-title');
          const dictationTitle = title ? String(title.textContent || '').trim() : '';
          if (Number.isFinite(dictationId) && dictationId > 0 && typeof window.openDictationLaunch === 'function') {
            window.openDictationLaunch(dictationId, href, card, dictationTitle);
          } else {
            open(href, { cardEl: card });
          }
        }
      } catch (e2) {
        console.error('[DM:patchCardClick] ОШИБКА в обработчике:', e2);
      }
    }, true);
  }

  function bindDictationVolumeControl() {
    try {
      const btn = document.getElementById('dictationVolumeBtn');
      const slider = document.getElementById('dictationVolumeSlider');
      const dropdown = document.getElementById('dictationVolumeDropdown');
      const valueLabel = document.getElementById('dictationVolumeValue');
      if (!btn || !slider || !dropdown) return;

      if (btn.dataset.boundDictationModal !== '1') {
        btn.dataset.boundDictationModal = '1';
        btn.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          const isOpen = dropdown.style.display !== 'none';
          dropdown.style.display = isOpen ? 'none' : 'flex';
        });

        // Закрытие по клику вне контрола громкости
        document.addEventListener('click', (e) => {
          try {
            if (!btn || !dropdown) return;
            if (dropdown.style.display === 'none') return;
            if (btn.contains(e.target) || dropdown.contains(e.target)) return;
            dropdown.style.display = 'none';
          } catch (e0) {
          }
        });
      }

      if (slider.dataset.boundDictationModal !== '1') {
        slider.dataset.boundDictationModal = '1';
        // Инициализируем слайдер текущей громкостью AudioManager
        try {
          const current = window.AudioManager && typeof window.AudioManager.getVolume === 'function'
            ? window.AudioManager.getVolume()
            : 1;
          slider.value = String(Math.round(current * 100));
          if (valueLabel) valueLabel.textContent = slider.value + '%';
        } catch (e0) {
        }

        slider.addEventListener('input', () => {
          try {
            const vol = parseInt(slider.value, 10) / 100;
            if (window.AudioManager && typeof window.AudioManager.setVolume === 'function') {
              window.AudioManager.setVolume(vol);
            }
            if (valueLabel) valueLabel.textContent = slider.value + '%';
          } catch (e0) {
          }
        });
      }
    } catch (e) {
    }
  }

  function init() {
    patchDictationCardOpenHandler();
    preloadUiSounds();
    bindHeaderButtons();
    bindOverlayClose();
    bindAudioSettingsModalControls();
    setupCompletionModalHandlers();
    bindDictationModalHotkeys();
    bindInactivityWatchers();
    bindUserInputScriptGuards();
    bindEnterToCheck();
    bindCheckButtonAsRepeat();
    bindNextButton();
    bindUserAudioButtons();
    bindDictationVolumeControl();
    updateUserAudioButtonsFromState();

    // После завершения диктанта сервер обрабатывает полное завершение
    // (process_full_completion) чуть позже outbox-флеша — обновляем кубики
    // кривой забывания в табло с небольшой задержкой.
    try {
      if (!window.__dictationModalMemoryCurveBound) {
        window.__dictationModalMemoryCurveBound = true;
        document.addEventListener('dictation-completed', () => {
          setTimeout(() => {
            try { loadModalMemoryCurve(); } catch (e) {}
          }, 600);
        });
      }
    } catch (e) {
    }
  }

  try {
    if (typeof window.showCompletionModal !== 'function') {
      window.showCompletionModal = showCompletionModal;
    }
  } catch (e) {
  }

  window.DictationModal = { open, close, init };

  try {
    document.addEventListener('DOMContentLoaded', () => init());
  } catch (e) {
  }

