"""
Единый реестр языковых пакетов TinyASR.

Источник данных — static/data/tinyasr_packages.json (общий для сервера и клиента).
Здесь — серверные утилиты: загрузка реестра, маппинг языков DictaFan на коды TinyASR,
разрешение пакета по языку (с учётом приоритета, напр. для 'en' приоритет у en-ru-uk).
"""
import json
import os
from functools import lru_cache

_TINYASR_PACKAGES_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    'static',
    'data',
    'tinyasr_packages.json',
)


@lru_cache(maxsize=1)
def load_tinyasr_packages():
    """Возвращает полный словарь реестра (кэшируется)."""
    with open(_TINYASR_PACKAGES_PATH, 'r', encoding='utf-8') as f:
        return json.load(f)


def get_base_url():
    return load_tinyasr_packages().get('base_url', '')


def get_engine_version():
    return load_tinyasr_packages().get('version', 0)


def get_helpers():
    return load_tinyasr_packages().get('helpers', {})


def get_helper(name):
    return get_helpers().get(name)


def get_packages():
    return load_tinyasr_packages().get('packages', [])


def get_package_by_key(key):
    for pkg in get_packages():
        if pkg.get('key') == key:
            return pkg
    return None


def get_supported_dictafan_languages():
    """
    Маппинг: код языка DictaFan -> код языка TinyASR, который передаётся в распознавание.
    Например: {'en': 'en', 'ru': 'ru', ..., 'no': 'no-Bokmål'}.
    """
    out = {}
    for pkg in get_packages():
        for lang, asr_code in (pkg.get('dictafan_langs') or {}).items():
            if lang not in out:
                out[lang] = asr_code
    return out


def is_language_supported(lang):
    return lang in get_supported_dictafan_languages()


def resolve_tinyasr_lang_code(lang):
    """Возвращает код TinyASR для языка DictaFan, либо None если язык не поддерживается."""
    return get_supported_dictafan_languages().get(lang)


def resolve_package_for_lang(lang):
    """
    Возвращает словарь пакета для языка DictaFan (с учётом приоритета) или None.

    Приоритет: чем меньше значение 'priority', тем выше. Для 'en' единственный
    пакет с этим языком — en-ru-uk (priority 1).
    """
    candidates = [p for p in get_packages() if lang in (p.get('dictafan_langs') or {})]
    if not candidates:
        return None
    candidates.sort(key=lambda p: (p.get('priority', 99), p.get('key', '')))
    return candidates[0]


def get_package_for_lang_code(lang_code):
    """
    Возвращает словарь пакета по коду языка TinyASR (напр. 'en', 'no-Bokmål') или None.

    Ищет lang_code в массиве 'langs' каждого пакета. При нескольких совпадениях
    выбирается пакет с наименьшим 'priority' (актуально, если один код окажется
    в нескольких пакетах).
    """
    candidates = [p for p in get_packages() if lang_code in (p.get('langs') or [])]
    if not candidates:
        return None
    candidates.sort(key=lambda p: (p.get('priority', 99), p.get('key', '')))
    return candidates[0]


def get_model_gz_url(pkg):
    """Полный URL скачивания .gz файла пакета из Hugging Face."""
    file = pkg.get('file', '')
    return get_base_url() + file + '.gz'


def get_helper_gz_url(helper_name):
    """Полный URL скачивания .gz файла вспомогательной модели."""
    helper = get_helper(helper_name)
    if not helper:
        return None
    return get_base_url() + helper.get('file', '') + '.gz'
