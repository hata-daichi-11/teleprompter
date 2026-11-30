import { countMorae } from './text';
import type { CharInfo, CharOverride, Overrides, ScriptClass, TimeMode, TimingSettings } from './types';

export interface TimedChar {
  i: number;
  /** 再生画面に表示する文字か */
  displayed: boolean;
  /** 表示開始時刻（ms, 原稿の先頭から） */
  start: number;
  /** 表示時間（ms） */
  duration: number;
  /** この文字の後の停止時間（ms, 次に表示する文字まで） */
  pauseAfter: number;
  /** この文字自身が生む停止（句読点・改行・息継ぎ） */
  pauseOwn: number;
  /** 表示時間が自動計算か */
  auto: boolean;
  /** 有効な読み（ひらがな） */
  reading: string;
  /** 有効なモーラ数 */
  morae: number;
  /** 配分の重み（モーラ数 × 文字種補正 × 個別係数） */
  weight: number;
  /** 手動設定があるか */
  manual: boolean;
  breath: boolean;
}

export interface Segment {
  start: number;
  end: number;
  /** 表示する文字のインデックス（-1 は無表示） */
  char: number;
}

export interface TimingResult {
  chars: TimedChar[];
  segments: Segment[];
  /** 原稿全体の時間（表示 + 原稿内の停止。カウントダウン・終了後余白は含まない） */
  totalMs: number;
  msPerMora: number;
  pauseTotal: number;
  fixedTotal: number;
  autoWeight: number;
  /** 表示する文字の数 */
  displayedCount: number;
  /** 発音文字数（改行を除く文字数） */
  charCount: number;
  /** 読み仮名に換算した文字数 */
  kanaCount: number;
  /** モーラ数合計 */
  moraTotal: number;
  warnings: string[];
  /** 表示順の文字インデックス */
  order: number[];
}

export interface TimingInput {
  infos: CharInfo[];
  overrides: Overrides;
  settings: TimingSettings;
  mode: TimeMode;
  targetMs: number;
  baseMsPerMora: number;
}

/** 1 モーラあたり時間の下限（これを下回ると警告） */
export const MIN_MS_PER_MORA = 40;

export function scriptFactor(script: ScriptClass, s: TimingSettings): number {
  switch (script) {
    case 'kanji':
      return s.kanjiFactor;
    case 'hiragana':
      return s.hiraganaFactor;
    case 'katakana':
      return s.katakanaFactor;
    case 'alnum':
      return s.alnumFactor;
    default:
      return 1;
  }
}

/** 文字の有効な読みとモーラ数 */
export function effectiveMorae(info: CharInfo, ov: CharOverride | undefined): { reading: string; morae: number } {
  let reading = info.reading;
  let morae = info.morae;
  if (ov?.reading !== undefined) {
    reading = ov.reading;
    morae = countMorae(ov.reading);
  }
  if (ov?.morae !== undefined) morae = ov.morae;
  return { reading, morae };
}

function structuralPause(info: CharInfo, ov: CharOverride | undefined, s: TimingSettings): number {
  if (ov?.pauseAfterMs !== undefined && info.kind !== 'speech') return ov.pauseAfterMs;
  switch (info.pause) {
    case 'comma':
      return s.commaMs;
    case 'period':
      return s.periodMs;
    case 'question':
      return s.questionMs;
    case 'line':
      return s.lineBreakMs;
    case 'paragraph':
      return s.paragraphMs;
    default:
      return 0;
  }
}

function hasManual(ov: CharOverride | undefined): boolean {
  if (!ov) return false;
  return Object.values(ov).some((v) => v !== undefined && v !== false);
}

/**
 * 表示時間と停止時間を計算する。
 *
 * - 連続する停止（句点＋改行、読点＋息継ぎなど）は最大値を採用して重複させない。
 * - 発音文字の「表示後の停止時間」は明示的な追加時間として加算する。
 * - 目標時間固定: 1モーラ時間 = (目標 − 停止合計 − 手動固定合計) ÷ 自動対象の補正後モーラ合計
 * - 速度固定: 1モーラ時間 = 基本表示間隔
 */
