// 録音した音声の分析：声のトーン（高さ・抑揚）、明るさ（スペクトル）、大きさ（ラウドネス）、
// 速さ（モーラ／秒・間）、聞き取りやすさ（総合）。ブラウザ・Node 共通の純粋な処理。
import { dbfs, fft, hzToSt, loudness, mean, median, percentile, resample, stdev, yinFrame } from './dsp';
import type { AlignResult } from './transcript';

/** 分析に使うサンプリング周波数 */
export const ANALYSIS_SR = 16000;
/** フレーム間隔（秒） */
export const HOP_SEC = 0.01;
const WIN = 400; // 25ms（16kHz）
const HOP = 160; // 10ms
const FFT_N = 512;
const PITCH_SR = 8000;
const PITCH_WIN = 240; // 30ms（8kHz）
export const MIN_F0 = 60;
export const MAX_F0 = 500;
/** これより短い無音は「間」ではなく発話の一部とみなす（促音・破裂音の閉鎖など） */
export const MIN_PAUSE_SEC = 0.25;
const MIN_SPEECH_SEC = 0.08;

/** 再生画面に表示した 1 単位（1 文字または表示グループ） */
export interface DisplayUnit {
  /** 先頭の文字インデックス */
  head: number;
  sentence: number;
  morae: number;
  /** 表示した文字数（発音する文字） */
  chars: number;
}

export interface SentenceRef {
  index: number;
  text: string;
}

/** 表示の切り替わり（録音の先頭からの秒数。char = -1 は無表示） */
export interface DisplayEvent {
  t: number;
  char: number;
}

export interface AnalyzeInput {
  samples: Float32Array;
  sampleRate: number;
  events: DisplayEvent[];
  units: DisplayUnit[];
  sentences: SentenceRef[];
  /** 文字起こしと原稿の照合結果（読み仮名で照合） */
  align?: AlignResult | null;
  /**
   * 表示の記録がない録音（読み込んだ音声ファイル）で、原稿全体を読んだものとして
   * 文の区間を発話区間とモーラ数から推定する
   */
  estimateTimeline?: boolean;
  /**
   * 原稿どおりではなく自由に話した録音（原稿と文字起こしが大きく違う場合など）。
   * 速さは文字起こしのモーラ数から、発話ごとの区間は文字起こしの確定時刻から求める
   */
  free?: FreeSpeech | null;
}

export interface FreeSpeech {
  /** 文字起こし全体のモーラ数・文字数 */
  morae: number;
  chars: number;
  /** 文字起こしの区切り（end は確定した時刻。0 以下は不明） */
  utterances: { text: string; end: number; morae: number }[];
}

export interface SentenceStat {
  index: number;
  text: string;
  /** 録音上の区間（秒）。表示時刻に反応の遅れを加えたもの */
  start: number;
  end: number;
  morae: number;
  speechSec: number;
  pauseSec: number;
  /** 調音速度（モーラ／秒、間を除く） */
  moraPerSec: number | null;
  f0MedianHz: number | null;
  /** 抑揚の幅（10〜90 パーセンタイル、半音） */
  f0RangeSt: number | null;
  /** 語尾の高さ（文の最後 0.3 秒の有声部の中央値 − 文全体の中央値、半音） */
  endingSt: number | null;
  /** 発話部分の音量（dBFS の中央値） */
  levelDb: number | null;
  /** 語尾の音量の落ち込み（文全体の中央値 − 最後の 25% の中央値、dB。正なら小さくなっている） */
  endingDropDb: number | null;
  centroidHz: number | null;
}

export interface ScoreComponent {
  key: string;
  label: string;
  /** 0〜100 */
  score: number;
  weight: number;
  value: string;
  hint: string;
}

