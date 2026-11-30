import { beforeAll, describe, expect, it } from 'vitest';
import { analyzeText, type ReadingDictionary } from '../src/core/analyze';
import { DEFAULT_TIMING } from '../src/core/defaults';
import { computeTiming, segmentAt, type TimingInput } from '../src/core/timing';
import type { Overrides, TimingSettings } from '../src/core/types';
import { loadDict } from './helpers';

let dict: ReadingDictionary;
beforeAll(async () => {
  dict = await loadDict();
});

function run(text: string, opts: Partial<TimingInput> & { s?: Partial<TimingSettings> } = {}) {
  return computeTiming({
    infos: analyzeText(text, dict),
    overrides: opts.overrides ?? {},
    settings: { ...DEFAULT_TIMING, ...(opts.s ?? {}) },
    mode: opts.mode ?? 'target',
    targetMs: opts.targetMs ?? 10_000,
    baseMsPerMora: opts.baseMsPerMora ?? 150,
  });
}

describe('表示時間の計算', () => {
  it('1モーラ150msの例（速度固定）', () => {
    const r = run('私は有機合成研究力', { mode: 'speed', baseMsPerMora: 150 });
    const d = r.chars.map((c) => Math.round(c.duration));
    expect(d).toEqual([450, 150, 300, 150, 300, 300, 300, 300, 300]);
    expect(r.totalMs).toBeCloseTo(2550, 6);
  });

  it('目標時間固定では合計が目標時間に一致し、モーラ数に比例する', () => {
    const r = run('私は研究に取り組む。\n大学院で培った力を活かします！', { targetMs: 9000 });
    expect(r.totalMs).toBeCloseTo(9000, 6);
    const watashi = r.chars[0];
    const ha = r.chars[1];
    expect(watashi.duration / ha.duration).toBeCloseTo(3, 6);
    expect(r.msPerMora).toBeCloseTo((9000 - r.pauseTotal) / r.autoWeight, 6);
  });

  it('漢字とひらがなで表示時間が変わる', () => {
    const r = run('私はき', { mode: 'speed', baseMsPerMora: 100 });
    expect(r.chars.map((c) => Math.round(c.duration))).toEqual([300, 100, 100]);
  });

  it('句点＋改行のように連続する停止は重複させない', () => {
    const r = run('あ。\nい', { mode: 'speed', baseMsPerMora: 100 });
    expect(r.pauseTotal).toBe(500);
    const p = run('あ\n\nい', { mode: 'speed', baseMsPerMora: 100 });
    expect(p.pauseTotal).toBe(800);
    const c = run('あ、い？う', { mode: 'speed', baseMsPerMora: 100 });
    expect(c.pauseTotal).toBe(700);
  });

  it('停止中は文字を表示しないセグメントになる', () => {
    const r = run('あ。い', { mode: 'speed', baseMsPerMora: 100 });
    expect(r.segments).toEqual([
      { start: 0, end: 100, char: 0 },
      { start: 100, end: 600, char: -1 },
      { start: 600, end: 700, char: 2 },
    ]);
    expect(segmentAt(r.segments, 50)).toBe(0);
    expect(segmentAt(r.segments, 300)).toBe(1);
    expect(segmentAt(r.segments, 650)).toBe(2);
    expect(segmentAt(r.segments, 700)).toBe(-1);
  });

  it('先頭・末尾の停止は原稿時間に含めない', () => {
    const r = run('\n「あい」。\n', { mode: 'speed', baseMsPerMora: 100 });
    expect(r.totalMs).toBe(200);
  });

  it('個別の表示時間を固定すると、目標時間を維持して他の文字が調整される', () => {
    const base = run('あいうえお', { targetMs: 1000 });
    expect(base.chars[0].duration).toBeCloseTo(200, 6);
    const ov: Overrides = { 0: { durationMs: 600 } };
    const r = run('あいうえお', { targetMs: 1000, overrides: ov });
    expect(r.chars[0].duration).toBe(600);
    expect(r.chars[0].auto).toBe(false);
    expect(r.chars.slice(1).map((c) => c.duration)).toEqual([100, 100, 100, 100]);
    expect(r.totalMs).toBeCloseTo(1000, 6);
  });

  it('速度固定では他の文字の速度は変わらず、全体時間が再計算される', () => {
    const ov: Overrides = { 0: { durationMs: 600 } };
    const r = run('あいうえお', { mode: 'speed', baseMsPerMora: 200, overrides: ov });
    expect(r.chars.slice(1).map((c) => c.duration)).toEqual([200, 200, 200, 200]);
    expect(r.totalMs).toBe(1400);
  });

  it('個別速度補正係数は分母にも反映され、目標時間と一致する', () => {
    const r = run('あいうえお', { targetMs: 1200, overrides: { 2: { speed: 2 } } });
    expect(r.chars[2].duration).toBeCloseTo(400, 6);
    expect(r.chars[0].duration).toBeCloseTo(200, 6);
    expect(r.totalMs).toBeCloseTo(1200, 6);
  });

  it('息継ぎを任意の位置に追加でき、目標時間固定では他が詰まる', () => {
    const r = run('あいうえお', { targetMs: 1600, overrides: { 1: { breath: true } } });
    expect(r.chars[1].pauseAfter).toBe(600);
    expect(r.chars[0].duration).toBeCloseTo(200, 6);
    expect(r.totalMs).toBeCloseTo(1600, 6);
    // 読点の直後の息継ぎは長いほうを採用
    const c = run('あ、い', { mode: 'speed', overrides: { 1: { breath: true, breathMs: 700 } } });
    expect(c.pauseTotal).toBe(700);
  });

  it('文字表示後の停止時間は追加で加算される', () => {
    const r = run('あ。い', { mode: 'speed', baseMsPerMora: 100, overrides: { 0: { pauseAfterMs: 300 } } });
    expect(r.pauseTotal).toBe(800);
  });

  it('句読点の停止時間は個別に変更できる', () => {
    const r = run('あ、い', { mode: 'speed', baseMsPerMora: 100, overrides: { 1: { pauseAfterMs: 50 } } });
    expect(r.pauseTotal).toBe(50);
  });

  it('読み仮名の変更でモーラ数と表示時間が再計算される', () => {
    const r = run('力', { mode: 'speed', baseMsPerMora: 100, overrides: { 0: { reading: 'りょく' } } });
    expect(r.chars[0].morae).toBe(2);
    expect(r.chars[0].duration).toBe(200);
    const m = run('力', { mode: 'speed', baseMsPerMora: 100, overrides: { 0: { morae: 4 } } });
    expect(m.chars[0].duration).toBe(400);
  });

  it('文字種ごとの発音時間補正', () => {
    const r = run('私はき', { mode: 'speed', baseMsPerMora: 100, s: { kanjiFactor: 1.5 } });
    expect(r.chars.map((c) => Math.round(c.duration))).toEqual([450, 100, 100]);
  });

  it('手動設定と停止時間だけで目標を超えると警告する', () => {
    const r = run('あ。い。う', { targetMs: 1500, overrides: { 0: { durationMs: 800 } } });
    expect(r.warnings.length).toBe(1);
    expect(r.warnings[0]).toContain('目標時間');
  });

  it('文字数・読み仮名換算文字数・モーラ数', () => {
    const r = run('私は研究。\nAI');
    expect(r.charCount).toBe(7);
    expect(r.kanaCount).toBe([...'わたしわけんきゅうえーあい'].length);
    expect(r.moraTotal).toBe(3 + 1 + 2 + 2 + 2 + 2);
  });
});
