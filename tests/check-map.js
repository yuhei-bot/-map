// 「地図アプリとして当たり前のこと」のテスト（前半）
//   いまの場所へ / 位置を直す / ものさし（縮尺）
// 3つの視点：はじめて使う人・毎日使う人・わざと変な操作をする人
// 使い方：
//   1. このフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. べつの画面で    node tests/check-map.js
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const { check, measure, newPage, summary } = require('./helpers');
const URL = (process.env.APP_URL || 'http://127.0.0.1:8765/index.html') + '?test=1';
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const HERE = { latitude: 35.6800, longitude: 139.7600 }; // 架空の「いまの場所」
const SAMPLE = [
  { id: 1700000000000, lat: 35.6812, lng: 139.7671, text: '搬入口（見本）', icon: '🚛', media: null, type: null, isFav: true },
  { id: 1700000100000, lat: 35.6838, lng: 139.7655, text: '裏口（見本）', icon: '🏢', media: null, type: null, isFav: false }
];
function seed(page, records, explained) {
  return page.addInitScript(([r, e]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('field_archive_v5', JSON.stringify(r));
    if (e) localStorage.setItem('genba_location_explained', '1');
  }, [records, explained]);
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('field_archive_v5') || '[]'));
const center = page => page.evaluate(() => window.__genba.center()); // 地図のまん中の緯度・経度
const near = (a, b, tol) => Math.abs(a.lat - b.lat) < tol && Math.abs(a.lng - b.lng) < tol;
const rect = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }, sel);
const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
async function drag(page, dx, dy) {
  // 地図を指で動かすかわりに、マウスで引っぱる
  const box = await rect(page, '#map');
  const x = box.l + box.w / 2, y = box.t + box.h / 3;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 });
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(400);
}