export function computeTiming(input: TimingInput): TimingResult {
  const { infos, overrides, settings: s, mode } = input;
  const warnings: string[] = [];

  // ---- 1. 文字ごとの重み・固定時間 ----
  const chars: TimedChar[] = infos.map((info) => {
    const ov = overrides[info.i];
    const { reading, morae } = effectiveMorae(info, ov);
    const fixed = ov?.durationMs !== undefined;
    const speed = ov?.speed ?? 1;
    const isSpeech = info.kind === 'speech';
    const weight = isSpeech && !fixed ? Math.max(0, morae) * scriptFactor(info.script, s) * speed : 0;
    const displayed = fixed ? (ov!.durationMs ?? 0) > 0 : isSpeech && weight > 0;
    return {
      i: info.i,
      displayed,
      start: 0,
      duration: fixed ? Math.max(0, ov!.durationMs!) : 0,
      pauseAfter: 0,
      pauseOwn: 0,
      auto: !fixed,
      reading,
      morae: isSpeech ? morae : 0,
      weight,
      manual: hasManual(ov),
      breath: !!ov?.breath,
    };
  });

  // ---- 2. 停止時間（文字の並びだけで決まる） ----
  let lastDisplayed = -1;
  let structural = 0;
  let explicit = 0;
  let pauseTotal = 0;
  const gap = Math.max(0, s.interCharGapMs);
  for (let k = 0; k < infos.length; k++) {
    const info = infos[k];
    const ov = overrides[info.i];
    const tc = chars[k];
    if (tc.displayed) {
      if (lastDisplayed >= 0) {
        const run = Math.max(structural, gap) + explicit;
        chars[lastDisplayed].pauseAfter = run;
        pauseTotal += run;
      }
      structural = 0;
      explicit = 0;
      lastDisplayed = k;
      if (ov?.pauseAfterMs !== undefined && info.kind === 'speech') {
        explicit += Math.max(0, ov.pauseAfterMs);
        tc.pauseOwn += Math.max(0, ov.pauseAfterMs);
      }
    } else {
      const p = Math.max(0, structuralPause(info, ov, s));
      structural = Math.max(structural, p);
      tc.pauseOwn = p;
      if (ov?.pauseAfterMs !== undefined && info.kind === 'speech') {
        // 表示されない発音文字（モーラ 0 など）に付いた停止
        explicit += Math.max(0, ov.pauseAfterMs);
        tc.pauseOwn = Math.max(0, ov.pauseAfterMs);
      }
    }
    if (ov?.breath) {
      const b = Math.max(0, ov.breathMs ?? s.breathMs);
      structural = Math.max(structural, b);
      tc.pauseOwn = Math.max(tc.pauseOwn, b);
    }
  }
  // 末尾の停止は原稿時間に含めない（終了後の余白時間で扱う）

  // ---- 3. 1モーラあたりの時間 ----
  let fixedTotal = 0;
  let autoWeight = 0;
  for (const c of chars) {
    if (!c.auto) fixedTotal += c.duration;
    else autoWeight += c.weight;
  }
  let msPerMora: number;
  if (mode === 'target') {
    const remain = input.targetMs - pauseTotal - fixedTotal;
    if (autoWeight > 0) {
      msPerMora = remain / autoWeight;
      if (remain <= 0) {
        warnings.push(
          `手動設定時間（${fmt(fixedTotal)}）と停止時間（${fmt(pauseTotal)}）だけで目標時間（${fmt(input.targetMs)}）を超えています。目標時間を延ばすか、停止時間・手動設定を減らしてください。`,
        );
        msPerMora = MIN_MS_PER_MORA;
      } else if (msPerMora < MIN_MS_PER_MORA) {
        warnings.push(
          `1モーラあたり ${msPerMora.toFixed(0)} ms と非常に速くなっています。目標時間を延ばすことをおすすめします。`,
        );
      }
    } else {
      msPerMora = input.baseMsPerMora;
      if (fixedTotal + pauseTotal > input.targetMs && fixedTotal + pauseTotal > 0) {
        warnings.push('手動設定時間と停止時間だけで目標時間を超えています。');
      }
    }
  } else {
    msPerMora = Math.max(1, input.baseMsPerMora);
  }

  // ---- 4. 各文字の表示時間とタイムライン ----
  const segments: Segment[] = [];
  const order: number[] = [];
  let t = 0;
  let kana = 0;
  let moraTotal = 0;
  let charCount = 0;
  for (let k = 0; k < chars.length; k++) {
    const c = chars[k];
    const info = infos[k];
    if (info.kind !== 'newline') charCount++;
    if (info.kind === 'speech') {
      kana += [...c.reading].length;
      moraTotal += c.morae;
    }
    if (c.auto) c.duration = c.displayed ? c.weight * msPerMora : 0;
    if (!c.displayed) continue;
    c.start = t;
    segments.push({ start: t, end: t + c.duration, char: c.i });
    order.push(c.i);
    t += c.duration;
    if (c.pauseAfter > 0) {
      segments.push({ start: t, end: t + c.pauseAfter, char: -1 });
      t += c.pauseAfter;
    }
  }
  // 表示されない文字の開始時刻は直前の表示文字の終了時刻とする
  let cursor = 0;
  for (const c of chars) {
    if (c.displayed) cursor = c.start + c.duration;
    else c.start = cursor;
  }

  return {
    chars,
    segments,
    totalMs: t,
    msPerMora,
    pauseTotal,
    fixedTotal,
    autoWeight,
    displayedCount: order.length,
    charCount,
    kanaCount: kana,
    moraTotal,
    warnings,
    order,
  };
}

function fmt(ms: number): string {
  return (ms / 1000).toFixed(1) + '秒';
}

/** 時刻 t に表示すべきセグメントの位置（二分探索） */
export function segmentAt(segments: Segment[], t: number): number {
  let lo = 0;
  let hi = segments.length - 1;
  if (hi < 0) return -1;
  if (t < segments[0].start) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid].start <= t) lo = mid;
    else hi = mid - 1;
  }
  return t < segments[lo].end ? lo : -1;
}
