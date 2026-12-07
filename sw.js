const CACHE_VERSION = 'v7';
const RUNTIME_CACHE_BOUNDED = `dictafan-runtime-bounded-${CACHE_VERSION}`;
const RUNTIME_CACHE_UNBOUNDED = `dictafan-runtime-unbounded-${CACHE_VERSION}`;

const SW_DEBUG = false;
let __swReqSeq = 0;

function swTimeStart(label) {
  if (!SW_DEBUG) return;
  try {
    console.time(label);
  } catch (e) {
  }
}

async function networkFirstAppShell(request, event) {
  try {
    const cache = await caches.open(RUNTIME_CACHE_BOUNDED);
    const cacheKey = normalizeCacheKey(request);
    try {
      const netRes = await fetch(request);
      if (netRes && netRes.ok) {
        try {
          await cache.put(cacheKey, netRes.clone());
        } catch (e) {
        }
        return netRes;
      }
      if (netRes) {
        return netRes;
      }
    } catch (e) {
    }

    let cached = await cache.match(cacheKey);
    if (!cached && shouldIgnoreSearchFallbackForRequest(request)) {
      cached = await cache.match(request, { ignoreSearch: true });
    }
    if (cached) return cached;
  } catch (e) {
  }

  return new Response('Offline', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

function isStaticJsOrCssUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const path = url.pathname || '';
    if (!path.startsWith('/static/')) return false;
    if (path.endsWith('.js')) return true;
    if (path.endsWith('.css')) return true;
    return false;
  } catch (e) {
    return false;
  }
}

async function broadcastSwEvent(type, payload) {
  try {
    const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of clientsList || []) {
      try {
        c.postMessage({ type, payload });
      } catch (e) {
      }
    }
  } catch (e) {
  }
}

async function cleanupOldStaticAssetVersions(cache, currentUrl) {
  try {
    const url = new URL(currentUrl);
    const path = url.pathname || '';
    if (!path.startsWith('/static/')) return;
    if (!(path.endsWith('.js') || path.endsWith('.css'))) return;

    let keys = [];
    try {
      const baseReq = new Request(`${url.origin}${path}`, { method: 'GET' });
      keys = await cache.keys(baseReq, { ignoreSearch: true });
    } catch (e) {
      keys = await cache.keys();
    }

    let deleted = 0;
    for (const req of keys) {
      try {
        const u = new URL(req.url);
        if (u.pathname !== path) continue;
        if (req.url === currentUrl) continue;
        if (req.url === `${url.origin}${path}${url.search}`) continue;
        const ok = await cache.delete(req);
        if (ok) deleted += 1;
      } catch (e) {
      }
    }

    if (deleted > 0) {
      try {
        await broadcastSwEvent('sw_cache_cleanup', { kind: 'static_version', path, deleted });
      } catch (e) {
      }
    }
  } catch (e) {
  }
}

function swTimeEnd(label) {
  if (!SW_DEBUG) return;
  try {
    console.timeEnd(label);
  } catch (e) {
  }
}

// Постоянный кеш для медиа диктанта. Должен переживать обновления Service Worker, чтобы офлайн-диктанты
// (таблицы IndexedDB + аудио/обложки) не терялись при обновлении HTML/JS/CSS.
const MEDIA_CACHE_PERSIST = 'dictafan-media';

// ПРИМЕЧАНИЕ (прямая загрузка в B2): загрузки из браузера в Backblaze B2 требуют кастомного CORS-правила
// на бакете (allowedOperations: ["b2_upload_file"]). Правило должно разрешать origin этого приложения
// (например https://dictafan-staging001.up.railway.app) и заголовки, используемые при загрузке в B2:
// authorization, x-bz-file-name, x-bz-content-sha1, content-type.

function normalizeCacheKey(requestOrUrl) {
  try {
    const raw = typeof requestOrUrl === 'string' ? requestOrUrl : requestOrUrl.url;
    const url = new URL(raw);
    const path = url.pathname;

    // Кешируем внешние ASR-ассеты (Transformers.js + файлы модели Whisper), игнорируя query-параметры.
    if (url.hostname === 'huggingface.co' || url.hostname === 'cdn.jsdelivr.net') {
      return `${url.origin}${path}`;
    }

    // Для JS/CSS ассетов мы ОБЯЗАНЫ учитывать cache-busting query-параметры (?v=...), чтобы деплои
    // гарантированно доставляли новый код даже при runtime-кешировании в SW.
    if (path.startsWith('/static/')) {
      const isJs = path.endsWith('.js');
      const isCss = path.endsWith('.css');
      const isI18nJson = path.startsWith('/static/i18n/') && path.endsWith('.json');
      if (isJs || isCss || isI18nJson) {
        return `${url.origin}${path}${url.search}`;
      }
      // Остальные static-ассеты могут игнорировать query-параметры.
      return `${url.origin}${path}`;
    }

    // App shell: игнорируем query-параметры.
    if (path === '/' || path.startsWith('/dictation/')) {
      return `${url.origin}${path}`;
    }

    // Медиа диктанта (аудио + коверы): игнорируем query-параметры, чтобы cache-busting (?v=...) не ломал офлайн.
    if (path.startsWith('/api/dictations/') || path.startsWith('/api/dictations_covers/')) {
      return `${url.origin}${path}`;
    }

    // Мультфильмы победы (PNG/аудио через B2) и их конфигурация: игнорируем query-параметры.
    if (path.startsWith('/api/mult/asset/') || path === '/api/mult/config') {
      return `${url.origin}${path}`;
    }

    return typeof requestOrUrl === 'string' ? raw : requestOrUrl;
  } catch (e) {
    return typeof requestOrUrl === 'string' ? requestOrUrl : requestOrUrl;
  }
}

