/* =========================================================
   現場マップ：いまの場所（青い点と距離）・いまの場所へ
   - js/app.js から分けたもの。画面の動きは今までと同じ。
   - app.js の中の名前は、app.〇〇 で使う（app.js が用意する）。
   ========================================================= */
(function () {
    'use strict';
    window.GenbaScreens = window.GenbaScreens || {};
    window.GenbaScreens.here = function (app) {
        // ---------- いまの場所（青い点と距離） ----------
        var meMarker = null;
        var meCircle = null;
        var WATCH_OPTIONS = { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 };

        function drawMe() {
            if (!app.here.pos) return;
            var ll = [app.here.pos.lat, app.here.pos.lng];
            if (!meMarker) {
                var el = document.createElement('div');
                var dot = document.createElement('div');
                dot.className = 'me-dot';
                var label = document.createElement('div');
                label.className = 'me-label';
                label.textContent = 'いまここ';
                el.appendChild(dot);
                el.appendChild(label);
                meMarker = L.marker(ll, {
                    icon: L.divIcon({ html: el, className: 'me-wrap', iconSize: [24, 24], iconAnchor: [12, 12] }),
                    interactive: false,
                    keyboard: false,
                    zIndexOffset: -1000 // 記録のしるしの下にして、しるしをおしやすくする
                }).addTo(app.map);
                // 青い円：場所のずれの大きさ（このくらいずれているかもしれない、の目安）
                meCircle = L.circle(ll, {
                    radius: app.here.pos.acc || 0,
                    interactive: false,
                    color: '#1d4ed8',
                    weight: 1,
                    fillColor: '#1d4ed8',
                    fillOpacity: 0.1
                }).addTo(app.map);
            } else {
                meMarker.setLatLng(ll);
                meCircle.setLatLng(ll);
                meCircle.setRadius(app.here.pos.acc || 0);
            }
        }

        function setHere(pos) {
            app.here.pos = {
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                acc: pos.coords.accuracy && pos.coords.accuracy < 2000 ? pos.coords.accuracy : 0,
                time: Date.now()
            };
            app.here.status = 'on';
            drawMe();
            updateCardDistance();
        }

        function onWatchError(err) {
            if (err && err.code === 1) {
                app.here.status = 'denied';
                if (app.here.watchId !== null) navigator.geolocation.clearWatch(app.here.watchId);
                app.here.watchId = null;
            } else if (!app.here.pos) {
                app.here.status = 'unavailable';
            }
            updateCardDistance();
            // 人がボタンをおしたときだけ、どうすればいいかを出す（勝手に何度も出さない）
            if (app.here.userAsked && (app.here.status === 'denied' || app.here.status === 'unavailable')) {
                app.here.userAsked = false;
                app.locationError(err, true);
            }
        }

        function startWatching() {
            if (!navigator.geolocation) {
                app.here.status = 'unavailable';
                updateCardDistance();
                if (app.here.userAsked) {
                    app.here.userAsked = false;
                    app.showMessage('いまの場所がわかりません', 'このスマホでは、いまの場所を調べられません。');
                }
                return;
            }
            if (app.here.watchId !== null) return;
            if (!app.here.pos) app.here.status = 'waiting';
            updateCardDistance();
            app.here.watchId = navigator.geolocation.watchPosition(setHere, onWatchError, WATCH_OPTIONS);
        }

        // 2つの場所の、まっすぐの距離（メートル）
        function distanceMeters(a, b) {
            var R = 6371000;
            var toRad = Math.PI / 180;
            var dLat = (b.lat - a.lat) * toRad;
            var dLng = (b.lng - a.lng) * toRad;
            var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
            return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
        }

        function distanceText(m) {
            if (m < 1000) return 'まっすぐで約' + Math.max(10, Math.round(m / 10) * 10) + 'm';
            if (m < 10000) return 'まっすぐで約' + (Math.round(m / 100) / 10) + 'km';
            return 'まっすぐで約' + Math.round(m / 1000) + 'km';
        }

        function distanceTo(d) {
            if (app.here.status !== 'on' || !app.here.pos) return null;
            return distanceMeters(app.here.pos, d);
        }

        function updateCardDistance() {
            var d = app.selectedId !== null ? app.findRecord(app.selectedId) : null;
            var text = app.$('card-distance');
            var btn = app.$('card-location-on');
            if (!d) return;
            var m = distanceTo(d);
            if (m !== null) {
                text.textContent = distanceText(m);
                btn.hidden = true;
            } else if (app.here.status === 'waiting') {
                text.textContent = 'いまの場所をさがしています…';
                btn.hidden = true;
            } else {
                text.textContent = '';
                btn.hidden = false;
            }
        }

        // はじめての時だけ、何のために位置情報を使うかを先に説明する
        function explainLocationThen(next) {
            if (app.Store.wasLocationExplained()) {
                next();
                return;
            }
            app.showDialog('位置情報を使います',
                'いまいる場所を記録したり、地図に青い点で出したり、記録した場所までの距離を出したりするために、スマホの位置情報を使います。\nこのあと出るたずねる画面で「許可」をおしてください。\n場所は、このスマホの中だけに保存されます。', [
                    { label: 'やめる', kind: 'secondary' },
                    {
                        label: 'つづける', kind: 'primary', onClick: function () {
                            app.Store.setLocationExplained();
                            next();
                        }
                    }
                ]);
        }

        function recordAt(latlng) {
            app.hideCard();
            app.map.setView([latlng.lat, latlng.lng], 18, { animate: false });
            app.openEditorNew(latlng, 'いまの場所を記録する');
        }

        function findCurrentPlace() {
            if (!navigator.geolocation) {
                app.showMessage('いまの場所がわかりません', 'このスマホでは、いまの場所を調べられません。\n地図を指でおして、場所をえらんで記録してください。');
                return;
            }
            // 30秒以内にわかった場所があれば、それを使う（待たせない）
            if (app.here.status === 'on' && app.here.pos && Date.now() - app.here.pos.time < 30000) {
                recordAt(app.here.pos);
                return;
            }
            app.setFinding(true);
            navigator.geolocation.getCurrentPosition(function (pos) {
                app.setFinding(false);
                setHere(pos);
                startWatching();
                recordAt(app.here.pos);
            }, function (err) {
                if (err && err.code === 1) onWatchError(err);
                app.locationError(err);
            }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
        }

        app.recordButton.addEventListener('click', function () {
            explainLocationThen(findCurrentPlace);
        });

        // 前に許可してもらっているときは、開いたときから青い点を出す（たずねる画面は出さない）
        (function startIfAllowed() {
            if (!navigator.geolocation) return;
            if (navigator.permissions && navigator.permissions.query) {
                navigator.permissions.query({ name: 'geolocation' }).then(function (p) {
                    if (p.state === 'granted') startWatching();
                    p.onchange = function () { if (p.state === 'granted') startWatching(); };
                }, function () { /* 調べられないときは、ボタンがおされるまで待つ */ });
            }
        })();

        // ---------- いまの場所へ（地図をもどす） ----------
        var locateBtn = app.$('locate-me');

        function showHereOnMap() {
            app.map.setView([app.here.pos.lat, app.here.pos.lng], Math.max(app.map.getZoom(), 17), { animate: false });
        }

        function setLocating(on) {
            locateBtn.disabled = on;
            app.$('locate-label').innerHTML = on ? 'さがし<br>ています' : 'いまの<br>場所へ';
        }

        locateBtn.addEventListener('click', function () {
            explainLocationThen(function () {
                if (!navigator.geolocation) {
                    app.showMessage('いまの場所がわかりません', 'このスマホでは、いまの場所を調べられません。');
                    return;
                }
                if (app.here.status === 'on' && app.here.pos) {
                    showHereOnMap();
                    return;
                }
                setLocating(true);
                navigator.geolocation.getCurrentPosition(function (pos) {
                    setLocating(false);
                    setHere(pos);
                    startWatching();
                    showHereOnMap();
                }, function (err) {
                    setLocating(false);
                    if (err && err.code === 1) onWatchError(err);
                    app.locationError(err, true);
                }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
            });
        });


        return { startWatching: startWatching, distanceMeters: distanceMeters, distanceText: distanceText, updateCardDistance: updateCardDistance, explainLocationThen: explainLocationThen, findCurrentPlace: findCurrentPlace };
    };
})();
