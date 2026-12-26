// 「現場で安心して使える道具」のテスト
//   記録を書き出す・読み込む / 場所を仲間に送る / 電波がなくても開ける
// 3つの視点：はじめて使う人・毎日使う人・わざと変な操作をする人
// 使い方：
//   1. このフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. べつの画面で    node tests/check-tools.js
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const { check, measure, newPage, summary } = require('./helpers');
const URL = process.env.APP_URL || 'http://127.0.0.1:8765/index.html';
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const DAY = 24 * 60 * 60 * 1000;
// 見本の写真（とても小さい赤い四角）
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const SAMPLE = [
  { id: 1700000000000, lat: 35.6812, lng: 139.7671, text: '搬入口。トラックは右がわ（見本）', icon: '🚛', media: PHOTO, type: 'image', isFav: true },
  { id: 1700000100000, lat: 35.6838, lng: 139.7655, text: '裏口。インターホンは左の柱（見本）', icon: '🏢', media: null, type: null, isFav: false }
];

function seed(page, records, extra) {
  return page.addInitScript(([r, e]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('field_archive_v5', JSON.stringify(r));
    localStorage.setItem('genba_location_explained', '1');
    Object.keys(e || {}).forEach(k => localStorage.setItem(k, e[k]));
  }, [records, extra]);
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('field_archive_v5') || '[]'));
// 保存されている記録に、大きな保存場所（IndexedDB）の写真をもどしたもの（画面で見えるのと同じ形）
const storedWithPhotos = page => page.evaluate(() => new Promise(resolve => {
  const list = JSON.parse(localStorage.getItem('field_archive_v5') || '[]');
  const req = indexedDB.open('genba-map');
  req.onsuccess = () => {
    const db = req.result;
    if (!db.objectStoreNames.contains('photos')) { db.close(); return resolve(list); }
    const store = db.transaction('photos', 'readonly').objectStore('photos');
    let left = list.filter(r => r.photoKey).length;
    if (!left) { db.close(); return resolve(list); }
    list.forEach(r => {
      if (!r.photoKey) return;
      const g = store.get(r.photoKey);
      g.onsuccess = () => { if (g.result) { r.media = g.result; delete r.photoKey; } if (--left === 0) { db.close(); resolve(list); } };
    });
  };
  req.onerror = () => resolve(list);
}));
const waitDialogTitle = (page, t) => page.waitForFunction(t => !document.getElementById('dialog').hidden && document.getElementById('dialog-title').textContent === t, t, { timeout: 15000 }).then(() => true, () => false);
async function importFile(page, name, text) {
  await page.setInputFiles('#import-input', { name, mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.waitForSelector('#dialog:not([hidden])');
}
const dialogTitle = page => page.textContent('#dialog-title');
const dialogText = page => page.textContent('#dialog-message');
const closeDialog = page => page.click('#dialog-buttons button >> nth=-1');

(async () => {
  const browser = await chromium.launch();
  let exported = null; // 毎日使う人が書き出したファイル

  // ===== 1回目：はじめて使う人 =====
  {
    const { ctx, page, errors } = await newPage(browser);
    await page.addInitScript(() => { window.__shared = []; navigator.share = d => { window.__shared.push(d); return Promise.resolve(); }; });
    await seed(page, [Object.assign({}, SAMPLE[1], { id: Date.now() - DAY })]); // きのう記録した
    await page.goto(URL);
    await page.click('.leaflet-marker-icon:not(.me-wrap)');
    check('[1] カードに「この場所を送る」がある', await page.isVisible('#card-share'));
    await measure(page, '1 送るボタンのあるカード');
    await page.screenshot({ path: OUT + '/t1-card.png' });
    await page.click('#card-share');
    const shared = await page.evaluate(() => window.__shared);
    const t = shared[0] && shared[0].text;
    check('[1] 共有の画面に、しるしの名前・メモ・Googleマップのリンクを渡す',
      t === '【現場マップ】🏢 ビル\nメモ：裏口。インターホンは左の柱（見本）\n地図：https://www.google.com/maps/search/?api=1&query=35.683800%2C139.765500', JSON.stringify(t));
    await page.click('#card-close');
    await page.click('#open-list');
    check('[1] 一覧の下に「記録を守る」がある', await page.isVisible('text=記録を守る') && await page.isVisible('#export-btn') && await page.isVisible('#import-btn'));
    check('[1] 記録したばかりなら、書き出しのお知らせは出ない', await page.isHidden('#backup-reminder'));
    check('[1] 「まだ書き出したことはありません」と出る', (await page.textContent('#backup-last')) === 'まだ書き出したことはありません。');
    check('[1] ホーム画面に置く方法が書いてある', (await page.textContent('#install-text')).includes('ホーム画面に追加'));
    await page.locator('#export-btn').scrollIntoViewIfNeeded();
    await measure(page, '1 記録を守る');
    await page.screenshot({ path: OUT + '/t1-protect.png' });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-btn')]);
    check('[1] 書き出すと、ファイルができる', /^genba-map-kiroku-\d{8}\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
    check('[1] 書き出したあと、どこに入ったかと、使い方が出る', (await dialogText(page)).includes('ファイルから読み込む'));
    await closeDialog(page);
    check('[1] 書き出した日が出る', (await page.textContent('#backup-last')).startsWith('最後に書き出した日：'));
    // 共有の画面が使えないとき → コピー
    await page.evaluate(() => { delete navigator.share; Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.click('#list-close');
    await page.click('.leaflet-marker-icon:not(.me-wrap)');
    await page.click('#card-share');
    await page.waitForSelector('#toast:not([hidden])');
    check('[1] 共有の画面がないときは「コピーしました」', (await page.textContent('#toast')).startsWith('コピーしました'));
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    check('[1] コピーした文にもリンクが入る', clip.includes('https://www.google.com/maps/search/?api=1&query=35.683800%2C139.765500'));
    check('[1] エラーなし', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ===== 2回目：毎日使う人（機種変更） =====
  {
    const { ctx, page, errors } = await newPage(browser);
    await page.addInitScript(() => { window.__shared = []; navigator.share = d => { window.__shared.push(d); return Promise.resolve(); }; });
    await seed(page, SAMPLE, { genba_last_export: String(Date.now() - 20 * DAY) });
    await page.goto(URL);
    await page.click('.leaflet-marker-icon:not(.me-wrap) >> nth=0');
    await page.click('#card-share');
    const t = (await page.evaluate(() => window.__shared))[0].text;
    check('[2] 写真は送らない', !t.includes('data:') && t.includes('搬入口'));
    await page.click('#card-close');
    await page.click('#open-list');
    check('[2] 20日書き出していないと、やさしいお知らせが出る', await page.isVisible('#backup-reminder') && (await page.textContent('#backup-reminder-text')).includes('20日'));
    await measure(page, '2 お知らせ');
    await page.screenshot({ path: OUT + '/t2-reminder.png' });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#backup-reminder-export')]);
    exported = fs.readFileSync(await dl.path(), 'utf8');
    await closeDialog(page);
    check('[2] 書き出すと、お知らせが消える', await page.isHidden('#backup-reminder'));
    const data = JSON.parse(exported);
    check('[2] ファイルに全部の記録と写真が入る', data.app === 'genba-map' && data.records.length === 2 && data.records[0].media === PHOTO && Array.isArray(data.icons));
    await ctx.close();

    // 新しいスマホ（記録がない）で読み込む
    const n = await newPage(browser);
    await n.page.goto(URL);
    await n.page.click('#open-list');
    await importFile(n.page, 'genba-map-kiroku-20261208.json', exported);
    check('[2] 新しいスマホでは「読み込みますか？」だけ', (await dialogTitle(n.page)) === '記録を読み込みますか？' && (await dialogText(n.page)).includes('2件'));
    await n.page.click('#dialog-buttons >> text=読み込む');
    check('[2] 読み込むと「読み込みました」と出る', await waitDialogTitle(n.page, '読み込みました'), n.errors.join(' / '));
    check('[2] 読み込むと、記録と写真がもどる', JSON.stringify(await storedWithPhotos(n.page)) === JSON.stringify(SAMPLE));
    await closeDialog(n.page);
    check('[2] 一覧にも出る', (await n.page.textContent('#list-count')) === '全部で 2件');
    // もう一度足しても二重にならない
    await importFile(n.page, 'genba-map-kiroku-20261208.json', exported);
    check('[2] 記録があると「足す」「入れかえる」「やめる」をえらべる', (await n.page.$$eval('#dialog-buttons button', b => b.map(x => x.textContent))).join() === '今の記録に足す,今の記録と入れかえる,やめる');
    await measure(n.page, '2 読み込みかたをえらぶ');
    await n.page.screenshot({ path: OUT + '/t2-choose.png' });
    await n.page.click('#dialog-buttons >> text=今の記録に足す');
    check('[2] 同じ記録は二重にしない', (await stored(n.page)).length === 2 && (await dialogText(n.page)).includes('二重にしませんでした'));
    await closeDialog(n.page);
    // 入れかえる：確認が出る、やめると変わらない
    const other = JSON.stringify({ app: 'genba-map', format: 1, records: [{ id: 1700000500000, lat: 35.69, lng: 139.70, text: '資材おき場（見本）', icon: '🚧', media: null, type: null, isFav: false }], icons: ['🔧'] });
    await importFile(n.page, 'other.json', other);
    await n.page.click('#dialog-buttons >> text=今の記録と入れかえる');
    check('[2] 入れかえる前に確認が出る', (await dialogTitle(n.page)) === '今の記録と入れかえますか？' && (await dialogText(n.page)).includes('もとにもどせません'));
    await n.page.screenshot({ path: OUT + '/t2-replace-confirm.png' });
    await n.page.click('#dialog-buttons >> text=やめる');
    check('[2] 確認で「やめる」と、今の記録はそのまま', (await stored(n.page)).length === 2);
    await importFile(n.page, 'other.json', other);
    await n.page.click('#dialog-buttons >> text=今の記録と入れかえる');
    await n.page.click('#dialog-buttons >> text=入れかえる');
    const after = await stored(n.page);
    check('[2] 「入れかえる」で入れかわる', after.length === 1 && after[0].text === '資材おき場（見本）');
    check('[2] ファイルのしるしも使えるようになる', (await n.page.evaluate(() => JSON.parse(localStorage.getItem('my_icons')))).includes('🔧'));
    check('[2] エラーなし', errors.length === 0 && n.errors.length === 0, errors.concat(n.errors).join(' | '));
    await n.ctx.close();
  }

  // ===== iPhone：書き出しは「共有」の画面から =====
  {
    const iphone = devices['iPhone 13'];
    const { ctx, page, errors } = await newPage(browser, { userAgent: iphone.userAgent, viewport: iphone.viewport });
    await page.addInitScript(() => { window.__shared = []; navigator.canShare = () => true; navigator.share = d => { window.__shared.push(d); return Promise.resolve(); }; });
    await seed(page, SAMPLE);
    await page.goto(URL);
    await page.click('#open-list');
    check('[iPhone] ホーム画面に置く方法（Safari の共有ボタン）が書いてある', (await page.textContent('#install-text')).includes('Safari'));
    await page.click('#export-btn');
    const s = await page.evaluate(() => window.__shared.map(x => x.files && x.files[0] && x.files[0].name));
    check('[iPhone] 「共有」の画面にファイルを渡す（ファイルに保存できる）', /^genba-map-kiroku-\d{8}\.json$/.test(s[0] || ''), s.join());
    check('[iPhone] 書き出したと出る', (await dialogTitle(page)) === '書き出しました');
    check('[iPhone] エラーなし', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ===== 3回目：わざと変な操作をする人 =====
  {
    const { ctx, page, errors } = await newPage(browser);
    await seed(page, SAMPLE);
    await page.goto(URL);
    await page.click('#open-list');
    const before = JSON.stringify(await stored(page));
    const bad = [
      ['こわれたファイル', 'broken.json', '{"app":"genba-map","records":[{"lat":35', 'このファイルは読み込めませんでした'],
      ['からのファイル', 'empty.json', '', 'このファイルは読み込めませんでした'],
      ['ちがうアプリのファイル', 'other-app.json', '{"app":"other","records":[{"lat":1,"lng":2}]}', 'このファイルは読み込めませんでした'],
      ['ただの文字のファイル', 'memo.txt', 'これは記録ではありません', 'このファイルは読み込めませんでした'],
      ['形のちがう中身', 'weird.json', '{"foo": [1,2,3]}', 'このファイルは読み込めませんでした'],
      ['数字だけ', 'num.json', '12345', 'このファイルは読み込めませんでした'],
      ['使える記録がない', 'bad-records.json', '[{"lat":"abc","lng":1},{"lat":999,"lng":0},null,"x"]', '使える記録がありませんでした'],
      ['記録が0件', 'zero.json', '{"app":"genba-map","records":[]}', '使える記録がありませんでした']
    ];
    for (const [label, name, text, title] of bad) {
      await importFile(page, name, text);
      const ok = (await dialogTitle(page)) === title && (await dialogText(page)).includes('今の記録は、そのままです');
      await closeDialog(page);
      check(`[3] ${label}を読んでも、今の記録はそのまま`, ok && JSON.stringify(await stored(page)) === before);
    }
    await importFile(page, 'broken.json', bad[0][2]);
    await page.screenshot({ path: OUT + '/t3-broken.png' });
    await measure(page, '3 こわれたファイル');
    await closeDialog(page);
    // あやしい中身がまじったファイル：使えるものだけ
    const mixed = JSON.stringify({ app: 'genba-map', records: [
      { id: 1, lat: 35.1, lng: 139.1, text: '<img src=x onerror=alert(1)>', icon: '<b>', media: 'javascript:alert(1)', isFav: 'yes' },
      { lat: 'x', lng: 1 }
    ] });
    await importFile(page, 'mixed.json', mixed);
    check('[3] こわれた記録はとばすと出る', (await dialogText(page)).includes('こわれていた 1件'));
    await page.click('#dialog-buttons >> text=今の記録に足す');
    await closeDialog(page);
    const got = (await stored(page)).find(r => r.id === 1);
    check('[3] あやしい写真のアドレスは入れない・お気に入りも勝手に付かない', got && got.media === null && got.isFav === false);
    check('[3] あやしい文字がプログラムとして動かない', (await page.evaluate(() => document.querySelectorAll('img[src="x"]').length)) === 0);
    // 保存場所がいっぱいのとき
    const before2 = JSON.stringify(await stored(page));
    await page.evaluate(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'field_archive_v5') throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); }; });
    await importFile(page, 'genba-map-kiroku.json', JSON.stringify({ app: 'genba-map', records: [{ lat: 35.2, lng: 139.2, text: 'いっぱい' }] }));
    await page.click('#dialog-buttons >> text=今の記録に足す');
    check('[3] 保存場所がいっぱいでも、今の記録はそのまま', (await dialogTitle(page)) === '読み込めませんでした' && JSON.stringify(await stored(page)) === before2);
    await closeDialog(page);
    check('[3] 画面の一覧も、もとのまま', (await page.textContent('#list-count')) === '全部で 3件');
    // 送るを、共有の画面もコピーも使えないとき
    await page.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); document.execCommand = () => false; });
    await page.click('#list-close');
    await page.click('.leaflet-marker-icon:not(.me-wrap) >> nth=0');
    await page.click('#card-share');
    check('[3] コピーもできないときは、送る文を画面に出す', (await dialogText(page)).includes('https://www.google.com/maps/search/'));
    await closeDialog(page);
    // 共有の画面で「やめる」をおしたとき
    await page.evaluate(() => { Object.defineProperty(navigator, 'share', { value: () => Promise.reject(new DOMException('cancel', 'AbortError')), configurable: true }); });
    await page.click('#card-share');
    await page.waitForTimeout(200);
    check('[3] 共有の画面でやめても、何も出ない', await page.isHidden('#dialog') && await page.isHidden('#toast'));
    check('[3] エラーなし', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ===== 3回目のつづき：電波を切る（ホーム画面に置いたときと同じしくみ） =====
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ja-JP' });
    const png = fs.readFileSync(path.join(__dirname, '..', 'icons', 'icon-192.png'));
    let tileHits = 0, offline = false;
    await ctx.route('**/tile.openstreetmap.org/**', r => { if (offline) return r.abort('internetdisconnected'); tileHits++; r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: png }); });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await seed(page, SAMPLE);
    await page.goto(URL);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // ここから、しくみ（sw.js）が画面を受けもつ
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.waitForFunction(() => document.querySelectorAll('img.leaflet-tile-loaded').length > 0);
    const seenTiles = await page.$$eval('img.leaflet-tile-loaded', i => i.length);
    check('[電波] 電波があるときは、地図の絵を地図の会社から取る', tileHits > 0 && seenTiles > 0);
    const manifest = await page.evaluate(() => fetch('manifest.webmanifest').then(r => r.json()));
    check('[電波] ホーム画面用の名前は「現場マップ」、アイコンもある', manifest.name === '現場マップ' && manifest.icons.length >= 2);

    await ctx.setOffline(true); offline = true;
    const hitsBefore = tileHits;
    await page.reload();
    await page.waitForSelector('#record-here');
    check('[電波] 電波がなくても、画面とボタンが開く', await page.isVisible('#record-here') && await page.isVisible('#zoom-in'));
    check('[電波] 電波がないお知らせ', (await page.textContent('#offline-banner')).trim() === '電波がないので、地図の絵が出ない場所があります。記録はできます。' && await page.isVisible('#offline-banner'));
    await page.waitForFunction(() => document.querySelectorAll('img.leaflet-tile-loaded').length > 0, null, { timeout: 10000 }).catch(() => {});
    check('[電波] 一度見た場所の地図の絵は、電波がなくても出る', (await page.$$eval('img.leaflet-tile-loaded', i => i.length)) > 0);
    await measure(page, '電波なし');
    await page.screenshot({ path: OUT + '/t-offline.png' });
    // 見ていない場所へ行く → 絵は出ないが、こわれない
    for (let i = 0; i < 4; i++) await page.click('#zoom-out');
    await page.waitForTimeout(500);
    check('[電波] 見ていない場所は絵が出ないが、こわれない', await page.isVisible('#record-here'));
    await page.click('#open-list');
    check('[電波] 電波がなくても、記録の一覧が開く', (await page.textContent('#list-count')) === '全部で 2件');
    await page.fill('#search-input', '搬入口');
    await page.click('.list-item');
    check('[電波] メモと写真も開ける', (await page.textContent('#card-memo')) === '搬入口。トラックは右がわ（見本）' && await page.isVisible('#card-photo') && (await page.$eval('#card-photo', i => i.naturalWidth)) > 0);
    await page.mouse.click(200, 250);
    await page.click('#card-close').catch(() => {});
    await page.mouse.click(200, 250);
    await page.waitForSelector('#editor:not([hidden])');
    await page.fill('#memo-input', '電波がない場所（見本）');
    await page.click('#editor-save');
    check('[電波] 電波がなくても記録できる', (await stored(page)).length === 3);
    await ctx.setOffline(false); offline = false;

    // 新しい版を出したとき、古い画面が残らない
    await ctx.route('**/index.html', async r => {
      const res = await r.fetch();
      const body = (await res.text()).replace('<title>現場マップ</title>', '<title>現場マップ（新しい版）</title>');
      r.fulfill({ response: res, body });
    });
    await page.reload();
    check('[電波] 新しい版を出すと、つぎに開いたときは新しい画面になる', (await page.title()) === '現場マップ（新しい版）');
    check('[電波] エラーなし', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  await browser.close();
  process.exit(summary() ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
