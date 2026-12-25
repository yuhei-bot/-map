/* =========================================================
   現場マップ：動き
   - 画面に文字を出すときは、必ず textContent を使う。
     （メモに書かれた文字が、プログラムとして動いてしまわないように）
   ========================================================= */
(function () {
    'use strict';

    var Store = window.GenbaStorage;
    var Backup = window.GenbaBackup;

    var Presets = window.GenbaPresets;
    var Fresh = window.GenbaFresh;

    // しるしの名前（記号だけにしないため）。中身は js/presets.js にある
    var ICON_NAMES = {};
    Presets.icons.forEach(function (i) { ICON_NAMES[i.symbol] = i.name; });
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
    var memoExampleIndex = 0;
    var here = {               // いまの場所
        pos: null,             // { lat, lng, acc, time }
        status: 'off',         // off：まだ / waiting：さがし中 / on：わかる / denied：許可されていない / unavailable：わからない
        watchId: null,
        userAsked: false       // 人がボタンをおして、位置情報をたのんだか
    };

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
        row.classList.toggle('button-col', buttons.length > 2);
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
    // crossOrigin：電波がないときのために、一度見た地図の絵をスマホに残せるようにする（sw.js）
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: 'anonymous' }).addTo(map);

    // ものさし（縮尺）：左上に出す（下のボタンと重ならないように）
    L.control.scale({ position: 'topleft', imperial: false, maxWidth: 120 }).addTo(map);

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

    // 「終わったかも？」「もうない」は、しるしを薄くして、文字でも出す（色だけにしない）
    var STATUS_LABEL = { stale: '終わったかも？', ended: 'もうない' };

    function makeIcon(d) {
        var st = Fresh.status(d);
        if (st === 'ok') {
            return L.divIcon({ html: pinElement(d), className: 'pin-wrap', iconSize: [48, 48], iconAnchor: [24, 24] });
        }
        var box = document.createElement('div');
        box.className = 'pin-stack';
        var pin = pinElement(d);
        pin.className += ' is-faded';
        var label = document.createElement('span');
        label.className = 'pin-status';
        label.textContent = STATUS_LABEL[st];
        box.appendChild(pin);
        box.appendChild(label);
        return L.divIcon({ html: box, className: 'pin-wrap', iconSize: [110, 80], iconAnchor: [55, 24] });
    }

    function labelForPin(d) {
        var st = Fresh.status(d);
        return iconName(d.icon) + '：' + memoOf(d) + (d.isFav ? '（お気に入り）' : '') + (st !== 'ok' ? '（' + STATUS_LABEL[st] + '）' : '');
    }

    // 「記録：3日前」「確かめた：今日」
    function freshText(d) {
        var parts = [];
        var c = Fresh.createdAt(d);
        if (c !== null) parts.push('記録：' + Fresh.ago(c));
        if (typeof d.checkedAt === 'number' && d.checkedAt > (c || 0)) parts.push('確かめた：' + Fresh.ago(d.checkedAt));
        return parts.join('　');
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
            m.on('click', function () {
                // 位置を直しているときは、しるしをおしてもカードを出さず、そこをまん中にする
                if (moving) { map.panTo(m.getLatLng()); return; }
                showCard(d.id);
            });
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
        // 位置を直しているときは、おした所を地図のまん中にする
        if (moving) { map.panTo(e.latlng); return; }
        // ほかの画面を開いているときは、地図をおしても何もしない（書きかけが消えないように）
        if (!$('editor').hidden || !$('list-sheet').hidden || !$('dialog').hidden ||
            !$('place-sheet').hidden || !$('voice').hidden) return;
        if (!$('found-panel').hidden) {
            hideFound();
            return;
        }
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
        if (!$('found-panel').hidden) hideFound(); // さがした場所の下のまとまりと重ねない
        var before = selectedId;
        selectedId = id;
        if (before !== null) refreshPin(before);
        refreshPin(id);

        $('card-icon').textContent = d.icon || '📍';
        $('card-memo').textContent = memoOf(d);
        var sub = [iconName(d.icon)];
        if (d.isFav) sub.push('★ お気に入り');
        if (freshText(d)) sub.push(freshText(d));
        $('card-sub').textContent = sub.join('　');
        renderCardFresh(d);
        var photo = $('card-photo');
        if (d.media && d.type === 'image') {
            photo.src = d.media;
            photo.hidden = false;
        } else {
            photo.removeAttribute('src');
            photo.hidden = true;
        }
        updateCardDistance();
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

    // 工事などの「いつまで」と「終わったかも？」をカードに出す
    function renderCardFresh(d) {
        var st = Fresh.status(d);
        var line = $('card-fresh');
        var text = '';
        line.className = 'card-fresh';
        if (st === 'ended') {
            text = '✖ もうない（' + Fresh.dayText(d.endedAt) + 'に確かめました）';
            line.className += ' is-warn';
        } else if (st === 'stale') {
            text = '⏰ ' + Fresh.dayText(d.until) + 'までの予定。終わったかも？';
            line.className += ' is-warn';
        } else if (typeof d.until === 'number') {
            text = '⏰ ' + Fresh.dayText(d.until) + 'まで';
        }
        line.textContent = text;
        line.hidden = !text;
        // 「まだある」「もうない」は、変わりやすい記録（工事・あぶない）と、終わったかも？の記録だけに出す
        $('card-check').hidden = !(Fresh.canExpire(d.icon) || st !== 'ok');
    }

    function saveFresh(d, change, toast) {
        var before = JSON.stringify(d);
        change(d);
        if (!Store.saveRecords(records)) {
            var old = JSON.parse(before);
            Object.keys(d).forEach(function (k) { delete d[k]; });
            Object.keys(old).forEach(function (k) { d[k] = old[k]; });
            showMessage('保存できませんでした', 'スマホの中の保存場所がいっぱいかもしれません。もう一度ためしてください。');
            return;
        }
        refreshPin(d.id);
        showCard(d.id);
        showToast(toast);
    }

    $('card-still').addEventListener('click', function () {
        var d = findRecord(selectedId);
        if (!d) return;
        saveFresh(d, function (x) {
            var now = Date.now();
            x.checkedAt = now;
            delete x.endedAt;
            // 期限があるものは、今日からもう一度数えなおす
            if (x.untilKind && Fresh.KINDS[x.untilKind]) x.until = Fresh.untilFrom(x.untilKind, now);
        }, '「まだある」にしました（確かめた日：今日）');
    });

    $('card-gone').addEventListener('click', function () {
        var d = findRecord(selectedId);
        if (!d) return;
        showDialog('もうないのですね', 'この記録をどうしますか？\n「残しておく」にすると、地図に「もうない」と出ます。', [
            { label: 'やめる', kind: 'secondary' },
            {
                label: '残しておく', kind: 'primary', onClick: function () {
                    saveFresh(d, function (x) { x.endedAt = Date.now(); }, '「もうない」として残しました');
                }
            },
            { label: '記録を消す', kind: 'danger', onClick: function () { confirmDelete(d.id); } }
        ]);
    });

    $('card-close').addEventListener('click', hideCard);
    $('card-share').addEventListener('click', function () {
        var d = findRecord(selectedId);
        if (d) sharePlace(d);
    });
    $('card-go').addEventListener('click', function () {
        var d = findRecord(selectedId);
        if (d) openRoute(d);
    });
    $('card-location-on').addEventListener('click', function () {
        explainLocationThen(function () {
            here.userAsked = true;
            if (here.status === 'denied' || here.status === 'unavailable') here.status = 'off';
            startWatching();
        });
    });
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
                renderUntil();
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
        return JSON.stringify([editor.icon, $('memo-input').value, editor.media, $('fav-check').checked, editor.untilKind]);
    }

    // ---------- いつまで？（工事・あぶない だけ） ----------
    function renderUntil() {
        var show = Fresh.canExpire(editor.icon);
        $('until-field').hidden = !show;
        var kind = editor.untilKind || '';
        Array.prototype.forEach.call(document.querySelectorAll('.until-choice'), function (b) {
            var on = b.getAttribute('data-kind') === kind;
            b.className = 'button until-choice ' + (on ? 'button-primary' : 'button-secondary');
            b.setAttribute('aria-checked', on ? 'true' : 'false');
            b.textContent = (on ? '✓ ' : '') + ({ week: '1週間', month: '1か月' }[b.getAttribute('data-kind')] || 'わからない');
        });
        var now = $('until-now');
        var d = editor.id !== null ? findRecord(editor.id) : null;
        if (show && d && typeof d.until === 'number' && !editor.untilTouched && editor.untilKind) {
            now.textContent = 'いまは ' + Fresh.dayText(d.until) + 'まで' + (d.until < Date.now() ? '（すぎています）' : '') +
                '。えらびなおすと、今日から数えます。';
            now.hidden = false;
        } else if (show && editor.untilKind) {
            now.textContent = '保存した日から数えて、' + Fresh.dayText(Fresh.untilFrom(editor.untilKind, Date.now())) + 'までです。';
            now.hidden = false;
        } else {
            now.hidden = true;
        }
    }

    Array.prototype.forEach.call(document.querySelectorAll('.until-choice'), function (b) {
        b.addEventListener('click', function () {
            editor.untilKind = b.getAttribute('data-kind') || null;
            editor.untilTouched = true;
            renderUntil();
        });
    });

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
        // メモの例を、開くたびに1つずつ順番に見せる
        var examples = Presets.memoExamples;
        $('memo-input').placeholder = examples.length ? examples[memoExampleIndex++ % examples.length] : '';
        editor.icon = d && d.icon ? String(d.icon) : icons[0];
        if (icons.indexOf(editor.icon) === -1) icons.push(editor.icon); // 一覧にないしるしでも、えらんだ形で見せる
        editor.media = d ? d.media || null : null;
        editor.mediaType = d ? d.type || null : null;
        // 今までの記録には期限がないので「わからない」として扱う
        editor.untilKind = d && Fresh.KINDS[d.untilKind] ? d.untilKind : null;
        editor.untilTouched = false;
        renderUntil();
        var date = d ? dateOf(d) : '';
        $('editor-date').textContent = date ? '記録した日：' + date : '';
        $('editor-date').hidden = !date;
        $('delete-zone').hidden = !d;
        $('editor-place-note').hidden = true;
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
        // 「いつまで」「確かめた日」「もうない」を引きつぐ（工事・あぶない 以外にかえたら、いつまでは消す）
        var old = isNew ? null : findRecord(editor.id);
        if (old && typeof old.checkedAt === 'number') point.checkedAt = old.checkedAt;
        if (Fresh.canExpire(point.icon) && editor.untilKind) {
            point.untilKind = editor.untilKind;
            point.until = (!editor.untilTouched && old && old.untilKind === editor.untilKind && typeof old.until === 'number')
                ? old.until : Fresh.untilFrom(editor.untilKind, Date.now());
        }
        if (old && typeof old.endedAt === 'number' && !editor.untilTouched) point.endedAt = old.endedAt;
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
        if (editor.id === null) return;
        confirmDelete(editor.id);
    }

    function confirmDelete(id) {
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
                    if (!$('editor').hidden) closeEditor();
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

    function locationError(err, forDistance) {
        setFinding(false);
        var tail = forDistance ? '' : '\n地図を指でおして、場所をえらんで記録することもできます。';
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

    // ---------- いまの場所（青い点と距離） ----------
    var meMarker = null;
    var meCircle = null;
    var WATCH_OPTIONS = { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 };

    function drawMe() {
        if (!here.pos) return;
        var ll = [here.pos.lat, here.pos.lng];
        if (!meMarker) {
            var el = document.createElement('div');
            var dot = document.createElement('div');
            dot.className = 'me-dot';
            var label = document.createElement('div');
            label.className = 'me-label';
            label.textContent = 'いまここ';
            el.appendChild(dot);
            el.appendChild(label);
            meMarker = L.marker(ll, {
                icon: L.divIcon({ html: el, className: 'me-wrap', iconSize: [24, 24], iconAnchor: [12, 12] }),
                interactive: false,
                keyboard: false,
                zIndexOffset: -1000 // 記録のしるしの下にして、しるしをおしやすくする
            }).addTo(map);
            // 青い円：場所のずれの大きさ（このくらいずれているかもしれない、の目安）
            meCircle = L.circle(ll, {
                radius: here.pos.acc || 0,
                interactive: false,
                color: '#1d4ed8',
                weight: 1,
                fillColor: '#1d4ed8',
                fillOpacity: 0.1
            }).addTo(map);
        } else {
            meMarker.setLatLng(ll);
            meCircle.setLatLng(ll);
            meCircle.setRadius(here.pos.acc || 0);
        }
    }

    function setHere(pos) {
        here.pos = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            acc: pos.coords.accuracy && pos.coords.accuracy < 2000 ? pos.coords.accuracy : 0,
            time: Date.now()
        };
        here.status = 'on';
        drawMe();
        updateCardDistance();
    }

    function onWatchError(err) {
        if (err && err.code === 1) {
            here.status = 'denied';
            if (here.watchId !== null) navigator.geolocation.clearWatch(here.watchId);
            here.watchId = null;
        } else if (!here.pos) {
            here.status = 'unavailable';
        }
        updateCardDistance();
        // 人がボタンをおしたときだけ、どうすればいいかを出す（勝手に何度も出さない）
        if (here.userAsked && (here.status === 'denied' || here.status === 'unavailable')) {
            here.userAsked = false;
            locationError(err, true);
        }
    }

    function startWatching() {
        if (!navigator.geolocation) {
            here.status = 'unavailable';
            updateCardDistance();
            if (here.userAsked) {
                here.userAsked = false;
                showMessage('いまの場所がわかりません', 'このスマホでは、いまの場所を調べられません。');
            }
            return;
        }
        if (here.watchId !== null) return;
        if (!here.pos) here.status = 'waiting';
        updateCardDistance();
        here.watchId = navigator.geolocation.watchPosition(setHere, onWatchError, WATCH_OPTIONS);
    }

    // 2つの場所の、まっすぐの距離（メートル）
    function distanceMeters(a, b) {
        var R = 6371000;
        var toRad = Math.PI / 180;
        var dLat = (b.lat - a.lat) * toRad;
        var dLng = (b.lng - a.lng) * toRad;
        var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
    }

    function distanceText(m) {
        if (m < 1000) return 'まっすぐで約' + Math.max(10, Math.round(m / 10) * 10) + 'm';
        if (m < 10000) return 'まっすぐで約' + (Math.round(m / 100) / 10) + 'km';
        return 'まっすぐで約' + Math.round(m / 1000) + 'km';
    }

    function distanceTo(d) {
        if (here.status !== 'on' || !here.pos) return null;
        return distanceMeters(here.pos, d);
    }

    function updateCardDistance() {
        var d = selectedId !== null ? findRecord(selectedId) : null;
        var text = $('card-distance');
        var btn = $('card-location-on');
        if (!d) return;
        var m = distanceTo(d);
        if (m !== null) {
            text.textContent = distanceText(m);
            btn.hidden = true;
        } else if (here.status === 'waiting') {
            text.textContent = 'いまの場所をさがしています…';
            btn.hidden = true;
        } else {
            text.textContent = '';
            btn.hidden = false;
        }
    }

    // はじめての時だけ、何のために位置情報を使うかを先に説明する
    function explainLocationThen(next) {
        if (Store.wasLocationExplained()) {
            next();
            return;
        }
        showDialog('位置情報を使います',
            'いまいる場所を記録したり、地図に青い点で出したり、記録した場所までの距離を出したりするために、スマホの位置情報を使います。\nこのあと出るたずねる画面で「許可」をおしてください。\n場所は、このスマホの中だけに保存されます。', [
                { label: 'やめる', kind: 'secondary' },
                {
                    label: 'つづける', kind: 'primary', onClick: function () {
                        Store.setLocationExplained();
                        next();
                    }
                }
            ]);
    }

    function recordAt(latlng) {
        hideCard();
        map.setView([latlng.lat, latlng.lng], 18, { animate: false });
        openEditorNew(latlng, 'いまの場所を記録する');
    }

    function findCurrentPlace() {
        if (!navigator.geolocation) {
            showMessage('いまの場所がわかりません', 'このスマホでは、いまの場所を調べられません。\n地図を指でおして、場所をえらんで記録してください。');
            return;
        }
        // 30秒以内にわかった場所があれば、それを使う（待たせない）
        if (here.status === 'on' && here.pos && Date.now() - here.pos.time < 30000) {
            recordAt(here.pos);
            return;
        }
        setFinding(true);
        navigator.geolocation.getCurrentPosition(function (pos) {
            setFinding(false);
            setHere(pos);
            startWatching();
            recordAt(here.pos);
        }, function (err) {
            if (err && err.code === 1) onWatchError(err);
            locationError(err);
        }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
    }

    recordButton.addEventListener('click', function () {
        explainLocationThen(findCurrentPlace);
    });

    // 前に許可してもらっているときは、開いたときから青い点を出す（たずねる画面は出さない）
    (function startIfAllowed() {
        if (!navigator.geolocation) return;
        if (navigator.permissions && navigator.permissions.query) {
            navigator.permissions.query({ name: 'geolocation' }).then(function (p) {
                if (p.state === 'granted') startWatching();
                p.onchange = function () { if (p.state === 'granted') startWatching(); };
            }, function () { /* 調べられないときは、ボタンがおされるまで待つ */ });
        }
    })();

    // ---------- いまの場所へ（地図をもどす） ----------
    var locateBtn = $('locate-me');

    function showHereOnMap() {
        map.setView([here.pos.lat, here.pos.lng], Math.max(map.getZoom(), 17), { animate: false });
    }

    function setLocating(on) {
        locateBtn.disabled = on;
        $('locate-label').innerHTML = on ? 'さがし<br>ています' : 'いまの<br>場所へ';
    }

    locateBtn.addEventListener('click', function () {
        explainLocationThen(function () {
            if (!navigator.geolocation) {
                showMessage('いまの場所がわかりません', 'このスマホでは、いまの場所を調べられません。');
                return;
            }
            if (here.status === 'on' && here.pos) {
                showHereOnMap();
                return;
            }
            setLocating(true);
            navigator.geolocation.getCurrentPosition(function (pos) {
                setLocating(false);
                setHere(pos);
                startWatching();
                showHereOnMap();
            }, function (err) {
                setLocating(false);
                if (err && err.code === 1) onWatchError(err);
                locationError(err, true);
            }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
        });
    });

    // ---------- 位置を直す（地図を動かして、まん中の＋に合わせる） ----------
    var moving = null; // 直している間だけ、もとの画面のようすを覚えておく

    function startMove() {
        if (!editor.latlng) return;
        moving = {
            mainHidden: $('main-panel').hidden,
            cardHidden: $('point-card').hidden
        };
        $('editor').hidden = true;
        $('main-panel').hidden = true;
        $('point-card').hidden = true;
        map.setView([editor.latlng.lat, editor.latlng.lng], Math.max(map.getZoom(), 18), { animate: false });
        $('move-cross').hidden = false;
        $('move-panel').hidden = false;
        $('move-ok').focus();
    }

    function endMove(apply) {
        if (!moving) return;
        var c = map.getCenter();
        var note = $('editor-place-note');
        if (apply) {
            var latlng = { lat: Math.round(c.lat * 1e7) / 1e7, lng: Math.round(c.lng * 1e7) / 1e7 };
            if (editor.id !== null) {
                // もう保存してある記録は、その場で場所だけ直して保存する
                var d = findRecord(editor.id);
                var old = d ? { lat: d.lat, lng: d.lng } : null;
                if (d) { d.lat = latlng.lat; d.lng = latlng.lng; }
                if (d && !Store.saveRecords(records)) {
                    d.lat = old.lat; d.lng = old.lng;
                    showMessage('場所を直せませんでした', 'スマホの中の保存場所がいっぱいかもしれません。もう一度ためしてください。');
                    apply = false;
                } else {
                    editor.latlng = latlng;
                    drawMarkers();
                    note.textContent = '場所を動かして、保存しました。';
                }
            } else {
                editor.latlng = latlng;
                note.textContent = '場所を合わせました。「保存する」をおすと記録されます。';
            }
            note.hidden = !apply;
        }
        $('move-cross').hidden = true;
        $('move-panel').hidden = true;
        $('main-panel').hidden = moving.mainHidden;
        $('point-card').hidden = moving.cardHidden;
        moving = null;
        $('editor').hidden = false;
        $('move-start').focus();
        if (apply) {
            updateCardDistance();
            showToast(editor.id !== null ? '場所を動かしました' : '場所を合わせました');
        }
    }

    $('move-start').addEventListener('click', startMove);
    $('move-ok').addEventListener('click', function () { endMove(true); });
    $('move-cancel').addEventListener('click', function () { endMove(false); });

    // ---------- 道案内（ほかの地図アプリにまかせる） ----------
    function isIPhone() {
        var ua = navigator.userAgent || '';
        return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    }

    function openOutside(url) {
        var w = window.open(url, '_blank');
        if (w) {
            try { w.opener = null; } catch (e) { /* 何もしない */ }
        } else {
            location.href = url; // 新しい画面が開けないときは、この画面で開く
        }
    }

    // 行き方：Googleマップの travelmode と、Appleマップの行き方
    // （Appleマップの自転車は新しい形のリンクでしか指定できないので、そこだけ形がちがう）
    var TRAVEL_KEY = 'genba_travel_mode';
    var TRAVEL_MODES = [
        { key: 'walking', label: '🚶 歩き', apple: 'w' },
        { key: 'bicycling', label: '🚲 自転車', apple: 'cycling' },
        { key: 'driving', label: '🚗 車', apple: 'd' },
        { key: 'transit', label: '🚃 電車・バス', apple: 'r' }
    ];

    function lastTravelMode() {
        var k = null;
        try { k = localStorage.getItem(TRAVEL_KEY); } catch (e) { /* 覚えられないときは、目立たせないだけ */ }
        return TRAVEL_MODES.some(function (m) { return m.key === k; }) ? k : null;
    }

    function routeUrls(d, mode) {
        var dest = d.lat.toFixed(6) + ',' + d.lng.toFixed(6);
        var google = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(dest) + '&travelmode=' + mode.key;
        var apple = mode.apple === 'cycling'
            ? 'https://maps.apple.com/directions?destination=' + encodeURIComponent(dest) + '&mode=cycling'
            : 'https://maps.apple.com/?daddr=' + encodeURIComponent(dest) + '&dirflg=' + mode.apple;
        return { google: google, apple: apple };
    }

    function openRouteWith(d, mode) {
        try { localStorage.setItem(TRAVEL_KEY, mode.key); } catch (e) { /* 覚えられなくても道案内はできる */ }
        var u = routeUrls(d, mode);
        if (!isIPhone()) {
            openOutside(u.google);
            return;
        }
        showDialog('どの地図で道案内をしますか？', mode.label.replace(/^\S+\s/, '') + 'の道案内を、べつの地図アプリで開きます。', [
            { label: 'Googleマップ', kind: 'primary', onClick: function () { openOutside(u.google); } },
            { label: 'Appleマップ', kind: 'primary', onClick: function () { openOutside(u.apple); } },
            { label: 'やめる', kind: 'secondary' }
        ]);
    }

    // 「この場所へ行く」：まず行き方をえらぶ。前にえらんだ行き方を目立たせる
    function openRoute(d) {
        var last = lastTravelMode();
        var buttons = TRAVEL_MODES.map(function (m) {
            return {
                label: m.label + (m.key === last ? '（前と同じ）' : ''),
                kind: m.key === last ? 'primary' : 'secondary',
                onClick: function () { openRouteWith(d, m); }
            };
        });
        buttons.push({ label: 'やめる', kind: 'secondary' });
        showDialog('どうやって行きますか？',
            'えらんだ行き方で、地図アプリの道案内を開きます。\n電車・バスの乗りかえや時刻は、地図アプリで見られます。', buttons);
        // 前にえらんだ行き方に合わせておく
        var i = TRAVEL_MODES.map(function (m) { return m.key; }).indexOf(last);
        if (i !== -1) $('dialog-buttons').children[i].focus();
    }

    // ---------- 記録の一覧・さがす ----------
    function matches(d, q) {
        if (!q) return true;
        var hay = [d.text == null ? '' : String(d.text), d.icon || '', iconName(d.icon)].join(' ').toLowerCase();
        return hay.indexOf(q) !== -1;
    }

    function renderList() {
        var q = $('search-input').value.trim().toLowerCase();
        var all = usableRecords();
        // ★お気に入りを上に。そのあとは、いまの場所から近い順（わからないときは新しい順）
        var useDistance = here.status === 'on' && !!here.pos;
        var items = all.map(function (d, i) { return { d: d, i: i, m: useDistance ? distanceMeters(here.pos, d) : 0 }; })
            .filter(function (x) { return matches(x.d, q); })
            .sort(function (a, b) {
                if (!!a.d.isFav !== !!b.d.isFav) return a.d.isFav ? -1 : 1;
                if (useDistance && a.m !== b.m) return a.m - b.m;
                return b.i - a.i;
            });
        $('list-order').textContent = useDistance
            ? '★お気に入りが上。そのあとは、いまの場所から近い順です。'
            : '★お気に入りが上。そのあとは、新しい順です。位置情報をオンにすると、近い順になります。';
        $('list-order').hidden = all.length === 0;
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
            e2.textContent = '「' + $('search-input').value.trim() + '」の記録は見つかりませんでした。\nちがう言葉でさがしてください。\n記録にない場所は、上の「住所・駅名で地図をさがす」でさがせます。';
            e2.style.whiteSpace = 'pre-line';
            ul.appendChild(e2);
            return;
        }
        $('list-count').textContent = q ? items.length + '件 見つかりました' : '全部で ' + items.length + '件';

        items.forEach(function (x) {
            var d = x.d;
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
            var parts = [];
            if (d.isFav) parts.push('★ お気に入り');
            parts.push(iconName(d.icon));
            var st = Fresh.status(d);
            if (st !== 'ok') parts.unshift(st === 'stale' ? '⏰ 終わったかも？' : '✖ もうない');
            var c = Fresh.createdAt(d);
            if (c !== null) parts.push(Fresh.ago(c) + 'に記録');
            sub.textContent = parts.join('　');
            tx.appendChild(memo);
            if (useDistance) {
                var dist = document.createElement('span');
                dist.className = 'list-item-distance';
                dist.textContent = distanceText(x.m);
                tx.appendChild(dist);
            }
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

    function openList() {
        renderList();
        renderBackupInfo();
        renderInstall();
        openSheet($('list-sheet'));
    }
    $('open-list').addEventListener('click', openList);
    $('list-close').addEventListener('click', function () { closeSheet($('list-sheet')); });
    $('search-input').addEventListener('input', renderList);

    // ---------- 住所・駅名で地図をさがす（国土地理院の住所検索を「ためし」に使う） ----------
    // 問い合わせるのは「さがす」をおしたときだけ。止まっていても、記録やほかの機能はそのまま使える
    var Address = window.GenbaAddress;
    var ADDRESS_DOWN = '今は住所でさがせません。地図を動かして、場所をおして記録できます。';
    var found = { item: null, marker: null };

    function addressNotFound(q) {
        return '「' + q + '」の場所は見つかりませんでした。\nちがう言葉でさがすか、地図を動かして、場所をおして記録できます。';
    }

    function openPlace(text) {
        $('place-input').value = text || '';
        $('place-status').textContent = '';
        $('place-items').textContent = '';
        renderHistory();
        openSheet($('place-sheet'));
        $('place-input').focus();
    }

    // ---------- 最近さがした住所（さがす欄が空のときだけ出す） ----------
    var History = Address.history;

    function renderHistory() {
        var box = $('place-history');
        var ul = $('place-history-items');
        var list = History.list();
        $('history-on').checked = History.isOn();
        ul.textContent = '';
        box.hidden = $('place-input').value.trim() !== '' || list.length === 0;
        list.forEach(function (it, i) {
            var li = document.createElement('li');
            li.className = 'history-item';
            var show = document.createElement('button');
            show.type = 'button';
            show.className = 'list-item';
            var ic = document.createElement('span');
            ic.className = 'list-item-icon';
            ic.setAttribute('aria-hidden', 'true');
            ic.textContent = '🕘';
            var tx = document.createElement('span');
            tx.className = 'list-item-text';
            var t = document.createElement('span');
            t.className = 'list-item-memo';
            t.textContent = it.title;
            tx.appendChild(t);
            var go = document.createElement('span');
            go.className = 'list-item-go';
            go.textContent = '地図で見る';
            show.appendChild(ic);
            show.appendChild(tx);
            show.appendChild(go);
            show.addEventListener('click', function () { showFound(it); });
            var row = document.createElement('div');
            row.className = 'button-row';
            var fav = document.createElement('button');
            fav.type = 'button';
            fav.className = 'button button-secondary';
            fav.textContent = '★ 記録する';
            fav.setAttribute('aria-label', it.title + ' を★お気に入りで記録する');
            fav.addEventListener('click', function () { recordFound(it, true); });
            var del = document.createElement('button');
            del.type = 'button';
            del.className = 'button button-secondary';
            del.textContent = '消す';
            del.setAttribute('aria-label', it.title + ' を履歴から消す');
            del.addEventListener('click', function () {
                if (!History.remove(i)) { showMessage('消せませんでした', 'もう一度ためしてください。'); return; }
                renderHistory();
                showToast('履歴から消しました');
                $('place-input').focus();
            });
            row.appendChild(fav);
            row.appendChild(del);
            li.appendChild(show);
            li.appendChild(row);
            ul.appendChild(li);
        });
    }

    // さがした場所を記録する（★なら、お気に入りに印をつけた状態で開く。保存は自分でおす）
    function recordFound(it, fav) {
        $('place-sheet').hidden = true;
        $('list-sheet').hidden = true;
        if (!$('found-panel').hidden) hideFound();
        hideCard();
        map.setView([it.lat, it.lng], Math.max(map.getZoom(), 17), { animate: false });
        openEditorNew({ lat: it.lat, lng: it.lng }, 'さがした場所を記録する');
        if (fav) {
            $('fav-check').checked = true;
            editor.snapshot = editorState();
        }
    }

    $('place-input').addEventListener('input', function () {
        // 空にしたら、前の結果をかたづけて履歴を出す（問い合わせはしない）
        if ($('place-input').value.trim() === '') {
            $('place-items').textContent = '';
            $('place-status').textContent = '';
        }
        renderHistory();
    });

    $('history-clear').addEventListener('click', function () {
        showDialog('履歴を全部消しますか？', '最近さがした住所が、全部消えます。\n記録（地図のしるし）は消えません。', [
            { label: 'やめる', kind: 'secondary' },
            {
                label: '全部消す', kind: 'danger', onClick: function () {
                    if (!History.clear()) { showMessage('消せませんでした', 'もう一度ためしてください。'); return; }
                    renderHistory();
                    showToast('履歴を全部消しました');
                }
            }
        ]);
    });

    $('history-on').addEventListener('change', function () {
        var on = $('history-on').checked;
        if (on) {
            History.setOn(true);
            showToast('さがした住所を、履歴に残します');
            return;
        }
        History.setOn(false);
        if (History.list().length === 0) {
            showToast('これからは履歴に残しません');
            return;
        }
        showDialog('今までの履歴も消しますか？', 'これからは、さがした住所を履歴に残しません。\n今までの履歴をどうするか、えらんでください。', [
            { label: '残しておく', kind: 'secondary', onClick: function () { showToast('これからは履歴に残しません'); } },
            {
                label: '消す', kind: 'danger', onClick: function () {
                    History.clear();
                    renderHistory();
                    showToast('今までの履歴を消しました');
                }
            }
        ]);
    });

    function setPlaceBusy(on) {
        var b = $('place-go');
        b.disabled = on;
        b.textContent = on ? 'さがしています…' : '🔍 さがす';
    }

    function runPlaceSearch() {
        var q = $('place-input').value.trim();
        var ul = $('place-items');
        if (!q) {
            $('place-status').textContent = '住所や駅の名前を入れてから、「さがす」をおしてください。';
            $('place-input').focus();
            return;
        }
        if ($('place-go').disabled) return; // さがしている間は、もう一度おしても問い合わせない
        setPlaceBusy(true);
        $('place-status').textContent = 'さがしています…';
        ul.textContent = '';
        Address.search(q).then(function (r) {
            setPlaceBusy(false);
            if (!r.ok) {
                if (r.reason !== 'busy') $('place-status').textContent = ADDRESS_DOWN;
                return;
            }
            if (r.items.length === 0) {
                $('place-status').textContent = addressNotFound(q);
                return;
            }
            $('place-status').textContent = r.items.length + '件 見つかりました。見たい場所をおしてください。';
            r.items.forEach(function (it) {
                var li = document.createElement('li');
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'list-item';
                var ic = document.createElement('span');
                ic.className = 'list-item-icon';
                ic.setAttribute('aria-hidden', 'true');
                ic.textContent = '📍';
                var tx = document.createElement('span');
                tx.className = 'list-item-text';
                var t = document.createElement('span');
                t.className = 'list-item-memo';
                t.textContent = it.title;
                tx.appendChild(t);
                if (here.status === 'on' && here.pos) {
                    var dist = document.createElement('span');
                    dist.className = 'list-item-distance';
                    dist.textContent = distanceText(distanceMeters(here.pos, it));
                    tx.appendChild(dist);
                }
                var go = document.createElement('span');
                go.className = 'list-item-go';
                go.textContent = '地図で見る';
                b.appendChild(ic);
                b.appendChild(tx);
                b.appendChild(go);
                b.addEventListener('click', function () { showFound(it); });
                li.appendChild(b);
                ul.appendChild(li);
            });
        }, function () {
            setPlaceBusy(false);
            $('place-status').textContent = ADDRESS_DOWN;
        });
    }

    // さがした場所を地図に出して、下に「ここを記録する」を出す
    function showFound(it) {
        History.add(it); // 「残さない」のときは何もしない
        $('place-sheet').hidden = true;
        $('list-sheet').hidden = true;
        hideCard();
        clearFound();
        found.item = it;
        found.marker = L.marker([it.lat, it.lng], {
            interactive: false,
            keyboard: false,
            zIndexOffset: 1000,
            icon: L.divIcon({
                className: 'found-pin',
                html: '<span class="found-pin-label">さがした場所</span><span class="found-pin-mark">📍</span>',
                iconSize: [120, 70],
                iconAnchor: [60, 68]
            })
        }).addTo(map);
        $('found-title').textContent = it.title;
        $('found-distance').textContent = here.status === 'on' && here.pos
            ? 'いまの場所から ' + distanceText(distanceMeters(here.pos, it)) : '';
        $('found-distance').hidden = !$('found-distance').textContent;
        $('main-panel').hidden = true;
        $('found-panel').hidden = false;
        map.setView([it.lat, it.lng], 17, { animate: false });
        // 下のまとまりにかくれないように、少し上に見せる
        map.panBy([0, Math.round($('found-panel').offsetHeight / 2)], { animate: false });
        var title = $('found-title');
        title.setAttribute('tabindex', '-1');
        title.focus();
    }

    function clearFound() {
        if (found.marker) map.removeLayer(found.marker);
        found.marker = null;
        found.item = null;
    }

    function hideFound() {
        clearFound();
        $('found-panel').hidden = true;
        $('main-panel').hidden = false;
    }

    $('open-place').addEventListener('click', function () { openPlace($('search-input').value.trim()); });
    $('place-close').addEventListener('click', function () { closeSheet($('place-sheet')); });
    $('place-form').addEventListener('submit', function (e) { e.preventDefault(); runPlaceSearch(); });
    $('found-close').addEventListener('click', hideFound);
    $('found-go').addEventListener('click', function () { if (found.item) openRoute(found.item); });
    $('found-record').addEventListener('click', function () {
        var it = found.item;
        if (!it) return;
        recordFound(it, false);
    });

    // ---------- 場所を仲間に送る ----------
    function shareText(d) {
        var url = 'https://www.google.com/maps/search/?api=1&query=' + d.lat.toFixed(6) + '%2C' + d.lng.toFixed(6);
        var name = ICON_NAMES[d.icon] || '';
        var lines = ['【現場マップ】' + (d.icon || '📍') + (name ? ' ' + name : '')];
        var memo = d.text == null ? '' : String(d.text).trim();
        if (memo) lines.push('メモ：' + memo);
        lines.push('地図：' + url);
        return lines.join('\n'); // 写真は送らない
    }

    function copiedToast() {
        showToast('コピーしました。LINEやメールにはりつけて送れます。');
    }

    function copyByOldWay(text) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        document.body.appendChild(ta);
        ta.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(ta);
        return ok;
    }

    function copyText(text) {
        function fallback() {
            if (copyByOldWay(text)) { copiedToast(); return; }
            showMessage('送る文をコピーできませんでした', '次の文を、LINEやメールに書き写して送ってください。\n\n' + text);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(copiedToast, fallback);
        } else {
            fallback();
        }
    }

    function sharePlace(d) {
        var text = shareText(d);
        if (navigator.share) {
            navigator.share({ title: '現場マップの場所', text: text }).catch(function (err) {
                if (err && err.name === 'AbortError') return; // 人がやめたときは何もしない
                copyText(text);
            });
        } else {
            copyText(text);
        }
    }

    // ---------- 記録を守る（書き出す・読み込む） ----------
    var DAY = 24 * 60 * 60 * 1000;
    var REMIND_DAYS = 14;

    function formatDay(t) {
        var d = new Date(t);
        return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
    }

    function backupState() {
        var list = usableRecords();
        if (!list.length) return null;
        var last = Store.getLastExport();
        var ref = last;
        if (!ref) {
            var ids = list.map(function (r) { return Number(r.id); }).filter(function (x) { return x > 1e12 && x < 1e13; });
            ref = ids.length ? Math.min.apply(null, ids) : null;
        }
        if (!ref) return { last: last, days: 0, show: false };
        var days = Math.floor((Date.now() - ref) / DAY);
        return { last: last, days: days, show: days >= REMIND_DAYS };
    }

    function renderBackupInfo() {
        var st = backupState();
        var last = Store.getLastExport();
        $('backup-last').textContent = last ? '最後に書き出した日：' + formatDay(last) : 'まだ書き出したことはありません。';
        if (st && st.show) {
            $('backup-reminder-text').textContent = (st.last
                ? '最後に記録を書き出してから、' + st.days + '日たちました。'
                : '記録をまだ書き出したことがありません。') +
                'スマホがこわれたときや、機種を変えるときにそなえて、書き出しておくと安心です。';
            $('backup-reminder').hidden = false;
        } else {
            $('backup-reminder').hidden = true;
        }
    }

    function exportDone(viaShare, name) {
        Store.setLastExport(Date.now());
        renderBackupInfo();
        showMessage('書き出しました', (viaShare
            ? 'えらんだ場所に、ファイル「' + name + '」が入りました。'
            : 'ファイル「' + name + '」は、スマホの「ダウンロード」（iPhone は「ファイル」アプリ）に入っています。') +
            '\n機種を変えたら、新しいスマホでこの画面の「ファイルから読み込む」をおして、このファイルをえらんでください。');
    }

    function exportRecords() {
        if (!usableRecords().length) {
            showMessage('書き出す記録がありません', '記録をしてから、もう一度おしてください。');
            return;
        }
        var name = Backup.fileName();
        var blob = new Blob([Backup.build(records, icons)], { type: 'application/json' });
        // iPhone は「共有」の画面から「ファイルに保存」をえらぶ形がいちばん確か
        if (isIPhone() && window.File && navigator.canShare) {
            var file = new File([blob], name, { type: 'application/json' });
            if (navigator.canShare({ files: [file] })) {
                navigator.share({ files: [file], title: name }).then(function () {
                    exportDone(true, name);
                }, function (err) {
                    if (err && err.name === 'AbortError') return;
                    download(blob, name);
                });
                return;
            }
        }
        download(blob, name);
    }

    function download(blob, name) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        exportDone(false, name);
    }

    var IMPORT_BAD = '現場マップで書き出したファイル（名前が「genba-map-kiroku-」で始まるもの）をえらんでください。\n今の記録は、そのままです。';

    // 写真の多いファイルでも読み込めるように、先に写真を大きな保存場所へ入れてから保存する
    function applyImport(newRecords, newIcons, doneText) {
        Store.preparePhotos(newRecords).then(function () {
            saveImport(newRecords, newIcons, doneText);
        });
    }

    function saveImport(newRecords, newIcons, doneText) {
        var beforeRecords = records, beforeIcons = icons;
        records = newRecords;
        if (!Store.saveRecords(records)) {
            records = beforeRecords; // 保存できなかったら、もとのまま
            showMessage('読み込めませんでした',
                'スマホの中の保存場所が足りません。\n今の記録は、そのままです。\n写真の多いファイルは、読み込めないことがあります。');
            return;
        }
        icons = newIcons;
        if (!Store.saveIcons(icons)) icons = beforeIcons;
        if (selectedId !== null && !findRecord(selectedId)) hideCard();
        drawMarkers();
        renderList();
        renderBackupInfo();
        showMessage('読み込みました', doneText);
    }

    function importAdd(parsed) {
        var m = Backup.merge(records, parsed.records);
        applyImport(m.records, Backup.mergeIcons(icons, parsed.icons),
            m.added + '件の記録を足しました。' + (m.same ? '\n同じ記録がすでにあった ' + m.same + '件は、二重にしませんでした。' : ''));
    }

    function importReplace(parsed) {
        var now = usableRecords().length;
        showDialog('今の記録と入れかえますか？',
            '今の記録 ' + now + '件は消えて、ファイルの記録 ' + parsed.records.length + '件に入れかわります。\n消えた記録は、もとにもどせません。', [
                { label: 'やめる', kind: 'secondary' },
                {
                    label: '入れかえる', kind: 'danger', onClick: function () {
                        applyImport(Backup.forReplace(parsed.records), Backup.mergeIcons(icons, parsed.icons),
                            parsed.records.length + '件の記録に入れかえました。');
                    }
                }
            ]);
    }

    function onImportText(text) {
        var parsed = Backup.parse(text);
        if (!parsed.ok) {
            if (parsed.reason === 'nothing-usable' || parsed.reason === 'no-records') {
                showMessage('使える記録がありませんでした', 'このファイルには、読み込める記録が入っていませんでした。\n今の記録は、そのままです。');
            } else {
                showMessage('このファイルは読み込めませんでした', IMPORT_BAD);
            }
            return;
        }
        var info = 'ファイルには、' + parsed.records.length + '件の記録があります。' +
            (parsed.skipped ? '\n（こわれていた ' + parsed.skipped + '件は、とばします）' : '');
        var now = usableRecords().length;
        if (now === 0) {
            showDialog('記録を読み込みますか？', info, [
                { label: 'やめる', kind: 'secondary' },
                { label: '読み込む', kind: 'primary', onClick: function () { importAdd(parsed); } }
            ]);
            return;
        }
        showDialog('どのように読み込みますか？', info + '\n今の記録は ' + now + '件です。', [
            { label: '今の記録に足す', kind: 'primary', onClick: function () { importAdd(parsed); } },
            { label: '今の記録と入れかえる', kind: 'secondary', onClick: function () { importReplace(parsed); } },
            { label: 'やめる', kind: 'secondary' }
        ]);
    }

    $('export-btn').addEventListener('click', exportRecords);
    $('backup-reminder-export').addEventListener('click', exportRecords);
    $('import-btn').addEventListener('click', function () { $('import-input').click(); });
    $('import-input').addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        if (f.size > Backup.MAX_FILE_BYTES) {
            showMessage('ファイルが大きすぎます', IMPORT_BAD);
            return;
        }
        var reader = new FileReader();
        reader.onload = function () { onImportText(String(reader.result || '')); };
        reader.onerror = function () { showMessage('このファイルは読み込めませんでした', IMPORT_BAD); };
        reader.readAsText(f);
    });

    // ---------- ホーム画面に置く ----------
    var installPrompt = null;

    function isStandalone() {
        return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    }

    function renderInstall() {
        var text = $('install-text');
        var btn = $('install-btn');
        btn.hidden = true;
        if (isStandalone()) {
            text.textContent = 'このアプリは、ホーム画面に置いてあります。';
        } else if (installPrompt) {
            text.textContent = 'ボタンをおすと、スマホのホーム画面に「現場マップ」を置けます。';
            btn.hidden = false;
        } else if (isIPhone()) {
            text.textContent = 'Safari の下にある「共有」ボタン（四角から上に矢印が出ている絵）をおして、「ホーム画面に追加」をえらんでください。';
        } else {
            text.textContent = 'ブラウザの右上のメニュー（点が3つならんだボタン）をおして、「ホーム画面に追加」をえらんでください。';
        }
    }

    window.addEventListener('beforeinstallprompt', function (e) {
        e.preventDefault(); // 勝手に出さず、ボタンをおしたときだけ出す
        installPrompt = e;
        renderInstall();
    });
    $('install-btn').addEventListener('click', function () {
        if (!installPrompt) return;
        var p = installPrompt;
        installPrompt = null;
        p.prompt();
        if (p.userChoice) p.userChoice.then(renderInstall, renderInstall); else renderInstall();
    });

    // ---------- 電波がなくても開けるようにする（sw.js） ----------
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
        window.addEventListener('load', function () {
            navigator.serviceWorker.register('sw.js').catch(function () { /* 使えなくても、ふつうに動く */ });
        });
    }

    // ---------- キーボードの「Esc」で、いちばん上の画面をとじる ----------
    // ---------- 声で入れる・声で操作する ----------
    // 流れ：聞く → 聞き取った言葉を見せる（直せる） → 人がボタンをおして決める。勝手には動かない
    var Voice = window.GenbaVoice;
    var VOICE_EXPLAINED = 'genba_voice_explained';
    var voice = { mode: null, session: null, focusBefore: null };
    var VOICE_TITLES = { memo: '🎤 声でメモ', search: '🎤 声でさがす', command: '🎤 声で操作' };
    var NOT_FOUND = '見つかりませんでした。もう一度話すか、文字でさがしてください。';

    function voiceExplained() {
        try { return localStorage.getItem(VOICE_EXPLAINED) === '1'; } catch (e) { return false; }
    }

    function voiceButtons(list) {
        var row = $('voice-buttons');
        row.textContent = '';
        list.forEach(function (b) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'button ' + (b.kind === 'primary' ? 'button-primary' : 'button-secondary');
            btn.textContent = b.label;
            if (b.id) btn.id = b.id;
            btn.addEventListener('click', b.onClick);
            row.appendChild(btn);
        });
    }

    function closeVoice() {
        voiceToken++;
        if (voice.session) voice.session.stop();
        voice.session = null;
        $('voice').hidden = true;
        var back = voice.focusBefore;
        voice.mode = null;
        if (back && back.focus && document.body.contains(back)) back.focus();
    }

    // 声が使えないときは、文字で入れる場所へ案内する
    function typeInstead(mode) {
        if (mode === 'memo') {
            $('memo-input').focus();
        } else if (mode === 'search') {
            $('search-input').focus();
        } else {
            openList();
            $('search-input').focus();
        }
    }

    function cannotUseVoice(mode, why) {
        showDialog('声の入力は今は使えません', why + '\n文字で入れてください。', [
            { label: 'とじる', kind: 'secondary' },
            { label: mode === 'command' ? '文字でさがす' : '文字で入れる', kind: 'primary', onClick: function () { typeInstead(mode); } }
        ]);
    }

    function startVoice(mode) {
        if (!Voice.supported()) {
            cannotUseVoice(mode, 'このスマホ（ブラウザ）では、声の入力が使えません。');
            return;
        }
        if (navigator.onLine === false) {
            cannotUseVoice(mode, '電波がないので、声の入力が使えません。');
            return;
        }
        if (voiceExplained()) { listenNow(mode); return; }
        // はじめての時だけ、マイクを何に使うか、声がどこで処理されるかを先に説明する
        showDialog('マイクを使います',
            '話した言葉を文字にするために、スマホのマイクを使います。\n' +
            '声は、文字にするために Google や Apple のコンピューターに送られて処理されることがあります。声の録音は、このアプリには残りません。\n' +
            'このあと出るたずねる画面で「許可」をおしてください。', [
                { label: 'やめる', kind: 'secondary' },
                {
                    label: 'つづける', kind: 'primary', onClick: function () {
                        try { localStorage.setItem(VOICE_EXPLAINED, '1'); } catch (e) { /* 次もまた説明するだけ */ }
                        listenNow(mode);
                    }
                }
            ]);
    }

    function listenNow(mode) {
        if (voice.session) voice.session.stop();
        if ($('voice').hidden) voice.focusBefore = document.activeElement;
        voice.mode = mode;
        $('voice-title').textContent = VOICE_TITLES[mode];
        $('voice-status').hidden = false;
        $('voice-status').textContent = mode === 'command'
            ? '聞いています。話してください。\n「〇〇へ行く」か「ここを記録」と話してください。'
            : '聞いています。話してください。';
        $('voice-heard').hidden = true;
        $('voice-meaning').hidden = true;
        $('voice-choices').hidden = true;
        $('voice-source').hidden = true;
        voiceButtons([{ label: 'やめる', kind: 'secondary', id: 'voice-stop', onClick: closeVoice }]);
        $('voice').hidden = false;
        $('voice-stop').focus();
        voice.session = Voice.listen({
            result: function (text) { voice.session = null; showHeard(text); },
            error: function (code) { voice.session = null; showVoiceError(code); }
        });
    }

    function showVoiceError(code) {
        var mode = voice.mode;
        if (!mode) return;
        var msg;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
            msg = 'マイクを使うことが許可されていません。\nスマホの「設定」でマイクを「許可」にするか、文字で入れてください。';
        } else if (code === 'network') {
            msg = '声の入力は今は使えません。電波が弱いかもしれません。\n文字で入れてください。';
        } else if (code === 'not-supported' || code === 'audio-capture') {
            msg = '声の入力は今は使えません。\n文字で入れてください。';
        } else {
            msg = '声が聞き取れませんでした。\nもう一度話すか、文字で入れてください。';
        }
        $('voice-status').hidden = false;
        $('voice-status').textContent = msg;
        $('voice-heard').hidden = true;
        $('voice-meaning').hidden = true;
        $('voice-choices').hidden = true;
        $('voice-source').hidden = true;
        voiceButtons([
            { label: 'もう一度話す', kind: 'primary', onClick: function () { listenNow(mode); } },
            { label: mode === 'command' ? '文字でさがす' : '文字で入れる', kind: 'secondary', onClick: function () { closeVoice(); typeInstead(mode); } },
            { label: 'とじる', kind: 'secondary', onClick: closeVoice }
        ]);
        $('voice-buttons').firstChild.focus();
    }

    // 聞き取った言葉を見せる。まちがっていたら、ここで直せる
    function showHeard(text) {
        var mode = voice.mode;
        if (!mode) return;
        // 説明は「聞き取った言葉（まちがっていたら、直せます）」の見出しだけにする（同じことを2回書かない）
        $('voice-status').textContent = '';
        $('voice-status').hidden = true;
        $('voice-text').value = text;
        $('voice-heard').hidden = false;
        if (mode === 'command') {
            updateCommand();
        } else {
            voiceButtons([
                { label: mode === 'memo' ? 'メモに入れる' : 'この言葉でさがす', kind: 'primary', id: 'voice-ok', onClick: applyHeard },
                { label: 'もう一度話す', kind: 'secondary', onClick: function () { listenNow(mode); } },
                { label: 'やめる', kind: 'secondary', onClick: closeVoice }
            ]);
        }
        // 文字の欄に合わせると、スマホのキーボードが出てボタンがかくれるので、見出しに合わせる
        var title = $('voice-title');
        title.setAttribute('tabindex', '-1');
        title.focus();
    }

    function applyHeard() {
        var text = $('voice-text').value.trim();
        var mode = voice.mode;
        if (!text) {
            $('voice-status').hidden = false;
            $('voice-status').textContent = '言葉が空です。もう一度話すか、文字で入れてください。';
            return;
        }
        closeVoice();
        if (mode === 'memo') {
            // いま書いてあるメモは消さずに、うしろに足す
            var box = $('memo-input');
            var now = box.value.replace(/\s+$/, '');
            box.value = now ? now + '\n' + text : text;
            box.dispatchEvent(new Event('input'));
            showToast('メモに入れました。「保存する」をおすと残ります');
        } else {
            $('search-input').value = text;
            renderList();
            $('search-input').focus();
        }
    }

    // 自分の記録から、言われた場所をさがす（近い順。位置がわからないときは★と新しい順）
    function findPlaces(place) {
        var q = Voice.normalize(place);
        if (!q) return [];
        var useDistance = here.status === 'on' && !!here.pos;
        return usableRecords().map(function (d, i) {
            return { d: d, i: i, m: useDistance ? distanceMeters(here.pos, d) : null };
        }).filter(function (x) {
            var memo = Voice.normalize(x.d.text);
            var name = Voice.normalize(iconName(x.d.icon));
            return (memo && memo.indexOf(q) !== -1) || (name && (name.indexOf(q) !== -1 || q.indexOf(name) !== -1));
        }).sort(function (a, b) {
            if (useDistance) return a.m - b.m;
            if (!!a.d.isFav !== !!b.d.isFav) return a.d.isFav ? -1 : 1;
            return b.i - a.i;
        });
    }

    var voiceToken = 0;

    function placeChoice(title, sub, onGo, label) {
        var li = document.createElement('li');
        li.className = 'voice-choice';
        var ic = document.createElement('span');
        ic.className = 'voice-choice-icon';
        ic.setAttribute('aria-hidden', 'true');
        ic.textContent = '📍';
        var tx = document.createElement('span');
        tx.className = 'voice-choice-text';
        var t = document.createElement('span');
        t.className = 'voice-choice-memo';
        t.textContent = title;
        tx.appendChild(t);
        if (sub) {
            var s2 = document.createElement('span');
            s2.className = 'voice-choice-sub';
            s2.textContent = sub;
            tx.appendChild(s2);
        }
        var go = document.createElement('button');
        go.type = 'button';
        go.className = 'button button-primary';
        go.textContent = '行く';
        go.setAttribute('aria-label', label);
        go.addEventListener('click', onGo);
        li.appendChild(ic);
        li.appendChild(tx);
        li.appendChild(go);
        return li;
    }

    // 声の「〇〇へ行く」で、記録になかった場所を住所・駅名でさがす
    function voiceAddressSearch(place) {
        var token = ++voiceToken;
        var meaning = $('voice-meaning');
        var btn = $('voice-address');
        if (btn) { btn.disabled = true; btn.textContent = 'さがしています…'; }
        meaning.textContent = '「' + place + '」を住所・駅名でさがしています…';
        var again = { label: 'もう一度話す', kind: 'secondary', onClick: function () { listenNow('command'); } };
        var stop = { label: 'やめる', kind: 'secondary', onClick: closeVoice };
        Address.search(place).then(function (r) {
            if (token !== voiceToken || voice.mode !== 'command') return; // とじた・言葉を直したあとなら使わない
            $('voice-source').hidden = false;
            if (!r.ok) {
                meaning.textContent = ADDRESS_DOWN;
                voiceButtons([again, stop]);
                return;
            }
            if (r.items.length === 0) {
                meaning.textContent = NOT_FOUND;
                voiceButtons([
                    again,
                    { label: '文字でさがす', kind: 'secondary', onClick: function () { closeVoice(); openPlace(place); } },
                    stop
                ]);
                return;
            }
            var useDistance = here.status === 'on' && !!here.pos;
            var items = r.items.slice(0, 5).map(function (it) { return { it: it, m: useDistance ? distanceMeters(here.pos, it) : null }; });
            if (useDistance) items.sort(function (a, b) { return a.m - b.m; });
            meaning.textContent = '住所・駅名で ' + items.length + '件 見つかりました。\n' +
                (useDistance && items.length > 1 ? '近い順にならべました。' : '') + '行きたい場所の「行く」をおしてください。';
            var ul = $('voice-choices');
            ul.textContent = '';
            items.forEach(function (x) {
                ul.appendChild(placeChoice(x.it.title, x.m !== null ? distanceText(x.m) : '', function () {
                    History.add(x.it);
                    closeVoice();
                    openRoute(x.it);
                }, x.it.title + ' へ行く'));
            });
            ul.hidden = false;
            voiceButtons([again, stop]);
        });
    }

    // 声の操作：聞き取った言葉（直したら、直した言葉）から、することを決めて見せる
    function updateCommand() {
        voiceToken++; // 前にたのんだ住所さがしの答えは、もう使わない
        $('voice-source').hidden = true;
        var cmd = Voice.parseCommand($('voice-text').value);
        var meaning = $('voice-meaning');
        var ul = $('voice-choices');
        ul.textContent = '';
        ul.hidden = true;
        meaning.hidden = false;
        var again = { label: 'もう一度話す', kind: 'secondary', onClick: function () { listenNow('command'); } };
        var stop = { label: 'やめる', kind: 'secondary', onClick: closeVoice };

        if (cmd.type === 'record') {
            meaning.textContent = 'いまの場所で、記録の画面を開きます。\n（保存は、あとで自分で「保存する」をおします）';
            voiceButtons([
                {
                    label: '記録の画面を開く', kind: 'primary', id: 'voice-ok', onClick: function () {
                        closeVoice();
                        explainLocationThen(findCurrentPlace);
                    }
                }, again, stop
            ]);
            return;
        }
        if (cmd.type === 'go') {
            var found = findPlaces(cmd.place);
            if (found.length === 0) {
                // 自分の記録にないときは、住所・駅名でさがす（さがすのは、ボタンをおしたときだけ）
                meaning.textContent = '「' + cmd.place + '」の記録はありません。\n住所や駅の名前として、地図でさがせます。';
                voiceButtons([
                    { label: '「' + cmd.place + '」を住所・駅名でさがす', kind: 'primary', id: 'voice-address', onClick: function () { voiceAddressSearch(cmd.place); } },
                    again, stop
                ]);
                $('voice-source').hidden = false;
                return;
            }
            meaning.textContent = found.length === 1
                ? '「' + cmd.place + '」の記録が見つかりました。\n「行く」をおすと、地図アプリで道案内を開きます。'
                : '「' + cmd.place + '」の記録が ' + found.length + '件 見つかりました。\n' +
                  (found[0].m !== null ? '近い順にならべました。' : '') + '行きたい場所の「行く」をおしてください。';
            found.slice(0, 10).forEach(function (x) {
                var li = document.createElement('li');
                li.className = 'voice-choice';
                var ic = document.createElement('span');
                ic.className = 'voice-choice-icon';
                ic.setAttribute('aria-hidden', 'true');
                ic.textContent = x.d.icon || '📍';
                var tx = document.createElement('span');
                tx.className = 'voice-choice-text';
                var memo = document.createElement('span');
                memo.className = 'voice-choice-memo';
                memo.textContent = memoOf(x.d);
                var sub = document.createElement('span');
                sub.className = 'voice-choice-sub';
                sub.textContent = (x.d.isFav ? '★ ' : '') + iconName(x.d.icon) + (x.m !== null ? '　' + distanceText(x.m) : '');
                tx.appendChild(memo);
                tx.appendChild(sub);
                var go = document.createElement('button');
                go.type = 'button';
                go.className = 'button button-primary';
                go.textContent = '行く';
                go.setAttribute('aria-label', memoOf(x.d) + ' へ行く');
                go.addEventListener('click', function () { closeVoice(); openRoute(x.d); });
                li.appendChild(ic);
                li.appendChild(tx);
                li.appendChild(go);
                ul.appendChild(li);
            });
            ul.hidden = false;
            voiceButtons([again, stop]);
            return;
        }
        meaning.textContent = 'わかりませんでした。\n「〇〇へ行く」か「ここを記録」と話してください。';
        voiceButtons([Object.assign({}, again, { kind: 'primary' }), stop]);
    }

    $('voice-text').addEventListener('input', function () {
        if (voice.mode === 'command') updateCommand();
    });
    $('voice-memo').addEventListener('click', function () { startVoice('memo'); });
    $('voice-search').addEventListener('click', function () { startVoice('search'); });
    $('voice-command').addEventListener('click', function () { startVoice('command'); });

    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        if (!$('dialog').hidden) return; // 確認の画面は、ボタンでえらんでもらう
        if (!$('voice').hidden) { closeVoice(); return; }
        if (moving) { endMove(false); return; }
        if (!$('editor').hidden) { cancelEditor(); return; }
        if (!$('place-sheet').hidden) { closeSheet($('place-sheet')); return; }
        if (!$('list-sheet').hidden) { closeSheet($('list-sheet')); return; }
        if (!$('found-panel').hidden) { hideFound(); return; }
        if (!$('point-card').hidden) hideCard();
    });

    // ---------- 電波 ----------
    function updateOnline() {
        var banner = $('offline-banner');
        banner.hidden = navigator.onLine !== false;
        // お知らせの高さの分だけ、地図の上の文字やボタンを下げる（重ならないように）
        var h = 0;
        if (!banner.hidden) {
            var safeTop = parseFloat(getComputedStyle(banner).paddingTop) - 12; // スマホの上のはしの分は、べつに足すので引く
            h = banner.offsetHeight - (safeTop > 0 ? safeTop : 0);
        }
        document.documentElement.style.setProperty('--banner-h', h + 'px');
        fitPanels();
    }

    // 下のカードが高くなっても、右の「＋」「−」「いまの場所へ」にかぶらないようにする
    // （小さいスマホでは、カードの中を指で動かして見る）
    function fitPanels() {
        var col = document.querySelector('.zoom-buttons');
        if (!col) return;
        var max = Math.max(260, Math.floor(window.innerHeight - col.getBoundingClientRect().bottom - 12));
        document.documentElement.style.setProperty('--panel-max', max + 'px');
    }
    window.addEventListener('resize', updateOnline);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    updateOnline();

    // ---------- はじめ ----------
    drawMarkers();
    // 写真は大きな保存場所（IndexedDB）から少しおくれて届くので、届いたら地図とカードに出しなおす
    // （一覧は、開いているあいだに並びが動かないように、次に開いたときに出る）
    Store.onPhotosReady(function (changed) {
        if (!changed) return;
        drawMarkers();
        if (selectedId !== null && !$('point-card').hidden) showCard(selectedId);
    });
    // テストのときだけ（アドレスに ?test=1 があるとき）、地図のようすを外から読めるようにする
    if (/[?&]test=1/.test(location.search)) {
        window.__genba = {
            center: function () { var c = map.getCenter(); return { lat: c.lat, lng: c.lng, zoom: map.getZoom() }; },
            editor: function () { return { id: editor.id, lat: editor.latlng && editor.latlng.lat, lng: editor.latlng && editor.latlng.lng }; }
        };
    }

    if (!loaded.ok) {
        showMessage('記録の読みこみで問題がありました',
            '前の記録の一部が読みこめませんでした。\nもとのデータは消さずに、べつに残してあります。\nこのまま使っても大丈夫です。');
    }
})();
