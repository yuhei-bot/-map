const { chromium } = require('playwright');
// 画面のテスト（3つの視点：はじめて使う人・毎日使う人・わざと変な操作をする人）
// 使い方：
//   1. このフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. べつの画面で    node tests/check-screens.js
// 画面の写真は tests/shots/ に出る（GitHub には入れない）
const URL = process.env.APP_URL || 'http://127.0.0.1:8765/index.html';
const OUT = require('path').join(__dirname, 'shots');
require('fs').mkdirSync(OUT, { recursive: true });

const results = [];
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'OK  ' : 'NG  ') + name + (detail ? '  ' + detail : '')); }

// 見えている文字・ボタンの大きさと色の差を測る
async function measure(page, label) {
  const r = await page.evaluate(() => {
    function lum(c) {
      const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null;
      const p = m[1].split(',').map(Number);
      const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return { L: 0.2126 * f(p[0]) + 0.7152 * f(p[1]) + 0.0722 * f(p[2]), a: p[3] === undefined ? 1 : p[3] };
    }
    function bgOf(el) {
      while (el) {
        const c = getComputedStyle(el).backgroundColor;
        const l = lum(c); if (l && l.a > 0.9) return l.L;
        el = el.parentElement;
      }
      return 1;
    }
    function visible(el) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      if (r.bottom < 0 || r.top > innerHeight) return false;
      const s = getComputedStyle(el);
      return s.visibility !== 'hidden' && s.display !== 'none';
    }
    const small = [], lowContrast = [], smallTargets = [], overflow = [], overlaps = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (!n.textContent.trim()) continue;
      const el = n.parentElement;
      if (!visible(el) || el.closest('.leaflet-tile-container')) continue;
      const s = getComputedStyle(el);
      const fs = parseFloat(s.fontSize);
      if (fs < 13) small.push(fs + 'px:' + n.textContent.trim().slice(0, 15));
      if (el.closest('.pin')) continue; // 絵文字のしるし
      const fg = lum(s.color); const bg = bgOf(el);
      const ratio = (Math.max(fg.L, bg) + 0.05) / (Math.min(fg.L, bg) + 0.05);
      if (ratio < 4.5) lowContrast.push(ratio.toFixed(2) + ':' + n.textContent.trim().slice(0, 15));
    }
    const minFont = [];
    document.querySelectorAll('button, a, input, textarea, label.check-row, .leaflet-marker-icon:not(.me-wrap)').forEach(el => {
      if (!visible(el) || el.type === 'file' || el.closest('label.check-row') !== el && el.closest('label.check-row')) return; // チェックの四角は、行全体が押せる場所
      const r = el.getBoundingClientRect();
      const name = (el.textContent || el.getAttribute('aria-label') || el.id || el.tagName).trim().slice(0, 15);
      if (el.tagName === 'A') { if (r.height < 44 && el.parentElement.getBoundingClientRect().height < 44) smallTargets.push(Math.round(r.width) + 'x' + Math.round(r.height) + ':' + name); return; }
      if (r.width < 44 || r.height < 44) smallTargets.push(Math.round(r.width) + 'x' + Math.round(r.height) + ':' + name);
      if (el.tagName === 'BUTTON' && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) overflow.push(name);
    });
    // 押せるもの同士が重なっていないか
    const btns = [...document.querySelectorAll('button')].filter(visible).filter(b => !b.closest('.leaflet-container'));
    const topLayer = el => el.closest('#dialog:not([hidden])') ? 3 : el.closest('.sheet:not([hidden])') ? 2 : 1;
    const maxLayer = Math.max(...btns.map(topLayer));
    const front = btns.filter(b => topLayer(b) === maxLayer);
    for (let i = 0; i < front.length; i++) for (let j = i + 1; j < front.length; j++) {
      const a = front[i].getBoundingClientRect(), c = front[j].getBoundingClientRect();
      if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1) overlaps.push(front[i].textContent.trim().slice(0, 8) + '×' + front[j].textContent.trim().slice(0, 8));
    }
    const main = document.getElementById('record-here').getBoundingClientRect();
    return { small, lowContrast, smallTargets, overflow, overlaps, mainH: main.height, hintPx: parseFloat(getComputedStyle(document.querySelector('.hint')).fontSize) };
  });
  check(`[${label}] 13px より小さい文字がない`, r.small.length === 0, r.small.join(' / '));
  check(`[${label}] 色の差 4.5倍以上`, r.lowContrast.length === 0, r.lowContrast.join(' / '));
  check(`[${label}] 押す場所 44px 以上`, r.smallTargets.length === 0, r.smallTargets.join(' / '));
  check(`[${label}] ボタンの文字がはみ出さない`, r.overflow.length === 0, r.overflow.join(' / '));
  check(`[${label}] ボタン同士が重ならない`, r.overlaps.length === 0, r.overlaps.join(' / '));
  return r;
}

