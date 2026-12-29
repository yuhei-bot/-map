// 家計簿の紹介動画（スマホの縦長）と表紙を作る
//   1. いちばん上のフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. node kakeibo/portfolio/make-video.js   （ffmpeg がいる）
// 出てくる記録は、すべて架空のもの。レシートの場面は準備中の機能なので、にせものの答えで動かし、画面にもそう書く。
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { openApp } = require('./demo');

const OUT = __dirname, WORK = path.join(OUT, '.work', 'video');
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(path.join(WORK, 'frames'), { recursive: true });
const GREEN = '#14532d', FONT = "'IPAPGothic','IPAGothic',sans-serif";
const sleep = ms => new Promise(r => setTimeout(r, ms));

const CAPTIONS = {
  open: ['あと何円使えるか、すぐ分かる', '開いた画面に、今月使った金額と、のこりが出る'],
  record: ['金額と種類をえらぶだけ', '大きなボタンで、片手で記録できる'],
  quick: ['いつもの買いものは、ボタン1つ', '同じ記録を2回すると、自動でボタンが出る'],
  calendar: ['いつ、いくら使ったかはカレンダーで', '日にちをおすと、その日の中身が出る'],
  limits: ['使いすぎに気づける', '種類ごとに「あといくら」。何に使ったかも、多い順に'],
  year: ['1年のまとめも、ひと目で', '月をおすと、その月の中身が見られる'],
  search: ['「あれ、いくらだった？」もさがせる', 'お店の名前・種類・金額で。合計も出る'],
  safe: ['記録は、スマホの中だけ', 'ファイルに書き出せば、機種変更でも引きつげる'],
  receipt: ['レシートの写真から、自動で入力', '外のAIが金額・日にち・お店を読む', 1],
  check: ['保存するのは、人が確かめてから', 'AIがまちがえても、そのままは残らない', 1]
};

