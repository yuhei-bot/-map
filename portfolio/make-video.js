// ポートフォリオ用の動画と表紙を作る
// 使い方：
//   1. このリポジトリのフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. べつの画面で  node portfolio/make-video.js
//   （地図の絵を出すため、tile.openstreetmap.org につながる必要がある）
// いまの場所・記録・声・住所さがしの答えは、すべて架空のもの。
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const APP = process.env.APP_URL || 'http://127.0.0.1:8765/index.html';
const OUT = __dirname;
const WORK = path.join(OUT, '.work');
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });

// 架空の「いまの場所」：人の多い駅前
const HERE = { latitude: 35.65900, longitude: 139.70060 };
const now = Date.now(), DAY = 864e5;
const RECORDS = [
  { id: now - 3 * DAY, lat: 35.66050, lng: 139.70230, text: '搬入口。トラックは右がわにとめる', icon: '🚛', media: null, type: null, isFav: true },
  { id: now - 12 * DAY, lat: 35.65780, lng: 139.70190, text: '裏口。インターホンは左の柱', icon: '🏢', media: null, type: null, isFav: false },
  { id: now - 40 * DAY, lat: 35.65980, lng: 139.69850, text: 'ここは車をとめていい（30分まで）', icon: '🅿️', media: null, type: null, isFav: false },
  { id: now - 60 * DAY, lat: 35.65820, lng: 139.69920, text: '段差あり。台車に注意', icon: '⚠️', media: null, type: null, isFav: false }
];
const GSI = {
  '渋谷駅': [
    { geometry: { coordinates: [139.70170, 35.65800], type: 'Point' }, type: 'Feature', properties: { title: '渋谷駅' } },
    { geometry: { coordinates: [139.70350, 35.65960], type: 'Point' }, type: 'Feature', properties: { title: '渋谷駅東口' } }
  ]
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const marks = []; // [秒, 場面の名前]
let t0 = 0;
const mark = name => marks.push([(Date.now() - t0) / 1000, name]);

// 場面ごとの説明文字
const CAPTIONS = {
  open: { big: '住所のない場所も、自分の地図に', small: '搬入口・裏口・車をとめていい所を、しるしとメモで残す' },
  record: { big: 'ボタン1つで、今の場所を記録', small: 'いちばん大きなボタン。手袋でも押せる' },
  mark: { big: 'しるしとメモを付けて保存', small: '工事は「いつまで？」も選べる' },
  card: { big: '記録をおすと、距離がすぐ分かる', small: '「記録：3日前」と、いつの情報かも出る' },
  mode: { big: '行き方をえらんで、地図アプリへ', small: '歩き・自転車・車・電車・バス。道案内はGoogleマップにまかせる' },
  share: { big: '場所を、仲間に送る', small: 'しるし・メモ・地図のアドレスを、まとめて送れる', note: true },
  voice: { big: '声で「搬入口へ行く」', small: '近い順に候補が出る。押すまで勝手に動かない', note: true },
  confirm: { big: '行く前に、確かめてから', small: 'えらんだ行き方で、地図アプリが開く', note: true },
  place: { big: '住所・駅名でもさがせる', small: 'さがすのは「さがす」を押したときだけ', note: true },
  found: { big: 'さがした場所も記録できる', small: '出どころ（国土地理院）も画面に書く', note: true }
};

async function renderCaptions(browser) {
  const page = await browser.newPage({ viewport: { width: 1080, height: 340 } });
  for (const [key, c] of Object.entries(CAPTIONS)) {
    await page.setContent(`<html><body style="margin:0;width:1080px;height:340px;background:#0f2a4a;color:#fff;font-family:'IPAPGothic','IPAGothic',sans-serif;display:flex;flex-direction:column;justify-content:center;padding:0 56px;box-sizing:border-box;position:relative">
      <div style="font-size:66px;font-weight:bold;line-height:1.25">${c.big}</div>
      <div style="font-size:36px;margin-top:20px;color:#dbeafe;line-height:1.35">${c.small}</div>
      ${c.note ? '<div style="position:absolute;right:40px;top:22px;font-size:28px;color:#0f2a4a;background:#fde68a;padding:4px 14px;border-radius:8px">画面はイメージです</div>' : ''}
    </body></html>`);
    await page.screenshot({ path: path.join(WORK, `cap-${key}.png`) });
  }
  // 表紙（動画の最初と最後、ポートフォリオの表紙）
  for (const kind of ['cover', 'end']) {
    const pg = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    const shot = fs.readFileSync(path.join(WORK, 'cover-app.png')).toString('base64');
    await pg.setContent(`<html><body style="margin:0;width:1080px;height:1920px;background:#0f2a4a;color:#fff;font-family:'IPAPGothic','IPAGothic',sans-serif;text-align:center;overflow:hidden">
      <div style="padding-top:110px;font-size:110px;font-weight:bold">現場マップ</div>
      <div style="margin-top:36px;font-size:52px;line-height:1.45">住所のない場所を、<br>自分だけの地図に残す</div>
      <img src="data:image/png;base64,${shot}" style="margin-top:70px;width:560px;border-radius:44px;border:10px solid #fff">
      <div style="margin-top:56px;font-size:40px;color:#dbeafe">${kind === 'end' ? 'https://yuhei-bot.github.io/-map/' : '現場の作業員が使うことを想定して作ったスマホ向けの地図'}</div>
    </body></html>`);
    await pg.screenshot({ path: path.join(kind === 'cover' ? OUT : WORK, kind === 'cover' ? 'cover.png' : 'end.png') });
    await pg.close();
  }
  await page.close();
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ja-JP',
    geolocation: HERE, permissions: ['geolocation']
  });
  await ctx.route('https://msearch.gsi.go.jp/**', async r => {
    const q = new URL(r.request().url()).searchParams.get('q');
    await sleep(500);
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(GSI[q] || []) });
  });
  await ctx.addInitScript(r => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.clear();
      localStorage.setItem('field_archive_v5', JSON.stringify(r));
      localStorage.setItem('genba_location_explained', '1');
      localStorage.setItem('genba_voice_explained', '1');
      localStorage.setItem('genba_last_export', String(Date.now()));
    }
    // 地図アプリは開かない（録画用）
    window.open = () => ({});
    // 送る：スマホの「共有」のかわりに、送る文を見せる（録画用のイメージ）
    navigator.share = d => {
      const box = document.createElement('div');
      box.id = 'demo-share';
      box.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2000;background:#fff;border-top:3px solid #1e3a5f;border-radius:18px 18px 0 0;padding:20px 20px 28px;font-size:16px;color:#111;box-shadow:0 -6px 24px rgba(0,0,0,.25)';
      box.innerHTML = '<div style="font-weight:bold;font-size:17px;margin-bottom:10px">LINE などに送る文</div><pre style="white-space:pre-wrap;word-break:break-all;margin:0;font-family:inherit;line-height:1.6;background:#f1f5f9;padding:12px;border-radius:10px"></pre>';
      box.querySelector('pre').textContent = d.text;
      document.body.appendChild(box);
      return new Promise(res => { window.__closeShare = () => { box.remove(); res(); }; });
    };
    // 声：テスト用の答えを使う
    window.__speech = {};
    function Fake() { this.lang = ''; }
    Fake.prototype.start = function () { window.__speech.current = this; };
    Fake.prototype.abort = function () {};
    window.__speech.say = t => { const r = window.__speech.current; r.onresult({ results: [[{ transcript: t }]] }); r.onend(); };
    window.SpeechRecognition = Fake; window.webkitSpeechRecognition = Fake;
    // どこを押したかが分かる丸（録画用）
    addEventListener('pointerdown', e => {
      const c = document.createElement('div');
      c.style.cssText = `position:fixed;left:${e.clientX - 26}px;top:${e.clientY - 26}px;width:52px;height:52px;border-radius:50%;background:rgba(250,204,21,.55);border:3px solid #ca8a04;z-index:3000;pointer-events:none;transition:transform .5s,opacity .5s`;
      document.documentElement.appendChild(c);
      requestAnimationFrame(() => { c.style.transform = 'scale(1.6)'; c.style.opacity = '0'; });
      setTimeout(() => c.remove(), 700);
    }, true);
  }, RECORDS);

  const page = await ctx.newPage();
  // 画面をくっきり録画する（スマホと同じ2倍の細かさ）
  const frames = [];
  const cdp = await ctx.newCDPSession(page);
  cdp.on('Page.screencastFrame', f => {
    frames.push({ t: Date.now(), data: f.data });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 780, maxHeight: 1688, everyNthFrame: 1 });
  t0 = Date.now();
  const tap = async (sel, wait = 900) => { await page.click(sel); await sleep(wait); };

  // 1. アプリを開く
  await page.goto(APP);
  await page.waitForSelector('.me-wrap');
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(600);
  mark('open');
  await page.screenshot({ path: path.join(WORK, 'cover-app.png') });
  await sleep(5000);

  // 2. いまの場所を記録する → しるし「工事」・メモ・保存
  mark('record');
  await sleep(1800);
  await tap('#record-here', 1600);
  mark('mark');
  await tap('.icon-choice:has-text("工事")', 1200);
  await page.locator('#until-field').scrollIntoViewIfNeeded();
  await sleep(500);
  await tap('.until-choice[data-kind="month"]', 1200);
  await page.locator('#memo-input').scrollIntoViewIfNeeded();
  await page.click('#memo-input');
  await page.keyboard.type('歩道工事。資材は北がわのゲートから', { delay: 110 });
  await sleep(1200);
  await tap('#editor-save', 2200);
  if (await page.isVisible('#card-close')) await tap('#card-close', 800);

  // 3. 記録をおして、距離と「この場所へ行く」
  mark('card');
  await page.click('.leaflet-marker-icon:has-text("🚛")');
  await sleep(5200);

  // 4. 行き方えらび
  mark('mode');
  await tap('#card-go', 3600);
  await tap('#dialog-buttons button:text-matches("^🚶 歩き")', 1200);

  // 5. この場所を送る
  mark('share');
  await tap('#card-share', 5200);
  await page.evaluate(() => window.__closeShare && window.__closeShare());
  await sleep(500);
  await tap('#card-close', 900);

  // 6. 声で「搬入口へ行く」→ 確認の画面
  mark('voice');
  await tap('#voice-command', 1500);
  await page.evaluate(() => window.__speech.say('搬入口へ行く'));
  await sleep(4000);
  mark('confirm');
  await tap('#voice-choices li >> nth=0 >> button:has-text("行く")', 3400);
  await tap('#dialog-buttons button:has-text("やめる")', 900);
  if (await page.isVisible('#voice')) {
    const close = page.locator('#voice button:has-text("とじる"), #voice button:has-text("やめる")').first();
    if (await close.count()) await tap(close, 800);
  }

  // 7. 住所・駅名でさがす
  mark('place');
  await tap('#open-list', 1200);
  await tap('#open-place', 1000);
  await page.click('#place-input');
  await page.keyboard.type('渋谷駅', { delay: 200 });
  await sleep(700);
  await tap('#place-go', 2600);
  mark('found');
  await tap('#place-items li >> nth=0 >> button', 5500);
  mark('end');

  await sleep(300);
  await cdp.send('Page.stopScreencast');
  await ctx.close();
  // こま（静止画）をならべて動画にする
  const FR = path.join(WORK, 'frames');
  fs.mkdirSync(FR);
  const endMs = marks[marks.length - 1][0] * 1000 + 500;
  const lines = [];
  frames.forEach((f, i) => {
    const name = path.join(FR, String(i).padStart(5, '0') + '.jpg');
    fs.writeFileSync(name, Buffer.from(f.data, 'base64'));
    const next = frames[i + 1] ? frames[i + 1].t - t0 : endMs;
    lines.push(`file '${name}'`, `duration ${Math.max(0.001, (next - (f.t - t0)) / 1000).toFixed(3)}`);
  });
  // 最初のこまの前は、最初のこまを見せておく
  const first = (frames[0].t - t0) / 1000;
  lines.unshift(`file '${path.join(FR, '00000.jpg')}'`, `duration ${Math.max(0.001, first).toFixed(3)}`);
  lines.push(`file '${path.join(FR, String(frames.length - 1).padStart(5, '0') + '.jpg')}'`);
  fs.writeFileSync(path.join(WORK, 'frames.txt'), lines.join('\n'));
  const raw = path.join(WORK, 'raw.mp4');
  execFileSync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', path.join(WORK, 'frames.txt'), '-vf', 'fps=30,scale=780:1688,setsar=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', raw], { stdio: 'inherit' });
  await renderCaptions(browser);
  await browser.close();
  fs.writeFileSync(path.join(WORK, 'marks.json'), JSON.stringify(marks));

  // ===== つなげる =====
  // 画面：1080x1920。上に説明文字（340）、下にアプリ（高さ1560）
  const keys = marks.map(m => m[1]).filter(k => CAPTIONS[k]);
  const inputs = ['-f', 'lavfi', '-i', 'color=c=0x0f2a4a:s=1080x1920:r=30', '-i', raw];
  keys.forEach(k => inputs.push('-i', path.join(WORK, `cap-${k}.png`)));
  const total = marks[marks.length - 1][1] === 'end' ? marks[marks.length - 1][0] + 0.5 : null;
  let f = `[1:v]scale=-2:1560,setsar=1[app];[0:v][app]overlay=(W-w)/2:350:shortest=1[v0]`;
  keys.forEach((k, i) => {
    const s = marks.find(m => m[1] === k)[0];
    const idx = marks.findIndex(m => m[1] === k);
    const e = marks[idx + 1] ? marks[idx + 1][0] : 999;
    f += `;[v${i}][${i + 2}:v]overlay=0:0:enable='between(t,${s.toFixed(2)},${e.toFixed(2)})'[v${i + 1}]`;
  });
  const start = marks[0][0];
  const body = path.join(WORK, 'body.mp4');
  execFileSync('ffmpeg', ['-y', ...inputs, '-filter_complex', f, '-map', `[v${keys.length}]`,
    '-ss', String(start), '-t', String(total - start), '-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', body], { stdio: 'inherit' });
  // 表紙3秒 + 本体 + 最後4秒
  const still = (img, sec, out) => execFileSync('ffmpeg', ['-y', '-loop', '1', '-i', img, '-t', String(sec), '-r', '30', '-vf', 'scale=1080:1920,setsar=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out], { stdio: 'inherit' });
  still(path.join(OUT, 'cover.png'), 3, path.join(WORK, 'a.mp4'));
  still(path.join(WORK, 'end.png'), 4, path.join(WORK, 'c.mp4'));
  fs.writeFileSync(path.join(WORK, 'list.txt'), ['a.mp4', 'body.mp4', 'c.mp4'].map(n => `file '${path.join(WORK, n)}'`).join('\n'));
  execFileSync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', path.join(WORK, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', path.join(OUT, 'genba-map-demo.mp4')], { stdio: 'inherit' });
  console.log('marks', JSON.stringify(marks));
})();
