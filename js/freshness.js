// 記録の「新しさ」：いつ記録したか・いつまでか・終わったかも？
// 画面にはさわらない（テストしやすいように、計算だけをここに置く）
(function () {
    'use strict';

    var DAY = 24 * 60 * 60 * 1000;
    // 「いつまで？」をえらべるしるし（工事・あぶない）
    var EXPIRING_ICONS = ['🚧', '⚠️', '⚠'];
    var KINDS = {
        week: { days: 7, label: '1週間' },
        month: { days: 30, label: '1か月' }
    };

    function startOfDay(t) {
        var d = new Date(t);
        d.setHours(0, 0, 0, 0);
        return d.getTime();
    }

    // 「今日」「きのう」「3日前」「2か月前」「1年前」
    function ago(t, now) {
        if (typeof t !== 'number' || !isFinite(t)) return '';
        now = now || Date.now();
        var days = Math.round((startOfDay(now) - startOfDay(t)) / DAY);
        if (days <= 0) return '今日';
        if (days === 1) return 'きのう';
        if (days < 30) return days + '日前';
        var months = Math.floor(days / 30);
        if (months < 12) return months + 'か月前';
        return Math.floor(days / 365) + '年前';
    }

    // 記録した時間（記録の番号が、記録した時間からできている）
    function createdAt(d) {
        var id = Number(d && d.id);
        return isFinite(id) && id > 1e12 && id < 1e13 ? id : null;
    }

    // いちばん新しく「ある」と分かった時間（記録した日か、「まだある」をおした日）
    function lastSeen(d) {
        var c = createdAt(d);
        var k = d && typeof d.checkedAt === 'number' && isFinite(d.checkedAt) ? d.checkedAt : null;
        if (c === null) return k;
        if (k === null) return c;
        return Math.max(c, k);
    }

    function canExpire(icon) {
        return EXPIRING_ICONS.indexOf(String(icon || '')) !== -1;
    }

    function untilFrom(kind, base) {
        var k = KINDS[kind];
        return k ? base + k.days * DAY : null;
    }

    // 'ended'：「もうない」と言われた / 'stale'：期限がすぎた（終わったかも？） / 'ok'
    function status(d, now) {
        now = now || Date.now();
        if (!d) return 'ok';
        if (typeof d.endedAt === 'number' && isFinite(d.endedAt)) return 'ended';
        if (typeof d.until === 'number' && isFinite(d.until) && d.until < now) return 'stale';
        return 'ok';
    }

    function dayText(t) {
        var d = new Date(t);
        return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    }

    // 古いファイルから読んだ記録などの、あやしい値をすてる（ほかの中身はそのまま）
    function cleanFields(r) {
        var out = {};
        if (KINDS[r.untilKind] && typeof r.until === 'number' && isFinite(r.until)) {
            out.untilKind = r.untilKind;
            out.until = r.until;
        }
        if (typeof r.checkedAt === 'number' && isFinite(r.checkedAt) && r.checkedAt > 0) out.checkedAt = r.checkedAt;
        if (typeof r.endedAt === 'number' && isFinite(r.endedAt) && r.endedAt > 0) out.endedAt = r.endedAt;
        return out;
    }

    window.GenbaFresh = {
        DAY: DAY, KINDS: KINDS, ago: ago, createdAt: createdAt, lastSeen: lastSeen,
        canExpire: canExpire, untilFrom: untilFrom, status: status, dayText: dayText, cleanFields: cleanFields
    };
})();
