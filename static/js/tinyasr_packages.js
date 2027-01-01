/**
 * tinyasr_packages.js — клиентские утилиты для единого реестра языковых пакетов TinyASR.
 *
 * Данные берутся из static/data/tinyasr_packages.json (тот же файл, что читает сервер,
 * helpers/tinyasr_data.py). Это устраняет дублирование маппинга язык → пакет.
 *
 * Экспортирует window.TinyAsrPackages:
 *   - load()                      → Promise<registry> (мемоизируется)
 *   - resolvePackage(lang)        → пакет для языка DictaFan или null
 *   - resolveLangCode(lang)       → код TinyASR ('no' → 'no-Bokmål') или null
 *   - isSupported(lang)           → bool
 *   - packagesForDownload()       → список пакетов для UI (key, name, dictafanLangs, sizeBytes)
 *   - modelGzUrl(pkg) / helperGzUrl(name)
 */
(function () {
  'use strict';

  var _registryPromise = null;
  var _registry = null;
  var _readyCallbacks = [];
  var _readyNotified = false;

  function load() {
    if (_registryPromise) return _registryPromise;
    _registryPromise = fetch('/static/data/tinyasr_packages.json')
      .then(function (resp) {
        if (!resp.ok) throw new Error('tinyasr_packages.json: ' + resp.status);
        return resp.json();
      })
      .then(function (data) {
        if (!data || !Array.isArray(data.packages)) {
          throw new Error('tinyasr_packages.json: invalid format');
        }
        _registry = data;
        _notifyReady();
        return data;
      })
      .catch(function (err) {
        _registryPromise = null; // позволить повторную попытку
        throw err;
      });
    return _registryPromise;
  }

  function _notifyReady() {
    if (_readyNotified) return;
    _readyNotified = true;
    try {
      window.dispatchEvent(new CustomEvent('dictafan:tinyasr-registry-loaded'));
    } catch (e) {}
    var cbs = _readyCallbacks.slice();
    _readyCallbacks = [];
    cbs.forEach(function (cb) {
      try { cb(_registry); } catch (e) {}
    });
  }

  // Вызывает cb(registry) сразу, если реестр уже загружен, иначе — после загрузки.
  function whenReady(cb) {
    if (typeof cb !== 'function') return;
    if (_registry) {
      try { cb(_registry); } catch (e) {}
      return;
    }
    _readyCallbacks.push(cb);
    load().catch(function () {});
  }

  // Синхронный доступ к уже загруженному реестру (null — если ещё не загружен).
  function getRegistrySync() {
    return _registry || null;
  }

  // Синхронная проверка поддержки языка: true/false; null — реестр ещё не загружен.
  function isSupportedSyncLang(lang) {
    if (!lang || !_registry) return _registry ? false : null;
    var pkg = resolvePackageSync(_registry, lang);
    return pkg ? true : false;
  }

  function packagesOf(registry) {
    return (registry && registry.packages) || [];
  }

  function supportedMap(registry) {
    var out = {};
    packagesOf(registry).forEach(function (pkg) {
      var dl = pkg.dictafan_langs || {};
      Object.keys(dl).forEach(function (lang) {
        if (!(lang in out)) out[lang] = dl[lang];
      });
    });
    return out;
  }

  function resolveLangCodeSync(registry, lang) {
    var map = supportedMap(registry);
    return lang in map ? map[lang] : null;
  }

  function resolvePackageSync(registry, lang) {
    if (!lang) return null;
    var candidates = packagesOf(registry).filter(function (pkg) {
      var dl = pkg.dictafan_langs || {};
      return Object.prototype.hasOwnProperty.call(dl, lang);
    });
    if (!candidates.length) return null;
    candidates.sort(function (a, b) {
      return (a.priority || 99) - (b.priority || 99);
    });
    return candidates[0];
  }

  function modelGzUrl(registry, pkg) {
    var base = (registry && registry.base_url) || '';
    return base + (pkg && pkg.file ? pkg.file : '') + '.gz';
  }

  function helperGzUrl(registry, name) {
    var helpers = (registry && registry.helpers) || {};
    var h = helpers[name];
    if (!h) return null;
    var base = (registry && registry.base_url) || '';
    return base + h.file + '.gz';
  }

  function isSupportedSync(registry, lang) {
    return resolvePackageSync(registry, lang) !== null;
  }

  window.TinyAsrPackages = {
    load: load,
    whenReady: whenReady,
    getRegistrySync: getRegistrySync,
    isSupportedSync: function (lang) {
      return isSupportedSyncLang(lang);
    },
    resolvePackage: function (lang) {
      return load().then(function (registry) {
        return resolvePackageSync(registry, lang);
      });
    },
    resolveLangCode: function (lang) {
      return load().then(function (registry) {
        return resolveLangCodeSync(registry, lang);
      });
    },
    isSupported: function (lang) {
      return load().then(function (registry) {
        return isSupportedSync(registry, lang);
      });
    },
    packagesForDownload: function () {
      return load().then(function (registry) {
        return packagesOf(registry).map(function (pkg) {
          return {
            key: pkg.key,
            file: pkg.file,
            name: pkg.name || {},
            langs: pkg.langs || [],
            dictafanLangs: pkg.dictafan_langs || {},
            sizeBytes: pkg.size_bytes || 0,
            version: pkg.version || 0,
            priority: pkg.priority || 99,
          };
        });
      });
    },
    // Синхронные варианты, требующие уже загруженный реестр (передаётся явно).
    resolvePackageSync: resolvePackageSync,
    resolveLangCodeSync: resolveLangCodeSync,
    modelGzUrl: modelGzUrl,
    helperGzUrl: helperGzUrl,
  };
})();
