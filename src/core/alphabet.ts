/** アルファベット 1 文字ずつの読み（カタカナ） */
export const LETTER_READING: Record<string, string> = {
  A: 'エー',
  B: 'ビー',
  C: 'シー',
  D: 'ディー',
  E: 'イー',
  F: 'エフ',
  G: 'ジー',
  H: 'エイチ',
  I: 'アイ',
  J: 'ジェー',
  K: 'ケー',
  L: 'エル',
  M: 'エム',
  N: 'エヌ',
  O: 'オー',
  P: 'ピー',
  Q: 'キュー',
  R: 'アール',
  S: 'エス',
  T: 'ティー',
  U: 'ユー',
  V: 'ブイ',
  W: 'ダブリュー',
  X: 'エックス',
  Y: 'ワイ',
  Z: 'ゼット',
};

/** 発音する記号の読み */
export const SYMBOL_READING: Record<string, string> = {
  '%': 'パーセント',
  '％': 'パーセント',
  '&': 'アンド',
  '＆': 'アンド',
  '+': 'プラス',
  '＋': 'プラス',
  '=': 'イコール',
  '＝': 'イコール',
  '#': 'ナンバー',
  '＃': 'ナンバー',
  '@': 'アット',
  '＠': 'アット',
  '°': 'ド',
  '℃': 'ド',
  '〜': 'カラ',
  '～': 'カラ',
  '×': 'カケル',
  '÷': 'ワル',
  '$': 'ドル',
  '＄': 'ドル',
  '¥': 'エン',
  '￥': 'エン',
  '€': 'ユーロ',
  'α': 'アルファ',
  'β': 'ベータ',
  'γ': 'ガンマ',
  'μ': 'マイクロ',
  '々': '',
};

/**
 * 英単語（アルファベット列）の読みを推定する。
 * 大文字の略語は 1 文字ずつ読み、それ以外は読みが確定できないので
 * モーラ数のみ推定する。
 * @returns perChar: 各文字の読み（不明なら null）, morae: 各文字のモーラ数
 */
export function readAlphaWord(word: string): { readings: (string | null)[]; estimated: boolean; morae?: number[] } {
  const chars = [...word];
  const isAcronym = /^[A-Z]+[0-9]*$/.test(word) || word.length === 1 || /^[A-Z][a-z]?[A-Z]+$/.test(word);
  if (isAcronym && chars.every((c) => LETTER_READING[c.toUpperCase()] !== undefined || /[0-9]/.test(c))) {
    return {
      readings: chars.map((c) => LETTER_READING[c.toUpperCase()] ?? null),
      estimated: false,
    };
  }
  // 英単語: 日本語での発音は概ね文字数 × 0.8 モーラ程度
  const total = Math.max(1, Math.round(chars.length * 0.8));
  return {
    readings: chars.map(() => null),
    estimated: true,
    morae: chars.map(() => total / chars.length),
  };
}
