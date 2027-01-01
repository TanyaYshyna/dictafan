"""
Серверный движок TinyASR: ctypes-обёртка над C API (libtinyasr.so).

Модели лениво скачиваются с Hugging Face (см. static/data/tinyasr_packages.json),
распаковываются gzip и кэшируются в локальной директории. Загруженные в память модели
хранятся в модульном кэше {package_key -> handle} с ограничением по количеству
одновременно загруженных моделей (LRU-выгрузка).

Логирование — диагностическое, БЕЗ аудио и транскриптов: язык, пакет, время загрузки
модели, время распознавания, длительность аудио, переиспользование, число загруженных
моделей, выгрузки, ошибки.
"""
import ctypes
import gzip
import logging
import os
import shutil
import threading
import time
import urllib.request

from helpers import tinyasr_data

logger = logging.getLogger('tinyasr')

# ---------------------------------------------------------------------------
# Конфигурация из переменных окружения
# ---------------------------------------------------------------------------
TINYASR_SERVER_ENABLED = os.getenv('TINYASR_SERVER_ENABLED', '1') not in ('0', 'false', 'False', 'no')
TINYASR_MODEL_DIR = os.getenv('TINYASR_MODEL_DIR', '/tmp/tinyasr_models')
TINYASR_THREADS = int(os.getenv('TINYASR_THREADS', '2') or '2')
TINYASR_MAX_LOADED_MODELS = int(os.getenv('TINYASR_MAX_LOADED_MODELS', '2') or '2')

_LIB_NAME = os.getenv('TINYASR_LIB_PATH', 'libtinyasr.so')

# ---------------------------------------------------------------------------
# Загрузка разделяемой библиотеки (опционально — чтобы сервер мог работать и без неё)
# ---------------------------------------------------------------------------
_lib = None
_lib_error = None
try:
    _lib = ctypes.CDLL(_LIB_NAME)
except Exception as e:  # pragma: no cover - зависит от окружения
    _lib_error = str(e)
    logger.warning('TinyASR: библиотека %s не загружена (%s). Серверный режим недоступен.',
                   _LIB_NAME, _lib_error)


def is_available():
    return TINYASR_SERVER_ENABLED and _lib is not None


# ---------------------------------------------------------------------------
# Кэш распакованных файлов и загруженных моделей
# ---------------------------------------------------------------------------
_model_cache = {}      # package_key -> ctypes handle (указатель tinyasr_models*)
_model_cache_lock = threading.Lock()
_model_last_used = {}  # package_key -> timestamp

_download_lock = threading.Lock()


def _ensure_dir():
    try:
        os.makedirs(TINYASR_MODEL_DIR, exist_ok=True)
    except Exception:
        pass


def _download_and_gunzip(url, dest_path):
    """Скачивает url (.gz) и распаковывает в dest_path. Возвращает dest_path."""
    tmp_gz = dest_path + '.gz.download'
    try:
        with urllib.request.urlopen(url, timeout=120) as resp, open(tmp_gz, 'wb') as out:
            shutil.copyfileobj(resp, out)
        with gzip.open(tmp_gz, 'rb') as fin, open(dest_path, 'wb') as fout:
            shutil.copyfileobj(fin, fout)
        return dest_path
    finally:
        try:
            if os.path.exists(tmp_gz):
                os.unlink(tmp_gz)
        except Exception:
            pass


def ensure_model_file(pkg):
    """Возвращает путь к распакованному .tzf файлу пакета (скачивая при необходимости)."""
    _ensure_dir()
    key = pkg['key']
    dest = os.path.join(TINYASR_MODEL_DIR, pkg['file'])
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest

    with _download_lock:
        if os.path.exists(dest) and os.path.getsize(dest) > 0:
            return dest
        url = tinyasr_data.get_model_gz_url(pkg)
        logger.info('tinyasr: загружаю модель %s из %s', key, url)
        _download_and_gunzip(url, dest)
        logger.info('tinyasr: модель %s готова (%d байт)', key, os.path.getsize(dest))
        return dest


