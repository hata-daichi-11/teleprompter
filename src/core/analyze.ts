import { alignReading, evenSplit, type CharReading } from './align';
import { LETTER_READING, SYMBOL_READING, readAlphaWord } from './alphabet';
import { readIntegerWords, readNumberWithCounter } from './numbers';
import {
  classifyChar,
  countMorae,
  isKana,
  isKanji,
  normalizeWidth,
  scriptOf,
  splitGraphemes,
  toHiragana,
  toKatakana,
} from './text';
import type { CharInfo } from './types';

/** 形態素解析の結果の 1 トークン */
export interface DictToken {
  surface: string;
  /** カタカナの読み */
  reading?: string;
  /** 発音（「は」→「ワ」など） */
  pronunciation?: string;
  pos?: string;
  /** 品詞細分類 1 */
  posDetail?: string;
}

/** 読み仮名を取得する辞書（kuromoji またはその代替） */
export interface ReadingDictionary {
  name: string;
  tokenize(text: string): DictToken[];
  /** 漢字 1 文字の読み候補（カタカナ） */
  kanjiReadings(ch: string): string[];
}

const DIGIT_READ = ['ゼロ', 'イチ', 'ニ', 'サン', 'ヨン', 'ゴ', 'ロク', 'ナナ', 'ハチ', 'キュウ'];

/** 文字種で区切るだけの簡易辞書（kuromoji の読み込み前に使う） */
export const simpleDictionary: ReadingDictionary = {
  name: 'simple',
  tokenize(text: string): DictToken[] {
    const out: DictToken[] = [];
    let cur = '';
    let curType = '';
    for (const ch of text) {
      const t = isKana(ch) ? 'kana' : isKanji(ch) ? 'kanji' : /[A-Za-z]/.test(ch) ? 'alpha' : 'other' + ch;
      if (t === curType && !t.startsWith('other')) cur += ch;
      else {
        if (cur) out.push(tokenOf(cur, curType));
        cur = ch;
        curType = t;
      }
    }
    if (cur) out.push(tokenOf(cur, curType));
    return out;
  },
  kanjiReadings: () => [],
};

function tokenOf(surface: string, type: string): DictToken {
  return type === 'kana' ? { surface, reading: toKatakana(normalizeWidth(surface)) } : { surface };
}

function validReading(r: string | undefined): r is string {
  return !!r && r !== '*' && /[ァ-ー]/.test(r);
}

/**
 * 原稿を解析して、文字ごとの種別・読み・モーラ数を求める。
 */
