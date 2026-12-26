/* =========================================================
   現場マップ：道案内（ほかの地図アプリにまかせる）
   - js/app.js から分けたもの。画面の動きは今までと同じ。
   - app.js の中の名前は、app.〇〇 で使う（app.js が用意する）。
   ========================================================= */
(function () {
    'use strict';
    window.GenbaScreens = window.GenbaScreens || {};
    window.GenbaScreens.route = function (app) {
        // ---------- 道案内（ほかの地図アプリにまかせる） ----------
        function isIPhone() {
            var ua = navigator.userAgent || '';
            return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
        }

        function openOutside(url) {
            var w = window.open(url, '_blank');
            if (w) {
                try { w.opener = null; } catch (e) { /* 何もしない */ }
            } else {
                location.href = url; // 新しい画面が開けないときは、この画面で開く
            }
        }

        // 行き方：Googleマップの travelmode と、Appleマップの行き方
        // （Appleマップの自転車は新しい形のリンクでしか指定できないので、そこだけ形がちがう）
        var TRAVEL_KEY = 'genba_travel_mode';
        var TRAVEL_MODES = [
            { key: 'walking', label: '🚶 歩き', apple: 'w' },
            { key: 'bicycling', label: '🚲 自転車', apple: 'cycling' },
            { key: 'driving', label: '🚗 車', apple: 'd' },
            { key: 'transit', label: '🚃 電車・バス', apple: 'r' }
        ];

        function lastTravelMode() {
            var k = null;
            try { k = localStorage.getItem(TRAVEL_KEY); } catch (e) { /* 覚えられないときは、目立たせないだけ */ }
            return TRAVEL_MODES.some(function (m) { return m.key === k; }) ? k : null;
        }

        function routeUrls(d, mode) {
            var dest = d.lat.toFixed(6) + ',' + d.lng.toFixed(6);
            var google = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(dest) + '&travelmode=' + mode.key;
            var apple = mode.apple === 'cycling'
                ? 'https://maps.apple.com/directions?destination=' + encodeURIComponent(dest) + '&mode=cycling'
                : 'https://maps.apple.com/?daddr=' + encodeURIComponent(dest) + '&dirflg=' + mode.apple;
            return { google: google, apple: apple };
        }

        function openRouteWith(d, mode) {
            try { localStorage.setItem(TRAVEL_KEY, mode.key); } catch (e) { /* 覚えられなくても道案内はできる */ }
            var u = routeUrls(d, mode);
            if (!isIPhone()) {
                openOutside(u.google);
                return;
            }
            app.showDialog('どの地図で道案内をしますか？', mode.label.replace(/^\S+\s/, '') + 'の道案内を、べつの地図アプリで開きます。', [
                { label: 'Googleマップ', kind: 'primary', onClick: function () { openOutside(u.google); } },
                { label: 'Appleマップ', kind: 'primary', onClick: function () { openOutside(u.apple); } },
                { label: 'やめる', kind: 'secondary' }
            ]);
        }

        // 「この場所へ行く」：まず行き方をえらぶ。前にえらんだ行き方を目立たせる
        function openRoute(d) {
            var last = lastTravelMode();
            var buttons = TRAVEL_MODES.map(function (m) {
                return {
                    label: m.label + (m.key === last ? '（前と同じ）' : ''),
                    kind: m.key === last ? 'primary' : 'secondary',
                    onClick: function () { openRouteWith(d, m); }
                };
            });
            buttons.push({ label: 'やめる', kind: 'secondary' });
            app.showDialog('どうやって行きますか？',
                'えらんだ行き方で、地図アプリの道案内を開きます。\n電車・バスの乗りかえや時刻は、地図アプリで見られます。', buttons);
            // 前にえらんだ行き方に合わせておく
            var i = TRAVEL_MODES.map(function (m) { return m.key; }).indexOf(last);
            if (i !== -1) app.$('dialog-buttons').children[i].focus();
        }


        return { isIPhone: isIPhone, openRoute: openRoute };
    };
})();
