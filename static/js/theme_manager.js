/* ==========================================================================
   ThemeManager — переключение светлой/тёмной цветовой темы.

   Первичное применение темы происходит инлайн-скриптом в base.html (в <head>,
   ДО отрисовки), чтобы не было «вспышки» белого фона. Этот модуль отвечает за
   переключение темы, хранение выбора в localStorage и уведомление остальных
   модулей через событие `theme-changed` (нужно, например, для перерисовки canvas).
   ========================================================================== */
window.ThemeManager = (function () {
  var KEY = 'ui_theme';

  function readStored() {
    try {
      var v = localStorage.getItem(KEY);
      return (v === 'light' || v === 'dark') ? v : null;
    } catch (e) {
      return null;
    }
  }

  function current() {
    var attr = null;
    try {
      attr = document.documentElement.getAttribute('data-theme');
    } catch (e) {
    }
    return attr === 'dark' ? 'dark' : 'light';
  }

  /* Подменяет векторный логотип на светлую/тёмную версию (logo.svg/logo_dark.svg,
     logo_min.svg/logo_min_dark.svg). Срабатывает для всех <img>, чей src указывает
     на /static/icons/logo*. Это покрывает шапку, модалки и прочие места без правки
     каждого шаблона. */
  function syncLogoImages(theme) {
    try {
      var wantDark = theme === 'dark';
      var imgs = document.querySelectorAll('img[src*="/static/icons/logo"]');
      for (var i = 0; i < imgs.length; i++) {
        var img = imgs[i];
        var src = img.getAttribute('src') || '';
        var isDark = src.indexOf('_dark') !== -1;
        var next = src;
        if (wantDark && !isDark) {
          next = src.replace('logo_min.svg', 'logo_min_dark.svg').replace('logo.svg', 'logo_dark.svg');
        } else if (!wantDark && isDark) {
          next = src.replace('logo_min_dark.svg', 'logo_min.svg').replace('logo_dark.svg', 'logo.svg');
        }
        if (next !== src) {
          img.setAttribute('src', next);
        }
      }
    } catch (e) {
    }
  }

  function apply(theme) {
    var t = (theme === 'dark') ? 'dark' : 'light';
    try {
      document.documentElement.setAttribute('data-theme', t);
    } catch (e) {
    }
    try {
      localStorage.setItem(KEY, t);
    } catch (e) {
    }
    syncLogoImages(t);
    try {
      document.dispatchEvent(new CustomEvent('theme-changed', { detail: { theme: t } }));
    } catch (e) {
      try {
        document.dispatchEvent(new Event('theme-changed'));
      } catch (e2) {
      }
    }
    return t;
  }

  function toggle() {
    return apply(current() === 'dark' ? 'light' : 'dark');
  }

  function init() {
    var stored = readStored();
    var theme = stored || 'light';
    try {
      document.documentElement.setAttribute('data-theme', theme);
    } catch (e) {
    }
    syncLogoImages(theme);
    return theme;
  }

  return {
    KEY: KEY,
    current: current,
    apply: apply,
    toggle: toggle,
    init: init
  };
})();

try {
  window.ThemeManager.init();
} catch (e) {
}
