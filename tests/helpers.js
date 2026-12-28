// テストで使う道具（check-screens.js と check-tools.js で共通）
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
    const sheets = [...document.querySelectorAll('.sheet:not([hidden])')]; // あとに書いたものが上にかさなる
    const topLayer = el => el.closest('#dialog:not([hidden]), dialog[open]') ? 100 : el.closest('.dialog-backdrop:not([hidden])') ? 99 : el.closest('.sheet:not([hidden])') ? 2 + sheets.indexOf(el.closest('.sheet')) : 1;
    const maxLayer = Math.max(...btns.map(topLayer));
    const front = btns.filter(b => topLayer(b) === maxLayer);
    for (let i = 0; i < front.length; i++) for (let j = i + 1; j < front.length; j++) {
      const a = front[i].getBoundingClientRect(), c = front[j].getBoundingClientRect();
      // 下に固定したボタン（保存する など）の下を、中身がスクロールで通るのは重なりではない
      const inFooter = el => !!el.closest('.sheet-footer, .foot, .bar'); // .foot と .bar は家計簿の上下に固定した部分
      if (inFooter(front[i]) !== inFooter(front[j]) && front[i].closest('.sheet') === front[j].closest('.sheet')) continue;
      if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1) overlaps.push(front[i].textContent.trim().slice(0, 8) + '×' + front[j].textContent.trim().slice(0, 8));
    }
    // 家計簿（kakeibo/）には、この2つがない
    const mainEl = document.getElementById('record-here'), hintEl = document.querySelector('.hint');
    return { small, lowContrast, smallTargets, overflow, overlaps, mainH: mainEl ? mainEl.getBoundingClientRect().height : null, hintPx: hintEl ? parseFloat(getComputedStyle(hintEl).fontSize) : null };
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

function summary() {
  const ng = results.filter(r => !r.ok);
  console.log(`\n合計 ${results.length} 件 / NG ${ng.length} 件`);
  return ng.length;
}

module.exports = { results, check, measure, newPage, summary };
