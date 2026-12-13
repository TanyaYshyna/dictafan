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
