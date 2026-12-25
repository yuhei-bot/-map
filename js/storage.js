/* =========================================================
   現場マップ：記録の保存
   - 今までのデータ（field_archive_v5 と my_icons）をそのまま使う。
     名前や形を変えると、今までの記録が見えなくなるため。
   - 保存先をスマホ本体に変えるとき（Capacitor の段階）は、
     このファイルの中だけを直せばよいように、ここにまとめておく。

   写真の置き場所（2026年12月から）
   - 記録の文字（場所・メモ・しるし）は、今までどおり localStorage に置く。
   - 写真は大きいので、localStorage（5MBくらいまで）に入れると、
     20枚ほどでいっぱいになる。そこで写真だけを、もっと大きく使える
     「IndexedDB」（ブラウザの中の大きな保存場所）に置く。
   - 写真が IndexedDB に入ったと確かめてから、localStorage の記録から
     写真を外す。確かめるまでは、今までどおり記録の中に写真を残す。
     （とちゅうで電池が切れても、写真がどこにもない時間を作らない）
   - IndexedDB が使えないブラウザでは、今までどおり全部 localStorage に置く。
   - 画面の側（app.js）から見ると、記録の形は今までと同じ（media に写真が入る）。
   ========================================================= */
(function () {
    'use strict';

    var KEY_RECORDS = 'field_archive_v5';
    var KEY_ICONS = 'my_icons';
    var KEY_LOCATION_EXPLAINED = 'genba_location_explained';
    var KEY_LAST_EXPORT = 'genba_last_export'; // 最後に記録を書き出した時間
    // はじめのしるしは js/presets.js から取る
    var DEFAULT_ICONS = window.GenbaPresets.icons.map(function (i) { return i.symbol; });

    var DB_NAME = 'genba-map';
    var DB_VERSION = 1;
    var PHOTO_STORE = 'photos';
    var OPEN_WAIT_MS = 4000;   // IndexedDB が返事をしないときは、あきらめて今までどおりにする

    var db = null;             // 開けた IndexedDB
    var photos = {};           // 写真の番号 → 写真（IndexedDB に入っていると確かめたもの）
    var knownKeys = {};        // この画面で見た写真の番号（ほかの記録の写真を、まちがえて消さないため）
    var liveRecords = null;    // 画面が使っている記録（写真を IndexedDB に移したあと、書きなおすため）
    var whenReady = [];        // 写真を読みおわったら知らせる先
    var photosLoaded = false;
    var moving = false;        // 写真を移しているところか
    var moveAgain = false;     // 移しているあいだに、また保存されたか
    var preparing = {};        // ファイルから読み込むために先に入れた写真（保存がすむまで消さない）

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

    // ---------- 写真の番号 ----------
    // 写真の中身から番号を作る。同じ写真は同じ番号になるので、記録どうしで取りちがえない。
    function photoKey(dataUrl) {
        var h1 = 0x811c9dc5, h2 = 0x01000193 ^ dataUrl.length;
        for (var i = 0; i < dataUrl.length; i++) {
            var c = dataUrl.charCodeAt(i);
            h1 = Math.imul(h1 ^ c, 0x01000193);
            h2 = Math.imul(h2 ^ c, 0x5bd1e995);
            h2 ^= h2 >>> 15;
        }
        return 'p' + dataUrl.length.toString(36) + '-' + (h1 >>> 0).toString(36) + '-' + (h2 >>> 0).toString(36);
    }

    function isPhotoData(v) {
        return typeof v === 'string' && /^data:(image|video)\//.test(v);
    }

    // localStorage に置く形にする：IndexedDB に入っている写真は外して、番号だけ残す
    function toStored(list) {
        return list.map(function (r) {
            if (!r || typeof r !== 'object') return r;
            var copy = {};
            Object.keys(r).forEach(function (k) { if (k !== 'photoKey') copy[k] = r[k]; });
            if (isPhotoData(r.media)) {
                var key = photoKey(r.media);
                knownKeys[key] = true;
                if (photos[key] === r.media) {
                    copy.media = null;
                    copy.photoKey = key;
                }
            } else if (!r.media && typeof r.photoKey === 'string') {
                // 写真が見つからなかった記録：番号は消さずに残しておく
                copy.photoKey = r.photoKey;
            }
            return copy;
        });
    }

    // 番号だけの記録に、写真をもどす（画面には今までと同じ形でわたす）
    function fillPhotos(list) {
        var changed = false;
        list.forEach(function (r) {
            if (!r || typeof r !== 'object' || typeof r.photoKey !== 'string') return;
            knownKeys[r.photoKey] = true;
            if (!r.media && photos[r.photoKey]) {
                r.media = photos[r.photoKey];
                delete r.photoKey;
                changed = true;
            }
        });
        return changed;
    }

    // ---------- IndexedDB ----------
    function openDb() {
        return new Promise(function (resolve) {
            var done = false;
            function finish(v) { if (!done) { done = true; resolve(v); } }
            setTimeout(function () { finish(null); }, OPEN_WAIT_MS);
            var req;
            try {
                if (!window.indexedDB) return finish(null);
                req = window.indexedDB.open(DB_NAME, DB_VERSION);
            } catch (e) { return finish(null); }
            req.onupgradeneeded = function () {
                if (!req.result.objectStoreNames.contains(PHOTO_STORE)) req.result.createObjectStore(PHOTO_STORE);
            };
            req.onsuccess = function () {
                if (done) { req.result.close(); return; }
                finish(req.result);
            };
            req.onerror = function () { finish(null); };
            req.onblocked = function () { finish(null); };
        });
    }

    function readAllPhotos() {
        return new Promise(function (resolve, reject) {
            var found = {};
            var tx;
            try { tx = db.transaction(PHOTO_STORE, 'readonly'); } catch (e) { return reject(e); }
            var req = tx.objectStore(PHOTO_STORE).openCursor();
            req.onsuccess = function () {
                var cur = req.result;
                if (!cur) return;
                if (isPhotoData(cur.value)) found[cur.key] = cur.value;
                cur.continue();
            };
            tx.oncomplete = function () { resolve(found); };
            tx.onerror = tx.onabort = function () { reject(tx.error); };
        });
    }

    // 写真を入れる・消す。transaction が「終わった」と言ってから、入ったとみなす
    function writePhotos(puts, removes) {
        return new Promise(function (resolve, reject) {
            var tx;
            try { tx = db.transaction(PHOTO_STORE, 'readwrite'); } catch (e) { return reject(e); }
            var store = tx.objectStore(PHOTO_STORE);
            Object.keys(puts).forEach(function (k) { store.put(puts[k], k); });
            removes.forEach(function (k) { store.delete(k); });
            tx.oncomplete = function () { resolve(); };
            tx.onerror = tx.onabort = function () { reject(tx.error); };
        });
    }

    // 記録の中に残っている写真を IndexedDB に移し、移せたら localStorage から外す
    function movePhotos() {
        if (!db || !liveRecords) return;
        if (moving) { moveAgain = true; return; }
        var puts = {}, count = 0;
        liveRecords.forEach(function (r) {
            if (r && isPhotoData(r.media)) {
                var key = photoKey(r.media);
                knownKeys[key] = true;
                if (photos[key] !== r.media && !puts[key]) { puts[key] = r.media; count++; }
            }
        });
        // この画面で見たのに、もうどの記録にも使われていない写真は消す
        // （localStorage に今書いてある記録が使っている写真も、念のため消さない）
        var used = {};
        var inStorage = [];
        try { inStorage = JSON.parse(localStorage.getItem(KEY_RECORDS) || '[]'); } catch (e) { return; } // 読めないときは、何も消さない
        if (!Array.isArray(inStorage)) return;
        toStored(liveRecords).concat(inStorage).forEach(function (r) {
            if (r && typeof r.photoKey === 'string') used[r.photoKey] = true;
        });
        Object.keys(puts).forEach(function (k) { used[k] = true; });
        var removes = Object.keys(photos).filter(function (k) { return knownKeys[k] && !used[k] && !preparing[k]; });
        if (!count && !removes.length) return;

        moving = true;
        writePhotos(puts, removes).then(function () {
            Object.keys(puts).forEach(function (k) { photos[k] = puts[k]; });
            removes.forEach(function (k) { delete photos[k]; });
            // 移せた写真を外して、記録を書きなおす（書けなくても、写真は記録の中に残っているだけ）
            if (count) writeList(KEY_RECORDS, toStored(liveRecords));
        }, function () {
            // IndexedDB に入れられなかった：写真は今までどおり記録の中に残す
        }).then(function () {
            moving = false;
            if (moveAgain) { moveAgain = false; movePhotos(); }
        });
    }

    function start() {
        openDb().then(function (opened) {
            if (!opened) return null;
            db = opened;
            return readAllPhotos().then(function (found) {
                photos = found;
            }, function () {
                db = null; // 読めないときは、今までどおり localStorage だけで使う
            });
        }).then(function () {
            photosLoaded = true;
            var changed = liveRecords ? fillPhotos(liveRecords) : false;
            whenReady.splice(0).forEach(function (fn) {
                try { fn(changed); } catch (e) { setTimeout(function () { throw e; }); }
            });
            movePhotos();
        });
    }

    window.GenbaStorage = {
        loadRecords: function () {
            var result = readList(KEY_RECORDS, []);
            if (result.ok) {
                liveRecords = result.list;
                if (photosLoaded) fillPhotos(liveRecords);
            }
            return { records: result.list, ok: result.ok };
        },
        saveRecords: function (records) {
            var ok = writeList(KEY_RECORDS, toStored(records));
            preparing = {};
            if (!ok) return false;
            liveRecords = records;
            if (photosLoaded) movePhotos();
            return true;
        },
        // たくさんの写真をいっぺんに保存する前（ファイルから読み込むとき）に、先に写真を IndexedDB へ入れておく。
        // こうすると、localStorage には写真を外した小さい記録だけが入るので、写真の多いファイルも読み込める。
        // うまくいかなくても失敗にはしない（そのときは今までどおり記録の中に写真が入る）。
        preparePhotos: function (list) {
            if (!db || !photosLoaded || !Array.isArray(list)) return Promise.resolve();
            var puts = {}, count = 0;
            list.forEach(function (r) {
                if (r && isPhotoData(r.media)) {
                    var key = photoKey(r.media);
                    knownKeys[key] = true;
                    preparing[key] = true;
                    if (photos[key] !== r.media && !puts[key]) { puts[key] = r.media; count++; }
                }
            });
            if (!count) return Promise.resolve();
            return writePhotos(puts, []).then(function () {
                Object.keys(puts).forEach(function (k) { photos[k] = puts[k]; });
            }, function () { /* 入れられなくても、そのまま進む */ });
        },
        // 写真を読みおわったら呼ぶ（写真がもどった記録があれば changed が true）
        onPhotosReady: function (fn) {
            if (photosLoaded) { fn(false); return; }
            whenReady.push(fn);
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

    start();
})();
