// 録音ファイル（音声・動画）の読み込み
import { decodeWav } from './wav';
import { resample } from './dsp';
import { isMobile } from '../platform';

/** 読み込んだ音声を分析・保存するサンプリング周波数（分析に使う 8kHz までの成分を十分に含む） */
export const IMPORT_SR = 24000;
/** 読み込める長さの上限（分） */
export const MAX_IMPORT_MIN = 20;
/** 読み込めるファイルの大きさの上限（MB）。ファイル全体をメモリに読み込むため、スマートフォンでは小さくする */
export const MAX_IMPORT_MB = (() => {
  try {
    return isMobile() ? 300 : 1500;
  } catch {
    return 1500;
  }
})();

/** 大きすぎるファイルなら、理由と対処を書いたメッセージを返す */
export function fileSizeProblem(size: number): string | null {
  const mb = size / 1024 / 1024;
  if (mb <= MAX_IMPORT_MB) return null;
  return `ファイルが大きすぎます（${Math.round(mb)}MB、この端末では ${MAX_IMPORT_MB}MB まで）。動画の場合は音声だけを書き出したファイル（M4A など）にするか、短く切り分けてから読み込んでください。`;
}

export const AUDIO_ACCEPT = 'audio/*,video/mp4,video/quicktime,video/webm,.wav,.mp3,.m4a,.aac,.ogg,.oga,.opus,.webm,.flac,.mp4,.mov';

type OAC = typeof OfflineAudioContext;

/** 音声ファイルを読み込み、モノラル・IMPORT_SR Hz の PCM にする */
export async function decodeAudioFile(file: Blob): Promise<{ samples: Float32Array; sampleRate: number; channels: number }> {
  const tooBig = fileSizeProblem(file.size);
  if (tooBig) throw new Error(tooBig);
  const buf = await file.arrayBuffer();
  const w = window as unknown as { OfflineAudioContext?: OAC; webkitOfflineAudioContext?: OAC };
  const Ctor = w.OfflineAudioContext ?? w.webkitOfflineAudioContext;
  let browserError: unknown = null;
  if (Ctor) {
    try {
      const ctx = new Ctor(1, 1, IMPORT_SR);
      // ブラウザが対応する形式（WAV・MP3・AAC/M4A・Opus・FLAC・動画の音声など）を、ブラウザの機能で展開する
      const audio = await new Promise<AudioBuffer>((resolve, reject) => {
        const p = ctx.decodeAudioData(buf.slice(0), resolve, reject);
        if (p && typeof p.then === 'function') p.then(resolve, reject);
      });
      checkLength(audio.length / audio.sampleRate);
      return { samples: mixdown(audio), sampleRate: audio.sampleRate, channels: audio.numberOfChannels };
    } catch (e) {
      if ((e as Error)?.name === 'TooLong') throw e;
      browserError = e;
    }
  }
  // ブラウザが展開できない場合も、16bit PCM の WAV は自前で読み込む
  try {
    const { samples, sampleRate } = decodeWav(buf);
    checkLength(samples.length / sampleRate);
    return { samples: resample(samples, sampleRate, IMPORT_SR), sampleRate: IMPORT_SR, channels: 1 };
  } catch (e) {
    if ((e as Error)?.name === 'TooLong') throw e;
    throw new Error(`この形式の音声は読み込めません（${(browserError as Error)?.message || (e as Error).message}）。WAV・MP3・M4A などの音声ファイルを選んでください。`);
  }
}

function checkLength(sec: number) {
  if (sec > MAX_IMPORT_MIN * 60) {
    const e = new Error(`録音が長すぎます（${Math.round(sec / 60)} 分）。${MAX_IMPORT_MIN} 分以内に切り分けてください。`);
    e.name = 'TooLong';
    throw e;
  }
  if (sec < 1) throw new Error('録音が短すぎます（1 秒未満）');
}

function mixdown(a: AudioBuffer): Float32Array {
  if (a.numberOfChannels === 1) return a.getChannelData(0).slice();
  const out = new Float32Array(a.length);
  for (let c = 0; c < a.numberOfChannels; c++) {
    const d = a.getChannelData(c);
    for (let i = 0; i < d.length; i++) out[i] += d[i];
  }
  for (let i = 0; i < out.length; i++) out[i] /= a.numberOfChannels;
  return out;
}
