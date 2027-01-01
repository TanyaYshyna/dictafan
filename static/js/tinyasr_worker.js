/**
 * tinyasr_worker.js — Web Worker локального распознавания TinyASR (WebAssembly).
 *
 * Повторяет логику worker-src + threads-src официального демо TinyASR:
 *   https://dkaraush.github.io/tinyasr/web/
 *
 * Однопоточный режим используется по умолчанию (совместим с Safari/Chrome/iOS/Android
 * и не требует COOP/COEP). Многопоточный режим включается только когда страница
 * cross-origin isolated и доступен SharedArrayBuffer.
 *
 * Протокол сообщений (со стороны главного потока):
 *   { type: 'init',  wasm, vad, para?, mt?, threads, helper } — инициализация движка;
 *       wasm/vad/para/mt — ArrayBuffer, helper — исходный текст helper-воркера (строка).
 *   { type: 'model', file, buf }  — загрузить пакет модели (.tzf) из ArrayBuffer.
 *   { type: 'file',  file, x, lang } — точное распознавание готовой записи
 *       (x — Float32Array mono/16k, lang — код языка TinyASR).
 *   { type: 'start', file, lang } / { type: 'audio', x } / { type: 'stop' } /
 *   { type: 'replay', file, lang, chunks, finish } — потоковое распознавание.
 *
 * Ответы воркера:
 *   { type: 'ready', threads } | { type: 'loaded', file, ms } |
 *   { type: 'events', ev, reset? } (ev — [{type:'commit'|'replace'|'partial', words, open, tail}]) |
 *   { type: 'progress', done, lang } | { type: 'filedone', rtf, lang } |
 *   { type: 'stopped' } | { type: 'error', text }
 */
