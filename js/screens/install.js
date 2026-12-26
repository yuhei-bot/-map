/* =========================================================
   現場マップ：ホーム画面に置く
   - js/app.js から分けたもの。画面の動きは今までと同じ。
   - app.js の中の名前は、app.〇〇 で使う（app.js が用意する）。
   ========================================================= */
(function () {
    'use strict';
    window.GenbaScreens = window.GenbaScreens || {};
    window.GenbaScreens.install = function (app) {
        // ---------- ホーム画面に置く ----------
        var installPrompt = null;

        function isStandalone() {
            return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
        }

        function renderInstall() {
            var text = app.$('install-text');
            var btn = app.$('install-btn');
            btn.hidden = true;
            if (isStandalone()) {
                text.textContent = 'このアプリは、ホーム画面に置いてあります。';
            } else if (installPrompt) {
                text.textContent = 'ボタンをおすと、スマホのホーム画面に「現場マップ」を置けます。';
                btn.hidden = false;
            } else if (app.isIPhone()) {
                text.textContent = 'Safari の下にある「共有」ボタン（四角から上に矢印が出ている絵）をおして、「ホーム画面に追加」をえらんでください。';
            } else {
                text.textContent = 'ブラウザの右上のメニュー（点が3つならんだボタン）をおして、「ホーム画面に追加」をえらんでください。';
            }
        }

        window.addEventListener('beforeinstallprompt', function (e) {
            e.preventDefault(); // 勝手に出さず、ボタンをおしたときだけ出す
            installPrompt = e;
            renderInstall();
        });
        app.$('install-btn').addEventListener('click', function () {
            if (!installPrompt) return;
            var p = installPrompt;
            installPrompt = null;
            p.prompt();
            if (p.userChoice) p.userChoice.then(renderInstall, renderInstall); else renderInstall();
        });

        return { renderInstall: renderInstall };
    };
})();
