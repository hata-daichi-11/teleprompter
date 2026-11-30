import { isKana, isKanji, isSmallKana } from './text';
import type { CharInfo, GroupEdits } from './types';

/**
 * 表示グループの自動分割（最大 2・3 文字表示）。
 *
 * 句読点・改行・息継ぎ・停止で区切られた「区間」ごとに、文字と文字の間（すき間）に
 *  - 区切ったときのコスト（breakCost）：単語の途中・送り仮名の前・拗音の前などは高い
 *  - まとめたときのコスト（joinCost）：別の文節どうしをくっつけると高い
 * を付け、グループの文字数が上限を超えない範囲で合計コストが最小になる分け方を
 * 動的計画法で求める。上限を超えるグループは構造上つくられない。
 */

export interface GroupingOptions {
  maxChars: number;
  /** 自然な区切りによる自動分割（OFF なら上限文字数ずつ機械的に区切る） */
  auto: boolean;
  attachParticles: boolean;
  preferCompounds: boolean;
}

/** 1 グループあたりのコスト（少ないグループ数を好む） */
const GROUP_PENALTY = 1;
/** 「ここでは区切らない」の手動指定に違反するコスト */
const FORCED_JOIN = 1000;

/** 直前の語にまとめる語（助詞・助動詞・接尾辞・補助的な動詞など） */
function isAttaching(c: CharInfo): boolean {
  const p = c.pos;
  if (p === '助詞' || p === '助動詞') return true;
  if ((p === '動詞' || p === '形容詞') && c.posDetail === '非自立') return true;
  if (p === '名詞' && (c.posDetail === '接尾' || c.posDetail === '非自立')) return true;
  return false;
}

const isNounLike = (c: CharInfo) => c.pos === '名詞' || c.pos === 'number';

/** 前の文字に発音上くっつく文字（拗音・促音・撥音・長音） */
function clingsToPrevious(ch: string): boolean {
  return isSmallKana(ch) || ch === 'っ' || ch === 'ッ' || ch === 'ー' || ch === 'ん' || ch === 'ン' || ch === 'ゎ';
}

export interface GapCost {
  breakCost: number;
  joinCost: number;
}

/** 文字 a と b の間のすき間のコスト */
export function gapCost(a: CharInfo, b: CharInfo, o: GroupingOptions): GapCost {
  if (!o.auto) return { breakCost: 0, joinCost: 0 };
  // 発音のまとまり（拗音・促音・長音・撥音の前では切らない）
  if (clingsToPrevious(b.ch)) return { breakCost: 30, joinCost: 0 };
  const sameWord = a.word === b.word && a.word >= 0;
  if (sameWord) {
    const ak = isKanji(a.ch);
    const bk = isKanji(b.ch);
    // 単語の途中で切るコストは「助詞を前の語から離す（6）＋グループが 1 つ増える（1）」より大きくし、
    // 上限に収まる単語は分割しないようにする
    if (ak && isKana(b.ch)) return { breakCost: 14, joinCost: 0 }; // 送り仮名は漢字から離さない
    if (isKana(a.ch) && bk) return { breakCost: 2, joinCost: 0 }; // 「取り｜組む」「組み｜合わせ」のような語構成の切れ目
    if (ak && bk) return { breakCost: o.preferCompounds ? 9 : 6, joinCost: 0 }; // 熟語の途中
    if (isKana(a.ch) && isKana(b.ch)) return { breakCost: 14, joinCost: 0 };
    const digit = (c: string) => /^[0-9０-９.．]$/.test(c);
    const alpha = (c: string) => /^[A-Za-zＡ-Ｚａ-ｚ]$/.test(c);
    if ((digit(a.ch) && digit(b.ch)) || (alpha(a.ch) && alpha(b.ch))) return { breakCost: 9, joinCost: 0 }; // 数字・略語の途中
    return { breakCost: 7, joinCost: 0 }; // 数字と助数詞の間など
  }
  // 単語の境目
  // 接尾辞（「天然物」の「物」、「年間」など）は語の一部なので、助詞より強く前の語に付ける
  if (b.pos === '名詞' && b.posDetail === '接尾') return { breakCost: 8, joinCost: 0 };
  if (isAttaching(b)) {
    // 助詞・助動詞。まとめない設定では、文節の切れ目と同じ扱い
    return o.attachParticles ? { breakCost: 6, joinCost: 0 } : { breakCost: 0, joinCost: 2 };
  }
  if (a.pos === '接頭詞') return { breakCost: 6, joinCost: 0 };
  if (a.pos === undefined || b.pos === undefined) {
    // 品詞がわからない（辞書の読み込み前など）：文字種で判断
    if (isKanji(a.ch) && /^[ぁ-ゟ]$/.test(b.ch)) return { breakCost: 4, joinCost: 0 };
    return { breakCost: 0, joinCost: 3 };
  }
  if (isAttaching(a)) return { breakCost: 0, joinCost: 4 }; // 助詞の後ろ＝文節の切れ目
  if (isNounLike(a) && isNounLike(b)) {
    return o.preferCompounds ? { breakCost: 1.5, joinCost: 0 } : { breakCost: 0, joinCost: 1 };
  }
  return { breakCost: 0, joinCost: 3 };
}

/**
 * 表示する文字の並び（区間ごと）をグループに分ける。
 * @param runs 区切りをまたがない区間ごとの文字インデックス（表示順）
 * @returns グループ（文字インデックスの配列）の配列
 */
export function groupRuns(runs: number[][], infos: CharInfo[], edits: GroupEdits, o: GroupingOptions): number[][] {
  const max = Math.max(1, Math.min(3, Math.floor(o.maxChars)));
  const out: number[][] = [];
  for (const run0 of runs) {
    // 手動の「ここで区切る」で区間をさらに分ける
    let cur: number[] = [];
    const sub: number[][] = [];
    for (let k = 0; k < run0.length; k++) {
      cur.push(run0[k]);
      if (k < run0.length - 1 && edits[run0[k]] === 'break') {
        sub.push(cur);
        cur = [];
      }
    }
    if (cur.length) sub.push(cur);
    for (const run of sub) out.push(...splitRun(run, infos, edits, o, max));
  }
  return out;
}

function splitRun(run: number[], infos: CharInfo[], edits: GroupEdits, o: GroupingOptions, max: number): number[][] {
  const m = run.length;
  if (max === 1 || m <= 1) return run.map((i) => [i]);
  const brk: number[] = [];
  const join: number[] = [];
  for (let j = 0; j < m - 1; j++) {
    const g = gapCost(infos[run[j]], infos[run[j + 1]], o);
    brk.push(g.breakCost + (edits[run[j]] === 'join' ? FORCED_JOIN : 0));
    join.push(g.joinCost);
  }
  const INF = Number.POSITIVE_INFINITY;
  const dp = new Array<number>(m + 1).fill(INF);
  const from = new Array<number>(m + 1).fill(-1);
  dp[0] = 0;
  for (let k = 1; k <= m; k++) {
    // 同点のときは長いグループ（切り替え回数が少ない）を優先
    for (let L = Math.min(max, k); L >= 1; L--) {
      const s = k - L;
      if (dp[s] === INF) continue;
      let c = dp[s] + GROUP_PENALTY;
      for (let j = s; j < k - 1; j++) c += join[j];
      if (k < m) c += brk[k - 1];
      if (c < dp[k] - 1e-9) {
        dp[k] = c;
        from[k] = s;
      }
    }
  }
  const groups: number[][] = [];
  for (let k = m; k > 0; k = from[k]) groups.unshift(run.slice(from[k], k));
  return groups;
}
