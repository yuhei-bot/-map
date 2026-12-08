/* =========================================================
   現場マップ：記録の書き出し・読み込み（機種変更のため）
   - 画面のことはしない。ファイルの中身を作る・調べるだけ。
   - 読み込むファイルは、どんなものが来ても今の記録をこわさないように、
     1件ずつ調べて、使えるものだけを取り出す。
   ========================================================= */
(function () {
    'use strict';

    var APP_ID = 'genba-map';
    var FORMAT = 1;
    var MAX_FILE_BYTES = 200 * 1024 * 1024; // 200MB より大きいファイルは読まない（スマホが止まらないように）

    function pad(n) { return ('0' + n).slice(-2); }

    function fileName(date) {
        var d = date || new Date();
        return 'genba-map-kiroku-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.json';
    }

    // 書き出すファイルの中身（写真もいっしょに入る）
    function build(records, icons) {
        return JSON.stringify({
            app: APP_ID,
            format: FORMAT,
            exportedAt: new Date().toISOString(),
            count: records.length,
            records: records,
            icons: icons
        });
    }

    function isNum(v, min, max) {
        return typeof v === 'number' && isFinite(v) && v >= min && v <= max;
    }

    // 1件を調べて、使える形にする。使えないときは null
    function cleanRecord(r) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
        if (!isNum(r.lat, -90, 90) || !isNum(r.lng, -180, 180)) return null;
        var id = typeof r.id === 'number' && isFinite(r.id) ? r.id : null;
        var media = null, type = null;
        if (typeof r.media === 'string' && /^data:(image|video)\//.test(r.media)) {
            media = r.media;
            type = r.type === 'video' ? 'video' : 'image';
        }
        var out = {
            id: id,
            lat: r.lat,
            lng: r.lng,
            text: typeof r.text === 'string' ? r.text.slice(0, 5000) : '',
            icon: typeof r.icon === 'string' && r.icon.trim() !== '' ? r.icon.slice(0, 16) : '📍',
            media: media,
            type: type,
            isFav: r.isFav === true
        };
        // 工事などの「いつまで」「確かめた日」「もうない」（ないときは何も足さない）
        if (window.GenbaFresh) {
            var extra = window.GenbaFresh.cleanFields(r);
            Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
        }
        return out;
    }

    // ファイルの文字を調べる。
    // うまくいけば { ok: true, records, icons, skipped }、だめなら { ok: false, reason }
    function parse(text) {
        if (typeof text !== 'string' || text.trim() === '') return { ok: false, reason: 'empty' };
        var data;
        try {
            data = JSON.parse(text);
        } catch (e) {
            return { ok: false, reason: 'broken' };
        }
        var list, icons = [];
        if (Array.isArray(data)) {
            list = data; // 前の形（記録だけがならんだもの）も読めるようにする
        } else if (data && typeof data === 'object' && Array.isArray(data.records)) {
            if (data.app !== undefined && data.app !== APP_ID) return { ok: false, reason: 'other' };
            list = data.records;
            if (Array.isArray(data.icons)) {
                icons = data.icons.filter(function (i) { return typeof i === 'string' && i.trim() !== ''; })
                    .map(function (i) { return i.slice(0, 16); });
            }
        } else {
            return { ok: false, reason: 'other' };
        }
        var records = [], skipped = 0;
        list.forEach(function (r) {
            var c = cleanRecord(r);
            if (c) records.push(c); else skipped++;
        });
        if (records.length === 0) return { ok: false, reason: list.length ? 'nothing-usable' : 'no-records' };
        return { ok: true, records: records, icons: icons, skipped: skipped };
    }

    function sameRecord(a, b) {
        return a.lat === b.lat && a.lng === b.lng && (a.text || '') === (b.text || '') &&
            (a.icon || '') === (b.icon || '') && (a.media || null) === (b.media || null) && !!a.isFav === !!b.isFav;
    }

    // 今の記録に足す。まったく同じ記録は二重にしない。番号がぶつかったら、ずらす
    function merge(current, incoming) {
        var result = current.slice();
        var used = {};
        result.forEach(function (r) { used[r.id] = r; });
        var added = 0, same = 0;
        incoming.forEach(function (r) {
            var rec = Object.assign({}, r);
            if (rec.id === null) rec.id = Date.now();
            if (used[rec.id] && sameRecord(used[rec.id], rec)) { same++; return; }
            while (used[rec.id]) rec.id += 1;
            used[rec.id] = rec;
            result.push(rec);
            added++;
        });
        return { records: result, added: added, same: same };
    }

    // 入れかえるときも、番号がないものには番号を付ける
    function forReplace(incoming) {
        var used = {};
        return incoming.map(function (r, i) {
            var rec = Object.assign({}, r);
            if (rec.id === null) rec.id = Date.now() + i;
            while (used[rec.id]) rec.id += 1;
            used[rec.id] = true;
            return rec;
        });
    }

    function mergeIcons(current, incoming) {
        var result = current.slice();
        incoming.forEach(function (i) { if (result.indexOf(i) === -1) result.push(i); });
        return result;
    }

    window.GenbaBackup = {
        MAX_FILE_BYTES: MAX_FILE_BYTES,
        fileName: fileName,
        build: build,
        parse: parse,
        merge: merge,
        forReplace: forReplace,
        mergeIcons: mergeIcons
    };
})();