async function newPage(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, locale: 'ja-JP', ...opts });
  const page = await ctx.newPage();
  // 地図の画像は外から読むので、テストでは止めておく（電波が弱い場所と同じ状態）
  await page.route('**/tile.openstreetmap.org/**', r => r.abort());
  // 道案内でほかのアプリを開くかわりに、開こうとしたアドレスを覚えておく
  await page.addInitScript(() => { window.__opened = []; window.open = u => { window.__opened.push(u); return {}; }; });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
  return { ctx, page, errors };
}

(async () => {
  const browser = await chromium.launch();

  // ===== 1回目：はじめて使う作業員 =====
  {
    const { ctx, page, errors } = await newPage(browser, { geolocation: { latitude: 35.0, longitude: 135.0 }, permissions: ['geolocation'] });
    await page.goto(URL);
    await page.screenshot({ path: OUT + '/1-start.png' });
    const m = await measure(page, '1 最初の画面');
    check('[1] 「いまの場所を記録する」が 56px 以上', m.mainH >= 56, m.mainH + 'px');
    check('[1] 「地図をおしても…」の文字が 16px 以上', m.hintPx >= 16, m.hintPx + 'px');
    await page.click('#record-here');
    check('[1] はじめに位置情報の説明が出る', await page.isVisible('text=位置情報を使います'));
    await page.screenshot({ path: OUT + '/1-explain.png' });
    await page.click('text=つづける');
    await page.waitForSelector('#editor:not([hidden])');
    check('[1] 記録する画面が開く', (await page.textContent('#editor-title')) === 'いまの場所を記録する');
    await measure(page, '1 記録する画面');
    await page.screenshot({ path: OUT + '/1-editor.png', fullPage: true });
    await page.click('.icon-choice:has-text("工事")');
    await page.fill('#memo-input', '北口の工事現場（見本）');
    await page.check('#fav-check');
    await page.click('#editor-save');
    check('[1] 保存後にカードとお知らせが出る', await page.isVisible('#point-card') && (await page.textContent('#toast')) === '記録しました');
    check('[1] カードにメモが出る', (await page.textContent('#card-memo')) === '北口の工事現場（見本）');
    await measure(page, '1 カード');
    await page.screenshot({ path: OUT + '/1-card.png' });
    check('[1] いまの場所が青い点で出る', await page.isVisible('.me-dot') && (await page.textContent('.me-label')) === 'いまここ');
    check('[1] 同じ場所なら「まっすぐで約10m」', (await page.textContent('#card-distance')) === 'まっすぐで約10m', await page.textContent('#card-distance'));
    await ctx.setGeolocation({ latitude: 35.0108, longitude: 135.0 }); // 約1.2km 北
    await page.waitForFunction(() => document.getElementById('card-distance').textContent.includes('km'), null, { timeout: 15000 });
    check('[1] 動くと距離が「まっすぐで約1.2km」になる', (await page.textContent('#card-distance')) === 'まっすぐで約1.2km', await page.textContent('#card-distance'));
    await ctx.setGeolocation({ latitude: 35.0034, longitude: 135.0 }); // 約380m
    await page.waitForFunction(() => document.getElementById('card-distance').textContent.endsWith('m') && !document.getElementById('card-distance').textContent.includes('km'), null, { timeout: 15000 });
    check('[1] 1kmより近いと「まっすぐで約380m」', (await page.textContent('#card-distance')) === 'まっすぐで約380m', await page.textContent('#card-distance'));
    check('[1] 「位置情報をオンに…」は出ない', await page.isHidden('#card-location-on'));
    await page.screenshot({ path: OUT + '/1-card-distance.png' });
    await page.click('#card-go');
    const opened1 = await page.evaluate(() => window.__opened);
    check('[1] 「この場所へ行く」で Googleマップの道案内を開く（iPhone以外はすぐ）', opened1.length === 1 && opened1[0] === 'https://www.google.com/maps/dir/?api=1&destination=35.000000%2C135.000000', opened1.join());
    await page.click('#card-close');
    await page.click('#open-list');
    check('[1] 一覧に1件', (await page.textContent('#list-count')) === '全部で 1件');
    await measure(page, '1 一覧');
    await page.screenshot({ path: OUT + '/1-list.png' });
    // 2回目は説明が出ない
    await page.click('#list-close');
    await page.click('#record-here');
    await page.waitForSelector('#editor:not([hidden])');
    check('[1] 2回目は説明なしで記録画面', !(await page.isVisible('#dialog')));
    await page.click('#editor-cancel');
    check('[1] 何も書かずにやめると確認なしでとじる', await page.isHidden('#editor') && await page.isHidden('#dialog'));
    const ph1 = await page.evaluate(() => (document.getElementById('memo-input').placeholder));
    await page.click('#record-here');
    await page.waitForSelector('#editor:not([hidden])');
    const ph2 = await page.evaluate(() => (document.getElementById('memo-input').placeholder));
    check('[1] メモの例が開くたびにかわる（presets.js から）', ph1 !== ph2 && ph1.startsWith('れい：') && ph2.startsWith('れい：'), ph1 + ' / ' + ph2);
    await page.click('#editor-cancel');
    check('[1] 位置情報ありの一覧は「近い順」', await (async () => { await page.click('#open-list'); const t = await page.textContent('#list-order'); await page.click('#list-close'); return t.includes('近い順'); })());
    check('[1] エラーなし', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ===== 2回目：毎日使う作業員（今までのデータがある） =====
  {
    const { ctx, page, errors } = await newPage(browser);
    const old = [
      { id: 1700000000000, lat: 35.6812, lng: 139.7671, text: '資材おき場（見本）', icon: '🚧', media: null, type: null, isFav: true },
      { id: 1700000100000, lat: 35.6822, lng: 139.7681, text: '無題', icon: '🚛', media: null, type: null, isFav: false },
      { id: 1700000200000, lat: 35.6832, lng: 139.7691, text: 'かぎ置き場（見本）', icon: '🔧', media: null, type: null, isFav: false }
    ];
    await page.addInitScript(o => { if (!localStorage.getItem('field_archive_v5')) { localStorage.setItem('field_archive_v5', JSON.stringify(o)); localStorage.setItem('my_icons', JSON.stringify(['📍', '🚧', '🚛', '🅿️', '⚠️', '🏠', '🏢', '🔧'])); } }, old);
    await page.goto(URL);
    check('[2] 今までの記録 3件が地図に出る', (await page.locator('.leaflet-marker-icon:not(.me-wrap)').count()) === 3);
    await page.screenshot({ path: OUT + '/2-old-data.png' });
    await page.click('#open-list');
    check('[2] 一覧 3件', (await page.textContent('#list-count')) === '全部で 3件');
    await page.fill('#search-input', '工事');
    check('[2] 「工事」で しるしの名前からも見つかる', (await page.textContent('#list-count')) === '1件 見つかりました');
    await page.screenshot({ path: OUT + '/2-search.png' });
    await page.click('.list-item');
    check('[2] 一覧から地図へ行くとカードが出る', (await page.textContent('#card-memo')) === '資材おき場（見本）');
    await page.click('#card-edit');
    check('[2] 自分でふやしたしるしも出る', await page.isVisible('.icon-choice[aria-label="🔧"]'));
    check('[2] 記録した日が出る', (await page.textContent('#editor-date')).startsWith('記録した日：2023年'));
    await page.fill('#memo-input', '資材おき場・東（見本）');
    await page.click('#editor-save');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('field_archive_v5')));
    check('[2] 保存の形が今までと同じ', saved.length === 3 && saved[0].id === 1700000000000 && saved[0].text === '資材おき場・東（見本）' && Object.keys(saved[0]).sort().join() === 'icon,id,isFav,lat,lng,media,text,type');
    // 拡大・縮小ボタン
    await page.click('#card-close');
    const t1 = await page.locator('.leaflet-marker-icon:not(.me-wrap)').nth(2).boundingBox();
    await page.click('#zoom-out'); await page.waitForTimeout(400);
    const t2 = await page.locator('.leaflet-marker-icon:not(.me-wrap)').nth(2).boundingBox();
    await page.click('#zoom-in'); await page.click('#zoom-in'); await page.waitForTimeout(400);
    const t3 = await page.locator('.leaflet-marker-icon:not(.me-wrap)').nth(2).boundingBox();
    check('[2] 「小さく」「大きく」ボタンで地図が変わる', t1.x !== t2.x && t2.x !== t3.x);
    // メモなしの表示
    await page.click('#open-list');
    await page.fill('#search-input', '');
    check('[2] 空のメモは「（メモなし）」と出る（「無題」は前のまま表示）', (await page.textContent('#list-items')).includes('無題'));
    await measure(page, '2 一覧');
    await page.click('#list-close');
    // 写真をつける
    await page.click('.leaflet-marker-icon:not(.me-wrap) >> nth=1');
    await page.click('#card-edit');
    await page.setInputFiles('#file-input', { name: 'mihon.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8Dwn4GBgYGJAQoAAB4AAgFYQ1cAAAAASUVORK5CYII=', 'base64') });
    await page.waitForSelector('#media-preview img');
    check('[2] 写真が小さくして入る', (await page.getAttribute('#media-preview img', 'src')).startsWith('data:image/jpeg'));
    await measure(page, '2 写真つき記録画面');
    await page.screenshot({ path: OUT + '/2-photo.png', fullPage: true });
    await page.click('#editor-save');
    check('[2] 写真つきのしるしになる', await page.locator('.pin img').count() === 1);
    // 位置情報なし：★が上、そのあと新しい順
    if (await page.isVisible('#card-close')) await page.click('#card-close');
    await page.click('#open-list');
    await page.fill('#search-input', '');
    const order1 = await page.$$eval('.list-item-memo', e => e.map(x => x.textContent));
    check('[2] 位置情報なし：★が上、そのあと新しい順', JSON.stringify(order1) === JSON.stringify(['資材おき場・東（見本）', 'かぎ置き場（見本）', '無題']), order1.join(' / '));
    check('[2] 並び方の説明が出る', (await page.textContent('#list-order')).includes('新しい順'));
    await page.click('#list-close');
    // カード：距離のかわりに「位置情報をオンにすると距離が出ます」
    await page.click('.leaflet-marker-icon:not(.me-wrap) >> nth=1');
    check('[2] 位置情報がないと「位置情報をオンにすると距離が出ます」', await page.isVisible('#card-location-on') && (await page.textContent('#card-location-on')).includes('位置情報をオンにすると距離が出ます') && (await page.textContent('#card-distance')) === '');
    await measure(page, '2 位置情報なしのカード');
    await page.screenshot({ path: OUT + '/2-card-no-location.png' });
    await page.click('#card-location-on');
    check('[2] はじめては、何に使うかの説明が出る', await page.isVisible('text=位置情報を使います'));
    await page.click('text=つづける');
    await page.waitForSelector('text=いまの場所がわかりません');
    check('[2] スマホがことわったら、設定の直し方が出る', (await page.textContent('#dialog-message')).includes('設定'));
    await page.click('#dialog-buttons button');
    // スマホの設定で許可した → 開いたままの画面でも、距離が出るようになる
    await ctx.setGeolocation({ latitude: 35.6823, longitude: 139.7682 }); // 「無題」のすぐ近く
    await ctx.grantPermissions(['geolocation']);
    await page.waitForFunction(() => /まっすぐで約/.test(document.getElementById('card-distance').textContent), null, { timeout: 15000 });
    check('[2] オンにすると距離が出る', /^まっすぐで約\d+m$/.test(await page.textContent('#card-distance')), await page.textContent('#card-distance'));
    await page.click('#card-close');
    await page.click('#open-list');
    const order2 = await page.$$eval('.list-item-memo', e => e.map(x => x.textContent));
    check('[2] 位置情報あり：★が上、そのあと近い順', JSON.stringify(order2) === JSON.stringify(['資材おき場・東（見本）', '無題', 'かぎ置き場（見本）']), order2.join(' / '));
    check('[2] 一覧に距離が出る', (await page.textContent('.list-item-distance >> nth=1')).startsWith('まっすぐで約'));
    check('[2] 並び方の説明が「近い順」になる', (await page.textContent('#list-order')).includes('近い順です'));
    await measure(page, '2 近い順の一覧');
    await page.screenshot({ path: OUT + '/2-list-near.png' });
    await page.click('#list-close');
    check('[2] エラーなし', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ===== iPhone：道案内でGoogleマップかAppleマップをえらぶ =====
  {
    const iphone = require('playwright').devices['iPhone 13'];
    const { ctx, page, errors } = await newPage(browser, { userAgent: iphone.userAgent, viewport: iphone.viewport });
    await page.addInitScript(() => { localStorage.setItem('field_archive_v5', JSON.stringify([{ id: 1700000000000, lat: 35.6812, lng: 139.7671, text: '裏口（見本）', icon: '🏢', media: null, type: null, isFav: false }])); });
    await page.goto(URL);
    await page.click('.leaflet-marker-icon:not(.me-wrap)');
    await page.click('#card-go');
    check('[iPhone] 「どの地図で道案内をしますか？」が出る', await page.isVisible('text=どの地図で道案内をしますか？'));
    const m = await measure(page, 'iPhone 地図えらび');
    await page.screenshot({ path: OUT + '/iphone-choose-map.png' });
    await page.click('#dialog-buttons >> text=やめる');
    check('[iPhone] 「やめる」で何も開かない', (await page.evaluate(() => window.__opened.length)) === 0);
    await page.click('#card-go');
    await page.click('#dialog-buttons >> text=Appleマップ');
    await page.click('#card-go');
    await page.click('#dialog-buttons >> text=Googleマップ');
    const opened = await page.evaluate(() => window.__opened);
    check('[iPhone] Appleマップ・Googleマップの道案内を開く', opened[0] === 'https://maps.apple.com/?daddr=35.681200%2C139.767100' && opened[1].startsWith('https://www.google.com/maps/dir/?api=1&destination=35.681200'), opened.join(' | '));
    check('[iPhone] エラーなし', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ===== 3回目：わざと変な操作をする人 =====
  {
    const { ctx, page, errors } = await newPage(browser, { permissions: [] });
    await page.addInitScript(() => { window.__alert = 0; window.alert = () => { window.__alert++; }; });
    await page.goto(URL);
    // 地図をおして記録、あぶない文字を入れる
    await page.mouse.click(150, 300);
    await page.waitForSelector('#editor:not([hidden])');
    check('[3] 地図をおすと記録画面', (await page.textContent('#editor-title')) === '地図でおした場所を記録する');
    const evil = '<img src=x onerror=alert(1)>\'"`';
    await page.fill('#memo-input', evil);
    // しるしをふやす：長すぎ・空・引用符
    await page.click('#add-icon-open');
    await page.fill('#add-icon-input', 'ああああ');
    await page.click('#add-icon-save');
    check('[3] 4文字のしるしは「文字が多すぎます」', await page.isVisible('text=文字が多すぎます'));
    await page.click('#dialog-buttons button');
    await page.fill('#add-icon-input', '');
    await page.click('#add-icon-save');
    check('[3] 空のしるしは注意が出る', await page.isVisible('text=しるしが入っていません'));
    await page.click('#dialog-buttons button');
    await page.fill('#add-icon-input', "'A");
    await page.click('#add-icon-save');
    check('[3] 「\'」入りのしるしもふやせる', await page.isVisible('.icon-choice[aria-checked="true"][aria-label="\'A"]'));
    await page.click('#editor-save');
    await page.waitForTimeout(300);
    check('[3] メモの文字がプログラムとして動かない', (await page.evaluate(() => window.__alert)) === 0 && (await page.textContent('#card-memo')) === evil);
    await page.click('#card-close');
    await page.click('#open-list');
    check('[3] 一覧でもそのまま文字で出る', (await page.textContent('.list-item-memo')) === evil && (await page.evaluate(() => window.__alert)) === 0);
    await page.click('#list-close');
    // 書きかけでやめる
    await page.mouse.click(200, 250);
    await page.fill('#memo-input', '書きかけ');
    await page.click('#editor-cancel');
    check('[3] 書きかけでやめると確認が出る', await page.isVisible('text=保存しないで、もどりますか？'));
    await page.click('text=書くのをつづける');
    check('[3] 「つづける」で書いたものが残る', (await page.inputValue('#memo-input')) === '書きかけ');
    await page.click('#editor-cancel');
    await page.click('text=保存しないでもどる');
    check('[3] 「もどる」で保存されない', (await page.evaluate(() => JSON.parse(localStorage.getItem('field_archive_v5')).length)) === 1);
    // 消す：やめる→残る、消す→消える
    await page.click('.leaflet-marker-icon:not(.me-wrap)');
    await page.click('#card-edit');
    await page.click('#delete-btn');
    check('[3] 消す前に確認', await page.isVisible('text=消した記録は、もとにもどせません。'));
    await page.screenshot({ path: OUT + '/3-delete-confirm.png' });
    await measure(page, '3 消す確認');
    await page.click('#dialog-buttons >> text=やめる');
    check('[3] やめると残る', (await page.evaluate(() => JSON.parse(localStorage.getItem('field_archive_v5')).length)) === 1);
    await page.click('#delete-btn');
    await page.click('#dialog-buttons >> text=消す');
    check('[3] 消すと消える', (await page.evaluate(() => JSON.parse(localStorage.getItem('field_archive_v5')).length)) === 0 && (await page.locator('.leaflet-marker-icon:not(.me-wrap)').count()) === 0);
    // 位置情報を許可しない
    await page.click('#record-here');
    await page.click('text=つづける');
    await page.waitForSelector('text=いまの場所がわかりません');
    check('[3] 位置情報がだめなとき、どうすればいいか出る', (await page.textContent('#dialog-message')).includes('設定'));
    await page.screenshot({ path: OUT + '/3-geo-error.png' });
    await page.click('#dialog-buttons button');
    check('[3] ボタンが元にもどる', (await page.textContent('#record-here')).includes('いまの場所を記録する') && !(await page.isDisabled('#record-here')));
    check('[3] 許可がないと青い点は出ない', await page.locator('.me-dot').count() === 0);
    await page.mouse.click(150, 300);
    await page.fill('#memo-input', '危ない段差（見本）');
    await page.click('#editor-save');
    check('[3] 許可がないカードは「位置情報をオンに…」', await page.isVisible('#card-location-on'));
    await page.click('#card-location-on');
    await page.waitForSelector('text=いまの場所がわかりません');
    check('[3] 許可がないままおすと、設定の直し方が出る', (await page.textContent('#dialog-message')).includes('設定') && !(await page.textContent('#dialog-message')).includes('地図を指で'));
    await page.click('#dialog-buttons button');
    await page.click('#card-location-on');
    await page.waitForSelector('text=いまの場所がわかりません');
    check('[3] 何度おしても同じ案内（こわれない）', true);
    await page.click('#dialog-buttons button');
    await page.click('#card-go'); await page.click('#card-go');
    check('[3] 「この場所へ行く」を2回おしても、こわれない', (await page.evaluate(() => window.__opened.length)) === 2);
    await page.click('#card-close');
    // 保存場所がいっぱい
    await page.evaluate(() => { const orig = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'field_archive_v5') throw new DOMException('full', 'QuotaExceededError'); return orig.call(this, k, v); }; });
    await page.mouse.click(250, 200);
    await page.fill('#memo-input', 'いっぱいのとき');
    await page.click('#editor-save');
    check('[3] いっぱいのとき「保存できませんでした」と出て画面はそのまま', await page.isVisible('text=保存できませんでした') && await page.isVisible('#editor') && (await page.inputValue('#memo-input')) === 'いっぱいのとき');
    await page.screenshot({ path: OUT + '/3-full.png' });
    await page.click('#dialog-buttons button');
    // 電波なし
    await ctx.setOffline(true);
    await page.waitForTimeout(200);
    check('[3] 電波がないとお知らせが出る', await page.isVisible('#offline-banner'));
    await ctx.setOffline(false);
    check('[3] エラーなし', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ===== こわれたデータ =====
  {
    const { ctx, page, errors } = await newPage(browser);
    await page.addInitScript(() => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', 1); localStorage.setItem('field_archive_v5', '{こわれた'); } });
    await page.goto(URL);
    check('[4] こわれたデータでも開き、説明が出る', await page.isVisible('text=記録の読みこみで問題がありました'));
    const kept = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('field_archive_v5_broken_')).length);
    check('[4] こわれたデータは消さずに残す', kept === 1 && (await page.evaluate(() => localStorage.getItem('field_archive_v5'))) === '{こわれた');
    check('[4] エラーなし', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ===== せまい画面・スマホの「文字を大きく」設定 =====
  for (const [w, f] of [[320, 1], [360, 1.3], [390, 1.5], [320, 2]]) {
    const { ctx, page } = await newPage(browser, { viewport: { width: w, height: 700 } });
    await page.goto(URL);
    if (f !== 1) await page.evaluate(f => { const all = [...document.querySelectorAll('*')]; const fs = all.map(e => parseFloat(getComputedStyle(e).fontSize)); all.forEach((e, i) => e.style.fontSize = fs[i] * f + 'px'); }, f);
    const r1 = await page.evaluate(() => { const b = document.getElementById('record-here'); return b.scrollWidth <= b.clientWidth + 1; });
    check(`[幅${w} 文字${f}倍] 最初の画面のボタンがはみ出さない`, r1);
    await page.click('#open-list');
    const r2 = await page.evaluate(() => { const b = document.getElementById('list-close'), t = document.getElementById('list-title'); const a = b.getBoundingClientRect(), c = t.getBoundingClientRect(); return { fit: b.scrollWidth <= b.clientWidth + 1 && a.right <= innerWidth, apart: a.bottom <= c.top || c.bottom <= a.top }; });
    check(`[幅${w} 文字${f}倍] 「地図にもどる」が切れず、題と重ならない`, r2.fit && r2.apart, JSON.stringify(r2));
    await page.screenshot({ path: OUT + `/narrow-${w}-${f}.png` });
    await ctx.close();
  }

  // ===== パソコン =====
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.route('**/tile.openstreetmap.org/**', r => r.abort());
    await page.goto(URL);
    await measure(page, 'パソコン');
    await page.screenshot({ path: OUT + '/pc-start.png' });
    await page.mouse.click(400, 300);
    await page.fill('#memo-input', 'パソコンで書きかけ');
    await page.mouse.click(1100, 600);
    check('[PC] 記録画面の外の地図をおしても、書きかけが消えない', (await page.inputValue('#memo-input')) === 'パソコンで書きかけ');
    await page.screenshot({ path: OUT + '/pc-editor.png' });
    await ctx.close();
  }

  await browser.close();
  const ng = results.filter(r => !r.ok);
  console.log(`\n合計 ${results.length} 件 / NG ${ng.length} 件`);
  process.exit(ng.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
