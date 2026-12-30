const { chromium } = require('playwright');
// 家計簿（kakeibo/）のテスト。3つの視点：はじめて使う人・毎日使う人・わざと変な操作をする人
// 使い方は check-screens.js と同じ。写真は tests/shots/kakeibo-*.png に出る
const fs = require('fs');
const path = require('path');
const URL_ = (process.env.APP_URL || 'http://127.0.0.1:8765/index.html').replace(/index\.html$/, 'kakeibo/index.html');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const { check, measure, newPage, summary } = require('./helpers');

const KEY = 'kakeibo_v1';
const text = (p, s) => p.textContent(s);
const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k) || '{"items":[]}'), KEY);
const shot = (p, n, o) => p.screenshot({ path: `${OUT}/kakeibo-${n}.png`, ...o });
const noSide = async (p, label) => check(`[${label}] 横にはみ出さない`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('main')].every(m => m.scrollWidth <= m.clientWidth)));
async function type(p, n) { for (const c of String(n)) await p.click(`#keypad button:text-is("${c}")`); }
async function record(p, n, cat, kind) {
  await p.click('#add');
  if (kind) await p.click(`[data-kind=${kind}]`);
  await type(p, n);
  await p.click(`#cats button:has-text("${cat}")`);
  await p.click('#save');
  await p.waitForSelector('#home:not([hidden])');
}
const seed = (page, data) => page.addInitScript(([k, d]) => { if (!sessionStorage.seeded) { localStorage.setItem(k, d); sessionStorage.seeded = 1; } }, [KEY, typeof data === 'string' ? data : JSON.stringify(data)]);
const item = (id, date, amount, cat = 'food', o = {}) => ({ id, kind: 'out', amount, cat, date, memo: '', createdAt: 1, updatedAt: 1, ...o });

// PART=1,2 のように書くと、その回だけ動く（分けて同時に動かすとき用）
const part = n => !process.env.PART || process.env.PART.split(',').includes(String(n));