export interface VoiceReport {
  version: 1;
  durationSec: number;
  sampleRate: number;
  /**
   * 文の区間の求め方：'display' 再生画面の表示の記録 / 'estimated' 発話区間とモーラ数から推定 /
   * 'none' 原稿と対応付けない（古い記録では省略 = 'display'）
   */
  timeline?: 'display' | 'estimated' | 'none';
  /** 推定した表示の区間（timeline = 'estimated' のとき） */
  estimatedEvents?: DisplayEvent[];
  pitch: {
    medianHz: number | null;
    meanHz: number | null;
    p10Hz: number | null;
    p90Hz: number | null;
    /** 抑揚の幅（10〜90 パーセンタイル、半音） */
    rangeSt: number | null;
    /** 抑揚のばらつき（標準偏差、半音） */
    sdSt: number | null;
    /** 発話中の有声フレームの割合 */
    voicedRatio: number;
    /** 調波対雑音比（中央値、dB） */
    hnrDb: number | null;
  };
  brightness: {
    /** スペクトル重心（中央値、Hz） */
    centroidHz: number | null;
    centroidP10Hz: number | null;
    centroidP90Hz: number | null;
    /** アルファ比：1〜5kHz と 50Hz〜1kHz のエネルギー比（dB）。大きいほど高域が強い */
    alphaRatioDb: number | null;
  };
  loudness: {
    integratedLufs: number | null;
    rangeLu: number;
    /** 発話部分の RMS の中央値（dBFS） */
    speechDbfs: number | null;
    /** 発話部分の音量の幅（90−10 パーセンタイル、dB） */
    speechSpreadDb: number | null;
    peakDbfs: number;
    /** クリップ（|x| ≥ 0.999）したサンプルの割合 */
    clipRatio: number;
    noiseFloorDbfs: number;
    snrDb: number | null;
  };
  rate: {
    /** 原稿を読んだ区間の長さ（秒） */
    readingSec: number;
    speechSec: number;
    pauseSec: number;
    pauseCount: number;
    meanPauseSec: number | null;
    longestPauseSec: number | null;
    moraeRead: number;
    charsRead: number;
    /** 調音速度（モーラ／秒、間を除く） */
    articulationMoraPerSec: number | null;
    /** 話速（モーラ／秒、間を含む） */
    speakingMoraPerSec: number | null;
    /** 1 分あたりの原稿の文字数（間を含む） */
    charsPerMin: number | null;
    /** 音節核（音量のピーク）の検出数から求めた音節速度（原稿によらない推定値） */
    nucleiPerSec: number | null;
    /** 文字の表示から声が出るまでの遅れ（秒） */
    onsetLagSec: number | null;
    /** 速さの数え方（script: 表示した原稿のモーラ数、transcript: 文字起こしのモーラ数） */
    basis?: 'script' | 'transcript';
    /** 表示した原稿に比べて声が明らかに多い（原稿どおりに読んでいない）ため、原稿から求めた速さが当てにならない */
    scriptMismatch?: boolean;
  };
  transcript: {
    accuracy: number;
    cer: number;
    sub: number;
    del: number;
    ins: number;
    n: number;
  } | null;
  intelligibility: {
    score: number;
    components: ScoreComponent[];
  };
  sentences: SentenceStat[];
  /** 発話区間・間（秒） */
  segments: [number, number][];
  pauses: [number, number][];
  /** フレームごとの記録（10ms 間隔） */
  frames: {
    hop: number;
    /** 先頭フレームの中心時刻 */
    t0: number;
    /** RMS（dBFS, 小数 1 桁） */
    db: number[];
    /** 基本周波数（Hz, 小数 1 桁。無声は 0） */
    f0: number[];
    /** スペクトル重心（Hz。発話以外は 0） */
    centroid: number[];
    /** 発話区間なら 1 */
    speech: number[];
  };
  /** モーメンタリーラウドネス（LUFS, 100ms 間隔） */
  momentary: number[];
}

export interface AnalyzeOptions {
  /** 長い処理の途中で画面を止めないための待機（ブラウザでは setTimeout(0)） */
  yieldFn?: () => Promise<void>;
  onProgress?: (ratio: number) => void;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const fin = (v: number): number | null => (Number.isFinite(v) ? v : null);

export async function analyzeVoice(input: AnalyzeInput, opts: AnalyzeOptions = {}): Promise<VoiceReport> {
  const yieldFn = opts.yieldFn ?? (async () => {});
  const progress = opts.onProgress ?? (() => {});
  const { samples, sampleRate: sr } = input;
  const durationSec = samples.length / sr;

  // ---- 大きさ（元のサンプリング周波数で計算） ----
  const loud = loudness(samples, sr);
  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
    if (a >= 0.999) clipped++;
  }
  progress(0.1);
  await yieldFn();

  // ---- フレームごとの音量 ----
  const x16 = resample(samples, sr, ANALYSIS_SR);
  await yieldFn();
  const nFrames = x16.length >= WIN ? Math.floor((x16.length - WIN) / HOP) + 1 : 0;
  const db = new Float64Array(nFrames);
  for (let f = 0; f < nFrames; f++) {
    let s = 0;
    const o = f * HOP;
    for (let j = 0; j < WIN; j++) s += x16[o + j] * x16[o + j];
    db[f] = dbfs(Math.sqrt(s / WIN));
  }
  const t0 = WIN / 2 / ANALYSIS_SR;
  const frameTime = (f: number) => t0 + f * HOP_SEC;
  const frameAt = (t: number) => Math.round((t - t0) / HOP_SEC);

