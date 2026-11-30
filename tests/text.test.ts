import { describe, expect, it } from 'vitest';
import { classifyChar, countMorae, splitGraphemes, splitMorae } from '../src/core/text';
import { readNumber, readNumberWithCounter } from '../src/core/numbers';

describe('モーラ数', () => {
  it('拗音は 1 モーラ、促音・撥音・長音は 1 モーラ', () => {
    expect(countMorae('わたし')).toBe(3);
    expect(countMorae('きゅう')).toBe(2);
    expect(countMorae('がっこう')).toBe(4);
    expect(countMorae('ラーメン')).toBe(4);
    expect(countMorae('ディー')).toBe(2);
    expect(countMorae('しゅっちょう')).toBe(4);
    expect(splitMorae('きゅうしゅう')).toEqual(['きゅ', 'う', 'しゅ', 'う']);
  });
});

describe('文字分割', () => {
  it('サロゲートペア・結合文字・CRLF を 1 文字として扱う', () => {
    const g = splitGraphemes('𠮷野は\r\nが');
    expect(g.map((x) => x.ch)).toEqual(['𠮷', '野', 'は', '\n', 'が']);
    expect(g[1].offset).toBe(2);
  });
  it('句読点・改行・記号を分類する', () => {
    expect(classifyChar('、')).toEqual({ kind: 'punct', pause: 'comma' });
    expect(classifyChar('。')).toEqual({ kind: 'punct', pause: 'period' });
    expect(classifyChar('？')).toEqual({ kind: 'punct', pause: 'question' });
    expect(classifyChar('\n')).toEqual({ kind: 'newline', pause: 'line' });
    expect(classifyChar('「').kind).toBe('silent');
    expect(classifyChar('　').kind).toBe('space');
    expect(classifyChar('研').kind).toBe('speech');
  });
});

describe('数字の読み', () => {
  it('位取りと音便', () => {
    expect(readNumber('2028')).toBe('ニセンニジュウハチ');
    expect(readNumber('100')).toBe('ヒャク');
    expect(readNumber('300')).toBe('サンビャク');
    expect(readNumber('8000')).toBe('ハッセン');
    expect(readNumber('10000')).toBe('イチマン');
    expect(readNumber('1200000')).toBe('ヒャクニジュウマン');
    expect(readNumber('3.14')).toBe('サンテンイチヨン');
    expect(readNumber('0')).toBe('ゼロ');
  });
  it('助数詞による変化', () => {
    expect(readNumberWithCounter('100', '%')).toEqual({ number: 'ヒャッ', counter: 'パーセント' });
    expect(readNumberWithCounter('1', '分')).toEqual({ number: 'イッ', counter: 'プン' });
    expect(readNumberWithCounter('3', '本')).toEqual({ number: 'サン', counter: 'ボン' });
    expect(readNumberWithCounter('6', '回')).toEqual({ number: 'ロッ', counter: 'カイ' });
    expect(readNumberWithCounter('1', '人')).toEqual({ number: 'ヒト', counter: 'リ' });
    expect(readNumberWithCounter('20', '歳')).toEqual({ number: 'ハタ', counter: 'チ' });
    expect(readNumberWithCounter('3', '年')).toEqual({ number: 'サン', counter: 'ネン' });
    expect(readNumberWithCounter('4', '月')).toEqual({ number: 'シ', counter: 'ガツ' });
  });
});
