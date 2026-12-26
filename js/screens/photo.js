/* =========================================================
   現場マップ：写真
   - js/app.js から分けたもの。画面の動きは今までと同じ。
   - app.js の中の名前は、app.〇〇 で使う（app.js が用意する）。
   ========================================================= */
(function () {
    'use strict';
    window.GenbaScreens = window.GenbaScreens || {};
    window.GenbaScreens.photo = function (app) {
        // ---------- 写真 ----------
        function updatePreview() {
            var p = app.$('media-preview');
            p.textContent = '';
            if (app.editor.media) {
                var el;
                if (app.editor.mediaType === 'video') {
                    el = document.createElement('video');
                    el.controls = true;   // 前に保存した動画は、見られるようにしておく
                } else {
                    el = document.createElement('img');
                    el.alt = 'えらんだ写真';
                }
                el.src = app.editor.media;
                p.appendChild(el);
                p.hidden = false;
                app.$('photo-remove').hidden = false;
                app.$('photo-pick-label').textContent = '写真をかえる';
            } else {
                p.hidden = true;
                app.$('photo-remove').hidden = true;
                app.$('photo-pick-label').textContent = '写真をとる・えらぶ';
            }
        }

        // 写真をそのまま保存すると、すぐにスマホの中の保存場所がいっぱいになるので、小さくしてから保存する
        function shrinkPhoto(file) {
            return new Promise(function (resolve, reject) {
                var url = URL.createObjectURL(file);
                var img = new Image();
                img.onload = function () {
                    var w = img.naturalWidth, h = img.naturalHeight;
                    var scale = Math.min(1, app.PHOTO_MAX_SIZE / Math.max(w, h));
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

        app.$('photo-pick').addEventListener('click', function () { app.$('file-input').click(); });
        app.$('photo-remove').addEventListener('click', function () {
            app.editor.media = null;
            app.editor.mediaType = null;
            updatePreview();
        });
        app.$('file-input').addEventListener('change', function (e) {
            var f = e.target.files && e.target.files[0];
            e.target.value = '';
            if (!f) return;
            if (!/^image\//.test(f.type)) {
                app.showMessage('写真ではありません', '写真をえらんでください。動画は使えません。');
                return;
            }
            shrinkPhoto(f).then(function (dataUrl) {
                app.editor.media = dataUrl;
                app.editor.mediaType = 'image';
                updatePreview();
            }, function () {
                app.showMessage('この写真は使えませんでした', 'ちがう写真をえらぶか、もう一度とってください。');
            });
        });


        return { updatePreview: updatePreview };
    };
})();
