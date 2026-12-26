// 「声でメモ・声でさがす・声で操作」のテスト
// 本物のマイクは使えないので、「話した言葉」をテストから渡す、にせものの声の入力を使う
// 3つの視点：はじめて使う人・毎日使う人・わざと変な操作をする人（聞きまちがい・マイクを許可しない・電波を切る）
// 使い方：
//   1. このフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. べつの画面で    node tests/check-voice.js
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const { check, measure, newPage, summary } = require('./helpers');
const URL = process.env.APP_URL || 'http://127.0.0.1:8765/index.html';
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

// ===== 0. 言葉の聞き分け（画面なし） =====
{
  global.window = {};
  require('../js/voice.js');
  const V = global.window.GenbaVoice;
  const cases = [
    ['搬入口へ行く', { type: 'go', place: '搬入口' }],
    ['搬入口に行きたい', { type: 'go', place: '搬入口' }],
    ['裏口まで案内して', { type: 'go', place: '裏口' }],
    ['駐車場 行く', { type: 'go', place: '駐車場' }],
    ['トラックへいく', { type: 'go', place: 'トラック' }],
    ['ここを記録', { type: 'record' }],
    ['ここを記録して', { type: 'record' }],
    ['今の場所を記録してください', { type: 'record' }],
    ['記録する', { type: 'record' }],
    ['ここへ行く', { type: 'unknown' }],
    ['今日の天気は', { type: 'unknown' }],
    ['', { type: 'unknown' }],
    ['行く', { type: 'unknown' }]
  ];
  cases.forEach(([text, want]) => {
    const got = V.parseCommand(text);
    check(`[0] 「${text}」→ ${want.type}${want.place ? '（' + want.place + '）' : ''}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  });
  check('[0] カタカナとひらがなは同じものとしてくらべる', V.normalize('トラック') === V.normalize('とらっく'));
  check('[0] 空白・記号はくらべるときに無視する', V.normalize(' 搬入 口。') === V.normalize('搬入口'));
  delete global.window;
}

const HERE = { latitude: 35.6800, longitude: 139.7600 }; // 架空の「いまの場所」
const SAMPLE = [
  { id: 1700000000000, lat: 35.6812, lng: 139.7671, text: '搬入口。トラックは右がわ（見本）', icon: '🚛', media: null, type: null, isFav: true },
  { id: 1700000100000, lat: 35.6838, lng: 139.7655, text: '裏口。インターホンは左の柱（見本）', icon: '🏢', media: null, type: null, isFav: false },
  { id: 1700000200000, lat: 35.6802, lng: 139.7603, text: '第二搬入口（見本）', icon: '🚧', media: null, type: null, isFav: false }
];
function seed(page, opts = {}) {
  return page.addInitScript(([r, o]) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('field_archive_v5', JSON.stringify(r));
      localStorage.setItem('genba_location_explained', '1');
      if (o.voiceExplained) localStorage.setItem('genba_voice_explained', '1');
    }
    // にせものの声の入力。 __speech.say('ことば') / __speech.fail('not-allowed')
    window.__speech = { started: 0, current: null };
    if (o.noVoice) { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; return; }
    function Fake() { this.lang = ''; }
    Fake.prototype.start = function () { window.__speech.started++; window.__speech.current = this; window.__speech.lang = this.lang; };
    Fake.prototype.abort = function () { window.__speech.aborted = (window.__speech.aborted || 0) + 1; };
    window.__speech.say = t => { const r = window.__speech.current; r.onresult({ results: [[{ transcript: t }]] }); r.onend(); };
    window.__speech.fail = code => { const r = window.__speech.current; r.onerror({ error: code }); r.onend(); };
    window.SpeechRecognition = Fake;
    window.webkitSpeechRecognition = Fake;
  }, [SAMPLE, opts]);
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('field_archive_v5') || '[]'));
const say = (page, t) => page.evaluate(t => window.__speech.say(t), t);
const fail = (page, c) => page.evaluate(c => window.__speech.fail(c), c);
const text = (page, sel) => page.textContent(sel);
const voiceBtn = (page, label) => page.click(`#voice-buttons button:has-text("${label}")`);
const rect = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { w: r.width, h: r.height }; }, sel);

(async () => {
  const browser = await chromium.launch();

  // ===== 1回目：はじめて使う人 =====
  {
    const { ctx, page, errors } = await newPage(browser, { geolocation: HERE, permissions: ['geolocation'] });
    await seed(page);
    await page.goto(URL);
    await page.waitForSelector('.me-wrap');
    check('[1] 地図の画面に「🎤 声で操作」がある', (await text(page, '#voice-command')).includes('声で操作'));
    const main = await rect(page, '#record-here'), vc = await rect(page, '#voice-command');
    check('[1] いちばん目立つのは「いまの場所を記録する」のまま', main.w * main.h > vc.w * vc.h * 2 && (await page.getAttribute('#voice-command', 'class')).includes('button-secondary'));
    check('[1] 「声で操作」は 56px 以上', vc.h >= 56 && vc.w >= 56, Math.round(vc.w) + 'x' + Math.round(vc.h));
    await measure(page, '1 地図');
    await page.screenshot({ path: OUT + '/v1-map.png' });

    // 声でメモ
    await page.click('#record-here');
    await page.waitForSelector('#editor:not([hidden])');
    check('[1] 記録の画面に「🎤 声でメモ」がある', await page.isVisible('#voice-memo'));
    await page.fill('#memo-input', '前回は門が閉まっていた');
    await page.click('#voice-memo');
    check('[1] はじめては、マイクを何に使うかの説明が先に出る', (await text(page, '#dialog-title')) === 'マイクを使います');
    const ex = await text(page, '#dialog-message');
    check('[1] 説明に、声が Google や Apple で処理されることが書いてある', ex.includes('Google') && ex.includes('Apple'), ex);
    check('[1] 説明の画面では、まだ聞きはじめない', await page.evaluate(() => window.__speech.started) === 0);
    await page.screenshot({ path: OUT + '/v1-explain.png' });
    await page.click('#dialog-buttons button:has-text("つづける")');
    check('[1] 「つづける」で聞きはじめる（日本語で）', await page.evaluate(() => window.__speech.started === 1 && window.__speech.lang === 'ja-JP'));
    check('[1] 聞いている間は「聞いています」と出る', (await text(page, '#voice-status')).includes('聞いています') && (await text(page, '#voice-title')).includes('声でメモ'));
    await measure(page, '1 聞いている');
    await page.screenshot({ path: OUT + '/v1-listening.png' });
    await say(page, 'トラックは右側に止める');
    check('[1] 聞き取った言葉を、文字で見せる', (await page.inputValue('#voice-text')) === 'トラックは右側に止める');
    check('[1] 聞き取ったあと、文字の欄には合わせない（キーボードでボタンがかくれないように）', await page.evaluate(() => document.activeElement.id) !== 'voice-text');
    check('[1] まだメモには入っていない（ボタンをおすまで）', (await page.inputValue('#memo-input')) === '前回は門が閉まっていた');
    await measure(page, '1 聞き取った');
    await page.screenshot({ path: OUT + '/v1-heard.png' });
    await page.fill('#voice-text', 'トラックは右がわにとめる');
    await voiceBtn(page, 'メモに入れる');
    check('[1] 直した言葉が、もとのメモのうしろに入る', (await page.inputValue('#memo-input')) === '前回は門が閉まっていた\nトラックは右がわにとめる', JSON.stringify(await page.inputValue('#memo-input')));
    check('[1] 声でメモを入れても、勝手には保存しない', (await stored(page)).length === 3);
    await page.click('#editor-save');
    check('[1] 「保存する」で保存される', (await stored(page)).some(d => d.text === '前回は門が閉まっていた\nトラックは右がわにとめる'));

    // 声でさがす（2回目からは説明なし）
    if (await page.isVisible('#card-close')) await page.click('#card-close');
    await page.click('#open-list');
    check('[1] 一覧に「🎤 声でさがす」がある', await page.isVisible('#voice-search'));
    await page.click('#voice-search');
    check('[1] 2回目からは説明なしで、すぐ聞く', await page.isHidden('#dialog') && await page.isVisible('#voice'));
    await say(page, '裏口');
    await voiceBtn(page, 'この言葉でさがす');
    check('[1] 聞き取った言葉で一覧をさがす', (await page.inputValue('#search-input')) === '裏口' && (await text(page, '#list-count')).includes('1件'), await text(page, '#list-count'));
    check('[1] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ===== 2回目：毎日使う人（声で操作） =====
  {
    const { ctx, page, errors } = await newPage(browser, { geolocation: HERE, permissions: ['geolocation'] });
    await seed(page, { voiceExplained: true });
    await page.goto(URL);
    await page.waitForSelector('.me-wrap');
    await page.click('#voice-command');
    check('[2] 声で操作：何と話せばいいかを出す', (await text(page, '#voice-status')).includes('ここを記録'));
    await say(page, '搬入口へ行く');
    check('[2] 聞き取った言葉を、そのまま見せる', (await page.inputValue('#voice-text')) === '搬入口へ行く');
    const items = await page.$$eval('#voice-choices .voice-choice-memo', els => els.map(e => e.textContent));
    check('[2] 候補が2つ以上なら、近い順にならべる', items.length === 2 && items[0].startsWith('第二搬入口') && items[1].startsWith('搬入口'), JSON.stringify(items));
    check('[2] 候補に距離が出る', (await text(page, '#voice-choices')).includes('まっすぐで'));
    check('[2] 「行く」をおすまで、地図アプリは開かない', (await page.evaluate(() => window.__opened.length)) === 0);
    await measure(page, '2 候補');
    await page.screenshot({ path: OUT + '/v2-choices.png' });
    await page.click('#voice-choices li >> nth=1 >> button:has-text("行く")');
    await page.click('#dialog-buttons button:text-matches("^🚗 車")');
    const opened = await page.evaluate(() => window.__opened);
    check('[2] 「行く」で Googleマップの道案内を開く（えらんだ場所）', opened.length === 1 && opened[0].includes('google.com/maps/dir') && opened[0].includes('35.681200'), opened.join(' '));
    check('[2] 開いたあと、声の画面はとじる', await page.isHidden('#voice'));

    // ここを記録
    await page.click('#voice-command');
    await say(page, 'ここを記録');
    check('[2] 「ここを記録」は、することを文字で見せる', (await text(page, '#voice-meaning')).includes('記録の画面を開きます'));
    check('[2] まだ記録の画面は開かない', await page.isHidden('#editor'));
    await voiceBtn(page, '記録の画面を開く');
    await page.waitForSelector('#editor:not([hidden])');
    check('[2] 「記録の画面を開く」で、いまの場所の記録の画面が開く', (await text(page, '#editor-title')).includes('いまの場所'));
    check('[2] 勝手に保存はしない', (await stored(page)).length === 3);
    await page.click('#editor-cancel');
    check('[2] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // iPhone：Appleマップもえらべる
  {
    const { ctx, page } = await newPage(browser, { ...devices['iPhone 13'], geolocation: HERE, permissions: ['geolocation'] });
    await seed(page, { voiceExplained: true });
    await page.goto(URL);
    await page.waitForSelector('#map .leaflet-marker-icon');
    await page.click('#voice-command');
    await say(page, '裏口に行きたい');
    check('[2-iPhone] 候補が1つでも、「行く」をおすまで開かない', (await page.$$('#voice-choices li')).length === 1 && (await page.evaluate(() => window.__opened.length)) === 0);
    await page.click('#voice-choices button:has-text("行く")');
    await page.click('#dialog-buttons button:has-text("歩き")');
    check('[2-iPhone] Googleマップか Appleマップかをえらべる', await page.isVisible('#dialog-buttons button:has-text("Appleマップ")'));
    await page.click('#dialog-buttons button:has-text("Appleマップ")');
    const op = await page.evaluate(() => window.__opened);
    check('[2-iPhone] Appleマップを開く', op.length === 1 && op[0].startsWith('https://maps.apple.com/?daddr=35.683800'), op.join(' '));
    await ctx.close();
  }

  // ===== 3回目：わざと変な操作をする人 =====
  {
    const { ctx, page, errors } = await newPage(browser, { viewport: { width: 320, height: 640 }, geolocation: HERE, permissions: ['geolocation'] });
    await seed(page, { voiceExplained: true });
    // 住所さがし（国土地理院）のかわり。「うらぐち」は見つからない、「コンビニ」はサービスが止まっている
    const asked = [];
    await page.route('https://msearch.gsi.go.jp/**', r => {
      const q = new globalThis.URL(r.request().url()).searchParams.get('q'); asked.push(q);
      if (q === 'コンビニ') return r.fulfill({ status: 503, body: 'down' });
      if (q === '東京駅') return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify([{ geometry: { coordinates: [139.7671, 35.6812], type: 'Point' }, type: 'Feature', properties: { addressCode: '', title: '東京駅（見本）' } }]) });
      return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '[]' });
    });
    await page.goto(URL);
    await page.waitForSelector('.me-wrap');
    await measure(page, '3 幅320 地図');

    // 聞きまちがい → 直すと候補が出る
    await page.click('#voice-command');
    await say(page, 'うらぐちへいく');
    check('[3] 記録にないときは、住所・駅名でさがすボタンを出す', (await text(page, '#voice-meaning')).includes('記録はありません') && await page.isVisible('#voice-address'), await text(page, '#voice-meaning'));
    check('[3] ボタンをおすまで、住所さがしは問い合わせない', asked.length === 0);
    check('[3] 住所さがしの出どころ（国土地理院）を書く', await page.isVisible('#voice-source') && (await text(page, '#voice-source')).includes('国土地理院'));
    await page.click('#voice-address');
    await page.waitForFunction(() => document.getElementById('voice-meaning').textContent.includes('見つかりませんでした'));
    check('[3] 住所でも見つからないと「もう一度話すか、文字でさがしてください」', (await text(page, '#voice-meaning')) === '見つかりませんでした。もう一度話すか、文字でさがしてください。' && asked.length === 1, await text(page, '#voice-meaning'));
    await page.screenshot({ path: OUT + '/v3-notfound.png' });
    await page.fill('#voice-text', '裏口へいく');
    check('[3] 聞き取った言葉を直すと、その場で候補が出る', (await page.$$('#voice-choices li')).length === 1);
    await measure(page, '3 幅320 候補');

    // 何の操作かわからない言葉
    await voiceBtn(page, 'もう一度話す');
    await say(page, '今日の天気は');
    check('[3] わからない言葉：「〇〇へ行く」か「ここを記録」と案内する', (await text(page, '#voice-meaning')).includes('わかりませんでした'));
    check('[3] わからない言葉では、何も動かない', (await page.evaluate(() => window.__opened.length)) === 0 && await page.isHidden('#editor'));

    // 記録にない場所 → 文字でさがす
    await voiceBtn(page, 'もう一度話す');
    await say(page, 'コンビニへ行く');
    await page.click('#voice-address');
    await page.waitForFunction(() => document.getElementById('voice-meaning').textContent.includes('今は'));
    check('[3] 住所さがしが止まっていると「今は住所でさがせません…」', (await text(page, '#voice-meaning')) === '今は住所でさがせません。地図を動かして、場所をおして記録できます。');
    await measure(page, '3 幅320 住所さがし止まり');
    // 記録にも住所にもある → 「行く」で道案内
    await voiceBtn(page, 'もう一度話す');
    await say(page, '東京駅へ行く');
    await page.click('#voice-address');
    await page.waitForSelector('#voice-choices li');
    check('[3] 住所・駅名で見つかると、候補と「行く」が出る', (await text(page, '#voice-choices')).includes('東京駅（見本）'));
    check('[3] 「行く」をおすまで、地図アプリは開かない', (await page.evaluate(() => window.__opened.length)) === 0);
    await page.click('#voice-choices button:has-text("行く")');
    await page.click('#dialog-buttons button:text-matches("^🚗 車")');
    const op = await page.evaluate(() => window.__opened);
    check('[3] 「行く」で、さがした場所へ道案内を開く', op.length === 1 && op[0].includes('35.681200'), op.join(' '));
    await page.evaluate(() => { window.__opened.length = 0; });
    // 住所さがしの答えが来る前にやめる → あとで答えが来ても何もしない
    await page.click('#voice-command');
    await say(page, 'うらぐちへいく');
    await page.click('#voice-address');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    check('[3] 住所さがしの途中でやめても、声の画面は出てこない', await page.isHidden('#voice'));

    // マイクを許可しない
    await page.click('#voice-command');
    await fail(page, 'not-allowed');
    const denied = await text(page, '#voice-status');
    check('[3] マイクを許可しないと、「設定」で許可するか文字で入れるよう出す', denied.includes('設定') && denied.includes('文字'), denied);
    await page.screenshot({ path: OUT + '/v3-denied.png' });
    await voiceBtn(page, 'とじる');

    // 何も話さない
    await page.click('#voice-command');
    await fail(page, 'no-speech');
    check('[3] 何も話さないと「聞き取れませんでした」と出て、もう一度話せる', (await text(page, '#voice-status')).includes('聞き取れませんでした') && await page.isVisible('#voice-buttons button:has-text("もう一度話す")'));
    // 聞いている途中で Esc → とじる。あとから結果が来ても何もしない
    await voiceBtn(page, 'もう一度話す');
    await page.keyboard.press('Escape');
    check('[3] 聞いている途中に Esc でやめられる', await page.isHidden('#voice') && (await page.evaluate(() => window.__speech.aborted)) >= 1);
    await say(page, '裏口へ行く');
    check('[3] やめたあとに声が届いても、何も動かない', await page.isHidden('#voice') && (await page.evaluate(() => window.__opened.length)) === 0);

    // 空のまま「メモに入れる」
    await page.click('#record-here');
    await page.waitForSelector('#editor:not([hidden])');
    await page.click('#voice-memo');
    await say(page, 'あ');
    await page.fill('#voice-text', '   ');
    await voiceBtn(page, 'メモに入れる');
    check('[3] 空のままでは入れず、どうすればいいかを出す', await page.isVisible('#voice') && (await text(page, '#voice-status')).includes('空'));
    await voiceBtn(page, 'やめる');
    check('[3] 「やめる」なら、メモは空のまま', (await page.inputValue('#memo-input')) === '');

    // 電波が弱くて、とちゅうで失敗
    await page.click('#voice-memo');
    await fail(page, 'network');
    check('[3] 電波が弱くて失敗：「今は使えません。文字で入れてください」', (await text(page, '#voice-status')).includes('今は使えません') && (await text(page, '#voice-status')).includes('文字で入れて'));
    await voiceBtn(page, '文字で入れる');
    check('[3] 「文字で入れる」で、メモの欄に移る', await page.evaluate(() => document.activeElement.id) === 'memo-input');

    // 電波を切る
    await ctx.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    const before = await page.evaluate(() => window.__speech.started);
    await page.click('#voice-memo');
    check('[3] 電波がないと、聞きはじめずに「今は使えません」と出す', (await text(page, '#dialog-title')) === '声の入力は今は使えません' && (await text(page, '#dialog-message')).includes('電波') && (await page.evaluate(() => window.__speech.started)) === before);
    await measure(page, '3 電波なし');
    await page.screenshot({ path: OUT + '/v3-offline.png' });
    await page.click('#dialog-buttons button:has-text("文字で入れる")');
    await ctx.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.click('#editor-cancel');
    if (await page.isVisible('#dialog')) await page.click('#dialog-buttons button >> nth=-1');
    check('[3] 記録の数はかわらない', (await stored(page)).length === 3);
    check('[3] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // 声の入力がないスマホ
  {
    const { ctx, page, errors } = await newPage(browser);
    await seed(page, { noVoice: true });
    await page.goto(URL);
    await page.waitForSelector('#map .leaflet-marker-icon');
    await page.click('#voice-command');
    check('[3] 声の入力がないスマホ：「今は使えません。文字で入れてください」', (await text(page, '#dialog-title')) === '声の入力は今は使えません' && (await text(page, '#dialog-message')).includes('文字で入れてください'));
    await page.click('#dialog-buttons button:has-text("文字でさがす")');
    check('[3] 「文字でさがす」で一覧のさがす欄に移る', await page.isVisible('#list-sheet') && await page.evaluate(() => document.activeElement.id) === 'search-input');
    check('[3] こわれた所がない（エラーなし）', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // パソコン
  {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, geolocation: HERE, permissions: ['geolocation'] });
    await seed(page, { voiceExplained: true });
    await page.goto(URL);
    await page.waitForSelector('.me-wrap');
    await measure(page, 'パソコン 地図');
    await page.click('#voice-command');
    await say(page, '搬入口へ行く');
    await measure(page, 'パソコン 候補');
    await page.screenshot({ path: OUT + '/v-pc-choices.png' });
    await ctx.close();
  }

  await browser.close();
  // NG が1つでもあれば、失敗として終わる（GitHub での自動テストで気づけるように）
  process.exit(summary() ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
