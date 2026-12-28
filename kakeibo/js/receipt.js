/* レシートの写真を縮めて、中つぎの場所（../receipt-worker）に送る。
   ENDPOINT が空のあいだは、この機能は画面に出ない。
   合言葉はこのスマホの中だけに置き、書き出すファイルにも入れない。 */
var Receipt = (function () {
    'use strict';
    var ENDPOINT = ''; // 中つぎの場所を作ったら、ここに住所を書く（例 https://kakeibo-receipt.example.workers.dev）
    var KEY = 'kakeibo_receipt';
    var LONG = 2000;      // 長いほうの辺。レシートの小さい字が読めて、送る量も多すぎない大きさ
    var WAIT = 60000;

    function passcode() {
        if (!ENDPOINT) return '';
        try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; }
    }

    // 描き直すので、写真に入っている「とった場所」の情報も消える
    function shrink(file) {
        return new Promise(function (resolve, reject) {
            var url = URL.createObjectURL(file), img = new Image();
            img.onload = function () {
                var rate = Math.min(1, LONG / Math.max(img.naturalWidth, img.naturalHeight));
                var c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(img.naturalWidth * rate));
                c.height = Math.max(1, Math.round(img.naturalHeight * rate));
                var g = c.getContext('2d');
                g.fillStyle = '#fff';
                g.fillRect(0, 0, c.width, c.height);
                g.drawImage(img, 0, 0, c.width, c.height);
                URL.revokeObjectURL(url);
                var data = c.toDataURL('image/jpeg', 0.85).split(',')[1];
                if (data) resolve(data); else reject(new Error('photo'));
            };
            img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('photo')); };
            img.src = url;
        });
    }

    function send(path, code, body, ctrl) {
        var late = false, timer = setTimeout(function () { late = true; ctrl.abort(); }, WAIT);
        return fetch(ENDPOINT + path, {
            method: 'POST', signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer',
            headers: { 'content-type': 'application/json', 'x-passcode': encodeURIComponent(code) }, body: JSON.stringify(body)
        }).then(function (res) {
            return res.json().then(function (r) {
                if (!res.ok) throw new Error(r.error || 'other');
                return r;
            });
        }).catch(function (e) {
            // つながらないときの fetch のエラーは TypeError
            throw new Error(late ? 'slow' : e instanceof TypeError ? 'offline' : e instanceof SyntaxError ? 'other' : e.message);
        }).finally(function () { clearTimeout(timer); });
    }

    return {
        available: !!ENDPOINT,
        passcode: passcode,
        start: function (code) {
            return send('/check', code, {}, new AbortController()).then(function () {
                try { localStorage.setItem(KEY, code); } catch (e) { throw new Error('save'); }
            });
        },
        stop: function () { try { localStorage.removeItem(KEY); } catch (e) { /* 読めないなら使われない */ } },
        // 返すもの：{ total, date, store, category }。読めなかったものは 0 か空
        read: function (file, categories, ctrl) {
            return shrink(file).then(function (image) {
                return send('/read', passcode(), { image: image, categories: categories }, ctrl);
            }).then(function (r) {
                var out = {
                    total: Store.validAmount(r.total) ? r.total : 0,
                    date: Store.validDate(r.date) ? r.date : '',
                    store: typeof r.store === 'string' ? r.store.slice(0, 40) : '',
                    category: r.category
                };
                if (!out.total && !out.date && !out.store) throw new Error('nothing');
                return out;
            });
        }
    };
})();
