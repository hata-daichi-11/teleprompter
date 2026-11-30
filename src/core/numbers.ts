/**
 * 数字の読み（カタカナ）。助数詞による促音化・連濁にも一部対応する。
 */

const DIGIT = ['ゼロ', 'イチ', 'ニ', 'サン', 'ヨン', 'ゴ', 'ロク', 'ナナ', 'ハチ', 'キュウ'];
const DIGIT_PLAIN = ['', 'イチ', 'ニ', 'サン', 'ヨン', 'ゴ', 'ロク', 'ナナ', 'ハチ', 'キュウ'];
const BIG_UNITS = ['', 'マン', 'オク', 'チョウ', 'ケイ'];

/** 4 桁以下の数の読みを語のリストで返す（例: 2028 → [ニ, セン, ニ, ジュウ, ハチ]） */
function readUnder10000(n: number): string[] {
  const words: string[] = [];
  const th = Math.floor(n / 1000);
  const hu = Math.floor((n % 1000) / 100);
  const te = Math.floor((n % 100) / 10);
  const on = n % 10;
  if (th) {
    if (th === 1) words.push('セン');
    else if (th === 3) words.push('サン', 'ゼン');
    else if (th === 8) words.push('ハッ', 'セン');
    else words.push(DIGIT_PLAIN[th], 'セン');
  }
  if (hu) {
    if (hu === 1) words.push('ヒャク');
    else if (hu === 3) words.push('サン', 'ビャク');
    else if (hu === 6) words.push('ロッ', 'ピャク');
    else if (hu === 8) words.push('ハッ', 'ピャク');
    else words.push(DIGIT_PLAIN[hu], 'ヒャク');
  }
  if (te) {
    if (te === 1) words.push('ジュウ');
    else words.push(DIGIT_PLAIN[te], 'ジュウ');
  }
  if (on) words.push(DIGIT_PLAIN[on]);
  return words;
}

/** 整数部分（文字列の数字）を語のリストで読む */
export function readIntegerWords(digits: string): string[] {
  const d = digits.replace(/^0+(?=\d)/, '');
  if (digits.length > 1 && digits.startsWith('0')) {
    // 先頭が 0 の数字列（電話番号・型番など）は 1 桁ずつ読む
    return [...digits].map((c) => DIGIT[Number(c)]);
  }
  if (d === '0') return ['ゼロ'];
  if (d.length > 20) return [...d].map((c) => DIGIT[Number(c)]);
  const words: string[] = [];
  const groups: number[] = [];
  for (let end = d.length; end > 0; end -= 4) {
    groups.unshift(Number(d.slice(Math.max(0, end - 4), end)));
  }
  groups.forEach((g, idx) => {
    const unitIdx = groups.length - 1 - idx;
    if (!g) return;
    const w = readUnder10000(g);
    if (unitIdx > 0) {
      // 一万・一億…は「イチ」を付ける
      if (g === 1) w.splice(0, w.length, 'イチ');
      // 「イッチョウ」「イッケイ」などの促音化
      if ((unitIdx === 3 || unitIdx === 4) && w.length > 0) {
        const last = w[w.length - 1];
        if (last === 'イチ') w[w.length - 1] = 'イッ';
        if (last === 'ハチ') w[w.length - 1] = 'ハッ';
        if (last === 'ジュウ') w[w.length - 1] = 'ジュッ';
      }
      w.push(BIG_UNITS[unitIdx]);
    }
    words.push(...w);
  });
  return words;
}

/** 小数を含む数字列を読む（半角に正規化済み・カンマ除去済み） */
export function readNumber(num: string): string {
  const [int, frac] = num.split('.');
  let r = readIntegerWords(int || '0').join('');
  if (frac !== undefined) {
    r += 'テン' + [...frac].map((c) => DIGIT[Number(c)]).join('');
  }
  return r;
}

type Row = 'k' | 's' | 't' | 'h' | 'p' | 'other';

interface CounterRule {
  reading: string;
  row: Row;
  /** 3 のときの読み（連濁） */
  after3?: string;
  /** 促音化したときの読み（h 行は半濁音化） */
  sokuonReading?: string;
  /** 数ごとの特殊な読み [数の読み, 助数詞の読み] */
  special?: Record<number, [string, string]>;
}

const DAYS: Record<number, [string, string]> = {
  2: ['フツ', 'カ'],
  3: ['ミッ', 'カ'],
  4: ['ヨッ', 'カ'],
  5: ['イツ', 'カ'],
  6: ['ムイ', 'カ'],
  7: ['ナノ', 'カ'],
  8: ['ヨウ', 'カ'],
  9: ['ココノ', 'カ'],
  10: ['トオ', 'カ'],
  14: ['ジュウヨッ', 'カ'],
  20: ['ハツ', 'カ'],
  24: ['ニジュウヨッ', 'カ'],
};

