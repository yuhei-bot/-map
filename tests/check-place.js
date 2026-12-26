// 「住所・駅名で地図をさがす」のテスト（国土地理院の住所検索を、にせものの答えに置きかえて試す）
// 3つの視点：はじめて使う人・毎日使う人・わざと変な操作をする人（止まっている・電波なし・へんな答え・連打）
// 使い方：
//   1. このフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. べつの画面で    node tests/check-place.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { check, measure, newPage, summary } = require('./helpers');
const APP = process.env.APP_URL || 'http://127.0.0.1:8765/index.html';
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

// ===== 0. 答えの取り出し（画面なし） =====
{
  global.window = {};
  require('../js/address.js');
  const A = global.window.GenbaAddress;
  const f = (lng, lat, title) => ({ geometry: { coordinates: [lng, lat], type: 'Point' }, type: 'Feature', properties: { title } });
  check('[0] ふつうの答えを取り出す', JSON.stringify(A.parse([f(139.7671, 35.6812, '東京駅')])) === JSON.stringify([{ title: '東京駅', lat: 35.6812, lng: 139.7671 }]));
  check('[0] 日本の外・数字でない場所はすてる', A.parse([f(0, 0, 'A'), f('x', 35, 'B'), f(139, 35, 'C')]).length === 1);
  check('[0] 名前がないものはすてる', A.parse([f(139, 35, ''), { geometry: { coordinates: [139, 35] } }]).length === 0);
  check('[0] 同じものは1つにする', A.parse([f(139, 35, 'A'), f(139, 35, 'A')]).length === 1);
  check('[0] 多くても10件まで', A.parse(Array.from({ length: 30 }, (_, i) => f(139 + i / 100, 35, '場所' + i))).length === 10);
  check('[0] 配列でない答えは「こわれている」とする', A.parse({ error: 1 }) === null && A.parse(null) === null);
  check('[0] 出どころは国土地理院', A.SOURCE === '住所のさがし方：国土地理院' && A.ENDPOINT.startsWith('https://msearch.gsi.go.jp/'));
  delete global.window;
}

const HERE = { latitude: 35.6800, longitude: 139.7600 }; // 架空の「いまの場所」
const SAMPLE = [
  { id: 1700000000000, lat: 35.6812, lng: 139.7671, text: '搬入口（見本）', icon: '🚛', media: null, type: null, isFav: false }
];
const FEATURES = {
  '東京駅': [
    { geometry: { coordinates: [139.7671, 35.6812], type: 'Point' }, type: 'Feature', properties: { addressCode: '', title: '東京駅（見本）' } },
    { geometry: { coordinates: [139.7700, 35.6830], type: 'Point' }, type: 'Feature', properties: { addressCode: '', title: '東京駅前（見本）' } }
  ],
  '丸の内': [{ geometry: { coordinates: [139.7640, 35.6820], type: 'Point' }, type: 'Feature', properties: { addressCode: '', title: '千代田区丸の内一丁目（見本）' } }],
  'へん': [
    { geometry: { coordinates: [139.70, 35.60], type: 'Point' }, type: 'Feature', properties: { title: '<img src=x onerror="window.__xss=1">' } },
    { geometry: { coordinates: [2.35, 48.85], type: 'Point' }, type: 'Feature', properties: { title: '外国' } }
  ]
};
function seed(page) {
  return page.addInitScript(r => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('field_archive_v5', JSON.stringify(r));
    localStorage.setItem('genba_location_explained', '1');
  }, SAMPLE);
}
// 国土地理院のかわり。mode で止める・遅らせる・こわれた答えを返す
async function fakeGsi(page, state) {
  await page.route('https://msearch.gsi.go.jp/**', async r => {
    const q = new globalThis.URL(r.request().url()).searchParams.get('q');
    state.asked.push(q);
    if (state.mode === 'down') return r.fulfill({ status: 503, body: 'down' });
    if (state.mode === 'abort') return r.abort('connectionrefused');
    if (state.mode === 'broken') return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{こわれた' });
    if (state.mode === 'slow') await new Promise(res => setTimeout(res, 800));
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(FEATURES[q] || []) });
  });
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('field_archive_v5') || '[]'));
const text = (page, sel) => page.textContent(sel);
const DOWN = '今は住所でさがせません。地図を動かして、場所をおして記録できます。';
async function openPlace(page) {
  await page.click('#open-list');
  await page.click('#open-place');
  await page.waitForSelector('#place-sheet:not([hidden])');
}
async function searchFor(page, q) {
  await page.fill('#place-input', q);
  await page.click('#place-go');
  await page.waitForFunction(() => !document.getElementById('place-go').disabled);
}