(function () {
  'use strict';

  var BEAM = 1; // greedy full-context pass (как в демо; beam 4 медленнее ~20%)

  // Общее состояние движка.
  var x = null;        // exports WebAssembly-инстанса
  var MEM = null;      // WebAssembly.Memory
  var H = 0;           // число helper-потоков (0 в однопоточном режиме)
  var ctl = null;      // SharedArrayBuffer-управление для MT
  var runTask = null;

  var models = {};     // file -> указатель tinyasr_models
  var vad = null;      // silero_vad Uint8Array
  var para = null;     // tinypar Uint8Array (опционально)
  var S = 0;           // текущая потоковая сессия
  var M = 0;           // модели текущей сессии

  function mem() { return new Uint8Array(MEM.buffer); }
  function str(p) {
    if (!p) return null;
    var m = mem();
    var e = p;
    while (m[e]) e++;
    return new TextDecoder().decode(m.slice(p, e));
  }

  function put(b) {
    var p = x.tinyasr_alloc(b.length);
    mem().set(b, p);
    return [p, b.length];
  }
  function cstr(s) { return put(new TextEncoder().encode(s + '\0')); }
  function free(pn) { x.tinyasr_dealloc(pn[0], pn[1]); }

  function withPcm(a, f) {
    var p = x.tinyasr_alloc(a.length * 4);
    new Float32Array(MEM.buffer, p, a.length).set(a);
    try { return f(p); } finally { x.tinyasr_dealloc(p, a.length * 4); }
  }

  // ---------------------------------------------------------------------------
  // instantiate: однопоточный/многопоточный инстанс движка (по образцу threads-src)
  // ---------------------------------------------------------------------------
  var SPIN = 2000;

  function parallel_for(n, task, ctx) {
    ctl[1] = n; ctl[4] = task; ctl[5] = ctx;
    Atomics.store(ctl, 2, 0); Atomics.store(ctl, 3, 0);
    Atomics.add(ctl, 0, 1); Atomics.notify(ctl, 0);
    for (;;) {
      var i = Atomics.add(ctl, 2, 1);
      if (i >= n) break;
      runTask(task, ctx, i);
    }
    for (var k = 0, done; (done = Atomics.load(ctl, 3)) < H; k++) {
      if (k > SPIN) Atomics.wait(ctl, 3, done, 1);
    }
  }

  async function instantiate(m, name) {
    var now = function () { return performance.now() / 1000; };

    if (m.mt && m.threads > 1 && self.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
      var helpers = [];
      var src = null, timeout = null;
      try {
        MEM = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
        ctl = new Int32Array(new SharedArrayBuffer(64));
        var mod = new WebAssembly.Module(m.mt);
        var ex = new WebAssembly.Instance(mod, {
          env: { memory: MEM, now: now, parallel_for: parallel_for },
        }).exports;
        runTask = ex[name + '_web_task'];
        if (!runTask) throw new Error('not a threaded build');

        var STACK = 1 << 20;
        var alloc = ex[name + '_alloc'];
        src = URL.createObjectURL(new Blob([m.helper], { type: 'text/javascript' }));
        await new Promise(function (resolve, reject) {
          var up = 0;
          timeout = setTimeout(function () { reject(new Error('helper startup timed out')); }, 10000);
          for (var k = 1; k < m.threads; k++) {
            var w = new Worker(src);
            helpers.push(w);
            w.onerror = w.onmessageerror = function (e) { e.preventDefault(); reject(e); };
            w.onmessage = function () { if (++up === m.threads - 1) resolve(); };
            w.postMessage({
              mod: mod, name: name, memory: MEM, ctl: ctl,
              top: alloc(STACK) + STACK,
              tls: alloc(ex.__tls_size.value),
              spin: SPIN,
            });
          }
        });
        H = helpers.length;
        for (var i = 0; i < helpers.length; i++) {
          helpers[i].onerror = helpers[i].onmessageerror = helpers[i].onmessage = null;
        }
        return ex;
      } catch (err) {
        helpers.forEach(function (w) { w.terminate(); });
        runTask = null;
        H = 0;
        try { console.warn(name + ': using one thread', err); } catch (e) {}
      } finally {
        if (timeout) clearTimeout(timeout);
        if (src) URL.revokeObjectURL(src);
      }
    }

    var exSingle = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), {
      env: { now: now },
    }).exports;
    MEM = exSingle.memory;
    H = 0;
    return exSingle;
  }

  // ---------------------------------------------------------------------------
  // Загрузка модели и сессии (по образцу worker-src)
  // ---------------------------------------------------------------------------
  function load(file, buf) {
    if (models[file]) return;
    var a = put(new Uint8Array(buf));
    var v = put(vad);
    var err = x.tinyasr_alloc(256);
    var mPtr = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
    free(a); free(v);
    var e = str(err);
    x.tinyasr_dealloc(err, 256);
    if (!mPtr) throw new Error(e || 'could not load ' + file);
    if (para) {
      var pb = put(para), pe = x.tinyasr_alloc(256);
      x.tinyasr_set_para(mPtr, pb[0], pb[1], pe, 256);
      free(pb); x.tinyasr_dealloc(pe, 256);
    }
    if (H) x.tinyasr_set_parallel_for(mPtr, x.tinyasr_web_parallel_for(), 0, H + 1);
    models[file] = mPtr;
  }

  function create(make, lang) {
    var l = cstr(lang || '');
    var err = x.tinyasr_alloc(512);
    mem()[err] = 0;
    var p = make(l[0], err, 512);
    var e = str(err);
    free(l);
    x.tinyasr_dealloc(err, 512);
    if (!p) throw new Error(e || 'could not start recognition');
    return p;
  }

  function newSession(lang) {
    return create(function (l, err, n) {
      return x.tinyasr_session_new(M, l, x.tinyasr_clock(), BEAM, 0, err, n);
    }, lang);
  }

  function stopSession() {
    if (!S) return;
    postMessage({ type: 'events', ev: JSON.parse(str(x.tinyasr_session_finish(S))) });
    x.tinyasr_session_free(S);
    S = 0;
  }

  function eventsFromPush(chunk) {
    return JSON.parse(str(withPcm(chunk, function (p) {
      return x.tinyasr_session_push(S, p, chunk.length);
    })));
  }

  // ---------------------------------------------------------------------------
  // Обработка сообщений
  // ---------------------------------------------------------------------------
  self.onmessage = async function (ev) {
    var m = ev.data;
    try {
      if (m.type === 'init') {
        vad = new Uint8Array(m.vad);
        para = m.para ? new Uint8Array(m.para) : null;
        x = await instantiate(m, 'tinyasr');
        postMessage({ type: 'ready', threads: H + 1 });
      } else if (m.type === 'model') {
        var t0 = performance.now();
        load(m.file, m.buf);
        postMessage({ type: 'loaded', file: m.file, ms: performance.now() - t0 });
      } else if (m.type === 'start') {
        stopSession();
        M = models[m.file];
        S = newSession(m.lang);
      } else if (m.type === 'replay') {
        if (S) { x.tinyasr_session_free(S); S = 0; }
        M = models[m.file];
        S = newSession(m.lang);
        var ev = [];
        for (var i = 0; i < m.chunks.length; i++) {
          var c = m.chunks[i];
          ev.push.apply(ev, eventsFromPush(c));
        }
        postMessage({ type: 'events', reset: true, ev: ev });
        if (m.finish) stopSession();
      } else if (m.type === 'audio') {
        if (S) postMessage({ type: 'events', ev: eventsFromPush(m.x) });
      } else if (m.type === 'stop') {
        stopSession();
        postMessage({ type: 'stopped' });
      } else if (m.type === 'unload') {
        stopSession();
        for (var file in models) {
          if (Object.prototype.hasOwnProperty.call(models, file)) {
            x.tinyasr_free(models[file]);
            delete models[file];
          }
        }
        postMessage({ type: 'unloaded' });
      } else if (m.type === 'file') {
        stopSession();
        var t = performance.now();
        var totalSec = m.x.length / 16000;
        var f = create(function (l, err, n) {
          return x.tinyasr_file_new(models[m.file], l, BEAM, err, n);
        }, m.lang);
        var drain = function () {
          for (var r; (r = x.tinyasr_file_next(f));) {
            postMessage({ type: 'events', ev: [{ type: 'commit', words: JSON.parse(str(r)) }] });
            postMessage({
              type: 'progress',
              done: totalSec > 0 ? Math.min(1, x.tinyasr_file_position(f) / totalSec) : 1,
              lang: str(x.tinyasr_file_lang(f)),
            });
          }
        };
        for (var off = 0; off < m.x.length; off += 80000) {
          var ch = m.x.subarray(off, Math.min(off + 80000, m.x.length));
          withPcm(ch, function (p) { x.tinyasr_file_push(f, p, ch.length); });
          drain();
        }
        x.tinyasr_file_finish(f);
        drain();
        var lang = str(x.tinyasr_file_lang(f));
        x.tinyasr_file_free(f);
        postMessage({ type: 'filedone', rtf: (performance.now() - t) / 1000 / totalSec, lang: lang });
      }
    } catch (err) {
      postMessage({ type: 'error', text: String(err && err.stack || err) });
    }
  };
})();