async function staleWhileRevalidateImage(request, event) {
  const cacheKey = normalizeCacheKey(request);
  const cache = await caches.open(RUNTIME_CACHE_UNBOUNDED);

  const cached = await cache.match(cacheKey);
  if (cached) {
    if (event && event.waitUntil) {
      event.waitUntil((async () => {
        try {
          const netRes = await fetch(request);
          if (netRes && netRes.ok) {
            try {
              const cc = (netRes.headers.get('cache-control') || '').toLowerCase();
              const pragma = (netRes.headers.get('pragma') || '').toLowerCase();
              const isNoStore = cc.includes('no-store') || cc.includes('no-cache') || pragma.includes('no-cache');
              if (!isNoStore) {
                await cache.put(cacheKey, netRes.clone());
              }
            } catch (e) {
            }
          }
        } catch (e) {}
      })());
    }
    return cached;
  }

  try {
    const legacyCache = await caches.open(MEDIA_CACHE_PERSIST);
    const legacy = await legacyCache.match(request);
    if (legacy) {
      if (event && event.waitUntil) {
        event.waitUntil((async () => {
          try {
            await cache.put(cacheKey, legacy.clone());
          } catch (e) {
          }
        })());
      }
      return legacy;
    }
  } catch (e) {
  }

  const response = await fetch(request);
  if (response && response.ok) {
    try {
      const cc = (response.headers.get('cache-control') || '').toLowerCase();
      const pragma = (response.headers.get('pragma') || '').toLowerCase();
      const isNoStore = cc.includes('no-store') || cc.includes('no-cache') || pragma.includes('no-cache');
      if (!isNoStore) {
        await cache.put(cacheKey, response.clone());
      }
    } catch (e) {
    }
  }
  return response;
}

function shouldIgnoreSearchFallbackForRequest(request) {
  try {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/' || path.startsWith('/dictation/')) return true;

    // Never ignore search for versioned assets.
    if (path.startsWith('/static/')) {
      const isJs = path.endsWith('.js');
      const isCss = path.endsWith('.css');
      const isI18nJson = path.startsWith('/static/i18n/') && path.endsWith('.json');
      if (isJs || isCss || isI18nJson) return false;
      return true;
    }
    return false;
  } catch (e) {
    return false;
  }
}

function isUnboundedUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    const path = url.pathname;
    if (path === '/library/api/book-cover') return true;
    if (path === '/user/api/avatar') return true;
    return false;
  } catch (e) {
    return false;
  }
}

function isMediaUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    const path = url.pathname;
    if (path.startsWith('/api/dictations/')) return true;
    if (path.startsWith('/api/dictations_covers/')) return true;
    if (path.startsWith('/api/mult/asset/')) return true;
    return false;
  } catch (e) {
    return false;
  }
}

function isImageUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    const path = url.pathname;
    return path === '/library/api/book-cover' || path === '/user/api/avatar';
  } catch (e) {
    return false;
  }
}

function pickCacheNameForRequest(requestOrUrl) {
  try {
    const raw = typeof requestOrUrl === 'string' ? requestOrUrl : requestOrUrl.url;
    if (isMediaUrl(raw)) return MEDIA_CACHE_PERSIST;
    if (isUnboundedUrl(raw)) return RUNTIME_CACHE_UNBOUNDED;
    return RUNTIME_CACHE_BOUNDED;
  } catch (e) {
    return RUNTIME_CACHE_BOUNDED;
  }
}

function shouldHandleRequest(requestUrl) {
  try {
    const url = new URL(requestUrl);
    const path = url.pathname;

    // Разрешаем офлайн-доступ к ASR-ассетам с внешних доменов.
    if (url.hostname === 'huggingface.co') return true;
    if (url.hostname === 'cdn.jsdelivr.net') return true;

    if (path.startsWith('/api/dictations/')) return true;
    if (path.startsWith('/api/mult/asset/')) return true;
    if (path === '/api/mult/config') return true;
    if (path === '/library/api/book-cover') return true;
    if (path === '/user/api/avatar') return true;

    // Страницы диктанта в режиме offline-first + необходимые static-ассеты.
    // Страница диктанта берет предложения из IndexedDB; здесь кешируются только HTML/JS/CSS/медиа.
    if (path.startsWith('/dictation/')) return true;
    if (path.startsWith('/static/')) return true;

    // Главная страница — основной «стол», разрешаем открывать офлайн.
    if (path === '/') return true;

    return false;
  } catch (e) {
    return false;
  }
}

