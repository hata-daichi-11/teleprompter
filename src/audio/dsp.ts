// 音声の信号処理（ブラウザ・Node 共通の純粋関数）。
// すべて Float32Array（-1〜1）のモノラル PCM を対象にする。

/** 周波数変換（窓付き sinc 補間。整数比・非整数比のどちらにも対応） */
export function resample(x: Float32Array, srIn: number, srOut: number): Float32Array {
  if (srIn === srOut) return x.slice();
  const ratio = srOut / srIn;
  const nOut = Math.floor(x.length * ratio);
  const out = new Float32Array(nOut);
  // 遮断周波数（入力のナイキストに対する比）。ダウンサンプリング時は出力のナイキストの 95%
  const fc = Math.min(1, ratio) * 0.95;
  const zeros = 12; // 片側の零交差数
  const half = zeros / fc; // 片側の幅（入力サンプル単位）
  // カーネルを細かい表にしておき、線形補間で引く（sin の呼び出しを避ける）
  const RES = 256;
  const tableLen = Math.ceil(half * RES) + 2;
  const table = new Float32Array(tableLen);
  for (let i = 0; i < tableLen; i++) {
    const u = i / RES;
    if (u >= half) {
      table[i] = 0;
      continue;
    }
    const a = Math.PI * fc * u;
    const sinc = u === 0 ? 1 : Math.sin(a) / a;
    const w = 0.42 + 0.5 * Math.cos((Math.PI * u) / half) + 0.08 * Math.cos((2 * Math.PI * u) / half); // Blackman
    table[i] = fc * sinc * w;
  }
  const n = x.length;
  for (let j = 0; j < nOut; j++) {
    const t = j / ratio;
    const k0 = Math.max(0, Math.ceil(t - half));
    const k1 = Math.min(n - 1, Math.floor(t + half));
    let acc = 0;
    for (let k = k0; k <= k1; k++) {
      const u = Math.abs(t - k) * RES;
      const iu = u | 0;
      const f = u - iu;
      acc += x[k] * (table[iu] + (table[iu + 1] - table[iu]) * f);
    }
    out[j] = acc;
  }
  return out;
}

/** 2 次 IIR フィルタ（直接形 II 転置） */
export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export function applyBiquad(x: Float32Array, f: Biquad): Float32Array {
  const y = new Float32Array(x.length);
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const o = f.b0 * v + z1;
    z1 = f.b1 * v - f.a1 * o + z2;
    z2 = f.b2 * v - f.a2 * o;
    y[i] = o;
  }
  return y;
}

/**
 * ITU-R BS.1770 の K 特性（高域シェルフ + 高域通過）。任意のサンプリング周波数で
 * 規格の 48kHz 係数と同じ特性になるよう、アナログ原型から双一次変換で設計する（libebur128 と同じ方法）。
 */
export function kWeightingFilters(sr: number): [Biquad, Biquad] {
  // 高域シェルフ
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  // 高域通過
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / sr);
  a0 = 1 + K / Q + K * K;
  const hp: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  return [shelf, hp];
}

export interface LoudnessResult {
  /** 統合ラウドネス（LUFS）。無音なら -Infinity */
  integrated: number;
  /** ラウドネスレンジ（LU, EBU Tech 3342） */
  range: number;
  /** モーメンタリーラウドネス（400ms 窓、100ms ごと。LUFS） */
  momentary: number[];
  /** ショートタームラウドネス（3s 窓、100ms ごと。LUFS） */
  shortTerm: number[];
}

const LUFS_OFFSET = -0.691;

/** ITU-R BS.1770-4 / EBU R128 のラウドネス（モノラル） */
export function loudness(x: Float32Array, sr: number): LoudnessResult {
  const [f1, f2] = kWeightingFilters(sr);
  const y = applyBiquad(applyBiquad(x, f1), f2);
  // 二乗の累積和（倍精度）で任意の区間の平均二乗を O(1) で求める
  const cum = new Float64Array(y.length + 1);
  for (let i = 0; i < y.length; i++) cum[i + 1] = cum[i] + y[i] * y[i];
  const ms = (a: number, b: number) => (b > a ? (cum[b] - cum[a]) / (b - a) : 0);
  const toL = (m: number) => (m > 0 ? LUFS_OFFSET + 10 * Math.log10(m) : -Infinity);
  const step = Math.round(sr * 0.1);
  const blockLen = Math.round(sr * 0.4);
  const stLen = Math.round(sr * 3);

  const blocks: number[] = [];
  const momentary: number[] = [];
  for (let s = 0; s + blockLen <= y.length; s += step) {
    const m = ms(s, s + blockLen);
    blocks.push(m);
    momentary.push(toL(m));
  }
  // 統合ラウドネス（絶対ゲート -70 LUFS、相対ゲート -10 LU）
  const abs = blocks.filter((m) => toL(m) > -70);
  let integrated = -Infinity;
  if (abs.length) {
    const rel = toL(mean(abs)) - 10;
    const gated = abs.filter((m) => toL(m) > rel);
    if (gated.length) integrated = toL(mean(gated));
  }
  // ラウドネスレンジ（3s 窓、絶対ゲート -70、相対ゲート -20 LU、10〜95 パーセンタイル）
  const shortTerm: number[] = [];
  const stBlocks: number[] = [];
  for (let s = 0; s + stLen <= y.length; s += step) {
    const m = ms(s, s + stLen);
    stBlocks.push(m);
    shortTerm.push(toL(m));
  }
  let range = 0;
  const stAbs = stBlocks.filter((m) => toL(m) > -70);
  if (stAbs.length) {
    const rel = toL(mean(stAbs)) - 20;
    const vals = stAbs.map(toL).filter((l) => l > rel);
    if (vals.length) range = percentile(vals, 95) - percentile(vals, 10);
  }
  return { integrated, range, momentary, shortTerm };
}