def ensure_helper_file(name):
    """Возвращает путь к распакованному файлу вспомогательной модели (silero_vad и т.п.)."""
    _ensure_dir()
    helper = tinyasr_data.get_helper(name)
    if not helper:
        return None
    dest = os.path.join(TINYASR_MODEL_DIR, helper['file'])
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest

    with _download_lock:
        if os.path.exists(dest) and os.path.getsize(dest) > 0:
            return dest
        url = tinyasr_data.get_helper_gz_url(name)
        logger.info('tinyasr: загружаю хелпер %s из %s', name, url)
        _download_and_gunzip(url, dest)
        return dest


def _configure_signatures():
    """Устанавливает argtypes/restype для C API. Вызывается один раз."""
    if _lib is None or getattr(_lib, '_tinyasr_signatures_set', False):
        return

    # uint32_t tinyasr_version(void);
    _lib.tinyasr_version.argtypes = []
    _lib.tinyasr_version.restype = ctypes.c_uint32

    # tinyasr_models *tinyasr_load_file(const char *model, const char *vad, char *err, size_t err_len);
    _lib.tinyasr_load_file.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_size_t]
    _lib.tinyasr_load_file.restype = ctypes.c_void_p

    # void tinyasr_set_threads(tinyasr_models *m, uint32_t n);
    _lib.tinyasr_set_threads.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
    _lib.tinyasr_set_threads.restype = None

    # int tinyasr_set_para_file(tinyasr_models *m, const char *path, char *err, size_t err_len);
    _lib.tinyasr_set_para_file.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_size_t]
    _lib.tinyasr_set_para_file.restype = ctypes.c_int

    # tinyasr_file *tinyasr_file_new(tinyasr_models *m, const char *lang, uint32_t beam, char *err, size_t err_len);
    _lib.tinyasr_file_new.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32, ctypes.c_char_p, ctypes.c_size_t]
    _lib.tinyasr_file_new.restype = ctypes.c_void_p

    # void tinyasr_file_push(tinyasr_file *f, const float *pcm, size_t n);
    _lib.tinyasr_file_push.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_float), ctypes.c_size_t]
    _lib.tinyasr_file_push.restype = None

    # const char *tinyasr_file_next(tinyasr_file *f);
    _lib.tinyasr_file_next.argtypes = [ctypes.c_void_p]
    _lib.tinyasr_file_next.restype = ctypes.c_char_p

    # void tinyasr_file_finish(tinyasr_file *f);
    _lib.tinyasr_file_finish.argtypes = [ctypes.c_void_p]
    _lib.tinyasr_file_finish.restype = None

    # void tinyasr_file_free(tinyasr_file *f);
    _lib.tinyasr_file_free.argtypes = [ctypes.c_void_p]
    _lib.tinyasr_file_free.restype = None

    # void tinyasr_free(tinyasr_models *m);
    _lib.tinyasr_free.argtypes = [ctypes.c_void_p]
    _lib.tinyasr_free.restype = None

    _lib._tinyasr_signatures_set = True


def _load_model(pkg):
    """Загружает модель пакета в память (с кэшем). Возвращает handle."""
    key = pkg['key']
    with _model_cache_lock:
        if key in _model_cache:
            _model_last_used[key] = time.time()
            return _model_cache[key]

    if _lib is None:
        raise RuntimeError('TinyASR library not available: ' + (_lib_error or 'unknown'))

    _configure_signatures()

    model_path = ensure_model_file(pkg)
    vad_path = ensure_helper_file('silero_vad')
    if not vad_path:
        raise RuntimeError('silero_vad helper missing')

    t0 = time.time()
    err = ctypes.create_string_buffer(512)
    handle = _lib.tinyasr_load_file(
        model_path.encode('utf-8'),
        vad_path.encode('utf-8'),
        err,
        len(err),
    )
    if not handle:
        raise RuntimeError('tinyasr_load_file failed: ' + err.value.decode('utf-8', 'replace'))

    if TINYASR_THREADS and TINYASR_THREADS > 0:
        _lib.tinyasr_set_threads(handle, TINYASR_THREADS)

    para_path = ensure_helper_file('tinypar')
    if para_path:
        try:
            perr = ctypes.create_string_buffer(512)
            _lib.tinyasr_set_para_file(handle, para_path.encode('utf-8'), perr, len(perr))
        except Exception as e:
            logger.debug('tinyasr: tinypar не загружен: %s', e)

    load_ms = int((time.time() - t0) * 1000)
    logger.info('tinyasr: модель %s загружена за %d мс (потоков=%s)', key, load_ms, TINYASR_THREADS)

    with _model_cache_lock:
        _model_cache[key] = handle
        _model_last_used[key] = time.time()
        _evict_if_needed_locked()
        logger.info('tinyasr: загружено моделей в памяти: %d', len(_model_cache))
    return handle


