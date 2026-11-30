import { countMorae, isKana, isSmallKana, splitMorae, toKatakana } from './text';

export interface CharReading {
  /** カタカナの読み */
  reading: string;
  morae: number;
  estimated: boolean;
}

const VOICED: Record<string, string[]> = {
  カ: ['ガ'], キ: ['ギ'], ク: ['グ'], ケ: ['ゲ'], コ: ['ゴ'],
  サ: ['ザ'], シ: ['ジ'], ス: ['ズ'], セ: ['ゼ'], ソ: ['ゾ'],
  タ: ['ダ'], チ: ['ジ', 'ヂ'], ツ: ['ズ', 'ヅ'], テ: ['デ'], ト: ['ド'],
  ハ: ['バ', 'パ'], ヒ: ['ビ', 'ピ'], フ: ['ブ', 'プ'], ヘ: ['ベ', 'ペ'], ホ: ['ボ', 'ポ'],
};

/** 漢字の読み候補に連濁・促音化の変化形を加える */
export function readingVariants(base: string): string[] {
  const out = new Set<string>([base]);
  const first = base[0];
  const rest = base.slice(1);
  const heads = [first, ...(VOICED[first] ?? [])];
  for (const h of heads) {
    const v = h + rest;
    out.add(v);
    const last = v[v.length - 1];
    if (v.length >= 2 && 'ツクチキ'.includes(last)) out.add(v.slice(0, -1) + 'ッ');
  }
  return [...out];
}

const KANA_EQUIV: Record<string, string[]> = {
  ハ: ['ワ'],
  ヘ: ['エ'],
  ヲ: ['オ'],
  ヅ: ['ズ'],
  ヂ: ['ジ'],
  ヶ: ['カ', 'ケ', 'ガ'],
  ヵ: ['カ'],
  ー: ['ア', 'イ', 'ウ', 'エ', 'オ'],
};

function kanaMatches(surfaceKata: string, r: string): boolean {
  if (surfaceKata === r) return true;
  return KANA_EQUIV[surfaceKata]?.includes(r) ?? false;
}

/**
 * 単語の読みを表記の各文字に分割する。
 * かなは読みと一致させて位置を固定し、漢字は辞書の単漢字読み（連濁・促音化含む）で
 * 動的計画法により分割する。分割できない漢字列は読み全体を暫定配分する。
 */
export function alignReading(
  chars: string[],
  readingInput: string,
  candidates: (ch: string) => string[],
): CharReading[] {
  const reading = [...toKatakana(readingInput)];
  const n = chars.length;
  const m = reading.length;
  if (n === 0) return [];
  if (n === 1) {
    return [{ reading: reading.join(''), morae: countMorae(reading.join('')), estimated: false }];
  }

  const INF = Number.POSITIVE_INFINITY;
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(INF));
  const back: ({ pj: number; wild: boolean } | null)[][] = Array.from({ length: n + 1 }, () =>
    new Array(m + 1).fill(null),
  );
  cost[0][0] = 0;

  const candCache = new Map<number, string[]>();
  const candOf = (i: number): string[] => {
    if (candCache.has(i)) return candCache.get(i)!;
    let base = candidates(chars[i]);
    if ((chars[i] === '々' || chars[i] === '〻') && i > 0) base = candidates(chars[i - 1]);
    const all = new Set<string>();
    for (const b of base) for (const v of readingVariants(toKatakana(b))) if (v) all.add(v);
    const list = [...all];
    candCache.set(i, list);
    return list;
  };

  const canEndAt = (j: number) => j === m || !isSmallKana(reading[j]);

  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= m; j++) {
      const c0 = cost[i][j];
      if (c0 === INF) continue;
      const relax = (nj: number, add: number, wild: boolean) => {
        if (nj > m) return;
        const c = c0 + add;
        if (c < cost[i + 1][nj]) {
          cost[i + 1][nj] = c;
          back[i + 1][nj] = { pj: j, wild };
        }
      };
      const ch = chars[i];
      if (isKana(ch)) {
        const k = toKatakana(ch);
        if (j < m && kanaMatches(k, reading[j])) relax(j + 1, 0, false);
        // 読みとかなが一致しない場合の救済（大きなコスト）
        if (j < m) relax(j + 1, 5, true);
        relax(j, 5, true);
        continue;
      }
      for (const cand of candOf(i)) {
        const cl = cand.length;
        if (j + cl <= m && reading.slice(j, j + cl).join('') === cand && canEndAt(j + cl)) {
          relax(j + cl, 0, false);
        }
      }
      for (let L = 1; L <= Math.min(8, m - j); L++) {
        if (!canEndAt(j + L)) continue;
        const mo = countMorae(reading.slice(j, j + L).join(''));
        relax(j + L, 1 + 0.15 * Math.abs(mo - 2), true);
      }
    }
  }

  if (cost[n][m] === INF) return evenSplit(chars, reading.join(''));

  // バックトラック
  const parts: { reading: string; wild: boolean }[] = new Array(n);
  let j = m;
  for (let i = n; i > 0; i--) {
    const b = back[i][j]!;
    parts[i - 1] = { reading: reading.slice(b.pj, j).join(''), wild: b.wild };
    j = b.pj;
  }

  const result: CharReading[] = parts.map((p) => ({
    reading: p.reading,
    morae: countMorae(p.reading),
    estimated: false,
  }));

  // 連続する非かな文字（漢字列）で、辞書の読みで 1 文字も確定できなかったものは暫定配分
  let s = 0;
  while (s < n) {
    if (isKana(chars[s])) {
      s++;
      continue;
    }
    let e = s;
    while (e < n && !isKana(chars[e])) e++;
    const run = parts.slice(s, e);
    if (e - s >= 2 && run.every((p) => p.wild)) {
      const total = run.reduce((a, p) => a + countMorae(p.reading), 0);
      for (let k = s; k < e; k++) {
        result[k] = { reading: parts[k].reading, morae: total / (e - s), estimated: true };
      }
    }
    s = e;
  }
  return result;
}

/** 読み全体をモーラ単位で文字数に均等配分する（暫定） */
export function evenSplit(chars: string[], readingInput: string): CharReading[] {
  const reading = toKatakana(readingInput);
  const morae = splitMorae(reading);
  const n = chars.length;
  const total = countMorae(reading);
  const out: CharReading[] = [];
  let pos = 0;
  for (let i = 0; i < n; i++) {
    const end = Math.round(((i + 1) * morae.length) / n);
    out.push({ reading: morae.slice(pos, end).join(''), morae: total / n, estimated: true });
    pos = end;
  }
  return out;
}
