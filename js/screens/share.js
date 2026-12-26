/* =========================================================
   現場マップ：場所を仲間に送る
   - js/app.js から分けたもの。画面の動きは今までと同じ。
   - app.js の中の名前は、app.〇〇 で使う（app.js が用意する）。
   ========================================================= */
(function () {
    'use strict';
    window.GenbaScreens = window.GenbaScreens || {};
    window.GenbaScreens.share = function (app) {
        // ---------- 場所を仲間に送る ----------
        function shareText(d) {
            var url = 'https://www.google.com/maps/search/?api=1&query=' + d.lat.toFixed(6) + '%2C' + d.lng.toFixed(6);
            var name = app.ICON_NAMES[d.icon] || '';
            var lines = ['【現場マップ】' + (d.icon || '📍') + (name ? ' ' + name : '')];
            var memo = d.text == null ? '' : String(d.text).trim();
            if (memo) lines.push('メモ：' + memo);
            lines.push('地図：' + url);
            return lines.join('\n'); // 写真は送らない
        }

        function copiedToast() {
            app.showToast('コピーしました。LINEやメールにはりつけて送れます。');
        }

        function copyByOldWay(text) {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.top = '-1000px';
            document.body.appendChild(ta);
            ta.select();
            var ok = false;
            try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
            document.body.removeChild(ta);
            return ok;
        }

        function copyText(text) {
            function fallback() {
                if (copyByOldWay(text)) { copiedToast(); return; }
                app.showMessage('送る文をコピーできませんでした', '次の文を、LINEやメールに書き写して送ってください。\n\n' + text);
            }
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(copiedToast, fallback);
            } else {
                fallback();
            }
        }

        function sharePlace(d) {
            var text = shareText(d);
            if (navigator.share) {
                navigator.share({ title: '現場マップの場所', text: text }).catch(function (err) {
                    if (err && err.name === 'AbortError') return; // 人がやめたときは何もしない
                    copyText(text);
                });
            } else {
                copyText(text);
            }
        }

        return { sharePlace: sharePlace };
    };
})();
