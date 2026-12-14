// 文字起こしと原稿の照合（文字単位の編集距離）
import { toHiragana } from '../core/text';

export type AlignOp = 'eq' | 'sub' | 'del' | 'ins';

export interface AlignItem {
  op: AlignOp;
  /** 原稿側の文字（ins では undefined） */
  ref?: string;
  /** 文字起こし側の文字（del では undefined） */
  hyp?: string;
}

export interface AlignResult {
  items: AlignItem[];
  /** 原稿の文字数 */
  n: number;
  sub: number;
  del: number;
  ins: number;
  /** 文字誤り率 (S+D+I)/N */
  cer: number;
  /** 一致率 max(0, 1 − CER) */
  accuracy: number;
}

/**
 * 照合用の正規化：全角・半角の統一（NFKC）、カタカナ → ひらがな、
 * 句読点・記号・空白を除く。文字・数字・かな・漢字だけを残す。
 */
export function normalizeForCompare(s: string): string[] {
  const t = toHiragana(s.normalize('NFKC').toLowerCase());
  const out: string[] = [];
  for (const ch of t) {
    if (/[\p{L}\p{N}ー]/u.test(ch)) out.push(ch);
  }
  return out;
}

/** 文字単位の最小編集距離の対応付け（置換・脱落・挿入） */
export function alignChars(ref: string[], hyp: string[]): AlignResult {
  const n = ref.length;
  const m = hyp.length;
  // dp を 1 次元 × (m+1) 行で持つと逆追跡ができないので、Uint32 の全表を使う（原稿は数千文字まで）
  const W = m + 1;
  const dp = new Uint32Array((n + 1) * W);
  for (let j = 0; j <= m; j++) dp[j] = j;
  for (let i = 1; i <= n; i++) {
    dp[i * W] = i;
    for (let j = 1; j <= m; j++) {
      const c = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      dp[i * W + j] = Math.min(dp[(i - 1) * W + j - 1] + c, dp[(i - 1) * W + j] + 1, dp[i * W + j - 1] + 1);
    }
  }
  const items: AlignItem[] = [];
  let i = n;
  let j = m;
  let sub = 0;
  let del = 0;
  let ins = 0;
  while (i > 0 || j > 0) {
    const cur = dp[i * W + j];
    if (i > 0 && j > 0 && cur === dp[(i - 1) * W + j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)) {
      const eq = ref[i - 1] === hyp[j - 1];
      items.push({ op: eq ? 'eq' : 'sub', ref: ref[i - 1], hyp: hyp[j - 1] });
      if (!eq) sub++;
      i--;
      j--;
    } else if (i > 0 && cur === dp[(i - 1) * W + j] + 1) {
      items.push({ op: 'del', ref: ref[i - 1] });
      del++;
      i--;
    } else {
      items.push({ op: 'ins', hyp: hyp[j - 1] });
      ins++;
      j--;
    }
  }
  items.reverse();
  const cer = n > 0 ? (sub + del + ins) / n : m > 0 ? 1 : 0;
  return { items, n, sub, del, ins, cer, accuracy: Math.max(0, 1 - cer) };
}

/** 表示用に連続する同じ種類の操作をまとめる */
export function compactAlign(items: AlignItem[]): { op: AlignOp; ref: string; hyp: string }[] {
  const out: { op: AlignOp; ref: string; hyp: string }[] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (last && last.op === it.op) {
      last.ref += it.ref ?? '';
      last.hyp += it.hyp ?? '';
    } else out.push({ op: it.op, ref: it.ref ?? '', hyp: it.hyp ?? '' });
  }
  return out;
}

export interface ParsedTranscript {
  text: string;
  /** 区切りごとの文字起こし（t は区切りの終わりの時刻、秒。時刻がなければ 0） */
  segments: { t: number; text: string; confidence: null }[];
}

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;

function toSec(m: RegExpExecArray): number {
  return (Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000);
}

/**
 * 文字起こしのテキストを読み込む。字幕形式（SRT・WebVTT）なら時刻・番号・タグを除いて
 * 区切りごとに分け、それ以外はそのまま 1 つの文章として扱う。
 */
export function parseTranscriptFile(content: string): ParsedTranscript {
  const src = content.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (!/-->/.test(src)) {
    const text = src.trim();
    return { text, segments: text ? [{ t: 0, text, confidence: null }] : [] };
  }
  const segments: ParsedTranscript['segments'] = [];
  for (const block of src.split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue; // WEBVTT の見出し・NOTE・STYLE など
    const end = TIME.exec(lines[ti].split('-->')[1] ?? '');
    const text = lines
      .slice(ti + 1)
      .map((l) => l.replace(/<[^>]+>/g, '').replace(/\{[^}]+\}/g, ''))
      .join('')
      .trim();
    if (text) segments.push({ t: end ? Math.round(toSec(end) * 1000) / 1000 : 0, text, confidence: null });
  }
  return { text: segments.map((s) => s.text).join('\n'), segments };
}
