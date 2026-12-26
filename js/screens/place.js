/* =========================================================
   現場マップ：住所・駅名でさがす
   - js/app.js から分けたもの。画面の動きは今までと同じ。
   - app.js の中の名前は、app.〇〇 で使う（app.js が用意する）。
   ========================================================= */
(function () {
    'use strict';
    window.GenbaScreens = window.GenbaScreens || {};
    window.GenbaScreens.place = function (app) {
        // ---------- 住所・駅名で地図をさがす（国土地理院の住所検索を「ためし」に使う） ----------
        // 問い合わせるのは「さがす」をおしたときだけ。止まっていても、記録やほかの機能はそのまま使える
        var Address = window.GenbaAddress;
        var ADDRESS_DOWN = '今は住所でさがせません。地図を動かして、場所をおして記録できます。';
        var found = { item: null, marker: null };

        function addressNotFound(q) {
            return '「' + q + '」の場所は見つかりませんでした。\nちがう言葉でさがすか、地図を動かして、場所をおして記録できます。';
        }

        function openPlace(text) {
            app.$('place-input').value = text || '';
            app.$('place-status').textContent = '';
            app.$('place-items').textContent = '';
            renderHistory();
            app.openSheet(app.$('place-sheet'));
            app.$('place-input').focus();
        }

        // ---------- 最近さがした住所（さがす欄が空のときだけ出す） ----------
        var History = Address.history;

        function renderHistory() {
            var box = app.$('place-history');
            var ul = app.$('place-history-items');
            var list = History.list();
            app.$('history-on').checked = History.isOn();
            ul.textContent = '';
            box.hidden = app.$('place-input').value.trim() !== '' || list.length === 0;
            list.forEach(function (it, i) {
                var li = document.createElement('li');
                li.className = 'history-item';
                var show = document.createElement('button');
                show.type = 'button';
                show.className = 'list-item';
                var ic = document.createElement('span');
                ic.className = 'list-item-icon';
                ic.setAttribute('aria-hidden', 'true');
                ic.textContent = '🕘';
                var tx = document.createElement('span');
                tx.className = 'list-item-text';
                var t = document.createElement('span');
                t.className = 'list-item-memo';
                t.textContent = it.title;
                tx.appendChild(t);
                var go = document.createElement('span');
                go.className = 'list-item-go';
                go.textContent = '地図で見る';
                show.appendChild(ic);
                show.appendChild(tx);
                show.appendChild(go);
                show.addEventListener('click', function () { showFound(it); });
                var row = document.createElement('div');
                row.className = 'button-row';
                var fav = document.createElement('button');
                fav.type = 'button';
                fav.className = 'button button-secondary';
                fav.textContent = '★ 記録する';
                fav.setAttribute('aria-label', it.title + ' を★お気に入りで記録する');
                fav.addEventListener('click', function () { recordFound(it, true); });
                var del = document.createElement('button');
                del.type = 'button';
                del.className = 'button button-secondary';
                del.textContent = '消す';
                del.setAttribute('aria-label', it.title + ' を履歴から消す');
                del.addEventListener('click', function () {
                    if (!History.remove(i)) { app.showMessage('消せませんでした', 'もう一度ためしてください。'); return; }
                    renderHistory();
                    app.showToast('履歴から消しました');
                    app.$('place-input').focus();
                });
                row.appendChild(fav);
                row.appendChild(del);
                li.appendChild(show);
                li.appendChild(row);
                ul.appendChild(li);
            });
        }

        // さがした場所を記録する（★なら、お気に入りに印をつけた状態で開く。保存は自分でおす）
        function recordFound(it, fav) {
            app.$('place-sheet').hidden = true;
            app.$('list-sheet').hidden = true;
            if (!app.$('found-panel').hidden) hideFound();
            app.hideCard();
            app.map.setView([it.lat, it.lng], Math.max(app.map.getZoom(), 17), { animate: false });
            app.openEditorNew({ lat: it.lat, lng: it.lng }, 'さがした場所を記録する');
            if (fav) {
                app.$('fav-check').checked = true;
                app.editor.snapshot = app.editorState();
            }
        }

        app.$('place-input').addEventListener('input', function () {
            // 空にしたら、前の結果をかたづけて履歴を出す（問い合わせはしない）
            if (app.$('place-input').value.trim() === '') {
                app.$('place-items').textContent = '';
                app.$('place-status').textContent = '';
            }
            renderHistory();
        });

        app.$('history-clear').addEventListener('click', function () {
            app.showDialog('履歴を全部消しますか？', '最近さがした住所が、全部消えます。\n記録（地図のしるし）は消えません。', [
                { label: 'やめる', kind: 'secondary' },
                {
                    label: '全部消す', kind: 'danger', onClick: function () {
                        if (!History.clear()) { app.showMessage('消せませんでした', 'もう一度ためしてください。'); return; }
                        renderHistory();
                        app.showToast('履歴を全部消しました');
                    }
                }
            ]);
        });

        app.$('history-on').addEventListener('change', function () {
            var on = app.$('history-on').checked;
            if (on) {
                History.setOn(true);
                app.showToast('さがした住所を、履歴に残します');
                return;
            }
            History.setOn(false);
            if (History.list().length === 0) {
                app.showToast('これからは履歴に残しません');
                return;
            }
            app.showDialog('今までの履歴も消しますか？', 'これからは、さがした住所を履歴に残しません。\n今までの履歴をどうするか、えらんでください。', [
                { label: '残しておく', kind: 'secondary', onClick: function () { app.showToast('これからは履歴に残しません'); } },
                {
                    label: '消す', kind: 'danger', onClick: function () {
                        History.clear();
                        renderHistory();
                        app.showToast('今までの履歴を消しました');
                    }
                }
            ]);
        });

        function setPlaceBusy(on) {
            var b = app.$('place-go');
            b.disabled = on;
            b.textContent = on ? 'さがしています…' : '🔍 さがす';
        }

        function runPlaceSearch() {
            var q = app.$('place-input').value.trim();
            var ul = app.$('place-items');
            if (!q) {
                app.$('place-status').textContent = '住所や駅の名前を入れてから、「さがす」をおしてください。';
                app.$('place-input').focus();
                return;
            }
            if (app.$('place-go').disabled) return; // さがしている間は、もう一度おしても問い合わせない
            setPlaceBusy(true);
            app.$('place-status').textContent = 'さがしています…';
            ul.textContent = '';
            Address.search(q).then(function (r) {
                setPlaceBusy(false);
                if (!r.ok) {
                    if (r.reason !== 'busy') app.$('place-status').textContent = ADDRESS_DOWN;
                    return;
                }
                if (r.items.length === 0) {
                    app.$('place-status').textContent = addressNotFound(q);
                    return;
                }
                app.$('place-status').textContent = r.items.length + '件 見つかりました。見たい場所をおしてください。';
                r.items.forEach(function (it) {
                    var li = document.createElement('li');
                    var b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'list-item';
                    var ic = document.createElement('span');
                    ic.className = 'list-item-icon';
                    ic.setAttribute('aria-hidden', 'true');
                    ic.textContent = '📍';
                    var tx = document.createElement('span');
                    tx.className = 'list-item-text';
                    var t = document.createElement('span');
                    t.className = 'list-item-memo';
                    t.textContent = it.title;
                    tx.appendChild(t);
                    if (app.here.status === 'on' && app.here.pos) {
                        var dist = document.createElement('span');
                        dist.className = 'list-item-distance';
                        dist.textContent = app.distanceText(app.distanceMeters(app.here.pos, it));
                        tx.appendChild(dist);
                    }
                    var go = document.createElement('span');
                    go.className = 'list-item-go';
                    go.textContent = '地図で見る';
                    b.appendChild(ic);
                    b.appendChild(tx);
                    b.appendChild(go);
                    b.addEventListener('click', function () { showFound(it); });
                    li.appendChild(b);
                    ul.appendChild(li);
                });
            }, function () {
                setPlaceBusy(false);
                app.$('place-status').textContent = ADDRESS_DOWN;
            });
        }

        // さがした場所を地図に出して、下に「ここを記録する」を出す
        function showFound(it) {
            History.add(it); // 「残さない」のときは何もしない
            app.$('place-sheet').hidden = true;
            app.$('list-sheet').hidden = true;
            app.hideCard();
            clearFound();
            found.item = it;
            found.marker = L.marker([it.lat, it.lng], {
                interactive: false,
                keyboard: false,
                zIndexOffset: 1000,
                icon: L.divIcon({
                    className: 'found-pin',
                    html: '<span class="found-pin-label">さがした場所</span><span class="found-pin-mark">📍</span>',
                    iconSize: [120, 70],
                    iconAnchor: [60, 68]
                })
            }).addTo(app.map);
            app.$('found-title').textContent = it.title;
            app.$('found-distance').textContent = app.here.status === 'on' && app.here.pos
                ? 'いまの場所から ' + app.distanceText(app.distanceMeters(app.here.pos, it)) : '';
            app.$('found-distance').hidden = !app.$('found-distance').textContent;
            app.$('main-panel').hidden = true;
            app.$('found-panel').hidden = false;
            app.map.setView([it.lat, it.lng], 17, { animate: false });
            // 下のまとまりにかくれないように、少し上に見せる
            app.map.panBy([0, Math.round(app.$('found-panel').offsetHeight / 2)], { animate: false });
            var title = app.$('found-title');
            title.setAttribute('tabindex', '-1');
            title.focus();
        }

        function clearFound() {
            if (found.marker) app.map.removeLayer(found.marker);
            found.marker = null;
            found.item = null;
        }

        function hideFound() {
            clearFound();
            app.$('found-panel').hidden = true;
            app.$('main-panel').hidden = false;
        }

        app.$('open-place').addEventListener('click', function () { openPlace(app.$('search-input').value.trim()); });
        app.$('place-close').addEventListener('click', function () { app.closeSheet(app.$('place-sheet')); });
        app.$('place-form').addEventListener('submit', function (e) { e.preventDefault(); runPlaceSearch(); });
        app.$('found-close').addEventListener('click', hideFound);
        app.$('found-go').addEventListener('click', function () { if (found.item) app.openRoute(found.item); });
        app.$('found-record').addEventListener('click', function () {
            var it = found.item;
            if (!it) return;
            recordFound(it, false);
        });

        return { Address: Address, ADDRESS_DOWN: ADDRESS_DOWN, openPlace: openPlace, History: History, hideFound: hideFound };
    };
})();