const COUNTERS: Record<string, CounterRule> = {
  年: { reading: 'ネン', row: 'other', special: { 4: ['ヨ', 'ネン'] } },
  月: { reading: 'ガツ', row: 'other', special: { 4: ['シ', 'ガツ'], 7: ['シチ', 'ガツ'], 9: ['ク', 'ガツ'] } },
  日: { reading: 'ニチ', row: 'other', special: DAYS },
  時: { reading: 'ジ', row: 'other', special: { 4: ['ヨ', 'ジ'], 7: ['シチ', 'ジ'], 9: ['ク', 'ジ'] } },
  人: { reading: 'ニン', row: 'other', special: { 1: ['ヒト', 'リ'], 2: ['フタ', 'リ'], 4: ['ヨ', 'ニン'] } },
  円: { reading: 'エン', row: 'other', special: { 4: ['ヨ', 'エン'] } },
  歳: { reading: 'サイ', row: 's', special: { 20: ['ハタ', 'チ'] } },
  才: { reading: 'サイ', row: 's', special: { 20: ['ハタ', 'チ'] } },
  回: { reading: 'カイ', row: 'k' },
  個: { reading: 'コ', row: 'k' },
  階: { reading: 'カイ', row: 'k', after3: 'ガイ' },
  件: { reading: 'ケン', row: 'k' },
  軒: { reading: 'ケン', row: 'k', after3: 'ゲン' },
  曲: { reading: 'キョク', row: 'k' },
  社: { reading: 'シャ', row: 's' },
  冊: { reading: 'サツ', row: 's' },
  週: { reading: 'シュウ', row: 's' },
  点: { reading: 'テン', row: 't' },
  頭: { reading: 'トウ', row: 't' },
  通: { reading: 'ツウ', row: 't' },
  本: { reading: 'ホン', row: 'h', after3: 'ボン', sokuonReading: 'ポン' },
  杯: { reading: 'ハイ', row: 'h', after3: 'バイ', sokuonReading: 'パイ' },
  匹: { reading: 'ヒキ', row: 'h', after3: 'ビキ', sokuonReading: 'ピキ' },
  分: { reading: 'フン', row: 'h', after3: 'プン', sokuonReading: 'プン', special: { 4: ['ヨン', 'プン'] } },
  泊: { reading: 'ハク', row: 'h', after3: 'パク', sokuonReading: 'パク' },
  品: { reading: 'ヒン', row: 'h', sokuonReading: 'ピン' },
  倍: { reading: 'バイ', row: 'other' },
  割: { reading: 'ワリ', row: 'other' },
  度: { reading: 'ド', row: 'other' },
  位: { reading: 'イ', row: 'other' },
  名: { reading: 'メイ', row: 'other' },
  番: { reading: 'バン', row: 'other' },
  号: { reading: 'ゴウ', row: 'other' },
  万: { reading: 'マン', row: 'other' },
  億: { reading: 'オク', row: 'other' },
  '%': { reading: 'パーセント', row: 'p' },
  '％': { reading: 'パーセント', row: 'p' },
  ヶ: { reading: 'カ', row: 'k' },
  ケ: { reading: 'カ', row: 'k' },
  ヵ: { reading: 'カ', row: 'k' },
  カ: { reading: 'カ', row: 'k' },
  か: { reading: 'カ', row: 'k' },
};

/** 末尾の語を促音化する（イチ→イッ など）。対象外なら null */
function sokuonize(words: string[], row: Row): string[] | null {
  if (words.length === 0) return null;
  const last = words[words.length - 1];
  const map: Record<string, string> = { イチ: 'イッ', ハチ: 'ハッ', ジュウ: 'ジュッ' };
  if (row === 'k' || row === 'h' || row === 'p') {
    map['ロク'] = 'ロッ';
    map['ヒャク'] = 'ヒャッ';
  }
  const rep = map[last];
  if (!rep) return null;
  return [...words.slice(0, -1), rep];
}

export interface NumberReading {
  /** 数字部分の読み */
  number: string;
  /** 直後の助数詞（1 文字）の読み。助数詞がなければ undefined */
  counter?: string;
}

/**
 * 数字列と直後の文字から読みを求める
 * @param num 半角に正規化した数字列（カンマ除去済み、小数点は .）
 * @param next 直後の 1 文字
 */
export function readNumberWithCounter(num: string, next: string | undefined): NumberReading {
  const base = readNumber(num);
  if (!next || num.includes('.')) {
    if (next && (next === '%' || next === '％')) return { number: base, counter: 'パーセント' };
    return { number: base };
  }
  const rule = COUNTERS[next];
  if (!rule) return { number: base };
  const value = Number(num);
  if (rule.special && Number.isSafeInteger(value) && rule.special[value]) {
    const [n, c] = rule.special[value];
    return { number: n, counter: c };
  }
  const words = readIntegerWords(num);
  const lastDigit = value % 10;
  if (rule.row === 'other') return { number: words.join(''), counter: rule.reading };
  if (rule.after3 && lastDigit === 3 && value % 100 !== 13) {
    return { number: words.join(''), counter: rule.after3 };
  }
  const sok = sokuonize(words, rule.row);
  if (sok) {
    return { number: sok.join(''), counter: rule.sokuonReading ?? rule.reading };
  }
  return { number: words.join(''), counter: rule.reading };
}
