/* 画面の動き。画面は6つ：home（まとめと一覧）・entry（記録する）・search（さがす）・year（1年のまとめ）・settings（設定）・cats-view（種類を変える）
   スマホの「もどる」でも戻れるように、画面を開くたびに履歴を1つ足す */
(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    var VIEWS = ['home', 'entry', 'search', 'year', 'settings', 'cats-view'];
    var SAVE_ERROR = 'スマホの空きが足りないか、保存が止められています。いらない写真などを消すか、「プライベート」ではないふつうの画面で開いて、もう一度おしてください。';

    var current = 'home';
    var month = Store.dateText(new Date()).slice(0, 7);
    var draft = null;      // 記録する画面で、いま入れている中身
    var original = '';     // 開いたときの中身（書きかけかどうかを見分ける）
    var leaving = false;   // 確認がすんだので、そのまま戻ってよい
    var budgetFromHome = false; // 最初の画面の「決める」から設定を開いた
    var closeDialog = null;
    var from = 'home';     // いまの画面を、どの画面から開いたか
    var filled = false;    // レシートや前の記録から、中身を入れてあるか（「よく使う記録」をまちがっておすと消えるので、出さない）
    var day = '';          // カレンダーでえらんでいる日
    var calc = { parts: [], cur: 0 }; // 足し算：もう足した金額と、いま打っている金額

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
    // 行が変わるときは、言葉のまとまりごとに次の行へ送る
    function phrases(box, list) { box.replaceChildren.apply(box, list.filter(Boolean).map(function (t) { return el('span', 'phrase', t); })); }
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
        [$('notice'), $('search-notice')].forEach(function (n) { // さがす画面から直したときは、そちらに出す
            n.textContent = text || '';
            n.className = 'notice' + (bad ? ' bad' : '');
            n.hidden = !text;
        });
    }

    // ---------- 画面の切りかえ ----------
    function show(view) {
        current = view;
        VIEWS.forEach(function (v) { $(v).hidden = v !== view; });
        if (view === 'home') renderHome();
        if (view === 'search') loadSearch();
        if (view === 'year') renderYear();
        if (view === 'settings') { budgetFromHome = false; renderSettings(); }
        if (view === 'cats-view') renderCats();
        window.scrollTo(0, view === 'search' ? search.scroll : 0);
        if (view !== 'home') $(view + '-title').focus({ preventScroll: true });
    }
    function open(view) { from = current; history.pushState({ view: view }, ''); show(view); }
    function isDirty() { return current === 'entry' && JSON.stringify(draft) !== original; }
    function leave() { leaving = true; history.back(); }

    window.addEventListener('popstate', function (e) {
        if ($('receipt-form').open) { stopReading(); $('receipt-form').close(); receiptClosing = false; return; }
        var form = $('cat-form').open;
        var blocked = closeDialog || form || (isDirty() && !leaving);
        if (blocked) {
            history.pushState({ view: current }, ''); // いまの画面にとどまる
            if (closeDialog) { closeDialog(false); return; }
            if (form) { $('cat-form').close(); return; }
            ask({ title: '書きかけをやめますか？', body: 'いま入れた中身は、残りません。', ok: 'やめる', cancel: '書くのをつづける', danger: true })
                .then(function (yes) { if (yes) leave(); });
            return;
        }
        leaving = false;
        var view = e.state && e.state.view;
        if (view === 'entry') { prepareEntry(null); show('entry'); }
        else show(VIEWS.indexOf(view) >= 0 ? view : 'home');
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
            return { budget: null, repeats: [], items: [] };
        }
    }
    // 日にちが来た「毎月の記録」を入れる
    function autoRecord() {
        try {
            var n = Store.applyRepeats(daysAgo(0));
            if (n) notice('✓ 毎月の記録を' + n + '件、自動で入れました');
        } catch (e) { notice('毎月の記録を入れられませんでした。' + SAVE_ERROR, true); }
    }

    function renderHome() {
        $('open-receipt').hidden = !Receipt.passcode();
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

        renderCompare(data.items, spent, month === thisMonth);
        renderBackupTip(data.items);

        var hasBudget = data.budget !== null && month === thisMonth;
        $('budget-box').hidden = !hasBudget;
        if (hasBudget) {
            var rest = data.budget - spent;
            $('budget-box').className = rest < 0 ? 'over' : '';
            $('budget-bar').style.width = Math.min(100, spent / data.budget * 100) + '%';
            phrases($('budget-text'), rest < 0
                ? ['決めた金額より ', yen(-rest) + ' 多く使っています']
                : ['あと ' + yen(rest) + ' 使えます', '（決めた金額は ' + yen(data.budget) + '）']);
        }
        renderIncome('', income, spent);
        renderBalanceNote(income, spent, hasBudget, month === thisMonth);
        // お知らせは1つずつ。記録が消えるほうが困るので、書き出しを先に出す
        $('budget-tip').hidden = !data.items.length || data.budget !== null || month !== thisMonth || Store.budgetSkipped() || !$('backup-tip').hidden;
        $('more').hidden = !data.items.length;

        renderCalendar(items);
        renderLimits(outs, month === thisMonth);
        $('empty').hidden = items.length > 0;
        // iPhone は、ホーム画面に置く前と後で記録の置き場所が分かれるので、まだ何も書いていないうちに知らせる
        var installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
        var phone = matchMedia('(pointer: coarse)').matches;
        $('first-note').hidden = data.items.length > 0;
        phrases($('first-note'), ['記録は、', 'この' + (phone ? 'スマホ' : 'パソコン') + 'の中だけに残ります。']);
        $('first-tip').hidden = data.items.length > 0 || installed || !phone;
        $('breakdown').hidden = !outs.length;
        $('history').hidden = !items.length;
        renderBreakdown(outs, spent);
        renderDays(items);
    }

    // 「あと使えるお金」と「のこったお金」の、どちらを見ればいいか
    function renderBalanceNote(income, spent, hasBudget, isNow) {
        var show = income > 0 && income >= spent;
        $('balance-note').hidden = !show;
        if (show) phrases($('balance-note'), !isNow ? ['「のこったお金」が、貯金の目安です。'] : [hasBudget && spent <= readSafely().budget && '買うときは「あと〇円」を見てください。',
            '「のこったお金」は入ったお金ののこりで、', '月の終わりの分が貯金の目安です。']);
    }
    $('budget-set').onclick = function () { notice(''); open('settings'); budgetFromHome = true; $('budget').focus(); };
    $('budget-skip').onclick = function () { Store.skipBudget(); renderHome(); notice('わかりました。決めたくなったら、「設定」で決められます'); window.scrollTo(0, 0); };

    function renderIncome(prefix, income, spent) {
        $(prefix + 'income-box').hidden = !income;
        $(prefix + 'income').textContent = yen(income);
        $(prefix + 'balance-label').textContent = income >= spent ? 'のこったお金' : '足りないお金';
        $(prefix + 'balance').textContent = yen(Math.abs(income - spent));
    }

    // 先月よりいくらプラスか。くらべられないときは出さず、多く使った月も責めない
    // 今月は「先月の同じ日まで」の使ったお金とくらべる（給料の前は、のこったお金がマイナスに見えるため）
    // 終わった月は、のこったお金でくらべる。入ったお金の記録がなければ、使ったお金でくらべる
    function renderCompare(items, spent, isNow) {
        var before = shiftMonth(month, -1), today = daysAgo(0).slice(8);
        var prev = items.filter(function (x) { return x.kind === 'out' && x.date.slice(0, 7) === before; });
        $('plus').hidden = $('compare').hidden = true;
        if (!prev.length || month > daysAgo(0).slice(0, 7)) return;
        if (isNow) {
            prev = prev.filter(function (x) { return x.date.slice(8) <= today; });
            var outs = items.filter(function (x) { return x.kind === 'out' && x.date.slice(0, 7) === month && x.date.slice(8) <= today; });
            if (!outs.length) return; // まだ何も書いていないのに、ほめない
            var more = sum(outs) - sum(prev);
            if (more < 0) plus('先月の同じころより', -more);
            else plain(more ? ['先月の同じころより ', yen(more) + ' 多く使っています'] : ['先月の同じころと同じです']);
            return;
        }
        var rest = monthRest(items, month), was = monthRest(items, before);
        if (rest === null || was === null) {
            var diff = spent - sum(prev);
            plain(diff ? ['前の月より ', yen(Math.abs(diff)) + (diff > 0 ? ' 多く使いました' : ' 少ないです')] : ['前の月と同じです']);
        } else if (rest > was && rest >= 0) plus('のこったお金が、前の月より', rest - was);
        else if (rest > was) plain(['前の月より ', yen(rest - was) + ' よくなりました']);
        else plain(rest < was ? ['のこったお金は、前の月より ', yen(was - rest) + ' 少ないです'] : ['のこったお金は、', '前の月と同じです']);

        function plus(lead, n) {
            $('plus').hidden = false;
            $('plus-lead').textContent = lead;
            phrases($('plus-amount'), [yen(n) + ' ', 'プラス！']);
        }
        function plain(list) { $('compare').hidden = false; phrases($('compare'), list); }
    }
    // その月の、のこったお金。使ったお金と入ったお金の両方の記録がなければ null
    function monthRest(items, m) {
        var list = items.filter(function (x) { return x.date.slice(0, 7) === m; });
        var ins = list.filter(function (x) { return x.kind === 'in'; });
        return ins.length && ins.length < list.length ? sum(ins) * 2 - sum(list) : null;
    }

    // 書き出しをすすめる：一度もなければ、使い始めて3日か、記録が10件（iPhone の Safari は、7日ほど開かないと消すことがあるため）
    // 一度書き出していれば、30日たって新しい記録があるとき
    function renderBackupTip(items) {
        var last = Store.lastExport(), show = false;
        if (items.length && !(Store.snoozedUntil() > daysAgo(0))) {
            if (Store.validDate(last)) {
                show = last <= daysAgo(30) && items.some(function (x) { return Store.dateText(new Date(x.updatedAt)) > last; });
            } else {
                last = '';
                var made = items.filter(function (x) { return x.createdAt > 0; });
                show = made.length >= 10 || made.some(function (x) { return Store.dateText(new Date(x.createdAt)) <= daysAgo(3); });
            }
        }
        $('backup-tip').hidden = !show;
        $('backup-text').textContent = (last ? '30日以上、記録を書き出していません。' : '記録を、まだファイルに書き出していません。') + 'スマホをなくすと、記録も消えます。';
    }
    $('backup-now').onclick = exportAll;
    $('backup-later').onclick = function () { Store.snooze(daysAgo(-7)); renderHome(); };

    // ますが小さいので、1万円からは「1.2万」のように短くする（読み上げと、下に出る中身は正しい金額）
    function shortYen(n) {
        if (n < 10000) return n.toLocaleString('ja-JP');
        var man = Math.floor(n / 1000) / 10;
        return (man < 100 ? man : Math.floor(man)) + '万';
    }
    function renderCalendar(items) {
        if (day.slice(0, 7) !== month) day = '';
        var y = Number(month.slice(0, 4)), m = Number(month.slice(5));
        var cells = [], count = new Date(y, m, 0).getDate(), today = daysAgo(0);
        for (var d = 1; d <= count; d++) cells.push(cell(month + '-' + String(d).padStart(2, '0'), d));
        cells[0].style.gridColumnStart = new Date(y, m - 1, 1).getDay() + 1;
        $('calendar').replaceChildren.apply($('calendar'), cells);
        renderDay(items);

        function cell(date, n) {
            var list = items.filter(function (x) { return x.date === date; });
            var used = sum(list.filter(function (x) { return x.kind === 'out'; }));
            var got = sum(list.filter(function (x) { return x.kind === 'in'; }));
            var b = el('button', 'btn' + (date === today ? ' now' : ''));
            b.type = 'button';
            b.append(el('span', '', n + (got ? '＋' : '')));
            if (used) b.append(el('span', 'used', shortYen(used)));
            b.setAttribute('aria-label', dayName(date) + (date === today ? ' 今日' : '') + (used ? ' 使った ' + yen(used) : '') + (got ? ' 入った ' + yen(got) : ''));
            press(b, date === day);
            b.onclick = function () {
                day = day === date ? '' : date;
                cells.forEach(function (c) { press(c, c === b && !!day); });
                renderDay(items);
                if (day) $('day-box').scrollIntoView({ block: 'nearest' });
            };
            return b;
        }
    }
    function renderDay(items) {
        $('day-box').hidden = !day;
        if (!day) return;
        var list = items.filter(function (x) { return x.date === day; });
        $('day-title').textContent = dayName(day);
        $('day-empty').hidden = list.length > 0;
        $('day-items').replaceChildren.apply($('day-items'), list.map(itemButton));
    }
    $('day-add').onclick = function () {
        prepareEntry(null, day);
        open('entry');
    };

    // 種類ごとに決めた金額と、あといくら使えるか。決めた金額は「今の」ものなので、今月だけに出す
    function renderLimits(outs, isNow) {
        var list = isNow ? Store.cats('out').filter(function (c) { return c.budget && !c.off; }) : [];
        $('limits').hidden = !list.length;
        $('limit-list').replaceChildren.apply($('limit-list'), list.map(function (c) {
            var used = sum(outs.filter(function (x) { return x.cat === c.id; })), rest = c.budget - used;
            var li = barRow(c, rest < 0 ? yen(-rest) + ' 使いすぎ' : 'あと ' + yen(rest), '', Math.min(100, used / c.budget * 100));
            if (rest < 0) li.className = 'over';
            li.append(el('p', 'sub', yen(c.budget) + 'のうち、' + yen(used) + '使いました'));
            return li;
        }));
    }
    $('open-limits').onclick = function () { notice(''); open('cats-view'); };

    function barRow(c, main, extra, pct) {
        var li = el('li'), row = el('div', 'row'), name = el('span'), value = el('span', 'rest', main);
        name.append(icon(c.icon), ' ' + c.name);
        if (extra) value.append(' ', el('span', 'pct', extra));
        row.append(name, value);
        var track = el('div', 'track'), fill = el('div', 'fill');
        track.setAttribute('aria-hidden', 'true');
        fill.style.width = pct + '%';
        if (!pct) fill.style.minWidth = '0';
        track.append(fill);
        li.append(row, track);
        return li;
    }

    function renderBreakdown(outs, total) {
        $('breakdown-list').replaceChildren.apply($('breakdown-list'), byCategory(outs).map(function (r) {
            return barRow(r.cat, yen(r.amount), percent(r.amount, total), r.amount / total * 100);
        }));
    }

    function isAuto(x) { return x.id.indexOf('r-') === 0; }
    function renderDays(items) {
        var box = document.createDocumentFragment(), day = ''; // この中の day は、見出しを出した日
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
            box.append(itemButton(x));
        });
        $('days').replaceChildren(box);
    }
    function itemButton(x) {
        var c = Store.category(x.kind, x.cat);
        var b = el('button', 'btn item'), what = el('span', 'what', c.name);
        b.type = 'button';
        if (x.memo) what.append(el('span', 'memo', x.memo));
        if (isAuto(x)) what.append(el('span', 'memo', '毎月の自動記録'));
        b.append(icon(c.icon), what, el('span', 'yen ' + x.kind, (x.kind === 'in' ? '入った ' : '') + yen(x.amount)));
        b.onclick = function () { search.scroll = window.scrollY; prepareEntry(x); open('entry'); };
        return b;
    }

    // ---------- 前の記録をさがす ----------
    var PAGE = 50;
    var search = { items: [], limit: PAGE, scroll: 0 };
    // 全角と半角、大文字と小文字、カタカナとひらがなのちがいを気にせずさがす
    function plain(s) {
        return s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); });
    }
    function loadSearch() { // 開くたびに読む。1文字ごとには読まない
        search.items = readSafely().items.map(function (x) {
            return { item: x, text: plain(x.memo + ' ' + Store.category(x.kind, x.cat).name) };
        }).sort(function (a, b) { return a.item.date !== b.item.date ? (a.item.date < b.item.date ? 1 : -1) : b.item.createdAt - a.item.createdAt; });
        renderSearch();
    }
    function renderSearch() {
        var words = plain($('search-word').value).split(/\s+/).filter(Boolean);
        var hits = !words.length ? [] : search.items.filter(function (s) {
            return words.every(function (w) {
                var n = w.replace(/[,円¥]/g, '');
                return s.text.indexOf(w) >= 0 || (/^\d+$/.test(n) && s.item.amount === Number(n));
            });
        }).map(function (s) { return s.item; });
        var used = sum(hits.filter(function (x) { return x.kind === 'out'; })), got = sum(hits.filter(function (x) { return x.kind === 'in'; }));
        $('search-result').className = hits.length ? 'strong' : '';
        phrases($('search-result'), !words.length ? ['お店の名前などのメモ、種類、金額でさがせます。']
            : !hits.length ? ['見つかりませんでした。', '短い言葉か、ほかの言葉でためしてください。']
            : [hits.length.toLocaleString('ja-JP') + '件ありました。', used && '使ったお金は、合わせて ' + yen(used) + '。', got && '入ったお金は、合わせて ' + yen(got) + '。']);
        var box = document.createDocumentFragment(), date = '';
        hits.slice(0, search.limit).forEach(function (x) {
            if (x.date !== date) { date = x.date; box.append(el('h2', 'day', Number(date.slice(0, 4)) + '年' + dayName(date))); }
            box.append(itemButton(x));
        });
        $('search-items').replaceChildren(box);
        $('search-more').hidden = hits.length <= search.limit;
    }
    $('search-word').addEventListener('input', function () { search.limit = PAGE; notice(''); renderSearch(); });
    $('search-word').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) this.blur(); });
    $('search-more').onclick = function () { search.limit += PAGE; renderSearch(); };
    $('open-search').onclick = function () {
        notice('');
        $('search-word').value = '';
        search.limit = PAGE;
        search.scroll = 0;
        open('search');
        $('search-word').focus();
    };

    // ---------- 1年のまとめ ----------
    var year = '';
    function renderYear() {
        var data = readSafely(), now = daysAgo(0).slice(0, 7);
        var years = data.items.map(function (x) { return x.date.slice(0, 4); }).concat(now.slice(0, 4)).sort();
        var items = data.items.filter(function (x) { return x.date.slice(0, 4) === year; });
        var outs = items.filter(function (x) { return x.kind === 'out'; });
        var spent = sum(outs);
        $('year-name').textContent = year + '年';
        $('prev-year').disabled = year <= years[0];
        $('next-year').disabled = year >= years[years.length - 1];
        $('year-spent').textContent = yen(spent);
        renderIncome('year-', sum(items.filter(function (x) { return x.kind === 'in'; })), spent);
        var months = []; // 最初に記録のある月から、今月まで
        for (var i = 1; i <= 12; i++) {
            var m = year + '-' + String(i).padStart(2, '0'), list = items.filter(function (x) { return x.date.slice(0, 7) === m; });
            if (list.length || (months.length && m <= now)) months.push({ month: m, count: list.length, used: sum(list.filter(function (x) { return x.kind === 'out'; })) });
        }
        $('year-hint').textContent = months.length ? '月をおすと、その月の中身が見られます。' : 'この年の記録は、ありません。';
        $('year-months').replaceChildren.apply($('year-months'), months.map(function (r) {
            var b = el('button', 'btn month-row');
            b.type = 'button';
            b.append(el('span', '', Number(r.month.slice(5)) + '月' + (r.month === now ? '（今月）' : '')), el('span', 'yen', r.count ? yen(r.used) : '記録なし'));
            b.onclick = function () { month = r.month; history.back(); };
            return b;
        }));
        renderPlusCount(data.items, months, now);
        renderColumns(months, now);
        $('year-breakdown').hidden = !outs.length;
        if (outs.length) renderPie(outs, spent);
    }
    // 終わった月のうち、のこったお金が前の月よりふえた月の数。0回のときは、がっかりさせるだけなので出さない
    function renderPlusCount(items, months, now) {
        var n = months.filter(function (r) {
            if (r.month >= now) return false;
            var rest = monthRest(items, r.month), was = monthRest(items, shiftMonth(r.month, -1));
            return rest !== null && was !== null && rest > was;
        }).length;
        $('plus-count').hidden = !n;
        $('plus-count').textContent = '🎉 前の月よりプラスだった月：' + n + '回';
    }
    // たての棒グラフ。見るだけにする（棒が細くて、指でおしにくいため。おすのは下の一覧）
    function renderColumns(months, now) {
        var max = Math.max.apply(null, months.map(function (r) { return r.used; }).concat(0));
        $('year-chart').hidden = $('year-chart-note').hidden = !max;
        if (!max) return;
        var top = months.filter(function (r) { return r.used === max; })[0];
        var cur = months.filter(function (r) { return r.month === now && r.used; })[0];
        // 棒の上の金額は、いちばん多い月だけ（ほかは、となりの棒に重なる）。今月の金額は、下の文に書く
        var cols = [];
        for (var i = 1; i <= 12; i++) {
            var r = months.filter(function (x) { return Number(x.month.slice(5)) === i; })[0];
            var c = el('div', 'column' + (r && r.month === now ? ' now' : '')), plot = el('div', 'plot');
            if (r && r.used) {
                var bar = el('div', 'bar-v');
                bar.style.height = Math.max(3, r.used / max * 164) + 'px'; // 高さ190pxから、金額の文字の分をのぞく
                if (r === top) plot.append(el('span', 'value', shortYen(r.used)));
                plot.append(bar);
            }
            c.append(plot, el('span', 'tick', String(i)));
            cols.push(c);
        }
        $('year-chart').replaceChildren.apply($('year-chart'), cols);
        $('year-chart').setAttribute('aria-label', '月ごとの棒グラフ。いちばん多いのは' + Number(top.month.slice(5)) + '月の' + yen(max) + '。くわしい金額は、下の一覧にあります。');
        phrases($('year-chart-note'), ['下の数字は、何月かです。', cur && '点線は、途中の今月（' + yen(cur.used) + '）']);
    }
    // 円グラフ。細かく分けると読めないので、多い順に4つと「のこり〇種類」にまとめる
    var PIE = ['#f5bf3f', '#8fc6ee', '#f69c96', '#a48ce6', '#e3d8ca']; // となりどうしが、色の見え方のちがう人にも見分けられる順
    function byCategory(outs) {
        return Store.cats('out').map(function (c) {
            return { cat: c, amount: sum(outs.filter(function (x) { return Store.category('out', x.cat) === c; })) };
        }).filter(function (r) { return r.amount > 0; }).sort(function (a, b) { return b.amount - a.amount; });
    }
    function percent(n, total) { var p = n / total * 100; return p < 1 ? '1%より少ない' : Math.round(p) + '%'; }
    function renderPie(outs, total) {
        var rows = byCategory(outs), rest = rows.length > 5 ? rows.slice(4) : [];
        var parts = rest.length ? rows.slice(0, 4).concat({ cat: { icon: '', name: 'のこり' + rest.length + '種類' }, amount: sum(rest) }) : rows;
        var NS = 'http://www.w3.org/2000/svg', at = 0;
        function node(tag, attrs) { var n = document.createElementNS(NS, tag); Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); }); return n; }
        function spot(p, r) { return [100 + r * Math.sin(p * 2 * Math.PI), 100 - r * Math.cos(p * 2 * Math.PI)]; }
        var svg = node('svg', { viewBox: '0 0 200 200' }), icons = [];
        parts.forEach(function (r, i) {
            var share = r.amount / total, end = at + share;
            svg.append(share > 0.9999 ? node('circle', { cx: 100, cy: 100, r: 98, fill: PIE[i], stroke: '#6b5646', 'stroke-width': 2 })
                : node('path', { d: 'M100 100L' + spot(at, 98).join(' ') + 'A98 98 0 ' + (share > 0.5 ? 1 : 0) + ' 1 ' + spot(end, 98).join(' ') + 'Z', fill: PIE[i], stroke: '#6b5646', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
            if (share >= 0.08 && r.cat.icon) { // 色だけで見分けなくていいように、絵も置く
                var p = spot(at + share / 2, share > 0.9999 ? 0 : 64);
                icons.push(node('circle', { cx: p[0], cy: p[1], r: 16, fill: '#ffffff' }));
                var t = node('text', { x: p[0], y: p[1], 'font-size': 20, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
                t.textContent = r.cat.icon;
                icons.push(t);
            }
            at = end;
        });
        svg.append.apply(svg, icons);
        $('year-pie').replaceChildren(svg);
        fill('year-pie-list', parts, true);
        $('year-rest').hidden = !rest.length;
        fill('year-rest-list', rest, false);
        function fill(id, list, colored) {
            $(id).replaceChildren.apply($(id), list.map(function (r, i) {
                var li = el('li'), name = el('span', 'name'), value = el('span', 'rest', yen(r.amount));
                if (colored) { var dot = el('span', 'dot'); dot.style.background = PIE[i]; li.append(dot); }
                if (r.cat.icon) name.append(icon(r.cat.icon), ' ');
                name.append(r.cat.name);
                value.append(' ', el('span', 'pct', percent(r.amount, total)));
                li.append(name, value);
                return li;
            }));
        }
    }
    $('prev-year').onclick = function () { year = String(Number(year) - 1); renderYear(); };
    $('next-year').onclick = function () { year = String(Number(year) + 1); renderYear(); };
    $('open-year').onclick = function () { notice(''); year = month.slice(0, 4); open('year'); };

    $('prev-month').onclick = function () { notice(''); month = shiftMonth(month, -1); renderHome(); };
    $('next-month').onclick = function () { notice(''); month = shiftMonth(month, 1); renderHome(); };
    $('add').onclick = function () { prepareEntry(null); open('entry'); };
    $('open-settings').onclick = function () { notice(''); open('settings'); };
    $('open-tip').onclick = function () { open('settings'); $('install-tip').scrollIntoView(); };

    // ---------- 記録する画面 ----------
    function prepareEntry(item, date) {
        notice('');
        draft = item
            ? { id: item.id, kind: item.kind, amount: item.amount, cat: item.cat, date: item.date, memo: item.memo }
            : { id: '', kind: 'out', amount: 0, cat: '', date: date || daysAgo(0), memo: '' };
        calc = { parts: [], cur: draft.amount };
        filled = false;
        original = JSON.stringify(draft);
        $('monthly').checked = false;
        $('monthly-row').hidden = !!item;
        $('again').hidden = !item;
        $('auto-note').hidden = !item || !isAuto(item);
        $('entry-title').textContent = item ? '記録を直す' : '記録する';
        $('save').textContent = item ? '直して保存する' : '保存する';
        $('remove').hidden = !item;
        $('memo').value = draft.memo;
        $('receipt-note').hidden = true;
        error('amount', '');
        error('cat', '');
        renderEntry();
        renderQuick();
        document.querySelector('#entry main').scrollTop = 0;
        requestAnimationFrame(function () { document.querySelector('#entry main').scrollTop = 0; });
    }
    // よく使う記録：この60日に2回以上、同じ中身で書いたもの。多い順に3つまで。設定はいらない
    function renderQuick() {
        var groups = {}, since = daysAgo(60);
        if (!draft.id && !filled) readSafely().items.forEach(function (x) {
            if (x.kind !== draft.kind || x.date < since || isAuto(x)) return;
            var c = Store.category(x.kind, x.cat);
            if (c.off) return;
            var k = JSON.stringify([c.id, x.amount, x.memo]);
            var g = groups[k] = groups[k] || { cat: c, amount: x.amount, memo: x.memo, count: 0, last: '' };
            g.count++;
            if (x.date > g.last) g.last = x.date;
        });
        var list = Object.keys(groups).map(function (k) { return groups[k]; }).filter(function (g) { return g.count > 1; })
            .sort(function (a, b) { return b.count - a.count || (a.last < b.last ? 1 : -1); }).slice(0, 3);
        $('quick').hidden = !list.length;
        $('quick-list').replaceChildren.apply($('quick-list'), list.map(function (g) {
            var b = el('button', 'btn'), name = el('span', 'name', g.memo || g.cat.name);
            b.type = 'button';
            b.append(name, el('span', 'yen', yen(g.amount)));
            b.onclick = function () { // 入れるだけ。保存は、人が見てからおす
                Object.assign(draft, { amount: g.amount, cat: g.cat.id, memo: g.memo });
                calc = { parts: [], cur: g.amount };
                $('memo').value = g.memo;
                error('amount', '');
                error('cat', '');
                renderEntry();
            };
            return b;
        }));
    }
    function error(which, text) { $(which + '-error').textContent = text; $(which + '-error').hidden = !text; }

    function renderEntry() {
        document.querySelectorAll('[data-kind]').forEach(function (b) { press(b, b.dataset.kind === draft.kind); });
        renderAmount();
        $('cat-title').textContent = draft.kind === 'out' ? '何に使った？' : 'どんなお金？';
        $('cats').replaceChildren.apply($('cats'), Store.cats(draft.kind).filter(function (c) { return !c.off || c.id === draft.cat; }).map(function (c) {
            var b = el('button', 'btn choice');
            b.type = 'button';
            b.append(icon(c.icon));
            c.name.split(/(?<=・)/).forEach(function (part, i) { if (i) b.append(el('wbr')); b.append(part); }); // 長い名前は「・」で折り返す
            press(b, draft.cat === c.id);
            b.onclick = function () {
                draft.cat = c.id;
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
        if (k === 'back') {
            if (calc.cur || !calc.parts.length) calc.cur = Math.floor(calc.cur / 10);
            else calc.cur = calc.parts.pop(); // 「足す」を取り消す
        } else if (k === 'clear') calc = { parts: [], cur: 0 };
        else if (k === 'plus') {
            if (calc.cur) { calc.parts.push(calc.cur); calc.cur = 0; }
            else if (!calc.parts.length) error('amount', '先に金額を入れてから、「足す」をおしてください。');
        } else {
            var n = Number(String(calc.cur) + k);
            if (total() - calc.cur + n > Store.MAX) error('amount', yen(Store.MAX) + 'より大きい金額は入れられません。');
            else calc.cur = n;
        }
        draft.amount = total();
        renderAmount();
    }
    function total() { return calc.parts.reduce(function (t, n) { return t + n; }, calc.cur); }
    // 金額の左に、足している途中の式を出す（行を増やすと、おす場所がずれてしまうため）
    function renderAmount() {
        var list = calc.parts.concat(calc.cur || []).map(function (n) { return n.toLocaleString('ja-JP'); });
        var shown = list.length > 2 ? ['…'].concat(list.slice(-1)) : list;
        $('formula').textContent = calc.parts.length ? shown.join('＋') + (calc.cur ? '＝' : '＋') : '';
        $('amount').textContent = yen(draft.amount);
        // 入りきらない式は、途中で切れると別の金額に見えるので、言葉にかえる
        if ($('formula').scrollWidth > $('formula').clientWidth) $('formula').textContent = '足し算中';
    }
    var WORDS = { back: ['1つ', '消す'], clear: ['全部', '消す'], plus: ['＋', '足す'] };
    ['1', '2', '3', 'back', '4', '5', '6', 'clear', '7', '8', '9', 'plus', '00', '0', '000'].forEach(function (k) {
        var w = WORDS[k], b = el('button', 'btn' + (w ? ' word ' + k : ''), w ? w[0] : k);
        if (w) b.append(el('br'), w[1]);
        b.type = 'button';
        b.onclick = function () { key(k); };
        $('keypad').append(b);
    });
    // パソコンのキーボードでも、数字を打てるように
    document.addEventListener('keydown', function (e) {
        if (current !== 'entry' || closeDialog || e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
        if (/^[0-9]$/.test(e.key)) key(e.key);
        else if (e.key === '+') key('plus');
        else if (e.key === 'Backspace') { e.preventDefault(); key('back'); }
    });

    document.querySelectorAll('[data-kind]').forEach(function (b) {
        b.onclick = function () {
            if (draft.kind === b.dataset.kind) return;
            draft.kind = b.dataset.kind;
            draft.cat = '';
            error('cat', '');
            renderEntry();
            renderQuick();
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
        try { item = Store.save(Object.assign({}, draft, { memo: draft.memo.trim() }), $('monthly').checked); }
        catch (e) { tell('保存できませんでした', SAVE_ERROR); return; }
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () { });
        if (from !== 'search') month = item.date.slice(0, 7);
        notice('✓ ' + dayName(item.date) + '　' + Store.category(item.kind, item.cat).name + ' ' + yen(item.amount) + (draft.id ? ' に直しました' : ' を記録しました') +
            ($('monthly').checked ? '。これからも毎月' + Number(item.date.slice(8)) + '日に、自動で記録します' : ''));
        if ($('monthly').checked) try { Store.applyRepeats(daysAgo(0)); } catch (e) { /* 次に開いたときに、もう一度入れる */ }
        leave();
    };
    // 前と同じ買いものを、金額や種類を打ち直さずに書く。保存するまでは記録しない
    $('again').onclick = function () {
        var was = JSON.parse(original);
        if (!isDirty()) return fill();
        ask({ title: '直した中身は保存していません', body: '直す前の中身で、今日の分を作ります。', ok: '今日の分を作る', cancel: 'やめる' }).then(function (yes) { if (yes) fill(); });
        function fill() {
            prepareEntry(null);
            filled = true;
            renderQuick();
            Object.assign(draft, { kind: was.kind, amount: was.amount, cat: was.cat, memo: was.memo });
            calc.cur = was.amount;
            $('memo').value = draft.memo;
            renderEntry();
            $('entry-title').focus({ preventScroll: true });
        }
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

    // ---------- レシートを写真で読む ----------
    // 読んだ中身は入力の画面に入れるだけ。保存は、人が金額を見てからおす
    var reading = null; // 読んでいる途中の1回分（やめたら null になり、おくれて来た答えは捨てる）
    var RECEIPT_ERRORS = {
        photo: ['写真を開けませんでした', 'もう一度とるか、ほかの写真をえらんでください。'],
        nothing: ['読み取れませんでした', '明るい場所で、「合計」がはっきり写るように、もう一度とってください。'],
        offline: ['電波がとどいていません', '電波のいい場所でもう一度ためすか、自分で入れてください。'],
        slow: ['時間がかかりすぎたので、止めました', '少し待ってもう一度ためすか、自分で入れてください。'],
        passcode: ['合言葉がちがいます', '「設定」の「レシートを写真で読む」で、合言葉を入れなおしてください。'],
        limit_day: ['今日読める枚数が、いっぱいになりました', '明日また使えます。今日は、自分で入れてください。'],
        limit_month: ['今月読める枚数が、いっぱいになりました', '来月また使えます。それまでは、自分で入れてください。'],
        busy: ['AIがこみあっています', '少し待ってもう一度ためすか、自分で入れてください。'],
        ai_setup: ['いまは読み取りを使えません', 'AIの設定か、料金の残りを確かめてください。それまでは、自分で入れてください。'],
        other: ['うまくいきませんでした', '少し待ってもう一度ためすか、自分で入れてください。']
    };
    function receiptForm(title, body, state) { // state：ask（えらぶ）・wait（読んでいる）・fail（だめだった）
        $('receipt-title').textContent = title;
        $('receipt-body').textContent = body;
        $('receipt-camera').hidden = $('receipt-album').hidden = state === 'wait';
        $('receipt-by-hand').hidden = state === 'ask';
        if (!$('receipt-form').open) {
            history.pushState({ view: 'home' }, ''); // スマホの「もどる」で、アプリではなく窓が閉じるように
            $('receipt-form').showModal();
        }
        $('receipt-title').focus();
    }
    var receiptClosing = false;
    function stopReading() {
        if (reading) reading.abort();
        reading = null;
    }
    function closeReceipt() { // 窓は popstate で閉じる
        if (receiptClosing) return;
        receiptClosing = true;
        stopReading();
        history.back();
    }
    function receiptToEntry() { // 窓のために足した履歴を、入力の画面の分として使う
        $('receipt-form').close();
        history.replaceState({ view: 'entry' }, '');
        show('entry');
    }
    $('open-receipt').onclick = function () {
        receiptForm('レシートを読む', '「合計」が写るように、明るい場所でまっすぐとってください。\n写真は、外の会社のAIに送ります。', 'ask');
    };
    $('receipt-cancel').onclick = closeReceipt;
    $('receipt-by-hand').onclick = function () {
        if (receiptClosing) return;
        stopReading();
        prepareEntry(null);
        receiptToEntry();
    };
    $('receipt-form').addEventListener('cancel', function (e) { e.preventDefault(); closeReceipt(); });
    document.querySelectorAll('#receipt-form input').forEach(function (input) {
        input.addEventListener('change', function () {
            var file = input.files[0];
            input.value = '';
            if (file) readReceipt(file);
        });
        input.addEventListener('cancel', function (e) { e.stopPropagation(); }); // 写真をえらばずに戻っても、窓は閉じない
    });
    function readReceipt(file) {
        var mine = reading = new AbortController();
        receiptForm('読んでいます…', '10秒くらいかかることがあります。このままお待ちください。', 'wait');
        var cats = Store.cats('out').filter(function (c) { return !c.off; });
        Receipt.read(file, cats.map(function (c) { return c.name; }), mine).then(function (r) {
            if (reading !== mine) return;
            reading = null;
            fillFromReceipt(r, cats.filter(function (c) { return c.name === r.category; })[0]);
        }, function (e) {
            if (reading !== mine) return;
            reading = null;
            var m = RECEIPT_ERRORS[e.message] || RECEIPT_ERRORS.other;
            receiptForm(m[0], m[1], 'fail');
        });
    }
    function fillFromReceipt(r, cat) {
        prepareEntry(null);
        filled = true;
        renderQuick();
        Object.assign(draft, { amount: r.total, cat: cat ? cat.id : '', date: r.date || draft.date, memo: r.store });
        calc.cur = r.total;
        $('memo').value = draft.memo;
        var same = r.total && r.date && readSafely().items.some(function (x) { return x.kind === 'out' && x.date === r.date && x.amount === r.total; });
        var note = !r.total ? '金額は読めませんでした。レシートを見て、入れてください。'
            : same ? '同じ日に、同じ金額の記録がもうあります。2回目でなければ、保存してください。'
            : 'レシートの「合計」と、下の金額が同じか見てください。';
        if (!r.date) note += '日にちは読めなかったので、今日にしました。';
        else if (r.date !== daysAgo(0)) note += '日にちは ' + (r.date.slice(0, 4) === daysAgo(0).slice(0, 4) ? '' : r.date.slice(0, 4) + '年') + dayName(r.date) + ' です。';
        $('receipt-note').textContent = note;
        $('receipt-note').className = 'notice' + (!r.total || same ? ' bad' : '');
        $('receipt-note').hidden = false;
        renderEntry();
        receiptToEntry();
    }

    function renderReceipt(message) {
        var on = !!Receipt.passcode();
        $('receipt-card').hidden = !Receipt.available;
        $('receipt-off').hidden = on;
        $('receipt-stop').hidden = !on;
        $('receipt-message').textContent = message || (on ? '✓ 使えます。最初の画面の「レシート」をおしてください。' : '');
        $('send-note').textContent = on ? '外に送るのは、「レシート」をおしてえらんだ写真と、種類の名前だけです。' : 'どこにも送りません。';
    }
    $('receipt-start').onclick = function () {
        var code = $('passcode').value.trim(), b = this;
        if (!code) { renderReceipt('合言葉を入れてください。'); $('passcode').focus(); return; }
        b.disabled = true;
        renderReceipt('合言葉を確かめています…');
        Receipt.start(code).then(function () { $('passcode').value = ''; renderReceipt(''); }, function (e) {
            renderReceipt(e.message === 'passcode' ? '合言葉がちがいます。もう一度入れてください。'
                : e.message === 'save' ? '保存できませんでした。' + SAVE_ERROR
                : (RECEIPT_ERRORS[e.message] || RECEIPT_ERRORS.other)[0] + '。少し待って、もう一度おしてください。');
        }).then(function () { b.disabled = false; });
    };
    $('receipt-stop').onclick = function () { Receipt.stop(); renderReceipt('やめました。もう写真は送りません。'); };

    // ---------- 設定 ----------
    function renderSettings() {
        var b = readSafely().budget;
        $('budget').value = b === null ? '' : b.toLocaleString('ja-JP');
        $('budget-message').textContent = '';
        renderRepeats();
        renderExportDate();
        renderReceipt('');
    }
    function renderExportDate() {
        var d = Store.lastExport();
        $('last-export').textContent = Store.validDate(d) ? '最後に書き出した日：' + d.slice(0, 4) + '年' + dayName(d) : 'まだ一度も書き出していません。';
    }
    var YEN_ERROR = '金額は、1から' + Store.MAX.toLocaleString('ja-JP') + 'までの数字だけで入れてください。';
    // 全角や「円」「,」が入っていても読む。空なら null、読めなければ NaN
    function readYen(id) {
        var text = $(id).value.normalize('NFKC').replace(/[,、\s円¥]/g, '');
        return text === '' ? null : /^\d+$/.test(text) ? Number(text) : NaN;
    }
    $('save-budget').onclick = function () {
        var n = readYen('budget');
        if (n !== null && !Store.validAmount(n)) {
            $('budget-message').textContent = YEN_ERROR;
            $('budget').focus();
            return;
        }
        try { Store.setBudget(n); } catch (e) { tell('保存できませんでした', SAVE_ERROR); return; }
        if (budgetFromHome && n !== null) { // 最初の画面から来たときは、そのままもどって見せる
            notice('✓ 1か月 ' + yen(n) + ' に決めました');
            month = daysAgo(0).slice(0, 7);
            history.back();
            return;
        }
        renderSettings();
        $('budget-message').textContent = n === null ? '✓ 金額を決めるのをやめました' : '✓ 1か月 ' + yen(n) + ' に決めました';
    };

    function renderRepeats() {
        var list = readSafely().repeats.filter(function (r) { return !r.off; });
        $('repeats-empty').hidden = list.length > 0;
        $('repeats').replaceChildren.apply($('repeats'), list.map(function (r) {
            var c = Store.category(r.kind, r.cat), b = el('button', 'btn item'), what = el('span', 'what', c.name);
            b.type = 'button';
            what.append(el('span', 'memo', '毎月' + r.day + '日' + (r.day > 28 ? '（ない月は最後の日）' : '') + (r.memo ? '　' + r.memo : '')));
            b.append(icon(c.icon), what, el('span', 'yen ' + r.kind, yen(r.amount)));
            b.onclick = function () {
                ask({
                    title: '自動記録をやめますか？', ok: '自動記録をやめる', cancel: 'つづける', danger: true,
                    body: '毎月' + r.day + '日　' + c.name + ' ' + yen(r.amount) + '\nもう記録したものは残ります。\n金額を変えたいときは、やめてから新しく記録してください。'
                }).then(function (yes) {
                    if (!yes) return;
                    try { Store.stopRepeat(r.id); } catch (e) { tell('やめられませんでした', SAVE_ERROR); return; }
                    renderRepeats();
                });
            };
            return b;
        }));
    }

    // ---------- 種類を足す・変える ----------
    $('open-cats').onclick = function () { open('cats-view'); };
    function renderCats() {
        readSafely();
        ['out', 'in'].forEach(function (kind) {
            $('cat-list-' + kind).replaceChildren.apply($('cat-list-' + kind), Store.cats(kind).filter(function (c) { return c.id !== 'other'; }).map(function (c) {
                var b = el('button', 'btn item' + (c.off ? ' off' : ''));
                b.type = 'button';
                b.append(icon(c.icon), el('span', 'what', c.name), el('span', 'sub', c.off ? '使っていない' : c.budget ? yen(c.budget) + 'まで' : '変える'));
                b.onclick = function () { openCatForm(kind, c); };
                return b;
            }));
        });
    }
    var editing = null; // いま変えている種類
    function openCatForm(kind, c) {
        editing = { kind: kind, id: c ? c.id : '', icon: c ? c.icon : '⭐', off: !!c && c.off };
        $('cat-form-title').textContent = c ? '種類を変える' : (kind === 'out' ? '使ったお金' : '入ったお金') + 'の種類を足す';
        $('cat-name').value = c ? c.name : '';
        $('cat-budget-row').hidden = kind !== 'out';
        $('cat-budget').value = c && c.budget ? c.budget.toLocaleString('ja-JP') : '';
        $('cat-off').hidden = !c;
        $('cat-off').textContent = editing.off ? 'また使う' : 'この種類を使わない';
        catError('');
        var icons = Store.ICONS.indexOf(editing.icon) >= 0 ? Store.ICONS : [editing.icon].concat(Store.ICONS.slice(0, -1));
        $('cat-icons').replaceChildren.apply($('cat-icons'), icons.map(function (i) {
            var b = el('button', 'btn choice', i);
            b.type = 'button';
            press(b, i === editing.icon);
            b.onclick = function () {
                editing.icon = i;
                Array.from($('cat-icons').children).forEach(function (o) { press(o, o === b); });
            };
            return b;
        }));
        $('cat-form').showModal();
    }
    function catError(text) { $('cat-form-error').textContent = text; $('cat-form-error').hidden = !text; }
    function saveCat(off) {
        var name = $('cat-name').value.trim();
        if (!name) { catError('名前を入れてください。'); $('cat-name').focus(); return; }
        var limit = editing.kind === 'out' ? readYen('cat-budget') : null;
        if (limit !== null && !Store.validAmount(limit)) { catError(YEN_ERROR); $('cat-budget').focus(); return; }
        try {
            if (!Store.saveCat(editing.kind, { id: editing.id, name: name, icon: editing.icon, off: off, budget: limit })) {
                catError('同じ名前の種類が、もうあります。ちがう名前にしてください。');
                return;
            }
        } catch (e) { catError('保存できませんでした。' + SAVE_ERROR); return; }
        $('cat-form').close();
        renderCats();
    }
    $('cat-save').onclick = function () { saveCat(editing.off); };
    $('cat-off').onclick = function () { saveCat(!editing.off); };
    $('cat-cancel').onclick = function () { $('cat-form').close(); };
    ['cat-name', 'cat-budget'].forEach(function (id) {
        $(id).addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) this.blur(); });
        $(id).addEventListener('input', function () { catError(''); });
    });
    document.querySelectorAll('[data-add-cat]').forEach(function (b) { b.onclick = function () { openCatForm(b.dataset.addCat, null); }; });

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
    function exportAll() {
        exportWith(Store.exportText, 'kakeibo-' + daysAgo(0) + '.json', 'application/json', function () { Store.markExport(); renderExportDate(); if (current === 'home') renderHome(); });
    }
    $('export').onclick = exportAll;
    $('csv').onclick = function () { exportWith(Store.csv, 'kakeibo-' + daysAgo(0) + '.csv', 'text/csv'); };

    $('import').addEventListener('change', function () {
        var input = this, file = input.files[0];
        if (!file) return;
        file.text().then(function (text) {
            var data = Store.parseImport(text);
            if (!data) return tell('読み込めませんでした', 'この家計簿で書き出したファイルではないようです。「kakeibo-」で始まり「.json」で終わるファイルをえらんでください。');
            var plan = Store.merge(data, true);
            var extra = data.skipped ? '\n読めない記録が' + data.skipped + '件あり、それは入りません。' : '';
            if (!plan.added && !plan.updated && !plan.settings) return tell('新しい記録はありません', 'このファイルの記録は、もう全部入っています。' + extra);
            return ask({
                title: 'この記録を読み込みますか？', ok: '読み込む', cancel: 'やめる',
                body: '足す記録：' + plan.added + '件\n新しい中身に直す記録：' + plan.updated + '件' + (plan.settings ? '\n種類・毎月の自動記録などの設定も入ります。' : '') + '\n今ある記録は消えません。' + extra
            }).then(function (yes) {
                if (!yes) return;
                Store.merge(data);
                autoRecord();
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
        autoRecord();
        if (current === 'home') renderHome();
    });
    // ほかの画面で書いた記録を、こちらにも出す
    window.addEventListener('storage', function (e) { if (e.key === Store.KEY && current === 'home') renderHome(); });

    history.replaceState({ view: 'home' }, '');
    autoRecord();
    show('home');

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
        window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { /* 使えなくても、ふつうに動く */ }); });
    }
})();
