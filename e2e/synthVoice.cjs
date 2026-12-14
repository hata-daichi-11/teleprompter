// e2e 用の合成音声（声の代わりに使う WAV を作る）
const fs = require('fs');

/**
 * 声の代わりの音：基本周波数 F0 Hz の倍音を音節ごとの山形の音量で並べ、文の間に無音を入れる。
 * Chromium は疑似マイクの WAV を繰り返し流すので、繰り返しても自然な長さ（約 12 秒）にする。
 */
const F0 = 180;
function makeWav(file) {
  const sr = 48000;
  const parts = [];
  const silence = (sec) => parts.push(new Float32Array(Math.round(sec * sr)));
  const syllables = (n, f0) => {
    const syl = 0.12;
    const gap = 0.025;
    const per = syl + gap;
    const x = new Float32Array(Math.round(n * per * sr));
    let ph = 0;
    for (let i = 0; i < x.length; i++) {
      const t = (i / sr) % per;
      // 文の中でゆるやかに高さを変える（抑揚）
      const f = f0 * (1 + 0.08 * Math.sin((2 * Math.PI * i) / x.length));
      ph += (2 * Math.PI * f) / sr;
      if (t >= syl) continue;
      const env = Math.sqrt(Math.sin((Math.PI * t) / syl));
      let v = 0;
      for (let k = 1; k <= 15; k++) v += Math.sin(k * ph) / k;
      x[i] = 0.18 * env * v;
    }
    parts.push(x);
  };
  silence(1.5);
  for (let s = 0; s < 4; s++) {
    syllables(14, F0);
    silence(0.6);
  }
  silence(1.5);
  const n = parts.reduce((a, p) => a + p.length, 0);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  let o = 44;
  let seed = 7;
  for (const p of parts) {
    for (let i = 0; i < p.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const v = Math.max(-1, Math.min(1, p[i] + 0.0008 * (seed / 2 ** 32 - 0.5)));
      buf.writeInt16LE(Math.round(v * 32767), o);
      o += 2;
    }
  }
  fs.writeFileSync(file, buf);
}

module.exports = { F0, makeWav };
