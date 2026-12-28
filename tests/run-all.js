// テストを全部、順番に動かす（GitHub での自動テストでも使う）
// 使い方：
//   1. このフォルダで  python3 -m http.server 8765 --bind 127.0.0.1
//   2. べつの画面で    npm test
// 1つが失敗しても、のこりのテストも最後まで動かしてから、まとめて結果を出す。
const { spawnSync } = require('child_process');
const path = require('path');

const FILES = [
  'check-screens.js',
  'check-tools.js',
  'check-map.js',
  'check-voice.js',
  'check-place.js',
  'check-fresh.js',
  'check-photos.js',
  'check-kakeibo.js'
];

const failed = [];
for (const file of FILES) {
  console.log('\n===== ' + file + ' =====');
  const r = spawnSync(process.execPath, [path.join(__dirname, file)], { stdio: 'inherit', env: process.env });
  if (r.status !== 0) failed.push(file + '（終わりの番号 ' + r.status + '）');
}

console.log('\n===== まとめ =====');
if (failed.length) {
  console.log('うまくいかなかったテスト：\n- ' + failed.join('\n- '));
  process.exit(1);
}
console.log('テスト ' + FILES.length + ' 本、すべて通りました。');
