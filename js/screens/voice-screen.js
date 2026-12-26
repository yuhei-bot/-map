/* =========================================================
   現場マップ：声で入れる・声で操作する
   - js/app.js から分けたもの。画面の動きは今までと同じ。
   - app.js の中の名前は、app.〇〇 で使う（app.js が用意する）。
   ========================================================= */
(function () {
    'use strict';
    window.GenbaScreens = window.GenbaScreens || {};
    window.GenbaScreens.voice = function (app) {
        // ---------- 声で入れる・声で操作する ----------
        // 流れ：聞く → 聞き取った言葉を見せる（直せる） → 人がボタンをおして決める。勝手には動かない
        var Voice = window.GenbaVoice;
        var VOICE_EXPLAINED = 'genba_voice_explained';
        var voice = { mode: null, session: null, focusBefore: null };
        var VOICE_TITLES = { memo: '🎤 声でメモ', search: '🎤 声でさがす', command: '🎤 声で操作' };
        var NOT_FOUND = '見つかりませんでした。もう一度話すか、文字でさがしてください。';

        function voiceExplained() {
            try { return localStorage.getItem(VOICE_EXPLAINED) === '1'; } catch (e) { return false; }
        }

        function voiceButtons(list) {
            var row = app.$('voice-buttons');
            row.textContent = '';
            list.forEach(function (b) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'button ' + (b.kind === 'primary' ? 'button-primary' : 'button-secondary');
                btn.textContent = b.label;
                if (b.id) btn.id = b.id;
                btn.addEventListener('click', b.onClick);
                row.appendChild(btn);
            });
        }

        function closeVoice() {
            voiceToken++;
            if (voice.session) voice.session.stop();
            voice.session = null;
            app.$('voice').hidden = true;
            var back = voice.focusBefore;
            voice.mode = null;
            if (back && back.focus && document.body.contains(back)) back.focus();
        }

        // 声が使えないときは、文字で入れる場所へ案内する
        function typeInstead(mode) {
            if (mode === 'memo') {
                app.$('memo-input').focus();
            } else if (mode === 'search') {
                app.$('search-input').focus();
            } else {
                app.openList();
                app.$('search-input').focus();
            }
        }

        function cannotUseVoice(mode, why) {
            app.showDialog('声の入力は今は使えません', why + '\n文字で入れてください。', [
                { label: 'とじる', kind: 'secondary' },
                { label: mode === 'command' ? '文字でさがす' : '文字で入れる', kind: 'primary', onClick: function () { typeInstead(mode); } }
            ]);
        }

        function startVoice(mode) {
            if (!Voice.supported()) {
                cannotUseVoice(mode, 'このスマホ（ブラウザ）では、声の入力が使えません。');
                return;
            }
            if (navigator.onLine === false) {
                cannotUseVoice(mode, '電波がないので、声の入力が使えません。');
                return;
            }
            if (voiceExplained()) { listenNow(mode); return; }
            // はじめての時だけ、マイクを何に使うか、声がどこで処理されるかを先に説明する
            app.showDialog('マイクを使います',
                '話した言葉を文字にするために、スマホのマイクを使います。\n' +
                '声は、文字にするために Google や Apple のコンピューターに送られて処理されることがあります。声の録音は、このアプリには残りません。\n' +
                'このあと出るたずねる画面で「許可」をおしてください。', [
                    { label: 'やめる', kind: 'secondary' },
                    {
                        label: 'つづける', kind: 'primary', onClick: function () {
                            try { localStorage.setItem(VOICE_EXPLAINED, '1'); } catch (e) { /* 次もまた説明するだけ */ }
                            listenNow(mode);
                        }
                    }
                ]);
        }

        function listenNow(mode) {
            if (voice.session) voice.session.stop();
            if (app.$('voice').hidden) voice.focusBefore = document.activeElement;
            voice.mode = mode;
            app.$('voice-title').textContent = VOICE_TITLES[mode];
            app.$('voice-status').hidden = false;
            app.$('voice-status').textContent = mode === 'command'
                ? '聞いています。話してください。\n「〇〇へ行く」か「ここを記録」と話してください。'
                : '聞いています。話してください。';
            app.$('voice-heard').hidden = true;
            app.$('voice-meaning').hidden = true;
            app.$('voice-choices').hidden = true;
            app.$('voice-source').hidden = true;
            voiceButtons([{ label: 'やめる', kind: 'secondary', id: 'voice-stop', onClick: closeVoice }]);
            app.$('voice').hidden = false;
            app.$('voice-stop').focus();
            voice.session = Voice.listen({
                result: function (text) { voice.session = null; showHeard(text); },
                error: function (code) { voice.session = null; showVoiceError(code); }
            });
        }

        function showVoiceError(code) {
            var mode = voice.mode;
            if (!mode) return;
            var msg;
            if (code === 'not-allowed' || code === 'service-not-allowed') {
                msg = 'マイクを使うことが許可されていません。\nスマホの「設定」でマイクを「許可」にするか、文字で入れてください。';
            } else if (code === 'network') {
                msg = '声の入力は今は使えません。電波が弱いかもしれません。\n文字で入れてください。';
            } else if (code === 'not-supported' || code === 'audio-capture') {
                msg = '声の入力は今は使えません。\n文字で入れてください。';
            } else {
                msg = '声が聞き取れませんでした。\nもう一度話すか、文字で入れてください。';
            }
            app.$('voice-status').hidden = false;
            app.$('voice-status').textContent = msg;
            app.$('voice-heard').hidden = true;
            app.$('voice-meaning').hidden = true;
            app.$('voice-choices').hidden = true;
            app.$('voice-source').hidden = true;
            voiceButtons([
                { label: 'もう一度話す', kind: 'primary', onClick: function () { listenNow(mode); } },
                { label: mode === 'command' ? '文字でさがす' : '文字で入れる', kind: 'secondary', onClick: function () { closeVoice(); typeInstead(mode); } },
                { label: 'とじる', kind: 'secondary', onClick: closeVoice }
            ]);
            app.$('voice-buttons').firstChild.focus();
        }

        // 聞き取った言葉を見せる。まちがっていたら、ここで直せる
        function showHeard(text) {
            var mode = voice.mode;
            if (!mode) return;
            // 説明は「聞き取った言葉（まちがっていたら、直せます）」の見出しだけにする（同じことを2回書かない）
            app.$('voice-status').textContent = '';
            app.$('voice-status').hidden = true;
            app.$('voice-text').value = text;
            app.$('voice-heard').hidden = false;
            if (mode === 'command') {
                updateCommand();
            } else {
                voiceButtons([
                    { label: mode === 'memo' ? 'メモに入れる' : 'この言葉でさがす', kind: 'primary', id: 'voice-ok', onClick: applyHeard },
                    { label: 'もう一度話す', kind: 'secondary', onClick: function () { listenNow(mode); } },
                    { label: 'やめる', kind: 'secondary', onClick: closeVoice }
                ]);
            }
            // 文字の欄に合わせると、スマホのキーボードが出てボタンがかくれるので、見出しに合わせる
            var title = app.$('voice-title');
            title.setAttribute('tabindex', '-1');
            title.focus();
        }

        function applyHeard() {
            var text = app.$('voice-text').value.trim();
            var mode = voice.mode;
            if (!text) {
                app.$('voice-status').hidden = false;
                app.$('voice-status').textContent = '言葉が空です。もう一度話すか、文字で入れてください。';
                return;
            }
            closeVoice();
            if (mode === 'memo') {
                // いま書いてあるメモは消さずに、うしろに足す
                var box = app.$('memo-input');
                var now = box.value.replace(/\s+$/, '');
                box.value = now ? now + '\n' + text : text;
                box.dispatchEvent(new Event('input'));
                app.showToast('メモに入れました。「保存する」をおすと残ります');
            } else {
                app.$('search-input').value = text;
                app.renderList();
                app.$('search-input').focus();
            }
        }

        // 自分の記録から、言われた場所をさがす（近い順。位置がわからないときは★と新しい順）
        function findPlaces(place) {
            var q = Voice.normalize(place);
            if (!q) return [];
            var useDistance = app.here.status === 'on' && !!app.here.pos;
            return app.usableRecords().map(function (d, i) {
                return { d: d, i: i, m: useDistance ? app.distanceMeters(app.here.pos, d) : null };
            }).filter(function (x) {
                var memo = Voice.normalize(x.d.text);
                var name = Voice.normalize(app.iconName(x.d.icon));
                return (memo && memo.indexOf(q) !== -1) || (name && (name.indexOf(q) !== -1 || q.indexOf(name) !== -1));
            }).sort(function (a, b) {
                if (useDistance) return a.m - b.m;
                if (!!a.d.isFav !== !!b.d.isFav) return a.d.isFav ? -1 : 1;
                return b.i - a.i;
            });
        }

        var voiceToken = 0;

        function placeChoice(title, sub, onGo, label) {
            var li = document.createElement('li');
            li.className = 'voice-choice';
            var ic = document.createElement('span');
            ic.className = 'voice-choice-icon';
            ic.setAttribute('aria-hidden', 'true');
            ic.textContent = '📍';
            var tx = document.createElement('span');
            tx.className = 'voice-choice-text';
            var t = document.createElement('span');
            t.className = 'voice-choice-memo';
            t.textContent = title;
            tx.appendChild(t);
            if (sub) {
                var s2 = document.createElement('span');
                s2.className = 'voice-choice-sub';
                s2.textContent = sub;
                tx.appendChild(s2);
            }
            var go = document.createElement('button');
            go.type = 'button';
            go.className = 'button button-primary';
            go.textContent = '行く';
            go.setAttribute('aria-label', label);
            go.addEventListener('click', onGo);
            li.appendChild(ic);
            li.appendChild(tx);
            li.appendChild(go);
            return li;
        }

        // 声の「〇〇へ行く」で、記録になかった場所を住所・駅名でさがす
        function voiceAddressSearch(place) {
            var token = ++voiceToken;
            var meaning = app.$('voice-meaning');
            var btn = app.$('voice-address');
            if (btn) { btn.disabled = true; btn.textContent = 'さがしています…'; }
            meaning.textContent = '「' + place + '」を住所・駅名でさがしています…';
            var again = { label: 'もう一度話す', kind: 'secondary', onClick: function () { listenNow('command'); } };
            var stop = { label: 'やめる', kind: 'secondary', onClick: closeVoice };
            app.Address.search(place).then(function (r) {
                if (token !== voiceToken || voice.mode !== 'command') return; // とじた・言葉を直したあとなら使わない
                app.$('voice-source').hidden = false;
                if (!r.ok) {
                    meaning.textContent = app.ADDRESS_DOWN;
                    voiceButtons([again, stop]);
                    return;
                }
                if (r.items.length === 0) {
                    meaning.textContent = NOT_FOUND;
                    voiceButtons([
                        again,
                        { label: '文字でさがす', kind: 'secondary', onClick: function () { closeVoice(); app.openPlace(place); } },
                        stop
                    ]);
                    return;
                }
                var useDistance = app.here.status === 'on' && !!app.here.pos;
                var items = r.items.slice(0, 5).map(function (it) { return { it: it, m: useDistance ? app.distanceMeters(app.here.pos, it) : null }; });
                if (useDistance) items.sort(function (a, b) { return a.m - b.m; });
                meaning.textContent = '住所・駅名で ' + items.length + '件 見つかりました。\n' +
                    (useDistance && items.length > 1 ? '近い順にならべました。' : '') + '行きたい場所の「行く」をおしてください。';
                var ul = app.$('voice-choices');
                ul.textContent = '';
                items.forEach(function (x) {
                    ul.appendChild(placeChoice(x.it.title, x.m !== null ? app.distanceText(x.m) : '', function () {
                        app.History.add(x.it);
                        closeVoice();
                        app.openRoute(x.it);
                    }, x.it.title + ' へ行く'));
                });
                ul.hidden = false;
                voiceButtons([again, stop]);
            });
        }

        // 声の操作：聞き取った言葉（直したら、直した言葉）から、することを決めて見せる
        function updateCommand() {
            voiceToken++; // 前にたのんだ住所さがしの答えは、もう使わない
            app.$('voice-source').hidden = true;
            var cmd = Voice.parseCommand(app.$('voice-text').value);
            var meaning = app.$('voice-meaning');
            var ul = app.$('voice-choices');
            ul.textContent = '';
            ul.hidden = true;
            meaning.hidden = false;
            var again = { label: 'もう一度話す', kind: 'secondary', onClick: function () { listenNow('command'); } };
            var stop = { label: 'やめる', kind: 'secondary', onClick: closeVoice };

            if (cmd.type === 'record') {
                meaning.textContent = 'いまの場所で、記録の画面を開きます。\n（保存は、あとで自分で「保存する」をおします）';
                voiceButtons([
                    {
                        label: '記録の画面を開く', kind: 'primary', id: 'voice-ok', onClick: function () {
                            closeVoice();
                            app.explainLocationThen(app.findCurrentPlace);
                        }
                    }, again, stop
                ]);
                return;
            }
            if (cmd.type === 'go') {
                var found = findPlaces(cmd.place);
                if (found.length === 0) {
                    // 自分の記録にないときは、住所・駅名でさがす（さがすのは、ボタンをおしたときだけ）
                    meaning.textContent = '「' + cmd.place + '」の記録はありません。\n住所や駅の名前として、地図でさがせます。';
                    voiceButtons([
                        { label: '「' + cmd.place + '」を住所・駅名でさがす', kind: 'primary', id: 'voice-address', onClick: function () { voiceAddressSearch(cmd.place); } },
                        again, stop
                    ]);
                    app.$('voice-source').hidden = false;
                    return;
                }
                meaning.textContent = found.length === 1
                    ? '「' + cmd.place + '」の記録が見つかりました。\n「行く」をおすと、地図アプリで道案内を開きます。'
                    : '「' + cmd.place + '」の記録が ' + found.length + '件 見つかりました。\n' +
                      (found[0].m !== null ? '近い順にならべました。' : '') + '行きたい場所の「行く」をおしてください。';
                found.slice(0, 10).forEach(function (x) {
                    var li = document.createElement('li');
                    li.className = 'voice-choice';
                    var ic = document.createElement('span');
                    ic.className = 'voice-choice-icon';
                    ic.setAttribute('aria-hidden', 'true');
                    ic.textContent = x.d.icon || '📍';
                    var tx = document.createElement('span');
                    tx.className = 'voice-choice-text';
                    var memo = document.createElement('span');
                    memo.className = 'voice-choice-memo';
                    memo.textContent = app.memoOf(x.d);
                    var sub = document.createElement('span');
                    sub.className = 'voice-choice-sub';
                    sub.textContent = (x.d.isFav ? '★ ' : '') + app.iconName(x.d.icon) + (x.m !== null ? '　' + app.distanceText(x.m) : '');
                    tx.appendChild(memo);
                    tx.appendChild(sub);
                    var go = document.createElement('button');
                    go.type = 'button';
                    go.className = 'button button-primary';
                    go.textContent = '行く';
                    go.setAttribute('aria-label', app.memoOf(x.d) + ' へ行く');
                    go.addEventListener('click', function () { closeVoice(); app.openRoute(x.d); });
                    li.appendChild(ic);
                    li.appendChild(tx);
                    li.appendChild(go);
                    ul.appendChild(li);
                });
                ul.hidden = false;
                voiceButtons([again, stop]);
                return;
            }
            meaning.textContent = 'わかりませんでした。\n「〇〇へ行く」か「ここを記録」と話してください。';
            voiceButtons([Object.assign({}, again, { kind: 'primary' }), stop]);
        }

        app.$('voice-text').addEventListener('input', function () {
            if (voice.mode === 'command') updateCommand();
        });
        app.$('voice-memo').addEventListener('click', function () { startVoice('memo'); });
        app.$('voice-search').addEventListener('click', function () { startVoice('search'); });
        app.$('voice-command').addEventListener('click', function () { startVoice('command'); });

        return { closeVoice: closeVoice };
    };
})();
