// 録音したデータから、分析・照合をしてテイク（保存単位）を作る
import { makeId } from '../core/defaults';
import type { TimingResult } from '../core/timing';
import type { CharInfo } from '../core/types';
import type { Take } from '../storage/takes';
import { analyzeVoice, type DisplayUnit, type FreeSpeech, type SentenceRef } from './analyzeVoice';
import { countMorae } from '../core/text';
import { resample } from './dsp';
import type { RawTake } from './session';
import { alignChars, compactAlign, normalizeForCompare } from './transcript';
import { encodeWav } from './wav';

/** 保存する音声のサンプリング周波数（16bit モノラルで 1 分あたり約 2.9MB） */
export const STORE_SR = 24000;

export interface TakeContext {
  scriptId: string;
  scriptTitle: string;
  text: string;
  infos: CharInfo[];
  timing: TimingResult;
  maxChars: number;
}

export interface TakeDeps {
  /** 文字起こしの文章を原稿と同じ方法で解析する（読み仮名の取得） */
  analyze: (text: string) => Promise<CharInfo[]>;
  onProgress?: (ratio: number) => void;
  yieldFn?: () => Promise<void>;
}

export function displayUnits(infos: CharInfo[], timing: TimingResult): DisplayUnit[] {
  const tc = new Map(timing.chars.map((c) => [c.i, c]));
  return timing.groups
    .filter((g) => g.chars.length > 0)
    .map((g) => ({
      head: g.chars[0],
      sentence: infos[g.chars[0]]?.sentence ?? 0,
      morae: g.chars.reduce((s, i) => s + (tc.get(i)?.morae ?? 0), 0),
      chars: g.chars.length,
    }));
}

export function sentenceRefs(infos: CharInfo[]): SentenceRef[] {
  const map = new Map<number, string>();
  for (const c of infos) {
    if (c.kind === 'newline') continue;
    map.set(c.sentence, (map.get(c.sentence) ?? '') + c.ch);
  }
  return [...map.entries()].map(([index, text]) => ({ index, text: text.trim() })).filter((s) => s.text);
}

/** 照合用の読み（読みが取れない文字は文字そのもの） */
export function readingText(chars: CharInfo[]): string {
  return chars.map((c) => (c.kind === 'speech' ? c.reading || c.ch : '')).join('');
}

/**
 * 原稿どおりに読まず、自由に話した録音か。
 * 文字起こしが原稿とほとんど合わない、または表示した原稿よりずっと長い場合
 */
export function isFreeSpeech(refLen: number, hypLen: number, accuracy: number): boolean {
  if (hypLen < 20) return false;
  return accuracy < 0.25 || (accuracy < 0.5 && hypLen > refLen * 1.5);
}

export interface BuildOptions {
  saveAudio: boolean;
  /** 録音の入手元（読み込んだファイルの場合） */
  source?: Take['source'];
  /** 原稿と対応付ける（false なら声の分析だけをする） */
  useScript?: boolean;
}

export async function buildTake(raw: RawTake, ctx: TakeContext, deps: TakeDeps, opts: BuildOptions): Promise<{ take: Take; wav: ArrayBuffer | null }> {
  const useScript = opts.useScript !== false;
  const fromFile = opts.source?.kind === 'file';
  const units = useScript ? displayUnits(ctx.infos, ctx.timing) : [];
  const sentences = useScript ? sentenceRefs(ctx.infos) : [];

  // ---- 文字起こしと原稿の照合（読み仮名どうしで比べるので、漢字・数字の表記の違いに左右されない） ----
  let transcript: Take['transcript'] = null;
  let align = null;
  let free: FreeSpeech | null = null;
  if (raw.transcribeMode !== 'off' || raw.transcript.length) {
    const text = raw.transcript.map((s) => s.text).join('');
    let refReading = '';
    let hypReading = '';
    let diff: NonNullable<Take['transcript']>['diff'] = [];
    if (text && useScript) {
      const shown = new Set(raw.events.map((e) => e.char));
      const groupChars = ctx.timing.groups.filter((g) => shown.has(g.chars[0])).flatMap((g) => g.chars);
      // 原稿も文字起こしと同じ方法で解析し直す（画面の解析が簡易解析のままでも、両者を同じ条件で比べる）
      const refInfos = await deps.analyze(ctx.text);
      const sameText = refInfos.length === ctx.infos.length;
      const refChars = (groupChars.length && sameText ? groupChars : refInfos.map((c) => c.i)).map((i) => refInfos[i]).filter(Boolean);
      refReading = normalizeForCompare(readingText(refChars)).join('');
      hypReading = normalizeForCompare(readingText(await deps.analyze(text))).join('');
      align = alignChars([...refReading], [...hypReading]);
      diff = compactAlign(align.items);
    }
    // 自由に話した録音（照合しない読み込み、または原稿と大きく違う場合）は、文字起こしから速さを求める
    if (text && (!useScript || (align && isFreeSpeech([...refReading].length, [...hypReading].length, align.accuracy)))) {
      const utterances: FreeSpeech['utterances'] = [];
      for (const seg of raw.transcript) {
        const r = seg.text.trim() ? normalizeForCompare(readingText(await deps.analyze(seg.text))).join('') : '';
        utterances.push({ text: seg.text, end: seg.t, morae: countMorae(r) });
      }
      free = {
        morae: utterances.reduce((n, u) => n + u.morae, 0),
        chars: [...normalizeForCompare(text).join('')].length,
        utterances,
      };
      if (!hypReading) hypReading = normalizeForCompare(readingText(await deps.analyze(text))).join('');
      // 原稿と比べる意味がないため、一致率は出さない（照合結果は表示用に残す）
      align = null;
    }
    transcript = { mode: raw.transcribeMode === 'off' ? 'file' : raw.transcribeMode, segments: raw.transcript, text, error: raw.transcriptError, refReading, hypReading, diff };
  }

  const report = await analyzeVoice(
    { samples: raw.samples, sampleRate: raw.sampleRate, events: raw.events, units, sentences, align, estimateTimeline: fromFile && useScript, free },
    { onProgress: deps.onProgress, yieldFn: deps.yieldFn },
  );

  const wav = opts.saveAudio ? encodeWav(resample(raw.samples, raw.sampleRate, STORE_SR), STORE_SR) : null;
  const take: Take = {
    id: makeId(),
    scriptId: ctx.scriptId,
    scriptTitle: ctx.scriptTitle,
    createdAt: raw.startedAt,
    scriptText: useScript ? ctx.text : '',
    sentences,
    events: raw.events,
    recorder: raw.info,
    playback: { rate: raw.rate, maxChars: ctx.maxChars, plannedMs: Math.round(ctx.timing.totalMs / (raw.rate || 1)) },
    transcript,
    report,
    audioRate: wav ? STORE_SR : null,
    source: opts.source ?? { kind: 'live' },
  };
  return { take, wav };
}