/** 実数 FFT 用の基数 2 複素 FFT（その場で計算） */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

export interface PitchFrame {
  /** 基本周波数（Hz）。無声なら 0 */
  f0: number;
  /** YIN の累積平均正規化差分の最小値（小さいほど周期的） */
  aperiodicity: number;
  /** 調波対雑音比（dB, Boersma 1993 の自己相関法） */
  hnr: number;
}

/**
 * YIN（de Cheveigné & Kawahara 2002）による基本周波数推定。
 * frame は start から win + maxLag サンプル以上あること。
 */
export function yinFrame(x: Float32Array, start: number, win: number, sr: number, minF0: number, maxF0: number, threshold = 0.12): PitchFrame {
  const minLag = Math.max(2, Math.floor(sr / maxF0));
  const maxLag = Math.min(Math.ceil(sr / minF0), x.length - start - win - 1);
  if (maxLag <= minLag + 2) return { f0: 0, aperiodicity: 1, hnr: -Infinity };
  const d = new Float64Array(maxLag + 2);
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    let s = 0;
    for (let j = 0; j < win; j++) {
      const v = x[start + j] - x[start + j + tau];
      s += v * v;
    }
    d[tau] = s;
  }
  // 累積平均正規化
  const cmnd = new Float64Array(maxLag + 2);
  cmnd[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    run += d[tau];
    cmnd[tau] = run > 0 ? (d[tau] * tau) / run : 1;
  }
  let best = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmnd[tau] < threshold) {
      while (tau + 1 <= maxLag && cmnd[tau + 1] < cmnd[tau]) tau++;
      best = tau;
      break;
    }
  }
  if (best < 0) {
    // 閾値を下回らなければ最小値を使う（有声かどうかは aperiodicity で判断する）
    let m = Infinity;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmnd[tau] < m) {
        m = cmnd[tau];
        best = tau;
      }
    }
  }
  // 放物線補間でサブサンプル精度にする
  let refined = best;
  if (best > 1 && best < maxLag + 1) {
    const a = cmnd[best - 1];
    const b = cmnd[best];
    const c = cmnd[best + 1];
    const den = a - 2 * b + c;
    if (den > 0) refined = best + (0.5 * (a - c)) / den;
  }
  // 検出した周期での正規化自己相関から HNR
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let j = 0; j < win; j++) {
    const p = x[start + j];
    const q = x[start + j + best];
    xy += p * q;
    xx += p * p;
    yy += q * q;
  }
  const r = xx > 0 && yy > 0 ? Math.min(0.999999, Math.max(1e-6, xy / Math.sqrt(xx * yy))) : 1e-6;
  return { f0: sr / refined, aperiodicity: cmnd[best], hnr: 10 * Math.log10(r / (1 - r)) };
}

export function mean(a: ArrayLike<number>): number {
  if (!a.length) return NaN;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s / a.length;
}

export function stdev(a: ArrayLike<number>): number {
  if (a.length < 2) return 0;
  const m = mean(a);
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2;
  return Math.sqrt(s / (a.length - 1));
}

/** 線形補間のパーセンタイル（p は 0〜100） */
export function percentile(a: ArrayLike<number>, p: number): number {
  if (!a.length) return NaN;
  const s = Array.from(a).sort((x, y) => x - y);
  const pos = ((s.length - 1) * p) / 100;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export function median(a: ArrayLike<number>): number {
  return percentile(a, 50);
}

/** Hz → 半音（基準 100Hz） */
export function hzToSt(hz: number): number {
  return 12 * Math.log2(hz / 100);
}

export function dbfs(rms: number): number {
  return rms > 1e-10 ? 20 * Math.log10(rms) : -200;
}
