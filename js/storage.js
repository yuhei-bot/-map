/* =========================================================
   現場マップ：記録の保存
   - 今までのデータ（field_archive_v5 と my_icons）をそのまま使う。
     名前や形を変えると、今までの記録が見えなくなるため。
   - 保存先をスマホ本体に変えるとき（Capacitor の段階）は、
     このファイルの中だけを直せばよいように、ここにまとめておく。
   ========================================================= */
(function () {
    'use strict';

    var KEY_RECORDS = 'field_archive_v5';
    var KEY_ICONS = 'my_icons';
    var KEY_LOCATION_EXPLAINED = 'genba_location_explained';
    var KEY_LAST_EXPORT = 'genba_last_export'; // 最後に記録を書き出した時間
    // はじめのしるしは js/presets.js から取る
    var DEFAULT_ICONS = window.GenbaPresets.icons.map(function (i) { return i.symbol; });

    // 読みこめなかったデータは、上書きして消してしまわないように、別の名前で残しておく
    function keepBrokenCopy(key, raw) {
        try {
            localStorage.setItem(key + '_broken_' + Date.now(), raw);
        } catch (e) { /* 残せなくても、もとのデータは上書きしない */ }
    }

    function readList(key, fallback) {
        var raw = null;
        try {
            raw = localStorage.getItem(key);
        } catch (e) {
            return { list: fallback.slice(), ok: false };
        }
        if (raw === null) return { list: fallback.slice(), ok: true };
        try {
            var value = JSON.parse(raw);
            if (Array.isArray(value)) return { list: value, ok: true };
        } catch (e) { /* 下で処理する */ }
        keepBrokenCopy(key, raw);
        return { list: fallback.slice(), ok: false };
    }

    function writeList(key, list) {
        try {
            localStorage.setItem(key, JSON.stringify(list));
            return true;
        } catch (e) {
            return false; // スマホの中がいっぱいなど
        }
    }

    // 記録として使えるものだけにする（場所がない記録は地図にのせられない）
    function isUsableRecord(d) {
        return d && typeof d === 'object' &&
            typeof d.lat === 'number' && isFinite(d.lat) &&
            typeof d.lng === 'number' && isFinite(d.lng);
    }

    window.GenbaStorage = {
        loadRecords: function () {
            var result = readList(KEY_RECORDS, []);
            return { records: result.list, ok: result.ok };
        },
        saveRecords: function (records) {
            return writeList(KEY_RECORDS, records);
        },
        loadIcons: function () {
            var result = readList(KEY_ICONS, DEFAULT_ICONS);
            var icons = result.list.filter(function (i) { return typeof i === 'string' && i.trim() !== ''; });
            return icons.length ? icons : DEFAULT_ICONS.slice();
        },
        saveIcons: function (icons) {
            return writeList(KEY_ICONS, icons);
        },
        isUsableRecord: isUsableRecord,
        wasLocationExplained: function () {
            try { return localStorage.getItem(KEY_LOCATION_EXPLAINED) === '1'; } catch (e) { return false; }
        },
        setLocationExplained: function () {
            try { localStorage.setItem(KEY_LOCATION_EXPLAINED, '1'); } catch (e) { /* 次にまた説明が出るだけ */ }
        },
        getLastExport: function () {
            try {
                var v = Number(localStorage.getItem(KEY_LAST_EXPORT));
                return isFinite(v) && v > 0 ? v : null;
            } catch (e) { return null; }
        },
        setLastExport: function (time) {
            try { localStorage.setItem(KEY_LAST_EXPORT, String(time)); } catch (e) { /* 次にまたお知らせが出るだけ */ }
        }
    };
})();
