/* 画面の動き。画面は3つ：home（まとめと一覧）・entry（記録する）・settings（設定）
   スマホの「もどる」でも戻れるように、画面を開くたびに履歴を1つ足す */
(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    var VIEWS = ['home', 'entry', 'settings'];
    var SAVE_ERROR = 'スマホの空きが足りないか、保存が止められています。いらない写真などを消すか、「プライベート」ではないふつうの画面で開いて、もう一度おしてください。';

    var current = 'home';
    var month = Store.dateText(new Date()).slice(0, 7);
    var draft = null;      // 記録する画面で、いま入れている中身
    var original = '';     // 開いたときの中身（書きかけかどうかを見分ける）
    var leaving = false;   // 確認がすんだので、そのまま戻ってよい
    var closeDialog = null;

    function yen(n) { return (n < 0 ? '−' : '') + Math.abs(n).toLocaleString('ja-JP') + '円'; }
    function daysAgo(n) { var d = new Date(); d.setDate(d.getDate() - n); return Store.dateText(d); }
    function monthName(m) { return Number(m.slice(0, 4)) + '年' + Number(m.slice(5)) + '月'; }
    function shiftMonth(m, n) { return Store.dateText(new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + n, 1)).slice(0, 7); }
    function dayName(s) {
        var p = s.split('-').map(Number);
        return p[1] + '月' + p[2] + '日（' + '日月火水木金土'[new Date(p[0], p[1] - 1, p[2]).getDay()] + '）';
    }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    }
    function icon(text) { var e = el('span', 'icon', text); e.setAttribute('aria-hidden', 'true'); return e; }
    function press(btn, on) { btn.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    function sum(list) { return list.reduce(function (t, x) { return t + x.amount; }, 0); }

    // ---------- 確認の窓 ----------
    function ask(o) {
        return new Promise(function (resolve) {
            var d = $('dialog');
            $('dialog-title').textContent = o.title;
            $('dialog-body').textContent = o.body;
            $('dialog-ok').textContent = o.ok;
            $('dialog-ok').className = 'btn wide' + (o.danger ? ' danger-fill' : '');
            $('dialog-cancel').textContent = o.cancel || '';
            $('dialog-cancel').hidden = !o.cancel;
            closeDialog = function (answer) { closeDialog = null; d.close(); resolve(answer); };
            d.showModal();
            (o.cancel ? $('dialog-cancel') : $('dialog-ok')).focus(); // うっかり決定しないように、やめる側から
        });
    }
    $('dialog-ok').onclick = function () { if (closeDialog) closeDialog(true); };
    $('dialog-cancel').onclick = function () { if (closeDialog) closeDialog(false); };
    $('dialog').addEventListener('cancel', function (e) { e.preventDefault(); if (closeDialog) closeDialog(false); });
    function tell(title, body) { return ask({ title: title, body: body, ok: 'わかりました' }); }

    function notice(text, bad) {
        $('notice').textContent = text || '';
        $('notice').className = 'notice' + (bad ? ' bad' : '');
        $('notice').hidden = !text;
    }

    // ---------- 画面の切りかえ ----------
    function show(view) {
        current = view;
        VIEWS.forEach(function (v) { $(v).hidden = v !== view; });
        if (view === 'home') renderHome();
        if (view === 'settings') renderSettings();
        window.scrollTo(0, 0);
        if (view !== 'home') $(view + '-title').focus({ preventScroll: true });
    }
    function open(view) { history.pushState({ view: view }, ''); show(view); }
    function isDirty() { return current === 'entry' && JSON.stringify(draft) !== original; }
    function leave() { leaving = true; history.back(); }

    window.addEventListener('popstate', function (e) {
        var blocked = closeDialog || (isDirty() && !leaving);
        if (blocked) {
            history.pushState({ view: current }, ''); // いまの画面にとどまる
            if (closeDialog) { closeDialog(false); return; }
            ask({ title: '書きかけをやめますか？', body: 'いま入れた中身は、残りません。', ok: 'やめる', cancel: '書くのをつづける', danger: true })
                .then(function (yes) { if (yes) leave(); });
            return;
        }
        leaving = false;
        var view = e.state && e.state.view;
        if (view === 'entry') { prepareEntry(null); show('entry'); }
        else show(view === 'settings' ? 'settings' : 'home');
    });
    document.querySelectorAll('.back').forEach(function (b) { b.onclick = function () { history.back(); }; });

    // ---------- 最初の画面 ----------
    function readSafely() {
        try {
            var data = Store.read();
            if (Store.wasBroken() && !readSafely.told) {
                readSafely.told = true;
                notice('読めない記録がありました。元の中身は消さずに、別に残してあります。書き出したファイルがあれば、「設定」から読み込めます。', true);
            }
            return data;
        } catch (e) {
            notice('記録を読めませんでした。' + SAVE_ERROR, true);
            return { budget: null, items: [] };
        }
    }

    function renderHome() {
        var data = readSafely();
        var thisMonth = daysAgo(0).slice(0, 7);
        var items = data.items.filter(function (x) { return x.date.slice(0, 7) === month; });
        var outs = items.filter(function (x) { return x.kind === 'out'; });
        var ins = items.filter(function (x) { return x.kind === 'in'; });
        var spent = sum(outs), income = sum(ins);

        $('month-title').textContent = monthName(month);
        var last = data.items.reduce(function (m, x) { var k = x.date.slice(0, 7); return k > m ? k : m; }, thisMonth);
        $('next-month').disabled = month >= last;
        $('prev-month').disabled = month <= '2000-01';
        $('spent-label').textContent = month === thisMonth ? '今月 使ったお金' : 'この月に使ったお金';
        $('spent').textContent = yen(spent);

        var hasBudget = data.budget !== null && month === thisMonth;
        $('budget-box').hidden = !hasBudget;
        if (hasBudget) {
            var rest = data.budget - spent;
            $('budget-box').className = rest < 0 ? 'over' : '';
            $('budget-bar').style.width = Math.min(100, spent / data.budget * 100) + '%';
            $('budget-text').textContent = rest < 0
                ? '決めた金額より ' + yen(-rest) + ' 多く使っています'
                : 'あと ' + yen(rest) + ' 使えます（決めた金額は ' + yen(data.budget) + '）';
        }
        $('income-box').hidden = !ins.length;
        $('income').textContent = yen(income);
        $('balance-label').textContent = income >= spent ? 'のこったお金' : '足りないお金';
        $('balance').textContent = yen(Math.abs(income - spent));

        $('empty').hidden = items.length > 0;
        // iPhone は、ホーム画面に置く前と後で記録の置き場所が分かれるので、まだ何も書いていないうちに知らせる
        var installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
        $('first-tip').hidden = data.items.length > 0 || installed || !matchMedia('(pointer: coarse)').matches;
        $('breakdown').hidden = !outs.length;
        $('history').hidden = !items.length;
        renderBreakdown(outs, spent);
        renderDays(items);
    }

    function renderBreakdown(outs, total) {
        var rows = Store.CATS.out.map(function (c) {
            return { cat: Store.category('out', c[0]), amount: sum(outs.filter(function (x) { return x.cat === c[0]; })) };
        }).filter(function (r) { return r.amount > 0; }).sort(function (a, b) { return b.amount - a.amount; });
        $('breakdown-list').replaceChildren.apply($('breakdown-list'), rows.map(function (r) {
            var li = el('li'), row = el('div', 'row'), name = el('span'), value = el('span', '', yen(r.amount) + ' ');
            var pct = r.amount / total * 100;
            name.append(icon(r.cat.icon), ' ' + r.cat.name);
            value.append(el('span', 'pct', pct < 1 ? '1%より少ない' : Math.round(pct) + '%'));
            row.append(name, value);
            var track = el('div', 'track'), fill = el('div', 'fill');
            track.setAttribute('aria-hidden', 'true');
            fill.style.width = pct + '%';
            track.append(fill);
            li.append(row, track);
            return li;
        }));
    }

    function renderDays(items) {
        var box = document.createDocumentFragment(), day = '';
        items.sort(function (a, b) { return a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.createdAt - a.createdAt; });
        items.forEach(function (x) {
            if (x.date !== day) {
                day = x.date;
                var used = sum(items.filter(function (y) { return y.date === day && y.kind === 'out'; }));
                var h = el('h3', 'day');
                h.append(el('span', '', dayName(day)));
                if (used) h.append(el('span', '', '使った ' + yen(used)));
                box.append(h);
            }
            var c = Store.category(x.kind, x.cat);
            var b = el('button', 'btn item'), what = el('span', 'what', c.name);
            b.type = 'button';
            if (x.memo) what.append(el('span', 'memo', x.memo));
            b.append(icon(c.icon), what, el('span', 'yen ' + x.kind, (x.kind === 'in' ? '入った ' : '') + yen(x.amount)));
            b.onclick = function () { prepareEntry(x); open('entry'); };
            box.append(b);
        });
        $('days').replaceChildren(box);
    }

    $('prev-month').onclick = function () { notice(''); month = shiftMonth(month, -1); renderHome(); };
    $('next-month').onclick = function () { notice(''); month = shiftMonth(month, 1); renderHome(); };
    $('add').onclick = function () { prepareEntry(null); open('entry'); };
    $('open-settings').onclick = function () { notice(''); open('settings'); };
    $('open-tip').onclick = function () { open('settings'); $('install-tip').scrollIntoView(); };

    // ---------- 記録する画面 ----------
    function prepareEntry(item) {
        notice('');
        draft = item
            ? { id: item.id, kind: item.kind, amount: item.amount, cat: item.cat, date: item.date, memo: item.memo }
            : { id: '', kind: 'out', amount: 0, cat: '', date: daysAgo(0), memo: '' };
        original = JSON.stringify(draft);
        $('entry-title').textContent = item ? '記録を直す' : '記録する';
        $('save').textContent = item ? '直して保存する' : '保存する';
        $('remove').hidden = !item;
        $('memo').value = draft.memo;
        error('amount', '');
        error('cat', '');
        renderEntry();
        document.querySelector('#entry main').scrollTop = 0;
        requestAnimationFrame(function () { document.querySelector('#entry main').scrollTop = 0; });
    }
    function error(which, text) { $(which + '-error').textContent = text; $(which + '-error').hidden = !text; }

    function renderEntry() {
        document.querySelectorAll('[data-kind]').forEach(function (b) { press(b, b.dataset.kind === draft.kind); });
        $('amount').textContent = yen(draft.amount);
        $('cat-title').textContent = draft.kind === 'out' ? '何に使った？' : 'どんなお金？';
        $('cats').replaceChildren.apply($('cats'), Store.CATS[draft.kind].map(function (c) {
            var b = el('button', 'btn choice');
            b.type = 'button';
            b.append(icon(c[2]), c[1]);
            press(b, draft.cat === c[0]);
            b.onclick = function () {
                draft.cat = c[0];
                error('cat', '');
                Array.from($('cats').children).forEach(function (o) { press(o, o === b); });
            };
            return b;
        }));
        renderDate();
    }
    function renderDate() {
        $('date').value = draft.date;
        press($('today'), draft.date === daysAgo(0));
        press($('yesterday'), draft.date === daysAgo(1));
    }

    function key(k) {
        error('amount', '');
        if (k === 'back') draft.amount = Math.floor(draft.amount / 10);
        else {
            var n = Number(String(draft.amount) + k);
            if (n > Store.MAX) error('amount', yen(Store.MAX) + 'より大きい金額は入れられません。');
            else draft.amount = n;
        }
        $('amount').textContent = yen(draft.amount);
    }
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'back'].forEach(function (k) {
        var b = el('button', 'btn' + (k === 'back' ? ' word' : ''), k === 'back' ? '1つ消す' : k);
        b.type = 'button';
        b.onclick = function () { key(k); };
        $('keypad').append(b);
    });
    // パソコンのキーボードでも、数字を打てるように
    document.addEventListener('keydown', function (e) {
        if (current !== 'entry' || closeDialog || e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
        if (/^[0-9]$/.test(e.key)) key(e.key);
        else if (e.key === 'Backspace') { e.preventDefault(); key('back'); }
    });

    document.querySelectorAll('[data-kind]').forEach(function (b) {
        b.onclick = function () {
            if (draft.kind === b.dataset.kind) return;
            draft.kind = b.dataset.kind;
            draft.cat = '';
            error('cat', '');
            renderEntry();
        };
    });
    $('today').onclick = function () { draft.date = daysAgo(0); renderDate(); };
    $('yesterday').onclick = function () { draft.date = daysAgo(1); renderDate(); };
    // 打っている途中（年を書きかけなど）は待ち、終わってから確かめる
    $('date').addEventListener('change', function () {
        if (Store.validDate(this.value)) {
            draft.date = this.value;
            press($('today'), draft.date === daysAgo(0));
            press($('yesterday'), draft.date === daysAgo(1));
        }
    });
    $('date').addEventListener('blur', renderDate);
    $('memo').addEventListener('input', function () { draft.memo = this.value; });
    $('memo').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) this.blur(); });

    $('save').onclick = function () {
        if (leaving) return; // 2回続けておしても、1つだけ記録する
        renderDate();
        error('amount', draft.amount ? '' : '金額を入れてください。');
        error('cat', draft.cat ? '' : (draft.kind === 'out' ? '何に使ったか' : 'どんなお金か') + 'を、下からえらんでください。');
        if (!draft.amount) { $('amount').scrollIntoView({ block: 'center' }); return; }
        if (!draft.cat) { $('cats').scrollIntoView({ block: 'center' }); return; }
        var item;
        try { item = Store.save(Object.assign({}, draft, { memo: draft.memo.trim() })); }
        catch (e) { tell('保存できませんでした', SAVE_ERROR); return; }
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () { });
        month = item.date.slice(0, 7);
        notice('✓ ' + dayName(item.date) + '　' + Store.category(item.kind, item.cat).name + ' ' + yen(item.amount) + (draft.id ? ' に直しました' : ' を記録しました'));
        leave();
    };
    $('remove').onclick = function () {
        var id = draft.id, was = JSON.parse(original);
        ask({
            title: 'この記録を消しますか？', danger: true, ok: '消す', cancel: '消さない',
            body: dayName(was.date) + '　' + Store.category(was.kind, was.cat).name + ' ' + yen(was.amount) + '\n消すと、元にもどせません。'
        }).then(function (yes) {
            if (!yes) return;
            try { Store.remove(id); } catch (e) { tell('消せませんでした', SAVE_ERROR); return; }
            notice('記録を消しました');
            leave();
        });
    };

    // ---------- 設定 ----------
    function renderSettings() {
        var b = readSafely().budget;
        $('budget').value = b === null ? '' : b.toLocaleString('ja-JP');
        $('budget-message').textContent = '';
        renderExportDate();
    }
    function renderExportDate() {
        var d = Store.lastExport();
        $('last-export').textContent = Store.validDate(d) ? '最後に書き出した日：' + d.slice(0, 4) + '年' + dayName(d) : 'まだ一度も書き出していません。';
    }
    $('save-budget').onclick = function () {
        var text = $('budget').value.normalize('NFKC').replace(/[,、\s円¥]/g, '');
        var n = text === '' ? null : /^\d+$/.test(text) ? Number(text) : NaN;
        if (n !== null && !Store.validAmount(n)) {
            $('budget-message').textContent = '1から' + Store.MAX.toLocaleString('ja-JP') + 'までの数字だけを入れてください。';
            $('budget').focus();
            return;
        }
        try { Store.setBudget(n); } catch (e) { tell('保存できませんでした', SAVE_ERROR); return; }
        renderSettings();
        $('budget-message').textContent = n === null ? '✓ 金額を決めるのをやめました' : '✓ 1か月 ' + yen(n) + ' に決めました';
    };

    // スマホでは「どこに残すか」をえらべる共有の画面を使い、なければダウンロードする
    function giveFile(name, text, type) {
        var file = new File([text], name, { type: type });
        if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
            return navigator.share({ files: [file] }).then(function () { return true; }, function (e) {
                if (e.name === 'AbortError') return false; // とちゅうでやめた
                return download(file);
            });
        }
        return Promise.resolve(download(file));
    }
    function download(file) {
        var a = el('a'), url = URL.createObjectURL(file);
        a.href = url;
        a.download = file.name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        return true;
    }
    function exportWith(make, name, type, after) {
        var text;
        try { text = make(); } catch (e) { tell('書き出せませんでした', SAVE_ERROR); return; }
        giveFile(name, text, type).then(function (done) { if (done && after) after(); });
    }
    $('export').onclick = function () {
        exportWith(Store.exportText, 'kakeibo-' + daysAgo(0) + '.json', 'application/json', function () { Store.markExport(); renderExportDate(); });
    };
    $('csv').onclick = function () { exportWith(Store.csv, 'kakeibo-' + daysAgo(0) + '.csv', 'text/csv'); };

    $('import').addEventListener('change', function () {
        var input = this, file = input.files[0];
        if (!file) return;
        file.text().then(function (text) {
            var data = Store.parseImport(text);
            if (!data) return tell('読み込めませんでした', 'この家計簿で書き出したファイルではないようです。「kakeibo-」で始まり「.json」で終わるファイルをえらんでください。');
            var plan = Store.merge(data, true);
            var extra = data.skipped ? '\n読めない記録が' + data.skipped + '件あり、それは入りません。' : '';
            if (!plan.added && !plan.updated) return tell('新しい記録はありません', 'このファイルの記録は、もう全部入っています。' + extra);
            return ask({
                title: 'この記録を読み込みますか？', ok: '読み込む', cancel: 'やめる',
                body: '足す記録：' + plan.added + '件\n新しい中身に直す記録：' + plan.updated + '件\n今ある記録は消えません。' + extra
            }).then(function (yes) {
                if (!yes) return;
                Store.merge(data);
                renderSettings();
                return tell('読み込みました', '記録を' + (plan.added + plan.updated) + '件、入れました。');
            });
        }).catch(function () { tell('読み込めませんでした', SAVE_ERROR); }).then(function () { input.value = ''; });
    });

    // ---------- はじまり ----------
    // 開いたまま月が変わったら、新しい月を出す
    var seenMonth = month;
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) return;
        var now = daysAgo(0).slice(0, 7);
        if (now !== seenMonth && month === seenMonth) month = now;
        seenMonth = now;
        if (current === 'home') renderHome();
    });
    // ほかの画面で書いた記録を、こちらにも出す
    window.addEventListener('storage', function (e) { if (e.key === Store.KEY && current === 'home') renderHome(); });

    history.replaceState({ view: 'home' }, '');
    show('home');

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
        window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { /* 使えなくても、ふつうに動く */ }); });
    }
})();
