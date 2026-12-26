// 写真の置き場所のテスト（写真だけを IndexedDB に置く）
// 3つの視点：前の版から使っている人・写真をたくさん使う人・わざと変な操作をする人
// 使い方：
//   1. このフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. べつの画面で    node tests/check-photos.js
const { chromium } = require('playwright');
const { check, newPage, summary } = require('./helpers');
const URL = process.env.APP_URL || 'http://127.0.0.1:8765/index.html';

// 見本の写真（とても小さい赤い四角）
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const OLD = [
  { id: 1700000000000, lat: 35.6812, lng: 139.7671, text: '搬入口（見本）', icon: '🚛', media: PHOTO, type: 'image', isFav: true },
  { id: 1700000100000, lat: 35.6838, lng: 139.7655, text: '裏口（見本）', icon: '🏢', media: null, type: null, isFav: false }
];

function seed(page, records) {
  return page.addInitScript(r => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('field_archive_v5', JSON.stringify(r));
    localStorage.setItem('genba_location_explained', '1');
  }, records);
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('field_archive_v5') || '[]'));
const storedSize = page => page.evaluate(() => (localStorage.getItem('field_archive_v5') || '').length);
// IndexedDB に入っている写真の数
const idbCount = page => page.evaluate(() => new Promise(resolve => {
  const req = indexedDB.open('genba-map');
  req.onsuccess = () => {
    const db = req.result;
    if (!db.objectStoreNames.contains('photos')) { db.close(); return resolve(0); }
    const r = db.transaction('photos', 'readonly').objectStore('photos').count();
    r.onsuccess = () => { db.close(); resolve(r.result); };
    r.onerror = () => { db.close(); resolve(-1); };
  };
  req.onerror = () => resolve(-1);
}));
async function waitFor(page, fn, arg, ms = 8000) {
  try { await page.waitForFunction(fn, arg, { timeout: ms }); return true; } catch (e) { return false; }
}
async function importFile(page, name, text) {
  await page.setInputFiles('#import-input', { name, mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.waitForSelector('#dialog:not([hidden])');
}
async function waitDialog(page, title, ms = 15000) {
  return waitFor(page, t => { const d = document.getElementById('dialog'); return d && !d.hidden && document.getElementById('dialog-title').textContent === t; }, title, ms);
}

(async () => {
  const browser = await chromium.launch();

  // ===== 1回目：前の版から使っている人（写真が記録の中に入っている） =====
  {
    const { ctx, page, errors } = await newPage(browser);
    await seed(page, OLD);
    await page.goto(URL);
    const moved = await waitFor(page, () => {
      const l = JSON.parse(localStorage.getItem('field_archive_v5') || '[]');
      return l[0] && l[0].media === null && typeof l[0].photoKey === 'string';
    });
    check('[1] 開くと、写真が大きな保存場所に移り、記録からは外れる', moved);
    check('[1] 大きな保存場所に写真が1枚入っている', (await idbCount(page)) === 1);
    const s = await stored(page);
    check('[1] 写真のない記録の形は、今までと同じ', Object.keys(s[1]).sort().join() === 'icon,id,isFav,lat,lng,media,text,type', Object.keys(s[1]).join());
    check('[1] 写真のある記録も、メモ・しるし・お気に入りはそのまま', s[0].text === '搬入口（見本）' && s[0].icon === '🚛' && s[0].isFav === true && s[0].type === 'image');
    check('[1] 開いたままの画面では、地図のしるしに写真が出ている', (await page.getAttribute('.leaflet-marker-icon img', 'src')) === PHOTO);

    await page.reload();
    const back = await waitFor(page, p => { const i = document.querySelector('.leaflet-marker-icon img'); return i && i.getAttribute('src') === p; }, PHOTO);
    check('[1] 開きなおしても、地図のしるしに写真が出る', back);
    await page.click('.leaflet-marker-icon:has(img)');
    check('[1] カードにも写真が出る', (await page.getAttribute('#card-photo', 'src')) === PHOTO && await page.isVisible('#card-photo'));
    check('[1] 画面のエラーがない', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ===== 2回目：写真をたくさん使う人（localStorage に入りきらない量） =====
  {
    const { ctx, page, errors } = await newPage(browser);
    await seed(page, []);
    await page.goto(URL);
    await waitFor(page, () => true);
    const N = 40;
    const big = 'data:image/jpeg;base64,' + 'A'.repeat(250 * 1024); // 1枚 約250KB（ふつうの写真くらい）
    const records = [];
    for (let i = 0; i < N; i++) {
      records.push({ id: 1700000000000 + i * 1000, lat: 35.68 + i * 0.001, lng: 139.76, text: '見本 ' + (i + 1), icon: '🚧', media: big + i.toString(36).padStart(4, 'B'), type: 'image', isFav: false });
    }
    const text = JSON.stringify({ app: 'genba-map', format: 1, records, icons: [] });
    check('[2] 見本のファイルは 10MB くらい（今までなら入りきらない量）', text.length > 9 * 1024 * 1024, Math.round(text.length / 1024 / 1024) + 'MB');
    await importFile(page, 'genba-map-kiroku-20261226.json', text);
    await page.click('#dialog-buttons >> text=読み込む'); // 記録がないスマホでは「読み込む」だけ
    check('[2] 写真が40枚あっても「読み込みました」と出る', await waitDialog(page, '読み込みました'), errors.join(' / '));
    check('[2] localStorage には写真を外した小さい記録だけが入る', (await storedSize(page)) < 100 * 1024, Math.round((await storedSize(page)) / 1024) + 'KB');
    check('[2] 40件とも記録に入る', (await stored(page)).length === N);
    check('[2] 大きな保存場所に写真が40枚入る', (await idbCount(page)) === N);
    await page.click('#dialog-buttons button >> nth=-1');

    await page.reload();
    const all = await waitFor(page, n => document.querySelectorAll('.leaflet-marker-icon img').length === n, N, 15000);
    check('[2] 開きなおしても、40件の写真がすべてしるしに出る', all, String(await page.locator('.leaflet-marker-icon img').count()));
    check('[2] 画面のエラーがない', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ===== 3回目：わざと変な操作をする人 =====
  {
    // 記録を入れかえて写真がいらなくなったら、大きな保存場所からも消える
    const { ctx, page, errors } = await newPage(browser);
    await seed(page, OLD);
    await page.goto(URL);
    await waitFor(page, () => { const l = JSON.parse(localStorage.getItem('field_archive_v5') || '[]'); return l[0] && l[0].photoKey; });
    const other = JSON.stringify({ app: 'genba-map', format: 1, records: [{ id: 1700000500000, lat: 35.69, lng: 139.70, text: '資材おき場（見本）', icon: '🚧', media: null, type: null, isFav: false }], icons: [] });
    await importFile(page, 'genba-map-kiroku-other.json', other);
    await page.click('#dialog-buttons >> text=今の記録と入れかえる');
    await page.click('#dialog-buttons >> text=入れかえる');
    check('[3] 入れかえると「読み込みました」と出る', await waitDialog(page, '読み込みました'));
    check('[3] 使わなくなった写真は、大きな保存場所からも消える', await waitFor(page, () => new Promise(res => {
      const req = indexedDB.open('genba-map');
      req.onsuccess = () => { const r = req.result.transaction('photos', 'readonly').objectStore('photos').count(); r.onsuccess = () => { req.result.close(); res(r.result === 0); }; };
    })));
    check('[3] 画面のエラーがない', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }
  {
    // 大きな保存場所が使えないブラウザでは、今までどおり記録の中に写真を残す
    const { ctx, page, errors } = await newPage(browser);
    await page.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true }); });
    await seed(page, OLD);
    await page.goto(URL);
    await page.waitForTimeout(800);
    const s = await stored(page);
    check('[3] 大きな保存場所が使えないときは、写真は記録の中にそのまま', s[0].media === PHOTO && !('photoKey' in s[0]));
    check('[3] そのときも、地図のしるしに写真が出る', (await page.getAttribute('.leaflet-marker-icon img', 'src')) === PHOTO);
    check('[3] 画面のエラーがない', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }
  {
    // 写真の番号はあるのに、大きな保存場所が空っぽ（ブラウザが写真だけ消した など）
    const { ctx, page, errors } = await newPage(browser);
    const lost = [Object.assign({}, OLD[0], { media: null, photoKey: 'p-lost-1' }), OLD[1]];
    await seed(page, lost);
    await page.goto(URL);
    await page.waitForTimeout(800);
    check('[3] 写真が見つからなくても、記録は2件とも地図に出る', (await page.locator('.leaflet-marker-icon:not(.me-wrap)').count()) === 2);
    await page.click('.leaflet-marker-icon[aria-label*="搬入口"]');
    check('[3] 写真が見つからない記録のカードは、写真なしで開く', await page.isVisible('#point-card') && await page.isHidden('#card-photo'));
    check('[3] 写真の番号は消さずに残す（あとで見つかったときのため）', (await stored(page))[0].photoKey === 'p-lost-1');
    check('[3] 画面のエラーがない', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  await browser.close();
  process.exit(summary() ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
