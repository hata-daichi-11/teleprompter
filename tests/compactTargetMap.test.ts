import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { kuromojiDictionary } from '../src/analysis/kuromojiDict';
import type { ReadingDictionary } from '../src/core/analyze';
import { loadDict } from './helpers';

const require = createRequire(import.meta.url);
const dictDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../node_modules/kuromoji/dict');

let compact: ReadingDictionary;
let original: ReadingDictionary;

beforeAll(async () => {
  compact = await loadDict(); // アプリと同じ（型付き配列の target_map）
  const kuromoji = require('kuromoji');
  const t = await new Promise((res, rej) => kuromoji.builder({ dicPath: dictDir }).build((e: unknown, tk: unknown) => (e ? rej(e) : res(tk))));
  original = kuromojiDictionary(t as Parameters<typeof kuromojiDictionary>[0]); // kuromoji 標準の読み込み
}, 60000);

const TEXTS = [
  '私は大学院で有機合成の研究に取り組んできました。研究では、LC-MSを用いた反応解析を担当し、3年間で100件以上の実験を行いました。',
  'この経験で培った粘り強さと課題解決力を、御社の研究開発に活かしたいと考えています。',
  '今日は明日の大人たちのために、東京都千代田区霞が関で孫正義さんとソフトバンクの会議に出席します。',
  'すもももももももものうち。ｶﾀｶﾅとＡＢＣ、①②③、ヴァイオリンを弾く。',
  '吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。',
];

describe('kuromoji の target_map を型付き配列で保持しても解析結果は同じ', () => {
  it('形態素解析の結果が標準の読み込みと完全に一致する', () => {
    for (const t of TEXTS) expect(compact.tokenize(t)).toEqual(original.tokenize(t));
  });
  it('漢字 1 文字の読み候補が一致する', () => {
    const chars = [...new Set(TEXTS.join('').replace(/[^一-鿿]/g, ''))];
    expect(chars.length).toBeGreaterThan(50);
    for (const c of chars) expect(compact.kanjiReadings(c)).toEqual(original.kanjiReadings(c));
  });
});
