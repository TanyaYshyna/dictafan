/**
 * TinyAsrModelManager — скачивание, хранение и удаление локальных пакетов TinyASR.
 *
 * Пакеты скачиваются с Hugging Face (тот же URL, что использует сервер), распаковываются
 * через DecompressionStream('gzip') и сохраняются в IndexedDB (object store
 * `tinyasr_packages`, ключ — package key). Вспомогательная модель silero_vad
 * (обязательная для распознавания) хранится там же под ключом `helper:silero_vad`.
 *
 * Для быстрых синхронных проверок доступности без открытия IndexedDB ведётся зеркало
 * в localStorage (`tinyasr_downloaded_packages`).
 *
 * Событие `dictafan:tinyasr-download-change` рассылается при старте/завершении/ошибке
 * загрузки и при удалении пакета (аналог `dictafan:whisper-download-change`).
 *
 * Экспортирует window.TinyAsrModelManager.
 */
(function () {
  'use strict';

  if (window.TinyAsrModelManager) return;

  var IDB_STORE = 'tinyasr_packages';
  var LS_MIRROR = 'tinyasr_downloaded_packages';
  var DOWNLOAD_CHANGE_EVENT = 'dictafan:tinyasr-download-change';
  var REQUIRED_HELPER = 'silero_vad';

  // ---------------------------------------------------------------------------
  // Вспомогательные функции
  // ---------------------------------------------------------------------------

  function readMirror() {
    try {
      var raw = localStorage.getItem(LS_MIRROR);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch (e) {}
    return {};
  }

  function writeMirror(obj) {
    try {
      localStorage.setItem(LS_MIRROR, JSON.stringify(obj || {}));
    } catch (e) {}
  }

  function dispatchChange(detail) {
    try {
      window.dispatchEvent(new CustomEvent(DOWNLOAD_CHANGE_EVENT, { detail: detail || {} }));
    } catch (e) {}
  }

  // Скачивает бинарный файл с прогрессом (0..1). Возвращает ArrayBuffer.
  async function fetchBytesWithProgress(url, onProgress) {
    var resp = await fetch(url, { credentials: 'omit' });
    if (!resp.ok) throw new Error('HTTP ' + resp.status + ' for ' + url);

    if (!resp.body || typeof resp.body.getReader !== 'function') {
      var buf0 = await resp.arrayBuffer();
      if (onProgress) {
        try { onProgress({ progress: 1, loaded: buf0.byteLength, total: buf0.byteLength }); } catch (e) {}
      }
      return buf0;
    }

    var total = 0;
    try {
      var cl = resp.headers.get('Content-Length');
      if (cl) total = Number(cl) || 0;
    } catch (e) {}

    var reader = resp.body.getReader();
    var chunks = [];
    var received = 0;
    while (true) {
      var step = await reader.read();
      if (step.done) break;
      if (step.value) {
        chunks.push(step.value);
        received += step.value.byteLength;
        if (onProgress) {
          try {
            onProgress({
              progress: total ? Math.min(1, received / total) : 0,
              loaded: received,
              total: total,
            });
          } catch (e) {}
        }
      }
    }

    if (onProgress) {
      try { onProgress({ progress: 1, loaded: received, total: received }); } catch (e) {}
    }

    var out = new Uint8Array(received);
    var off = 0;
    for (var i = 0; i < chunks.length; i++) {
      out.set(chunks[i], off);
      off += chunks[i].byteLength;
    }
    return out.buffer;
  }

  // Распаковывает gzip-буфер в ArrayBuffer через DecompressionStream.
  async function gunzip(buffer) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('DecompressionStream_not_supported');
    }
    var ds = new DecompressionStream('gzip');
    var stream = new Blob([buffer]).stream().pipeThrough(ds);
    var resp = new Response(stream);
    return await resp.arrayBuffer();
  }

  function isWasmSupported() {
    try {
      if (typeof WebAssembly !== 'object' || !WebAssembly) return false;
      if (typeof WebAssembly.instantiate !== 'function') return false;
    } catch (e) {
      return false;
    }
    try {
      if (typeof DecompressionStream === 'undefined') return false;
    } catch (e) {
      return false;
    }
    return true;
  }

  // Ключи пакетов, покрывающие язык DictaFan (все, а не только приоритетный).
  function packageKeysForLang(registry, lang) {
    var out = [];
    var packages = (registry && registry.packages) || [];
    for (var i = 0; i < packages.length; i++) {
      var dl = packages[i].dictafan_langs || {};
      if (Object.prototype.hasOwnProperty.call(dl, lang)) out.push(packages[i].key);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Менеджер
  // ---------------------------------------------------------------------------

  class TinyAsrModelManager {
    constructor() {
      if (!window.__tinyasrDownloadsInFlight) {
        window.__tinyasrDownloadsInFlight = new Set();
      }
    }

    getRegistry() {
      try {
        if (window.TinyAsrPackages && typeof window.TinyAsrPackages.getRegistrySync === 'function') {
          return window.TinyAsrPackages.getRegistrySync();
        }
      } catch (e) {}
      return null;
    }

    loadRegistry() {
      if (window.TinyAsrPackages && typeof window.TinyAsrPackages.load === 'function') {
        return window.TinyAsrPackages.load();
      }
      return Promise.reject(new Error('TinyAsrPackages_not_loaded'));
    }

    static isSupported() {
      return isWasmSupported();
    }

    isDownloading(pkgKey) {
      try {
        return !!(window.__tinyasrDownloadsInFlight && window.__tinyasrDownloadsInFlight.has(pkgKey));
      } catch (e) {}
      return false;
    }

    // Синхронная проверка: скачан ли пакет (по зеркалу localStorage).
    isPackageDownloaded(pkgKey) {
      var mirror = readMirror();
      return !!(mirror[pkgKey] && mirror[pkgKey].version);
    }

    // Список скачанных пакетов (без хелперов) из зеркала.
    getDownloadedPackages() {
      var mirror = readMirror();
      var out = [];
      for (var key in mirror) {
        if (!Object.prototype.hasOwnProperty.call(mirror, key)) continue;
        if (String(key).indexOf('helper:') === 0) continue;
        out.push({
          key: key,
          version: mirror[key].version || 0,
          sizeBytes: mirror[key].sizeBytes || 0,
          downloadedAt: mirror[key].downloadedAt || null,
        });
      }
      return out;
    }

    getTotalDownloadedBytes() {
      var mirror = readMirror();
      var total = 0;
      for (var key in mirror) {
        if (!Object.prototype.hasOwnProperty.call(mirror, key)) continue;
        total += Number(mirror[key].sizeBytes) || 0;
      }
      return total;
    }

    // Синхронная проверка доступности языка: true/false; null — реестр ещё не загружен.
    isLangAvailableSync(lang) {
      var registry = this.getRegistry();
      if (!registry || !lang) return registry ? false : null;
      var keys = packageKeysForLang(registry, lang);
      if (!keys.length) return false; // язык вообще не поддерживается TinyASR
      var mirror = readMirror();
      return keys.some(function (k) { return !!mirror[k]; });
    }

    async isLangAvailable(lang) {
      var registry = await this.loadRegistry();
      if (!lang) return false;
      var keys = packageKeysForLang(registry, lang);
      if (!keys.length) return false;
      var mirror = readMirror();
      return keys.some(function (k) { return !!mirror[k]; });
    }

    // Полный список пакетов из реестра с состоянием скачивания (для UI).
    async listPackages() {
      var registry = await this.loadRegistry();
      var mirror = readMirror();
      var self = this;
      return (registry.packages || []).map(function (pkg) {
        return {
          key: pkg.key,
          file: pkg.file,
          name: pkg.name || {},
          langs: pkg.langs || [],
          dictafanLangs: pkg.dictafan_langs || {},
          sizeBytes: pkg.size_bytes || 0,
          version: pkg.version || 0,
          priority: pkg.priority || 99,
          downloaded: !!mirror[pkg.key],
          downloading: self.isDownloading(pkg.key),
          downloadedBytes: (mirror[pkg.key] && mirror[pkg.key].sizeBytes) || 0,
          downloadedAt: (mirror[pkg.key] && mirror[pkg.key].downloadedAt) || null,
        };
      });
    }

    // Скачивает (если нужно) вспомогательную модель и возвращает её Blob из IndexedDB.
    async _ensureHelper(name, registry) {
      var helper = (registry && registry.helpers && registry.helpers[name]) || null;
      if (!helper) return null;
      var key = 'helper:' + name;
      var existing = await this._getStoredBlob(key);
      if (existing) return existing;

      var url = null;
      try {
        if (window.TinyAsrPackages && typeof window.TinyAsrPackages.helperGzUrl === 'function') {
          url = window.TinyAsrPackages.helperGzUrl(registry, name);
        }
      } catch (e) {}
      if (!url) url = (registry.base_url || '') + helper.file + '.gz';

      var gzBytes = await fetchBytesWithProgress(url, null);
      var decompressed = await gunzip(gzBytes);
      var blob = new Blob([decompressed]);
      await this._storeBlob(key, {
        version: helper.version || 0,
        sizeBytes: decompressed.byteLength,
        downloadedAt: new Date().toISOString(),
        blob: blob,
      });
      return blob;
    }

    async _getStoredBlob(key) {
      try {
        if (!window.IdbManager || typeof window.IdbManager.idbGet !== 'function') return null;
        var row = await window.IdbManager.idbGet(IDB_STORE, key);
        if (row && row.blob) return row.blob;
      } catch (e) {}
      return null;
    }

    async _storeBlob(key, record) {
      if (!window.IdbManager || typeof window.IdbManager.idbPut !== 'function') {
        throw new Error('IdbManager_not_loaded');
      }
      await window.IdbManager.idbPut(IDB_STORE, {
        key: key,
        version: record.version || 0,
        sizeBytes: record.sizeBytes || 0,
        downloadedAt: record.downloadedAt || new Date().toISOString(),
        blob: record.blob,
      });
      var mirror = readMirror();
      mirror[key] = {
        version: record.version || 0,
        sizeBytes: record.sizeBytes || 0,
        downloadedAt: record.downloadedAt || new Date().toISOString(),
      };
      writeMirror(mirror);
    }

    // Скачивание пакета по его ключу. onProgress({progress, loaded, total}).
    async downloadPackage(pkgKey, onProgress) {
      if (this.isDownloading(pkgKey)) return this._waitForDownload(pkgKey);

      var registry = await this.loadRegistry();
      var pkg = (registry.packages || []).find(function (p) { return p.key === pkgKey; });
      if (!pkg) throw new Error('tinyasr_unknown_package');

      // Уже скачан — ничего не делаем.
      if (this.isPackageDownloaded(pkgKey)) {
        return { key: pkgKey, downloaded: true };
      }

      var url = null;
      try {
        if (window.TinyAsrPackages && typeof window.TinyAsrPackages.modelGzUrl === 'function') {
          url = window.TinyAsrPackages.modelGzUrl(registry, pkg);
        }
      } catch (e) {}
      if (!url) url = (registry.base_url || '') + pkg.file + '.gz';

      var self = this;
      window.__tinyasrDownloadsInFlight.add(pkgKey);
      dispatchChange({ key: pkgKey, downloading: true });

      try {
        var gzBytes = await fetchBytesWithProgress(url, onProgress);
        var decompressed = await gunzip(gzBytes);
        var blob = new Blob([decompressed]);
        await this._storeBlob(pkgKey, {
          version: pkg.version || 0,
          sizeBytes: decompressed.byteLength,
          downloadedAt: new Date().toISOString(),
          blob: blob,
        });

        // Обязательный хелпер скачиваем сразу вместе с первым пакетом.
        try {
          await this._ensureHelper(REQUIRED_HELPER, registry);
        } catch (helperErr) {
          // silero_vad не скачался — не фатально для хранения пакета; распознавание
          // докачает его позже при необходимости.
          try { console.warn('TinyASR: не удалось скачать silero_vad:', helperErr); } catch (e) {}
        }

        dispatchChange({ key: pkgKey, downloading: false, downloaded: true });
        return { key: pkgKey, downloaded: true };
      } catch (err) {
        dispatchChange({ key: pkgKey, downloading: false, error: String(err && err.message ? err.message : err) });
        throw err;
      } finally {
        try { window.__tinyasrDownloadsInFlight.delete(pkgKey); } catch (e) {}
      }
    }

    _waitForDownload(pkgKey) {
      var self = this;
      return new Promise(function (resolve, reject) {
        var started = Date.now();
        var iv = setInterval(function () {
          try {
            if (!self.isDownloading(pkgKey)) {
              clearInterval(iv);
              if (self.isPackageDownloaded(pkgKey)) {
                resolve({ key: pkgKey, downloaded: true });
              } else {
                reject(new Error('tinyasr_download_failed'));
              }
            } else if (Date.now() - started > 30 * 60 * 1000) {
              clearInterval(iv);
              reject(new Error('tinyasr_download_timeout'));
            }
          } catch (e) {
            clearInterval(iv);
            reject(e);
          }
        }, 500);
      });
    }

    // Удаление пакета. Хелперы не трогаем (они общие для всех пакетов).
    async deletePackage(pkgKey) {
      try {
        if (window.IdbManager && typeof window.IdbManager.idbDelete === 'function') {
          await window.IdbManager.idbDelete(IDB_STORE, pkgKey);
        }
      } catch (e) {}
      var mirror = readMirror();
      if (mirror[pkgKey]) {
        delete mirror[pkgKey];
        writeMirror(mirror);
      }
      dispatchChange({ key: pkgKey, deleting: true });
    }

    // Возвращает сохранённый Blob пакета (для WASM-воркера на Этапе 6).
    async getPackageBlob(pkgKey) {
      return await this._getStoredBlob(pkgKey);
    }

    async getHelperBlob(name) {
      return await this._getStoredBlob('helper:' + name);
    }

    // -------------------------------------------------------------------------
    // Локальное распознавание (WASM, Этап 6)
    // -------------------------------------------------------------------------

    // Текст helper-воркера для многопоточного режима (аналог helper-src демо).
    // Используется только когда страница crossOriginIsolated и доступен SharedArrayBuffer.
    _helperSource() {
      return [
        'onmessage = ev => {',
        '  const w = ev.data;',
        '  const e = new WebAssembly.Instance(w.mod, { env: { memory: w.memory, now: () => performance.now() / 1000, parallel_for: () => { throw new Error("nested parallel step"); } } }).exports;',
        '  e.__stack_pointer.value = w.top; e.__wasm_init_tls(w.tls);',
        '  postMessage("up");',
        '  const ctl = w.ctl, runTask = e[w.name + "_web_task"]; let seen = 0;',
        '  for (;;) {',
        '    for (let k = 0; Atomics.load(ctl, 0) === seen; k++) if (k > w.spin) Atomics.wait(ctl, 0, seen);',
        '    seen = Atomics.load(ctl, 0);',
        '    const n = ctl[1], task = ctl[4], ctx = ctl[5];',
        '    for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; runTask(task, ctx, i); }',
        '    Atomics.add(ctl, 3, 1); Atomics.notify(ctl, 3);',
        '  }',
        '};',
      ].join('\n');
    }

    _audioBufferToMonoFloat32(audioBuffer) {
      if (!audioBuffer) return new Float32Array(0);
      var channels = audioBuffer.numberOfChannels || 1;
      var length = audioBuffer.length || 0;
      if (!length) return new Float32Array(0);
      if (channels === 1) return audioBuffer.getChannelData(0);
      var out = new Float32Array(length);
      for (var ch = 0; ch < channels; ch++) {
        var data = audioBuffer.getChannelData(ch);
        for (var i = 0; i < length; i++) out[i] += data[i];
      }
      for (var j = 0; j < length; j++) out[j] /= channels;
      return out;
    }

    _resampleLinear(input, inputSampleRate, targetSampleRate) {
      var inArr = input instanceof Float32Array ? input : new Float32Array(input || []);
      if (!inArr.length) return new Float32Array(0);
      if (!inputSampleRate || inputSampleRate === targetSampleRate) return inArr;
      var ratio = targetSampleRate / inputSampleRate;
      var outLength = Math.max(1, Math.round(inArr.length * ratio));
      var out = new Float32Array(outLength);
      for (var i = 0; i < outLength; i++) {
        var srcIndex = i / ratio;
        var i0 = Math.floor(srcIndex);
        var i1 = Math.min(i0 + 1, inArr.length - 1);
        var t = srcIndex - i0;
        out[i] = (1 - t) * inArr[i0] + t * inArr[i1];
      }
      return out;
    }

    // Декодирует аудио-Blob в mono/16k Float32 (переиспользование логики Whisper).
    async _blobToMono16k(blob) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('AudioContext_not_supported');
      if (!window.__dictafanTinyAsrAudioContext) {
        window.__dictafanTinyAsrAudioContext = new AC();
      }
      var ac = window.__dictafanTinyAsrAudioContext;
      var arrayBuffer = await blob.arrayBuffer();
      var audioBuffer = await ac.decodeAudioData(arrayBuffer);
      var mono = this._audioBufferToMonoFloat32(audioBuffer);
      var targetSr = 16000;
      return this._resampleLinear(mono, audioBuffer.sampleRate || targetSr, targetSr);
    }

    // Скачивает WASM-файл и проверяет его валидность.
    async _fetchWasmBytes(url) {
      var resp = await fetch(url, { credentials: 'same-origin' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status + ' for ' + url);
      var buf = await resp.arrayBuffer();
      if (typeof WebAssembly !== 'object' || typeof WebAssembly.validate !== 'function') {
        new WebAssembly.Module(buf); // бросит при невалидном модуле
        return buf;
      }
      if (!WebAssembly.validate(buf)) throw new Error('invalid wasm: ' + url);
      return buf;
    }

    // relaxed SIMD при поддержке, иначе обычный однопоточный WASM.
    async _loadWasmBytes() {
      var base = '/static/wasm/tinyasr/';
      var names = ['tinyasr-relaxed.wasm', 'tinyasr.wasm'];
      var lastErr = null;
      for (var i = 0; i < names.length; i++) {
        try {
          var buf = await this._fetchWasmBytes(base + names[i]);
          return { name: names[i], buf: buf };
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr || new Error('tinyasr_wasm_not_found');
    }

    _threadsCount() {
      if (self.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
        var hc = 1;
        try { hc = navigator.hardwareConcurrency || 1; } catch (e) {}
        return Math.max(1, Math.min(4, hc));
      }
      return 1;
    }

    async _bootWorker() {
      var vadBlob = await this.getHelperBlob(REQUIRED_HELPER);
      if (!vadBlob) {
        var registry = await this.loadRegistry();
        vadBlob = await this._ensureHelper(REQUIRED_HELPER, registry);
      }
      if (!vadBlob) throw new Error('tinyasr_vad_not_available');
      var vadBuf = await vadBlob.arrayBuffer();

      var wasm = await this._loadWasmBytes();
      var threads = this._threadsCount();
      var mt = null;
      if (threads > 1) {
        try { mt = await this._fetchWasmBytes('/static/wasm/tinyasr/tinyasr-mt-relaxed.wasm'); }
        catch (e) {
          try { mt = await this._fetchWasmBytes('/static/wasm/tinyasr/tinyasr-mt.wasm'); }
          catch (e2) { mt = null; }
        }
      }

      var worker = new Worker('/static/js/tinyasr_worker.js');
      this._worker = worker;
      this._workerReady = false;

      await new Promise(function (resolve, reject) {
        var settled = false;
        worker.onmessage = function (ev) {
          var m = ev.data || {};
          if (m.type === 'ready') { settled = true; resolve(); }
          else if (m.type === 'error' && !settled) { settled = true; reject(new Error(m.text || 'tinyasr_worker_init_error')); }
        };
        worker.onerror = function () {
          if (!settled) { settled = true; reject(new Error('tinyasr_worker_error')); }
        };
        var initMsg = {
          type: 'init', wasm: wasm.buf, vad: vadBuf, mt: mt,
          threads: threads, helper: this._helperSource(),
        };
        var transfer = [wasm.buf, vadBuf];
        if (mt) transfer.push(mt);
        worker.postMessage(initMsg, transfer);
      }.bind(this));

      this._workerReady = true;
      return worker;
    }

    async _getWorker() {
      if (this._worker && this._workerReady) return this._worker;
      if (this._workerBootPromise) return this._workerBootPromise;
      this._workerBootPromise = this._bootWorker();
      try {
        return await this._workerBootPromise;
      } finally {
        this._workerBootPromise = null;
      }
    }

    // Пакет и код TinyASR для языка DictaFan.
    _resolvePackageAndLang(registry, lang) {
      var pkg = null;
      try {
        if (window.TinyAsrPackages && typeof window.TinyAsrPackages.resolvePackageSync === 'function') {
          pkg = window.TinyAsrPackages.resolvePackageSync(registry, lang);
        }
      } catch (e) {}
      if (!pkg) return null;
      var code = (pkg.dictafan_langs && pkg.dictafan_langs[lang]) || lang;
      return { key: pkg.key, file: pkg.file, lang: code };
    }

    _wordsToText(words) {
      var out = '';
      for (var i = 0; i < words.length; i++) {
        var w = words[i];
        if (!w) continue;
        var t = w.text != null ? w.text : '';
        if (t === '\n' || t === '\n\n') { out += t; continue; }
        if (i && !w.join) out += ' ';
        out += t;
      }
      return out;
    }

    _postModel(worker, file, buf) {
      return new Promise(function (resolve, reject) {
        var settled = false;
        var timeout = setTimeout(function () {
          if (!settled) { settled = true; reject(new Error('tinyasr_model_load_timeout')); }
        }, 120000);
        worker.onmessage = function (ev) {
          var m = ev.data || {};
          if (m.type === 'loaded' && m.file === file) {
            settled = true; clearTimeout(timeout); resolve();
          } else if (m.type === 'error') {
            settled = true; clearTimeout(timeout); reject(new Error(m.text || 'tinyasr_model_load_error'));
          }
        };
        worker.postMessage({ type: 'model', file: file, buf: buf }, [buf]);
      });
    }

    _postFile(worker, file, x, lang, onProgress) {
      return new Promise(function (resolve, reject) {
        var commits = [];
        var settled = false;
        var lastProgress = -1;
        var timeout = setTimeout(function () {
          if (!settled) { settled = true; reject(new Error('tinyasr_transcribe_timeout')); }
        }, 10 * 60 * 1000);
        worker.onmessage = function (ev) {
          var m = ev.data || {};
          if (m.type === 'events' && m.ev) {
            for (var i = 0; i < m.ev.length; i++) {
              var e = m.ev[i];
              if (e && e.type === 'commit' && Array.isArray(e.words)) commits.push(e.words);
            }
          } else if (m.type === 'progress') {
            if (onProgress && m.done !== lastProgress) {
              lastProgress = m.done;
              try { onProgress(m); } catch (e2) {}
            }
          } else if (m.type === 'filedone') {
            settled = true; clearTimeout(timeout);
            var flat = [];
            commits.forEach(function (ws) { flat.push.apply(flat, ws); });
            resolve({
              text: this._wordsToText(flat).trim(),
              words: flat,
              lang: m.lang || lang,
              rtf: m.rtf || null,
            });
          } else if (m.type === 'error') {
            settled = true; clearTimeout(timeout);
            reject(new Error(m.text || 'tinyasr_transcribe_error'));
          }
        }.bind(this);
        var floatCopy = x.slice();
        worker.postMessage({ type: 'file', file: file, x: floatCopy, lang: lang }, [floatCopy.buffer]);
      }.bind(this));
    }

    _postUnload(worker) {
      return new Promise(function (resolve) {
        var settled = false;
        var timeout = setTimeout(function () { if (!settled) { settled = true; resolve(); } }, 10000);
        worker.onmessage = function (ev) {
          var m = ev.data || {};
          if (m.type === 'unloaded' || m.type === 'error') {
            settled = true; clearTimeout(timeout); resolve();
          }
        };
        worker.postMessage({ type: 'unload' });
      });
    }

    /**
     * Локальное распознавание через WASM.
     * @param {Blob} audioBlob — запись с микрофона (MediaRecorder).
     * @param {string} lang — код языка DictaFan ('ru', 'en', 'no', ...).
     * @param {Function} onProgress — опционально ({done, lang}).
     * @returns {Promise<{text:string, words:Array, lang:string, rtf:number|null}>}
     */
    async transcribe(audioBlob, lang, onProgress) {
      if (!isWasmSupported()) throw new Error('tinyasr_wasm_not_supported');
      var registry = await this.loadRegistry();
      var resolved = this._resolvePackageAndLang(registry, lang);
      if (!resolved) throw new Error('tinyasr_unsupported_language');

      var pkgBlob = await this.getPackageBlob(resolved.key);
      if (!pkgBlob) throw new Error('tinyasr_package_not_downloaded');

      var worker = await this._getWorker();

      // Одна модель в RAM: выгружаем предыдущую, если пакет сменился.
      if (this._loadedModelFile && this._loadedModelFile !== resolved.file) {
        await this._postUnload(worker);
        this._loadedModelFile = null;
      }

      if (this._loadedModelFile !== resolved.file) {
        var pkgBuf = await pkgBlob.arrayBuffer();
        await this._postModel(worker, resolved.file, pkgBuf);
        this._loadedModelFile = resolved.file;
      }

      var x = await this._blobToMono16k(audioBlob);
      if (!x || !x.length) throw new Error('tinyasr_empty_audio');

      return await this._postFile(worker, resolved.file, x, resolved.lang, onProgress);
    }
  }

  window.TinyAsrModelManager = TinyAsrModelManager;
  window.TINYASR_DOWNLOAD_CHANGE_EVENT = DOWNLOAD_CHANGE_EVENT;
  window.TINYASR_REQUIRED_HELPER = REQUIRED_HELPER;
})();