def _evict_if_needed_locked():
    """Выгружает наименее использованные модели, если превышен лимит."""
    if len(_model_cache) <= TINYASR_MAX_LOADED_MODELS:
        return
    keys = sorted(_model_cache.keys(), key=lambda k: _model_last_used.get(k, 0))
    while len(_model_cache) > TINYASR_MAX_LOADED_MODELS:
        victim = keys.pop(0)
        handle = _model_cache.pop(victim, None)
        _model_last_used.pop(victim, None)
        if handle and _lib is not None:
            try:
                _lib.tinyasr_free(handle)
                logger.info('tinyasr: модель %s выгружена из памяти (LRU)', victim)
            except Exception as e:
                logger.warning('tinyasr: ошибка выгрузки %s: %s', victim, e)


def transcribe(pcm_float32, lang_code, beam=1):
    """
    Распознаёт mono/16k float32 аудио.

    Аргументы:
      pcm_float32: list/tuple/numpy-array float32 в [-1, 1], 16 kHz, mono.
      lang_code: код языка TinyASR (напр. 'en', 'no-Bokmål').

    Возвращает:
      {'text': str, 'language': str, 'duration': float}
    """
    if _lib is None:
        raise RuntimeError('TinyASR library not available: ' + (_lib_error or 'unknown'))

    pkg = tinyasr_data.get_package_for_lang_code(lang_code)
    if pkg is None:
        raise ValueError('unsupported language: ' + lang_code)

    handle = _load_model(pkg)
    _configure_signatures()

    n = len(pcm_float32)
    duration = float(n) / 16000.0

    # Создаём ctypes-массив float32
    arr = (ctypes.c_float * n)(*pcm_float32)

    t0 = time.time()
    err = ctypes.create_string_buffer(512)
    fh = _lib.tinyasr_file_new(handle, lang_code.encode('utf-8'), beam, err, len(err))
    if not fh:
        raise RuntimeError('tinyasr_file_new failed: ' + err.value.decode('utf-8', 'replace'))

    try:
        # Подаём аудио кусками по 80 000 сэмплов (как в официальном демо)
        CHUNK = 80000
        words_parts = []
        for off in range(0, n, CHUNK):
            chunk = arr[off:off + CHUNK]
            chunk_ptr = (ctypes.c_float * len(chunk))(*chunk)
            _lib.tinyasr_file_push(fh, chunk_ptr, len(chunk))
            _drain_file_next(fh, words_parts)
        _lib.tinyasr_file_finish(fh)
        _drain_file_next(fh, words_parts)
    finally:
        _lib.tinyasr_file_free(fh)

    rec_ms = int((time.time() - t0) * 1000)
    logger.info(
        'tinyasr: распознавание язык=%s пакет=%s длительность=%.2fс за %d мс (rtf=%.2f)',
        lang_code, pkg['key'], duration, rec_ms, (rec_ms / 1000.0) / duration if duration > 0 else 0,
    )

    return {'text': ''.join(words_parts), 'language': lang_code, 'duration': duration}


def _drain_file_next(fh, words_parts):
    """Собирает слова из tinyasr_file_next в единый текст с пробелами."""
    import json as _json
    while True:
        raw = _lib.tinyasr_file_next(fh)
        if not raw:
            break
        try:
            words = _json.loads(raw.decode('utf-8', 'replace'))
        except Exception:
            continue
        for w in words:
            if not isinstance(w, dict):
                continue
            text = w.get('text', '')
            if text:
                if words_parts and not w.get('join'):
                    words_parts.append(' ')
                words_parts.append(text)
