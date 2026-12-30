// 家計簿の説明書（A4のPDF）を作る。画面の写真は、架空の記録を入れたアプリからとる
//   1. いちばん上のフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. node kakeibo/portfolio/make-manual.js
const { chromium } = require('playwright');
const path = require('path');
const { openApp } = require('./demo');

(async () => {
  const browser = await chromium.launch({ env: { ...process.env, LANGUAGE: 'ja' }, args: ['--lang=ja'] });
  const { ctx, page } = await openApp(browser);
  const S = {};
  const shot = async (name, clip) => { await page.waitForTimeout(150); S[name] = 'data:image/png;base64,' + (await page.screenshot({ clip })).toString('base64'); };
  const top = sel => page.evaluate(s => { const e = document.querySelector(s); scrollTo(0, e.getBoundingClientRect().top + scrollY - 14); }, sel);
  const home = async () => { await page.waitForSelector('#home:not([hidden])'); };

  await shot('home');
  await top('#calendar-box'); await page.click('#calendar button:nth-child(12)'); await top('#calendar-box'); await shot('calendar');
  await top('#limits'); await shot('limits');
  await page.click('#add'); for (const k of ['5', '8', '0']) await page.click(`#keypad button:text-is("${k}")`);
  await page.click('#cats button:has-text("食べもの")'); await shot('entry');
  await page.evaluate(() => { const m = document.querySelector('#entry main'); m.scrollTop = m.scrollHeight; }); await shot('entry2');
  await page.click('#entry .back'); await page.click('#dialog-ok'); await home();
  await page.locator('#days .item').first().click(); await page.waitForTimeout(200); await page.evaluate(() => { const m = document.querySelector('#entry main'); m.scrollTop = m.scrollHeight; }); await shot('edit');
  await page.click('#entry .back'); await home();
  await page.click('#open-search'); await page.fill('#search-word', '見本スーパー'); await shot('search'); await page.click('#search .back'); await home();
  await page.click('#open-year'); await page.evaluate(() => scrollTo(0, document.querySelector('#year-chart').closest('section').offsetTop - 14)); await shot('year'); await top('#year-breakdown'); await shot('pie'); await page.click('#year .back'); await home();
  await page.click('#open-settings'); await shot('settings');
  await page.evaluate(() => { const e = document.getElementById('export').closest('section'); scrollTo(0, e.offsetTop - 14); }); await shot('backup');
  await ctx.close();

  const pic = (n, cap) => `<figure><img src="${S[n]}"><figcaption>${cap}</figcaption></figure>`;
  const steps = a => `<ol>${a.map(t => `<li>${t}</li>`).join('')}</ol>`;
  const tip = t => `<p class="tip">${t}</p>`;
  const sheet = (no, title, body, pics) => `<section><h2><b>${no}</b>${title}</h2><div class="cols"><div class="text">${body}</div><div class="pics">${pics}</div></div></section>`;
  const html = `<!DOCTYPE html><html lang="ja"><meta charset="utf-8"><title>かんたん家計簿 つかいかた</title><style>
    @page { size: A4; margin: 0 }
    * { box-sizing: border-box; margin: 0; padding: 0 }
    body { font-family: 'IPAPGothic','IPAGothic',sans-serif; color: #33271f; font-size: 12.5pt; line-height: 1.75; -webkit-print-color-adjust: exact }
    section { width: 210mm; height: 297mm; padding: 16mm 16mm 18mm; break-after: page; position: relative; overflow: hidden }
    section:last-child { break-after: auto }
    section::after { content: 'かんたん家計簿　つかいかた'; position: absolute; left: 16mm; bottom: 8mm; font-size: 9.5pt; color: #5a493c }
    h2 { font-size: 23pt; line-height: 1.3; display: flex; gap: 5mm; align-items: center; border-bottom: 1mm solid #97700f; padding-bottom: 4mm; margin-bottom: 7mm }
    h2 b { background: #ffe08a; color: #33271f; border: .6mm solid #97700f; min-width: 14mm; height: 14mm; border-radius: 3mm; display: grid; place-items: center }
    h3 { font-size: 15pt; margin: 6mm 0 2mm; color: #6f5108 } h3:first-child { margin-top: 0 }
    .cols { display: grid; grid-template-columns: 1fr 72mm; gap: 9mm }
    .pics { display: grid; gap: 5mm; align-content: start }
    figure img { width: 100%; border: .6mm solid #5a493c; border-radius: 4mm; display: block }
    figcaption { font-size: 10.5pt; text-align: center; margin-top: 1.5mm }
    .small figure { width: 50mm; margin: 0 auto }
    ol { padding-left: 1.6em } li { margin-bottom: 1.5mm } li::marker { font-weight: bold; color: #97700f }
    ul { padding-left: 1.3em }
    .tip { background: #fff3cc; border-left: 1.5mm solid #97700f; padding: 3mm 4mm; margin-top: 5mm }
    .warn { background: #fef2f2; border-left: 1.5mm solid #b91c1c; padding: 3mm 4mm; margin-top: 5mm }
    .cover { background: #ffe08a; color: #33271f; text-align: center; padding-top: 26mm } .cover::after { content: none }
    .cover h1 { font-size: 40pt } .cover p { font-size: 18pt; margin-top: 5mm } .cover img { width: 78mm; border: 1.6mm solid #97700f; border-radius: 7mm; margin-top: 11mm } .cover .foot { font-size: 11.5pt; margin-top: 9mm; color: #33271f }
    table { border-collapse: collapse; width: 100% } td, th { border: .3mm solid #85756a; padding: 3mm 4mm; text-align: left; vertical-align: top } th { background: #fff3cc; width: 38% }
  </style><body>
  <section class="cover"><h1>かんたん家計簿</h1><p>つかいかた</p><img src="${S.home}"><div class="foot">個人で作った、スマホ向けの試作品です。<br>この説明書に出てくる記録とお店は、すべて架空のものです。</div></section>
  ${sheet(1, 'はじめる', `<h3>開く</h3><p>スマホで、次のページを開きます。登録はいりません。お金もかかりません。</p><p style="font-weight:bold;margin-top:2mm;word-break:break-all">https://yuhei-bot.github.io/-map/kakeibo/</p>
    <h3>ホーム画面に置く</h3><p>置くと、アプリのようにすぐ開けます。</p><p style="margin-top:2mm"><b>iPhone</b></p>${steps(['Safari で開く', '共有ボタン（四角から矢印が出た絵）をおす', '「ホーム画面に追加」をおす'])}<p style="margin-top:2mm"><b>Android</b></p>${steps(['Chrome で開く', '右上の「︙」をおす', '「ホーム画面に追加」をおす'])}
    <p class="warn"><b>使い始める前に置いてください。</b>iPhone では、置く前に書いた記録は、置いたあとの家計簿に出ません。</p>`, pic('home', '最初の画面'))}
  ${sheet(2, '記録する', steps(['下の「記録する」をおす', '金額を入れる', '何に使ったかをえらぶ', '「保存する」をおす']) + `
    <h3>何品かまとめて買ったとき</h3><p>金額のあとに「足す」をおすと、つづけて足せます。</p>
    <h3>いつもの買いもの</h3><p>同じ記録を2回以上すると、上に「よく使う記録」のボタンが出ます。おすと、金額と種類が入ります。まちがいがなければ「保存する」をおします。</p>
    <h3>お金が入ったとき</h3><p>上の「入ったお金」をおしてから、金額を入れます。</p>`, pic('entry', '金額と種類を入れたところ'))}
  ${sheet(3, '日にち・メモ・直す・消す', `<h3>日にちとメモ</h3><p>記録する画面の下のほうで、日にちを変えたり、お店の名前などのメモを書いたりできます。</p>
    <h3>毎月の支払い</h3><p>家賃や電話代は、「毎月 同じ日に、自動で記録する」に印を付けます。次の月からは、自動で入ります。やめるときは「設定」からです。</p>
    <h3>直す・消す</h3>${steps(['最初の画面の「記録の一覧」で、直したい記録をおす', '中身を直して「直して保存する」をおす', '消すときは「この記録を消す」をおす'])}
    <p class="warn">消した記録は、元にもどせません。消す前に、確認が出ます。</p>`, `<div class="small">${pic('entry2', '日にちとメモ')}</div><div class="small">${pic('edit', '直す・消す')}</div>`)}
  ${sheet(4, 'いくら使ったか見る', `<h3>今月の合計</h3><p>最初の画面のいちばん上に出ます。「前の月」「次の月」で、ほかの月も見られます。</p>
    <h3>先月よりプラス</h3><p>先月の同じころより使った金額が少ないと、緑の枠で「〇円 プラス！」と出ます。終わった月は、のこったお金でくらべます。</p>
    <h3>カレンダー</h3><p>日にちの下の数字が、その日に使った金額です。「6.2万」は、約6万2千円のことです。日にちをおすと、中身が出ます。</p>
    <h3>種類ごと</h3><p>何に多く使ったかが、多い順にならびます。金額を決めた種類は、「あといくら使えるか」も出ます。</p>`, `<div class="small">${pic('calendar', 'カレンダー')}</div><div class="small">${pic('limits', '種類ごと')}</div>`)}
  ${sheet(5, 'さがす・1年のまとめ', `<h3>前の記録をさがす</h3>${steps(['最初の画面の「さがす」をおす', 'お店の名前などのメモ、種類、金額のどれかを入れる'])}<p>合わせていくら使ったかも出ます。カタカナは、ひらがなで入れても見つかります。</p>
    <h3>1年のまとめ</h3>${steps(['最初の画面の「1年のまとめ」をおす', '月をおすと、その月の中身が出る'])}<p>棒が高いほど、たくさん使った月です。円グラフは、何に多く使ったかの割合です。</p>`, `<div class="small">${pic('year', '月ごとの棒グラフ')}</div><div class="small">${pic('pie', '何に使ったかの円グラフ')}</div>`)}
  ${sheet(6, '自分に合わせる', `<h3>1か月に使っていいお金を決める</h3>${steps(['最初の画面の「設定」をおす', '金額を入れて「この金額にする」をおす'])}<p>最初の画面に「あと何円使えるか」が出ます。買うときは、こちらを見ます。「のこったお金」は、月の終わりの分が貯金の目安です。</p>
    <h3>種類を変える</h3>${steps(['「設定」の「種類を足す・変える」をおす', '変えたい種類をおす'])}<p>名前と絵を変えたり、種類ごとに使っていい金額を決めたりできます。「外食」のように、新しい種類も足せます。使わない種類は、かくせます。前の記録は消えません。</p>`, pic('settings', '設定'))}
  ${sheet(7, '記録を守る', `<p>記録は、<b>スマホの中だけ</b>にあります。スマホをなくすと、記録もなくなります。ときどきファイルに書き出してください。</p>
    <h3>書き出す</h3>${steps(['「設定」の「ファイルに書き出す」をおす', '出てきたファイルを、なくさない場所にしまう'])}
    <h3>スマホを買いかえたとき</h3>${steps(['前のスマホで書き出す', 'そのファイルを、新しいスマホに送る', '新しいスマホの「設定」で「ファイルから読み込む」をおす'])}
    ${tip('読み込んでも、今ある記録は消えません。同じ記録が2つになることもありません。')}
    <p class="warn">書き出したファイルには、記録の中身がそのまま入っています。人に見られない場所にしまってください。</p>`, pic('backup', '記録を守る'))}
  <section><h2><b>?</b>こまったとき</h2><table>
    <tr><th>電波がない</th><td>一度開いたことがあれば、電波がなくても使えます。</td></tr>
    <tr><th>前の記録が出てこない</th><td>ちがう月を見ているかもしれません。「前の月」をおすか、「さがす」で見つけてください。iPhone でホーム画面に置いたあとなら、Safari のほうの家計簿を開き、書き出して、読み込んでください。</td></tr>
    <tr><th>「保存できませんでした」と出る</th><td>いらない写真などを消して、スマホの空きをふやしてください。「プライベート」の画面では、残らないことがあります。</td></tr>
    <tr><th>自動の記録を止めたい</th><td>「設定」の「毎月の自動記録」から、やめられます。</td></tr>
    <tr><th>Excel で見たい</th><td>「設定」の「表計算（Excelなど）用に書き出す」をおしてください。</td></tr>
    <tr><th>記録が外に送られないか</th><td>送りません。記録は、そのスマホの中だけに残ります。</td></tr></table>
    <h3 style="margin-top:9mm">準備中の機能：レシートを写真で読む</h3><p>レシートの写真から、金額・日にち・お店の名前を自動で入れる機能です。今は、まだ使えません。使えるようになったら、えらんだ写真と種類の名前だけを、外の会社のAIに送ります。送る前に、そのことを画面でお知らせします。</p></section>
  </body></html>`;
  const doc = await browser.newPage();
  await doc.setContent(html, { waitUntil: 'load' });
  const over = await doc.evaluate(() => [...document.querySelectorAll('section')].map((s, i) => { const b = s.getBoundingClientRect().bottom - 60; return [...s.querySelectorAll('*')].some(e => e.getBoundingClientRect().bottom > b) ? i + 1 : 0; }).filter(Boolean));
  if (over.length) console.log('下にはみ出すページ：' + over);
  await doc.pdf({ path: path.join(__dirname, 'つかいかた.pdf'), preferCSSPageSize: true, printBackground: true });
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
