// 「住所さがしの履歴」「工事などの情報を新しく保つ」「行き方をえらぶ」のテスト
// 3つの視点：はじめて使う人・毎日使う人・わざと変な操作をする人
// 使い方：
//   1. このフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. べつの画面で    node tests/check-fresh.js
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const { check, measure, newPage, summary } = require('./helpers');
const APP = (process.env.APP_URL || 'http://127.0.0.1:8765/index.html') + '?test=1';
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const DAY = 24 * 60 * 60 * 1000;

// ===== 0. 計算だけ（画面なし） =====
{
  global.window = {};
  require('../js/freshness.js');
  const F = global.window.GenbaFresh;
  const now = new Date(2026, 11, 8, 12, 0).getTime();
  check('[0] 同じ日は「今日」', F.ago(now - 3 * 60 * 60 * 1000, now) === '今日');
  check('[0] 前の日は「きのう」', F.ago(now - DAY, now) === 'きのう');
  check('[0] 3日前', F.ago(now - 3 * DAY, now) === '3日前');
  check('[0] 65日前は「2か月前」', F.ago(now - 65 * DAY, now) === '2か月前');
  check('[0] 400日前は「1年前」', F.ago(now - 400 * DAY, now) === '1年前');
  check('[0] 日にちがないときは何も出さない', F.ago(undefined, now) === '' && F.ago(NaN, now) === '');
  check('[0] 「いつまで」をえらべるのは 工事・あぶない だけ', F.canExpire('🚧') && F.canExpire('⚠️') && !F.canExpire('🏢') && !F.canExpire('📍'));
  check('[0] 1週間・1か月', F.untilFrom('week', now) === now + 7 * DAY && F.untilFrom('month', now) === now + 30 * DAY && F.untilFrom('x', now) === null);
  check('[0] 期限なし（今までの記録）は「ふつう」', F.status({ id: 1 }, now) === 'ok');
  check('[0] 期限がすぎたら「終わったかも？」', F.status({ until: now - 1 }, now) === 'stale' && F.status({ until: now + 1 }, now) === 'ok');
  check('[0] 「もうない」が先', F.status({ until: now + DAY, endedAt: now }, now) === 'ended');
  check('[0] あやしい値はすてる', JSON.stringify(F.cleanFields({ untilKind: 'week', until: 'abc', checkedAt: -5, endedAt: now })) === JSON.stringify({ endedAt: now }));
  global.window.GenbaFresh = F;
  require('../js/backup.js');
  const B = global.window.GenbaBackup;
  const r = B.parse(JSON.stringify({ app: 'genba-map', records: [{ id: 1, lat: 35, lng: 139, text: 'a', icon: '🚧', untilKind: 'month', until: now, checkedAt: now, endedAt: 'x', extra: 'すてる' }] }));
  check('[0] 書き出したファイルを読むとき、「いつまで」「確かめた日」も引きつぐ', r.ok && r.records[0].untilKind === 'month' && r.records[0].until === now && r.records[0].checkedAt === now && !('endedAt' in r.records[0]) && !('extra' in r.records[0]), JSON.stringify(r.records && r.records[0]));
  delete global.window;
}

const HERE = { latitude: 35.6800, longitude: 139.7600 };
const GSI = {
  '東京駅': [{ geometry: { coordinates: [139.7671, 35.6812] }, properties: { title: '東京駅（見本）' } }],
  '上野駅': [{ geometry: { coordinates: [139.7774, 35.7138] }, properties: { title: '上野駅（見本）' } }],
  '品川駅': [{ geometry: { coordinates: [139.7387, 35.6285] }, properties: { title: '品川駅（見本）' } }],
  '新宿駅': [{ geometry: { coordinates: [139.7005, 35.6896] }, properties: { title: '新宿駅（見本）' } }]
};
async function fakeGsi(page, asked) {
  await page.route('https://msearch.gsi.go.jp/**', r => {
    const q = new globalThis.URL(r.request().url()).searchParams.get('q');
    asked.push(q);
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(GSI[q] || []) });
  });
}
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
const text = (page, sel) => page.textContent(sel);
const rec = async (page, id) => (await stored(page)).find(d => d.id === id);
async function cardOf(page, memo) {
  if (await page.isVisible('#card-close')) await page.click('#card-close');
  await page.click('#open-list');
  await page.fill('#search-input', memo);
  await page.click('.list-item');
  await page.waitForSelector('#point-card:not([hidden])');
}
async function searchPlace(page, q) {
  if (!(await page.isVisible('#place-sheet'))) {
    if (await page.isVisible('#card-close')) await page.click('#card-close');
    if (await page.isVisible('#found-close')) await page.click('#found-close');
    await page.click('#open-list');
    await page.click('#open-place');
  }
  await page.fill('#place-input', q);
  await page.click('#place-go');
  await page.waitForSelector('#place-items li');
  await page.click('#place-items li button');
  await page.waitForSelector('#found-panel:not([hidden])');
}
async function openPlaceEmpty(page) {
  if (await page.isVisible('#found-close')) await page.click('#found-close');
  if (await page.isVisible('#card-close')) await page.click('#card-close');
  await page.click('#open-list');
  await page.fill('#search-input', '');
  await page.click('#open-place');
}
const historyTitles = page => page.$$eval('#place-history-items .list-item-memo', els => els.map(e => e.textContent));

