"""Тесты единого реестра языковых пакетов TinyASR (helpers/tinyasr_data.py)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from helpers.tinyasr_data import (  # noqa: E402
    get_package_by_key,
    get_package_for_lang_code,
    get_packages,
    get_supported_dictafan_languages,
    is_language_supported,
    resolve_package_for_lang,
    resolve_tinyasr_lang_code,
)


class TinyAsrDataTest(unittest.TestCase):
    def test_14_dictafan_languages_supported(self):
        langs = get_supported_dictafan_languages()
        expected = {'en', 'uk', 'sv', 'be', 'ru', 'de', 'fr', 'es', 'it',
                    'tr', 'ar', 'pl', 'nl', 'no'}
        self.assertEqual(set(langs.keys()), expected)

    def test_latin_not_supported(self):
        self.assertFalse(is_language_supported('la'))
        self.assertIsNone(resolve_tinyasr_lang_code('la'))
        self.assertIsNone(resolve_package_for_lang('la'))

    def test_english_only_in_en_ru_uk(self):
        pkg = resolve_package_for_lang('en')
        self.assertEqual(pkg['key'], 'en-ru-uk')
        # В пакете en-es-it-pt английского быть не должно
        esit = get_package_by_key('en-es-it-pt')
        self.assertNotIn('en', esit['dictafan_langs'])
        self.assertNotIn('en', esit['langs'])

    def test_norwegian_bokmal(self):
        self.assertEqual(resolve_tinyasr_lang_code('no'), 'no-Bokmål')
        pkg = resolve_package_for_lang('no')
        self.assertEqual(pkg['key'], 'nl-sv-no-da-is-af')
        self.assertIn('no-Bokmål', pkg['langs'])

    def test_arabic_msa(self):
        self.assertEqual(resolve_tinyasr_lang_code('ar'), 'ar')
        self.assertEqual(resolve_package_for_lang('ar')['key'], 'ar')

    def test_all_packages_have_required_fields(self):
        for pkg in get_packages():
            self.assertIn('key', pkg)
            self.assertIn('file', pkg)
            self.assertIn('dictafan_langs', pkg)
            self.assertIn('size_bytes', pkg)
            self.assertIn('version', pkg)

    def test_package_count_is_8(self):
        self.assertEqual(len(get_packages()), 8)

    def test_get_package_for_lang_code(self):
        # Норвежский букмол находится в пакете nl-sv-no-da-is-af
        self.assertEqual(get_package_for_lang_code('no-Bokmål')['key'], 'nl-sv-no-da-is-af')
        # Английский — только в en-ru-uk (приоритет 1)
        self.assertEqual(get_package_for_lang_code('en')['key'], 'en-ru-uk')
        # Неизвестный код — None
        self.assertIsNone(get_package_for_lang_code('la'))
        self.assertIsNone(get_package_for_lang_code('xx'))


if __name__ == '__main__':
    unittest.main()