export function analyzeText(text: string, dict: ReadingDictionary): CharInfo[] {
  const gs = splitGraphemes(text);
  const infos: CharInfo[] = gs.map((g, i) => {
    const { kind, pause } = classifyChar(g.ch);
    return {
      i,
      ch: g.ch,
      offset: g.offset,
      kind,
      pause,
      script: scriptOf(g.ch),
      reading: '',
      morae: 0,
      estimated: false,
      word: -1,
      sentence: 0,
      paragraph: 0,
    };
  });
  const norm = gs.map((g) => normalizeWidth(g.ch));
  const handled = new Array<boolean>(infos.length).fill(false);
  let wordId = 0;

  const assign = (idx: number, r: CharReading, word: number) => {
    infos[idx].reading = toHiragana(r.reading);
    infos[idx].morae = r.morae;
    infos[idx].estimated = r.estimated;
    infos[idx].word = word;
    handled[idx] = true;
  };

  // ---- 1. 数字（全角・小数・桁区切りを含む）と直後の助数詞 ----
  const isDigit = (k: number) => k < norm.length && /^[0-9]$/.test(norm[k]);
  for (let k = 0; k < infos.length; k++) {
    if (!isDigit(k) || handled[k]) continue;
    const intIdx: number[] = [];
    const sepIdx: number[] = [];
    let e = k;
    while (true) {
      while (isDigit(e)) intIdx.push(e++);
      // 桁区切り（, の後ろにちょうど 3 桁）
      if (norm[e] === ',' && isDigit(e + 1) && isDigit(e + 2) && isDigit(e + 3) && !isDigit(e + 4)) {
        sepIdx.push(e++);
        continue;
      }
      break;
    }
    let fracIdx: number[] = [];
    let dotIdx = -1;
    if ((norm[e] === '.' ) && isDigit(e + 1)) {
      dotIdx = e++;
      while (isDigit(e)) fracIdx.push(e++);
    }
    const intStr = intIdx.map((x) => norm[x]).join('');
    const word = wordId++;
    const next = e < norm.length ? norm[e] : undefined;
    let numReading: string;
    let counterReading: string | undefined;
    if (dotIdx >= 0) {
      numReading = readIntegerWords(intStr).join('');
      if (next === '%') counterReading = 'パーセント';
    } else {
      const r = readNumberWithCounter(intStr, next);
      numReading = r.number;
      counterReading = r.counter;
    }
    const intChars = intIdx.map((x) => infos[x].ch);
    const split = intChars.length === 1
      ? [{ reading: numReading, morae: countMorae(numReading), estimated: false }]
      : evenSplit(intChars, numReading);
    intIdx.forEach((x, n) => assign(x, split[n], word));
    for (const x of [...intIdx, ...fracIdx, ...(dotIdx >= 0 ? [dotIdx] : [])]) infos[x].pos = 'number';
    for (const s of sepIdx) {
      infos[s].kind = 'silent';
      infos[s].pause = undefined;
      handled[s] = true;
    }
    if (dotIdx >= 0) {
      infos[dotIdx].kind = 'speech';
      infos[dotIdx].pause = undefined;
      assign(dotIdx, { reading: 'テン', morae: 2, estimated: false }, word);
      fracIdx.forEach((x) => {
        const r = DIGIT_READ[Number(norm[x])];
        assign(x, { reading: r, morae: countMorae(r), estimated: false }, word);
      });
    }
    if (counterReading !== undefined && e < infos.length && infos[e].kind === 'speech') {
      assign(e, { reading: counterReading, morae: countMorae(counterReading), estimated: false }, word);
    }
    k = e - 1;
  }

  // ---- 2. 形態素解析で単語ごとの読みを取得 ----
  let lineStart = 0;
  const lines = text.split('\n');
  for (const line of lines) {
    let tokens: DictToken[] = [];
    try {
      tokens = line ? dict.tokenize(line) : [];
    } catch {
      tokens = simpleDictionary.tokenize(line);
    }
    let off = 0;
    for (const tk of tokens) {
      if (!tk.surface) continue;
      let at = line.startsWith(tk.surface, off) ? off : line.indexOf(tk.surface, off);
      if (at < 0) continue;
      const start = lineStart + at;
      const end = start + tk.surface.length;
      off = at + tk.surface.length;
      // このトークンに属する発音対象の文字
      // （数字・助数詞として処理済みの文字も読みの位置合わせには使う）
      const all: number[] = [];
      for (let g = firstAtOrAfter(gs, start); g < gs.length && gs[g].offset < end; g++) {
        if (infos[g].kind === 'speech') all.push(g);
      }
      const idxs = all.filter((g) => !handled[g]);
      if (idxs.length === 0) continue;
      const word = wordId++;
      let reading = tk.reading;
      if (tk.pos === '助詞' && (tk.surface === 'は' || tk.surface === 'へ') && validReading(tk.pronunciation)) {
        reading = tk.pronunciation;
      }
      for (const x of all) {
        if (infos[x].pos === undefined) {
          infos[x].pos = tk.pos;
          infos[x].posDetail = tk.posDetail;
        }
      }
      if (validReading(reading)) {
        const chars = all.map((x) => norm[x] || infos[x].ch);
        const parts = alignReading(chars, reading, (c) => dict.kanjiReadings(c));
        all.forEach((x, n) => {
          if (!handled[x]) assign(x, parts[n], word);
        });
      } else {
        assignWithoutReading(idxs, word);
      }
    }
    lineStart += line.length + 1;
  }

  function assignWithoutReading(idxs: number[], word: number) {
    let p = 0;
    while (p < idxs.length) {
      const x = idxs[p];
      const c = norm[x] || infos[x].ch;
      if (/^[A-Za-z]$/.test(c)) {
        // 連続するアルファベットをまとめて読む
        const run: number[] = [];
        while (p < idxs.length && /^[A-Za-z]$/.test(norm[idxs[p]]) && (run.length === 0 || idxs[p] === run[run.length - 1] + 1)) {
          run.push(idxs[p++]);
        }
        const wordStr = run.map((r) => norm[r]).join('');
        const res = readAlphaWord(wordStr);
        run.forEach((r, n) => {
          const rd = res.readings[n];
          if (rd !== null) assign(r, { reading: rd, morae: countMorae(rd), estimated: false }, word);
          else assign(r, { reading: '', morae: res.morae![n], estimated: true }, word);
        });
        continue;
      }
      if (isKana(c) || [...c].every(isKana)) {
        const r = toKatakana(c);
        assign(x, { reading: r, morae: countMorae(r), estimated: false }, word);
      } else if (SYMBOL_READING[c] !== undefined || SYMBOL_READING[infos[x].ch] !== undefined) {
        const r = SYMBOL_READING[c] ?? SYMBOL_READING[infos[x].ch];
        assign(x, { reading: r, morae: countMorae(r), estimated: false }, word);
      } else if (isKanji(c)) {
        const cands = dict.kanjiReadings(c);
        if (cands.length > 0) {
          const r = toKatakana(cands[0]);
          assign(x, { reading: r, morae: countMorae(r), estimated: true }, word);
        } else {
          assign(x, { reading: '', morae: 2, estimated: true }, word);
        }
      } else if (LETTER_READING[c.toUpperCase()]) {
        const r = LETTER_READING[c.toUpperCase()];
        assign(x, { reading: r, morae: countMorae(r), estimated: false }, word);
      } else {
        assign(x, { reading: '', morae: 1, estimated: true }, word);
      }
      p++;
    }
  }

  // 解析から漏れた文字
  const rest = infos.filter((c, k) => c.kind === 'speech' && !handled[k]).map((c) => c.i);
  if (rest.length) {
    for (const x of rest) assignWithoutReading([x], wordId++);
  }

  // ---- 3. モーラ 0 の発音文字（単独の小書き文字など）は前の文字と時間を分け合う ----
  for (let k = 0; k < infos.length; k++) {
    const c = infos[k];
    if (c.kind !== 'speech' || c.morae > 0) continue;
    const prev = k > 0 ? infos[k - 1] : undefined;
    if (prev && prev.kind === 'speech' && prev.word === c.word && prev.morae > 0) {
      const half = prev.morae / 2;
      prev.morae = half;
      c.morae = half;
    } else {
      c.morae = 0.5;
      c.estimated = true;
    }
  }

  // ---- 4. 改行・段落・文の番号 ----
  for (let k = 0; k < infos.length; k++) {
    if (infos[k].kind !== 'newline') continue;
    let e = k;
    let nl = 0;
    while (e < infos.length && (infos[e].kind === 'newline' || infos[e].kind === 'space')) {
      if (infos[e].kind === 'newline') nl++;
      e++;
    }
    if (nl >= 2) {
      for (let x = k; x < e; x++) if (infos[x].kind === 'newline') infos[x].pause = 'paragraph';
    }
    k = e - 1;
  }
  let sentence = 0;
  let paragraph = 0;
  let pendingSentence = false;
  let pendingParagraph = false;
  let seenContent = false;
  for (const c of infos) {
    const boundaryChar = c.kind === 'punct' || c.kind === 'newline' || c.kind === 'space' || c.kind === 'silent';
    if (!boundaryChar && seenContent) {
      if (pendingParagraph) {
        paragraph++;
        sentence++;
      } else if (pendingSentence) sentence++;
      pendingParagraph = false;
      pendingSentence = false;
    }
    if (!boundaryChar) seenContent = true;
    c.sentence = sentence;
    c.paragraph = paragraph;
    if (c.pause === 'period' || c.pause === 'question' || c.pause === 'line') pendingSentence = true;
    if (c.pause === 'paragraph') pendingParagraph = true;
  }
  return infos;
}

function firstAtOrAfter(gs: { offset: number }[], offset: number): number {
  let lo = 0;
  let hi = gs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (gs[mid].offset < offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 文字数の集計 */
export function countStats(infos: CharInfo[]) {
  let chars = 0;
  for (const c of infos) if (c.kind !== 'newline') chars++;
  return { chars };
}