(async () => {
  const browser = await chromium.launch();
  const now = Date.now();

  // ===== 1回目：はじめて使う人 =====
  {
    const { ctx, page, errors } = await newPage(browser, { geolocation: HERE, permissions: ['geolocation'] });
    const asked = [];
    await fakeGsi(page, asked);
    await seed(page, [
      { id: now - 65 * DAY, lat: 35.6812, lng: 139.7671, text: '裏口（見本）', icon: '🏢', media: null, type: null, isFav: false },
      { id: now - 3 * DAY, lat: 35.6822, lng: 139.7681, text: '道路工事（見本）', icon: '🚧', media: null, type: null, isFav: false }
    ]);
    await page.goto(APP);
    await page.waitForSelector('.me-wrap');

    // ① 記録した日
    await cardOf(page, '裏口');
    check('[1] カードに「記録：2か月前」と出る', (await text(page, '#card-sub')).includes('記録：2か月前'), await text(page, '#card-sub'));
    check('[1] 工事・あぶない でない記録には「まだある・もうない」を出さない', await page.isHidden('#card-check'));
    await page.click('#card-close');
    await page.click('#open-list');
    await page.fill('#search-input', '');
    const listText = await text(page, '#list-items');
    check('[1] 一覧に「3日前に記録」「2か月前に記録」と出る', listText.includes('3日前に記録') && listText.includes('2か月前に記録'), listText);
    await page.click('#list-close');

    // ② 今までの工事の記録は「わからない」
    await cardOf(page, '道路工事');
    check('[1] 今までの工事の記録：「まだある」「もうない」が出る', await page.isVisible('#card-still') && await page.isVisible('#card-gone'));
    check('[1] 今までの工事の記録：期限なし（わからない）なので、注意は出ない', await page.isHidden('#card-fresh'));
    await measure(page, '1 工事のカード');
    await page.screenshot({ path: OUT + '/f1-card.png' });
    await page.click('#card-edit');
    check('[1] 今までの工事の記録：「いつまで？」は「わからない」がえらばれている', (await page.getAttribute('.until-choice[data-kind=""]', 'aria-checked')) === 'true');
    await page.click('#editor-cancel');

    // ② 新しく記録：工事をえらぶと「いつまで？」
    await page.click('#card-close');
    await page.click('#record-here');
    await page.waitForSelector('#editor:not([hidden])');
    check('[1] はじめのしるしでは「いつまで？」は出ない', await page.isHidden('#until-field'));
    await page.click('.icon-choice[aria-label="工事"]');
    check('[1] 「工事」をえらぶと「いつまで？」が出る', await page.isVisible('#until-field'));
    const ub = await page.$$eval('.until-choice', els => els.map(e => { const r = e.getBoundingClientRect(); return [e.textContent, Math.round(r.width), Math.round(r.height)]; }));
    check('[1] 「1週間」「1か月」「わからない」の3つ、56px 以上', ub.length === 3 && ub.every(x => x[2] >= 56 && x[1] >= 56), JSON.stringify(ub));
    check('[1] はじめは「わからない」', (await page.getAttribute('.until-choice[data-kind=""]', 'aria-checked')) === 'true');
    await page.click('.until-choice[data-kind="week"]');
    check('[1] えらぶと、いつまでかが文字で出る', (await text(page, '#until-now')).includes('までです'));
    await page.locator('#until-field').scrollIntoViewIfNeeded();
    await measure(page, '1 いつまで');
    await page.screenshot({ path: OUT + '/f1-until.png' });
    await page.fill('#memo-input', '水道工事。片がわ通行（見本）');
    await page.click('#editor-save');
    const made = (await stored(page)).find(d => d.text === '水道工事。片がわ通行（見本）');
    check('[1] 保存すると「1週間」で記録される', made && made.untilKind === 'week' && Math.abs(made.until - (Date.now() + 7 * DAY)) < 60000, JSON.stringify(made));
    check('[1] カードに「〇月〇日まで」と出る', (await text(page, '#card-fresh')).includes('まで'));

    // ③ 行き方をえらぶ
    await page.click('#card-go');
    check('[1] 「この場所へ行く」で「どうやって行きますか？」が出る', (await text(page, '#dialog-title')) === 'どうやって行きますか？');
    const modes = await page.$$eval('#dialog-buttons button', els => els.map(e => { const r = e.getBoundingClientRect(); return [e.textContent, e.className.includes('primary'), Math.round(r.height)]; }));
    check('[1] 「歩き」「自転車」「車」「電車・バス」「やめる」がある', modes.map(m => m[0]).join('/') === '🚶 歩き/🚲 自転車/🚗 車/🚃 電車・バス/やめる', JSON.stringify(modes));
    check('[1] 大きなボタン（56px 以上）', modes.every(m => m[2] >= 56));
    check('[1] はじめは、どれも同じ目立ち方', modes.every(m => !m[1]));
    check('[1] 乗りかえ・時刻は地図アプリにまかせることを書く', (await text(page, '#dialog-message')).includes('乗りかえや時刻は、地図アプリ'));
    await measure(page, '1 行き方');
    await page.screenshot({ path: OUT + '/f1-modes.png' });
    await page.click('#dialog-buttons button:text-matches("^🚃 電車・バス")');
    let op = await page.evaluate(() => window.__opened);
    check('[1] 「電車・バス」で Googleマップを電車・バスの道案内で開く', op.length === 1 && op[0].endsWith('&travelmode=transit'), op.join(' '));
    await page.click('#card-go');
    const again = await page.$$eval('#dialog-buttons button', els => els.map(e => [e.textContent, e.className.includes('primary')]));
    check('[1] 次は、前にえらんだ「電車・バス」が目立つ', again[3][0] === '🚃 電車・バス（前と同じ）' && again[3][1] && again.filter(x => x[1]).length === 1, JSON.stringify(again));
    check('[1] 前にえらんだ行き方に合わせてある', await page.evaluate(() => document.activeElement.textContent) === '🚃 電車・バス（前と同じ）');
    await page.click('#dialog-buttons button:text-is("やめる")');

    // ひとつめ：住所さがしの履歴
    await openPlaceEmpty(page);
    check('[1] 履歴がないときは「最近さがした住所」は出ない', await page.isHidden('#place-history'));
    check('[1] 「履歴に残す」ははじめ「残す」', await page.isChecked('#history-on'));
    check('[1] 履歴はこのスマホの中だけ、と書いてある', (await text(page, '.place-settings')).includes('このスマホの中だけ'));
    await searchPlace(page, '東京駅');
    await openPlaceEmpty(page);
    check('[1] さがす欄が空なら「最近さがした住所」が出る', await page.isVisible('#place-history') && (await historyTitles(page)).join() === '東京駅（見本）');
    check('[1] 履歴に「★ 記録する」と「消す」がある', await page.isVisible('#place-history-items button:text-is("★ 記録する")') && await page.isVisible('#place-history-items button:text-is("消す")'));
    await measure(page, '1 履歴');
    await page.screenshot({ path: OUT + '/f1-history.png' });
    const before = asked.length;
    await page.type('#place-input', '上野', { delay: 60 });
    check('[1] 文字を入れると履歴はかくれる（問い合わせもしない）', await page.isHidden('#place-history') && asked.length === before);
    await page.fill('#place-input', '');
    await page.dispatchEvent('#place-input', 'input');
    check('[1] 空にもどすと、また出る', await page.isVisible('#place-history'));
    check('[1] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ===== 2回目：毎日使う人 =====
  {
    const { ctx, page, errors } = await newPage(browser, { geolocation: HERE, permissions: ['geolocation'] });
    const asked = [];
    await fakeGsi(page, asked);
    const STALE = { id: now - 20 * DAY, lat: 35.6812, lng: 139.7671, text: '歩道工事（見本）', icon: '🚧', media: null, type: null, isFav: false, untilKind: 'week', until: now - 13 * DAY };
    const DANGER = { id: now - 40 * DAY, lat: 35.6802, lng: 139.7611, text: '段差あり（見本）', icon: '⚠️', media: null, type: null, isFav: false, untilKind: 'month', until: now - 10 * DAY };
    const GONE = { id: now - 50 * DAY, lat: 35.6806, lng: 139.7605, text: '仮の足場（見本）', icon: '🚧', media: null, type: null, isFav: false, endedAt: now - 2 * DAY };
    await seed(page, [STALE, DANGER, GONE], { genba_travel_mode: 'driving' });
    await page.goto(APP);
    await page.waitForSelector('.me-wrap');

    // 期限がすぎた印
    const pins = await page.$$eval('.leaflet-marker-icon:not(.me-wrap)', els => els.map(e => ({ label: e.getAttribute('aria-label'), status: (e.querySelector('.pin-status') || {}).textContent || '', faded: !!e.querySelector('.pin.is-faded') })));
    const stalePin = pins.find(p => p.label.includes('歩道工事'));
    check('[2] 期限がすぎた印は薄くなり、「終わったかも？」と文字で出る', stalePin && stalePin.faded && stalePin.status === '終わったかも？', JSON.stringify(stalePin));
    check('[2] 読み上げにも「終わったかも？」が入る', stalePin && stalePin.label.includes('（終わったかも？）'));
    const gonePin = pins.find(p => p.label.includes('仮の足場'));
    check('[2] 「もうない」で残した印は「もうない」と出る', gonePin && gonePin.faded && gonePin.status === 'もうない', JSON.stringify(gonePin));
    await measure(page, '2 地図（終わったかも？）');
    await page.screenshot({ path: OUT + '/f2-map.png' });
    await page.click('#open-list');
    check('[2] 一覧にも「終わったかも？」「もうない」と出る', (await text(page, '#list-items')).includes('⏰ 終わったかも？') && (await text(page, '#list-items')).includes('✖ もうない'));
    await page.click('#list-close');

    // まだある
    await cardOf(page, '歩道工事');
    check('[2] カードに「終わったかも？」と、どうすればいいかが出る', (await text(page, '#card-fresh')).includes('終わったかも？') && await page.isVisible('#card-still') && await page.isVisible('#card-gone'));
    await measure(page, '2 終わったかも？のカード');
    await page.screenshot({ path: OUT + '/f2-card.png' });
    await page.click('#card-still');
    let r = await rec(page, STALE.id);
    check('[2] 「まだある」で確かめた日が今日になる', Math.abs(r.checkedAt - Date.now()) < 60000);
    check('[2] 「まだある」で、期限も今日から1週間にもどる', Math.abs(r.until - (Date.now() + 7 * DAY)) < 60000 && r.untilKind === 'week');
    check('[2] カードに「確かめた：今日」と出て、注意は消える', (await text(page, '#card-sub')).includes('確かめた：今日') && !(await text(page, '#card-fresh')).includes('終わったかも'));
    check('[2] 地図の印も、ふつうにもどる', await page.evaluate(id => !document.querySelector('.leaflet-marker-icon[aria-label*="歩道工事"] .pin-status'), STALE.id));
    check('[2] メモ・しるし・場所はそのまま', r.text === STALE.text && r.icon === STALE.icon && r.lat === STALE.lat && r.id === STALE.id);

    // もうない → 残しておく
    await cardOf(page, '段差あり');
    await page.click('#card-gone');
    check('[2] 「もうない」で「記録を消す」「残しておく」をえらべる', await page.isVisible('#dialog-buttons button:text-is("記録を消す")') && await page.isVisible('#dialog-buttons button:text-is("残しておく")'));
    await measure(page, '2 もうない');
    await page.click('#dialog-buttons button:text-is("残しておく")');
    r = await rec(page, DANGER.id);
    check('[2] 「残しておく」で、記録は残り「もうない」になる', r && typeof r.endedAt === 'number' && (await text(page, '#card-fresh')).includes('もうない'));
    // もうない → 記録を消す（確認つき）
    await page.click('#card-gone');
    await page.click('#dialog-buttons button:text-is("記録を消す")');
    check('[2] 「記録を消す」の前に確認が出る', (await text(page, '#dialog-title')) === 'この記録を消しますか？');
    await page.click('#dialog-buttons button:text-is("やめる")');
    check('[2] 確認で「やめる」なら消えない', !!(await rec(page, DANGER.id)));
    await page.click('#card-gone');
    await page.click('#dialog-buttons button:text-is("記録を消す")');
    await page.click('#dialog-buttons button:text-is("消す")');
    check('[2] 確認で「消す」と消える', !(await rec(page, DANGER.id)) && (await stored(page)).length === 2);
    // もうない の記録に「まだある」
    await cardOf(page, '仮の足場');
    await page.click('#card-still');
    check('[2] 「もうない」の記録も「まだある」でもどせる', !('endedAt' in (await rec(page, GONE.id))));

    // 前にえらんだ行き方（車）
    await page.click('#card-go');
    check('[2] 前にえらんだ「車」が目立つ', (await page.getAttribute('#dialog-buttons button:text-matches("^🚗 車")', 'class')).includes('button-primary'));
    await page.click('#dialog-buttons button:text-matches("^🚲 自転車")');
    const op = await page.evaluate(() => window.__opened);
    check('[2] 自転車で開く', op[0].endsWith('&travelmode=bicycling'), op.join(' '));
    check('[2] 次は「自転車」を覚えている', await page.evaluate(() => localStorage.getItem('genba_travel_mode')) === 'bicycling');

    // 履歴は3つまで・新しい順・同じものは1つ
    for (const q of ['東京駅', '上野駅', '品川駅', '新宿駅']) await searchPlace(page, q);
    await openPlaceEmpty(page);
    check('[2] 履歴は3つまで、新しい順', (await historyTitles(page)).join() === '新宿駅（見本）,品川駅（見本）,上野駅（見本）', (await historyTitles(page)).join());
    await page.click('#place-history-items .list-item >> nth=2');
    await openPlaceEmpty(page);
    check('[2] 履歴からえらぶと、いちばん上にうつる（同じものは1つ）', (await historyTitles(page)).join() === '上野駅（見本）,新宿駅（見本）,品川駅（見本）', (await historyTitles(page)).join());
    // 消す
    await page.click('#place-history-items li >> nth=1 >> button:text-is("消す")');
    check('[2] 「消す」でその1つだけ消える', (await historyTitles(page)).join() === '上野駅（見本）,品川駅（見本）');
    // ★記録する
    await page.click('#place-history-items li >> nth=0 >> button:text-is("★ 記録する")');
    await page.waitForSelector('#editor:not([hidden])');
    check('[2] 「★ 記録する」で、お気に入りにした記録の画面が開く（まだ保存しない）', await page.isChecked('#fav-check') && (await text(page, '#editor-title')) === 'さがした場所を記録する' && (await stored(page)).length === 2);
    await page.click('#editor-save');
    const fav = (await stored(page)).find(d => d.lat === 35.7138);
    check('[2] 保存すると、★お気に入りでその場所に記録される', fav && fav.isFav === true && fav.lng === 139.7774);
    check('[2] 書き出すファイルに、履歴は入らない', !(await page.evaluate(() => JSON.stringify(window.GenbaBackup.build(JSON.parse(localStorage.getItem('field_archive_v5')), [])).includes('品川'))));
    check('[2] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // iPhone：Appleマップでも同じ行き方
  {
    const { ctx, page } = await newPage(browser, { ...devices['iPhone 13'] });
    await seed(page, [{ id: now - DAY, lat: 35.6812, lng: 139.7671, text: '裏口（見本）', icon: '🏢', media: null, type: null, isFav: false }]);
    await page.goto(APP);
    await page.waitForSelector('#map .leaflet-marker-icon');
    const urls = [];
    for (const m of ['🚶 歩き', '🚲 自転車', '🚗 車', '🚃 電車・バス']) {
      await page.click('.leaflet-marker-icon:not(.me-wrap)');
      await page.click('#card-go');
      await page.click(`#dialog-buttons button:text-matches("^${m}")`);
      check(`[iPhone] ${m}：つぎに Googleマップか Appleマップかをえらぶ`, await page.isVisible('#dialog-buttons button:text-is("Appleマップ")'));
      await page.click('#dialog-buttons button:text-is("Appleマップ")');
      await page.click('#card-close');
    }
    const op = await page.evaluate(() => window.__opened);
    check('[iPhone] Appleマップ：歩き', op[0] === 'https://maps.apple.com/?daddr=35.681200%2C139.767100&dirflg=w', op[0]);
    check('[iPhone] Appleマップ：自転車', op[1] === 'https://maps.apple.com/directions?destination=35.681200%2C139.767100&mode=cycling', op[1]);
    check('[iPhone] Appleマップ：車', op[2] === 'https://maps.apple.com/?daddr=35.681200%2C139.767100&dirflg=d', op[2]);
    check('[iPhone] Appleマップ：電車・バス', op[3] === 'https://maps.apple.com/?daddr=35.681200%2C139.767100&dirflg=r', op[3]);
    await ctx.close();
  }

  // ===== 3回目：わざと変な操作をする人 =====
  {
    const { ctx, page, errors } = await newPage(browser, { viewport: { width: 320, height: 640 } });
    const asked = [];
    await fakeGsi(page, asked);
    const OLD = { id: now - 30 * DAY, lat: 35.6812, lng: 139.7671, text: 'あやしい値（見本）', icon: '🚧', media: null, type: null, isFav: false, untilKind: 'year', until: 'あした', checkedAt: 'x' };
    const STALE = { id: now - 20 * DAY, lat: 35.6822, lng: 139.7681, text: '期限すぎ（見本）', icon: '⚠️', media: null, type: null, isFav: false, untilKind: 'week', until: now - 13 * DAY };
    await seed(page, [OLD, STALE], {
      genba_travel_mode: 'ロケット',
      genba_place_history: JSON.stringify([{ title: '東京駅（見本）', lat: 35.6812, lng: 139.7671 }, { title: '<b>あやしい</b>', lat: 'x', lng: 1 }, null, 5, { title: '海外', lat: 48.8, lng: 2.3 }])
    });
    await page.goto(APP);
    await page.waitForSelector('#map .leaflet-marker-icon');
    check('[3] あやしい値の記録も、ふつうに地図に出る（こわれない）', (await page.locator('.leaflet-marker-icon:not(.me-wrap)').count()) === 2);
    await cardOf(page, 'あやしい値');
    check('[3] あやしい値の記録は「わからない」あつかい（注意なし）', await page.isHidden('#card-fresh'));
    // 行き方：覚えている値がへん
    await page.click('#card-go');
    check('[3] 覚えている行き方がへんでも、こわれない（どれも目立たせない）', (await page.$$eval('#dialog-buttons .button-primary', e => e.length)) === 0);
    await measure(page, '3 幅320 行き方');
    await page.screenshot({ path: OUT + '/f3-modes-320.png' });
    await page.click('#dialog-buttons button:text-is("やめる")');
    check('[3] 「やめる」なら何も開かない', (await page.evaluate(() => window.__opened.length)) === 0);

    // 期限すぎの記録を直す：「いつまで」にさわらなければ期限はそのまま
    await cardOf(page, '期限すぎ');
    await measure(page, '3 幅320 終わったかも？のカード');
    await page.screenshot({ path: OUT + '/f3-card-320.png' });
    await page.click('#card-edit');
    check('[3] 直す画面に「いまは〇月〇日まで（すぎています）」', (await text(page, '#until-now')).includes('すぎています'));
    await page.fill('#memo-input', '期限すぎ・メモだけ直す（見本）');
    await page.click('#editor-save');
    let r = await rec(page, STALE.id);
    check('[3] メモだけ直しても、期限は勝手にのびない', r.until === STALE.until && r.untilKind === 'week');
    // 工事 → ビル にかえると、いつまでは消える
    await page.click('#card-edit');
    await page.click('.until-choice[data-kind="month"]');
    await page.click('.icon-choice[aria-label="ビル"]');
    check('[3] 工事・あぶない 以外にかえると「いつまで？」はかくれる', await page.isHidden('#until-field'));
    await page.click('#editor-save');
    r = await rec(page, STALE.id);
    check('[3] 工事・あぶない 以外で保存すると、いつまでは消える', !('until' in r) && !('untilKind' in r) && r.icon === '🏢');
    // 「いつまで」だけ変えて、やめる → 確認が出る
    await page.click('#card-close');
    await page.click('#map', { position: { x: 150, y: 250 } });
    await page.waitForSelector('#editor:not([hidden])');
    await page.click('.icon-choice[aria-label="あぶない"]');
    await page.click('.until-choice[data-kind="week"]');
    await page.click('#editor-cancel');
    check('[3] 「いつまで」をえらんでから「やめる」と、保存しないか確認が出る', (await text(page, '#dialog-title')) === '保存しないで、もどりますか？');
    await page.click('#dialog-buttons button:text-is("保存しないでもどる")');
    check('[3] 保存しないでもどれば、記録はふえない', (await stored(page)).length === 2);

    // 履歴：こわれた中身はすてる
    await openPlaceEmpty(page);
    check('[3] こわれた履歴は出さず、使えるものだけ出す', (await historyTitles(page)).join() === '東京駅（見本）', (await historyTitles(page)).join());
    // 残さない（履歴があるとき）→ 残しておく
    await page.uncheck('#history-on');
    check('[3] 「残さない」にすると「今までの履歴も消しますか？」と聞く', (await text(page, '#dialog-title')) === '今までの履歴も消しますか？');
    await measure(page, '3 幅320 履歴を消す？');
    await page.click('#dialog-buttons button:text-is("残しておく")');
    check('[3] 「残しておく」なら、今までの履歴は残る', (await historyTitles(page)).length === 1 && !(await page.isChecked('#history-on')));
    await searchPlace(page, '上野駅');
    await openPlaceEmpty(page);
    check('[3] 「残さない」の間は、さがしても履歴はふえない', (await historyTitles(page)).join() === '東京駅（見本）');
    check('[3] 「残さない」は、次に開いても同じ', !(await page.isChecked('#history-on')));
    // 残す → 残さない → 消す
    await page.check('#history-on');
    await page.uncheck('#history-on');
    await page.click('#dialog-buttons button:text-is("消す")');
    check('[3] 「消す」なら、今までの履歴も消える（スマホの中からも）', await page.isHidden('#place-history') && await page.evaluate(() => localStorage.getItem('genba_place_history') === null));
    // 履歴が空のときに「残さない」→ 聞かない
    await page.check('#history-on');
    await page.uncheck('#history-on');
    check('[3] 履歴が空なら、聞かずに「残さない」になる', await page.isHidden('#dialog'));
    // 全部消す：確認つき
    await page.check('#history-on');
    await searchPlace(page, '品川駅');
    await searchPlace(page, '新宿駅');
    await openPlaceEmpty(page);
    await page.click('#history-clear');
    check('[3] 「履歴を全部消す」の前に確認が出る', (await text(page, '#dialog-title')) === '履歴を全部消しますか？');
    await page.click('#dialog-buttons button:text-is("やめる")');
    check('[3] 確認で「やめる」なら消えない', (await historyTitles(page)).length === 2);
    await page.click('#history-clear');
    await page.click('#dialog-buttons button:text-is("全部消す")');
    check('[3] 「全部消す」で全部消える。記録は消えない', await page.isHidden('#place-history') && (await stored(page)).length === 2);
    check('[3] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // パソコン
  {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
    await seed(page, [{ id: now - 20 * DAY, lat: 35.6812, lng: 139.7671, text: '期限すぎ（見本）', icon: '🚧', media: null, type: null, isFav: false, untilKind: 'week', until: now - DAY }],
      { genba_place_history: JSON.stringify([{ title: '東京駅（見本）', lat: 35.6812, lng: 139.7671 }]) });
    await page.goto(APP);
    await page.waitForSelector('#map .leaflet-marker-icon');
    await measure(page, 'パソコン 地図');
    await page.click('.leaflet-marker-icon:not(.me-wrap)');
    await measure(page, 'パソコン カード');
    await page.click('#card-go');
    await measure(page, 'パソコン 行き方');
    await page.click('#dialog-buttons button:text-is("やめる")');
    await page.click('#card-close');
    await openPlaceEmpty(page);
    await measure(page, 'パソコン 履歴');
    await ctx.close();
  }

  await browser.close();
  // NG が1つでもあれば、失敗として終わる（GitHub での自動テストで気づけるように）
  process.exit(summary() ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
