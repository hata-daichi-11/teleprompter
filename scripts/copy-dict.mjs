// kuromoji の辞書ファイルを public/dict にコピーする（ブラウザ内で形態素解析を行うため）
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules/kuromoji/dict');
const dst = join(root, 'public/dict');
if (!existsSync(src)) {
  console.error('kuromoji の辞書が見つかりません。npm install を実行してください。');
  process.exit(1);
}
mkdirSync(dst, { recursive: true });
let n = 0;
for (const f of readdirSync(src)) {
  if (!f.endsWith('.dat.gz')) continue;
  const s = join(src, f);
  const d = join(dst, f);
  if (existsSync(d) && statSync(d).size === statSync(s).size) continue;
  copyFileSync(s, d);
  n++;
}
console.log(`dict: ${n} file(s) copied to public/dict`);
