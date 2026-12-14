import { describe, expect, it } from 'vitest';
import { loudness, resample, yinFrame, hzToSt } from '../src/audio/dsp';
import { analyzeVoice, estimateEvents, type DisplayEvent, type DisplayUnit } from '../src/audio/analyzeVoice';
import { alignChars, compactAlign, normalizeForCompare } from '../src/audio/transcript';
import { decodeWav, encodeWav } from '../src/audio/wav';

function sine(freq: number, sec: number, sr: number, amp: number): Float32Array {
  const x = new Float32Array(Math.round(sec * sr));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return x;
}

/** 疑似乱数（再現性のため） */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32 - 0.5;
  };
}

/** 声の代わり：基本周波数 f0 の倍音（1/k で減衰）を持つ音を、音節ごとの山形の音量で並べる */
function voiced(f0: number, syllables: number, sylSec: number, gapSec: number, sr: number, amp: number): Float32Array {
  const per = sylSec + gapSec;
  const x = new Float32Array(Math.round(syllables * per * sr));
  let phase = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    const inSyl = t % per;
    phase += (2 * Math.PI * f0) / sr;
    if (inSyl >= sylSec) continue;
    const env = Math.sin((Math.PI * inSyl) / sylSec) ** 0.5;
    let v = 0;
    for (let k = 1; k <= 12; k++) v += Math.sin(k * phase) / k;
    x[i] = amp * env * v * 0.5;
  }
  return x;
}

