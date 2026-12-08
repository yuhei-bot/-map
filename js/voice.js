// 声の入力（話した言葉を文字にする）と、声の操作の聞き分け
// 文字にする仕事は、スマホやブラウザの「声の入力」の仕組みにまかせる。
// （Chrome では Google、iPhone では Apple のサーバーで処理されることがある）
(function () {
    'use strict';

    function Recognition() {
        return window.SpeechRecognition || window.webkitSpeechRecognition || null;
    }

    function supported() {
        return !!Recognition();
    }

    // 1回だけ聞く。h = { result(text), error(code) }  どちらか1つだけが、1回だけよばれる
    // 何も聞こえなかったときは error('no-speech')
    function listen(h) {
        var R = Recognition();
        var done = false;
        function finish(kind, value) {
            if (done) return;
            done = true;
            if (kind === 'result') h.result(value); else h.error(value);
        }
        if (!R) { finish('error', 'not-supported'); return { stop: function () {} }; }
        var rec;
        try {
            rec = new R();
            rec.lang = 'ja-JP';
            rec.continuous = false;
            rec.interimResults = false;
            rec.maxAlternatives = 1;
        } catch (e) {
            finish('error', 'not-supported');
            return { stop: function () {} };
        }
        rec.onresult = function (ev) {
            var text = '';
            for (var i = 0; i < ev.results.length; i++) {
                if (ev.results[i] && ev.results[i][0]) text += ev.results[i][0].transcript;
            }
            text = String(text).trim();
            if (text) finish('result', text); else finish('error', 'no-speech');
        };
        rec.onerror = function (ev) { finish('error', (ev && ev.error) || 'unknown'); };
        rec.onend = function () { finish('error', 'no-speech'); };
        try {
            rec.start();
        } catch (e) {
            finish('error', 'not-supported');
        }
        return {
            // やめるとき：もう結果は知らせない
            stop: function () {
                done = true;
                try { rec.abort(); } catch (e) { /* もう止まっている */ }
            }
        };
    }

    // くらべやすくする：カタカナ→ひらがな、全角英数→半角、空白と記号をとる、小文字にする
    function normalize(s) {
        return String(s == null ? '' : s)
            .replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); })
            .replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
            .replace(/[\s　、。,.．・!！?？「」『』（）()]/g, '')
            .toLowerCase();
    }

    var GO = /^(.+?)(へ|に|まで|の方に|のほうに)?(行く|いく|行き|いき|行きたい|いきたい|行って|いって|行こう|いこう|向かう|むかう|案内|あんない|連れてって|つれてって)(ます|たい|して|してください|ください|下さい|お願い|おねがい)*$/;
    var RECORD = /(ここ|いまの場所|今の場所|いまのばしょ|現在地|この場所|このばしょ)(を|で)?(記録|きろく|保存|ほぞん)/;

    // 声の操作を聞き分ける
    // { type: 'go', place } / { type: 'record' } / { type: 'unknown' }
    function parseCommand(text) {
        var t = String(text == null ? '' : text).replace(/[\s　、。,.．!！?？「」]/g, '');
        if (!t) return { type: 'unknown' };
        if (RECORD.test(t) || /^(記録|きろく)(する|して|して下さい|してください)?$/.test(t)) return { type: 'record' };
        var m = t.match(GO);
        if (m && m[1]) {
            var place = m[1].replace(/(を|は|が)$/, '');
            if (place && !/^(ここ|そこ|あそこ)$/.test(place)) return { type: 'go', place: place };
        }
        return { type: 'unknown' };
    }

    window.GenbaVoice = { supported: supported, listen: listen, normalize: normalize, parseCommand: parseCommand };
})();
