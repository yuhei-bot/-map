// 住所・駅名で地図をさがす（国土地理院の住所検索を「試し」に使う）
// ・問い合わせるのは「さがす」をおしたときの1回だけ。入力中の候補出しはしない
// ・止まっていても、こわれていても、ほかの機能に影響しないようにする
// ※ この住所検索には、使い方のきまりが公式に書かれていない。お店に出す前に、もう一度きまりを確かめること
(function () {
    'use strict';

    var ENDPOINT = 'https://msearch.gsi.go.jp/address-search/AddressSearch?q=';
    var SOURCE = '住所のさがし方：国土地理院';
    var TIMEOUT_MS = 10000;
    var MAX_ITEMS = 10;
    var busy = false;

    // 返ってきた中身から、使える場所だけを取り出す（日本の中で、緯度・経度が数字のもの）
    function parse(json) {
        if (!Array.isArray(json)) return null;
        var out = [];
        var seen = {};
        for (var i = 0; i < json.length && out.length < MAX_ITEMS; i++) {
            var f = json[i];
            var c = f && f.geometry && f.geometry.coordinates;
            var title = f && f.properties && f.properties.title;
            if (!Array.isArray(c) || typeof title !== 'string') continue;
            var lng = Number(c[0]);
            var lat = Number(c[1]);
            if (!isFinite(lat) || !isFinite(lng) || lat < 20 || lat > 46 || lng < 122 || lng > 154) continue;
            title = title.trim().slice(0, 100);
            if (!title) continue;
            var key = title + '|' + lat.toFixed(5) + '|' + lng.toFixed(5);
            if (seen[key]) continue;
            seen[key] = true;
            out.push({ title: title, lat: lat, lng: lng });
        }
        return out;
    }

    // 結果： { ok: true, items: [...] } / { ok: false, reason: 'empty' | 'offline' | 'busy' | 'error' }
    function search(q) {
        q = String(q == null ? '' : q).trim().slice(0, 100);
        if (!q) return Promise.resolve({ ok: false, reason: 'empty' });
        if (busy) return Promise.resolve({ ok: false, reason: 'busy' }); // 2回おしても、問い合わせは1回
        if (navigator.onLine === false) return Promise.resolve({ ok: false, reason: 'offline' });
        if (typeof fetch !== 'function') return Promise.resolve({ ok: false, reason: 'error' });
        busy = true;
        var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, TIMEOUT_MS);
        return fetch(ENDPOINT + encodeURIComponent(q), {
            signal: ctrl ? ctrl.signal : undefined,
            credentials: 'omit',
            referrerPolicy: 'no-referrer'
        }).then(function (res) {
            if (!res.ok) throw new Error('status ' + res.status);
            return res.json();
        }).then(function (json) {
            var items = parse(json);
            if (!items) throw new Error('bad data');
            return { ok: true, items: items };
        }).catch(function () {
            return { ok: false, reason: 'error' };
        }).then(function (r) {
            clearTimeout(timer);
            busy = false;
            return r;
        });
    }

    // ---------- 最近さがした住所（このスマホの中だけに残す。書き出しファイルにも入れない） ----------
    var KEY_HISTORY = 'genba_place_history';
    var KEY_HISTORY_OFF = 'genba_place_history_off';
    var HISTORY_MAX = 3;

    var history = {
        isOn: function () {
            try { return localStorage.getItem(KEY_HISTORY_OFF) !== '1'; } catch (e) { return false; }
        },
        setOn: function (on) {
            try {
                if (on) localStorage.removeItem(KEY_HISTORY_OFF); else localStorage.setItem(KEY_HISTORY_OFF, '1');
                return true;
            } catch (e) { return false; }
        },
        list: function () {
            var raw;
            try { raw = JSON.parse(localStorage.getItem(KEY_HISTORY) || '[]'); } catch (e) { raw = []; }
            // こわれた中身は使わない（parse と同じ調べ方をする）
            if (!Array.isArray(raw)) return [];
            return parse(raw.map(function (h) {
                return h && { geometry: { coordinates: [h.lng, h.lat] }, properties: { title: h.title } };
            })).slice(0, HISTORY_MAX);
        },
        add: function (item) {
            if (!history.isOn() || !item) return false;
            var list = history.list().filter(function (h) {
                return !(h.title === item.title && h.lat === item.lat && h.lng === item.lng);
            });
            list.unshift({ title: item.title, lat: item.lat, lng: item.lng });
            return save(list.slice(0, HISTORY_MAX));
        },
        remove: function (index) {
            var list = history.list();
            list.splice(index, 1);
            return save(list);
        },
        clear: function () {
            try { localStorage.removeItem(KEY_HISTORY); return true; } catch (e) { return false; }
        }
    };
    function save(list) {
        try {
            if (list.length) localStorage.setItem(KEY_HISTORY, JSON.stringify(list));
            else localStorage.removeItem(KEY_HISTORY);
            return true;
        } catch (e) { return false; }
    }

    window.GenbaAddress = { search: search, parse: parse, history: history, SOURCE: SOURCE, ENDPOINT: ENDPOINT };
})();
