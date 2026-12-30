/* 記録の保存。ブラウザの中（localStorage の kakeibo_v1）だけに残す。
   - 書く前に必ず読み直す（2つの画面で同時に開いても、片方の記録を消さないため）
   - 読めない記録を見つけたら、上書きする前に元のまま別の名前で残す
   - 日にちは 'YYYY-MM-DD' の文字。スマホの時刻の地域で決める */
(function () {
    'use strict';
    var KEY = 'kakeibo_v1';
    var EXPORT_KEY = 'kakeibo_last_export';
    var MAX = 99999999;

    // はじめから入っている種類：[id, 名前, 絵]。「その他」は、いつもいちばん後ろに置き、変えられない
    var DEFAULTS = {
        out: [
            ['food', '食べもの', '🍙'], ['daily', '日用品', '🧻'], ['move', '乗りもの', '🚃'], ['health', '病院・薬', '💊'],
            ['clothes', '服', '👕'], ['fun', '遊び', '🎮'], ['util', '電気・水道', '💡'], ['phone', '電話代', '📱'],
            ['home', '家賃', '🏠'], ['other', 'その他', '📦']
        ],
        in: [['salary', '給料', '💴'], ['bonus', 'ボーナス', '🎉'], ['gift', 'もらった', '🎁'], ['other', 'その他', '📦']]
    };
    var ICONS = ['🏫', '👶', '🐶', '🚗', '⛽', '🍺', '☕', '💇', '🎂', '🎁', '📚', '⚽', '✈️', '🌱', '🔧', '🛡️', '🏦', '💰', '⭐', '❤️'];
    var NAME_MAX = 8;
    var cats = cleanCats(null); // いま使っている種類。read() のたびに新しくする

    // 種類の名前・絵・使うかどうか・1か月に使っていい金額（使ったお金の種類だけ）。足りないものは、はじめの種類でおぎなう
    function cleanCats(raw) {
        var result = {};
        ['out', 'in'].forEach(function (kind) {
            var list = raw && Array.isArray(raw[kind]) ? raw[kind] : [];
            var seen = {};
            var ok = list.map(function (c) {
                if (!c || typeof c.id !== 'string' || !c.id || c.id.length > 100 || c.id === 'other' || seen['_' + c.id]) return null;
                if (typeof c.name !== 'string' || !c.name.trim()) return null;
                seen['_' + c.id] = true;
                return {
                    id: c.id, name: c.name.trim().slice(0, NAME_MAX), icon: typeof c.icon === 'string' && c.icon ? c.icon.slice(0, 8) : '⭐',
                    off: c.off === true, budget: kind === 'out' && validAmount(c.budget) ? c.budget : null, updatedAt: Number.isFinite(c.updatedAt) ? c.updatedAt : 0
                };
            }).filter(Boolean);
            DEFAULTS[kind].forEach(function (d) {
                if (!seen['_' + d[0]]) ok.push({ id: d[0], name: d[1], icon: d[2], off: false, budget: null, updatedAt: 0 });
            });
            result[kind] = ok;
        });
        return result;
    }
    function category(kind, id) {
        return cats[kind].find(function (c) { return c.id === id; }) || cats[kind][cats[kind].length - 1];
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
            id: x.id, kind: x.kind, amount: x.amount, cat: typeof x.cat === 'string' && x.cat.length <= 100 ? x.cat : 'other', date: x.date,
            memo: typeof x.memo === 'string' ? x.memo.slice(0, 100) : '',
            createdAt: created, updatedAt: Number.isFinite(x.updatedAt) ? x.updatedAt : created
        };
    }

    // 毎月の自動記録。day は 1〜31（ない月は最後の日）。last は、もう記録した最後の月
    function validMonth(m) { return typeof m === 'string' && validDate(m + '-01'); }
    function cleanRepeat(x) {
        if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id || x.id.length > 80) return null;
        if ((x.kind !== 'out' && x.kind !== 'in') || !validAmount(x.amount) || !validMonth(x.last)) return null;
        if (!Number.isInteger(x.day) || x.day < 1 || x.day > 31) return null;
        return {
            id: x.id, kind: x.kind, amount: x.amount, cat: typeof x.cat === 'string' && x.cat.length <= 100 ? x.cat : 'other',
            memo: typeof x.memo === 'string' ? x.memo.slice(0, 100) : '', day: x.day, last: x.last,
            off: x.off === true, updatedAt: Number.isFinite(x.updatedAt) ? x.updatedAt : 0
        };
    }
    function nextMonth(m) { return dateText(new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 1)).slice(0, 7); }
    function repeatDate(m, day) {
        var end = new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0).getDate();
        return m + '-' + pad(Math.min(day, end));
    }

    function pack(data) { return { version: 1, budget: data.budget, cats: data.cats, repeats: data.repeats, items: data.items }; }
    function write(data) {
        localStorage.setItem(KEY, JSON.stringify(pack(data)));
        cats = data.cats;
    }
    // 同じ id なら、あとから直したほうを残す。変わった数も返す
    function mergeList(mine, theirs) {
        var map = new Map(mine.map(function (x) { return [x.id, x]; }));
        var r = { added: 0, updated: 0 };
        theirs.forEach(function (x) {
            var old = map.get(x.id);
            if (!old) r.added++;
            else if (x.updatedAt > old.updatedAt) r.updated++;
            else return;
            map.set(x.id, x);
        });
        r.list = Array.from(map.values());
        return r;
    }

    var broken = false; // こわれた記録を別に残したかどうか（画面で知らせる）

    function read() {
        var raw = localStorage.getItem(KEY);
        if (raw === null) { cats = cleanCats(null); return { budget: null, cats: cats, repeats: [], items: [] }; }
        var data = null;
        try { data = JSON.parse(raw); } catch (e) { /* 下で別に残す */ }
        var ok = !!data && Array.isArray(data.items);
        var items = ok ? data.items.map(clean).filter(Boolean) : [];
        var rawRepeats = ok && Array.isArray(data.repeats) ? data.repeats : [];
        var repeats = rawRepeats.map(cleanRepeat).filter(Boolean);
        cats = cleanCats(ok ? data.cats : null);
        var result = { budget: ok && validAmount(data.budget) ? data.budget : null, cats: cats, repeats: repeats, items: items };
        if (!ok || items.length !== data.items.length || repeats.length !== rawRepeats.length) {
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
        KEY: KEY, MAX: MAX, ICONS: ICONS, NAME_MAX: NAME_MAX,
        cats: function (kind) { return cats[kind]; },
        category: category, dateText: dateText, validDate: validDate, validAmount: validAmount,
        read: read,
        wasBroken: function () { return broken; },

        // 新しく書く（id なし）か、直す（id あり）。monthly なら、次の月からも同じ日に自動で書く
        save: function (entry, monthly) {
            var data = read();
            var now = Date.now();
            var i = data.items.findIndex(function (x) { return x.id === entry.id; });
            var item = clean(Object.assign({}, entry, {
                id: entry.id || newId(), createdAt: i >= 0 ? data.items[i].createdAt : now, updatedAt: now
            }));
            if (!item) throw new Error('invalid entry');
            if (monthly && i < 0) {
                var rep = { id: newId(), kind: item.kind, amount: item.amount, cat: item.cat, memo: item.memo,
                    day: Number(item.date.slice(8)), last: item.date.slice(0, 7), off: false, updatedAt: now };
                item.id = 'r-' + rep.id + '-' + rep.last;
                data.repeats.push(rep);
            }
            if (i >= 0) data.items[i] = item; else data.items.push(item);
            write(data);
            return item;
        },
        remove: function (id) {
            var data = read();
            data.items = data.items.filter(function (x) { return x.id !== id; });
            write(data);
        },
        // 毎月の記録のうち、日にちが来たものを入れる。入れた数を返す
        // id を「どの記録の何月分」で決めるので、2つの画面や2台のスマホで動いても二重にならない
        applyRepeats: function (today) {
            var data = read(), count = 0, now = Date.now();
            data.repeats.forEach(function (r) {
                if (r.off) return;
                for (var m = nextMonth(r.last), n = 0; repeatDate(m, r.day) <= today && n < 120; m = nextMonth(m), n++) {
                    var id = 'r-' + r.id + '-' + m;
                    if (!data.items.some(function (x) { return x.id === id; })) {
                        data.items.push({ id: id, kind: r.kind, amount: r.amount, cat: r.cat, date: repeatDate(m, r.day), memo: r.memo, createdAt: now, updatedAt: now });
                        count++;
                    }
                    r.last = m;
                }
            });
            if (count) write(data);
            return count;
        },
        // やめても消さずに印を付ける（古いファイルを読み込んだとき、勝手に始まらないように）
        stopRepeat: function (id) {
            var data = read();
            data.repeats.forEach(function (r) { if (r.id === id) { r.off = true; r.updatedAt = Date.now(); } });
            write(data);
        },
        // 種類を足す（id なし）か、変える。同じ名前があれば false
        saveCat: function (kind, c) {
            var data = read(), list = data.cats[kind];
            if (list.some(function (x) { return x.id !== c.id && x.name === c.name; })) return false;
            var next = { id: c.id || newId(), name: c.name, icon: c.icon, off: !!c.off, budget: c.budget || null, updatedAt: Date.now() };
            var i = list.findIndex(function (x) { return x.id === c.id; });
            if (i >= 0) list[i] = next; else list.splice(list.length - 1, 0, next);
            data.cats = cleanCats(data.cats);
            write(data);
            return true;
        },
        setBudget: function (n) {
            var data = read();
            data.budget = n;
            write(data);
        },

        exportText: function () {
            var data = read();
            return JSON.stringify(Object.assign({ app: 'kakeibo' }, pack(data)), null, 1);
        },
        // ファイルの中身を調べる。家計簿のファイルでなければ null
        parseImport: function (text) {
            var f;
            try { f = JSON.parse(text); } catch (e) { return null; }
            if (!f || f.app !== 'kakeibo' || !Array.isArray(f.items)) return null;
            var items = f.items.map(clean).filter(Boolean);
            return { items: items, cats: cleanCats(f.cats), repeats: (Array.isArray(f.repeats) ? f.repeats : []).map(cleanRepeat).filter(Boolean), skipped: f.items.length - items.length, budget: validAmount(f.budget) ? f.budget : null };
        },
        // 今の記録は消さずに足す。同じ記録があれば、あとから直したほうを残す
        merge: function (incoming, dryRun) {
            var data = read();
            var items = mergeList(data.items, incoming.items);
            var repeats = mergeList(data.repeats, incoming.repeats);
            var out = mergeList(data.cats.out, incoming.cats.out), inn = mergeList(data.cats.in, incoming.cats.in);
            // 自動記録は、進んでいるほうの月に合わせる（消した記録がもう一度入らないように）
            incoming.repeats.concat(data.repeats).forEach(function (r) {
                var kept = repeats.list.find(function (x) { return x.id === r.id; });
                if (r.last > kept.last) kept.last = r.last;
            });
            var settings = [repeats, out, inn].reduce(function (n, r) { return n + r.added + r.updated; }, 0);
            if (data.budget === null && incoming.budget !== null) settings++;
            if (!dryRun) {
                data.items = items.list;
                data.repeats = repeats.list;
                data.cats = cleanCats({ out: out.list, in: inn.list });
                if (data.budget === null) data.budget = incoming.budget;
                write(data);
            }
            return { added: items.added, updated: items.updated, settings: settings };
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
        snoozedUntil: function () { try { return localStorage.getItem('kakeibo_snooze') || ''; } catch (e) { return ''; } },
        snooze: function (date) { try { localStorage.setItem('kakeibo_snooze', date); } catch (e) { /* また出るだけ */ } },
        budgetSkipped: function () { try { return localStorage.getItem('kakeibo_no_budget') === '1'; } catch (e) { return false; } },
        skipBudget: function () { try { localStorage.setItem('kakeibo_no_budget', '1'); } catch (e) { /* また出るだけ */ } },
        markExport: function () { try { localStorage.setItem(EXPORT_KEY, dateText(new Date())); } catch (e) { /* 日にちが残らないだけ */ } }
    };
})();