function concat(parts: Float32Array[]): Float32Array {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function addNoise(x: Float32Array, amp: number, seed = 1): Float32Array {
  const r = rng(seed);
  return x.map((v) => v + amp * r());
}

describe('信号処理', () => {
  it('周波数変換で振幅と周波数が保たれる（48k → 16k、44.1k → 16k）', () => {
    for (const sr of [48000, 44100]) {
      const y = resample(sine(1000, 1, sr, 0.5), sr, 16000);
      expect(y.length).toBe(16000);
      let peak = 0;
      let crossings = 0;
      for (let i = 2000; i < 14000; i++) {
        peak = Math.max(peak, Math.abs(y[i]));
        if (y[i - 1] < 0 && y[i] >= 0) crossings++;
      }
      expect(peak).toBeGreaterThan(0.49);
      expect(peak).toBeLessThan(0.51);
      expect(crossings).toBeGreaterThanOrEqual(749);
      expect(crossings).toBeLessThanOrEqual(751);
    }
  });

  it('ラウドネス：1kHz・−20dBFS（ピーク）の正弦波は −23.0 LUFS（BS.1770）', () => {
    for (const sr of [48000, 44100, 16000]) {
      const r = loudness(sine(1000, 5, sr, 0.1), sr);
      expect(r.integrated).toBeGreaterThan(-23.1);
      expect(r.integrated).toBeLessThan(-22.9);
      expect(r.range).toBeLessThan(0.1);
    }
  });

  it('ラウドネス：無音は −∞、相対ゲートで静かな部分を除く', () => {
    expect(loudness(new Float32Array(48000 * 2), 48000).integrated).toBe(-Infinity);
    const r = loudness(concat([sine(1000, 3, 48000, 0.1), sine(1000, 3, 48000, 0.001)]), 48000);
    // 境界をまたぐブロックの分だけ −23.0 よりわずかに小さい（静かな部分の平均 −26 にはならない）
    expect(r.integrated).toBeGreaterThan(-23.6);
    expect(r.integrated).toBeLessThan(-22.9);
  });

  it('YIN：倍音を含む音の基本周波数を 0.5% 以内で推定する', () => {
    for (const f of [85, 120, 220, 330]) {
      const x = voiced(f, 1, 0.3, 0, 8000, 0.5);
      const p = yinFrame(x, 800, 240, 8000, 60, 500);
      expect(Math.abs(p.f0 - f) / f).toBeLessThan(0.005);
      expect(p.aperiodicity).toBeLessThan(0.1);
      expect(p.hnr).toBeGreaterThan(15);
    }
  });

  it('YIN：雑音は周期性が低い', () => {
    const r = rng(3);
    const x = new Float32Array(2000).map(() => r());
    expect(yinFrame(x, 0, 240, 8000, 60, 500).aperiodicity).toBeGreaterThan(0.3);
  });
});

describe('音声分析', () => {
  const sr = 48000;
  // 0.8 秒の無音 → 文 1（150Hz、10 音節）→ 0.7 秒の間 → 文 2（220Hz、8 音節）→ 1 秒の無音
  const s1 = voiced(150, 10, 0.13, 0.03, sr, 0.3);
  const s2 = voiced(220, 8, 0.13, 0.03, sr, 0.3);
  const audio = addNoise(concat([new Float32Array(0.8 * sr), s1, new Float32Array(0.7 * sr), s2, new Float32Array(1 * sr)]), 0.0006);
  const s1Start = 0.8;
  const s1End = s1Start + s1.length / sr;
  const s2Start = s1End + 0.7;
  const s2End = s2Start + s2.length / sr;
  // 表示：声より 0.2 秒早く、1 単位 = 2 音節（2 モーラ）
  const units: DisplayUnit[] = [];
  const events: DisplayEvent[] = [];
  for (let k = 0; k < 5; k++) {
    units.push({ head: k * 2, sentence: 0, morae: 2, chars: 2 });
    events.push({ t: s1Start - 0.2 + k * 0.32, char: k * 2 });
  }
  events.push({ t: s1End - 0.2, char: -1 });
  for (let k = 0; k < 4; k++) {
    units.push({ head: 20 + k * 2, sentence: 1, morae: 2, chars: 2 });
    events.push({ t: s2Start - 0.2 + k * 0.32, char: 20 + k * 2 });
  }
  events.push({ t: s2End - 0.2, char: -1 });

  it('高さ・間・速さ・文ごとの値を求める', async () => {
    const r = await analyzeVoice({
      samples: audio,
      sampleRate: sr,
      events,
      units,
      sentences: [
        { index: 0, text: '文1。' },
        { index: 1, text: '文2。' },
      ],
    });
    expect(r.durationSec).toBeCloseTo(audio.length / sr, 1);
    // 発話区間は 2 つ、間は 1 つ（約 0.7 秒）
    expect(r.segments.length).toBe(2);
    expect(r.pauses.length).toBe(1);
    expect(r.pauses[0][1] - r.pauses[0][0]).toBeGreaterThan(0.6);
    expect(r.pauses[0][1] - r.pauses[0][0]).toBeLessThan(0.85);
    // 反応の遅れ ≈ 0.2 秒
    expect(r.rate.onsetLagSec).toBeGreaterThan(0.15);
    expect(r.rate.onsetLagSec).toBeLessThan(0.3);
    // 発話時間 ≈ 1.6 + 1.28 秒、18 モーラ
    expect(r.rate.moraeRead).toBe(18);
    expect(r.rate.speechSec).toBeGreaterThan(2.6);
    expect(r.rate.speechSec).toBeLessThan(3.1);
    expect(r.rate.articulationMoraPerSec!).toBeGreaterThan(5.8);
    expect(r.rate.articulationMoraPerSec!).toBeLessThan(6.9);
    // 音節核 ≈ 18 個
    expect(r.rate.nucleiPerSec! * r.rate.speechSec).toBeGreaterThan(15);
    expect(r.rate.nucleiPerSec! * r.rate.speechSec).toBeLessThan(21);
    // 文ごとの高さ
    expect(r.sentences.length).toBe(2);
    expect(Math.abs(r.sentences[0].f0MedianHz! - 150)).toBeLessThan(1.5);
    expect(Math.abs(r.sentences[1].f0MedianHz! - 220)).toBeLessThan(2);
    expect(r.sentences[0].moraPerSec).not.toBeNull();
    // 全体の抑揚の幅 ≈ 150Hz と 220Hz の差（6.6 半音）
    expect(r.pitch.rangeSt!).toBeGreaterThan(5.5);
    expect(r.pitch.rangeSt!).toBeLessThan(7.5);
    expect(r.pitch.voicedRatio).toBeGreaterThan(0.6);
    // 明るさ・音量・雑音
    expect(r.brightness.centroidHz!).toBeGreaterThan(150);
    expect(r.loudness.integratedLufs!).toBeLessThan(-5);
    expect(r.loudness.snrDb!).toBeGreaterThan(30);
    expect(r.loudness.clipRatio).toBe(0);
    // フレームの記録
    expect(r.frames.db.length).toBeGreaterThan(400);
    expect(r.frames.f0.length).toBe(r.frames.db.length);
    expect(r.intelligibility.score).toBeGreaterThan(0);
    expect(r.intelligibility.score).toBeLessThanOrEqual(100);
  });

  it('文字起こしの一致率を聞き取りやすさに含める', async () => {
    const align = alignChars(normalizeForCompare('わたしはけんきゅう'), normalizeForCompare('わたしはけんきゅう'));
    const r = await analyzeVoice({ samples: audio, sampleRate: sr, events, units, sentences: [], align });
    expect(r.transcript?.accuracy).toBe(1);
    expect(r.intelligibility.components.some((c) => c.key === 'asr' && c.score === 100)).toBe(true);
  });

  it('読み込んだ録音（表示の記録なし）では、文の区間を発話区間とモーラ数から推定する', async () => {
    const r = await analyzeVoice({
      samples: audio,
      sampleRate: sr,
      events: [],
      units,
      sentences: [
        { index: 0, text: '文1。' },
        { index: 1, text: '文2。' },
      ],
      estimateTimeline: true,
    });
    expect(r.timeline).toBe('estimated');
    expect(r.rate.onsetLagSec).toBeNull();
    expect(r.rate.moraeRead).toBe(18);
    expect(r.sentences.length).toBe(2);
    // 文の境目は間（s1End〜s2Start）に合わせる
    expect(Math.abs(r.sentences[0].end - s1End)).toBeLessThan(0.1);
    expect(Math.abs(r.sentences[1].start - s2Start)).toBeLessThan(0.1);
    expect(Math.abs(r.sentences[0].f0MedianHz! - 150)).toBeLessThan(1.5);
    expect(Math.abs(r.sentences[1].f0MedianHz! - 220)).toBeLessThan(2);
    expect(r.estimatedEvents!.length).toBeGreaterThan(9);
  });

  it('原稿と対応付けない場合は文ごとの記録を作らない', async () => {
    const r = await analyzeVoice({ samples: audio, sampleRate: sr, events: [], units: [], sentences: [] });
    expect(r.timeline).toBe('none');
    expect(r.sentences.length).toBe(0);
    expect(r.rate.articulationMoraPerSec).toBeNull();
    expect(r.rate.nucleiPerSec).not.toBeNull();
  });

  it('音割れを検出する', async () => {
    const loud = sine(200, 2, 16000, 1.2).map((v) => Math.max(-1, Math.min(1, v)));
    const r = await analyzeVoice({ samples: loud, sampleRate: 16000, events: [], units: [], sentences: [] });
    expect(r.loudness.clipRatio).toBeGreaterThan(0.1);
  });
});

describe('区間の推定', () => {
  it('モーラ数の比で割り当て、文の境目を近くの間に合わせる', () => {
    const units: DisplayUnit[] = [
      { head: 0, sentence: 0, morae: 4, chars: 2 },
      { head: 2, sentence: 0, morae: 4, chars: 2 },
      { head: 4, sentence: 1, morae: 2, chars: 1 },
      { head: 5, sentence: 1, morae: 6, chars: 3 },
    ];
    // 発話 0〜2 秒・（間）・2.8〜4.6 秒：モーラ比では境目は 1.9 秒付近だが、間（2〜2.8 秒）に合わせる
    const ev = estimateEvents(units, [
      [0, 2],
      [2.8, 4.6],
    ]);
    expect(ev.map((e) => e.char)).toEqual([0, 2, -1, 4, 5, -1]);
    expect(ev[5].t).toBeCloseTo(4.6, 5);
    expect(ev[1].t).toBeCloseTo(1, 1);
    expect(ev[2].t).toBeCloseTo(2, 5);
    expect(ev[3].t).toBeCloseTo(2.8, 5);
    expect(ev[4].t).toBeCloseTo(2.8 + 1.8 * (2 / 8), 2);
    expect(estimateEvents(units, [])).toEqual([]);
  });
});

describe('文字起こしの照合', () => {
  it('正規化：カタカナ・全角英数・句読点', () => {
    expect(normalizeForCompare('ケンキュウ、ＬＣ-ＭＳ。')).toEqual([...'けんきゅうlcms']);
  });

  it('置換・脱落・挿入を数える', () => {
    const r = alignChars([...'わたしは'], [...'わたくしわ']);
    // わ た し は / わ た く し わ → 挿入 1（く）+ 置換 1（は→わ）
    expect(r.sub + r.del + r.ins).toBe(2);
    expect(r.cer).toBeCloseTo(0.5);
    const c = compactAlign(r.items);
    expect(c.map((x) => x.op).join(',')).toBe('eq,ins,eq,sub');
    expect(alignChars([...'あいう'], []).del).toBe(3);
    expect(alignChars([], []).accuracy).toBe(1);
  });
});

describe('WAV', () => {
  it('書き出して読み込むと元に戻る', () => {
    const x = sine(440, 0.1, 24000, 0.8);
    const { samples, sampleRate } = decodeWav(encodeWav(x, 24000));
    expect(sampleRate).toBe(24000);
    expect(samples.length).toBe(x.length);
    for (let i = 0; i < x.length; i += 97) expect(Math.abs(samples[i] - x[i])).toBeLessThan(1e-4);
  });

  it('半音の換算', () => {
    expect(hzToSt(200)).toBeCloseTo(12);
  });
});