(async () => {
  const browser = await chromium.launch();

  // ===== 1回目：はじめて使う人 =====
  {
    const { ctx, page, errors } = await newPage(browser, { geolocation: HERE, permissions: ['geolocation'] });
    const state = { asked: [], mode: 'ok' };
    await fakeGsi(page, state);
    await seed(page);
    await page.goto(APP + '?test=1');
    await page.waitForSelector('.me-wrap');
    await page.click('#open-list');
    check('[1] 一覧に「住所・駅名で地図をさがす」がある', await page.isVisible('#open-place'));
    await page.click('#open-place');
    check('[1] さがす画面に、出どころ「住所のさがし方：国土地理院」が書いてある', (await text(page, '#place-sheet')).includes('住所のさがし方：国土地理院'));
    await page.type('#place-input', '東京駅', { delay: 80 });
    await page.waitForTimeout(500);
    check('[1] 文字を入れている間は、問い合わせない（候補も出さない）', state.asked.length === 0 && (await page.$$('#place-items li')).length === 0);
    await measure(page, '1 さがす画面');
    await page.screenshot({ path: OUT + '/p1-sheet.png' });
    await page.click('#place-go');
    await page.waitForSelector('#place-items li');
    check('[1] 「さがす」をおすと、1回だけ問い合わせる', state.asked.length === 1 && state.asked[0] === '東京駅');
    check('[1] 見つかった場所が、名前と距離つきで出る', (await page.$$('#place-items li')).length === 2 && (await text(page, '#place-items')).includes('まっすぐで'));
    await measure(page, '1 さがした結果');
    await page.screenshot({ path: OUT + '/p1-results.png' });
    await page.click('#place-items li >> nth=0 >> button');
    check('[1] えらぶと地図にもどり、さがした場所が出る', await page.isHidden('#place-sheet') && await page.isHidden('#list-sheet') && await page.isVisible('#found-panel') && await page.isVisible('.found-pin'));
    check('[1] 下に場所の名前と出どころが出る', (await text(page, '#found-title')) === '東京駅（見本）' && (await text(page, '#found-panel')).includes('国土地理院'));
    const c = await page.evaluate(() => window.__genba.center());
    check('[1] 地図が、その場所に動く（下のまとまりにかくれない）', Math.abs(c.lng - 139.7671) < 0.001 && c.zoom === 17, JSON.stringify(c));
    check('[1] いちばん目立つのは「ここを記録する」', (await page.getAttribute('#found-record', 'class')).includes('button-primary') && !(await page.getAttribute('#found-go', 'class')).includes('button-primary'));
    await measure(page, '1 さがした場所');
    await page.screenshot({ path: OUT + '/p1-found.png' });
    await page.click('#found-record');
    await page.waitForSelector('#editor:not([hidden])');
    const ed = await page.evaluate(() => window.__genba.editor());
    check('[1] 「ここを記録する」で、その場所の記録の画面が開く', (await text(page, '#editor-title')) === 'さがした場所を記録する' && ed.lat === 35.6812 && ed.lng === 139.7671, JSON.stringify(ed));
    check('[1] まだ保存はしない', (await stored(page)).length === 1);
    await page.fill('#memo-input', '駅の北口（見本）');
    await page.click('#editor-save');
    const saved = (await stored(page)).find(d => d.text === '駅の北口（見本）');
    check('[1] 保存すると、さがした場所で記録される', saved && saved.lat === 35.6812 && saved.lng === 139.7671);
    check('[1] さがした場所のしるしは消える', await page.isHidden('.found-pin'));
    check('[1] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ===== 2回目：毎日使う人 =====
  {
    const { ctx, page, errors } = await newPage(browser, { geolocation: HERE, permissions: ['geolocation'] });
    const state = { asked: [], mode: 'ok' };
    await fakeGsi(page, state);
    await seed(page);
    await page.goto(APP + '?test=1');
    await page.waitForSelector('.me-wrap');
    // 自分の記録で見つからない → 住所さがしへ
    await page.click('#open-list');
    await page.fill('#search-input', '丸の内');
    check('[2] 記録で見つからないとき、住所・駅名でさがせることを書く', (await text(page, '#list-items')).includes('住所・駅名で地図をさがす'));
    await page.click('#open-place');
    check('[2] 記録をさがした言葉が、そのまま入っている', (await page.inputValue('#place-input')) === '丸の内');
    await page.press('#place-input', 'Enter');
    await page.waitForSelector('#place-items li');
    check('[2] Enter キーでもさがせる（1回だけ）', state.asked.length === 1 && (await page.$$('#place-items li')).length === 1);
    await page.click('#place-items li button');
    check('[2] いまの場所からの距離が出る', (await text(page, '#found-distance')).includes('いまの場所から'));
    await page.click('#found-go');
    await page.click('#dialog-buttons button:has-text("電車・バス")');
    const op = await page.evaluate(() => window.__opened);
    check('[2] 「この場所へ行く」で道案内を開く', op.length === 1 && op[0].includes('google.com/maps/dir') && op[0].includes('35.682000'), op.join(' '));
    await page.click('#found-close');
    check('[2] 「とじる」で元の画面にもどり、しるしも消える', await page.isHidden('#found-panel') && await page.isVisible('#record-here') && await page.isHidden('.found-pin'));
    // 地図をおしても、さがした場所の画面はとじる（記録の画面は開かない）
    await page.click('#open-list');
    await page.click('#open-place');
    await searchFor(page, '東京駅');
    await page.click('#place-items li >> nth=1 >> button');
    await page.click('#map', { position: { x: 60, y: 200 } });
    check('[2] 地図をおすと、さがした場所の画面はとじる（記録の画面は開かない）', await page.isHidden('#found-panel') && await page.isHidden('#editor') && await page.isVisible('#record-here'));
    // 自分の記録のしるしをおすと、カードにかわる（重ならない）
    await page.click('#open-list');
    await page.click('#open-place');
    await searchFor(page, '東京駅');
    await page.click('#place-items li >> nth=0 >> button');
    await page.click('.leaflet-marker-icon:not(.me-wrap):not(.found-pin) >> nth=0', { position: { x: 28, y: 44 } });
    check('[2] 記録のしるしをおすと、カードだけが出る（重ならない）', await page.isVisible('#point-card') && await page.isHidden('#found-panel') && await page.isHidden('.found-pin'));
    check('[2] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ===== 3回目：わざと変な操作をする人 =====
  {
    const { ctx, page, errors } = await newPage(browser, { viewport: { width: 320, height: 640 } });
    const state = { asked: [], mode: 'ok' };
    await fakeGsi(page, state);
    await seed(page);
    await page.goto(APP + '?test=1');
    await page.waitForSelector('#map .leaflet-marker-icon');
    await openPlace(page);
    // 空のまま
    await page.click('#place-go');
    check('[3] 空のままおすと、問い合わせずに入れ方を出す', state.asked.length === 0 && (await text(page, '#place-status')).includes('入れてから'));
    // 見つからない
    await searchFor(page, 'ああああ');
    check('[3] 見つからないと、ほかの方法を出す', (await text(page, '#place-status')).includes('見つかりませんでした') && (await text(page, '#place-status')).includes('場所をおして記録できます'));
    // 連打
    state.mode = 'slow'; state.asked.length = 0;
    await page.fill('#place-input', '東京駅');
    await page.click('#place-go');
    await page.click('#place-go', { force: true }).catch(() => {});
    await page.press('#place-input', 'Enter');
    check('[3] さがしている間は「さがしています」と出て、ボタンはおせない', (await text(page, '#place-go')).includes('さがしています') && await page.isDisabled('#place-go'));
    await page.waitForSelector('#place-items li');
    check('[3] 何度おしても、問い合わせは1回だけ', state.asked.length === 1, String(state.asked.length));
    // 止まっている
    for (const [mode, label] of [['down', 'サービスが止まっている'], ['abort', 'つながらない'], ['broken', 'こわれた答え']]) {
      state.mode = mode;
      await searchFor(page, '東京駅');
      check(`[3] ${label}：「${DOWN}」`, (await text(page, '#place-status')) === DOWN, await text(page, '#place-status'));
      check(`[3] ${label}：前の結果は消える`, (await page.$$('#place-items li')).length === 0);
    }
    await measure(page, '3 幅320 止まっている');
    await page.screenshot({ path: OUT + '/p3-down.png' });
    // へんな答え（日本の外・あやしい名前）
    state.mode = 'ok';
    await searchFor(page, 'へん');
    check('[3] 日本の外の場所は出さない', (await page.$$('#place-items li')).length === 1);
    check('[3] あやしい名前も、ただの文字として出す', (await text(page, '#place-items')).includes('<img') && await page.evaluate(() => window.__xss === undefined));
    // 電波なし
    await ctx.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    state.asked.length = 0;
    await searchFor(page, '東京駅');
    check('[3] 電波がないと、問い合わせずに「今は住所でさがせません」', state.asked.length === 0 && (await text(page, '#place-status')) === DOWN);
    // 住所さがしがだめでも、記録はこわれない・ほかの機能は使える
    await page.click('#place-close');
    await page.click('#list-close');
    await page.click('#map', { position: { x: 100, y: 250 } });
    await page.waitForSelector('#editor:not([hidden])');
    await page.fill('#memo-input', '住所でさがせない日の記録（見本）');
    await page.click('#editor-save');
    check('[3] 住所でさがせなくても、地図をおして記録できる', (await stored(page)).length === 2 && (await stored(page))[0].text === SAMPLE[0].text);
    // Esc でとじる
    await ctx.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    if (await page.isVisible('#card-close')) await page.click('#card-close');
    await openPlace(page);
    await page.keyboard.press('Escape');
    check('[3] Esc で、さがす画面をとじられる', await page.isHidden('#place-sheet'));
    check('[3] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // パソコン
  {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
    const state = { asked: [], mode: 'ok' };
    await fakeGsi(page, state);
    await seed(page);
    await page.goto(APP + '?test=1');
    await page.waitForSelector('#map .leaflet-marker-icon');
    await openPlace(page);
    await searchFor(page, '東京駅');
    await measure(page, 'パソコン さがした結果');
    await page.click('#place-items li >> nth=0 >> button');
    await measure(page, 'パソコン さがした場所');
    await page.screenshot({ path: OUT + '/p-pc-found.png' });
    await ctx.close();
  }

  await browser.close();
  // NG が1つでもあれば、失敗として終わる（GitHub での自動テストで気づけるように）
  process.exit(summary() ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
