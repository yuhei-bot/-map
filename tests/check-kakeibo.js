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

(async () => {
  const browser = await chromium.launch();

  // ===== 1回目：はじめて使う人（390px と、せまい 320px）=====
  for (const [w, h] of [[390, 844], [390, 664], [320, 568]]) {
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
    await page.click('#save');
    check(`[${L}] 何も入れずに保存すると、どうすればいいか出る`, await text(page, '#amount-error') === '金額を入れてください。' && await page.isVisible('#cat-error'));
    await type(page, 580);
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
  {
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
    await page.click('#cats button:has-text("服・遊び")');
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
    check('[家計簿2] 記録と決めた金額が、そのまま移る', JSON.stringify((({ budget, items }) => ({ budget, items }))(await stored(other.page))) === JSON.stringify((({ budget, items }) => ({ budget, items }))(JSON.parse(fs.readFileSync(backup, 'utf8')))));
    await other.page.click('#dialog-ok');
    await other.page.setInputFiles('#import', backup);
    await other.page.waitForSelector('#dialog-title:text("新しい記録はありません")');
    check('[家計簿2] 2回読み込んでも、二重にならない', (await stored(other.page)).items.length === 4);
    await other.ctx.close();
    check('[家計簿2] エラーなし', errors.length === 0, errors.join());
    await ctx.close();
  }

  // ===== 3回目：わざと変な操作をする人 =====
  {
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
  for (const [name, raw, left] of [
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

  // ===== 記録がたくさんあるとき・使いすぎ・パソコン =====
  {
    const { ctx, page } = await newPage(browser);
    const now = new Date(); const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const cats = ['food', 'daily', 'move', 'home', 'phone', 'health', 'fun', 'other'];
    await seed(page, { version: 1, budget: 50000, items: Array.from({ length: 5000 }, (_, i) => item('n' + i, i < 60 ? `${ym}-${String(i % 28 + 1).padStart(2, '0')}` : `20${10 + i % 15}-05-05`, 99999 - i * 7, cats[i % 8], { memo: i % 3 ? '' : '見本の店' })) });
    const t = Date.now(); await page.goto(URL_); await page.waitForSelector('.item'); const ms = Date.now() - t;
    check('[家計簿4] 5000件あっても2秒以内に出る', ms < 2000, ms + 'ms');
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
