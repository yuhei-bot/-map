/* =========================================================
   現場マップ：電波がなくても開けるようにするしくみ（サービスワーカー）

   1. アプリの画面・ボタン・動き（このフォルダのファイル）
      - 電波があるときは、いつも新しいものを取りに行く（古い画面が残り続けないように）
      - 電波がない・弱いときは、スマホに残しておいたものを使う
   2. 地図の絵（OpenStreetMap）
      - 一度見た場所の絵だけを残す。見ていない場所の絵を先にまとめて取ることはしない
        （OpenStreetMap のきまりで禁止されているため）
      - 電波があるときは、いつも地図の会社から取る（ブラウザのふつうの残し方に従う）
      - 電波がないときだけ、残しておいた絵を出す
      - 残す数には上限をつけ、古いものから消す

   新しい版を出すときは VERSION を変える。古い版の残りものは自動で消える。
   ========================================================= */
'use strict';

var VERSION = '2026-12-27-1';
var SHELL_CACHE = 'genba-shell-' + VERSION;
var TILE_CACHE = 'genba-tiles-v1';
var TILE_LIMIT = 1500;          // 地図の絵を残す数の上限（だいたい 30MB くらいまで）
var SLOW_NETWORK_MS = 4000;      // 電波が弱くて、これより待つときは、残しておいたものを出す

var SHELL_FILES = [
    './',
    './index.html',
    './css/style.css',
    './js/presets.js',
    './js/storage.js',
    './js/freshness.js',
    './js/backup.js',
    './js/voice.js',
    './js/address.js',
    './js/screens/icon-picker.js',
    './js/screens/photo.js',
    './js/screens/here.js',
    './js/screens/route.js',
    './js/screens/list.js',
    './js/screens/place.js',
    './js/screens/share.js',
    './js/screens/backup-screen.js',
    './js/screens/install.js',
    './js/screens/voice-screen.js',
    './js/app.js',
    './vendor/leaflet/leaflet.js',
    './vendor/leaflet/leaflet.css',
    './manifest.webmanifest',
    './icons/icon-192.png',
    './icons/icon-512.png',
    './icons/apple-touch-icon.png'
];

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(SHELL_CACHE)
            .then(function (cache) { return cache.addAll(SHELL_FILES); })
            .then(function () { return self.skipWaiting(); })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(keys.map(function (k) {
                // 古い版の画面の残りものを消す（地図の絵は残す）
                if (k.indexOf('genba-shell-') === 0 && k !== SHELL_CACHE) return caches.delete(k);
                return null;
            }));
        }).then(function () { return self.clients.claim(); })
    );
});

// 電波が弱くて待たせすぎるときは、残しておいたものを先に出す
function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
        var timer = setTimeout(function () { reject(new Error('slow')); }, ms);
        promise.then(function (v) { clearTimeout(timer); resolve(v); }, function (e) { clearTimeout(timer); reject(e); });
    });
}

function trimTiles() {
    return caches.open(TILE_CACHE).then(function (cache) {
        return cache.keys().then(function (keys) {
            var extra = keys.length - TILE_LIMIT;
            if (extra <= 0) return null;
            return Promise.all(keys.slice(0, extra).map(function (k) { return cache.delete(k); }));
        });
    });
}

function handleTile(event) {
    var req = event.request;
    var network = fetch(req).then(function (res) {
        if (res && res.ok && res.type !== 'opaque') {
            var copy = res.clone();
            event.waitUntil(caches.open(TILE_CACHE).then(function (c) { return c.put(req, copy); }).then(trimTiles));
        }
        return res;
    });
    return withTimeout(network, SLOW_NETWORK_MS).catch(function () {
        return caches.match(req, { cacheName: TILE_CACHE }).then(function (hit) {
            return hit || network; // 残っていなければ、地図の会社からの返事をそのまま待つ
        });
    }).catch(function () {
        return Response.error(); // 電波がなく、残してもいない場所：絵は出ない
    });
}

function handleShell(event) {
    var req = event.request;
    var network = fetch(req).then(function (res) {
        if (res && res.ok) {
            var copy = res.clone();
            event.waitUntil(caches.open(SHELL_CACHE).then(function (c) { return c.put(req, copy); }));
        }
        return res;
    });
    return withTimeout(network, SLOW_NETWORK_MS).catch(function () {
        return caches.match(req, { cacheName: SHELL_CACHE, ignoreSearch: true }).then(function (hit) {
            if (hit) return hit;
            if (req.mode === 'navigate') return caches.match('./index.html', { cacheName: SHELL_CACHE });
            return network;
        });
    });
}

self.addEventListener('fetch', function (event) {
    var req = event.request;
    if (req.method !== 'GET') return;
    var url = new URL(req.url);
    if (url.hostname === 'tile.openstreetmap.org') {
        event.respondWith(handleTile(event));
    } else if (url.origin === self.location.origin) {
        event.respondWith(handleShell(event));
    }
    // ほかの場所（Googleマップなど）は、さわらない
});
