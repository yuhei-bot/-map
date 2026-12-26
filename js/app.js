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

    // ---------- 分けたファイル（js/screens/）にわたす名前 ----------
    // 名前は呼ばれたときに読むので、あとで中身が変わっても、いつも今の値がわたる
    var Address, ADDRESS_DOWN, openPlace, History, hideFound, sharePlace, renderBackupInfo, renderInstall, closeVoice, renderIconSelector, updatePreview, startWatching, distanceMeters, distanceText, updateCardDistance, explainLocationThen, findCurrentPlace, isIPhone, openRoute, renderList, openList;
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
        usableRecords: { get: function () { return usableRecords; } },
        icons: { get: function () { return icons; } },
        renderUntil: { get: function () { return renderUntil; } },
        PHOTO_MAX_SIZE: { get: function () { return PHOTO_MAX_SIZE; } },
        recordButton: { get: function () { return recordButton; } },
        setFinding: { get: function () { return setFinding; } },
        locationError: { get: function () { return locationError; } },
        Fresh: { get: function () { return Fresh; } },
        renderBackupInfo: { get: function () { return renderBackupInfo; } },
        renderInstall: { get: function () { return renderInstall; } },
        showCard: { get: function () { return showCard; } }
    });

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

    // ---------- しるしをえらぶ（js/screens/icon-picker.js） ----------
    var iconPickerScreen = window.GenbaScreens.iconPicker(app);
    renderIconSelector = iconPickerScreen.renderIconSelector;
    // ---------- 写真（js/screens/photo.js） ----------
    var photoScreen = window.GenbaScreens.photo(app);
    updatePreview = photoScreen.updatePreview;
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

    // ---------- いまの場所（青い点と距離）・いまの場所へ（js/screens/here.js） ----------
    var hereScreen = window.GenbaScreens.here(app);
    startWatching = hereScreen.startWatching;
    distanceMeters = hereScreen.distanceMeters;
    distanceText = hereScreen.distanceText;
    updateCardDistance = hereScreen.updateCardDistance;
    explainLocationThen = hereScreen.explainLocationThen;
    findCurrentPlace = hereScreen.findCurrentPlace;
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

    // ---------- 道案内（ほかの地図アプリにまかせる）（js/screens/route.js） ----------
    var routeScreen = window.GenbaScreens.route(app);
    isIPhone = routeScreen.isIPhone;
    openRoute = routeScreen.openRoute;
    // ---------- 記録の一覧・さがす（js/screens/list.js） ----------
    var listScreen = window.GenbaScreens.list(app);
    renderList = listScreen.renderList;
    openList = listScreen.openList;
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
