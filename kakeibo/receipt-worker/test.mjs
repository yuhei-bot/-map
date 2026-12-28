// 中つぎの場所のテスト。本物のAIにはつながず、にせもののAIを使う（お金はかからない）
import { spawn } from 'node:child_process';
import http from 'node:http';

const CODE = 'mihon-no-aikotoba-1234';
let answer, status = 200, stop = 'end_turn', seen = [];
const ai = http.createServer((req, res) => {
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    seen.push({ url: req.url, headers: req.headers, body: JSON.parse(b) });
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(status === 200
      ? { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: stop, content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: typeof answer === 'string' ? answer : JSON.stringify(answer) }], usage: { input_tokens: 1, output_tokens: 1 } }
      : { type: 'error', error: { type: 'x', message: 'x' } }));
  });
}).listen(8798, '127.0.0.1');

const port = 8799, base = `http://127.0.0.1:${port}`;
const w = spawn('node', ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', port, '--ip', '127.0.0.1', '--persist-to', `.wrangler/test-${Date.now()}`,
  '--var', `PASSCODE:${CODE}`, '--var', 'ANTHROPIC_API_KEY:test', '--var', 'ANTHROPIC_BASE_URL:http://127.0.0.1:8798', '--var', 'DAILY_LIMIT:12'],
  { env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '' } });
let log = ''; w.stdout.on('data', d => log += d); w.stderr.on('data', d => log += d);

let ng = 0;
const check = (n, ok, d = '') => { if (!ok) ng++; console.log((ok ? 'OK  ' : 'NG  ') + n + (ok ? '' : '  ' + d)); };
const JPG = '/9j/' + 'A'.repeat(200);
const send = (body, code = CODE, opt = {}) => fetch(base + '/read', { method: 'POST', headers: { 'content-type': 'application/json', 'x-passcode': code }, body: typeof body === 'string' ? body : JSON.stringify(body), ...opt });
const good = { is_receipt: true, total: 1280, date: '2026-12-01', store: '見本スーパー', category: '食べもの' };
const read = async b => (await send(b || { image: JPG, categories: ['食べもの', '日用品'] })).json();

try {
  for (let i = 0; ; i++) { try { await fetch(base); break; } catch { if (i > 60) throw new Error('動きません\n' + log); await new Promise(r => setTimeout(r, 500)); } }
  answer = good;
  let r = await fetch(base + '/read', { method: 'OPTIONS' });
  check('家計簿のページだけに許す', r.status === 204 && r.headers.get('access-control-allow-origin') === 'https://yuhei-bot.github.io');
  check('合言葉がちがうと使えない', (await send({ image: JPG }, 'chigau')).status === 401 && (await send({ image: JPG }, '')).status === 401);
  const probe = c => fetch(base + '/check', { method: 'POST', headers: { 'x-passcode': c } }).then(r => r.status);
  check('合言葉だけを確かめられる', await probe(CODE) === 200 && await probe('chigau') === 401);
  check('JPEG でないものは断る', (await send({ image: 'iVBORw0KGgo' })).status === 400);
  check('こわれた中身は断る', (await send('{{{')).status === 400 && (await send('null')).status === 400);
  check('大きすぎる写真は断る', (await send({ image: '/9j/' + 'A'.repeat(3_100_000) })).status === 413);
  check('断ったものは、AIに送らない', seen.length === 0);

  check('読み取った中身を返す', JSON.stringify(await read()) === JSON.stringify({ total: 1280, date: '2026-12-01', store: '見本スーパー', category: '食べもの' }));
  const q = seen[0].body;
  check('AIへの頼み方', q.model === 'claude-opus-5-6' && q.output_config.format.type === 'json_schema' && q.fallbacks === 'default' && q.messages[0].content[0].source.data === JPG && seen[0].headers.authorization === 'Bearer test');
  answer = { ...good, total: -5, date: '2099-01-01', category: 'ない種類' }; r = await read();
  check('おかしな答えは空にする', r.total === 0 && r.date === '' && r.category === '');
  answer = { ...good, is_receipt: false }; check('レシートでなければ空', (await read()).total === 0);
  answer = '{"is_rec'; check('とちゅうで切れた答えはエラー', (await send({ image: JPG })).status === 502);
  answer = good; stop = 'refusal'; check('AIが断ったら空', (await read()).total === 0); stop = 'end_turn';
  status = 401; r = await send({ image: JPG }); check('鍵のまちがいが分かる', r.status === 502 && (await r.json()).error === 'ai_setup');
  status = 429; check('混んでいるとき', (await send({ image: JPG })).status === 503); status = 200;
  const n = seen.length;
  const many = await Promise.all(Array.from({ length: 10 }, () => send({ image: JPG })));
  check('1日の上限（12枚）を、同時に送ってもこえない', seen.length === 12 && many.some(x => x.status === 429), `${n} -> ${seen.length}`);
  check('記録（ログ）に写真・合言葉・お店が残らない', !log.includes('AAAAAAAA') && !log.includes('見本スーパー'));
} catch (e) { ng++; console.error(e); }
w.kill(); ai.close();
console.log(ng ? `NG ${ng} 件` : 'すべて通りました'); process.exit(ng ? 1 : 0);
