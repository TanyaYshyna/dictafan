/**
 * unsaved_stars.js — общий механизм звёздочек-индикаторов несохранённых изменений.
 *
 * Звёздочки рисуются ПОД кнопкой с дискеткой (под самим элементом кнопки),
 * на расстоянии не более ~1 мм от нижнего края кнопки.
 *
 * Использование:
 *   var ctrl = window.UnsavedStars.attach(saveButtonEl, 1); // 1 звезда
 *   ctrl.setStates([{ on: true, color: '' }]);              // цвет наследуется от кнопки
 *
 *   var ctrl3 = window.UnsavedStars.attach(saveButtonEl, 3); // 3 звезды
 *   ctrl3.setStates([
 *     { on: coverDirty, color: 'var(--color-button-text-yellow, #f1c40f)' },      // левая  (жёлтый)
 *     { on: dbDirty,    color: 'var(--color-button-text-lightgreen, #2ecc71)' },   // центр  (зелёный)
 *     { on: audioDirty, color: 'var(--color-button-purple, #9b59b6)' },            // правая (фиолетовый)
 *   ]);
 */
(function () {
  'use strict';
  if (window.UnsavedStars) return;

  function attach(buttonEl, count) {
    if (!buttonEl || buttonEl.nodeType !== 1) return null;
    const n = count === 3 ? 3 : 1;

    // Убираем предыдущий контейнер звёздочек, если он уже был привязан к кнопке.
    try {
      const prev = buttonEl.querySelector(':scope > .unsaved-stars');
      if (prev) prev.remove();
    } catch (e) { /* ignore */ }

    // Кнопка должна быть позиционированным контейнером для absolute-звёздочек.
    try {
      if (getComputedStyle(buttonEl).position === 'static') {
        buttonEl.style.position = 'relative';
      }
    } catch (e) { /* ignore */ }

    const box = document.createElement('span');
    box.className = 'unsaved-stars unsaved-stars--' + n;
    box.setAttribute('aria-hidden', 'true');

    const dots = [];
    for (let i = 0; i < n; i++) {
      const dot = document.createElement('span');
      dot.className = 'unsaved-star-dot';
      dot.textContent = '*';
      box.appendChild(dot);
      dots.push(dot);
    }

    buttonEl.appendChild(box);

    return {
      dots: dots,
      setStates: function (states) {
        for (let i = 0; i < dots.length; i++) {
          const s = (states && states[i]) ? states[i] : null;
          dots[i].classList.toggle('is-on', !!(s && s.on));
          dots[i].style.color = (s && s.color) ? String(s.color) : '';
        }
      },
      destroy: function () {
        try { box.remove(); } catch (e) { /* ignore */ }
      },
    };
  }

  window.UnsavedStars = { attach: attach };
})();