async function cacheFirstBounded(request, event) {
  try {
    const cache = await caches.open(pickCacheNameForRequest(request));

    const hasRange = request.headers && request.headers.has('range');
    const cacheKey = hasRange ? request.url : normalizeCacheKey(request);

    let cached = await cache.match(cacheKey);
    if (!cached && !hasRange && shouldIgnoreSearchFallbackForRequest(request)) {
      cached = await cache.match(request, { ignoreSearch: true });
    }
    if (cached) return cached;

    const response = await fetch(request);
    if (response && response.ok && !hasRange) {
      try {
        await cache.put(cacheKey, response.clone());
      } catch (e) {
      }

      try {
        const rawUrl = request && request.url ? request.url : '';
        if (event && event.waitUntil && isStaticJsOrCssUrl(rawUrl)) {
          const currentKey = (typeof cacheKey === 'string') ? cacheKey : rawUrl;
          event.waitUntil(cleanupOldStaticAssetVersions(cache, currentKey));
        }
      } catch (e) {
      }
    }
    return response;
  } catch (e) {
    try {
      const cache = await caches.open(RUNTIME_CACHE_BOUNDED);
      const cacheKey = normalizeCacheKey(request);
      let cached = await cache.match(cacheKey);
      if (!cached && shouldIgnoreSearchFallbackForRequest(request)) {
        cached = await cache.match(request, { ignoreSearch: true });
      }
      if (cached) return cached;
    } catch (e2) {
      // игнорируем
    }

    return new Response('Offline', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

async function cacheFirstUnbounded(request, event) {
  try {
    const cache = await caches.open(pickCacheNameForRequest(request));

    const cacheKey = normalizeCacheKey(request);
    let cached = await cache.match(cacheKey);
    if (!cached && shouldIgnoreSearchFallbackForRequest(request)) {
      cached = await cache.match(request, { ignoreSearch: true });
    }
    if (cached) return cached;

    const response = await fetch(request);
    if (response && response.ok) {
      try {
        await cache.put(cacheKey, response.clone());
      } catch (e) {
      }

      try {
        const rawUrl = request && request.url ? request.url : '';
        if (event && event.waitUntil && isStaticJsOrCssUrl(rawUrl)) {
          const currentKey = (typeof cacheKey === 'string') ? cacheKey : rawUrl;
          event.waitUntil(cleanupOldStaticAssetVersions(cache, currentKey));
        }
      } catch (e) {
      }
    }
    return response;
  } catch (e) {
    try {
      const cache = await caches.open(RUNTIME_CACHE_UNBOUNDED);
      const cacheKey = normalizeCacheKey(request);
      let cached = await cache.match(cacheKey);
      if (!cached && shouldIgnoreSearchFallbackForRequest(request)) {
        cached = await cache.match(request, { ignoreSearch: true });
      }
      if (cached) return cached;
    } catch (e2) {
      // игнорируем
    }

    return new Response('Offline', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

async function cacheAudioFullFileInBackground(url) {
  try {
    const cache = await caches.open(MEDIA_CACHE_PERSIST);
    const cached = await cache.match(url);
    if (cached) return;

    const response = await fetch(new Request(url, { method: 'GET' }));
    if (response && response.ok) {
      try {
        await cache.put(url, response.clone());
      } catch (e) {
      }
    }
  } catch (e) {
    // игнорируем
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();

  // Минимальный app shell prefetch: чтобы приложение открывалось офлайн даже сразу после обновления SW.
  // Важно: кешируем только URL без build query, которые существуют стабильно.
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(RUNTIME_CACHE_BOUNDED);
      const urls = [
        '/',
        '/static/css/style.css',
        '/static/css/style_color.css',
      ];
      await Promise.all(urls.map(async (url) => {
        try {
          const absolute = new URL(url, self.location.origin).toString();
          const key = normalizeCacheKey(absolute);
          const cached = await cache.match(key);
          if (cached) return;
          const res = await fetch(new Request(url, { method: 'GET' }));
          if (res && res.ok) {
            await cache.put(key, res.clone());
          }
        } catch (e) {
        }
      }));
    } catch (e) {
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      for (const k of keys || []) {
        try {
          const isRuntime = (k || '').startsWith('dictafan-runtime-');
          if (!isRuntime) continue;
          if (k === RUNTIME_CACHE_BOUNDED || k === RUNTIME_CACHE_UNBOUNDED) continue;
          await caches.delete(k);
        } catch (e) {
        }
      }
    } catch (e) {
    }

    // ВАЖНО: не удаляем старые runtime-кеши автоматически.
    // Иначе после деплоя новый SW может удалить app shell (HTML/JS/CSS), и приложение перестанет
    // открываться офлайн до следующего успешного онлайн-прогрева.
    await self.clients.claim();

    // Уведомляем все открытые страницы о том, что SW обновился
    try {
      const buildVersion = CACHE_VERSION;
      await broadcastSwEvent('sw_build_update', { build: buildVersion });
    } catch (e) {
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const reqId = (__swReqSeq += 1);
  let reqPath = '';
  try {
    reqPath = new URL(request.url).pathname || '';
  } catch (e) {
    reqPath = '';
  }

  try {
    const url = new URL(request.url);
    if (url.pathname && url.pathname.endsWith('.map')) {
      const emptyMap = JSON.stringify({
        version: 3,
        sources: [],
        names: [],
        mappings: '',
      });
      event.respondWith(new Response(emptyMap, {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        },
      }));
      return;
    }
  } catch (e) {
  }

  // ASR-ассеты Transformers.js + модели Whisper с внешних CDN.
  // ВАЖНО: раньше эти запросы попадали в cacheFirstBounded, где `await cache.put(response.clone())`
  // перед `return response` заставлял Service Worker полностью буферизовать большой .onnx файл
  // (десятки МБ) до того, как отдать ответ странице. Из-за этого загрузка модели «висела»
  // без прогресса: page не получал поток, а transformators.js ждал событий прогресса.
  // Теперь сетевой ответ возвращается сразу, а кеширование выполняется в фоне через waitUntil,
  // поэтому стрим не блокируется, и модель скачивается до конца.
  try {
    const url = new URL(request.url);
    if (url.hostname === 'huggingface.co' || url.hostname === 'cdn.jsdelivr.net') {
      const label = `sw#${reqId} asr-asset ${reqPath}`;
      swTimeStart(label);
      event.respondWith((async () => {
        try {
          const cacheKey = normalizeCacheKey(request);
          const cache = await caches.open(RUNTIME_CACHE_BOUNDED);

          // Если файл уже закеширован — отдаём из кеша (офлайн-режим).
          let cached = await cache.match(cacheKey);
          if (!cached) {
            cached = await cache.match(request, { ignoreSearch: true });
          }
          if (cached) return cached;

          const netRes = await fetch(request);
          if (netRes && netRes.ok) {
            // Кешируем в фоне, НЕ дожидаясь завершения записи — иначе стрим блокируется.
            if (event && event.waitUntil) {
              event.waitUntil((async () => {
                try {
                  await cache.put(cacheKey, netRes.clone());
                } catch (e) {
                  // Игнорируем ошибки квоты/кеша: модель всё равно уйдёт в HTTP-кеш браузера.
                }
              })());
            }
            return netRes;
          }
          if (netRes) return netRes;
        } catch (e) {
        }

        return new Response('Offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })().finally(() => {
        swTimeEnd(label);
      }));
      return;
    }
  } catch (e) {
  }

  // Коверы диктантов тоже должны работать офлайн (MEDIA_CACHE_PERSIST).
  try {
    const url = new URL(request.url);
    if (url.pathname && url.pathname.startsWith('/api/dictations_covers/')) {
      const label = `sw#${reqId} dictations_covers ${reqPath}`;
      swTimeStart(label);
      event.respondWith((async () => {
        try {
          const cache = await caches.open(MEDIA_CACHE_PERSIST);
          const cacheKey = normalizeCacheKey(request);

          let cached = await cache.match(cacheKey);
          if (cached) return cached;

          // Если закешировано без query (старые версии) — подстрахуемся.
          cached = await cache.match(request, { ignoreSearch: true });
          if (cached) {
            try {
              await cache.put(cacheKey, cached.clone());
            } catch (e) {
            }
            return cached;
          }

          const netRes = await fetch(request);
          if (netRes && netRes.ok) {
            try {
              await cache.put(cacheKey, netRes.clone());
            } catch (e) {
            }
            return netRes;
          }

          if (netRes) return netRes;
        } catch (e) {
        }

        return new Response('Offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })().finally(() => {
        swTimeEnd(label);
      }));
      return;
    }
  } catch (e) {
  }

  // i18n словари: строго network-first по точному URL (с ?v=), без ignoreSearch fallback.
  // Иначе можно получить устаревший словарь (без новых ключей) даже после смены build.
  try {
    const url = new URL(request.url);
    if (url.pathname && url.pathname.startsWith('/static/i18n/') && url.pathname.endsWith('.json')) {
      const label = `sw#${reqId} i18n ${reqPath}`;
      swTimeStart(label);
      event.respondWith((async () => {
        try {
          const cache = await caches.open(RUNTIME_CACHE_BOUNDED);
          const cacheKey = normalizeCacheKey(request);

          try {
            const netRes = await fetch(request);
            if (netRes && netRes.ok) {
              try {
                await cache.put(cacheKey, netRes.clone());
              } catch (e) {
              }
              return netRes;
            }
            if (netRes) return netRes;
          } catch (e) {
          }

          try {
            const cached = await cache.match(cacheKey);
            if (cached) return cached;
          } catch (e) {
          }
        } catch (e) {
        }

        return new Response('Offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })().finally(() => {
        swTimeEnd(label);
      }));
      return;
    }
  } catch (e) {
  }

  // PNG/аудио мультфильмов победы (B2 через /api/mult/asset/*): cache-first в постоянном
  // медиа-кеше. Файлы меняются редко, а при загрузке нового файла имя обычно другое.
  try {
    const url = new URL(request.url);
    if (url.pathname && url.pathname.startsWith('/api/mult/asset/')) {
      const label = `sw#${reqId} mult-asset ${reqPath}`;
      swTimeStart(label);
      event.respondWith((async () => {
        try {
          const cache = await caches.open(MEDIA_CACHE_PERSIST);
          const cacheKey = normalizeCacheKey(request);

          let cached = await cache.match(cacheKey);
          if (cached) return cached;

          // Подстраховка: если закешировано с query или без.
          cached = await cache.match(request, { ignoreSearch: true });
          if (cached) {
            try {
              await cache.put(cacheKey, cached.clone());
            } catch (e) {
            }
            return cached;
          }

          const netRes = await fetch(request);
          if (netRes && netRes.ok) {
            try {
              await cache.put(cacheKey, netRes.clone());
            } catch (e) {
            }
            return netRes;
          }

          if (netRes) return netRes;
        } catch (e) {
        }

        return new Response('Offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })().finally(() => {
        swTimeEnd(label);
      }));
      return;
    }
  } catch (e) {
  }

  // Конфигурация мультфильмов (/api/mult/config): network-first.
  // При онлайне всегда берём свежую версию с сервера и обновляем кеш;
  // при офлайне отдаём кеш (плюс fallback на localStorage делает сам mult_manager.js).
  try {
    const url = new URL(request.url);
    if (url.pathname && url.pathname === '/api/mult/config') {
      const label = `sw#${reqId} mult-config ${reqPath}`;
      swTimeStart(label);
      event.respondWith((async () => {
        try {
          const cache = await caches.open(RUNTIME_CACHE_BOUNDED);
          const cacheKey = normalizeCacheKey(request);

          try {
            const netRes = await fetch(request);
            if (netRes && netRes.ok) {
              try {
                await cache.put(cacheKey, netRes.clone());
              } catch (e) {
              }
              return netRes;
            }
            if (netRes) return netRes;
          } catch (e) {
          }

          try {
            const cached = await cache.match(cacheKey);
            if (cached) return cached;
            const cachedNoQuery = await cache.match(request, { ignoreSearch: true });
            if (cachedNoQuery) return cachedNoQuery;
          } catch (e) {
          }
        } catch (e) {
        }

        return new Response('Offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })().finally(() => {
        swTimeEnd(label);
      }));
      return;
    }
  } catch (e) {
  }

  if (!shouldHandleRequest(request.url)) return;

  // Для app shell навигации (HTML) используем network-first,
  // чтобы после деплоя не показывать целиком старую версию из кеша.
  try {
    const url = new URL(request.url);
    const isAppShellNav = (request.mode === 'navigate')
      && (url.origin === self.location.origin)
      && (url.pathname === '/' || url.pathname.startsWith('/dictation/'));
    if (isAppShellNav) {
      const label = `sw#${reqId} nav ${reqPath}`;
      swTimeStart(label);
      event.respondWith((async () => {
        try {
          return await networkFirstAppShell(request, event);
        } finally {
          swTimeEnd(label);
        }
      })());
      return;
    }
  } catch (e) {
  }

  if (isImageUrl(request.url)) {
    const label = `sw#${reqId} image ${reqPath}`;
    swTimeStart(label);
    event.respondWith((async () => {
      try {
        return await staleWhileRevalidateImage(request, event);
      } finally {
        swTimeEnd(label);
      }
    })());
    return;
  }

  // Для Range-запросов (часто для <audio>) отдаём 206 Partial Content из кеша.
  const hasRange = request.headers && request.headers.has('range');
  if (hasRange && request.url.includes('/api/dictations/')) {
    // все аудио должны быть из кеша
    // Range-запросы для аудио тоже должны быть только из кеша.
    const label = `sw#${reqId} dictations-range ${reqPath}`;
    swTimeStart(label);
    event.respondWith((async () => {
      try {
        const cache = await caches.open(MEDIA_CACHE_PERSIST);
        const cached = await cache.match(request.url);
        if (cached) {
          try {
            const rangeHeader = request.headers.get('range');
            if (!rangeHeader) return cached;

            const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
            if (!m) return cached;

            const fullBlob = await cached.clone().blob();
            const size = fullBlob.size || 0;

            let start = m[1] ? parseInt(m[1], 10) : NaN;
            let end = m[2] ? parseInt(m[2], 10) : NaN;

            if (isNaN(start)) {
              // bytes=-N (суффикс)
              const suffix = isNaN(end) ? 0 : end;
              start = Math.max(0, size - suffix);
              end = size > 0 ? size - 1 : 0;
            } else {
              if (isNaN(end) || end >= size) end = size > 0 ? size - 1 : 0;
            }

            if (size <= 0 || start < 0 || start >= size || end < start) {
              return new Response('Range Not Satisfiable', {
                status: 416,
                headers: {
                  'Content-Range': `bytes */${size}`,
                  'Content-Type': 'text/plain; charset=utf-8'
                }
              });
            }

            const chunk = fullBlob.slice(start, end + 1);
            const headers = new Headers();
            const ct = cached.headers.get('content-type') || cached.headers.get('Content-Type') || 'audio/mpeg';
            headers.set('Content-Type', ct);
            headers.set('Accept-Ranges', 'bytes');
            headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
            headers.set('Content-Length', String((end - start + 1) || 0));

            return new Response(chunk, { status: 206, headers });
          } catch (e) {
            // Если не получилось собрать range-ответ, отдаём полный кешированный ответ
            return cached;
          }
        }

        // Если /api/dictations отсутствует в кеше, разрешаем сетевой fallback и кладём в кеш для будущей офлайн-работы.
        try {
          const u = new URL(request.url);
          if (u.pathname && u.pathname.startsWith('/api/dictations/')) {
            const netRes = await fetch(request);
            if (netRes && netRes.ok) {
              try {
                await cache.put(request.url, netRes.clone());
              } catch (e) {
              }
              return netRes;
            }

            // ВАЖНО: если сеть ответила (даже ошибкой), возвращаем этот ответ.
            // Не маскируем реальные backend-коды синтетическим Offline 503.
            if (netRes) {
              return netRes;
            }
          }
        } catch (e) {
        }
      } catch (e) {
        // игнорируем
      }
      return new Response('Offline', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    })().finally(() => {
      swTimeEnd(label);
    }));
    return;
  }

  // все аудио должны быть из кеша
  // Диктант должен уметь работать полностью офлайн.
  try {
    const url = new URL(request.url);
    if (url.pathname && url.pathname.startsWith('/api/dictations/')) {
      const label = `sw#${reqId} dictations ${reqPath}`;
      swTimeStart(label);
      event.respondWith((async () => {
        try {
          const cache = await caches.open(MEDIA_CACHE_PERSIST);
          const cached = await cache.match(request.url);
          if (cached) return cached;

          // /api/dictations: если ещё не закешировано, берём из сети и кладём в кеш.
          const netRes = await fetch(request);
          if (netRes && netRes.ok) {
            try {
              await cache.put(request.url, netRes.clone());
            } catch (e) {
            }
            return netRes;
          }

          // ВАЖНО: если сеть ответила (даже ошибкой), возвращаем этот ответ.
          // Не маскируем реальные backend-коды синтетическим Offline 503.
          if (netRes) {
            return netRes;
          }
        } catch (e) {
        }
        return new Response('Offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })().finally(() => {
        swTimeEnd(label);
      }));
      return;
    }
  } catch (e) {
  }

  if (isUnboundedUrl(request.url)) {
    const label = `sw#${reqId} unbounded ${reqPath}`;
    swTimeStart(label);
    event.respondWith((async () => {
      try {
        return await cacheFirstUnbounded(request, event);
      } finally {
        swTimeEnd(label);
      }
    })());
  } else {
    const label = `sw#${reqId} bounded ${reqPath}`;
    swTimeStart(label);
    event.respondWith((async () => {
      try {
        return await cacheFirstBounded(request, event);
      } finally {
        swTimeEnd(label);
      }
    })());
  }
});

async function clearRuntimeCache() {
  await Promise.all([
    caches.delete(RUNTIME_CACHE_BOUNDED),
    caches.delete(RUNTIME_CACHE_UNBOUNDED),
  ]);
  return { cleared: true };
}

async function clearAppShellCacheEntries() {
  const cachesToScan = [RUNTIME_CACHE_BOUNDED, RUNTIME_CACHE_UNBOUNDED];
  let deleted = 0;
  for (const cacheName of cachesToScan) {
    try {
      const cache = await caches.open(cacheName);
      const keys = await cache.keys();
      for (const req of keys) {
        try {
          const url = new URL(req.url);
          const path = url.pathname;

          const shouldDelete =
            path === '/' ||
            path === '/sw.js' ||
            path === '/manifest.json' ||
            path.startsWith('/static/') ||
            path.startsWith('/private') ||
            path.startsWith('/library') ||
            path.startsWith('/desk') ||
            path.startsWith('/dictation/') ||
            path === '/dictation' ||
            path === '/login' ||
            path === '/logout';

          if (shouldDelete) {
            const ok = await cache.delete(req);
            if (ok) deleted += 1;
          }
        } catch (e) {
        }
      }
    } catch (e) {
    }
  }
  return { deleted };
}

async function prefetchUrls(urls) {
  let fetched = 0;
  let skipped = 0;
  let failed = 0;

  for (const url of urls || []) {
    try {
      if (!url || typeof url !== 'string') {
        failed += 1;
        continue;
      }

      const absolute = new URL(url, self.location.origin).toString();
      const normalizedKey = normalizeCacheKey(absolute);
      const cacheName = pickCacheNameForRequest(absolute);
      const cache = await caches.open(cacheName);

      const cached = await cache.match(normalizedKey);
      if (cached) {
        skipped += 1;
        continue;
      }

      const res = await fetch(new Request(url, { method: 'GET' }));
      if (res && res.ok) {
        try {
          await cache.put(normalizedKey, res.clone());
        } catch (e) {
        }
        fetched += 1;
      } else {
        failed += 1;
      }
    } catch (e) {
      failed += 1;
    }
  }

  return { fetched, skipped, failed, total: (urls || []).length };
}

async function prefetchUrlsStrict(urls, options = {}) {
  let fetched = 0;
  let skipped = 0;
  let failed = 0;

  const failedUrls = [];
  void (options);

  for (const url of urls || []) {
    try {
      if (!url || typeof url !== 'string') {
        failed += 1;
        continue;
      }

      const absolute = new URL(url, self.location.origin).toString();
      const normalizedKey = normalizeCacheKey(absolute);
      const cacheName = pickCacheNameForRequest(absolute);
      const cache = await caches.open(cacheName);

      const cached = await cache.match(normalizedKey);
      if (cached) {
        skipped += 1;
        continue;
      }

      const res = await fetch(new Request(url, { method: 'GET' }));
      if (res && res.ok) {
        try {
          await cache.put(normalizedKey, res.clone());
        } catch (e) {
        }
        fetched += 1;
      } else {
        failed += 1;
        if (failedUrls.length < 10) {
          const status = res ? res.status : 'no_response';
          failedUrls.push(`${absolute} (status ${status})`);
        }
      }
    } catch (e) {
      failed += 1;
      if (failedUrls.length < 10) {
        const msg = e && e.message ? e.message : String(e);
        try {
          const absolute = new URL(url, self.location.origin).toString();
          failedUrls.push(`${absolute} (error ${msg})`);
        } catch (e2) {
          failedUrls.push(`${String(url)} (error ${msg})`);
        }
      }
    }
  }

  const ok = failed === 0;
  return {
    ok,
    fetched,
    skipped,
    failed,
    total: (urls || []).length,
    failedUrls,
  };
}

async function checkUrlsInCache(urls) {
  const missing = [];
  for (const url of urls || []) {
    try {
      if (!url || typeof url !== 'string') {
        missing.push(String(url));
        continue;
      }
      const absolute = new URL(url, self.location.origin).toString();
      const normalizedKey = normalizeCacheKey(absolute);
      const cacheName = pickCacheNameForRequest(absolute);
      const cache = await caches.open(cacheName);
      const cached = (await cache.match(normalizedKey)) || (await cache.match(absolute));
      if (!cached) missing.push(absolute);
    } catch (e) {
      missing.push(String(url));
    }
  }
  return { ok: missing.length === 0, missing, total: (urls || []).length };
}

async function purgeDictationFromMediaCache(dictationId) {
  // Удаляем /api/dictations/dict_123/... из постоянного медиа-кеша.
  const cache = await caches.open(MEDIA_CACHE_PERSIST);
  const keys = await cache.keys();

  const dictKey = String(dictationId || '').trim();
  if (!dictKey) return { deleted: 0, dictationId: dictKey };

  const numericId = dictKey.startsWith('dict_')
    ? dictKey.replace(/^dict_/, '')
    : dictKey;

  let deleted = 0;
  for (const req of keys) {
    try {
      const url = new URL(req.url);
      const path = url.pathname;

      // Аудио: /api/dictations/dict_123/...
      if (path.startsWith(`/api/dictations/${dictKey}/`)) {
        const ok = await cache.delete(req);
        if (ok) deleted += 1;
        continue;
      }

      // Обложка: /api/dictations_covers/<id>.webp + версионированные /api/dictations_covers/<id>_<ts>.webp
      if (
        path === `/api/dictations_covers/${numericId}.webp` ||
        path === `/api/dictations_covers/${dictKey}.webp` ||
        path.startsWith(`/api/dictations_covers/${numericId}_`) ||
        path.startsWith(`/api/dictations_covers/${dictKey}_`)
      ) {
        const ok = await cache.delete(req);
        if (ok) deleted += 1;
        continue;
      }
    } catch (e) {
      // игнорируем
    }
  }

  return { deleted, dictationId: dictKey };
}

async function purgeDictationCoverFromMediaCache(dictationId) {
  // Удаляем ТОЛЬКО обложку /api/dictations_covers/<id>.webp из медиа-кеша.
  // Аудио /api/dictations/dict_123/... НЕ трогаем — оно нужно для фоновой
  // загрузки на B2, которая запускается сразу после очистки ковера.
  const cache = await caches.open(MEDIA_CACHE_PERSIST);
  const keys = await cache.keys();

  const dictKey = String(dictationId || '').trim();
  if (!dictKey) return { deleted: 0, dictationId: dictKey };

  const numericId = dictKey.startsWith('dict_')
    ? dictKey.replace(/^dict_/, '')
    : dictKey;

  let deleted = 0;
  for (const req of keys) {
    try {
      const path = new URL(req.url).pathname;

      // Обложка: /api/dictations_covers/<id>.webp + версионированные /api/dictations_covers/<id>_<ts>.webp
      if (
        path === `/api/dictations_covers/${numericId}.webp` ||
        path === `/api/dictations_covers/${dictKey}.webp` ||
        path.startsWith(`/api/dictations_covers/${numericId}_`) ||
        path.startsWith(`/api/dictations_covers/${dictKey}_`)
      ) {
        const ok = await cache.delete(req);
        if (ok) deleted += 1;
      }
    } catch (e) {
      // игнорируем
    }
  }

  return { deleted, dictationId: dictKey };
}

async function promoteDraftDictationCache(fromDictationId, toDictationId) {
  // Дублируем черновое аудио в кеше, не обращаясь к сети:
  // источник: /api/dictations/<fromId>/<lang>/<file>
  // назначение: /api/dictations/<toId>/<lang>/<file>
  const cache = await caches.open(MEDIA_CACHE_PERSIST);
  const keys = await cache.keys();

  const fromId = String(fromDictationId || '').trim();
  const toIdRaw = String(toDictationId || '').trim();
  const toId = toIdRaw.startsWith('dict_') ? toIdRaw : `dict_${toIdRaw}`;

  const fromPrefix = `/api/dictations/${fromId}/`;
  const toFinalPrefix = `/api/dictations/${toId}/`;

  const toNumeric = toId.replace(/^dict_/, '');
  const fromCoverPath = `/api/dictations_covers/${fromId}.webp`;
  const toCoverPath = `/api/dictations_covers/${toNumeric}.webp`;

  let copiedFinal = 0;
  let copiedCover = 0;

  for (const req of keys) {
    try {
      const url = new URL(req.url);
      const path = url.pathname;
      if (path.startsWith(fromPrefix)) {
        const nextFinal = path.replace(fromPrefix, toFinalPrefix);

        const fromUrl = new URL(path, self.location.origin).toString();
        const finalUrl = new URL(nextFinal, self.location.origin).toString();

        try {
          const res = await cache.match(fromUrl);
          if (res) {
            await cache.put(finalUrl, res.clone());
            copiedFinal += 1;
          }
        } catch (e) {
          // игнорируем
        }
        continue;
      }
    } catch (e) {
      // игнорируем
    }
  }

  // Превращаем обложку черновика: из overlay-ключа в numeric-ключ диктанта.
  try {
    const fromCoverUrl = new URL(fromCoverPath, self.location.origin).toString();
    const cachedCover = await cache.match(fromCoverUrl);
    if (cachedCover) {
      const toCoverUrl = new URL(toCoverPath, self.location.origin).toString();
      await cache.put(toCoverUrl, cachedCover.clone());
      copiedCover += 1;
    }
  } catch (e) {
    // игнорируем
  }

  return { copiedFinal, copiedCover, fromId, toId };
}

async function purgeBookCoverFromMediaCache(bookId) {
  // Обложка книги кешируется в RUNTIME_CACHE_UNBOUNDED (staleWhileRevalidateImage)
  // с query-параметрами (?book_id=...&filename=...). Удаляем ВСЕ варианты для книги,
  // включая legacy MEDIA_CACHE_PERSIST (старые версии SW складывали туда).
  const bookKey = String(bookId || '').trim();
  if (!bookKey) return { deleted: 0, bookId: bookKey };

  let deleted = 0;
  for (const cacheName of [RUNTIME_CACHE_UNBOUNDED, MEDIA_CACHE_PERSIST]) {
    try {
      const cache = await caches.open(cacheName);
      const keys = await cache.keys();
      for (const req of keys) {
        try {
          const url = new URL(req.url);
          if (url.pathname === '/library/api/book-cover' && url.searchParams.get('book_id') === bookKey) {
            const ok = await cache.delete(req);
            if (ok) deleted += 1;
          }
        } catch (e) {
          // игнорируем
        }
      }
    } catch (e) {
      // игнорируем
    }
  }

  return { deleted, bookId: bookKey };
}

async function purgeAvatarFromMediaCache(userId) {
  // Аватар кешируется в RUNTIME_CACHE_UNBOUNDED (staleWhileRevalidateImage)
  // с query-параметрами (?user_id=...&size=...&filename=...). Удаляем ВСЕ варианты.
  const userKey = String(userId || '').trim();
  if (!userKey) return { deleted: 0, userId: userKey };

  let deleted = 0;
  for (const cacheName of [RUNTIME_CACHE_UNBOUNDED, MEDIA_CACHE_PERSIST]) {
    try {
      const cache = await caches.open(cacheName);
      const keys = await cache.keys();
      for (const req of keys) {
        try {
          const url = new URL(req.url);
          if (url.pathname === '/user/api/avatar' && url.searchParams.get('user_id') === userKey) {
            const ok = await cache.delete(req);
            if (ok) deleted += 1;
          }
        } catch (e) {
          // игнорируем
        }
      }
    } catch (e) {
      // игнорируем
    }
  }

  return { deleted, userId: userKey };
}

// ===== Офлайн-очередь обновления профиля (current_learning) =====
// Когда пользователь меняет «язык оригинала» на рабочем столе, клиент применяет
// изменение сразу (оптимистично), а Service Worker гарантирует доставку PUT
// /user/api/profile на сервер. Если сети нет — запись сохраняется в IndexedDB
// и отправляется через Background Sync, как только интернет появится.

const SW_SYNC_DB_NAME = 'dictafan_sw_sync';
const SW_SYNC_DB_VERSION = 1;
const SW_SYNC_STORE = 'profile_queue';
const SW_PROFILE_SYNC_TAG = 'profile-update-sync';

function openSwSyncDb() {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(SW_SYNC_DB_NAME, SW_SYNC_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SW_SYNC_STORE)) {
          db.createObjectStore(SW_SYNC_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('idb_open_failed'));
    } catch (e) {
      reject(e);
    }
  });
}

function swQueuePut(record) {
  return new Promise((resolve, reject) => {
    openSwSyncDb()
      .then((db) => {
        try {
          const tx = db.transaction(SW_SYNC_STORE, 'readwrite');
          tx.objectStore(SW_SYNC_STORE).put(record);
          tx.oncomplete = () => { try { db.close(); } catch (e) {} resolve(); };
          tx.onerror = () => { try { db.close(); } catch (e) {} reject(tx.error || new Error('idb_put_failed')); };
          tx.onabort = () => { try { db.close(); } catch (e) {} reject(tx.error || new Error('idb_put_aborted')); };
        } catch (e) {
          try { db.close(); } catch (e2) {}
          reject(e);
        }
      })
      .catch(reject);
  });
}

function swQueueGetAll() {
  return new Promise((resolve, reject) => {
    openSwSyncDb()
      .then((db) => {
        try {
          const tx = db.transaction(SW_SYNC_STORE, 'readonly');
          const req = tx.objectStore(SW_SYNC_STORE).getAll();
          req.onsuccess = () => { try { db.close(); } catch (e) {} resolve(req.result || []); };
          req.onerror = () => { try { db.close(); } catch (e) {} reject(req.error || new Error('idb_get_failed')); };
        } catch (e) {
          try { db.close(); } catch (e2) {}
          reject(e);
        }
      })
      .catch(reject);
  });
}

function swQueueDelete(key) {
  return new Promise((resolve, reject) => {
    openSwSyncDb()
      .then((db) => {
        try {
          const tx = db.transaction(SW_SYNC_STORE, 'readwrite');
          tx.objectStore(SW_SYNC_STORE).delete(key);
          tx.oncomplete = () => { try { db.close(); } catch (e) {} resolve(); };
          tx.onerror = () => { try { db.close(); } catch (e) {} reject(tx.error || new Error('idb_delete_failed')); };
          tx.onabort = () => { try { db.close(); } catch (e) {} reject(tx.error || new Error('idb_delete_aborted')); };
        } catch (e) {
          try { db.close(); } catch (e2) {}
          reject(e);
        }
      })
      .catch(reject);
  });
}

function registerProfileSync() {
  try {
    if (self.registration && 'sync' in self.registration) {
      return self.registration.sync.register(SW_PROFILE_SYNC_TAG);
    }
  } catch (e) {
  }
  return Promise.resolve();
}

async function flushProfileQueue() {
  let records = [];
  try {
    records = await swQueueGetAll();
  } catch (e) {
    return;
  }

  let pending = false;
  for (const rec of records || []) {
    if (!rec || !rec.token || !rec.payload || typeof rec.payload.current_learning !== 'string') {
      try { await swQueueDelete(rec && rec.key); } catch (e) {}
      continue;
    }

    let res = null;
    let ok = false;
    try {
      res = await fetch('/user/api/profile', {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${rec.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(rec.payload)
      });
      ok = res.ok;
    } catch (e) {
      ok = false;
    }

    if (ok) {
      try { await swQueueDelete(rec.key); } catch (e) {}
    } else if (res && (res.status === 401 || res.status === 403 || res.status === 422)) {
      // Токен недействителен или данные невалидны — хранить запись нет смысла.
      try { await swQueueDelete(rec.key); } catch (e) {}
    } else {
      pending = true;
    }
  }

  if (pending) {
    await registerProfileSync();
  }
}

async function enqueueProfileUpdate(data) {
  const token = String(data && data.token ? data.token : '').trim();
  const payload = data && data.payload && typeof data.payload === 'object' ? data.payload : null;
  if (!token || !payload || typeof payload.current_learning !== 'string') return { ok: false };

  const key = 'profile_' + Date.now() + '_' + Math.floor(Math.random() * 1e6);
  await swQueuePut({ key, token, payload, ts: Date.now() });

  // Пробуем отправить сразу (если есть сеть).
  await flushProfileQueue();
  // На случай, если сейчас офлайн — регистрируем Background Sync.
  await registerProfileSync();

  return { ok: true };
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  const { action, requestId } = data;

  const respond = (payload) => {
    try {
      if (event.ports && event.ports[0]) {
        event.ports[0].postMessage({ requestId, ...payload });
      }
    } catch (e) {
      // игнорируем
    }
  };

  (async () => {
    try {
      if (action === 'purgeDictation') {
        const res = await purgeDictationFromMediaCache(data.dictationId);
        respond({ success: true, result: res });
        return;
      }

      if (action === 'promoteDraftCache') {
        const res = await promoteDraftDictationCache(data.fromDictationId, data.toDictationId);
        respond({ success: true, result: res });
        return;
      }

      if (action === 'cacheClear') {
        const res = await clearRuntimeCache();
        respond({ success: true, result: res });
        return;
      }

      if (action === 'cacheClearAppShell') {
        const res = await clearAppShellCacheEntries();
        respond({ success: true, result: res });
        return;
      }

      if (action === 'prefetch') {
        const urls = Array.isArray(data.urls) ? data.urls : [];
        const res = await prefetchUrls(urls);
        respond({ success: true, result: res });
        return;
      }

      if (action === 'prefetchStrict') {
        const urls = Array.isArray(data.urls) ? data.urls : [];
        const res = await prefetchUrlsStrict(urls, { ignoreLimit: !!data.ignoreLimit });
        if (res.ok) {
          respond({ success: true, result: res });
        } else {
          respond({ success: false, error: 'prefetch_failed', result: res });
        }
        return;
      }

      if (action === 'purgeDictationCover') {
        const res = await purgeDictationCoverFromMediaCache(data.dictationId);
        respond({ success: true, result: res });
        return;
      }

      if (action === 'purgeBookCover') {
        const res = await purgeBookCoverFromMediaCache(data.bookId);
        respond({ success: true, result: res });
        return;
      }

      if (action === 'purgeAvatar') {
        const res = await purgeAvatarFromMediaCache(data.userId);
        respond({ success: true, result: res });
        return;
      }

      if (action === 'checkCached') {
        const urls = Array.isArray(data.urls) ? data.urls : [];
        const res = await checkUrlsInCache(urls);
        respond({ success: true, result: res });
        return;
      }

      if (action === 'saveQueueCleanup') {
        // SW просто подтверждает получение — cleanup уже сделан на клиенте
        respond({ success: true });
        return;
      }

      if (action === 'queueProfileUpdate') {
        const result = await enqueueProfileUpdate(data);
        respond({ success: true, result });
        return;
      }

      if (action === 'flushProfileQueue') {
        await flushProfileQueue();
        respond({ success: true });
        return;
      }

      respond({ success: false, error: 'unknown_action' });
    } catch (e) {
      respond({ success: false, error: String(e) });
    }
  })();
});

// Background Sync: когда интернет снова появляется, отправляем накопленные
// обновления профиля (current_learning) на сервер.
self.addEventListener('sync', (event) => {
  if (event.tag === SW_PROFILE_SYNC_TAG) {
    event.waitUntil(flushProfileQueue());
  }
});
