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

    // ---------- 分けたファイル（js/screens/）にわたす名前 ----------
    // 名前は呼ばれたときに読むので、あとで中身が変わっても、いつも今の値がわたる
    var Address, ADDRESS_DOWN, openPlace, History, hideFound, sharePlace, renderBackupInfo, renderInstall, closeVoice;
    var app = {};
    Object.defineProperties(app, {
        $: { get: function () { return $; } },
        ADDRESS_DOWN: { get: function () { return ADDRESS_DOWN; } },
        Address: { get: function () { return Address; } },
        Backup: { get: function () { return Backup; } },
        History: { get: function () { return History; } },
        ICON_NAMES: { get: function () { return ICON_NAMES; } },
        Store: { get: function () { return Store; } },
        closeSheet: { get: function () { return closeSheet; } },
        distanceMeters: { get: function () { return distanceMeters; } },
        distanceText: { get: function () { return distanceText; } },
        drawMarkers: { get: function () { return drawMarkers; } },
        editor: { get: function () { return editor; } },
        editorState: { get: function () { return editorState; } },
        explainLocationThen: { get: function () { return explainLocationThen; } },
        findCurrentPlace: { get: function () { return findCurrentPlace; } },
        findRecord: { get: function () { return findRecord; } },
        here: { get: function () { return here; } },
        hideCard: { get: function () { return hideCard; } },
        iconName: { get: function () { return iconName; } },
        icons: { get: function () { return icons; }, set: function (v) { icons = v; } },
        isIPhone: { get: function () { return isIPhone; } },
        map: { get: function () { return map; } },
        memoOf: { get: function () { return memoOf; } },
        openEditorNew: { get: function () { return openEditorNew; } },
        openList: { get: function () { return openList; } },
        openPlace: { get: function () { return openPlace; } },
        openRoute: { get: function () { return openRoute; } },
        openSheet: { get: function () { return openSheet; } },
        records: { get: function () { return records; }, set: function (v) { records = v; } },
        renderList: { get: function () { return renderList; } },
        selectedId: { get: function () { return selectedId; } },
        showDialog: { get: function () { return showDialog; } },
        showMessage: { get: function () { return showMessage; } },
        showToast: { get: function () { return showToast; } },
        usableRecords: { get: function () { return usableRecords; } }
    });

    // ---------- 住所・駅名でさがす（js/screens/place.js） ----------
    var placeScreen = window.GenbaScreens.place(app);
    Address = placeScreen.Address;
    ADDRESS_DOWN = placeScreen.ADDRESS_DOWN;
    openPlace = placeScreen.openPlace;
    History = placeScreen.History;
    hideFound = placeScreen.hideFound;

    // ---------- 場所を仲間に送る（js/screens/share.js） ----------
    var shareScreen = window.GenbaScreens.share(app);
    sharePlace = shareScreen.sharePlace;

    // ---------- 記録を守る（書き出す・読み込む）（js/screens/backup-screen.js） ----------
    var backupScreen = window.GenbaScreens.backup(app);
    renderBackupInfo = backupScreen.renderBackupInfo;

    // ---------- ホーム画面に置く（js/screens/install.js） ----------
    var installScreen = window.GenbaScreens.install(app);
    renderInstall = installScreen.renderInstall;

    // ---------- 電波がなくても開けるようにする（sw.js） ----------
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
        window.addEventListener('load', function () {
            navigator.serviceWorker.register('sw.js').catch(function () { /* 使えなくても、ふつうに動く */ });
        });
    }

    // ---------- 声で入れる・声で操作する（js/screens/voice-screen.js） ----------
    var voiceScreen = window.GenbaScreens.voice(app);
    closeVoice = voiceScreen.closeVoice;

    // ---------- キーボードの「Esc」で、いちばん上の画面をとじる ----------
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
