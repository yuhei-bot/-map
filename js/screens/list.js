/* =========================================================
   現場マップ：記録の一覧・さがす
   - js/app.js から分けたもの。画面の動きは今までと同じ。
   - app.js の中の名前は、app.〇〇 で使う（app.js が用意する）。
   ========================================================= */
(function () {
    'use strict';
    window.GenbaScreens = window.GenbaScreens || {};
    window.GenbaScreens.list = function (app) {
        // ---------- 記録の一覧・さがす ----------
        function matches(d, q) {
            if (!q) return true;
            var hay = [d.text == null ? '' : String(d.text), d.icon || '', app.iconName(d.icon)].join(' ').toLowerCase();
            return hay.indexOf(q) !== -1;
        }

        function renderList() {
            var q = app.$('search-input').value.trim().toLowerCase();
            var all = app.usableRecords();
            // ★お気に入りを上に。そのあとは、いまの場所から近い順（わからないときは新しい順）
            var useDistance = app.here.status === 'on' && !!app.here.pos;
            var items = all.map(function (d, i) { return { d: d, i: i, m: useDistance ? app.distanceMeters(app.here.pos, d) : 0 }; })
                .filter(function (x) { return matches(x.d, q); })
                .sort(function (a, b) {
                    if (!!a.d.isFav !== !!b.d.isFav) return a.d.isFav ? -1 : 1;
                    if (useDistance && a.m !== b.m) return a.m - b.m;
                    return b.i - a.i;
                });
            app.$('list-order').textContent = useDistance
                ? '★お気に入りが上。そのあとは、いまの場所から近い順です。'
                : '★お気に入りが上。そのあとは、新しい順です。位置情報をオンにすると、近い順になります。';
            app.$('list-order').hidden = all.length === 0;
            var ul = app.$('list-items');
            ul.textContent = '';

            if (all.length === 0) {
                app.$('list-count').textContent = '';
                var e1 = document.createElement('li');
                e1.className = 'list-empty';
                e1.textContent = 'まだ記録がありません。\n地図の画面で「いまの場所を記録する」をおしてください。';
                e1.style.whiteSpace = 'pre-line';
                ul.appendChild(e1);
                return;
            }
            if (items.length === 0) {
                app.$('list-count').textContent = '見つかりませんでした';
                var e2 = document.createElement('li');
                e2.className = 'list-empty';
                e2.textContent = '「' + app.$('search-input').value.trim() + '」の記録は見つかりませんでした。\nちがう言葉でさがしてください。\n記録にない場所は、上の「住所・駅名で地図をさがす」でさがせます。';
                e2.style.whiteSpace = 'pre-line';
                ul.appendChild(e2);
                return;
            }
            app.$('list-count').textContent = q ? items.length + '件 見つかりました' : '全部で ' + items.length + '件';

            items.forEach(function (x) {
                var d = x.d;
                var li = document.createElement('li');
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'list-item';

                var ic = document.createElement('span');
                ic.className = 'list-item-icon';
                ic.setAttribute('aria-hidden', 'true');
                if (d.media && d.type === 'image') {
                    var img = document.createElement('img');
                    img.src = d.media;
                    img.alt = '';
                    ic.appendChild(img);
                } else {
                    ic.textContent = d.icon || '📍';
                }

                var tx = document.createElement('span');
                tx.className = 'list-item-text';
                var memo = document.createElement('span');
                memo.className = 'list-item-memo';
                memo.textContent = app.memoOf(d);
                var sub = document.createElement('span');
                sub.className = 'list-item-sub';
                var parts = [];
                if (d.isFav) parts.push('★ お気に入り');
                parts.push(app.iconName(d.icon));
                var st = app.Fresh.status(d);
                if (st !== 'ok') parts.unshift(st === 'stale' ? '⏰ 終わったかも？' : '✖ もうない');
                var c = app.Fresh.createdAt(d);
                if (c !== null) parts.push(app.Fresh.ago(c) + 'に記録');
                sub.textContent = parts.join('　');
                tx.appendChild(memo);
                if (useDistance) {
                    var dist = document.createElement('span');
                    dist.className = 'list-item-distance';
                    dist.textContent = app.distanceText(x.m);
                    tx.appendChild(dist);
                }
                tx.appendChild(sub);

                var go = document.createElement('span');
                go.className = 'list-item-go';
                go.textContent = '地図で見る';

                b.appendChild(ic);
                b.appendChild(tx);
                b.appendChild(go);
                b.addEventListener('click', function () { goTo(d.id); });
                li.appendChild(b);
                ul.appendChild(li);
            });
        }

        function goTo(id) {
            var d = app.findRecord(id);
            if (!d) return;
            app.closeSheet(app.$('list-sheet'));
            app.map.setView([d.lat, d.lng], 18, { animate: false });
            app.showCard(id);
            // 下のカードにかくれないように、しるしを少し上に見せる
            var h = app.$('point-card').offsetHeight;
            app.map.panBy([0, Math.round(h / 2)], { animate: false });
        }

        function openList() {
            renderList();
            app.renderBackupInfo();
            app.renderInstall();
            app.openSheet(app.$('list-sheet'));
        }
        app.$('open-list').addEventListener('click', openList);
        app.$('list-close').addEventListener('click', function () { app.closeSheet(app.$('list-sheet')); });
        app.$('search-input').addEventListener('input', renderList);


        return { renderList: renderList, openList: openList };
    };
})();