(async () => {
  const browser = await chromium.launch();
  const { ctx, page } = await openApp(browser, { receipt: true });
  await page.addStyleTag({ content: '#receipt-card{display:none!important}' }); // 公開しているものと同じ設定の画面にする
  await page.evaluate(() => addEventListener('pointerdown', e => { // どこを押したかが分かる丸
    const c = document.createElement('div');
    c.popover = 'manual';
    c.style.cssText = `position:fixed;inset:auto;margin:0;padding:0;left:${e.clientX - 26}px;top:${e.clientY - 26}px;width:52px;height:52px;border-radius:50%;background:rgba(250,204,21,.55);border:3px solid #ca8a04;pointer-events:none;transition:transform .5s,opacity .5s`;
    document.body.appendChild(c); c.showPopover();
    requestAnimationFrame(() => { c.style.transform = 'scale(1.6)'; c.style.opacity = '0'; });
    setTimeout(() => c.remove(), 700);
  }, true));
  await page.screenshot({ path: path.join(WORK, 'app.png') });

  const frames = [], marks = [];
  const cdp = await ctx.newCDPSession(page);
  cdp.on('Page.screencastFrame', f => { frames.push([Date.now(), f.data]); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  const t0 = Date.now();
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 780, maxHeight: 1688 });
  const mark = k => marks.push([(Date.now() - t0) / 1000, k]);
  const tap = async (sel, wait = 700) => { await page.click(sel); await sleep(wait); };
  const key = async (s, wait = 330) => { for (const c of s) await tap(c === '+' ? '#keypad .plus' : `#keypad button:text-is("${c}")`, wait); };
  const scroll = async (sel, wait = 1200) => { await page.evaluate(s => { const e = document.querySelector(s); scrollTo({ top: e.getBoundingClientRect().top + scrollY - 14, behavior: 'smooth' }); }, sel); await sleep(wait); };
  await page.evaluate(() => { document.body.style.outline = '0 solid'; });

  mark('open'); await sleep(4200);
  mark('record'); await sleep(900);
  await tap('#add', 1100); await key('580', 420); await sleep(500);
  await tap('#cats button:has-text("食べもの")', 1100); await tap('#save', 2600);
  mark('quick'); await tap('#add', 1700); await tap('#quick-list button:has-text("コーヒー")', 1700); await tap('#save', 2000);
  mark('calendar'); await scroll('#calendar-box', 1700); await tap('#calendar button:nth-child(12)', 3300);
  mark('limits'); await scroll('#limits', 5200);
  mark('year'); await page.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' })); await sleep(900);
  await tap('#open-year', 1800); await page.evaluate(() => scrollTo({ top: 300, behavior: 'smooth' })); await sleep(3000); await page.evaluate(() => scrollTo(0, 0)); await tap('#year .back', 500);
  mark('search'); await tap('#open-search', 700); await page.keyboard.type('見本スーパー', { delay: 170 }); await sleep(3200); await tap('#search .back', 300);
  mark('safe'); await sleep(500);
  await tap('#open-settings', 500); await page.evaluate(() => { const e = document.getElementById('export').closest('section'); scrollTo({ top: e.offsetTop - 14, behavior: 'smooth' }); }); await sleep(4300);
  // ここから準備中のレシート機能
  await page.evaluate(() => localStorage.setItem('kakeibo_receipt', 'mihon'));
  await page.click('#settings .back'); await page.waitForSelector('#open-receipt:not([hidden])'); await page.evaluate(() => scrollTo(0, 0));
  mark('receipt'); await sleep(1300); await tap('#open-receipt', 1900);
  await page.locator('#receipt-camera').dispatchEvent('pointerdown', await page.evaluate(() => { const r = document.getElementById('receipt-camera').getBoundingClientRect(); return { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }; }));
  await sleep(500);
  const png = await page.evaluate(() => { // 見本のレシート（架空のお店）
    const c = document.createElement('canvas'); c.width = 780; c.height = 1688; const g = c.getContext('2d');
    g.fillStyle = '#3f3a36'; g.fillRect(0, 0, 780, 1688); g.fillStyle = '#fffdf7'; g.fillRect(110, 300, 560, 1000); g.fillStyle = '#111';
    const t = (s, x, y, f, a) => { g.font = f + 'px IPAGothic'; g.textAlign = a || 'left'; g.fillText(s, x, y); };
    t('見本スーパー', 390, 390, 52, 'center'); t('（架空のお店です）', 390, 440, 28, 'center'); t('2026年12月20日 17:42', 390, 510, 32, 'center');
    [['牛乳', 238], ['食パン', 178], ['たまご', 268], ['とり肉', 692]].forEach(([n, y], i) => { t(n, 150, 610 + i * 70, 38); t('¥' + y, 630, 610 + i * 70, 38, 'right'); });
    t('小計', 150, 930, 34); t('¥1,376', 630, 930, 34, 'right'); t('税 8%', 150, 985, 34); t('¥110', 630, 985, 34, 'right');
    g.fillRect(150, 1020, 480, 3); t('合計', 150, 1090, 54); t('¥1,486', 630, 1090, 54, 'right'); t('見本のレシート', 390, 1230, 30, 'center');
    const url = c.toDataURL('image/png');
    const d = document.createElement('dialog'); d.id = 'demo-photo'; d.style.cssText = 'padding:0;border:0;border-radius:0;margin:0;width:100vw;height:100vh;max-width:none;max-height:none;overflow:hidden';
    const i = new Image(); i.src = url; i.style.cssText = 'width:100%;display:block'; d.append(i); document.body.append(d); d.showModal();
    return url.split(',')[1];
  });
  await sleep(2300); await page.evaluate(() => document.getElementById('demo-photo').remove());
  await page.setInputFiles('#receipt-camera input', { name: 'r.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.waitForSelector('#entry:not([hidden])');
  mark('check'); await sleep(3600); await tap('#save', 2600);
  mark('end');
  await cdp.send('Page.stopScreencast'); await ctx.close();

  // 説明の文字・表紙
  const cap = await browser.newPage({ viewport: { width: 1080, height: 340 } });
  for (const [k, [big, small, note]] of Object.entries(CAPTIONS)) {
    await cap.setContent(`<body style="margin:0;height:340px;background:${GREEN};color:#fff;font-family:${FONT};display:flex;flex-direction:column;justify-content:center;padding:${note ? 50 : 0}px 50px 0;box-sizing:border-box;position:relative">
      <div style="font-size:60px;font-weight:bold;line-height:1.25;white-space:nowrap">${big}</div><div style="font-size:36px;margin-top:18px;color:#dcfce7;white-space:nowrap">${small}</div>
      ${note ? '<div style="position:absolute;left:50px;top:28px;font-size:32px;font-weight:bold;color:#111;background:#fde68a;padding:6px 16px;border-radius:8px">準備中の機能です（画面はイメージ）</div>' : ''}</body>`);
    if (await cap.evaluate(() => [...document.querySelectorAll('div')].some(d => d.getBoundingClientRect().right > 1080))) throw new Error('文字がはみ出す：' + big);
    await cap.screenshot({ path: path.join(WORK, `cap-${k}.png`) });
  }
  await cap.setViewportSize({ width: 1080, height: 1920 });
  const shot = fs.readFileSync(path.join(WORK, 'app.png')).toString('base64');
  for (const [file, foot] of [[path.join(OUT, 'cover.png'), '個人で作った、スマホ向けの試作品'], [path.join(WORK, 'end.png'), 'https://yuhei-bot.github.io/-map/kakeibo/']]) {
    await cap.setContent(`<body style="margin:0;height:1920px;background:${GREEN};color:#fff;font-family:${FONT};text-align:center;overflow:hidden">
      <div style="padding-top:110px;font-size:104px;font-weight:bold">かんたん家計簿</div><div style="margin-top:36px;font-size:52px;line-height:1.45">金額と、何に使ったかを<br>えらぶだけ</div>
      <img src="data:image/png;base64,${shot}" style="margin-top:66px;width:560px;border-radius:44px;border:10px solid #fff"><div style="margin-top:52px;font-size:42px;color:#dcfce7">${foot}</div></body>`);
    await cap.waitForTimeout(200); await cap.screenshot({ path: file });
  }
  await browser.close();

  // つなげる
  const ff = a => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a], { stdio: 'inherit' });
  const w = f => path.join(WORK, f), end = marks[marks.length - 1][0], lines = [];
  frames.forEach(([t, d], i) => {
    const f = path.join(WORK, 'frames', String(i).padStart(5, '0') + '.jpg'); fs.writeFileSync(f, Buffer.from(d, 'base64'));
    const from = i ? t : t0, to = frames[i + 1] ? frames[i + 1][0] : t0 + end * 1000 + 300;
    lines.push(`file '${f}'`, `duration ${Math.max(0.001, (to - from) / 1000).toFixed(3)}`);
  });
  lines.push(lines[lines.length - 2]);
  fs.writeFileSync(w('frames.txt'), lines.join('\n'));
  const keys = marks.slice(0, -1), enc = ['-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '21'];
  let g = '[1:v]fps=30,scale=-2:1560,setsar=1[a];[0:v][a]overlay=(W-w)/2:350[v0]';
  keys.forEach(([s], i) => { g += `;[v${i}][${i + 2}:v]overlay=0:0:enable='gte(t,${s.toFixed(2)})*lt(t,${marks[i + 1][0].toFixed(2)})'[v${i + 1}]`; });
  ff(['-f', 'lavfi', '-i', `color=c=0x14532d:s=1080x1920:r=30:d=${end.toFixed(2)}`, '-f', 'concat', '-safe', '0', '-i', w('frames.txt'), ...keys.flatMap(([, k]) => ['-i', w(`cap-${k}.png`)]), '-filter_complex', g, '-map', `[v${keys.length}]`, '-t', end.toFixed(2), ...enc, w('body.mp4')]);
  for (const [img, sec, o] of [[path.join(OUT, 'cover.png'), 3, 'a.mp4'], [w('end.png'), 4, 'c.mp4']]) ff(['-loop', '1', '-i', img, '-t', String(sec), '-vf', 'setsar=1', ...enc, w(o)]);
  ff(['-i', w('a.mp4'), '-i', w('body.mp4'), '-i', w('c.mp4'), '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1[v]', '-map', '[v]', ...enc, '-movflags', '+faststart', path.join(OUT, 'kakeibo-demo.mp4')]);
  console.log(JSON.stringify(marks), frames.length);
})().catch(e => { console.error(e); process.exit(1); });
