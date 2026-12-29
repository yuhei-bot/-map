// 動画と説明書で使う、架空の記録と、アプリの開き方
const APP = process.env.APP_URL || 'http://127.0.0.1:8765/kakeibo/index.html';
const NOW = new Date('2026-12-20T18:30:00+09:00'); // 撮る日を決めておく（いつ作っても同じ絵になる）
const API = 'https://receipt.example.test';

let n = 0;
const x = (date, amount, cat, memo = '', kind = 'out', id) => ({ id: id || 'demo-' + ++n, kind, amount, cat, date, memo, createdAt: Date.parse(date) + n, updatedAt: Date.parse(date) + n });
const ITEMS = [
  // 1月〜10月（1年のまとめのため）。[食べもの, 日用品, 遊び, 電気・水道]
  ...[[21400, 4200, 6000, 7800], [19800, 3900, 3500, 8200], [23500, 5100, 9800, 6900], [20100, 4400, 5200, 5100], [24800, 3800, 14200, 4300], [19200, 4900, 3100, 4100],
    [22600, 5600, 8700, 5800], [27300, 4100, 21500, 7400], [20900, 4700, 4400, 6600], [21700, 5200, 6100, 4500]].flatMap((v, i) => {
    const m = `2026-${String(i + 1).padStart(2, '0')}`;
    return [x(m + '-01', 62000, 'home', '家賃'), x(m + '-15', 210000, 'salary', '', 'in'), ...['food', 'daily', 'fun', 'util'].map((c, j) => x(`${m}-${10 + j * 5}`, v[j], c))];
  }),
  // 11月（くらべるため）
  x('2026-11-15', 210000, 'salary', '', 'in'), x('2026-11-01', 62000, 'home', '家賃'), x('2026-11-05', 9800, 'food'), x('2026-11-10', 5200, 'daily'), x('2026-11-12', 8600, 'food'), x('2026-11-15', 7800, 'fun'), x('2026-11-18', 9400, 'food'), x('2026-11-19', 6400, 'clothes'),
  // 12月
  x('2026-12-03', 540, 'food', 'お弁当'), x('2026-12-08', 540, 'food', 'お弁当'), x('2026-12-17', 640, 'move', 'バス'),
  x('2026-12-03', 150, 'food', 'コーヒー'), x('2026-12-11', 150, 'food', 'コーヒー'), x('2026-12-17', 150, 'food', 'コーヒー'),
  x('2026-12-01', 62000, 'home', '家賃', 'out', 'r-rent-2026-12'), x('2026-12-02', 1840, 'food', '見本スーパー'), x('2026-12-04', 980, 'daily'), x('2026-12-05', 3200, 'fun', '映画'),
  x('2026-12-07', 2460, 'food', '見本スーパー'), x('2026-12-09', 640, 'move', 'バス'), x('2026-12-10', 4300, 'util', '電気'), x('2026-12-12', 3150, 'food', '家族で外食'),
  x('2026-12-14', 1200, 'health'), x('2026-12-15', 210000, 'salary', '', 'in'), x('2026-12-16', 1980, 'food'), x('2026-12-18', 2780, 'phone'), x('2026-12-19', 1260, 'food', '見本スーパー')
];
const cat = (id, name, icon, budget) => ({ id, name, icon, off: false, budget, updatedAt: 1 });
const DATA = {
  version: 1, budget: 120000, items: ITEMS,
  cats: { out: [cat('food', '食べもの', '🍙', 25000), cat('fun', '遊び', '🎮', 8000)], in: [] },
  repeats: [{ id: 'rent', kind: 'out', amount: 62000, cat: 'home', memo: '家賃', day: 1, last: '2026-12', off: false, updatedAt: 1 }]
};

// receipt: true なら、まだ準備中のレシート機能を、にせものの答えで動かす
async function openApp(browser, { receipt = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(NOW);
  if (receipt) {
    await page.route('**/js/receipt.js', async r => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()).replace("var ENDPOINT = ''", `var ENDPOINT = '${API}'`) }); });
    await page.route(API + '/**', async r => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
      await new Promise(f => setTimeout(f, 2200));
      r.fulfill({ headers, json: { total: 1486, date: '2026-12-20', store: '見本スーパー', category: '食べもの' } });
    });
  }
  await page.addInitScript(d => {
    if (sessionStorage.seeded) return;
    sessionStorage.seeded = 1;
    localStorage.setItem('kakeibo_v1', d);
    localStorage.setItem('kakeibo_last_export', '2026-12-13');
  }, JSON.stringify(DATA));
  await page.goto(APP);
  await page.waitForSelector('.item');
  return { ctx, page };
}
module.exports = { openApp };
