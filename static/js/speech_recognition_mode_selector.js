/**
 * SpeechRecognitionModeSelector — общий радио-блок выбора режима распознавания речи.
 *
 * Используется и в профиле пользователя, и в настройках диктанта.
 * Данные режима хранятся ТОЛЬКО в localStorage (кеш устройства), не на сервере.
 *
 * Режимы:
 *   - route          → Google/WebSpeech (интернет)
 *   - server         → Whisper Tiny на сервере (интернет)
 *   - route-off|tiny → Whisper Tiny на устройстве (локальная модель ~75 МБ)
 *
 * Устройственный режим:
 *   - модель загружена на устройство → строка доступна;
 *   - идёт загрузка модели             → строка доступна + показывается спиннер;
 *   - модель НЕ загружена              → строка недоступна (серая/disabled).
 */
(function () {
  'use strict';

  var LS_KEY = 'dictafan_speech_rec_mode';
  var DEVICE_MODEL_KEY = 'whisper:Xenova/whisper-tiny';
  var DEVICE_MODE_VALUE = 'route-off|tiny';
  var DOWNLOAD_CHANGE_EVENT = 'dictafan:whisper-download-change';
  // Локальный TinyASR (Telegram на устройстве, WASM). Пакет разрешается по приоритету
  // внутри TinyAsrModelManager.transcribe(), поэтому значение режима без <package>.
  var TINYASR_LOCAL_MODE_VALUE = 'route-off|tinyasr';
  var TINYASR_DOWNLOAD_CHANGE_EVENT = 'dictafan:tinyasr-download-change';

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&')
      .replace(/</g, '<')
      .replace(/>/g, '>')
      .replace(/"/g, '"')
      .replace(/'/g, '\u0027');
  }

  function SpeechRecognitionModeSelector(options) {
    options = options || {};
    this.container = options.container || null;
    this.radioName = options.radioName || 'speechRecMode';
    this.onChange = typeof options.onChange === 'function' ? options.onChange : null;
    // При false класс не пишет в localStorage при клике (диктант пишет при сохранении).
    this.autoPersist = options.autoPersist !== false;
    // Язык диктанта (код DictaFan, напр. 'en', 'no'). Нужен для проверки доступности
    // TinyASR-режимов. Либо функция-провайдер getLanguage(), либо фиксированное значение.
    if (typeof options.getLanguage === 'function') {
      this._getLanguage = options.getLanguage;
    } else if (options.language) {
      var fixedLang = String(options.language);
      this._getLanguage = function () { return fixedLang; };
    } else {
      this._getLanguage = null;
    }
    this._bound = false;

    if (!this.container) return;
    this._render();
    this._bind();
    this._subscribeTinyAsrRegistry();
    this.refresh();
  }

  SpeechRecognitionModeSelector.prototype._t = function (key, fallback) {
    try {
      if (window.I18n && typeof window.I18n.t === 'function') {
        var v = window.I18n.t(key);
        if (v && v !== key) return v;
      }
    } catch (e) {}
    return fallback;
  };

  SpeechRecognitionModeSelector.prototype.readMode = function () {
    try {
      var v = localStorage.getItem(LS_KEY);
      if (v) return String(v);
    } catch (e) {}
    return 'route';
  };

  SpeechRecognitionModeSelector.prototype.writeMode = function (mode) {
    try {
      localStorage.setItem(LS_KEY, String(mode || 'route'));
    } catch (e) {}
  };

  SpeechRecognitionModeSelector.prototype._isOnline = function () {
    try {
      return !(typeof navigator !== 'undefined' && navigator && navigator.onLine === false);
    } catch (e) {}
    return true;
  };

  // TinyASR server-режим выключен глобально (env TINYASR_SERVER_ENABLED=0)?
  SpeechRecognitionModeSelector.prototype._isTinyAsrServerEnabled = function () {
    try {
      if (window.__DICTAFAN_TINYASR_SERVER_ENABLED === false) return false;
    } catch (e) {}
    return true;
  };

  // Поддерживает ли TinyASR язык текущего диктанта.
  // Возвращает true (показывать), false (скрывать); при неизвестном языке/реестре — true.
  SpeechRecognitionModeSelector.prototype._isTinyAsrLangSupported = function () {
    var lang = this._getLanguage ? this._getLanguage() : null;
    if (!lang) return true;
    try {
      if (window.TinyAsrPackages && typeof window.TinyAsrPackages.isSupportedSync === 'function') {
        var res = window.TinyAsrPackages.isSupportedSync(lang);
        if (res === true) return true;
        if (res === false) return false;
        // null — реестр ещё загружается: показываем оптимистично.
      }
    } catch (e) {}
    return true;
  };

  // Перерисовываем доступность, когда реестр TinyASR загрузился (тогда известен список языков).
  SpeechRecognitionModeSelector.prototype._subscribeTinyAsrRegistry = function () {
    var self = this;
    try {
      if (window.TinyAsrPackages && typeof window.TinyAsrPackages.whenReady === 'function') {
        window.TinyAsrPackages.whenReady(function () { self.refresh(); });
      }
    } catch (e) {}
  };

  SpeechRecognitionModeSelector.prototype._isWhisperDownloaded = function () {
    // 1) Модель в памяти (window.WhisperModels)
    try {
      if (window.WhisperModels && window.WhisperModels.get) {
        var inMem = window.WhisperModels.get('whisper_model_tiny');
        if (inMem && (inMem.isReady || inMem.recognizer)) return true;
      }
    } catch (e) {}
    // 2) Маркер статуса в localStorage (whisper-model-manager.js)
    try {
      var status = localStorage.getItem('whisper_model_tiny');
      if (status === 'downloaded' || status === 'ready') return true;
    } catch (e) {}
    // 3) Model-centric список downloaded_models_v2 (LanguageSelector)
    try {
      var raw = localStorage.getItem('downloaded_models_v2');
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (var key in parsed) {
            if (Object.prototype.hasOwnProperty.call(parsed, key) && String(key).indexOf('whisper-') !== -1) return true;
          }
        }
      }
    } catch (e) {}
    return false;
  };

  SpeechRecognitionModeSelector.prototype._isWasmSupported = function () {
    try {
      if (window.TinyAsrModelManager && typeof window.TinyAsrModelManager.isSupported === 'function') {
        return window.TinyAsrModelManager.isSupported();
      }
    } catch (e) {}
    try {
      return typeof WebAssembly === 'object' && !!WebAssembly && typeof WebAssembly.instantiate === 'function';
    } catch (e) {}
    return false;
  };

  // Доступен ли локальный TinyASR: WASM + язык поддерживается + пакет для языка скачан.
  SpeechRecognitionModeSelector.prototype._isTinyAsrLocalAvailable = function () {
    if (!this._isWasmSupported()) return false;
    if (!this._isTinyAsrLangSupported()) return false;
    var lang = this._getLanguage ? this._getLanguage() : null;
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
  };

  SpeechRecognitionModeSelector.prototype._isTinyAsrLocalDownloading = function () {
    try {
      if (window.__tinyasrDownloadsInFlight && window.__tinyasrDownloadsInFlight.size) return true;
    } catch (e) {}
    return false;
  };

  SpeechRecognitionModeSelector.prototype._isDownloading = function () {
    try {
      if (window.__dictafanWhisperDownloadsInFlight && window.__dictafanWhisperDownloadsInFlight.size) {
        return true;
      }
    } catch (e) {}
    // Fallback: загрузка в конкретном экземпляре LanguageSelector
    try {
      var ls = window.languageModelsSelector;
      if (ls && ls._modelsCentricDownloadsInFlight && ls._modelsCentricDownloadsInFlight.size) {
        return true;
      }
    } catch (e) {}
    return false;
  };

  SpeechRecognitionModeSelector.prototype._deviceLabel = function () {
    var name = this._t('profile.models.method_device_whisper_tiny', 'Whisper Tiny');
    return name + ' · 75 MB';
  };

  SpeechRecognitionModeSelector.prototype._tinyasrLocalLabel = function () {
    return this._t('profile.models.method_device_tinyasr', 'Telegram — on device');
  };

  SpeechRecognitionModeSelector.prototype._render = function () {
    this.container.classList.add('speech-rec-mode-selector');

    var routeLabel = this._t('profile.models.method_google', 'Google services');
    var serverLabel = this._t('profile.models.method_server_whisper_tiny', 'Whisper Tiny on server');
    var tinyasrServerLabel = this._t('profile.models.method_server_tinyasr', 'Telegram — internet (Railway)');
    var tinyasrLocalLabel = this._tinyasrLocalLabel();
    var deviceLabel = this._deviceLabel();
    var name = escapeHtml(this.radioName);

    var html =
      '<label class="speech-rec-mode-option" data-mode="route">' +
        '<input type="radio" name="' + name + '" value="route" />' +
        '<span class="speech-rec-mode-inline"><i data-lucide="route"></i><span>' + escapeHtml(routeLabel) + '</span></span>' +
      '</label>' +
      '<label class="speech-rec-mode-option" data-mode="server">' +
        '<input type="radio" name="' + name + '" value="server" />' +
        '<span class="speech-rec-mode-inline"><i data-lucide="server"></i><span>' + escapeHtml(serverLabel) + '</span></span>' +
      '</label>' +
      '<label class="speech-rec-mode-option speech-rec-mode-option-tinyasr-server" data-mode="tinyasr-server">' +
        '<input type="radio" name="' + name + '" value="tinyasr-server" />' +
        '<span class="speech-rec-mode-inline"><i data-lucide="bot"></i><span>' + escapeHtml(tinyasrServerLabel) + '</span></span>' +
      '</label>' +
      '<label class="speech-rec-mode-option speech-rec-mode-option-tinyasr-local" data-mode="tinyasr-local">' +
        '<input type="radio" name="' + name + '" value="' + TINYASR_LOCAL_MODE_VALUE + '" />' +
        '<span class="speech-rec-mode-inline"><i data-lucide="cpu"></i><span>' + escapeHtml(tinyasrLocalLabel) + '</span></span>' +
      '</label>' +
      '<label class="speech-rec-mode-option speech-rec-mode-option-device" data-mode="route-off">' +
        '<input type="radio" name="' + name + '" value="' + DEVICE_MODE_VALUE + '" />' +
        '<span class="speech-rec-mode-inline"><i data-lucide="house-heart"></i><span>' + escapeHtml(deviceLabel) + '</span></span>' +
        '<span class="speech-rec-mode-device-control">' +
          '<span class="speech-rec-mode-spinner" data-role="spinner" aria-hidden="true"></span>' +
          '<span class="speech-rec-mode-download-toggle" data-role="download-toggle" role="switch" aria-checked="false" aria-label="' + escapeHtml(deviceLabel) + '" tabindex="0">' +
            '<span class="speech-rec-mode-download-toggle-track"></span>' +
            '<span class="speech-rec-mode-download-toggle-thumb"></span>' +
          '</span>' +
        '</span>' +
      '</label>';

    this.container.innerHTML = html;
    try {
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons({ root: this.container });
      }
    } catch (e) {}
  };

  SpeechRecognitionModeSelector.prototype._setDeviceControlState = function (state) {
    var toggle = this.container.querySelector('[data-role="download-toggle"]');
    var spinner = this.container.querySelector('[data-role="spinner"]');
    if (toggle) {
      toggle.classList.toggle('is-on', state === 'on');
      toggle.classList.toggle('is-loading', state === 'loading');
      toggle.setAttribute('aria-checked', state === 'on' ? 'true' : 'false');
    }
    if (spinner) {
      spinner.style.display = state === 'loading' ? 'inline-flex' : 'none';
    }
  };

  SpeechRecognitionModeSelector.prototype._markDeviceModelDownloaded = function () {
    try {
      var raw = localStorage.getItem('downloaded_models_v2');
      var all = raw ? JSON.parse(raw) : {};
      if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
      all[DEVICE_MODEL_KEY] = all[DEVICE_MODEL_KEY] || {};
      all[DEVICE_MODEL_KEY].modelType = 'whisper';
      all[DEVICE_MODEL_KEY].hf_repo = 'Xenova/whisper-tiny';
      all[DEVICE_MODEL_KEY].size = 'tiny';
      all[DEVICE_MODEL_KEY].downloadedAt = new Date().toISOString();
      localStorage.setItem('downloaded_models_v2', JSON.stringify(all));
      if (!localStorage.getItem('primary_model_key_v2')) {
        localStorage.setItem('primary_model_key_v2', DEVICE_MODEL_KEY);
      }
    } catch (e) {}
  };

  SpeechRecognitionModeSelector.prototype._downloadDeviceModel = function () {
    var self = this;
    if (this._deviceDownloadInFlight) return Promise.resolve();
    if (this._isWhisperDownloaded()) return Promise.resolve();
    this._deviceDownloadInFlight = true;
    this._setDeviceControlState('loading');

    var p = Promise.resolve().then(function () {
      if (!window.WhisperModelManager) {
        throw new Error('WhisperModelManager not available');
      }
      var mm = new window.WhisperModelManager();
      return mm.loadLanguageModel('en', 'tiny', null).then(function () {
        self._markDeviceModelDownloaded();
      });
    });

    p.then(
      function () {
        self._deviceDownloadInFlight = false;
        self.refresh();
      },
      function (err) {
        try { console.warn('❌ Whisper download failed:', err); } catch (e) {}
        self._deviceDownloadInFlight = false;
        self.refresh();
      }
    );

    return p;
  };

  SpeechRecognitionModeSelector.prototype.refresh = function () {
    if (!this.container) return;
    var online = this._isOnline();
    var downloaded = this._isWhisperDownloaded();
    var downloading = this._isDownloading();

    var downloadingLabel = this._t('profile.models.download_modal.downloading', 'Downloading…');
    var notDownloadedLabel = this._t('profile.audio.speech_recognition.local_model_not_downloaded', 'Local model is not downloaded');

    var serverEl = this.container.querySelector('[data-mode="server"]');
    var serverInput = serverEl ? serverEl.querySelector('input') : null;
    var tinyasrServerEl = this.container.querySelector('[data-mode="tinyasr-server"]');
    var tinyasrServerInput = tinyasrServerEl ? tinyasrServerEl.querySelector('input') : null;
    var tinyasrLocalEl = this.container.querySelector('[data-mode="tinyasr-local"]');
    var tinyasrLocalInput = tinyasrLocalEl ? tinyasrLocalEl.querySelector('input') : null;
    var deviceEl = this.container.querySelector('[data-mode="route-off"]');
    var deviceInput = deviceEl ? deviceEl.querySelector('input') : null;

    // server доступен только при наличии интернета
    if (serverInput) {
      var serverDisabled = !online;
      serverInput.disabled = serverDisabled;
      if (serverEl) serverEl.classList.toggle('is-unavailable', serverDisabled);
    }

    // TinyASR server доступен: онлайн + включён (env) + язык диктанта поддерживается.
    if (tinyasrServerInput) {
      var tinyasrDisabled = !online || !this._isTinyAsrServerEnabled() || !this._isTinyAsrLangSupported();
      tinyasrServerInput.disabled = tinyasrDisabled;
      if (tinyasrServerEl) tinyasrServerEl.classList.toggle('is-unavailable', tinyasrDisabled);
    }

    // Локальный TinyASR доступен: WASM + язык поддерживается + пакет скачан.
    // Не требует интернета, поэтому онлайн не проверяем.
    if (tinyasrLocalInput) {
      var tinyasrLocalAvailable = this._isTinyAsrLocalAvailable() || this._isTinyAsrLocalDownloading();
      tinyasrLocalInput.disabled = !tinyasrLocalAvailable;
      if (tinyasrLocalEl) tinyasrLocalEl.classList.toggle('is-unavailable', !tinyasrLocalAvailable);
    }

    // device-режим: доступен если модель загружена ИЛИ идёт загрузка
    if (deviceInput) {
      var deviceAvailable = downloaded || downloading;
      deviceInput.disabled = !deviceAvailable;
      if (deviceEl) {
        deviceEl.classList.toggle('is-unavailable', !deviceAvailable);
        if (!deviceAvailable) {
          deviceEl.title = notDownloadedLabel;
        } else if (downloading) {
          deviceEl.title = downloadingLabel;
        } else {
          deviceEl.title = '';
        }
      }
    }

    // Состояние «бигунка» (тумблера загрузки) справа от пункта устройства.
    if (downloading) {
      this._setDeviceControlState('loading');
    } else if (downloaded) {
      this._setDeviceControlState('on');
    } else {
      this._setDeviceControlState('off');
    }

    // Устанавливаем выбранный режим из localStorage
    var mode = this.readMode();
    var radios = this.container.querySelectorAll('input[name="' + this.radioName + '"]');
    var found = false;
    for (var i = 0; i < radios.length; i++) {
      var r = radios[i];
      if (String(r.value) === mode && !r.disabled) {
        r.checked = true;
        found = true;
      } else if (String(r.value) === mode && r.disabled) {
        r.checked = false;
      }
    }
    if (!found) {
      var first = this.container.querySelector('input[name="' + this.radioName + '"][value="route"]');
      if (first && !first.disabled) first.checked = true;
      // В диктанте (autoPersist=false) не пишем в кеш без нажатия «Сохранить».
      if (this.autoPersist) this.writeMode('route');
    }
  };

  SpeechRecognitionModeSelector.prototype.getValue = function () {
    try {
      var checked = this.container.querySelector('input[name="' + this.radioName + '"]:checked');
      return checked ? String(checked.value || 'route') : this.readMode();
    } catch (e) {}
    return 'route';
  };

  SpeechRecognitionModeSelector.prototype._bind = function () {
    if (this._bound) return;
    this._bound = true;

    var self = this;
    try {
      this.container.addEventListener('change', function (e) {
        var t = e && e.target;
        if (!t || !t.matches || !t.matches('input[type="radio"]')) return;
        var value = String(t.value || 'route');
        if (self.autoPersist) {
          self.writeMode(value);
        }
        if (self.onChange) {
          try { self.onChange(value); } catch (e0) {}
        }
      });
    } catch (e) {}

    try {
      window.addEventListener(DOWNLOAD_CHANGE_EVENT, function () {
        self.refresh();
      });
    } catch (e) {}

    // Скачивание/удаление пакетов TinyASR меняет доступность локального режима.
    try {
      window.addEventListener(TINYASR_DOWNLOAD_CHANGE_EVENT, function () {
        self.refresh();
      });
    } catch (e) {}

    // «Бигунок» загрузки устройства: клик запускает загрузку модели,
    // повторный клик во время загрузки ничего не делает.
    try {
      var toggle = this.container.querySelector('[data-role="download-toggle"]');
      if (toggle) {
        var activate = function (e) {
          if (e) { try { e.preventDefault(); e.stopPropagation(); } catch (e1) {} }
          self._downloadDeviceModel();
        };
        toggle.addEventListener('click', activate);
        toggle.addEventListener('keydown', function (e) {
          var code = e && (e.key || e.code);
          if (code === 'Enter' || code === 'Space' || code === 'Spacebar' || code === ' ') {
            activate(e);
          }
        });
      }
    } catch (e) {}
  };

  window.SpeechRecognitionModeSelector = SpeechRecognitionModeSelector;
  window.DICTATION_SPEECH_REC_MODE_KEY = LS_KEY;
})();
