(function () {
  if (typeof window === 'undefined') return;

  class DictationSpeechRecognitionPanel {
    constructor(options = {}) {
      this.options = options || {};
      this._rec = null;
      this._bound = false;
      this._expectedText = '';
      this._isProcessing = false;
      this._isAudioComplete = false;
      this._language = 'en-US';
      this._mode = 'online';
      this._numberTableLoaded = false;

      this.MIN_MATCH_PERCENT = Number.isFinite(Number(options.minMatchPercent))
        ? Number(options.minMatchPercent)
        : 80;

      this._viz = {
        ac: null,
        analyser: null,
        source: null,
        raf: null,
        active: false,
        stream: null,
      };

      // Анимация «точечки над палочкой», показываемая во время обработки
      // распознавания (после остановки записи, пока идёт Whisper/сервер).
      this._processingAnimationEl = null;

      this.els = {
        recordButton: options.recordButton || null,
        recordingIndicator: options.recordingIndicator || null,
        countPercent: options.countPercent || null,
        audioVisualizer: options.audioVisualizer || null,
        userAudioAnswer: options.userAudioAnswer || null,
        recognitionModeIcon: options.recognitionModeIcon || null,
        whisperModelReadyBadge: options.whisperModelReadyBadge || null,
      };

      this._refreshElsFromDom();
      this.bind();
    }

    /**
     * Загружает таблицу чисел для текущего языка (если ещё не загружена).
     * Нужна для _normalizeForASR, чтобы заменять слова-числа на <num>.
     */
    async _ensureNumberTable() {
      if (this._numberTableLoaded) return;
      try {
        const mgr = window.__numberTableManager;
        if (!mgr) {
          if (window.NumberTableManager) {
            window.__numberTableManager = new window.NumberTableManager();
          }
        }
        const manager = window.__numberTableManager;
        if (manager) {
          const langCode = this._getLangCodeForTable();
          await manager.ensureLanguage(langCode);
          this._numberTableLoaded = true;
        }
      } catch (e) {
        // Таблица не загрузилась — не критично
      }
    }

    /**
     * Возвращает базовый код языка для загрузки таблицы чисел.
     */
    _getLangCodeForTable() {
      return String(this._language || '').split('-')[0].toLowerCase() || 'en';
    }

    _refreshElsFromDom() {
      const byId = (id) => {
        try {
          return document.getElementById(id);
        } catch (e) {
          return null;
        }
      };

      this.els.recordButton = this.els.recordButton || byId('recordButton');
      this.els.recordingIndicator = this.els.recordingIndicator || byId('recordingIndicator');
      this.els.countPercent = this.els.countPercent || byId('count_percent');
      this.els.audioVisualizer = this.els.audioVisualizer || byId('audioVisualizer');
      this.els.userAudioAnswer = this.els.userAudioAnswer || byId('userAudioAnswer');
      this.els.recognitionModeIcon = this.els.recognitionModeIcon || byId('recognitionModeIcon');
      this.els.whisperModelReadyBadge = this.els.whisperModelReadyBadge || byId('whisperModelReadyBadge');
    }

    setExpectedText(text) {
      this._expectedText = String(text || '');
      this._isAudioComplete = false;
      // При установке нового текста пытаемся загрузить таблицу чисел для языка
      this._ensureNumberTable().catch(() => {});
      try {
        this._setRecordButtonCompleted(false);
      } catch (e0) {
      }
      try {
        if (this.els.countPercent) this.els.countPercent.textContent = '0';
      } catch (e) {
      }
      try {
        if (this.els.userAudioAnswer) this.els.userAudioAnswer.textContent = '';
      } catch (e) {
      }
    }

    setLanguage(langCode) {
      const lc = String(langCode || '').trim() || 'en-US';
      this._language = lc;
      if (this._rec && this._rec.state) {
        this._rec.state.language = lc;
      }
    }

    setMode(mode) {
      const m = String(mode || '').trim() || 'online';
      this._mode = m;
      if (this._rec && this._rec.state) {
        this._rec.state.mode = m;
      }
      this._updateRecognitionModeIcon(m);
    }

    setEnabled(enabled) {
      try {
        const rb = this.els.recordButton;
        if (!rb) return;
        const dis = !enabled || !!this._isAudioComplete;
        rb.disabled = dis;
        rb.classList.toggle('disabled', dis);
        if (!dis && !this._isAudioComplete) {
          // Кнопка активна, но аудио ещё не выполнено — показываем зачёркнутый микрофон
          this._setRecordButtonIcon('mic-off');
        }
      } catch (e) {
      }
    }

    bind() {
      if (this._bound) return;
      this._bound = true;

      const rb = this.els.recordButton;
      if (rb && rb.dataset.boundDictationSpeechPanel !== '1') {
        rb.dataset.boundDictationSpeechPanel = '1';
        rb.addEventListener('click', (e) => {
          try {
            e.preventDefault();
            e.stopPropagation();
          } catch (e0) {
          }
          try {
            if (rb.disabled) return;
          } catch (e1) {
          }
          this.toggleRecording().catch(() => { });
        });
      }

      this._updateRecordingIndicator(false);
    }

    _ensureRecognizer() {
      if (this._rec) return this._rec;
      if (!window.UnifiedSpeechRecognition) {
        throw new Error('UnifiedSpeechRecognition_not_loaded');
      }

      this._rec = new window.UnifiedSpeechRecognition({
        language: this._language,
        mode: this._mode,
        transcriptContainer: this.els.userAudioAnswer,
      });

      this._rec.callbacks.onRecordingStart = () => {
        this._updateRecordingIndicator(true);
        this._setRecordButtonRecording(true);
        this._setRecordButtonIcon('pause');
        this._setPercent(0);
        try {
          if (this.els.userAudioAnswer) this.els.userAudioAnswer.textContent = '';
        } catch (e) {
        }

        try {
          if (this._rec && this._rec._mediaStream) {
            this._startVisualizer(this._rec._mediaStream);
          }
        } catch (e) {
        }

        // Внешний колбэк — уведомляем владельца панели о старте записи
        try {
          if (typeof this.options.onRecordingStart === 'function') {
            this.options.onRecordingStart();
          }
        } catch (e) {
        }
      };

      this._rec.callbacks.onRecordingStop = () => {
        this._updateRecordingIndicator(false);
        this._setRecordButtonRecording(false);
        if (!this._isAudioComplete) {
          // Аудио не выполнено — показываем зачёркнутый микрофон
          this._setRecordButtonIcon('mic-off');
        }
        this._stopVisualizer();
      };

      this._rec.callbacks.onTranscript = (text) => {
        try {
          try {
            if (this.els.userAudioAnswer) {
              this.els.userAudioAnswer.textContent = text;
            }
          } catch (e) {
          }
          const pct = this._computeMatchPercentASR(this._expectedText, text);
          this._setPercent(pct);
        } catch (e) {
        }
      };


      this._rec.callbacks.onFinalTranscript = (text) => {
        try {
          try {
            if (this.els.userAudioAnswer) {
              this.els.userAudioAnswer.textContent = text;
            }
          } catch (e) {
          }
          const pct = this._computeMatchPercentASR(this._expectedText, text);
          this._setPercent(pct);
        } catch (e) {
        }
      };

      this._rec.callbacks.onPercentUpdate = (percent) => {
        this._setPercent(percent);
      };

      this._rec.callbacks.onError = (error) => {
        try {
          if (this.els.userAudioAnswer) this.els.userAudioAnswer.textContent = String(error && error.message ? error.message : error);
        } catch (e) {
        }
        this._updateRecordingIndicator(false);
        this._setRecordButtonRecording(false);
        this._stopVisualizer();
        this._hideProcessingAnimation();
        this._setRecordButtonProcessing(false);
      };

      // Пока идёт серверная/оффлайн расшифровка (Whisper), показываем
      // «точечки над палочкой» и делаем кнопку записи серой и недоступной.
      this._rec.callbacks.onProcessingStart = () => {
        this._showProcessingAnimation();
        this._setRecordButtonProcessing(true);
      };

      this._rec.callbacks.onProcessingEnd = () => {
        this._hideProcessingAnimation();
        this._setRecordButtonProcessing(false);
      };

      return this._rec;
    }

    async toggleRecording() {
     if (this._isProcessing) return;

      const rec = this._ensureRecognizer();
      if (rec && rec.state && rec.state.isRecording) {
        await this.stopRecording('manual');
      } else {
        await this.startRecording();
      }
    }

    async startRecording() {
      if (this._isProcessing) return;
      const rec = this._ensureRecognizer();
      await rec.startRecording();
    }

    async stopRecording(cause = 'manual') {
      if (this._isProcessing) return;
      const rec = this._ensureRecognizer();
      if (!rec) return;

      this._isProcessing = true;
      try {
        const result = await rec.stopRecording(cause);
        let text = String(result && result.text ? result.text : '').trim();
        try {
          if (this.els.userAudioAnswer) {
            this.els.userAudioAnswer.textContent = text;
          }
        } catch (e) {
        }
        const percent = this._computeMatchPercentASR(this._expectedText, text);
        this._setPercent(percent);

        const ok = percent >= this.MIN_MATCH_PERCENT;
        try {
          if (typeof this.options.onRecognitionComplete === 'function') {
            await this.options.onRecognitionComplete({
              ok,
              percent,
              transcript: text,
              audioBlob: result ? result.audioBlob : null,
              mode: result ? result.mode : null,
              cause: result ? result.cause : cause,
            });
          }
        } catch (e) {
        }

        try {
          this._setRecordButtonCompleted(!!ok);
        } catch (e2) {
        }
      } finally {
        this._isProcessing = false;
      }
    }

    _setRecordButtonIcon(name) {
      try {
        const rb = this.els.recordButton;
        if (!rb) return;
        const iconName = String(name || '').trim();
        if (!iconName) return;
        rb.dataset.icon = iconName;

        const wrap = rb.querySelector('#recordStateIcon') || rb;
        try {
          wrap.innerHTML = `<i data-lucide="${iconName}"></i>`;
        } catch (e0) {
          // ignore
        }

        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons({ root: wrap });
        }
      } catch (e) {
      }
    }

    _setRecordButtonCompleted(isCompleted) {
      try {
        this._isAudioComplete = !!isCompleted;
      } catch (e0) {
      }
      try {
        const rb = this.els.recordButton;
        if (!rb) return;
        if (isCompleted) {
          // Аудио выполнено — показываем обычный микрофон (кнопка неактивна)
          rb.disabled = true;
          rb.classList.add('disabled');
          this._setRecordButtonIcon('mic');
        } else {
          // Аудио не выполнено — показываем зачёркнутый микрофон (можно попробовать снова)
          rb.disabled = false;
          rb.classList.remove('disabled');
          this._setRecordButtonIcon('mic-off');
        }
      } catch (e) {
      }
    }

    _setPercent(percent) {
      try {
        const el = this.els.countPercent;
        if (!el) return;
        const n = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
        el.textContent = String(n);
      } catch (e) {
      }
    }

    _updateRecordingIndicator(state) {
      const indicator = this.els.recordingIndicator;
      if (!indicator) return;

      try {
        indicator.style.display = '';
        indicator.style.visibility = state ? 'visible' : 'hidden';
        indicator.style.opacity = state ? '1' : '0';
        indicator.classList.toggle('recording', !!state);
      } catch (e) {
      }
    }

    _setRecordButtonRecording(isRecording) {
      try {
        const rb = this.els.recordButton;
        if (!rb) return;
        rb.classList.toggle('recording', !!isRecording);
      } catch (e) {
      }
    }

    /**
     * Делает кнопку записи серой и недоступной на время обработки распознавания,
     * а после — возвращает ей фиолетовый цвет и доступность (если аудио ещё не выполнено).
     */
    _setRecordButtonProcessing(isProcessing) {
      try {
        const rb = this.els.recordButton;
        if (!rb) return;
        rb.classList.toggle('processing', !!isProcessing);
        if (isProcessing) {
          rb.disabled = true;
        } else {
          if (!this._isAudioComplete) {
            rb.disabled = false;
            rb.classList.remove('disabled');
            this._setRecordButtonIcon('mic-off');
          } else {
            rb.disabled = true;
            rb.classList.add('disabled');
            this._setRecordButtonIcon('mic');
          }
        }
      } catch (e) {
      }
    }

    /**
     * Показывает лёгкую анимацию «фиолетовые точечки прыгают над палочкой»,
     * сигнализирующую о том, что идёт обработка распознавания.
     */
    _showProcessingAnimation() {
      try {
        const container = this.els.userAudioAnswer;
        if (!container) return;
        this._hideProcessingAnimation();
        const wrap = document.createElement('div');
        wrap.className = 'whisper-processing-animation';
        wrap.innerHTML = '' +
          '<div class="dots-animation">' +
            '<span style="--i:0"></span>' +
            '<span style="--i:1"></span>' +
            '<span style="--i:2"></span>' +
          '</div>' +
          '<div class="progress-container"><div class="progress-bar"></div></div>';
        container.appendChild(wrap);
        this._processingAnimationEl = wrap;
      } catch (e) {
      }
    }

    _hideProcessingAnimation() {
      try {
        if (this._processingAnimationEl && this._processingAnimationEl.parentNode) {
          this._processingAnimationEl.parentNode.removeChild(this._processingAnimationEl);
        }
      } catch (e) {
      }
      this._processingAnimationEl = null;
    }

    _updateRecognitionModeIcon(mode) {
      try {
        const wrap = this.els.recognitionModeIcon;
        if (!wrap) return;
        const m = String(mode || 'route');
        // Определяем иконку по режиму
        let iconName = 'route';
        if (m === 'server') {
          iconName = 'server';
        } else if (m === 'tinyasr-server') {
          iconName = 'bot';
        } else if (m === 'route-off|tinyasr' || m.startsWith('route-off|tinyasr|')) {
          iconName = 'cpu';
        } else if (m.startsWith('route-off')) {
          // Определяем размер модели. Приоритет: значение из самого режима
          // (например 'route-off|tiny'), затем localStorage.
          try {
            const fromMode = m.includes('|') ? m.split('|')[1] : '';
            let size = fromMode;
            if (!size) {
              const lsVal = localStorage.getItem('dictafan_speech_rec_mode') || '';
              if (lsVal.includes('|tiny')) size = 'tiny';
              else if (lsVal.includes('|base')) size = 'base';
              else if (lsVal.includes('|small')) size = 'small';
            }
            if (size === 'base') iconName = 'house';
            else if (size === 'small') iconName = 'house-plus';
            else iconName = 'house-heart'; // tiny (fallback)
          } catch (e) {
            iconName = 'house-heart';
          }
        }
        wrap.innerHTML = `<i data-lucide="${iconName}"></i>`;
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons();
        }
      } catch (e) {
      }
    }

    _startVisualizer(stream) {
      try {
        const canvas = this.els.audioVisualizer;
        if (!canvas || !stream) return;

        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;

        if (this._viz.ac && this._viz.ac.state !== 'closed') {
          try {
            this._viz.ac.close();
          } catch (e) {
          }
        }

        this._viz.ac = new AC();
        this._viz.analyser = this._viz.ac.createAnalyser();
        this._viz.analyser.fftSize = 256;
        this._viz.source = this._viz.ac.createMediaStreamSource(stream);
        this._viz.source.connect(this._viz.analyser);
        this._viz.active = true;

        const ctx = canvas.getContext('2d');
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        canvas.width = Math.max(1, Math.floor(rect.width * dpr));
        canvas.height = Math.max(1, Math.floor(rect.height * dpr));
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const bufferLength = this._viz.analyser.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);

        let barColor = '#8BBFFF';
        try {
          const cssVar = getComputedStyle(document.documentElement).getPropertyValue('--color-button-text-purple');
          const v = String(cssVar || '').trim();
          if (v) barColor = v;
        } catch (e0) {
        }

        const draw = () => {
          if (!this._viz.active) return;
          this._viz.raf = requestAnimationFrame(draw);

          this._viz.analyser.getByteFrequencyData(dataArray);

          const w = canvas.width / dpr;
          const h = canvas.height / dpr;
          ctx.clearRect(0, 0, w, h);

          const barWidth = Math.max((w / bufferLength) * 1.6, 2);
          ctx.fillStyle = barColor;

          let x = 0;
          for (let i = 0; i < bufferLength; i++) {
            const v = dataArray[i] / 255;
            const barHeight = v * (h - 4);
            ctx.fillRect(x, h - barHeight, barWidth, barHeight);
            x += barWidth + 1;
          }
        };

        draw();
      } catch (e) {
      }
    }

    _stopVisualizer() {
      try {
        this._viz.active = false;
        if (this._viz.raf) cancelAnimationFrame(this._viz.raf);
        this._viz.raf = null;
      } catch (e) {
      }
      try {
        if (this._viz.source) this._viz.source.disconnect();
      } catch (e) {
      }
      try {
        if (this._viz.ac && this._viz.ac.state !== 'closed') {
          this._viz.ac.close().catch(() => { });
        }
      } catch (e) {
      }
      this._viz.ac = null;
      this._viz.analyser = null;
      this._viz.source = null;
    }

    /**
     * Нормализует текст для сравнения ASR.
     * Заменяет и цифры, и слова-числа на <num>, чтобы "ten" ≡ "10".
     * Обрабатывает форматы времени HH:MM и HH.MM, удаляет o'clock,
     * извлекает числовые основы из слов с аффиксами (например, "sekizde" → "sekiz").
     * Удаляет пунктуацию и лишние пробелы.
     */
    _normalizeForASR(text) {
      let s = String(text || '').toLowerCase().trim();
      if (!s) return '';

      // 0.0 Латинская диакритика: fiancées → fiancees, café → cafe и т.п.
      //     (чтобы ASR-текст без ударений совпадал с оригиналом с ударениями).
      s = this._stripLatinDiacritics(s);

      // 0. Арабский: убираем огласовки (харакаты/ташкель) и приводим
      //    варианты алифа (آ أ إ ٱ) к обычной "ا", чтобы ASR-текст без
      //    огласовок ("محمدا") совпадал с оригиналом с огласовками ("مُحَمَّدًا").
      s = s.replace(/[\u064B-\u065F\u0670\u0671\u06D6-\u06ED]/g, '');
      s = s.replace(/[\u0622\u0623\u0625\u0671]/g, 'ا');

      // 1. Удаляем o'clock (и варианты с апострофом)
      s = s.replace(/\bo'?\s*clock\b/g, '');

      // 2. Заменяем форматы времени HH:MM и HH.MM на <num>
      //    Сначала HH:MM (с двоеточием), потом HH.MM (с точкой)
      s = s.replace(/\b\d{1,2}:\d{2}\b/g, '<num>');
      s = s.replace(/\b\d{1,2}\.\d{2}\b/g, '<num>');

      // 3. Заменяем слова-числа на <num> (через NumberTableManager)
      //    Также проверяем слова с возможными аффиксами (например, "sekizde" — турецкий падеж)
      try {
        const mgr = window.__numberTableManager;
        if (mgr && this._numberTableLoaded) {
          const langCode = this._getLangCodeForTable();
          const words = s.split(/\s+/);
          s = words.map((w) => {
            // Очищаем от пунктуации для проверки
            const cleaned = w.replace(/[^a-zA-Zа-яА-ЯёЁ0-9\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF\u0750-\u077F\u0080-\u00FF']/g, '');
            if (!cleaned) return w;

            // Прямая проверка: является ли слово числом
            if (mgr.isNumberWord(cleaned, langCode)) {
              return '<num>';
            }

            // Проверка на числовую основу с аффиксами:
            // Для языков с агглютинативными аффиксами (турецкий, и т.д.)
            // Пробуем отсекать суффиксы и проверять основу
            const numberWordsSet = mgr.getNumberWordsSet(langCode);
            if (numberWordsSet && numberWordsSet.size > 0) {
              // Пробуем найти основу слова в наборе числовых слов
              for (const numWord of numberWordsSet) {
                if (cleaned.startsWith(numWord) && cleaned.length > numWord.length) {
                  // Слово начинается с числового слова и имеет дополнительные символы (аффикс)
                  return '<num>';
                }
              }
            }

            return w;
          }).join(' ');
        }
      } catch (e) {
        // fallback
      }

      // 4. Заменяем последовательности цифр на <num>
      s = s.replace(/\d+/g, '<num>');

      // 5. Удаляем пунктуацию, лишние пробелы
      s = s.replace(/[\u2013\u2014\u2212\-]/g, ' ');
      s = s.replace(/[.,!?:;\"«»()'`\u2018\u2019]/g, '');
      s = s.replace(/\s+/g, '');
      return s;
    }

    /**
     * Убирает латинские буквы с диакритикой (ударениями) — é → e, à → a и т.п.
     * Кириллицу и арабский не трогает: комбинирующие знаки убираются только
     * после латинской буквы ([A-Za-z]).
     */
    _stripLatinDiacritics(text) {
      let s = String(text || '');
      // Готовые (precomposed) буквы: é → e, ñ → n и т.п.
      s = s.normalize('NFD');
      // Комбинирующие знаки (U+0300–U+036F) после латинской буквы.
      s = s.replace(/([A-Za-z])[\u0300-\u036F]+/g, '$1');
      return s;
    }

    _computeMatchPercentASR(originalText, spokenText) {
      const a = this._normalizeForASR(originalText);
      const b = this._normalizeForASR(spokenText);
      if (!a && !b) return 100;
      if (!a || !b) return 0;

      const la = a.length;
      const lb = b.length;
      const dp = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
      for (let i = 1; i <= la; i++) {
        for (let j = 1; j <= lb; j++) {
          dp[i][j] = (a[i - 1] === b[j - 1])
            ? dp[i - 1][j - 1] + 1
            : Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
      const lcs = dp[la][lb];

      let maxSuffixMatch = 0;
      for (let i = Math.min(la, lb); i >= 1; i--) {
        const aSuffix = a.slice(-i);
        const bSuffix = b.slice(-i);
        if (aSuffix === bSuffix) {
          maxSuffixMatch = i;
          break;
        }
      }

      if (maxSuffixMatch > la * 0.5) {
        const suffixPercent = Math.round((2 * maxSuffixMatch) / (la + maxSuffixMatch) * 100);
        const lcsPercent = Math.round((2 * lcs) / (la + lb) * 100);
        return Math.max(suffixPercent, lcsPercent);
      }

      return Math.round((2 * lcs) / (la + lb) * 100);
    }
  }

  window.DictationSpeechRecognitionPanel = DictationSpeechRecognitionPanel;
})();