  // ---- 発話区間の検出（音量のしきい値 + 短い無音の結合） ----
  const allDb = Array.from(db);
  const p10 = percentile(allDb, 10);
  const p99 = percentile(allDb, 99);
  const thr = Math.max(p10 + 9, p99 - 40, -70);
  const speech = new Uint8Array(nFrames);
  for (let f = 0; f < nFrames; f++) speech[f] = db[f] > thr ? 1 : 0;
  fillRuns(speech, 0, Math.round(MIN_PAUSE_SEC / HOP_SEC)); // 短い無音は発話に含める
  fillRuns(speech, 1, Math.round(MIN_SPEECH_SEC / HOP_SEC)); // 短すぎる音は雑音とみなす
  const segments = runs(speech, 1).map(([a, b]) => [r2(frameTime(a) - HOP_SEC / 2), r2(frameTime(b) + HOP_SEC / 2)] as [number, number]);
  const nonSpeechDb = allDb.filter((_, f) => !speech[f]);
  const noiseFloor = nonSpeechDb.length >= 20 ? median(nonSpeechDb) : percentile(allDb, 5);
  progress(0.25);
  await yieldFn();

  // ---- 明るさ（スペクトル重心・アルファ比） ----
  const centroid = new Float64Array(nFrames);
  const hann = new Float64Array(FFT_N);
  for (let i = 0; i < FFT_N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_N - 1));
  const re = new Float64Array(FFT_N);
  const im = new Float64Array(FFT_N);
  const binHz = ANALYSIS_SR / FFT_N;
  const kLo = Math.ceil(50 / binHz);
  const k1k = Math.round(1000 / binHz);
  const k5k = Math.round(5000 / binHz);
  let eLow = 0;
  let eHigh = 0;
  for (let f = 0; f < nFrames; f++) {
    if (!speech[f]) continue;
    const c = f * HOP + WIN / 2 - FFT_N / 2;
    for (let i = 0; i < FFT_N; i++) {
      const k = c + i;
      re[i] = k >= 0 && k < x16.length ? x16[k] * hann[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    let num = 0;
    let den = 0;
    for (let k = kLo; k <= FFT_N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      const mag = Math.sqrt(p);
      num += k * binHz * mag;
      den += mag;
      if (k < k1k) eLow += p;
      else if (k <= k5k) eHigh += p;
    }
    centroid[f] = den > 0 ? num / den : 0;
    if (f % 500 === 0) await yieldFn();
  }
  progress(0.45);
  await yieldFn();

  // ---- 声の高さ（YIN、8kHz） ----
  const x8 = resample(x16, ANALYSIS_SR, PITCH_SR);
  const f0 = new Float64Array(nFrames);
  const hnr = new Float64Array(nFrames).fill(NaN);
  const ratio = PITCH_SR / ANALYSIS_SR;
  for (let f = 0; f < nFrames; f++) {
    if (!speech[f]) continue;
    const center = Math.round((f * HOP + WIN / 2) * ratio);
    const start = center - PITCH_WIN / 2;
    if (start < 0 || start + PITCH_WIN + PITCH_SR / MIN_F0 + 2 >= x8.length) continue;
    const p = yinFrame(x8, start, PITCH_WIN, PITCH_SR, MIN_F0, MAX_F0);
    if (p.aperiodicity < 0.25 && p.f0 >= MIN_F0 && p.f0 <= MAX_F0) {
      f0[f] = p.f0;
      hnr[f] = p.hnr;
    }
    if (f % 300 === 0) {
      progress(0.45 + 0.4 * (f / nFrames));
      await yieldFn();
    }
  }
  cleanPitch(f0, hnr);
  progress(0.88);
  await yieldFn();

  // ---- 表示の記録から、原稿を読んだ区間・文ごとの区間を求める ----
  // 自由に話した録音では原稿の表示と声が対応しないため、録音全体を対象にする
  const free = input.free ?? null;
  const estimated = !free && !!input.estimateTimeline && input.events.length === 0 && input.units.length > 0;
  const events = free ? [] : estimated ? estimateEvents(input.units, segments) : input.events;
  const timeline: VoiceReport['timeline'] = estimated ? 'estimated' : events.length ? 'display' : 'none';
  const unitByHead = new Map(input.units.map((u) => [u.head, u]));
  const intervals: { char: number; a: number; b: number }[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const b = i + 1 < events.length ? events[i + 1].t : durationSec;
    if (e.char >= 0 && b > e.t) intervals.push({ char: e.char, a: e.t, b });
  }
  const heads = new Set(intervals.map((v) => v.char));
  let moraeRead = 0;
  let charsRead = 0;
  for (const h of heads) {
    const u = unitByHead.get(h);
    if (u) {
      moraeRead += u.morae;
      charsRead += u.chars;
    }
  }
  if (free) {
    moraeRead = free.morae;
    charsRead = free.chars;
  }
  const firstShown = intervals.length ? intervals[0].a : 0;
  const lastShown = intervals.length ? intervals[intervals.length - 1].b : durationSec;
  // 反応の遅れ：最初の文字を表示してから 3 秒以内に始まった最初の発話
  let onsetLag: number | null = null;
  if (intervals.length && !estimated) {
    const seg = segments.find(([a]) => a >= firstShown - 0.3 && a <= firstShown + 3);
    if (seg) onsetLag = r2(Math.max(0, seg[0] - firstShown));
  }
  const lag = onsetLag ?? 0;
  // 読んだ区間：最初の表示（＋遅れ）から最後の表示の終わり＋余裕 1.5 秒まで
  const readA = intervals.length ? Math.max(0, firstShown + lag - 0.2) : 0;
  const readB = intervals.length ? Math.min(durationSec, lastShown + lag + 1.5) : durationSec;
  const inRead = segments
    .map(([a, b]) => [Math.max(a, readA), Math.min(b, readB)] as [number, number])
    .filter(([a, b]) => b > a);
  const speechSec = inRead.reduce((s, [a, b]) => s + b - a, 0);
  const pauses: [number, number][] = [];
  for (let i = 1; i < inRead.length; i++) {
    const a = inRead[i - 1][1];
    const b = inRead[i][0];
    if (b - a >= MIN_PAUSE_SEC) pauses.push([r2(a), r2(b)]);
  }
  const pauseLens = pauses.map(([a, b]) => b - a);
  const readingSec = inRead.length ? inRead[inRead.length - 1][1] - inRead[0][0] : 0;

  // ---- 音節核（音量のピーク）の検出 ----
  const nuclei = countNuclei(db, f0, speech, frameAt(readA), frameAt(readB));

  // ---- 全体の集計 ----
  const readF0: number[] = [];
  const readHnr: number[] = [];
  const readCent: number[] = [];
  const readDb: number[] = [];
  let speechFrames = 0;
  for (let f = Math.max(0, frameAt(readA)); f < Math.min(nFrames, frameAt(readB)); f++) {
    if (!speech[f]) continue;
    speechFrames++;
    readDb.push(db[f]);
    if (centroid[f] > 0) readCent.push(centroid[f]);
    if (f0[f] > 0) {
      readF0.push(f0[f]);
      if (Number.isFinite(hnr[f])) readHnr.push(hnr[f]);
    }
  }
  const st = readF0.map(hzToSt);
  const speechDb = fin(median(readDb));

  // ---- 文ごとの集計 ----
  const sentenceOf = new Map(input.units.map((u) => [u.head, u.sentence]));
  const sentMorae = new Map<number, number>();
  for (const h of heads) {
    const u = unitByHead.get(h);
    if (u) sentMorae.set(u.sentence, (sentMorae.get(u.sentence) ?? 0) + u.morae);
  }
  // 各文の最後に読んだ一続きの区間（戻って読み直した場合は最後の回を使う）
  const lastRun = new Map<number, [number, number]>();
  let cur: { s: number; a: number; b: number } | null = null;
  for (const iv of intervals) {
    const s = sentenceOf.get(iv.char);
    if (s === undefined) continue;
    if (cur && cur.s === s && iv.a - cur.b < 1.5) cur.b = iv.b;
    else {
      if (cur) lastRun.set(cur.s, [cur.a, cur.b]);
      cur = { s, a: iv.a, b: iv.b };
    }
  }
  if (cur) lastRun.set(cur.s, [cur.a, cur.b]);
  const sentences: SentenceStat[] = [];
  const statCtx = { db, f0, centroid, speech, frameAt, frameTime, nFrames };
  if (free) {
    // 文字起こしの区切りごと：前の区切りの確定時刻の後の最初の発話から、この区切りの確定時刻まで
    let prev = 0;
    free.utterances.forEach((u, i) => {
      if (!(u.end > prev) || !u.text.trim()) return;
      const b = Math.min(durationSec, u.end);
      const first = segments.find(([sa, sb]) => sb > prev && sa < b);
      const a = first ? Math.max(prev, first[0]) : prev;
      prev = b;
      if (b - a < 0.3) return;
      sentences.push(sentenceStat({ index: i, text: u.text.trim() }, a, b, u.morae, statCtx));
    });
  }
  for (const ref of input.sentences) {
    const run = lastRun.get(ref.index);
    if (!run) continue;
    const a = run[0] + lag;
    const b = Math.min(durationSec, run[1] + lag);
    sentences.push(sentenceStat(ref, a, b, sentMorae.get(ref.index) ?? 0, statCtx));
  }

  // ---- 文字起こし ----
  const transcript = input.align
    ? { accuracy: input.align.accuracy, cer: input.align.cer, sub: input.align.sub, del: input.align.del, ins: input.align.ins, n: input.align.n }
    : null;

  const articulation = speechSec > 0.5 && moraeRead > 0 ? moraeRead / speechSec : null;
  const nucleiRate = speechSec > 0.5 ? nuclei / speechSec : null;
  // 原稿のモーラ数に比べて話している量が明らかに多い（原稿を読まずに話した、表示が進まなかったなど）
  const scriptMismatch =
    !free && input.units.length > 0 && speechSec > 5 && nucleiRate !== null && nucleiRate > 2 && (articulation === null || articulation < Math.min(2, nucleiRate * 0.5));
  const speaking = readingSec > 0.5 && moraeRead > 0 ? moraeRead / readingSec : null;
  const snr = speechDb !== null ? speechDb - noiseFloor : null;
  const hnrMed = fin(median(readHnr));
  const endingDrops = sentences.map((s) => s.endingDropDb).filter((v): v is number => v !== null);

  const report: VoiceReport = {
    version: 1,
    durationSec: r2(durationSec),
    sampleRate: sr,
    timeline,
    ...(estimated ? { estimatedEvents: events } : {}),
    pitch: {
      medianHz: fin(r1(median(readF0))),
      meanHz: fin(r1(mean(readF0))),
      p10Hz: fin(r1(percentile(readF0, 10))),
      p90Hz: fin(r1(percentile(readF0, 90))),
      rangeSt: st.length ? r2(percentile(st, 90) - percentile(st, 10)) : null,
      sdSt: st.length > 1 ? r2(stdev(st)) : null,
      voicedRatio: speechFrames ? r2(readF0.length / speechFrames) : 0,
      hnrDb: hnrMed === null ? null : r1(hnrMed),
    },
    brightness: {
      centroidHz: fin(Math.round(median(readCent))),
      centroidP10Hz: fin(Math.round(percentile(readCent, 10))),
      centroidP90Hz: fin(Math.round(percentile(readCent, 90))),
      alphaRatioDb: eLow > 0 && eHigh > 0 ? r1(10 * Math.log10(eHigh / eLow)) : null,
    },
    loudness: {
      integratedLufs: fin(r1(loud.integrated)),
      rangeLu: r1(loud.range),
      speechDbfs: speechDb === null ? null : r1(speechDb),
      speechSpreadDb: readDb.length ? r1(percentile(readDb, 90) - percentile(readDb, 10)) : null,
      peakDbfs: r1(dbfs(peak)),
      clipRatio: samples.length ? clipped / samples.length : 0,
      noiseFloorDbfs: r1(noiseFloor),
      snrDb: snr === null ? null : r1(snr),
    },
    rate: {
      readingSec: r2(readingSec),
      speechSec: r2(speechSec),
      pauseSec: r2(pauseLens.reduce((s, v) => s + v, 0)),
      pauseCount: pauses.length,
      meanPauseSec: pauseLens.length ? r2(mean(pauseLens)) : null,
      longestPauseSec: pauseLens.length ? r2(Math.max(...pauseLens)) : null,
      moraeRead: r1(moraeRead),
      charsRead,
      articulationMoraPerSec: articulation === null ? null : r2(articulation),
      speakingMoraPerSec: speaking === null ? null : r2(speaking),
      charsPerMin: readingSec > 0.5 && charsRead > 0 ? Math.round((charsRead / readingSec) * 60) : null,
      nucleiPerSec: nucleiRate === null ? null : r2(nucleiRate),
      onsetLagSec: free ? null : onsetLag,
      basis: free ? 'transcript' : 'script',
      ...(scriptMismatch ? { scriptMismatch: true } : {}),
    },
    transcript,
    intelligibility: { score: 0, components: [] },
    sentences,
    segments,
    pauses,
    frames: {
      hop: HOP_SEC,
      t0: r2(frameTime(0) * 1000) / 1000,
      db: Array.from(db, (v) => r1(Math.max(-120, v))),
      f0: Array.from(f0, (v) => r1(v)),
      centroid: Array.from(centroid, (v) => Math.round(v)),
      speech: Array.from(speech),
    },
    momentary: loud.momentary.map((v) => (Number.isFinite(v) ? r1(v) : -120)),
  };
  report.intelligibility = scoreIntelligibility(report, endingDrops);
  progress(1);
  return report;
}

/**
 * 表示の記録がない録音で、原稿全体を最初から最後まで読んだものとして、各表示単位の区間を推定する。
 * 1. 発話時間（間を除く）をモーラ数の比で各文に割り当て、文の境目を最も近い間（2 秒以内）に合わせる
 * 2. 文の中では、発話時間をモーラ数の比で各表示単位に割り当てる
 * 最後の文の後は無表示（char = -1）にする。
 */
export function estimateEvents(units: DisplayUnit[], segments: [number, number][]): DisplayEvent[] {
  const totalMorae = units.reduce((s, u) => s + u.morae, 0);
  if (!segments.length || totalMorae <= 0) return [];
  const cum: number[] = [0];
  for (const [a, b] of segments) cum.push(cum[cum.length - 1] + (b - a));
  const speechTotal = cum[cum.length - 1];
  /** 発話時間上の位置（0〜speechTotal）→ 録音上の時刻 */
  const clock = (pos: number) => {
    const p = Math.max(0, Math.min(speechTotal, pos));
    for (let i = 0; i < segments.length; i++) {
      if (p <= cum[i + 1] + 1e-9) return segments[i][0] + (p - cum[i]);
    }
    return segments[segments.length - 1][1];
  };
  /** 録音上の時刻 → 発話時間上の位置 */
  const speechPos = (t: number) => {
    for (let i = 0; i < segments.length; i++) {
      const [a, b] = segments[i];
      if (t < a) return cum[i];
      if (t <= b) return cum[i] + (t - a);
    }
    return speechTotal;
  };
  const pauses: [number, number][] = [];
  for (let i = 1; i < segments.length; i++) pauses.push([segments[i - 1][1], segments[i][0]]);

  // 文ごとにまとめる（表示順のまま）
  const groups: DisplayUnit[][] = [];
  for (const u of units) {
    const last = groups[groups.length - 1];
    if (last && last[0].sentence === u.sentence) last.push(u);
    else groups.push([u]);
  }
  // 文の境目（録音上の時刻）：終わり end[k] と次の文の始まり start[k+1]
  const starts: number[] = [segments[0][0]];
  const ends: number[] = [];
  let m = 0;
  for (let k = 0; k < groups.length; k++) {
    m += groups[k].reduce((s, u) => s + u.morae, 0);
    if (k === groups.length - 1) {
      ends.push(segments[segments.length - 1][1]);
      break;
    }
    const b = clock((speechTotal * m) / totalMorae);
    let best: [number, number] | null = null;
    let bestD = 2;
    for (const p of pauses) {
      if (p[0] < starts[k]) continue;
      const d = b < p[0] ? p[0] - b : b > p[1] ? b - p[1] : 0;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    ends.push(best ? best[0] : b);
    starts.push(best ? best[1] : b);
  }
  const out: DisplayEvent[] = [];
  for (let k = 0; k < groups.length; k++) {
    const g = groups[k];
    const gm = g.reduce((s, u) => s + u.morae, 0);
    const pa = speechPos(starts[k]);
    const pb = Math.max(pa, speechPos(ends[k]));
    let acc = 0;
    for (const u of g) {
      const t = k === 0 && acc === 0 ? starts[k] : clock(pa + ((pb - pa) * acc) / (gm || 1));
      out.push({ t: Math.round(Math.max(starts[k], t) * 1000) / 1000, char: u.head });
      acc += u.morae;
    }
    // 文の後の間は無表示
    const nextStart = k + 1 < groups.length ? starts[k + 1] : Infinity;
    if (ends[k] < nextStart) out.push({ t: Math.round(ends[k] * 1000) / 1000, char: -1 });
  }
  // 時刻が同じ・逆転しているものを整える
  const clean: DisplayEvent[] = [];
  for (const e of out) {
    const last = clean[clean.length - 1];
    if (last && e.t <= last.t) clean[clean.length - 1] = { t: last.t, char: e.char === -1 ? last.char : e.char };
    else clean.push(e);
  }
  return clean;
}

/** 値 v の連続が minLen フレーム未満なら反転させる */
function fillRuns(a: Uint8Array, v: 0 | 1, minLen: number): void {
  for (const [s, e] of runs(a, v)) {
    // 先頭・末尾の無音は結合しない（区間の外側）
    if (v === 0 && (s === 0 || e === a.length - 1)) continue;
    if (e - s + 1 < minLen) a.fill(1 - v, s, e + 1);
  }
}

/** 値 v の連続区間 [開始, 終了]（両端を含むフレーム番号） */
function runs(a: ArrayLike<number>, v: number): [number, number][] {
  const out: [number, number][] = [];
  let s = -1;
  for (let i = 0; i <= a.length; i++) {
    const on = i < a.length && a[i] === v;
    if (on && s < 0) s = i;
    else if (!on && s >= 0) {
      out.push([s, i - 1]);
      s = -1;
    }
  }
  return out;
}

/** ピッチの後処理：短い有声区間の除去と、オクターブ誤りなどの外れ値の除去 */
function cleanPitch(f0: Float64Array, hnr: Float64Array): void {
  const n = f0.length;
  // 前後 2 フレームの有声フレームの中央値から 7 半音以上離れたものは誤検出とみなす
  const st = Array.from(f0, (v) => (v > 0 ? hzToSt(v) : NaN));
  for (let i = 0; i < n; i++) {
    if (!(f0[i] > 0)) continue;
    const near: number[] = [];
    for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++) if (Number.isFinite(st[k])) near.push(st[k]);
    if (near.length >= 3 && Math.abs(st[i] - median(near)) > 7) {
      f0[i] = 0;
      hnr[i] = NaN;
    }
  }
  const voiced = Uint8Array.from(f0, (v) => (v > 0 ? 1 : 0));
  for (const [s, e] of runs(voiced, 1)) {
    if (e - s + 1 < 3) {
      for (let i = s; i <= e; i++) {
        f0[i] = 0;
        hnr[i] = NaN;
      }
    }
  }
}

/**
 * 音節核の数（de Jong & Wempe 2009 の方法を簡略化）：
 * 平滑化した音量のピークのうち、有声で、発話の中央値から 10dB 以内、
 * 直前のピークとの間に 2dB 以上の谷があるものを数える。
 */
function countNuclei(db: Float64Array, f0: Float64Array, speech: Uint8Array, from: number, to: number): number {
  const a = Math.max(1, from);
  const b = Math.min(db.length - 1, to);
  if (b - a < 3) return 0;
  const sm = new Float64Array(db.length);
  for (let i = 0; i < db.length; i++) {
    let s = 0;
    let c = 0;
    for (let k = i - 2; k <= i + 2; k++) {
      if (k >= 0 && k < db.length) {
        s += db[k];
        c++;
      }
    }
    sm[i] = s / c;
  }
  const sp: number[] = [];
  for (let i = a; i < b; i++) if (speech[i]) sp.push(sm[i]);
  if (!sp.length) return 0;
  const floor = median(sp) - 10;
  const voicedNear = (i: number) => {
    for (let k = i - 2; k <= i + 2; k++) if (f0[k] > 0) return true;
    return false;
  };
  let count = 0;
  let lastPeak = -Infinity;
  let minSince = Infinity;
  for (let i = a; i < b; i++) {
    minSince = Math.min(minSince, sm[i]);
    if (!speech[i] || sm[i] < floor || !(sm[i] >= sm[i - 1] && sm[i] > sm[i + 1]) || !voicedNear(i)) continue;
    if (lastPeak === -Infinity || minSince <= Math.min(lastPeak, sm[i]) - 2) {
      count++;
      lastPeak = sm[i];
      minSince = sm[i];
    } else if (sm[i] > lastPeak) {
      // 谷が浅い場合は、高いほうのピークを 1 つとして数える
      lastPeak = sm[i];
      minSince = sm[i];
    }
  }
  return count;
}

interface FrameCtx {
  db: Float64Array;
  f0: Float64Array;
  centroid: Float64Array;
  speech: Uint8Array;
  frameAt: (t: number) => number;
  frameTime: (f: number) => number;
  nFrames: number;
}

function sentenceStat(ref: SentenceRef, a: number, b: number, morae: number, c: FrameCtx): SentenceStat {
  const fa = Math.max(0, c.frameAt(a));
  const fb = Math.min(c.nFrames, c.frameAt(b));
  const sDb: number[] = [];
  const sSt: number[] = [];
  const sF0: number[] = [];
  const cent: number[] = [];
  const speechIdx: number[] = [];
  for (let f = fa; f < fb; f++) {
    if (!c.speech[f]) continue;
    speechIdx.push(f);
    sDb.push(c.db[f]);
    if (c.centroid[f] > 0) cent.push(c.centroid[f]);
    if (c.f0[f] > 0) {
      sF0.push(c.f0[f]);
      sSt.push(hzToSt(c.f0[f]));
    }
  }
  const speechSec = speechIdx.length * HOP_SEC;
  // 語尾：発話の最後 0.3 秒の有声部
  let endingSt: number | null = null;
  if (speechIdx.length && sSt.length >= 10) {
    const lastF = speechIdx[speechIdx.length - 1];
    const tail: number[] = [];
    for (let f = Math.max(fa, lastF - Math.round(0.3 / HOP_SEC)); f <= lastF; f++) if (c.f0[f] > 0) tail.push(hzToSt(c.f0[f]));
    if (tail.length >= 3) endingSt = r2(median(tail) - median(sSt));
  }
  let endingDropDb: number | null = null;
  if (sDb.length >= 40) {
    const k = Math.max(10, Math.round(sDb.length * 0.25));
    endingDropDb = r1(median(sDb) - median(sDb.slice(-k)));
  }
  return {
    index: ref.index,
    text: ref.text,
    start: r2(a),
    end: r2(b),
    morae: r1(morae),
    speechSec: r2(speechSec),
    pauseSec: r2(Math.max(0, b - a - speechSec)),
    moraPerSec: speechSec > 0.3 && morae > 0 ? r2(morae / speechSec) : null,
    f0MedianHz: sF0.length ? r1(median(sF0)) : null,
    f0RangeSt: sSt.length ? r2(percentile(sSt, 90) - percentile(sSt, 10)) : null,
    endingSt,
    levelDb: sDb.length ? r1(median(sDb)) : null,
    endingDropDb,
    centroidHz: cent.length ? Math.round(median(cent)) : null,
  };
}

/** 0〜100 に線形に写す（lo で 0、hi で 100） */
function lin(v: number, lo: number, hi: number): number {
  return Math.round(Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100)));
}