(async () => {
  const browser = await chromium.launch();

  // ===== 1回目：はじめて使う人 =====
  {
    const { ctx, page, errors } = await newPage(browser, { geolocation: HERE, hasTouch: false });
    await seed(page, SAMPLE, false);
    await page.goto(URL);
    await page.waitForSelector('#map .leaflet-marker-icon');
    // ものさし
    check('[1] 地図にものさし（縮尺）が出ている', await page.isVisible('.leaflet-control-scale-line'));
    const scale = await page.evaluate(() => {
      const el = document.querySelector('.leaflet-control-scale-line'); const s = getComputedStyle(el);
      return { fs: parseFloat(s.fontSize), color: s.color, bg: s.backgroundColor, text: el.textContent };
    });
    check('[1] ものさしの文字は 13px 以上', scale.fs >= 13, scale.fs + 'px ' + scale.text);
    check('[1] ものさしは白い地に黒い文字（地図の上でも読める）', scale.bg === 'rgb(255, 255, 255)' && /rgb\((1\d|[0-9]), /.test(scale.color), scale.bg + ' / ' + scale.color);
    check('[1] ものさしの単位は m か km', /^\d+ (m|km)$/.test(scale.text.trim()), scale.text);
    const sc = await rect(page, '.leaflet-control-scale');
    const btns = ['#zoom-in', '#zoom-out', '#locate-me', '#record-here', '#open-list'];
    const over = [];
    for (const b of btns) if (hit(sc, await rect(page, b))) over.push(b);
    check('[1] ものさしがボタンと重ならない', over.length === 0, over.join(' '));
    check('[1] 「いまの場所へ」ボタンが見えて、文字がある', await page.isVisible('#locate-me') && (await page.textContent('#locate-me')).includes('いまの'));
    const lb = await rect(page, '#locate-me');
    check('[1] 「いまの場所へ」は 56px 以上', lb.w >= 56 && lb.h >= 56, Math.round(lb.w) + 'x' + Math.round(lb.h));
    const main = await rect(page, '#record-here');
    check('[1] いちばん目立つのは「いまの場所を記録する」のまま（いちばん大きい）', main.w * main.h > lb.w * lb.h * 2, Math.round(main.w) + 'x' + Math.round(main.h));
    await measure(page, '1 はじめの地図');
    await page.screenshot({ path: OUT + '/m1-start.png' });

    // いまの場所へ：はじめては説明が出る → つづける → 許可 → 地図がもどる
    await page.click('#locate-me');
    check('[1] はじめて「いまの場所へ」をおすと、何に使うかの説明が出る', (await page.textContent('#dialog-title')) === '位置情報を使います');
    await page.screenshot({ path: OUT + '/m1-explain.png' });
    await ctx.grantPermissions(['geolocation']);
    await page.click('#dialog-buttons button:has-text("つづける")');
    await page.waitForTimeout(800);
    let c = await center(page);
    check('[1] 「つづける」のあと、地図がいまの場所にもどる', near(c, { lat: HERE.latitude, lng: HERE.longitude }, 0.0005), JSON.stringify(c));
    check('[1] いまの場所が見えるくらい近づく（17以上）', c.zoom >= 17, 'zoom ' + c.zoom);
    check('[1] 青い点が出ている', await page.isVisible('.me-wrap'));

    // 位置を直す（新しい記録）：地図をおす → 位置を直す → 動かす → ここに動かす → 保存
    await page.click('#map', { position: { x: 120, y: 300 } });
    await page.waitForSelector('#editor:not([hidden])');
    check('[1] 記録の画面に「位置を直す」がある', await page.isVisible('#move-start'));
    const before = await page.evaluate(() => window.__genba.editor());
    await page.click('#move-start');
    check('[1] 位置を直す画面：まん中に「＋」と「ここ」が出る', await page.isVisible('#move-cross') && (await page.textContent('#move-cross')).includes('ここ'));
    check('[1] 位置を直す画面：「ここに動かす」と「やめる」がある', await page.isVisible('#move-ok') && await page.isVisible('#move-cancel'));
    check('[1] 位置を直す画面：記録の画面とボタンはかくれる', await page.isHidden('#editor') && await page.isHidden('#record-here'));
    const cr = await rect(page, '#move-cross .move-cross-mark'); const mp = await rect(page, '#map');
    check('[1] 「＋」は地図のまん中にある', Math.abs((cr.l + cr.r) / 2 - (mp.l + mp.r) / 2) < 3 && Math.abs((cr.t + cr.b) / 2 - (mp.t + mp.b) / 2) < 3, JSON.stringify(cr));
    await measure(page, '1 位置を直す画面');
    await page.screenshot({ path: OUT + '/m1-move.png' });
    await drag(page, -80, -60);
    const target = await center(page);
    await page.click('#move-ok');
    check('[1] 「ここに動かす」で記録の画面にもどる', await page.isVisible('#editor'));
    check('[1] 場所を合わせたことを、文字で知らせる', (await page.textContent('#editor-place-note')).includes('保存する'));
    const after = await page.evaluate(() => window.__genba.editor());
    check('[1] 記録する場所が、＋に合わせた場所になる', near(after, target, 0.000001) && !near(after, before, 0.00005), JSON.stringify([before, after]));
    check('[1] まだ保存しないうちは、記録はふえない', (await stored(page)).length === 2);
    await page.fill('#memo-input', '新しい場所（見本）');
    await page.click('#editor-save');
    const saved = (await stored(page)).find(d => d.text === '新しい場所（見本）');
    check('[1] 保存すると、合わせた場所で記録される', saved && near(saved, target, 0.000001), JSON.stringify(saved));
    check('[1] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ===== 2回目：毎日使う人（すでにある記録の位置を直す・地図を動かしてからもどる） =====
  {
    const { ctx, page, errors } = await newPage(browser, { geolocation: HERE, permissions: ['geolocation'], hasTouch: false });
    await seed(page, SAMPLE, true);
    await page.goto(URL);
    await page.waitForSelector('.me-wrap');
    await drag(page, 200, 150);
    const away = await center(page);
    check('[2] 地図を動かすと、いまの場所からはなれる', !near(away, { lat: HERE.latitude, lng: HERE.longitude }, 0.0005));
    await page.click('#locate-me');
    await page.waitForTimeout(300);
    const back = await center(page);
    check('[2] 2回目からは説明なしで、すぐいまの場所にもどる', await page.isHidden('#dialog') && near(back, { lat: HERE.latitude, lng: HERE.longitude }, 0.0005), JSON.stringify(back));

    // すでにある記録を開いて、位置を直す
    await page.click('#open-list');
    await page.click('#list-items button:has-text("搬入口")');
    await page.waitForSelector('#point-card:not([hidden])');
    await page.click('#card-edit');
    await page.click('#move-start');
    const start = await center(page);
    check('[2] 位置を直す画面は、その記録の場所から始まる', near(start, SAMPLE[0], 0.00001), JSON.stringify(start));
    // 地図をおすと、そこがまん中に来る（指で引っぱれない人のため）
    await page.click('#map', { position: { x: 100, y: 200 } });
    await page.waitForTimeout(500);
    const moved = await center(page);
    check('[2] 地図をおすと、そこがまん中に来る', !near(moved, start, 0.00002), JSON.stringify(moved));
    check('[2] 地図をおしても、新しい記録の画面は開かない', await page.isHidden('#editor') && await page.isVisible('#move-panel'));
    // しるしをおしても、カードは出ない
    await page.click('.leaflet-marker-icon:not(.me-wrap) >> nth=0', { force: true });
    await page.waitForTimeout(400);
    check('[2] 位置を直している間に、しるしをおしてもカードは出ない', await page.isHidden('#point-card') && await page.isVisible('#move-panel'));
    // ＋ − で近づいても場所の合わせ方は同じ
    await page.click('#zoom-in');
    await page.waitForTimeout(400);
    const target = await center(page);
    await page.click('#move-ok');
    const rec = (await stored(page)).find(d => d.id === SAMPLE[0].id);
    check('[2] すでにある記録は、「ここに動かす」でその場で保存される', near(rec, target, 0.000001), JSON.stringify(rec));
    check('[2] メモやしるしは、そのまま', rec.text === SAMPLE[0].text && rec.icon === SAMPLE[0].icon && rec.isFav === true);
    check('[2] 「保存しました」と文字で知らせる', (await page.textContent('#editor-place-note')).includes('保存しました'));
    check('[2] 記録の数はかわらない', (await stored(page)).length === 2);
    await page.click('#editor-cancel');
    await page.waitForTimeout(300);
    check('[2] 記録の画面をとじても、直した場所はもどらない', near((await stored(page)).find(d => d.id === SAMPLE[0].id), target, 0.000001));
    check('[2] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ===== 3回目：わざと変な操作をする人 =====
  {
    // 位置情報を許可しない
    const { ctx, page, errors } = await newPage(browser, { hasTouch: false });
    await seed(page, SAMPLE, true);
    await page.goto(URL);
    await page.waitForSelector('#map .leaflet-marker-icon');
    await page.click('#locate-me');
    await page.waitForSelector('#dialog:not([hidden])');
    const msg = await page.textContent('#dialog-message');
    check('[3] 位置情報を許可しないと、どうすればいいかが出る', msg.includes('設定') && msg.includes('許可'), msg);
    check('[3] 「いまの場所へ」の文字は元にもどる（さがしたままにならない）', (await page.textContent('#locate-me')).includes('いまの') && !(await page.isDisabled('#locate-me')));
    await page.screenshot({ path: OUT + '/m3-denied.png' });
    await page.click('#dialog-buttons button >> nth=-1');

    // 位置を直して「やめる」→ 元のまま
    await page.click('.leaflet-marker-icon:not(.me-wrap) >> nth=1');
    await page.click('#card-edit');
    const id = await page.evaluate(() => window.__genba.editor().id);
    const orig = SAMPLE.find(d => d.id === id);
    await page.click('#move-start');
    await drag(page, 150, 100);
    await page.click('#move-cancel');
    check('[3] 「やめる」で記録の画面にもどる', await page.isVisible('#editor'));
    check('[3] 「やめる」なら、場所は元のまま', near((await stored(page)).find(d => d.id === id), orig, 0.0000001));
    check('[3] 「やめる」なら、「動かしました」の文字は出ない', await page.isHidden('#editor-place-note'));
    // Esc でもやめられる
    await page.click('#move-start');
    await drag(page, -100, 80);
    await page.keyboard.press('Escape');
    check('[3] Esc キーでもやめられて、場所は元のまま', await page.isVisible('#editor') && near((await stored(page)).find(d => d.id === id), orig, 0.0000001));
    // 何度もおす
    await page.click('#move-start');
    await page.click('#move-ok');
    await page.click('#move-start');
    await page.click('#move-ok');
    check('[3] 「位置を直す」→「ここに動かす」を何度くり返しても、こわれない', await page.isVisible('#editor') && await page.isHidden('#move-panel') && await page.isHidden('#move-cross'));
    await page.click('#editor-cancel');
    if (await page.isVisible('#dialog')) await page.click('#dialog-buttons button >> nth=-1');
    check('[3] 記録の数はかわらない', (await stored(page)).length === 2);

    // 電波がない：文字の帯とものさし・ボタンが重ならない
    await ctx.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.waitForTimeout(300);
    const banner = await rect(page, '#offline-banner');
    const sc = await rect(page, '.leaflet-control-scale');
    const zi = await rect(page, '#zoom-in');
    check('[3] 電波がないときも、ものさしは帯と重ならない', !hit(banner, sc), JSON.stringify([banner.b, sc.t]));
    check('[3] 電波がないときも、＋ボタンは帯と重ならない', !hit(banner, zi), JSON.stringify([banner.b, zi.t]));
    await measure(page, '3 電波なし');
    await page.screenshot({ path: OUT + '/m3-offline.png' });
    check('[3] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ===== せまい画面・大きな文字・パソコン =====
  for (const v of [{ name: '幅320', vp: { width: 320, height: 640 } }, { name: 'パソコン', vp: { width: 1280, height: 800 }, pc: true }]) {
    const opts = v.pc ? { viewport: v.vp, isMobile: false, hasTouch: false } : { viewport: v.vp };
    const { ctx, page } = await newPage(browser, opts);
    await seed(page, SAMPLE, true);
    await page.goto(URL);
    await page.waitForSelector('#map .leaflet-marker-icon');
    const sc = await rect(page, '.leaflet-control-scale');
    const over = [];
    for (const b of ['#zoom-in', '#zoom-out', '#locate-me', '#record-here', '#open-list']) if (hit(sc, await rect(page, b))) over.push(b);
    check(`[${v.name}] ものさしがボタンと重ならない`, over.length === 0, over.join(' '));
    await measure(page, v.name + ' 地図');
    await page.click('.leaflet-marker-icon:not(.me-wrap) >> nth=0');
    await page.click('#card-edit');
    await page.click('#move-start');
    await measure(page, v.name + ' 位置を直す');
    await page.screenshot({ path: OUT + `/m-${v.name}-move.png` });
    await ctx.close();
  }

  await browser.close();
  // NG が1つでもあれば、失敗として終わる（GitHub での自動テストで気づけるように）
  process.exit(summary() ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
