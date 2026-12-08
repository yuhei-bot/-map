/* =========================================================
   現場マップ：動き
   - 画面に文字を出すときは、必ず textContent を使う。
     （メモに書かれた文字が、プログラムとして動いてしまわないように）
   ========================================================= */
(function () {
    'use strict';

    var Store = window.GenbaStorage;

    // しるしの名前（記号だけにしないため）
    var ICON_NAMES = {
        '📍': 'しるし',
        '🚧': '工事',
        '🚛': 'トラック',
        '🅿️': '車をとめる',
        '⚠️': 'あぶない',
        '🏠': '家',
        '🏢': 'ビル'
    };
    var DEFAULT_CENTER = [35.6812, 139.7671]; // 東京駅
    var PHOTO_MAX_SIZE = 1280;                // 写真は長い辺をこの大きさまで小さくして保存する

    // ---------- 状態 ----------
    var loaded = Store.loadRecords();
    var records = loaded.records;
    var icons = Store.loadIcons();
    var markers = {};          // id → 地図のしるし
    var selectedId = null;     // カードで見ている記録
    var editor = {             // 記録する・直す画面の中身
        id: null,
        latlng: null,
        icon: icons[0],
        media: null,
        mediaType: null,
        snapshot: ''
    };
    var lastFocus = null;
    var toastTimer = null;

    function $(id) { return document.getElementById(id); }

    function iconName(icon) {
        return ICON_NAMES[icon] || 'じぶんでふやした';
    }

    function memoOf(d) {
        var t = (d && d.text != null) ? String(d.text).trim() : '';
        return t === '' ? '（メモなし）' : t;
    }

    // 記録の番号は、記録した時間から作られているので、そこから日にちを出す
    function dateOf(d) {
        var id = Number(d && d.id);
        if (!isFinite(id) || id < 1e12 || id > 1e13) return '';
        var t = new Date(id);
        var mm = ('0' + t.getMinutes()).slice(-2);
        return t.getFullYear() + '年' + (t.getMonth() + 1) + '月' + t.getDate() + '日 ' + t.getHours() + ':' + mm;
    }

    function findRecord(id) {
        for (var i = 0; i < records.length; i++) {
            if (records[i].id === id) return records[i];
        }
        return null;
    }

    function usableRecords() {
        return records.filter(Store.isUsableRecord);
    }

    // ---------- お知らせ ----------
    function showToast(text) {
        var t = $('toast');
        t.textContent = text;
        t.hidden = false;
        clearTimeout(toastTimer);
        // 読むだけのお知らせ。押す必要はないので、しばらくしたら消える
        toastTimer = setTimeout(function () { t.hidden = true; }, 5000);
    }

    // 確認・お知らせの小さな画面（押すまで消えない）
    // buttons: [{ label, kind: 'primary' | 'secondary' | 'danger', onClick }]
    function showDialog(title, message, buttons) {
        var box = $('dialog');
        var focusBefore = document.activeElement;
        $('dialog-title').textContent = title;
        $('dialog-message').textContent = message;
        var row = $('dialog-buttons');
        row.textContent = '';
        buttons.forEach(function (b) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'button ' + (b.kind === 'danger' ? 'button-danger is-strong' :
                b.kind === 'primary' ? 'button-primary' : 'button-secondary');
            btn.textContent = b.label;
            btn.addEventListener('click', function () {
                box.hidden = true;
                if (focusBefore && focusBefore.focus) focusBefore.focus();
                if (b.onClick) b.onClick();
            });
            row.appendChild(btn);
        });
        box.hidden = false;
        // まちがって消さないように、いちばん左（やめる側）に合わせておく
        row.firstChild.focus();
    }

    function showMessage(title, message) {
        showDialog(title, message, [{ label: 'わかった', kind: 'primary' }]);
    }

    // ---------- 地図 ----------
    var map = L.map('map', {
        zoomControl: false,
        attributionControl: false
    });
    L.control.attribution({ position: 'topleft', prefix: false })
        .addAttribution('地図：© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>')
        .addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);

    (function setFirstView() {
        var list = usableRecords();
        if (list.length) {
            var last = list[list.length - 1];
            map.setView([last.lat, last.lng], 16);
        } else {
            map.setView(DEFAULT_CENTER, 15);
        }
    })();

    function pinElement(d) {
        var el = document.createElement('div');
        el.className = 'pin' + (d.isFav ? ' is-fav' : '') + (d.id === selectedId ? ' is-selected' : '');
        if (d.media && d.type === 'image') {
            var img = document.createElement('img');
            img.src = d.media;
            img.alt = '';
            el.appendChild(img);
        } else {
            var s = document.createElement('span');
            var icon = d.icon ? String(d.icon) : '📍';
            s.textContent = icon;
            if (icon.length > 2 && !ICON_NAMES[icon]) s.className = 'pin-text';
            el.appendChild(s);
        }
        return el;
    }

    function makeIcon(d) {
        return L.divIcon({ html: pinElement(d), className: 'pin-wrap', iconSize: [48, 48], iconAnchor: [24, 24] });
    }

    function labelForPin(d) {
        return iconName(d.icon) + '：' + memoOf(d) + (d.isFav ? '（お気に入り）' : '');
    }

    function drawMarkers() {
        Object.keys(markers).forEach(function (k) { map.removeLayer(markers[k]); });
        markers = {};
        usableRecords().forEach(function (d) {
            var m = L.marker([d.lat, d.lng], { icon: makeIcon(d), keyboard: true, riseOnHover: true });
            m.on('add', function () {
                var el = m.getElement();
                if (el) el.setAttribute('aria-label', labelForPin(d));
            });
            m.on('click', function () { showCard(d.id); });
            m.addTo(map);
            markers[d.id] = m;
        });
    }

    function refreshPin(id) {
        var d = findRecord(id);
        if (d && markers[id]) {
            markers[id].setIcon(makeIcon(d));
            var el = markers[id].getElement();
            if (el) el.setAttribute('aria-label', labelForPin(d));
        }
    }

    map.on('click', function (e) {
        // ほかの画面を開いているときは、地図をおしても何もしない（書きかけが消えないように）
        if (!$('editor').hidden || !$('list-sheet').hidden || !$('dialog').hidden) return;
        if (!$('point-card').hidden) {
            hideCard();
            return;
        }
        openEditorNew(e.latlng, '地図でおした場所を記録する');
    });

    $('zoom-in').addEventListener('click', function () { map.zoomIn(); });
    $('zoom-out').addEventListener('click', function () { map.zoomOut(); });

    // ---------- 地図のしるしのカード ----------
    function showCard(id) {
        var d = findRecord(id);
        if (!d) return;
        var before = selectedId;
        selectedId = id;
        if (before !== null) refreshPin(before);
        refreshPin(id);

        $('card-icon').textContent = d.icon || '📍';
        $('card-memo').textContent = memoOf(d);
        var sub = [iconName(d.icon)];
        if (d.isFav) sub.push('★ お気に入り');
        if (dateOf(d)) sub.push(dateOf(d));
        $('card-sub').textContent = sub.join('　');
        var photo = $('card-photo');
        if (d.media && d.type === 'image') {
            photo.src = d.media;
            photo.hidden = false;
        } else {
            photo.removeAttribute('src');
            photo.hidden = true;
        }
        $('main-panel').hidden = true;
        $('point-card').hidden = false;
    }

    function hideCard() {
        var before = selectedId;
        selectedId = null;
        if (before !== null) refreshPin(before);
        $('point-card').hidden = true;
        $('main-panel').hidden = false;
    }

    $('card-close').addEventListener('click', hideCard);
    $('card-edit').addEventListener('click', function () {
        if (selectedId !== null) openEditorExisting(selectedId);
    });

    // ---------- しるしをえらぶ ----------
    function renderIconSelector() {
        var box = $('icon-selector');
        box.textContent = '';
        icons.forEach(function (icon) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'icon-choice';
            b.setAttribute('role', 'radio');
            b.setAttribute('aria-checked', icon === editor.icon ? 'true' : 'false');
            var sym = document.createElement('span');
            sym.className = 'icon-choice-symbol';
            sym.setAttribute('aria-hidden', 'true');
            sym.textContent = icon;
            var name = document.createElement('span');
            name.className = 'icon-choice-label';
            name.textContent = ICON_NAMES[icon] || 'じぶんの';
            b.appendChild(sym);
            b.appendChild(name);
            b.setAttribute('aria-label', ICON_NAMES[icon] ? ICON_NAMES[icon] : icon);
            b.addEventListener('click', function () {
                editor.icon = icon;
                renderIconSelector();
            });
            box.appendChild(b);
        });
    }

    function countChars(text) {
        if (window.Intl && Intl.Segmenter) {
            return Array.from(new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(text)).length;
        }
        return Array.from(text).length;
    }

    $('add-icon-open').addEventListener('click', function () {
        $('add-icon-form').hidden = false;
        $('add-icon-open').hidden = true;
        $('add-icon-input').value = '';
        $('add-icon-input').focus();
    });

    $('add-icon-save').addEventListener('click', function () {
        var value = $('add-icon-input').value.trim();
        if (value === '') {
            showMessage('しるしが入っていません', '絵文字か文字を入れてから「ふやす」をおしてください。');
            return;
        }
        if (countChars(value) > 3) {
            showMessage('文字が多すぎます', 'しるしは3文字までです。短くしてから、もう一度おしてください。');
            return;
        }
        if (icons.indexOf(value) === -1) {
            icons.push(value);
            if (!Store.saveIcons(icons)) {
                icons.pop();
                showMessage('しるしをふやせませんでした', 'スマホの中がいっぱいかもしれません。いらない写真などを消してから、もう一度ためしてください。');
                return;
            }
        }
        editor.icon = value;
        $('add-icon-form').hidden = true;
        $('add-icon-open').hidden = false;
        renderIconSelector();
    });

    // ---------- 写真 ----------
    function updatePreview() {
        var p = $('media-preview');
        p.textContent = '';
        if (editor.media) {
            var el;
            if (editor.mediaType === 'video') {
                el = document.createElement('video');
                el.controls = true;   // 前に保存した動画は、見られるようにしておく
            } else {
                el = document.createElement('img');
                el.alt = 'えらんだ写真';
            }
            el.src = editor.media;
            p.appendChild(el);
            p.hidden = false;
            $('photo-remove').hidden = false;
            $('photo-pick-label').textContent = '写真をかえる';
        } else {
            p.hidden = true;
            $('photo-remove').hidden = true;
            $('photo-pick-label').textContent = '写真をとる・えらぶ';
        }
    }

    // 写真をそのまま保存すると、すぐにスマホの中の保存場所がいっぱいになるので、小さくしてから保存する
    function shrinkPhoto(file) {
        return new Promise(function (resolve, reject) {
            var url = URL.createObjectURL(file);
            var img = new Image();
            img.onload = function () {
                var w = img.naturalWidth, h = img.naturalHeight;
                var scale = Math.min(1, PHOTO_MAX_SIZE / Math.max(w, h));
                var canvas = document.createElement('canvas');
                canvas.width = Math.round(w * scale);
                canvas.height = Math.round(h * scale);
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                URL.revokeObjectURL(url);
                resolve(canvas.toDataURL('image/jpeg', 0.8));
            };
            img.onerror = function () {
                URL.revokeObjectURL(url);
                reject(new Error('cannot read image'));
            };
            img.src = url;
        });
    }

    $('photo-pick').addEventListener('click', function () { $('file-input').click(); });
    $('photo-remove').addEventListener('click', function () {
        editor.media = null;
        editor.mediaType = null;
        updatePreview();
    });
    $('file-input').addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        if (!/^image\//.test(f.type)) {
            showMessage('写真ではありません', '写真をえらんでください。動画は使えません。');
            return;
        }
        shrinkPhoto(f).then(function (dataUrl) {
            editor.media = dataUrl;
            editor.mediaType = 'image';
            updatePreview();
        }, function () {
            showMessage('この写真は使えませんでした', 'ちがう写真をえらぶか、もう一度とってください。');
        });
    });

    // ---------- 記録する・直す画面 ----------
    function editorState() {
        return JSON.stringify([editor.icon, $('memo-input').value, editor.media, $('fav-check').checked]);
    }

    function openSheet(sheet) {
        lastFocus = document.activeElement;
        sheet.hidden = false;
        var title = sheet.querySelector('.sheet-title');
        title.setAttribute('tabindex', '-1');
        title.focus();
    }

    function closeSheet(sheet) {
        sheet.hidden = true;
        if (lastFocus && lastFocus.focus && document.body.contains(lastFocus)) lastFocus.focus();
    }

    function fillEditor(title, d) {
        $('editor-title').textContent = title;
        $('memo-input').value = d ? (d.text == null ? '' : String(d.text)) : '';
        $('fav-check').checked = !!(d && d.isFav);
        editor.icon = d && d.icon ? String(d.icon) : icons[0];
        if (icons.indexOf(editor.icon) === -1) icons.push(editor.icon); // 一覧にないしるしでも、えらんだ形で見せる
        editor.media = d ? d.media || null : null;
        editor.mediaType = d ? d.type || null : null;
        var date = d ? dateOf(d) : '';
        $('editor-date').textContent = date ? '記録した日：' + date : '';
        $('editor-date').hidden = !date;
        $('delete-zone').hidden = !d;
        $('add-icon-form').hidden = true;
        $('add-icon-open').hidden = false;
        renderIconSelector();
        updatePreview();
        editor.snapshot = editorState();
        openSheet($('editor'));
    }

    function openEditorNew(latlng, title) {
        editor.id = null;
        editor.latlng = { lat: latlng.lat, lng: latlng.lng };
        fillEditor(title, null);
    }

    function openEditorExisting(id) {
        var d = findRecord(id);
        if (!d) return;
        editor.id = id;
        editor.latlng = { lat: d.lat, lng: d.lng };
        fillEditor('記録を見る・直す', d);
    }

    function closeEditor() {
        closeSheet($('editor'));
    }

    function cancelEditor() {
        if (editorState() === editor.snapshot) {
            closeEditor();
            return;
        }
        showDialog('保存しないで、もどりますか？', '書いたメモや、えらんだ写真は保存されません。', [
            { label: '書くのをつづける', kind: 'secondary' },
            { label: '保存しないでもどる', kind: 'primary', onClick: closeEditor }
        ]);
    }

    function saveEditor() {
        if (!editor.latlng) return;
        var isNew = editor.id === null;
        var point = {
            id: isNew ? Date.now() : editor.id,
            lat: editor.latlng.lat,
            lng: editor.latlng.lng,
            text: $('memo-input').value.trim(),
            icon: editor.icon,
            media: editor.media,
            type: editor.media ? (editor.mediaType || 'image') : null,
            isFav: $('fav-check').checked
        };
        var before = records.slice();
        if (isNew) {
            records.push(point);
        } else {
            var idx = records.findIndex(function (x) { return x.id === editor.id; });
            if (idx === -1) records.push(point); else records[idx] = point;
        }
        if (!Store.saveRecords(records)) {
            records = before;
            showMessage('保存できませんでした',
                'スマホの中の保存場所がいっぱいです。\n写真をはずして、もう一度「保存する」をおしてください。\n古い記録の写真をはずすことでも、空きを作れます。');
            return;
        }
        drawMarkers();
        closeEditor();
        showCard(point.id);
        showToast(isNew ? '記録しました' : '直しました');
    }

    function deleteRecord() {
        var id = editor.id;
        if (id === null) return;
        showDialog('この記録を消しますか？', '消した記録は、もとにもどせません。', [
            { label: 'やめる', kind: 'secondary' },
            {
                label: '消す', kind: 'danger', onClick: function () {
                    var before = records.slice();
                    records = records.filter(function (x) { return x.id !== id; });
                    if (!Store.saveRecords(records)) {
                        records = before;
                        showMessage('消せませんでした', 'もう一度ためしてください。');
                        return;
                    }
                    if (selectedId === id) selectedId = null;
                    drawMarkers();
                    closeEditor();
                    hideCard();
                    showToast('消しました');
                }
            }
        ]);
    }

    $('editor-cancel').addEventListener('click', cancelEditor);
    $('editor-save').addEventListener('click', saveEditor);
    $('delete-btn').addEventListener('click', deleteRecord);

    // ---------- いまの場所を記録する ----------
    var recordButton = $('record-here');
    var recordButtonHTML = recordButton.innerHTML;

    function setFinding(on) {
        recordButton.disabled = on;
        if (on) recordButton.textContent = 'いまの場所をさがしています…';
        else recordButton.innerHTML = recordButtonHTML;
    }

    function locationError(err) {
        setFinding(false);
        var tail = '\n地図を指でおして、場所をえらんで記録することもできます。';
        if (!err || err.code === 1) {
            showMessage('いまの場所がわかりません',
                '位置情報を使うことが許可されていません。\nスマホの「設定」で、位置情報を「許可」にしてから、もう一度おしてください。' + tail);
        } else if (err.code === 3) {
            showMessage('いまの場所がわかりません',
                '時間がかかりすぎました。\n空が見える場所に移ってから、もう一度おしてください。' + tail);
        } else {
            showMessage('いまの場所がわかりません',
                'スマホの位置情報がオフになっているかもしれません。\nオンにしてから、もう一度おしてください。' + tail);
        }
    }

    function findCurrentPlace() {
        if (!navigator.geolocation) {
            showMessage('いまの場所がわかりません', 'このスマホでは、いまの場所を調べられません。\n地図を指でおして、場所をえらんで記録してください。');
            return;
        }
        setFinding(true);
        navigator.geolocation.getCurrentPosition(function (pos) {
            setFinding(false);
            var latlng = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            hideCard();
            map.setView([latlng.lat, latlng.lng], 18, { animate: false });
            openEditorNew(latlng, 'いまの場所を記録する');
        }, locationError, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
    }

    recordButton.addEventListener('click', function () {
        if (Store.wasLocationExplained()) {
            findCurrentPlace();
            return;
        }
        // はじめての時だけ、何のために位置情報を使うかを先に説明する
        showDialog('位置情報を使います',
            'いまいる場所を地図に記録するために、スマホの位置情報を使います。\nこのあと出るたずねる画面で「許可」をおしてください。\n場所は、このスマホの中だけに保存されます。', [
                { label: 'やめる', kind: 'secondary' },
                {
                    label: 'つづける', kind: 'primary', onClick: function () {
                        Store.setLocationExplained();
                        findCurrentPlace();
                    }
                }
            ]);
    });

    // ---------- 記録の一覧・さがす ----------
    function matches(d, q) {
        if (!q) return true;
        var hay = [d.text == null ? '' : String(d.text), d.icon || '', iconName(d.icon)].join(' ').toLowerCase();
        return hay.indexOf(q) !== -1;
    }

    function renderList() {
        var q = $('search-input').value.trim().toLowerCase();
        var all = usableRecords();
        var items = all.filter(function (d) { return matches(d, q); }).reverse(); // 新しい順
        var ul = $('list-items');
        ul.textContent = '';

        if (all.length === 0) {
            $('list-count').textContent = '';
            var e1 = document.createElement('li');
            e1.className = 'list-empty';
            e1.textContent = 'まだ記録がありません。\n地図の画面で「いまの場所を記録する」をおしてください。';
            e1.style.whiteSpace = 'pre-line';
            ul.appendChild(e1);
            return;
        }
        if (items.length === 0) {
            $('list-count').textContent = '見つかりませんでした';
            var e2 = document.createElement('li');
            e2.className = 'list-empty';
            e2.textContent = '「' + $('search-input').value.trim() + '」の記録は見つかりませんでした。\nちがう言葉でさがしてください。';
            e2.style.whiteSpace = 'pre-line';
            ul.appendChild(e2);
            return;
        }
        $('list-count').textContent = q ? items.length + '件 見つかりました' : '全部で ' + items.length + '件';

        items.forEach(function (d) {
            var li = document.createElement('li');
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'list-item';

            var ic = document.createElement('span');
            ic.className = 'list-item-icon';
            ic.setAttribute('aria-hidden', 'true');
            if (d.media && d.type === 'image') {
                var img = document.createElement('img');
                img.src = d.media;
                img.alt = '';
                ic.appendChild(img);
            } else {
                ic.textContent = d.icon || '📍';
            }

            var tx = document.createElement('span');
            tx.className = 'list-item-text';
            var memo = document.createElement('span');
            memo.className = 'list-item-memo';
            memo.textContent = memoOf(d);
            var sub = document.createElement('span');
            sub.className = 'list-item-sub';
            var parts = [iconName(d.icon)];
            if (d.isFav) parts.push('★ お気に入り');
            if (dateOf(d)) parts.push(dateOf(d));
            sub.textContent = parts.join('　');
            tx.appendChild(memo);
            tx.appendChild(sub);

            var go = document.createElement('span');
            go.className = 'list-item-go';
            go.textContent = '地図で見る';

            b.appendChild(ic);
            b.appendChild(tx);
            b.appendChild(go);
            b.addEventListener('click', function () { goTo(d.id); });
            li.appendChild(b);
            ul.appendChild(li);
        });
    }

    function goTo(id) {
        var d = findRecord(id);
        if (!d) return;
        closeSheet($('list-sheet'));
        map.setView([d.lat, d.lng], 18, { animate: false });
        showCard(id);
        // 下のカードにかくれないように、しるしを少し上に見せる
        var h = $('point-card').offsetHeight;
        map.panBy([0, Math.round(h / 2)], { animate: false });
    }

    $('open-list').addEventListener('click', function () {
        renderList();
        openSheet($('list-sheet'));
    });
    $('list-close').addEventListener('click', function () { closeSheet($('list-sheet')); });
    $('search-input').addEventListener('input', renderList);

    // ---------- キーボードの「Esc」で、いちばん上の画面をとじる ----------
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        if (!$('dialog').hidden) return; // 確認の画面は、ボタンでえらんでもらう
        if (!$('editor').hidden) { cancelEditor(); return; }
        if (!$('list-sheet').hidden) { closeSheet($('list-sheet')); return; }
        if (!$('point-card').hidden) hideCard();
    });

    // ---------- 電波 ----------
    function updateOnline() { $('offline-banner').hidden = navigator.onLine !== false; }
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    updateOnline();

    // ---------- はじめ ----------
    drawMarkers();
    if (!loaded.ok) {
        showMessage('記録の読みこみで問題がありました',
            '前の記録の一部が読みこめませんでした。\nもとのデータは消さずに、べつに残してあります。\nこのまま使っても大丈夫です。');
    }
})();
