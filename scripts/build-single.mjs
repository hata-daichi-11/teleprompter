// 単体 HTML 版 teleprompter.html を生成する。
//   1. vite.single.config.ts でビルド（JS・CSS・Worker を HTML に埋め込み）
//   2. kuromoji 辞書（12 ファイル）を base64 で <script type="application/octet-stream"> に埋め込み
//   3. アイコンを data: URL に置き換え
//   4. 外部ファイルへの参照が残っていないことを確認
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dictDir = join(root, 'node_modules/kuromoji/dict');
const DICT_FILES = [
  'base.dat.gz', 'check.dat.gz', 'tid.dat.gz', 'tid_pos.dat.gz', 'tid_map.dat.gz', 'cc.dat.gz',
  'unk.dat.gz', 'unk_pos.dat.gz', 'unk_map.dat.gz', 'unk_char.dat.gz', 'unk_compat.dat.gz', 'unk_invoke.dat.gz',
];

await build({ configFile: join(root, 'vite.single.config.ts'), root, logLevel: 'warn' });

const outDir = join(root, 'dist-single');
let html = readFileSync(join(outDir, 'index.html'), 'utf8');

// アイコン
const svg = readFileSync(join(root, 'public/favicon.svg'));
const png = readFileSync(join(root, 'public/apple-touch-icon.png'));
html = html
  .replace(/href="\.\/favicon\.svg"/, `href="data:image/svg+xml;base64,${svg.toString('base64')}"`)
  .replace(/href="\.\/apple-touch-icon\.png"/, `href="data:image/png;base64,${png.toString('base64')}"`);

// 辞書
const blocks = DICT_FILES.map((f) => {
  const p = join(dictDir, f);
  if (!existsSync(p)) throw new Error(`辞書がありません: ${p}（npm install を実行してください）`);
  return `<script type="application/octet-stream" data-kuromoji-dict="${f}">${readFileSync(p).toString('base64')}</script>`;
}).join('\n');
const notice = '<!-- kuromoji.js 辞書（IPADIC 由来, Apache License 2.0 / NAIST, ICOT ライセンス）を base64 で埋め込んでいます -->';
if (!html.includes('</body>')) throw new Error('</body> が見つかりません');
html = html.replace('</body>', `${notice}\n${blocks}\n</body>`);

// 外部参照の確認（外部 CDN・別ファイルへの依存がないこと）
const external = [...html.matchAll(/<(?:script|link|img|iframe|source)\b[^>]*\b(?:src|href)="(?!data:|#)([^"]+)"/g)].map((m) => m[1]);
if (external.length) throw new Error(`外部ファイルへの参照が残っています: ${external.join(', ')}`);
if (/assets\//.test(html.replace(/<script type="application\/octet-stream"[\s\S]*?<\/script>/g, ''))) {
  console.warn('警告: "assets/" という文字列が残っています');
}

const out = join(outDir, 'teleprompter.html');
writeFileSync(out, html);
copyFileSync(out, join(root, 'teleprompter.html'));
const mb = (statSync(out).size / 1024 / 1024).toFixed(1);
console.log(`teleprompter.html: ${mb} MB（dist-single/ とリポジトリ直下に出力）`);
for (const f of readdirSync(outDir)) if (f !== 'teleprompter.html' && f !== 'index.html') console.warn('余分な出力:', f);