(async () => {
  const browser = await chromium.launch();

  // ===== 1回目：はじめて使う人（390px と、せまい 320px）=====
  if (part(1)) for (const [w, h] of [[390, 844], [390, 664], [320, 568]]) {
    const L = `家計簿1 ${w}x${h}`;
    const { ctx, page, errors } = await newPage(browser, { viewport: { width: w, height: h } });
    await page.goto(URL_);
    check(`[${L}] 何をすればいいか書いてある`, await page.isVisible('#empty'));
    check(`[${L}] 「記録する」が 56px 以上で見えている`, await page.evaluate(() => { const r = document.getElementById('add').getBoundingClientRect(); return r.height >= 56 && r.bottom <= innerHeight; }));
    await measure(page, L + ' 最初'); await noSide(page, L + ' 最初');
    await shot(page, `${w}x${h}-start`);
    await page.click('#open-tip');
    check(`[${L}] ホーム画面への置き方が見える`, await page.locator('#install-tip h2').evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
    await page.click('#settings .back'); await page.waitForSelector('#home:not([hidden])');
    await page.click('#add');
    await measure(page, L + ' 記録'); await noSide(page, L + ' 記録');
    check(`[${L}] 保存ボタンがいつも見える`, await page.evaluate(() => { const r = document.getElementById('save').getBoundingClientRect(); return r.bottom <= innerHeight && r.height >= 56; }));
    await shot(page, `${w}x${h}-entry`);
    if (w === 390) check(`[${L}] スクロールしなくても、種類が2列見える`, await page.evaluate(() => document.querySelectorAll('#cats button')[7].getBoundingClientRect().bottom <= document.querySelector('#entry .foot').getBoundingClientRect().top));
    check(`[${L}] 種類の文字が 16px 以上`, await page.evaluate(() => [...document.querySelectorAll('#cats button')].every(b => parseFloat(getComputedStyle(b).fontSize) >= 16)));
    await page.click('#save');
    check(`[${L}] 何も入れずに保存すると、どうすればいいか出る`, await text(page, '#amount-error') === '金額を入れてください。' && await page.isVisible('#cat-error'));
    await type(page, 580);
    await page.click('#keypad .clear'); await type(page, 300); await page.click('#keypad .plus'); await type(page, 280);
    check(`[${L}] 足し算の式が出て、横にはみ出さない`, await text(page, '#formula') === '300＋280＝' && await page.evaluate(() => { const p = document.querySelector('.amount'), f = document.getElementById('formula'); return p.scrollWidth <= p.clientWidth && f.scrollWidth <= f.clientWidth; }));
    check(`[${L}] 金額が出る`, await text(page, '#amount') === '580円');
    await page.click('#save');
    check(`[${L}] 種類がまだなら保存しない`, (await stored(page)).items.length === 0 && await page.isVisible('#cat-error'));
    await page.click('#cats button:has-text("食べもの")');
    await shot(page, `${w}x${h}-entry2`);
    await page.locator('#memo').scrollIntoViewIfNeeded();
    await measure(page, L + ' 記録の下のほう');
    await page.click('#save');
    await page.waitForSelector('#home:not([hidden])');
    check(`[${L}] 記録できたと分かる`, (await text(page, '#notice')).includes('食べもの 580円 を記録しました'));
    check(`[${L}] 合計に入る`, await text(page, '#spent') === '580円');
    check(`[${L}] 記録したあとは、置き方の案内を出さない`, await page.isHidden('#first-tip'));
    await measure(page, L + ' 記録のあと'); await noSide(page, L + ' 記録のあと');
    await page.click('#open-settings');
    await measure(page, L + ' 設定'); await noSide(page, L + ' 設定');
    await shot(page, `${w}x${h}-settings`, { fullPage: true });
    check(`[${L}] エラーなし`, errors.length === 0, errors.join());
    await ctx.close();
  }

  // ===== 2回目：毎日使う人 =====
  if (part(2)) {
    const { ctx, page, errors } = await newPage(browser, { acceptDownloads: true, hasTouch: false, isMobile: false });
    await page.clock.setFixedTime(new Date(2026, 2, 1, 0, 30)); // 3月1日の夜中0時半（世界の時刻では前の日になる）
    await page.goto(URL_);
    await record(page, 1200, '食べもの');
    await record(page, 800, '日用品');
    await record(page, 200000, '給料', 'in');
    check('[家計簿2] 夜中でも、日にちがずれない', (await stored(page)).items.every(x => x.date === '2026-03-01'));
    check('[家計簿2] 使った・入った・のこりが合う', await text(page, '#spent') === '2,000円' && await text(page, '#income') === '200,000円' && await text(page, '#balance') === '198,000円');
    check('[家計簿2] うちわけは多い順', (await page.locator('#breakdown-list li').allTextContents()).join('|').match(/食べもの1,200円 60%.*日用品800円 40%/));

    await page.click('#open-settings');
    await page.fill('#budget', '３０，０００円');
    await page.click('#save-budget');
    check('[家計簿2] 全角で書いても金額を決められる', (await stored(page)).budget === 30000, await text(page, '#budget-message'));
    await page.click('#settings .back');
    await page.waitForSelector('#home:not([hidden])');
    check('[家計簿2] あと何円か出る', (await text(page, '#budget-text')).startsWith('あと 28,000円 使えます'));
    await shot(page, 'daily', { fullPage: true });

    await page.click('#add');
    await page.click('#yesterday');
    await type(page, 30500);
    await page.click('#cats button:has-text("遊び")');
    await page.fill('#memo', '  =見本の"くつ", 青  ');
    await page.click('#save');
    await page.waitForSelector('#home:not([hidden])');
    check('[家計簿2] きのう（2月28日）の記録をすると、2月が出る', await text(page, '#month-title') === '2026年2月' && await text(page, '#spent') === '30,500円');
    await page.click('#next-month');
    check('[家計簿2] 3月には入っていない・先の月へは行けない', await text(page, '#spent') === '2,000円' && await page.isDisabled('#next-month'));

    await page.click('.item:has-text("日用品")');
    check('[家計簿2] 直す画面に前の中身が入っている', await text(page, '#amount') === '800円' && await page.getAttribute('#cats button:has-text("日用品")', 'aria-pressed') === 'true');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('5');
    check('[家計簿2] キーボードでも打てる', await text(page, '#amount') === '805円');
    await page.click('#save');
    await page.waitForSelector('#home:not([hidden])');
    check('[家計簿2] 直しても増えない', (await stored(page)).items.length === 4 && await text(page, '#spent') === '2,005円');

    await page.click('#open-settings');
    let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
    const backup = path.join(OUT, 'kakeibo-backup.json'); await dl.saveAs(backup);
    check('[家計簿2] 書き出した日が出る', (await text(page, '#last-export')).includes('3月1日'));
    [dl] = await Promise.all([page.waitForEvent('download'), page.click('#csv')]);
    const csvFile = path.join(OUT, 'kakeibo.csv'); await dl.saveAs(csvFile);
    const csv = fs.readFileSync(csvFile, 'utf8');
    check('[家計簿2] 表計算用：文字化け対策・メモが計算式にならない', csv.startsWith('\ufeff日にち') && csv.includes('"\'=見本の""くつ"", 青"'), csv.split('\r\n')[1]);
    await page.click('#settings .back');
    await page.waitForSelector('#home:not([hidden])');

    await page.click('.item:has-text("805円")');
    await page.click('#remove');
    await measure(page, '家計簿2 消す前の確認');
    await shot(page, 'delete');
    await page.click('#dialog-cancel');
    check('[家計簿2] 「消さない」なら残る', (await stored(page)).items.length === 4);
    await page.click('#remove'); await page.click('#dialog-ok');
    await page.waitForSelector('#home:not([hidden])');
    check('[家計簿2] 「消す」で消える', (await stored(page)).items.length === 3 && await text(page, '#spent') === '1,200円');

    // 機種変更：まっさらなスマホで読み込む
    const other = await newPage(browser);
    await other.page.goto(URL_);
    await other.page.click('#open-settings');
    await other.page.setInputFiles('#import', backup);
    await other.page.waitForSelector('#dialog[open]');
    check('[家計簿2] 読み込む前に件数が出る', (await text(other.page, '#dialog-body')).includes('足す記録：4件'));
    await other.page.click('#dialog-ok');
    await other.page.waitForSelector('#dialog-title:text("読み込みました")');
    check('[家計簿2] 記録と決めた金額が、そのまま移る', JSON.stringify((({ budget, items, cats }) => ({ budget, items, cats }))(await stored(other.page))) === JSON.stringify((({ budget, items, cats }) => ({ budget, items, cats }))(JSON.parse(fs.readFileSync(backup, 'utf8')))));
    await other.page.click('#dialog-ok');
    await other.page.setInputFiles('#import', backup);
    await other.page.waitForSelector('#dialog-title:text("新しい記録はありません")');
    check('[家計簿2] 2回読み込んでも、二重にならない', (await stored(other.page)).items.length === 4);
    await other.ctx.close();
    check('[家計簿2] エラーなし', errors.length === 0, errors.join());
    await ctx.close();
  }

  // ===== 3回目：わざと変な操作をする人 =====
  if (part(3)) {
    const { ctx, page, errors } = await newPage(browser);
    await page.goto(URL_);
    await page.click('#add');
    await type(page, 999999999);
    check('[家計簿3] 大きすぎる金額は止めて、わけを出す', await text(page, '#amount') === '99,999,999円' && await page.isVisible('#amount-error'));
    await page.goBack();
    await page.waitForSelector('#dialog[open]');
    check('[家計簿3] 書きかけで「もどる」と、先に聞く', await text(page, '#dialog-title') === '書きかけをやめますか？');
    await page.click('#dialog-cancel');
    check('[家計簿3] つづけると、中身が残っている', await text(page, '#amount') === '99,999,999円' && await page.isVisible('#entry'));
    await page.click('#entry .back'); await page.waitForSelector('#dialog[open]'); await page.click('#dialog-ok');
    await page.waitForSelector('#home:not([hidden])');
    check('[家計簿3] やめると記録されない', (await stored(page)).items.length === 0);

    await page.click('#add'); await type(page, 100); await page.click('#cats button:has-text("その他")');
    await page.fill('#memo', '<img src=x onerror=alert(1)>' + 'あ'.repeat(72));
    await page.evaluate(() => { const b = document.getElementById('save'); b.click(); b.click(); b.click(); });
    await page.waitForSelector('#home:not([hidden])');
    check('[家計簿3] 保存を続けて3回おしても1件', (await stored(page)).items.length === 1);
    check('[家計簿3] メモに命令を書いても、ただの文字', await page.locator('#days img').count() === 0);
    await noSide(page, '家計簿3 長いメモ');

    // 2つの画面で同時に使う
    const page2 = await ctx.newPage(); await page2.goto(URL_);
    await record(page2, 200, '食べもの');
    await record(page, 300, '食べもの');
    check('[家計簿3] 2つの画面で書いても、どちらも残る', (await stored(page)).items.length === 3);
    await page2.close();

    // 保存できないとき
    await page.click('#add'); await type(page, 400); await page.click('#cats button:has-text("食べもの")');
    await page.evaluate(() => { Storage.prototype._s = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error('full'); }; });
    await page.click('#save');
    check('[家計簿3] 保存できないと知らせて、入れた中身は残す', await text(page, '#dialog-title') === '保存できませんでした' && await text(page, '#amount') === '400円' && await page.isVisible('#entry'));
    await page.click('#dialog-ok');
    await page.evaluate(() => { Storage.prototype.setItem = Storage.prototype._s; });
    await page.click('#save'); await page.waitForSelector('#home:not([hidden])');
    check('[家計簿3] そのあと、もう一度おせば保存できる', (await stored(page)).items.length === 4);

    // 変なファイル・変な金額
    await page.click('#open-settings');
    for (const bad of ['これは文章', '{"app":"genba","items":[]}', 'null']) {
      await page.setInputFiles('#import', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(bad) });
      await page.waitForSelector('#dialog-title:text("読み込めませんでした")');
      await page.click('#dialog-ok');
    }
    check('[家計簿3] ちがうファイルでは、何も変わらない', (await stored(page)).items.length === 4);
    for (const bad of ['-500', '0', 'abc', '1.5']) { await page.fill('#budget', bad); await page.click('#save-budget'); }
    check('[家計簿3] 変な金額には決められない', (await stored(page)).budget === null);
    await page.reload();
    check('[家計簿3] 途中で読み直しても、最初の画面から使える', await page.isVisible('#home') && await text(page, '#spent') === '1,000円');

    // 電波がないとき
    await page.evaluate(() => navigator.serviceWorker.ready);
    await ctx.setOffline(true);
    await page.reload();
    await record(page, 50, '食べもの');
    check('[家計簿3] 電波がなくても、開いて記録できる', await text(page, '#spent') === '1,050円');
    await shot(page, 'mean', { fullPage: true });
    check('[家計簿3] エラーなし', errors.length === 0, errors.join());
    await ctx.close();
  }
  // こわれた記録
  if (part(3)) for (const [name, raw, left] of [
    ['全部こわれている', '{"items":[', 0],
    ['一部だけこわれている', JSON.stringify({ version: 1, budget: 100, items: [item('a', '2026-01-05', 10), item('b', '2026-02-31', 10), null] }), 1]
  ]) {
    const { ctx, page, errors } = await newPage(browser);
    await seed(page, raw);
    await page.goto(URL_);
    const kept = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('kakeibo_broken_')).map(k => localStorage[k]));
    check(`[家計簿3] ${name}：元の中身を別に残し、読める分は使える`, kept.length === 1 && kept[0] === raw && (await stored(page)).items.length === left && (await text(page, '#notice')).includes('別に残して'));
    check(`[家計簿3] ${name}：エラーなし`, errors.length === 0, errors.join());
    await ctx.close();
  }

  // ===== 毎月の自動記録・種類・先月とくらべる・書き出しのお知らせ =====
  if (part(5)) {
    const { ctx, page, errors } = await newPage(browser, { acceptDownloads: true });
    const at = async (y, m, d) => { await page.clock.setFixedTime(new Date(y, m - 1, d, 9)); };
    const home = () => page.waitForSelector('#home:not([hidden])');
    await at(2026, 1, 31); await page.goto(URL_);
    await page.click('#add'); await type(page, 60000); await page.click('#cats button:has-text("家賃")');
    await page.check('#monthly'); await page.locator('#monthly-row').scrollIntoViewIfNeeded(); await shot(page, 'monthly');
    check('[家計簿5] 「毎月」の文字が枠からはみ出さない', await page.evaluate(() => { const o = document.getElementById('monthly-row').getBoundingClientRect(), i = document.querySelector('#monthly-row > span').getBoundingClientRect(); return i.top >= o.top + 2 && i.bottom <= o.bottom - 2; })); await page.click('#save'); await home();
    check('[家計簿5] 毎月の記録を始めたと分かる', (await text(page, '#notice')).includes('毎月31日に、自動で記録します'));
    await at(2026, 2, 27); await page.reload();
    check('[家計簿5] 日にちが来るまでは入らない', (await stored(page)).items.length === 1);
    await at(2026, 4, 30); await page.reload();
    const dates = async () => (await stored(page)).items.map(x => x.date).sort().join();
    check('[家計簿5] 開かなかった月の分も入り、31日がない月は最後の日', await dates() === '2026-01-31,2026-02-28,2026-03-31,2026-04-30', await dates());
    check('[家計簿5] 自動で入れたと知らせる', (await text(page, '#notice')).includes('3件'));
    await page.reload();
    check('[家計簿5] もう一度開いても増えない', (await stored(page)).items.length === 4);
    await page.click('.item'); await page.click('#remove'); await page.click('#dialog-ok'); await home(); await page.reload();
    check('[家計簿5] 消した月の分は、もどってこない', (await stored(page)).items.length === 3);

    await page.click('#open-settings');
    let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
    const old = path.join(OUT, 'kakeibo-old.json'); await dl.saveAs(old);
    await page.clock.setFixedTime(new Date(2026, 3, 30, 10)); // やめたのは、書き出したあと
    await page.click('#repeats button'); await measure(page, '家計簿5 自動をやめる確認'); await page.click('#dialog-ok');
    await page.setInputFiles('#import', old); await page.waitForSelector('#dialog[open]'); await page.click('#dialog-ok');
    await at(2026, 6, 30); await page.reload();
    check('[家計簿5] やめたあと古いファイルを読んでも、勝手に始まらない', (await stored(page)).items.length === 3);

    // 種類
    await page.click('#open-settings'); await page.click('#open-cats');
    await measure(page, '家計簿5 種類の一覧'); await noSide(page, '家計簿5 種類の一覧'); await shot(page, 'cats');
    await page.click('[data-add-cat=out]');
    await page.click('#cat-save');
    check('[家計簿5] 名前がないと、どうすればいいか出る', await text(page, '#cat-form-error') === '名前を入れてください。');
    await page.fill('#cat-name', '食べもの'); await page.click('#cat-save');
    check('[家計簿5] 同じ名前は止める', (await text(page, '#cat-form-error')).includes('同じ名前'));
    await page.goBack();
    check('[家計簿5] スマホの「もどる」では、小さい画面だけ閉じる', await page.isHidden('#cat-form') && await page.isVisible('#cats-view'));
    await page.click('[data-add-cat=out]'); await page.fill('#cat-name', 'ペットのごはん代'); await page.click('#cat-icons button:has-text("🐶")');
    await page.evaluate(() => document.getElementById('cat-form').scrollTo(0, 0)); await shot(page, 'cat-form');
    await page.click('#cat-save');
    await page.click('#cat-list-out button:has-text("家賃")'); await page.click('#cat-off');
    await page.click('#cat-list-out button:has-text("遊び")'); await page.fill('#cat-name', 'しゅみ'); await page.click('#cat-save');
    await page.click('#cats-view .back'); await page.waitForSelector('#settings:not([hidden])'); await page.click('#settings .back'); await home();
    await page.click('#add');
    const names = await page.locator('#cats button').allTextContents();
    check('[家計簿5] 足した・変えた・使わない種類が、記録する画面に出る', names.some(n => n.includes('ペットのごはん代')) && names.some(n => n.includes('しゅみ')) && !names.some(n => n.includes('家賃')) && names.at(-1).includes('その他'), names.join());
    await measure(page, '家計簿5 長い名前の種類'); await noSide(page, '家計簿5 長い名前の種類');
    await type(page, 1500); await page.click('#cats button:has-text("ペット")'); await page.click('#save'); await home();
    for (let i = 0; i < 3; i++) await page.click('#prev-month');
    check('[家計簿5] 使わない種類にしても、前の記録の名前は残る', (await text(page, '#breakdown-list')).includes('家賃') && await text(page, '#month-title') === '2026年3月');
    check('[家計簿5] 前の月とくらべる', await text(page, '#compare') === '前の月と同じです');

    // もう一度記録・先月の同じころ
    await at(2026, 7, 10); await page.reload();
    await page.click('#prev-month'); await page.click('.item:has-text("ペット")'); await page.click('#again');
    check('[家計簿5] 同じものは、保存するまで記録しない', (await stored(page)).items.length === 4 && await text(page, '#amount') === '1,500円');
    await page.click('#save'); await home();
    check('[家計簿5] 今日の分として記録される', (await dates()).endsWith('2026-07-10') && (await stored(page)).items.length === 5);
    check('[家計簿5] 先月は「同じ日まで」とくらべる', await text(page, '#compare') === '先月の同じころより 1,500円 多く使っています', await text(page, '#compare'));

    // 書き出しのお知らせ（最後の書き出しは4月30日）
    check('[家計簿5] 30日以上書き出していないと知らせる', (await text(page, '#backup-text')).startsWith('30日以上') && await page.isVisible('#backup-tip'));
    await measure(page, '家計簿5 書き出しのお知らせ'); await shot(page, 'tip');
    await page.click('#backup-later'); await page.reload();
    check('[家計簿5] 「あとで」なら、しばらく出ない', await page.isHidden('#backup-tip'));
    await at(2026, 7, 18); await page.reload();
    check('[家計簿5] 1週間たつと、また出る', await page.isVisible('#backup-tip'));
    await Promise.all([page.waitForEvent('download'), page.click('#backup-now')]);
    await page.waitForSelector('#backup-tip', { state: 'hidden' });
    check('[家計簿5] 書き出すと消える', await page.isHidden('#backup-tip'));
    check('[家計簿5] エラーなし', errors.length === 0, errors.join());
    await ctx.close();
  }

  // ===== カレンダー・足し算・種類ごとの金額 =====
  if (part(6)) {
    const { ctx, page, errors } = await newPage(browser);
    const home = () => page.waitForSelector('#home:not([hidden])');
    await page.clock.setFixedTime(new Date(2026, 7, 20, 9)); // 8月1日は土曜日
    await page.goto(URL_);
    check('[家計簿6] 8月は31ます、1日は土曜の列', await page.locator('#calendar button').count() === 31 && await page.locator('#calendar button').first().evaluate(b => b.style.gridColumnStart) === '7');
    const cell = n => page.locator('#calendar button').nth(n - 1);
    await cell(15).click();
    check('[家計簿6] 記録のない日だと分かる', await text(page, '#day-title') === '8月15日（土）' && await page.isVisible('#day-empty'));
    await page.click('#day-add');
    await page.click('#keypad .plus');
    check('[家計簿6] 金額より先に「足す」をおすと、どうするか出る', (await text(page, '#amount-error')).includes('先に金額'));
    await type(page, 198); await page.click('#keypad .plus'); await page.click('#keypad .plus'); await type(page, 302); await page.click('#keypad .plus');
    check('[家計簿6] 「足す」を2回おしても、式はこわれない', await text(page, '#amount') === '500円' && await text(page, '#formula') === '198＋302＋');
    await page.click('#keypad .back');
    check('[家計簿6] 「1つ消す」で「足す」を取り消せる', await text(page, '#formula') === '198＋302＝');
    await page.click('#keypad .back');
    check('[家計簿6] さらに消すと、うしろの金額だけ変わる', await text(page, '#amount') === '228円');
    await page.click('#keypad .back'); await page.click('#keypad .back'); await page.click('#keypad .back');
    check('[家計簿6] 前の金額まで戻れる', await text(page, '#amount') === '198円' && await text(page, '#formula') === '');
    await page.click('#keypad .plus'); await type(page, 99999999);
    check('[家計簿6] 足した合計も、大きすぎると止める', Number((await text(page, '#amount')).replace(/\D/g, '')) <= 99999999 && await page.isVisible('#amount-error'));
    check('[家計簿6] 入りきらない式は、途中で切らずに言葉で出す', await text(page, '#formula') === '足し算中', await text(page, '#formula'));
    check('[家計簿6] 注意の文が出ても、数字のボタンはずれない', await page.evaluate(() => document.getElementById('keypad').getBoundingClientRect().top < document.getElementById('amount-error').getBoundingClientRect().top));
    await shot(page, 'plus');
    await page.click('#keypad .clear');
    check('[家計簿6] 全部消すと0円', await text(page, '#amount') === '0円');
    await page.keyboard.type('300+200');
    await page.click('#cats button:has-text("食べもの")'); await page.click('#save'); await home();
    const st = (await stored(page)).items;
    check('[家計簿6] えらんだ日に、足した合計で1件入る', st.length === 1 && st[0].date === '2026-08-15' && st[0].amount === 500);
    check('[家計簿6] カレンダーと、えらんだ日の中身に出る', (await cell(15).textContent()) === '15500' && await page.locator('#day-items .item').count() === 1);
    await page.click('#day-items .item');
    check('[家計簿6] その日の中身から直せる', await text(page, '#entry-title') === '記録を直す' && await text(page, '#amount') === '500円');
    await page.click('#keypad .plus'); await page.click('#keypad button:text-is("1")'); await page.click('#keypad button:text-is("000")');
    await page.click('#save'); await home();
    check('[家計簿6] 前の金額に足して直せる', await text(page, '#spent') === '1,500円');

    // 種類ごとの金額
    await page.click('#open-limits');
    await page.click('#cat-list-out button:has-text("食べもの")');
    await page.fill('#cat-budget', 'たくさん'); await page.click('#cat-save');
    check('[家計簿6] 変な金額は止める', (await text(page, '#cat-form-error')).includes('数字だけ'));
    await page.fill('#cat-budget', '２，０００円'); await shot(page, 'cat-form'); await page.click('#cat-save');
    await page.click('#cat-list-out button:has-text("日用品")'); await page.fill('#cat-budget', '3000'); await page.click('#cat-save');
    await page.click('[data-add-cat=in]');
    check('[家計簿6] 入ったお金には、使っていい金額を聞かない', await page.isHidden('#cat-budget-row'));
    await page.click('#cat-cancel');
    await page.click('#cats-view .back'); await home();
    check('[家計簿6] あといくらか出る（使っていない種類も）', (await text(page, '#limit-list')).includes('あと 500円') && (await text(page, '#limit-list')).includes('あと 3,000円'));
    await record(page, 1234567, '食べもの'); await record(page, 250000, '給料', 'in');
    check('[家計簿6] 使いすぎると、言葉でも分かる', (await text(page, '#limit-list')).includes('1,234,067円 使いすぎ'));
    check('[家計簿6] 大きい金額は短く、入った日は「＋」', (await cell(20).textContent()) === '20＋123万', await cell(20).textContent());
    for (const w of [390, 320]) {
      await page.setViewportSize({ width: w, height: 844 });
      await page.locator('#calendar').evaluate(e => e.scrollIntoView());
      await measure(page, `家計簿6 カレンダー ${w}`); await noSide(page, `家計簿6 カレンダー ${w}`);
      await shot(page, `calendar-${w}`);
      await page.locator('#limits').evaluate(e => e.scrollIntoView());
      await measure(page, `家計簿6 種類ごと ${w}`); await shot(page, `limits-${w}`);
    }
    await page.click('#prev-month');
    check('[家計簿6] 前の月では、えらんだ日も「あと」も出さない', await page.isHidden('#day-box') && await page.isHidden('#limits') && await page.locator('#calendar button').count() === 31);
    check('[家計簿6] エラーなし', errors.length === 0, errors.join());
    await ctx.close();
  }

  // ===== レシートを写真で読む（中つぎの場所は、にせものを使う）=====
  if (part(7)) {
    const API = 'https://receipt.example.test';
    const prep = async (o, off) => {
      const r = await newPage(browser, { serviceWorkers: 'block', ...o });
      if (!off) await r.page.route('**/js/receipt.js', async route => { const res = await route.fetch(); route.fulfill({ response: res, body: (await res.text()).replace("var ENDPOINT = ''", `var ENDPOINT = '${API}'`) }); });
      r.api = { sent: [], reply: null, status: 200, wait: 0, down: false };
      await r.page.route(API + '/**', async route => {
        const q = route.request();
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
        if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        if (r.api.down) return route.abort();
        const ok = decodeURIComponent(q.headers()['x-passcode'] || '') === '見本のあいことば-1234';
        if (!ok) return route.fulfill({ status: 401, headers, json: { error: 'passcode' } });
        if (q.url().endsWith('/check')) return route.fulfill({ headers, json: { ok: true } });
        r.api.sent.push(q.postDataJSON());
        const { status, reply, wait } = r.api;
        if (wait) await new Promise(f => setTimeout(f, wait));
        await route.fulfill({ status, headers, json: reply }).catch(() => {});
      });
      await r.page.goto(URL_);
      return r;
    };
    { // 中つぎの場所がまだないあいだは、何も出さない
      const { ctx, page } = await prep({}, true);
      check('[家計簿7] 準備ができるまで「レシート」は出ない', await page.isHidden('#open-receipt'));
      await page.click('#open-settings');
      check('[家計簿7] 設定にも出ない・「どこにも送りません」のまま', await page.isHidden('#receipt-card') && await text(page, '#send-note') === 'どこにも送りません。');
      await ctx.close();
    }
    for (const w of [390, 320]) {
      const L = `家計簿7 ${w}`;
      const { ctx, page, errors, api } = await prep({ viewport: { width: w, height: w === 390 ? 844 : 568 } });
      const big = await page.evaluate(() => { // 見本のレシート（架空のお店）。大きめの写真にして、縮むことも見る
        const c = document.createElement('canvas'); c.width = 3000; c.height = 4000; const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, 3000, 4000); g.fillStyle = '#000'; g.font = '200px sans-serif'; g.fillText('見本スーパー 合計 1,280円', 200, 800);
        return c.toDataURL('image/jpeg').split(',')[1];
      });
      const photo = { name: 'r.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(big, 'base64') };
      const pick = f => page.setInputFiles('#receipt-camera input', f || photo);
      const failed = s => page.waitForFunction(x => document.getElementById('receipt-title').textContent.includes(x), s);
      check(`[${L}] 使うと決めるまで「レシート」は出ない`, await page.isHidden('#open-receipt'));
      await page.click('#open-settings');
      await page.locator('#receipt-card').evaluate(e => e.scrollIntoView());
      check(`[${L}] 外の会社に送ると、はっきり書いてある`, (await text(page, '#receipt-card')).includes('写真は、外の会社のAI'));
      await measure(page, L + ' 設定'); await noSide(page, L + ' 設定'); await shot(page, `receipt-settings-${w}`);
      await page.click('#receipt-start');
      check(`[${L}] 合言葉が空なら、そう言う`, (await text(page, '#receipt-message')).includes('合言葉を入れて'));
      await page.fill('#passcode', 'ちがう'); await page.click('#receipt-start');
      await page.waitForFunction(() => document.getElementById('receipt-message').textContent.includes('ちがいます'));
      check(`[${L}] まちがった合言葉では使えない`, await page.evaluate(() => localStorage.getItem('kakeibo_receipt')) === null);
      await page.fill('#passcode', '見本のあいことば-1234'); await page.click('#receipt-start');
      await page.waitForSelector('#receipt-stop:not([hidden])');
      check(`[${L}] 使うと、「どこにも送りません」を直す`, !(await text(page, '#send-note')).includes('どこにも送りません'));
      await page.click('#settings .back'); await page.waitForSelector('#open-receipt:not([hidden])');
      check(`[${L}] 「記録する」のほうが大きい`, await page.evaluate(() => document.getElementById('add').offsetWidth > document.getElementById('open-receipt').offsetWidth));
      await measure(page, L + ' 最初'); await noSide(page, L + ' 最初'); await shot(page, `receipt-home-${w}`);

      await page.click('#open-receipt');
      await measure(page, L + ' えらぶ'); await shot(page, `receipt-ask-${w}`);
      check(`[${L}] カメラでも、とってある写真でも使える`, await page.getAttribute('#receipt-camera input', 'capture') === 'environment' && await page.getAttribute('#receipt-album input', 'capture') === null);
      const date = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return Store.dateText(d); });
      api.reply = { total: 1280, date, store: '見本スーパー', category: '食べもの' }; api.wait = 600;
      await pick();
      await failed('読んでいます'); await shot(page, `receipt-wait-${w}`);
      check(`[${L}] 待っているあいだも、やめられる・自分で入れられる`, await page.isVisible('#receipt-cancel') && await page.isVisible('#receipt-by-hand') && await page.isHidden('#receipt-camera'));
      await page.waitForSelector('#entry:not([hidden])'); api.wait = 0;
      check(`[${L}] 金額・お店・日にち・種類が入る`, await text(page, '#amount') === '1,280円' && await page.inputValue('#memo') === '見本スーパー' && await page.inputValue('#date') === date && (await text(page, '#cats [aria-pressed=true]')).includes('食べもの'));
      check(`[${L}] 見て確かめるように言う・まだ保存しない`, (await text(page, '#receipt-note')).includes('同じか見てください') && (await stored(page)).items.length === 0);
      await measure(page, L + ' 読んだあと'); await noSide(page, L + ' 読んだあと'); await shot(page, `receipt-done-${w}`);
      const size = await page.evaluate(async b => { const i = new Image(); i.src = 'data:image/jpeg;base64,' + b; await i.decode(); return [i.width, i.height]; }, api.sent[0].image);
      check(`[${L}] 写真は縮めて送る`, size.join() === '1500,2000', size.join());
      check(`[${L}] 送るのは写真と種類の名前だけ`, Object.keys(api.sent[0]).sort().join() === 'categories,image' && api.sent[0].categories.includes('食べもの') && !api.sent[0].categories.includes('給料'));
      await page.click('#save'); await page.waitForSelector('#home:not([hidden])');
      check(`[${L}] 保存できる`, (await stored(page)).items.map(x => [x.amount, x.memo, x.date].join()).join() === `1280,見本スーパー,${date}`);

      await page.evaluate(() => { for (let i = 0; i < 2; i++) Store.save({ kind: 'out', amount: 150, cat: 'food', date: Store.dateText(new Date()), memo: 'コーヒー' }); });
      await page.click('#add'); const usual = await page.isVisible('#quick'); await page.click('#entry .back'); await page.waitForSelector('#home:not([hidden])');
      await page.click('#open-receipt'); await pick(); await page.waitForSelector('#entry:not([hidden])');
      check(`[${L}] 読んだあとは「よく使う記録」を出さない（おすと、読んだ中身が消えるため）`, usual && await page.isHidden('#quick'));
      check(`[${L}] 同じレシートを2回読むと知らせる`, (await text(page, '#receipt-note')).includes('もうあります'));
      await page.click('#entry .back'); await page.waitForSelector('#dialog[open]');
      check(`[${L}] 保存しないで戻ろうとすると、確かめる`, (await text(page, '#dialog-title')).includes('書きかけ'));
      await page.click('#dialog-ok'); await page.waitForSelector('#home:not([hidden])');

      await page.click('#add'); check(`[${L}] ふつうの記録には、レシートの案内が残らない`, await page.isHidden('#receipt-note') && await text(page, '#amount') === '0円');
      await page.click('#entry .back'); await page.waitForSelector('#home:not([hidden])');

      api.reply = { total: 0, date: '', store: '見本スーパー', category: '<b>x' };
      await page.click('#open-receipt'); await pick(); await page.waitForSelector('#entry:not([hidden])');
      check(`[${L}] 金額だけ読めないときは、入れてもらう`, (await text(page, '#receipt-note')).includes('金額は読めませんでした') && (await text(page, '#receipt-note')).includes('今日にしました') && await page.locator('#cats [aria-pressed=true]').count() === 0);
      await shot(page, `receipt-part-${w}`);
      await page.click('#entry .back'); await page.click('#dialog-ok'); await page.waitForSelector('#home:not([hidden])');

      await page.click('#open-receipt');
      api.reply = { total: 0, date: '', store: '', category: '' }; await pick(); await failed('読み取れませんでした');
      await measure(page, L + ' だめなとき'); await shot(page, `receipt-fail-${w}`);
      await pick({ name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('写真ではない') }); await failed('開けません');
      api.status = 429; api.reply = { error: 'limit_day' }; await pick(); await failed('今日読める枚数');
      api.status = 502; api.reply = { error: 'nazo' }; await pick(); await failed('うまくいきません');
      api.down = true; await pick(); await failed('電波がとどいていません'); api.down = false;
      check(`[${L}] だめなときは、わけと、次にすることを書く`, true);
      api.status = 200; api.wait = 500; api.reply = { total: 999, date, store: 'おくれて来た店', category: '' };
      await pick(); await failed('読んでいます'); await page.goBack().catch(() => {});
      await page.waitForFunction(() => !document.getElementById('receipt-form').open); await page.waitForTimeout(800);
      check(`[${L}] 待つのをやめたら、おくれて来た答えは入らない`, await page.isVisible('#home') && await page.isHidden('#entry'));
      api.wait = 0;
      const shut = () => page.waitForFunction(() => !document.getElementById('receipt-form').open);
      await page.click('#open-receipt'); await page.keyboard.press('Escape'); await shut();
      await page.click('#open-receipt'); await page.dblclick('#receipt-cancel').catch(() => {}); await shut(); await page.waitForTimeout(200);
      check(`[${L}] 窓をとじても、アプリにいる`, await page.isVisible('#home'));
      await page.click('#open-receipt'); await pick({ name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('x') }); await failed('開けません');
      await page.click('#receipt-by-hand'); await page.waitForSelector('#entry:not([hidden])');
      await page.click('#entry .back'); await page.waitForSelector('#home:not([hidden])');
      check(`[${L}] 自分で入れる画面へ行って、もどれる`, true);
      check(`[${L}] 書き出すファイルに合言葉が入らない`, !(await page.evaluate(() => Store.exportText())).includes('あいことば'));
      await page.click('#open-settings'); await page.click('#receipt-stop');
      check(`[${L}] やめられる`, await text(page, '#send-note') === 'どこにも送りません。' && await page.evaluate(() => localStorage.getItem('kakeibo_receipt')) === null);
      await page.click('#settings .back'); await page.waitForSelector('#home:not([hidden])');
      check(`[${L}] やめたら「レシート」が消える`, await page.isHidden('#open-receipt'));
      check(`[${L}] エラーなし`, errors.filter(e => !/ERR_FAILED|status of (401|429|502)/.test(e)).length === 0, errors.join());
      await ctx.close();
    }
  }

  // ===== 8回目：よく使う記録・さがす・1年のまとめ（3つの視点）=====
  if (part(8)) for (const [w, h] of [[390, 844], [390, 664], [320, 568]]) {
    const L = `家計簿8 ${w}x${h}`;
    const { ctx, page, errors } = await newPage(browser, { viewport: { width: w, height: h } });
    await page.clock.setFixedTime(new Date(2026, 11, 20, 12, 0));
    const c = (id, d, o) => item(id, d, 150, 'food', { memo: 'コーヒー', ...o });
    await seed(page, { version: 1, budget: null, items: [
      c('a1', '2026-12-01'), c('a2', '2026-12-05'), c('a3', '2026-12-09'), item('b1', '2026-12-02', 1840, 'food', { memo: '見本スーパー' }), item('b2', '2026-12-11', 1840, 'food', { memo: '見本スーパー' }),
      item('d1', '2026-12-03', 640, 'move'), item('d2', '2026-12-04', 640, 'move'), item('e1', '2026-12-06', 99, 'fun', { memo: '1回だけ' }),
      item('r-x-2026-11', '2026-11-01', 62000, 'home', { memo: '家賃' }), item('r-x-2026-12', '2026-12-01', 62000, 'home', { memo: '家賃' }),
      item('o1', '2026-03-01', 777, 'daily', { memo: '古い' }), item('o2', '2026-03-02', 777, 'daily', { memo: '古い' }),
      item('p1', '2025-08-08', 5000, 'fun', { memo: '<b>ＡＢＣ</b> ランド' }), item('s1', '2026-12-15', 200000, 'salary', { kind: 'in' })
    ] });
    await page.goto(URL_);
    await measure(page, L + ' 最初'); await noSide(page, L + ' 最初'); await shot(page, `more-home-${w}x${h}`);

    // よく使う記録
    await page.click('#add');
    const quick = page.locator('#quick-list button:visible');
    const names = (await quick.allTextContents()).map(s => s.replace(/\s+/g, ''));
    check(`[${L}] よく使う記録が、多い順に出る（1回だけ・自動・古いものは出ない）`, names.join() === ['コーヒー150円', '見本スーパー1,840円', '乗りもの640円'].slice(0, w === 320 ? 2 : 3).join(), names.join());
    check(`[${L}] よく使う記録は 56px 以上`, await quick.evaluateAll(b => b.every(x => x.offsetHeight >= 56)));
    await measure(page, L + ' よく使う'); await noSide(page, L + ' よく使う'); await shot(page, `quick-${w}x${h}`);
    await type(page, 99); await page.click('#keypad .plus'); await quick.first().click();
    check(`[${L}] おすと入るだけで、まだ保存しない`, await text(page, '#amount') === '150円' && await text(page, '#formula') === '' && await page.inputValue('#memo') === 'コーヒー' && (await stored(page)).items.length === 14);
    await page.click('[data-kind=in]');
    check(`[${L}] 入ったお金には、使ったお金のものを出さない`, await page.isHidden('#quick'));
    await page.click('[data-kind=out]'); await quick.first().click(); await page.click('#save'); await page.waitForSelector('#home:not([hidden])');
    check(`[${L}] 保存すると、今日の分が1件ふえる`, (await stored(page)).items.filter(x => x.memo === 'コーヒー' && x.date === '2026-12-20' && x.amount === 150).length === 1);
    await page.locator('#days .item').first().click();
    check(`[${L}] 直すときは出さない`, await page.isHidden('#quick'));
    await page.click('#entry .back'); await page.waitForSelector('#home:not([hidden])');

    await page.locator('#days .item').first().click(); await page.click('#again');
    check(`[${L}] 「同じものを今日の分として」のときも出さない`, await page.isHidden('#quick') && await text(page, '#amount') === '150円');
    await page.click('#entry .back'); await page.click('#dialog-ok'); await page.waitForSelector('#home:not([hidden])');

    // さがす
    await page.click('#open-search');
    check(`[${L}] すぐ打てる・何でさがせるか書いてある`, await page.evaluate(() => document.activeElement.id) === 'search-word' && (await text(page, '#search-result')).includes('種類、金額'));
    const find = async s => { await page.fill('#search-word', s); return page.locator('#search-items .item').count(); };
    check(`[${L}] ひらがなでも、カタカナのメモが見つかる`, await find('こーひー') === 4 && (await text(page, '#search-result')).startsWith('4件ありました。使ったお金は、合わせて 600円'));
    await measure(page, L + ' さがす'); await noSide(page, L + ' さがす'); await shot(page, `search-${w}x${h}`);
    check(`[${L}] 種類・金額・2つの言葉でさがせる`, await find('乗りもの') === 2 && await find('1,840円') === 2 && await find('１８４０') === 2 && await find('食べもの　見本') === 2);
    check(`[${L}] 前の年のものも、年を付けて出る・記号はそのまま文字で出る`, await find('abc') === 1 && (await text(page, '#search-items')).includes('2025年8月8日') && await page.locator('#search-items b').count() === 0);
    check(`[${L}] 入ったお金も見つかる`, await find('給料') === 1 && (await text(page, '#search-result')).includes('入ったお金は、合わせて 200,000円'));
    check(`[${L}] ないときは、次にすることを書く`, await find('.*') === 0 && (await text(page, '#search-result')).includes('見つかりませんでした'));
    await shot(page, `search-none-${w}x${h}`);
    await find('abc'); await page.click('#search-items .item'); await type(page, 1); await page.click('#save'); await page.waitForSelector('#search:not([hidden])');
    check(`[${L}] 直したら、さがした画面にもどって知らせる`, (await text(page, '#search-notice')).includes('50,001円 に直しました') && (await text(page, '#search-items')).includes('50,001円') && await page.inputValue('#search-word') === 'abc');
    await page.click('#search-items .item'); await page.click('#remove'); await page.click('#dialog-ok'); await page.waitForSelector('#search:not([hidden])');
    check(`[${L}] 消したら、結果からも消える`, await page.locator('#search-items .item').count() === 0 && (await text(page, '#search-notice')).includes('消しました'));
    await page.click('#search .back'); await page.waitForSelector('#home:not([hidden])');
    check(`[${L}] もどると、前に見ていた月のまま`, await text(page, '#month-title') === '2026年12月');

    // 1年のまとめ
    await page.click('#open-year');
    check(`[${L}] 1年の合計が合う`, await text(page, '#year-spent') === '131,213円' && await text(page, '#year-balance') === '68,787円', await text(page, '#year-spent') + await text(page, '#year-balance'));
    check(`[${L}] 最初の記録の月から今月までが出る`, await page.locator('#year-months button').count() === 10 && (await text(page, '#year-months button:nth-child(10)')).startsWith('12月（今月）67,659円') && (await text(page, '#year-months button:nth-child(2)')).includes('4月記録なし'), await text(page, '#year-months'));
    check(`[${L}] 棒の高さが、金額のとおり`, await page.evaluate(() => { const c = [...document.querySelectorAll('.column')], h = i => { const b = c[i].querySelector('.bar-v'); return b ? b.offsetHeight : 0; }; return c.length === 12 && Math.abs(h(10) / h(11) - 62000 / 67659) < 0.02 && h(3) === 0 && h(2) >= 3; }));
    check(`[${L}] 円グラフと一覧が合う（種類が5つまでは、まとめない）`, await page.locator('#year-pie path').count() === 5 && await page.isHidden('#year-rest') && (await text(page, '#year-pie-list')).includes('家賃124,000円 95%'), await text(page, '#year-pie-list'));
    await measure(page, L + ' 1年'); await noSide(page, L + ' 1年'); await shot(page, `year-${w}x${h}`, { fullPage: true });
    check(`[${L}] 記録のない先の年・前の年へは行けない`, await page.isDisabled('#next-year') && await page.isDisabled('#prev-year'));
    await page.evaluate(() => Store.save({ kind: 'out', amount: 10, cat: 'food', date: '2024-05-05', memo: 'とても長い名前のお店でも、2行までで止まって、ほかをじゃましない' })); await page.click('#year .back'); await page.click('#open-year'); await page.click('#prev-year');
    check(`[${L}] 記録のない年は、ないと書く`, await text(page, '#year-hint') === 'この年の記録は、ありません。' && await text(page, '#year-spent') === '0円');
    await page.click('#next-year'); await page.click('#year-months button:nth-child(1)'); await page.waitForSelector('#home:not([hidden])');
    check(`[${L}] 月をおすと、その月が出る`, await text(page, '#month-title') === '2026年3月' && await text(page, '#spent') === '1,554円');
    await page.click('#open-search'); await page.goBack(); await page.waitForSelector('#home:not([hidden])');
    check(`[${L}] スマホの「もどる」でも、最初の画面へ`, await page.isHidden('#search'));
    check(`[${L}] エラーなし`, errors.length === 0, errors.join());
    await ctx.close();
  }

  // ===== 9回目：先月よりプラス・棒グラフ・円グラフ =====
  if (part(9)) for (const w of [390, 320]) {
    const L = `家計簿9 ${w}`;
    const { ctx, page, errors } = await newPage(browser, { viewport: { width: w, height: w === 390 ? 844 : 568 } });
    const at = (y, m, d) => page.clock.setFixedTime(new Date(y, m - 1, d, 12, 0));
    await at(2026, 12, 20);
    const pay = (id, d, n) => item(id, d, n, 'salary', { kind: 'in' });
    await seed(page, { version: 1, budget: null, items: [
      pay('p8', '2026-08-15', 200000), item('a8', '2026-08-10', 90000, 'home'),
      pay('p9', '2026-09-15', 200000), item('a9', '2026-09-10', 120000, 'home'),
      pay('p10', '2026-10-15', 200000), item('a10', '2026-10-10', 99000, 'home'),
      pay('p11', '2026-11-15', 200000), item('a11', '2026-11-10', 50000, 'home'), item('b11', '2026-11-28', 40000, 'fun'), item('e11', '2026-11-01', 10000, 'daily'),
      item('a12', '2026-12-01', 30000, 'food'), item('b12', '2026-12-02', 8000, 'move'), item('c12', '2026-12-02', 700, 'health'), item('d12', '2026-12-03', 5, 'clothes')
    ] });
    await page.goto(URL_);
    check(`[${L}] 今月は、先月の同じ日までの「使ったお金」でくらべて、ほめる`, await text(page, '#plus-lead') === '先月の同じころより' && await text(page, '#plus-amount') === '21,295円 プラス！' && await page.isHidden('#compare'), await text(page, '#plus-amount'));
    await measure(page, L + ' プラス'); await noSide(page, L + ' プラス'); await shot(page, `plus-${w}`);
    await page.click('#prev-month');
    check(`[${L}] 少ない月は、ふつうの文字で出す`, await page.isHidden('#plus') && await text(page, '#compare') === 'のこったお金は、前の月より 1,000円 少ないです', await text(page, '#compare'));
    await page.click('#prev-month');
    check(`[${L}] 終わった月は、のこったお金でくらべて、ほめる`, await text(page, '#plus-lead') === 'のこったお金が、前の月より' && await text(page, '#plus-amount') === '21,000円 プラス！' && await page.isVisible('#plus'));
    await page.click('#prev-month'); await page.click('#prev-month');
    check(`[${L}] くらべる月がないときは、何も出さない`, await page.isHidden('#plus') && await page.isHidden('#compare'));

    await page.click('#open-year');
    check(`[${L}] プラスだった月の数が合う（途中の今月は数えない）`, (await text(page, '#plus-count')).endsWith('1回'), await text(page, '#plus-count'));
    check(`[${L}] 棒の上の金額はいちばん多い月だけ・今月は下の文に書く`, (await page.locator('#year-chart .value').allTextContents()).join() === '12万' && (await text(page, '#year-chart-note')).includes('今月（38,705円）'), (await page.locator('#year-chart .value').allTextContents()).join());
    check(`[${L}] グラフの文字が、画面と、ほかの文字に重ならない`, await page.evaluate(() => { const r = [...document.querySelectorAll('#year-chart .value')].map(e => e.getBoundingClientRect()); return r.every((a, i) => a.left >= 0 && a.right <= innerWidth && r.every((b, j) => j <= i || a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)); }));
    check(`[${L}] 円グラフは、多い順の4つと「のこり3種類」`, await page.locator('#year-pie path').count() === 5 && (await page.locator('#year-pie-list .name').allTextContents()).join().includes('のこり3種類') && await page.locator('#year-rest-list li').count() === 3, await text(page, '#year-pie-list'));
    check(`[${L}] 円グラフの一覧を足すと、1年の合計になる`, await page.evaluate(() => { const n = s => Number(s.match(/([\d,]+)円/)[1].replace(/,/g, '')); return [...document.querySelectorAll('#year-pie-list .rest')].reduce((t, e) => t + n(e.textContent), 0) === n(document.getElementById('year-spent').textContent); }));
    await measure(page, L + ' 1年'); await noSide(page, L + ' 1年'); await shot(page, `chart-${w}`, { fullPage: true });
    await page.locator('#year-pie-list').scrollIntoViewIfNeeded(); await measure(page, L + ' 円グラフ');
    await page.click('#year .back'); await page.waitForSelector('#home:not([hidden])');

    await at(2027, 1, 5); await page.reload();
    check(`[${L}] まだ何も書いていない月は、ほめない`, await page.isHidden('#plus') && await page.isHidden('#compare'));
    await record(page, 50000, '遊び');
    check(`[${L}] 多く使っても、責めない言葉にする`, await page.isHidden('#plus') && await text(page, '#compare') === '先月の同じころより 11,295円 多く使っています', await text(page, '#compare'));
    await page.click('#open-year');
    check(`[${L}] 種類が1つだけでも、円グラフが出る`, await page.locator('#year-pie circle').count() > 0 && await page.locator('#year-pie path').count() === 0 && (await text(page, '#year-pie-list')).includes('100%'));
    check(`[${L}] プラスの月が0回なら、書かない`, await page.isHidden('#plus-count'));
    await shot(page, `chart-one-${w}`, { fullPage: true });
    check(`[${L}] エラーなし`, errors.length === 0, errors.join());
    await ctx.close();
  }

  // ===== 10回目：最初に気づけるか・記録が消えないか =====
  if (part(10)) for (const w of [390, 320]) {
    const L = `家計簿10 ${w}`, H = w === 390 ? 844 : 568;
    const { ctx, page, errors } = await newPage(browser, { viewport: { width: w, height: H } });
    const at = (d, h = 12) => page.clock.setFixedTime(new Date(2026, 11, d, h, 0));
    const home = () => page.waitForSelector('#home:not([hidden])');
    await at(1); await page.goto(URL_);
    check(`[${L}] 最初に、記録の置き場所と、ホーム画面のことが分かる`, await page.isVisible('#first-note') && await page.isVisible('#first-tip') && await page.isHidden('#budget-tip'));
    check(`[${L}] 最初の案内が、下のボタンにかくれない`, await page.evaluate(() => document.getElementById('open-tip').getBoundingClientRect().top < document.querySelector('#home .foot').getBoundingClientRect().top) || w === 320);
    await shot(page, `first-${w}`);
    await record(page, 1200, '食べもの'); await home();
    check(`[${L}] 1つ記録すると、使っていい金額をすすめる`, await page.isVisible('#budget-tip') && await page.isHidden('#backup-tip') && await page.isHidden('#first-note'));
    await measure(page, L + ' すすめる'); await noSide(page, L + ' すすめる'); await shot(page, `budget-tip-${w}`);
    await page.click('#budget-set');
    check(`[${L}] すぐ金額を入れられる`, await page.evaluate(() => document.activeElement.id === 'budget'));
    await page.fill('#budget', 'abc'); await page.click('#save-budget');
    check(`[${L}] まちがった金額では、もどらない`, await page.isVisible('#settings') && (await text(page, '#budget-message')).includes('数字だけ'));
    await page.fill('#budget', '150000'); await page.click('#save-budget'); await home();
    check(`[${L}] 決めると、最初の画面にもどって「あと何円」が出る`, (await text(page, '#budget-text')).startsWith('あと 148,800円 使えます') && (await text(page, '#notice')).includes('150,000円 に決めました') && await page.isHidden('#budget-tip'));
    check(`[${L}] 入ったお金がなければ、のこったお金の説明は出さない`, await page.isHidden('#balance-note'));
    await record(page, 200000, '給料', 'in');
    const note = await text(page, '#balance-note');
    check(`[${L}] どちらを見ればいいかと、貯金の目安を書く`, await page.isVisible('#balance-note') && note.includes('買うときは「あと〇円」') && note.includes('貯金の目安'), note);
    await measure(page, L + ' 2つの金額'); await noSide(page, L + ' 2つの金額'); await shot(page, `balance-${w}`);
    // 設定から決めたときは、設定にとどまる
    await page.click('#open-settings'); await page.fill('#budget', '100000'); await page.click('#save-budget');
    check(`[${L}] 設定から変えたときは、設定にとどまる`, await page.isVisible('#settings') && (await text(page, '#budget-message')).includes('100,000円'));
    await page.click('#settings .back'); await home();

    await at(3); await page.reload();
    check(`[${L}] 2日目までは、書き出しをすすめない`, await page.isHidden('#backup-tip'));
    await at(4); await page.reload();
    check(`[${L}] 3日たつと、書き出しをすすめる`, await page.isVisible('#backup-tip'));
    await page.evaluate(k => { const d = JSON.parse(localStorage.getItem(k)); d.budget = null; localStorage.setItem(k, JSON.stringify(d)); }, KEY); await page.reload();
    check(`[${L}] お知らせは1つずつ（書き出しが先）`, await page.isVisible('#backup-tip') && await page.isHidden('#budget-tip'));
    await page.click('#backup-later');
    check(`[${L}] 書き出しのあとに、金額のほうが出る`, await page.isHidden('#backup-tip') && await page.isVisible('#budget-tip'));
    await page.click('#prev-month');
    check(`[${L}] 前の月では、すすめない`, await page.isHidden('#budget-tip'));
    await page.click('#next-month'); await page.click('#budget-skip');
    check(`[${L}] 「決めない」をおすと消えて、あとで決める場所が分かる`, await page.isHidden('#budget-tip') && (await text(page, '#notice')).includes('設定'));
    await page.reload();
    check(`[${L}] 「決めない」は、開き直しても出ない`, await page.isHidden('#budget-tip'));
    check(`[${L}] エラーなし`, errors.length === 0, errors.join());
    await ctx.close();

    const b = await newPage(browser, { viewport: { width: w, height: H } });
    const now = new Date(2026, 11, 1, 12).getTime();
    await b.page.clock.setFixedTime(new Date(now));
    await seed(b.page, { version: 1, budget: 1000, items: Array.from({ length: 9 }, (_, i) => item('t' + i, '2026-12-01', 100, 'food', { createdAt: now, updatedAt: now })) });
    await b.page.goto(URL_);
    const nine = await b.page.isHidden('#backup-tip');
    await record(b.page, 100, '食べもの'); await b.page.waitForSelector('#home:not([hidden])');
    check(`[${L}] 初日でも、10件になったら書き出しをすすめる`, nine && await b.page.isVisible('#backup-tip'));
    await b.ctx.close();
  }

  // ===== 記録がたくさんあるとき・使いすぎ・パソコン =====
  if (part(4)) {
    const { ctx, page } = await newPage(browser);
    const now = new Date(); const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const cats = ['food', 'daily', 'move', 'home', 'phone', 'health', 'fun', 'unknown-id'];
    await seed(page, { version: 1, budget: 50000, items: Array.from({ length: 5000 }, (_, i) => item('n' + i, i < 60 ? `${ym}-${String(i % 28 + 1).padStart(2, '0')}` : `20${10 + i % 15}-05-05`, 99999 - i * 7, cats[i % 8], { memo: i % 3 ? '' : '見本の店' })) });
    const t = Date.now(); await page.goto(URL_); await page.waitForSelector('.item'); const ms = Date.now() - t;
    check('[家計簿4] 5000件あっても2秒以内に出る', ms < 2000, ms + 'ms');
    await page.click('#open-search'); const t2 = Date.now(); await page.fill('#search-word', '見本'); const ms2 = Date.now() - t2;
    check('[家計簿4] たくさん見つかっても、50件ずつ、すぐ出る', ms2 < 1000 && await page.locator('#search-items .item').count() === 50, ms2 + 'ms');
    await page.click('#search-more'); check('[家計簿4] つづきを見られる', await page.locator('#search-items .item').count() === 100);
    await page.locator('#search-items .item').nth(80).click(); await page.click('#entry .back'); await page.waitForSelector('#search:not([hidden])');
    check('[家計簿4] 見てもどると、同じ場所', await page.evaluate(() => scrollY > 2000));
    await page.click('#search .back'); await page.waitForSelector('#home:not([hidden])');
    check('[家計簿4] 使いすぎを言葉でも知らせる', (await text(page, '#budget-text')).includes('多く使っています'));
    await measure(page, '家計簿4 たくさん'); await noSide(page, '家計簿4 たくさん');
    await shot(page, 'many');
    await page.setViewportSize({ width: 1280, height: 800 });
    await measure(page, '家計簿4 パソコン'); await noSide(page, '家計簿4 パソコン');
    await shot(page, 'pc');
    await ctx.close();
  }
  await browser.close();
  process.exit(summary() ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
