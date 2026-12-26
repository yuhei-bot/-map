/* =========================================================
   現場マップ：記録を守る（書き出す・読み込む）
   - js/app.js から分けたもの。画面の動きは今までと同じ。
   - app.js の中の名前は、app.〇〇 で使う（app.js が用意する）。
   ========================================================= */
(function () {
    'use strict';
    window.GenbaScreens = window.GenbaScreens || {};
    window.GenbaScreens.backup = function (app) {
        // ---------- 記録を守る（書き出す・読み込む） ----------
        var DAY = 24 * 60 * 60 * 1000;
        var REMIND_DAYS = 14;

        function formatDay(t) {
            var d = new Date(t);
            return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
        }

        function backupState() {
            var list = app.usableRecords();
            if (!list.length) return null;
            var last = app.Store.getLastExport();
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
            var last = app.Store.getLastExport();
            app.$('backup-last').textContent = last ? '最後に書き出した日：' + formatDay(last) : 'まだ書き出したことはありません。';
            if (st && st.show) {
                app.$('backup-reminder-text').textContent = (st.last
                    ? '最後に記録を書き出してから、' + st.days + '日たちました。'
                    : '記録をまだ書き出したことがありません。') +
                    'スマホがこわれたときや、機種を変えるときにそなえて、書き出しておくと安心です。';
                app.$('backup-reminder').hidden = false;
            } else {
                app.$('backup-reminder').hidden = true;
            }
        }

        function exportDone(viaShare, name) {
            app.Store.setLastExport(Date.now());
            renderBackupInfo();
            app.showMessage('書き出しました', (viaShare
                ? 'えらんだ場所に、ファイル「' + name + '」が入りました。'
                : 'ファイル「' + name + '」は、スマホの「ダウンロード」（iPhone は「ファイル」アプリ）に入っています。') +
                '\n機種を変えたら、新しいスマホでこの画面の「ファイルから読み込む」をおして、このファイルをえらんでください。');
        }

        function exportRecords() {
            if (!app.usableRecords().length) {
                app.showMessage('書き出す記録がありません', '記録をしてから、もう一度おしてください。');
                return;
            }
            var name = app.Backup.fileName();
            var blob = new Blob([app.Backup.build(app.records, app.icons)], { type: 'application/json' });
            // iPhone は「共有」の画面から「ファイルに保存」をえらぶ形がいちばん確か
            if (app.isIPhone() && window.File && navigator.canShare) {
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
            app.Store.preparePhotos(newRecords).then(function () {
                saveImport(newRecords, newIcons, doneText);
            });
        }

        function saveImport(newRecords, newIcons, doneText) {
            var beforeRecords = app.records, beforeIcons = app.icons;
            app.records = newRecords;
            if (!app.Store.saveRecords(app.records)) {
                app.records = beforeRecords; // 保存できなかったら、もとのまま
                app.showMessage('読み込めませんでした',
                    'スマホの中の保存場所が足りません。\n今の記録は、そのままです。\n写真の多いファイルは、読み込めないことがあります。');
                return;
            }
            app.icons = newIcons;
            if (!app.Store.saveIcons(app.icons)) app.icons = beforeIcons;
            if (app.selectedId !== null && !app.findRecord(app.selectedId)) app.hideCard();
            app.drawMarkers();
            app.renderList();
            renderBackupInfo();
            app.showMessage('読み込みました', doneText);
        }

        function importAdd(parsed) {
            var m = app.Backup.merge(app.records, parsed.records);
            applyImport(m.records, app.Backup.mergeIcons(app.icons, parsed.icons),
                m.added + '件の記録を足しました。' + (m.same ? '\n同じ記録がすでにあった ' + m.same + '件は、二重にしませんでした。' : ''));
        }

        function importReplace(parsed) {
            var now = app.usableRecords().length;
            app.showDialog('今の記録と入れかえますか？',
                '今の記録 ' + now + '件は消えて、ファイルの記録 ' + parsed.records.length + '件に入れかわります。\n消えた記録は、もとにもどせません。', [
                    { label: 'やめる', kind: 'secondary' },
                    {
                        label: '入れかえる', kind: 'danger', onClick: function () {
                            applyImport(app.Backup.forReplace(parsed.records), app.Backup.mergeIcons(app.icons, parsed.icons),
                                parsed.records.length + '件の記録に入れかえました。');
                        }
                    }
                ]);
        }

        function onImportText(text) {
            var parsed = app.Backup.parse(text);
            if (!parsed.ok) {
                if (parsed.reason === 'nothing-usable' || parsed.reason === 'no-records') {
                    app.showMessage('使える記録がありませんでした', 'このファイルには、読み込める記録が入っていませんでした。\n今の記録は、そのままです。');
                } else {
                    app.showMessage('このファイルは読み込めませんでした', IMPORT_BAD);
                }
                return;
            }
            var info = 'ファイルには、' + parsed.records.length + '件の記録があります。' +
                (parsed.skipped ? '\n（こわれていた ' + parsed.skipped + '件は、とばします）' : '');
            var now = app.usableRecords().length;
            if (now === 0) {
                app.showDialog('記録を読み込みますか？', info, [
                    { label: 'やめる', kind: 'secondary' },
                    { label: '読み込む', kind: 'primary', onClick: function () { importAdd(parsed); } }
                ]);
                return;
            }
            app.showDialog('どのように読み込みますか？', info + '\n今の記録は ' + now + '件です。', [
                { label: '今の記録に足す', kind: 'primary', onClick: function () { importAdd(parsed); } },
                { label: '今の記録と入れかえる', kind: 'secondary', onClick: function () { importReplace(parsed); } },
                { label: 'やめる', kind: 'secondary' }
            ]);
        }

        app.$('export-btn').addEventListener('click', exportRecords);
        app.$('backup-reminder-export').addEventListener('click', exportRecords);
        app.$('import-btn').addEventListener('click', function () { app.$('import-input').click(); });
        app.$('import-input').addEventListener('change', function (e) {
            var f = e.target.files && e.target.files[0];
            e.target.value = '';
            if (!f) return;
            if (f.size > app.Backup.MAX_FILE_BYTES) {
                app.showMessage('ファイルが大きすぎます', IMPORT_BAD);
                return;
            }
            var reader = new FileReader();
            reader.onload = function () { onImportText(String(reader.result || '')); };
            reader.onerror = function () { app.showMessage('このファイルは読み込めませんでした', IMPORT_BAD); };
            reader.readAsText(f);
        });

        return { renderBackupInfo: renderBackupInfo };
    };
})();
