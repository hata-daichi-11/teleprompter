import { beforeAll, describe, expect, it } from 'vitest';
import { analyzeText, simpleDictionary, type ReadingDictionary } from '../src/core/analyze';
import type { CharInfo } from '../src/core/types';
import { loadDict } from './helpers';

let dict: ReadingDictionary;
beforeAll(async () => {
  dict = await loadDict();
});

const pick = (infos: CharInfo[]) => infos.filter((c) => c.kind === 'speech').map((c) => [c.ch, c.reading, +c.morae.toFixed(3)]);
const total = (infos: CharInfo[]) => +infos.reduce((a, c) => a + c.morae, 0).toFixed(3);

describe('読み仮名の自動取得（kuromoji）', () => {
  it('仕様の例：私は有機合成の研究…力', () => {
    const r = analyzeText('私は有機合成の研究力', dict);
    expect(pick(r)).toEqual([
      ['私', 'わたし', 3],
      ['は', 'わ', 1],
      ['有', 'ゆう', 2],
      ['機', 'き', 1],
      ['合', 'ごう', 2],
      ['成', 'せい', 2],
      ['の', 'の', 1],
      ['研', 'けん', 2],
      ['究', 'きゅう', 2],
      ['力', 'りょく', 2],
    ]);
    // 単独の「力」は訓読み
    expect(pick(analyzeText('力を培う', dict))[0]).toEqual(['力', 'ちから', 3]);
  });

  it('熟語：研究・合成・大学院', () => {
    expect(pick(analyzeText('大学院', dict))).toEqual([
      ['大', 'だい', 2],
      ['学', 'がく', 2],
      ['院', 'いん', 2],
    ]);
  });

  it('訓読み・送り仮名：取り組む、培う', () => {
    expect(pick(analyzeText('取り組む', dict)).map((x) => x[1])).toEqual(['と', 'り', 'く', 'む']);
    expect(pick(analyzeText('培う', dict))).toEqual([
      ['培', 'つちか', 3],
      ['う', 'う', 1],
    ]);
  });

  it('特殊な読み（熟字訓）は単語全体を暫定配分する', () => {
    const r = analyzeText('今日明日大人', dict);
    const sp = r.filter((c) => c.kind === 'speech');
    expect(sp.every((c) => c.estimated)).toBe(true);
    expect(sp[0].morae + sp[1].morae).toBe(2); // きょう
    expect(sp[2].morae + sp[3].morae).toBe(3); // あした
    expect(sp[4].morae + sp[5].morae).toBe(3); // おとな
    expect(sp[2].reading + sp[3].reading).toBe('あした');
  });

  it('数字：2028年、100%、3年間', () => {
    const a = analyzeText('2028年', dict);
    expect(a.slice(0, 4).map((c) => c.reading).join('')).toBe('にせんにじゅうはち');
    expect(a[4].reading).toBe('ねん');
    const b = analyzeText('100%', dict);
    expect(b.map((c) => c.reading).join('')).toBe('ひゃっぱーせんと');
    expect(total(b)).toBe(7);
    const c = analyzeText('3年間', dict);
    expect(c.map((x) => x.reading)).toEqual(['さん', 'ねん', 'かん']);
    const d = analyzeText('1,000円', dict);
    expect(d[1].kind).toBe('silent');
    expect(d.map((x) => x.reading).join('')).toBe('せんえん');
  });

  it('英字：DNA、LC-MS、AI', () => {
    expect(analyzeText('DNA', dict).map((c) => c.reading)).toEqual(['でぃー', 'えぬ', 'えー']);
    const l = analyzeText('LC-MS', dict);
    expect(l[2].kind).toBe('silent');
    expect(l.map((c) => c.reading).join('')).toBe('えるしーえむえす');
    expect(analyzeText('AI', dict).map((c) => c.reading)).toEqual(['えー', 'あい']);
  });

  it('人名・企業名', () => {
    const r = analyzeText('孫正義さんとソフトバンク', dict);
    expect(r.slice(0, 3).map((c) => c.reading).join('')).toBe('まごまさよし');
    expect(r.slice(6).map((c) => c.reading).join('')).toBe('そふとばんく');
    expect(total(r.slice(6))).toBe(6);
  });

  it('長音・促音・拗音', () => {
    expect(pick(analyzeText('学校', dict))).toEqual([
      ['学', 'がっ', 2],
      ['校', 'こう', 2],
    ]);
    // 単独の小書き文字は直前の文字と時間を分け合う
    const k = analyzeText('きゅうり', dict);
    expect(k[0].morae + k[1].morae).toBe(1);
    expect(k[1].morae).toBeGreaterThan(0);
    expect(total(analyzeText('ラーメン', dict))).toBe(4);
    expect(total(analyzeText('一緒に', dict))).toBe(4);
  });

  it('改行・段落・文の番号', () => {
    const r = analyzeText('あ。\nい\n\nう', dict);
    expect(r.map((c) => c.pause ?? '')).toEqual(['', 'period', 'line', '', 'paragraph', 'paragraph', '']);
    expect(r[3].sentence).toBe(1);
    expect(r[6].paragraph).toBe(1);
    expect(r[3].paragraph).toBe(0);
  });

  it('辞書の読み込み前は簡易解析で動作する', () => {
    const r = analyzeText('私はAIを使う。', simpleDictionary);
    expect(r.filter((c) => c.kind === 'speech').every((c) => c.morae > 0)).toBe(true);
    expect(r[1].reading).toBe('は');
  });
});
