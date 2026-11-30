import type { CharKind, PauseKind, ScriptClass } from './types';

export interface Grapheme {
  ch: string;
  /** UTF-16 offset */
  offset: number;
}

/** 結合文字（濁点・異体字セレクタなど）か */
function isCombining(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    cp === 0x3099 ||
    cp === 0x309a ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef) ||
    cp === 0x200d
  );
}

/**
 * 文字列を表示単位に分割する。コードポイント単位で分け、
 * 結合文字は直前の文字に含める。\r\n は \n 1 文字として扱う。
 */
export function splitGraphemes(text: string): Grapheme[] {
  const out: Grapheme[] = [];
  let offset = 0;
  let prevRaw = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (out.length > 0 && isCombining(cp) && out[out.length - 1].ch !== '\n') {
      out[out.length - 1].ch += ch;
    } else if (ch === '\n' && prevRaw === '\r') {
      // \r\n は直前の \r（\n に変換済み）とまとめて 1 文字
    } else {
      out.push({ ch: ch === '\r' ? '\n' : ch, offset });
    }
    prevRaw = ch;
    offset += ch.length;
  }
  return out;
}

/** UTF-16 オフセット → 文字インデックス（そのオフセット以降で最初の文字） */
export function offsetToIndex(graphemes: { offset: number }[], offset: number): number {
  let lo = 0;
  let hi = graphemes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (graphemes[mid].offset < offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function toKatakana(s: string): string {
  return s.replace(/[ぁ-ゖゝゞ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
}

export function toHiragana(s: string): string {
  return s.replace(/[ァ-ヶヽヾ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

const SMALL_KANA = new Set('ゃゅょぁぃぅぇぉゎャュョァィゥェォヮㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿ');

export function isSmallKana(c: string): boolean {
  return SMALL_KANA.has(c);
}

/** かな文字列のモーラ数（拗音の小書き文字は数えない。ッ・ン・ー は 1 モーラ） */
export function countMorae(reading: string): number {
  let n = 0;
  for (const c of reading) {
    if (/\s/.test(c)) continue;
    if (SMALL_KANA.has(c)) continue;
    if (/[、。，．,.!?！？「」『』（）()・]/.test(c)) continue;
    n++;
  }
  return n;
}

/** かな文字列をモーラ単位に分割する */
export function splitMorae(reading: string): string[] {
  const out: string[] = [];
  for (const c of reading) {
    if (SMALL_KANA.has(c) && out.length > 0) out[out.length - 1] += c;
    else out.push(c);
  }
  return out;
}

export function isHiragana(c: string): boolean {
  return /^[ぁ-ゟ]$/.test(c);
}
export function isKatakana(c: string): boolean {
  return /^[゠-ヿㇰ-ㇿｦ-ﾟ]$/.test(c);
}
export function isKana(c: string): boolean {
  return isHiragana(c) || isKatakana(c);
}
export function isKanji(c: string): boolean {
  return /^[々〆〇〻㐀-䶿一-鿿豈-﫿]|^[\u{20000}-\u{3134f}]/u.test(c);
}
export function isAlnum(c: string): boolean {
  return /^[0-9A-Za-z０-９Ａ-Ｚａ-ｚ]/.test(c);
}

export function scriptOf(c: string): ScriptClass {
  if (isKanji(c)) return 'kanji';
  if (isHiragana(c)) return 'hiragana';
  if (isKatakana(c)) return 'katakana';
  if (isAlnum(c)) return 'alnum';
  return 'other';
}

const PUNCT: Record<string, PauseKind> = {
  '、': 'comma',
  '，': 'comma',
  ',': 'comma',
  '､': 'comma',
  '：': 'comma',
  ':': 'comma',
  '；': 'comma',
  ';': 'comma',
  '―': 'comma',
  '—': 'comma',
  '。': 'period',
  '．': 'period',
  '.': 'period',
  '｡': 'period',
  '…': 'period',
  '‥': 'period',
  '？': 'question',
  '?': 'question',
  '！': 'question',
  '!': 'question',
  '⁉': 'question',
  '‼': 'question',
};

/** 発音しない記号（表示もしない） */
const SILENT = /^[「」『』（）()［］[\]{}｛｝〈〉《》【】〔〕"'“”‘’・･\-‐‑–_／/\\|＿~＊*※♪☆★○●◎◇◆□■△▲▽▼→←↑↓・]$/;

export function classifyChar(c: string): { kind: CharKind; pause?: PauseKind } {
  if (c === '\n') return { kind: 'newline', pause: 'line' };
  if (/^\s$/.test(c) || c === '　') return { kind: 'space' };
  const p = PUNCT[c];
  if (p) return { kind: 'punct', pause: p };
  if (SILENT.test(c)) return { kind: 'silent' };
  return { kind: 'speech' };
}

/** 半角カナ・全角英数を正規化（NFKC） */
export function normalizeWidth(s: string): string {
  return s.normalize('NFKC');
}
