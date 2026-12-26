/* =========================================================
   現場マップ：しるしをえらぶ
   - js/app.js から分けたもの。画面の動きは今までと同じ。
   - app.js の中の名前は、app.〇〇 で使う（app.js が用意する）。
   ========================================================= */
(function () {
    'use strict';
    window.GenbaScreens = window.GenbaScreens || {};
    window.GenbaScreens.iconPicker = function (app) {
        // ---------- しるしをえらぶ ----------
        function renderIconSelector() {
            var box = app.$('icon-selector');
            box.textContent = '';
            app.icons.forEach(function (icon) {
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'icon-choice';
                b.setAttribute('role', 'radio');
                b.setAttribute('aria-checked', icon === app.editor.icon ? 'true' : 'false');
                var sym = document.createElement('span');
                sym.className = 'icon-choice-symbol';
                sym.setAttribute('aria-hidden', 'true');
                sym.textContent = icon;
                var name = document.createElement('span');
                name.className = 'icon-choice-label';
                name.textContent = app.ICON_NAMES[icon] || 'じぶんの';
                b.appendChild(sym);
                b.appendChild(name);
                b.setAttribute('aria-label', app.ICON_NAMES[icon] ? app.ICON_NAMES[icon] : icon);
                b.addEventListener('click', function () {
                    app.editor.icon = icon;
                    renderIconSelector();
                    app.renderUntil();
                });
                box.appendChild(b);
            });
        }

        function countChars(text) {
            if (window.Intl && Intl.Segmenter) {
                return Array.from(new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(text)).length;
            }
            return Array.from(text).length;
        }

        app.$('add-icon-open').addEventListener('click', function () {
            app.$('add-icon-form').hidden = false;
            app.$('add-icon-open').hidden = true;
            app.$('add-icon-input').value = '';
            app.$('add-icon-input').focus();
        });

        app.$('add-icon-save').addEventListener('click', function () {
            var value = app.$('add-icon-input').value.trim();
            if (value === '') {
                app.showMessage('しるしが入っていません', '絵文字か文字を入れてから「ふやす」をおしてください。');
                return;
            }
            if (countChars(value) > 3) {
                app.showMessage('文字が多すぎます', 'しるしは3文字までです。短くしてから、もう一度おしてください。');
                return;
            }
            if (app.icons.indexOf(value) === -1) {
                app.icons.push(value);
                if (!app.Store.saveIcons(app.icons)) {
                    app.icons.pop();
                    app.showMessage('しるしをふやせませんでした', 'スマホの中がいっぱいかもしれません。いらない写真などを消してから、もう一度ためしてください。');
                    return;
                }
            }
            app.editor.icon = value;
            app.$('add-icon-form').hidden = true;
            app.$('add-icon-open').hidden = false;
            renderIconSelector();
        });


        return { renderIconSelector: renderIconSelector };
    };
})();
