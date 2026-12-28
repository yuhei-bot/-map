/* 記録の保存。ブラウザの中（localStorage の kakeibo_v1）だけに残す。
   - 書く前に必ず読み直す（2つの画面で同時に開いても、片方の記録を消さないため）
   - 読めない記録を見つけたら、上書きする前に元のまま別の名前で残す
   - 日にちは 'YYYY-MM-DD' の文字。スマホの時刻の地域で決める */
(function () {
    'use strict';
    var KEY = 'kakeibo_v1';
    var EXPORT_KEY = 'kakeibo_last_export';
    var MAX = 99999999;

    var CATS = {
        out: [
            ['food', '食べもの', '🍙'], ['daily', '日用品', '🧻'], ['move', '乗りもの', '🚃'], ['home', '家・電気', '🏠'],
            ['phone', '電話代', '📱'], ['health', '病院・薬', '💊'], ['fun', '服・遊び', '👕'], ['other', 'その他', '📦']
        ],
        in: [['salary', '給料', '💴'], ['bonus', 'ボーナス', '🎉'], ['gift', 'もらった', '🎁'], ['other', 'その他', '📦']]
    };

    function category(kind, id) {
        var c = CATS[kind].find(function (x) { return x[0] === id; }) || CATS[kind][CATS[kind].length - 1];
        return { id: c[0], name: c[1], icon: c[2] };
    }

    function pad(n) { return String(n).padStart(2, '0'); }
    function dateText(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
    function validDate(s) {
        if (typeof s !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(s)) return false;
        var p = s.split('-').map(Number);
        return dateText(new Date(p[0], p[1] - 1, p[2])) === s;
    }
    function validAmount(n) { return Number.isInteger(n) && n > 0 && n <= MAX; }

    // 正しい記録だけを、決まった形にして返す。だめなら null
    function clean(x) {
        if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id || x.id.length > 100) return null;
        if (x.kind !== 'out' && x.kind !== 'in') return null;
        if (!validAmount(x.amount) || !validDate(x.date)) return null;
        var created = Number.isFinite(x.createdAt) ? x.createdAt : 0;
        return {
            id: x.id, kind: x.kind, amount: x.amount, cat: category(x.kind, x.cat).id, date: x.date,
            memo: typeof x.memo === 'string' ? x.memo.slice(0, 100) : '',
            createdAt: created, updatedAt: Number.isFinite(x.updatedAt) ? x.updatedAt : created
        };
    }

    function write(data) {
        localStorage.setItem(KEY, JSON.stringify({ version: 1, budget: data.budget, items: data.items }));
    }

    var broken = false; // こわれた記録を別に残したかどうか（画面で知らせる）

    function read() {
        var raw = localStorage.getItem(KEY);
        if (raw === null) return { budget: null, items: [] };
        var data = null;
        try { data = JSON.parse(raw); } catch (e) { /* 下で別に残す */ }
        var ok = !!data && Array.isArray(data.items);
        var items = ok ? data.items.map(clean).filter(Boolean) : [];
        var result = { budget: ok && validAmount(data.budget) ? data.budget : null, items: items };
        if (!ok || items.length !== data.items.length) {
            localStorage.setItem('kakeibo_broken_' + Date.now(), raw); // 残せなければここで止まり、元の記録には書かない
            write(result);
            broken = true;
        }
        return result;
    }

    function newId() {
        return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    }

    window.Store = {
        KEY: KEY, MAX: MAX, CATS: CATS,
        category: category, dateText: dateText, validDate: validDate, validAmount: validAmount,
        read: read,
        wasBroken: function () { return broken; },

        // 新しく書く（id なし）か、直す（id あり）
        save: function (entry) {
            var data = read();
            var now = Date.now();
            var i = data.items.findIndex(function (x) { return x.id === entry.id; });
            var item = clean(Object.assign({}, entry, {
                id: entry.id || newId(), createdAt: i >= 0 ? data.items[i].createdAt : now, updatedAt: now
            }));
            if (!item) throw new Error('invalid entry');
            if (i >= 0) data.items[i] = item; else data.items.push(item);
            write(data);
            return item;
        },
        remove: function (id) {
            var data = read();
            data.items = data.items.filter(function (x) { return x.id !== id; });
            write(data);
        },
        setBudget: function (n) {
            var data = read();
            data.budget = n;
            write(data);
        },

        exportText: function () {
            var data = read();
            return JSON.stringify({ app: 'kakeibo', version: 1, budget: data.budget, items: data.items }, null, 1);
        },
        // ファイルの中身を調べる。家計簿のファイルでなければ null
        parseImport: function (text) {
            var f;
            try { f = JSON.parse(text); } catch (e) { return null; }
            if (!f || f.app !== 'kakeibo' || !Array.isArray(f.items)) return null;
            var items = f.items.map(clean).filter(Boolean);
            return { items: items, skipped: f.items.length - items.length, budget: validAmount(f.budget) ? f.budget : null };
        },
        // 今の記録は消さずに足す。同じ記録があれば、あとから直したほうを残す
        merge: function (incoming, dryRun) {
            var data = read();
            var map = new Map(data.items.map(function (x) { return [x.id, x]; }));
            var added = 0, updated = 0;
            incoming.items.forEach(function (x) {
                var old = map.get(x.id);
                if (!old) added++;
                else if (x.updatedAt > old.updatedAt) updated++;
                else return;
                map.set(x.id, x);
            });
            if (!dryRun) {
                data.items = Array.from(map.values());
                if (data.budget === null) data.budget = incoming.budget;
                write(data);
            }
            return { added: added, updated: updated };
        },
        csv: function () {
            function cell(s) {
                s = String(s);
                if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // 表計算で、メモが計算式として動かないように
                return '"' + s.replace(/"/g, '""') + '"';
            }
            var rows = read().items.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt - b.createdAt; })
                .map(function (x) {
                    return [cell(x.date), cell(x.kind === 'out' ? '使ったお金' : '入ったお金'), cell(category(x.kind, x.cat).name), x.amount, cell(x.memo)].join(',');
                });
            return '\ufeff' + ['日にち,向き,種類,金額,メモ'].concat(rows).join('\r\n') + '\r\n';
        },
        lastExport: function () { try { return localStorage.getItem(EXPORT_KEY); } catch (e) { return null; } },
        markExport: function () { try { localStorage.setItem(EXPORT_KEY, dateText(new Date())); } catch (e) { /* 日にちが残らないだけ */ } }
    };
})();
