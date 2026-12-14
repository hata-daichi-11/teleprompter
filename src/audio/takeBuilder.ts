// 録音したデータから、分析・照合をしてテイク（保存単位）を作る
import { makeId } from '../core/defaults';
import type { TimingResult } from '../core/timing';
import type { CharInfo } from '../core/types';
import type { Take } from '../storage/takes';
import { analyzeVoice, type DisplayUnit, type SentenceRef } from './analyzeVoice';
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

export async function buildTake(raw: RawTake, ctx: TakeContext, deps: TakeDeps, saveAudio: boolean): Promise<{ take: Take; wav: ArrayBuffer | null }> {
  const units = displayUnits(ctx.infos, ctx.timing);
  const sentences = sentenceRefs(ctx.infos);

  // ---- 文字起こしと原稿の照合（読み仮名どうしで比べるので、漢字・数字の表記の違いに左右されない） ----
  let transcript: Take['transcript'] = null;
  let align = null;
  if (raw.transcribeMode !== 'off') {
    const text = raw.transcript.map((s) => s.text).join('');
    let refReading = '';
    let hypReading = '';
    let diff: NonNullable<Take['transcript']>['diff'] = [];
    if (text) {
      const shown = new Set(raw.events.map((e) => e.char));
      const groupChars = ctx.timing.groups.filter((g) => shown.has(g.chars[0])).flatMap((g) => g.chars);
      const refChars = (groupChars.length ? groupChars : ctx.infos.map((c) => c.i)).map((i) => ctx.infos[i]).filter(Boolean);
      refReading = normalizeForCompare(readingText(refChars)).join('');
      hypReading = normalizeForCompare(readingText(await deps.analyze(text))).join('');
      align = alignChars([...refReading], [...hypReading]);
      diff = compactAlign(align.items);
    }
    transcript = { mode: raw.transcribeMode, segments: raw.transcript, text, error: raw.transcriptError, refReading, hypReading, diff };
  }

  const report = await analyzeVoice(
    { samples: raw.samples, sampleRate: raw.sampleRate, events: raw.events, units, sentences, align },
    { onProgress: deps.onProgress, yieldFn: deps.yieldFn },
  );

  const wav = saveAudio ? encodeWav(resample(raw.samples, raw.sampleRate, STORE_SR), STORE_SR) : null;
  const take: Take = {
    id: makeId(),
    scriptId: ctx.scriptId,
    scriptTitle: ctx.scriptTitle,
    createdAt: raw.startedAt,
    scriptText: ctx.text,
    sentences,
    events: raw.events,
    recorder: raw.info,
    playback: { rate: raw.rate, maxChars: ctx.maxChars, plannedMs: Math.round(ctx.timing.totalMs / (raw.rate || 1)) },
    transcript,
    report,
    audioRate: wav ? STORE_SR : null,
  };
  return { take, wav };
}
