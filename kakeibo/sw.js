/* 電波がなくても開けるようにするしくみ。
   電波があるときは新しいものを取り、ない・4秒より待つときは残しておいたものを出す。
   ファイルを足したら FILES に、直したら VERSION を変える。 */
'use strict';
var VERSION = '2026-12-30-1';
var CACHE = 'kakeibo-shell-' + VERSION;
var FILES = ['./', './index.html', './css/style.css', './js/store.js', './js/receipt.js', './js/app.js', './manifest.webmanifest',
    './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', function (e) {
    e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
    e.waitUntil(caches.keys().then(function (keys) {
        // 消すのは家計簿の古い残りものだけ（同じ場所にある現場マップのものには、さわらない）
        return Promise.all(keys.filter(function (k) { return k.indexOf('kakeibo-shell-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
    var req = e.request;
    if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
    var network = fetch(req).then(function (res) {
        if (res.ok) {
            var copy = res.clone();
            e.waitUntil(caches.open(CACHE).then(function (c) { return c.put(req, copy); }));
        }
        return res;
    });
    var slow = new Promise(function (_, reject) { setTimeout(function () { reject(new Error('slow')); }, 4000); });
    e.respondWith(Promise.race([network, slow]).catch(function () {
        return caches.match(req, { cacheName: CACHE, ignoreSearch: true }).then(function (hit) {
            return hit || (req.mode === 'navigate' ? caches.match('./index.html', { cacheName: CACHE }) : network);
        });
    }));
});