/** 範囲 [a, b] の中なら 100、外側は width ごとに 0 まで下がる */
function band(v: number, a: number, b: number, width: number): number {
  if (v >= a && v <= b) return 100;
  const d = v < a ? a - v : v - b;
  return Math.round(Math.max(0, 100 * (1 - d / width)));
}

/** 目安となる調音速度（モーラ／秒、間を除く） */
export const IDEAL_MORA_PER_SEC: [number, number] = [6.0, 7.5];

/**
 * 聞き取りやすさの総合点（0〜100）。音響的な指標の組み合わせによる目安で、
 * 聞き手による評価そのものではない。
 */
export function scoreIntelligibility(r: VoiceReport, endingDrops: number[]): { score: number; components: ScoreComponent[] } {
  const comps: ScoreComponent[] = [];
  if (r.transcript && r.transcript.n > 0) {
    comps.push({
      key: 'asr',
      label: '音声認識の一致率',
      score: lin(r.transcript.accuracy, 0.5, 0.98),
      weight: 30,
      value: `${(r.transcript.accuracy * 100).toFixed(1)}%`,
      hint: '原稿と文字起こしの読みの一致率。機械が聞き取れた割合で、人にとっての聞き取りやすさの代わりの指標です。',
    });
  }
  if (r.loudness.snrDb !== null) {
    comps.push({
      key: 'snr',
      label: '雑音との差（S/N 比）',
      score: lin(r.loudness.snrDb, 10, 35),
      weight: 15,
      value: `${r.loudness.snrDb.toFixed(1)} dB`,
      hint: '声と、話していないときの雑音の音量差。25dB 以上が目安です。',
    });
  }
  if (r.rate.articulationMoraPerSec !== null && !r.rate.scriptMismatch) {
    const [a, b] = IDEAL_MORA_PER_SEC;
    comps.push({
      key: 'rate',
      label: '話す速さ',
      score: band(r.rate.articulationMoraPerSec, a, b, 2.5),
      weight: 20,
      value: `${r.rate.articulationMoraPerSec.toFixed(2)} モーラ/秒`,
      hint: `間を除いた速さ${r.rate.basis === 'transcript' ? '（文字起こしのモーラ数から計算）' : ''}。${a}〜${b} モーラ/秒を聞き取りやすい目安としています。`,
    });
  }
  if (r.pitch.hnrDb !== null) {
    comps.push({
      key: 'hnr',
      label: '声の澄み具合（HNR）',
      score: lin(r.pitch.hnrDb, 5, 20),
      weight: 10,
      value: `${r.pitch.hnrDb.toFixed(1)} dB`,
      hint: '声の周期成分と雑音成分の比。かすれ・息もれが多いと低くなります。',
    });
  }
  if (r.loudness.speechDbfs !== null) {
    let s = lin(r.loudness.speechDbfs, -50, -30);
    if (r.loudness.clipRatio > 0.0005) s = Math.min(s, 40);
    comps.push({
      key: 'level',
      label: '録音の音量',
      score: s,
      weight: 10,
      value: `${r.loudness.speechDbfs.toFixed(1)} dBFS${r.loudness.clipRatio > 0.0005 ? '（音割れあり）' : ''}`,
      hint: 'マイクに入った声の大きさ。小さすぎる・音割れしている場合に下がります（マイクの感度にも左右されます）。',
    });
  }
  if (endingDrops.length) {
    const d = median(endingDrops);
    comps.push({
      key: 'ending',
      label: '語尾の音量',
      score: lin(-d, -12, -3),
      weight: 15,
      value: `平均 ${d >= 0 ? '−' : '+'}${Math.abs(d).toFixed(1)} dB`,
      hint: '文の最後の 4 分の 1 の音量が、文全体と比べてどれだけ下がるか。3dB 以内なら語尾まで聞き取りやすい目安です。',
    });
  }
  const w = comps.reduce((s, c) => s + c.weight, 0);
  const score = w > 0 ? Math.round(comps.reduce((s, c) => s + c.score * c.weight, 0) / w) : 0;
  return { score, components: comps };
}
