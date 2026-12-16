import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { analyzeText, simpleDictionary } from '../src/core/analyze';
import { DEFAULT_TIMING } from '../src/core/defaults';
import { computeTiming } from '../src/core/timing';
import { buildTake } from '../src/audio/takeBuilder';
import { parseTranscriptFile } from '../src/audio/transcript';
import { framesCsv, segmentsCsv, sentencesCsv, takeReportText, takesSummaryCsv, textBundle, transcriptText } from '../src/audio/reportText';
import type { RawTake } from '../src/audio/session';

/** 倍音を含む音節を並べた、声の代わりの音 */
function voiced(f0: number, syllables: number, sr: number): Float32Array {
  const syl = 0.12;
  const per = 0.15;
  const x = new Float32Array(Math.round(syllables * per * sr));
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = (i / sr) % per;
    ph += (2 * Math.PI * f0) / sr;
    if (t >= syl) continue;
    let v = 0;
    for (let k = 1; k <= 10; k++) v += Math.sin(k * ph) / k;
    x[i] = 0.15 * Math.sqrt(Math.sin((Math.PI * t) / syl)) * v;
  }
  return x;
}

function concat(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const sr = 24000;
const text = 'あいうえおかきくけこ。さしすせそたちつ。';
const infos = analyzeText(text, simpleDictionary);
const timing = computeTiming({ infos, overrides: {}, settings: DEFAULT_TIMING, mode: 'target', targetMs: 6000, baseMsPerMora: 150 });
const samples = concat([new Float32Array(sr * 0.6), voiced(150, 10, sr), new Float32Array(sr * 0.8), voiced(210, 8, sr), new Float32Array(sr * 0.6)]).map(
  (v, i) => v + 0.0005 * Math.sin(i * 12.9898),
);

function raw(transcript: RawTake['transcript'] = []): RawTake {
  return { startedAt: Date.UTC(2026, 11, 14, 3, 0, 0), samples, sampleRate: sr, events: [], info: { sampleRate: sr, method: 'file', deviceLabel: 'test.wav' }, transcribeMode: 'off', transcript, transcriptError: null, rate: 1 };
}

const ctx = { scriptId: 's1', scriptTitle: 'テスト原稿', text, infos, timing, maxChars: 1 };
const deps = { analyze: async (t: string) => analyzeText(t, simpleDictionary) };

describe('録音ファイルの分析', () => {
  it('原稿と照合し、文の区間を推定する。読み込んだ文字起こしを照合する', async () => {
    const { take, wav } = await buildTake(raw([{ t: 0, text: 'あいうえおかきくけこ さしすせそたちつ', confidence: null }]), ctx, deps, {
      saveAudio: false,
      source: { kind: 'file', name: 'test.wav', size: 1000 },
    });
    expect(wav).toBeNull();
    expect(take.source).toEqual({ kind: 'file', name: 'test.wav', size: 1000 });
    expect(take.report.timeline).toBe('estimated');
    expect(take.report.sentences.length).toBe(2);
    expect(Math.abs(take.report.sentences[0].f0MedianHz! - 150)).toBeLessThan(2);
    expect(Math.abs(take.report.sentences[1].f0MedianHz! - 210)).toBeLessThan(3);
    expect(take.report.rate.moraeRead).toBe(18);
    expect(take.transcript?.mode).toBe('file');
    expect(take.report.transcript?.accuracy).toBe(1);
    expect(take.report.intelligibility.components.some((c) => c.key === 'asr')).toBe(true);
  });

  it('照合しない場合は声の分析だけをする', async () => {
    const { take, wav } = await buildTake(raw(), ctx, deps, { saveAudio: true, useScript: false, source: { kind: 'file', name: 'x.mp3', size: 1 } });
    expect(wav).not.toBeNull();
    expect(take.report.timeline).toBe('none');
    expect(take.report.sentences).toEqual([]);
    expect(take.scriptText).toBe('');
    expect(take.transcript).toBeNull();
    expect(take.report.pitch.medianHz).not.toBeNull();
  });
});

describe('文字データでの書き出し', () => {
  it('テキストのレポート・CSV・ZIP 一式（音声なし）', async () => {
    const { take } = await buildTake(raw([{ t: 3.2, text: 'あいうえおかきくけこ', confidence: 0.9 }]), ctx, deps, {
      saveAudio: false,
      source: { kind: 'file', name: 'test.wav', size: 1000 },
    });
    const rep = takeReportText(take);
    for (const k of ['聞き取りやすさ（総合）', '声のトーン', '明るさ', '大きさ', '速さ・間', '文ごとの記録', '文字起こし', '原稿（録音時）', 'テスト原稿', 'test.wav']) {
      expect(rep).toContain(k);
    }
    expect(rep).toMatch(/声の高さ（中央値）：\d+\.\d Hz/);
    expect(rep).toContain('「さしすせそたちつ」が認識されなかった');

    const s = sentencesCsv(take.report);
    expect(s.startsWith('﻿index,text,')).toBe(true);
    expect(s.trim().split('\n').length).toBe(3);
    const f = framesCsv(take.report);
    expect(f.trim().split('\n').length).toBe(take.report.frames.db.length + 1);
    expect(segmentsCsv(take.report)).toContain('pause,');
    expect(transcriptText(take)).toContain('[3.20s] (信頼度 0.9) あいうえおかきくけこ');
    const sum = takesSummaryCsv([take, take]);
    expect(sum.trim().split('\n').length).toBe(3);
    expect(sum).toContain('file:test.wav');

    const files = unzipSync(textBundle(take));
    expect(Object.keys(files).sort()).toEqual(['analysis.json', 'frames.csv', 'report.txt', 'segments.csv', 'sentences.csv', 'transcript.txt']);
    expect(Object.keys(files).some((n) => /\.(wav|mp3|m4a)$/.test(n))).toBe(false);
    expect(strFromU8(files['report.txt'])).toBe(rep);
    expect(JSON.parse(strFromU8(files['analysis.json'])).report.frames.f0.length).toBe(take.report.frames.f0.length);
  });
});

describe('文字起こしファイルの読み込み', () => {
  it('プレーンテキスト', () => {
    const p = parseTranscriptFile('﻿私は研究に\r\n取り組んできました。\n');
    expect(p.text).toBe('私は研究に\n取り組んできました。');
    expect(p.segments.length).toBe(1);
  });

  it('SRT', () => {
    const p = parseTranscriptFile('1\n00:00:01,000 --> 00:00:03,500\n私は<i>研究に</i>\n\n2\n00:00:03,600 --> 00:00:06,250\n取り組んできました。\n');
    expect(p.segments).toEqual([
      { t: 3.5, text: '私は研究に', confidence: null },
      { t: 6.25, text: '取り組んできました。', confidence: null },
    ]);
  });

  it('WebVTT（見出し・NOTE を除く）', () => {
    const p = parseTranscriptFile('WEBVTT\n\nNOTE メモ\n\n00:01.000 --> 00:02.500\n<v 話者>こんにちは\n\n00:02.500 --> 01:02.000 align:start\nよろしく\nお願いします\n');
    expect(p.segments.map((s) => s.text)).toEqual(['こんにちは', 'よろしくお願いします']);
    expect(p.segments[1].t).toBe(62);
  });
});

describe('読み込むファイルの大きさ', () => {
  it('上限を超えると理由と対処を返す', async () => {
    const { fileSizeProblem, MAX_IMPORT_MB } = await import('../src/audio/importAudio');
    expect(fileSizeProblem(10 * 1024 * 1024)).toBeNull();
    const msg = fileSizeProblem((MAX_IMPORT_MB + 1) * 1024 * 1024);
    expect(msg).toContain('大きすぎます');
    expect(msg).toContain('音声だけ');
  });
});

describe('原稿どおりに読まずに話した録音', () => {
  // 原稿は「おは」の 2 文字だけ。再生中は最初の文字を表示したまま、別の内容を 3 回話す
  const text2 = 'おは';
  const infos2 = analyzeText(text2, simpleDictionary);
  const timing2 = computeTiming({ infos: infos2, overrides: {}, settings: DEFAULT_TIMING, mode: 'target', targetMs: 300000, baseMsPerMora: 150 });
  const ctx2 = { scriptId: 's2', scriptTitle: '短い原稿', text: text2, infos: infos2, timing: timing2, maxChars: 1 };
  const rep = 4.7;
  const samples3 = concat([samples, samples, samples]);
  const live = (transcript: RawTake['transcript'], mode: RawTake['transcribeMode']): RawTake => ({
    ...raw(transcript),
    samples: samples3,
    events: [{ t: 0.3, char: 0 }],
    info: { sampleRate: sr, method: 'worklet', deviceLabel: 'AirPods' },
    transcribeMode: mode,
  });

  it('文字起こしが原稿と大きく違えば、自由に話した録音として文字起こしから速さを求める', async () => {
    const segs = [0, 1, 2].flatMap((k) => [
      { t: k * rep + 2.3, text: 'あいうえおかきくけこ', confidence: null },
      { t: k * rep + 4.2, text: 'さしすせそたちつ', confidence: null },
    ]);
    const { take } = await buildTake(live(segs, 'local'), ctx2, deps, { saveAudio: false });
    const r = take.report;
    expect(r.rate.basis).toBe('transcript');
    expect(r.rate.moraeRead).toBe(54);
    // 18 モーラ／約 2.7 秒の発話 → 6〜8 モーラ/秒
    expect(r.rate.articulationMoraPerSec!).toBeGreaterThan(5.5);
    expect(r.rate.articulationMoraPerSec!).toBeLessThan(8.5);
    expect(r.rate.onsetLagSec).toBeNull();
    expect(r.transcript).toBeNull();
    expect(r.intelligibility.components.some((c) => c.key === 'asr')).toBe(false);
    expect(r.intelligibility.components.find((c) => c.key === 'rate')?.score).toBeGreaterThan(50);
    // 発話ごとの記録（文字起こしの区切りごと）
    expect(r.sentences.length).toBe(6);
    expect(Math.abs(r.sentences[0].f0MedianHz! - 150)).toBeLessThan(3);
    expect(Math.abs(r.sentences[1].f0MedianHz! - 210)).toBeLessThan(4);
    const report = takeReportText(take);
    expect(report).toContain('自由に話した録音として分析');
    expect(report).toContain('発話ごとの記録');
    expect(report).not.toContain('原稿との一致率（読み仮名で照合）');
    expect(report).toContain('Bluetooth のマイク');
  });

  it('文字起こしがなくても、原稿に比べて話す量が明らかに多ければ速さを点数から除く', async () => {
    const { take } = await buildTake(live([], 'off'), ctx2, deps, { saveAudio: false });
    const r = take.report;
    expect(r.rate.basis).toBe('script');
    expect(r.rate.scriptMismatch).toBe(true);
    expect(r.intelligibility.components.some((c) => c.key === 'rate')).toBe(false);
    expect(takeReportText(take)).toContain('原稿どおりに読んでいないとみなし');
  });

  it('原稿どおりに読んだ録音は、これまでどおり原稿から速さを求める', async () => {
    const { take } = await buildTake(raw([{ t: 0, text: 'あいうえおかきくけこ さしすせそたちつ', confidence: null }]), ctx, deps, {
      saveAudio: false,
      source: { kind: 'file', name: 'test.wav', size: 1000 },
    });
    expect(take.report.rate.basis).toBe('script');
    expect(take.report.rate.scriptMismatch).toBeUndefined();
  });
});
