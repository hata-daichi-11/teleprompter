// マイクからの録音（Web Audio で PCM をそのまま取り込む。圧縮しないので分析が正確）
import { diag, errorText } from '../diagnostics';
import { isMobile } from '../platform';

export type CaptureMethod = 'worklet' | 'script-processor' | 'file';

export interface RecorderInfo {
  sampleRate: number;
  method: CaptureMethod;
  deviceLabel: string;
  /** 実際に適用されたマイクの設定（自動音量調整などが無効になっているか） */
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
  channelCount?: number;
}

/** 録音の上限（分）。超えたら自動で止める（スマートフォンはメモリが少ないため短くする） */
export const MAX_RECORD_MIN = safeIsMobile() ? 10 : 15;

function safeIsMobile(): boolean {
  try {
    return isMobile();
  } catch {
    return false;
  }
}

const WORKLET_CODE = `
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(2048); this.n = 0; this.first = -1; }
  process(inputs) {
    const inp = inputs[0];
    if (inp && inp.length) {
      const len = inp[0].length;
      for (let i = 0; i < len; i++) {
        let v = 0;
        for (let c = 0; c < inp.length; c++) v += inp[c][i];
        if (this.n === 0) this.first = currentFrame + i;
        this.buf[this.n++] = v / inp.length;
        if (this.n === this.buf.length) {
          this.port.postMessage({ frame: this.first, data: this.buf }, [this.buf.buffer]);
          this.buf = new Float32Array(2048);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('ichimoji-capture', CaptureProcessor);
`;

type AC = typeof AudioContext;

export function recordingSupported(): boolean {
  const w = window as unknown as { AudioContext?: AC; webkitAudioContext?: AC };
  return !!(typeof navigator.mediaDevices?.getUserMedia === 'function' && (w.AudioContext || w.webkitAudioContext));
}

/**
 * PCM 録音機。AudioContext はユーザー操作の中で作る必要がある（iPhone）ため、
 * コンストラクタは同期的に AudioContext を作り、start() でマイクを開く。
 */
export class VoiceRecorder {
  readonly ctx: AudioContext;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioNode | null = null;
  private sink: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private total = 0;
  /** フレーム 0 に対応する performance.now()（メッセージの到着時刻から推定した最小値） */
  private frame0Perf = Infinity;
  private firstFrame = -1;
  private stopped = false;
  /** 直近の音量（dBFS） */
  level = -120;
  info: RecorderInfo | null = null;
  /** 上限に達して止まった */
  full = false;
  onFull: (() => void) | null = null;

  constructor() {
    const w = window as unknown as { AudioContext?: AC; webkitAudioContext?: AC };
    const Ctor = (w.AudioContext || w.webkitAudioContext)!;
    this.ctx = new Ctor();
    // iPhone はユーザー操作の中で resume しないと音声処理が始まらない
    void this.ctx.resume().catch(() => {});
  }

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        // 音量・音質を正確に測るため、ブラウザによる加工を切る
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    if (this.stopped) {
      this.releaseStream();
      return;
    }
    if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.sink = this.ctx.createGain();
    this.sink.gain.value = 0; // 録音した音をスピーカーに出さない
    this.sink.connect(this.ctx.destination);
    let method: CaptureMethod = 'script-processor';
    try {
      this.node = await this.createWorklet();
      method = 'worklet';
    } catch (e) {
      diag('info', 'record', `AudioWorklet を使えないため ScriptProcessor で録音します: ${errorText(e)}`);
      this.node = this.createScriptProcessor();
    }
    this.source.connect(this.node);
    this.node.connect(this.sink);
    const track = this.stream.getAudioTracks()[0];
    const s = (track?.getSettings?.() ?? {}) as MediaTrackSettings;
    this.info = {
      sampleRate: this.ctx.sampleRate,
      method,
      deviceLabel: track?.label ?? '',
      echoCancellation: s.echoCancellation,
      noiseSuppression: s.noiseSuppression,
      autoGainControl: s.autoGainControl as boolean | undefined,
      channelCount: s.channelCount,
    };
    diag('info', 'record', `録音開始（${method}, ${this.ctx.sampleRate}Hz, ${this.info.deviceLabel || 'マイク'}）`);
  }

  private async createWorklet(): Promise<AudioNode> {
    if (!this.ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') throw new Error('AudioWorklet 非対応');
    const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    try {
      await this.ctx.audioWorklet.addModule(url);
    } catch {
      await this.ctx.audioWorklet.addModule('data:application/javascript;charset=utf-8,' + encodeURIComponent(WORKLET_CODE));
    } finally {
      URL.revokeObjectURL(url);
    }
    const node = new AudioWorkletNode(this.ctx, 'ichimoji-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    node.port.onmessage = (e: MessageEvent<{ frame: number; data: Float32Array }>) => this.push(e.data.data, e.data.frame);
    return node;
  }

  private createScriptProcessor(): AudioNode {
    const node = this.ctx.createScriptProcessor(2048, 1, 1);
    let frame = 0;
    node.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0);
      this.push(new Float32Array(d), Math.round(e.playbackTime * this.ctx.sampleRate) || frame);
      frame += d.length;
    };
    return node;
  }

  private push(data: Float32Array, frame: number) {
    if (this.stopped) return;
    const now = performance.now();
    const sr = this.ctx.sampleRate;
    // メッセージの到着は遅れることはあっても早まることはないので、推定値の最小値を使う
    this.frame0Perf = Math.min(this.frame0Perf, now - ((frame + data.length) / sr) * 1000);
    if (this.firstFrame < 0) this.firstFrame = frame;
    this.chunks.push(data);
    this.total += data.length;
    let s = 0;
    for (let i = 0; i < data.length; i++) s += data[i] * data[i];
    const db = 10 * Math.log10(s / data.length + 1e-12);
    this.level = Math.max(db, this.level - 1.5); // 下がるときはゆっくり
    if (this.total > MAX_RECORD_MIN * 60 * sr && !this.full) {
      this.full = true;
      this.onFull?.();
    }
  }

  get recording(): boolean {
    return this.info !== null && !this.stopped;
  }

  get elapsedSec(): number {
    return this.total / this.ctx.sampleRate;
  }

  /** 録音の先頭サンプルに対応する performance.now()（まだ音が届いていなければ null） */
  get startPerf(): number | null {
    if (this.firstFrame < 0 || !Number.isFinite(this.frame0Perf)) return null;
    return this.frame0Perf + (this.firstFrame / this.ctx.sampleRate) * 1000;
  }

  /** 録音を終えて PCM を返す */
  stop(): { samples: Float32Array; sampleRate: number; startPerf: number | null } {
    const startPerf = this.startPerf;
    this.stopped = true;
    try {
      this.source?.disconnect();
      this.node?.disconnect();
      this.sink?.disconnect();
      if (this.node instanceof AudioWorkletNode) this.node.port.onmessage = null;
    } catch {
      /* ignore */
    }
    this.releaseStream();
    void this.ctx.close().catch(() => {});
    const samples = new Float32Array(this.total);
    let o = 0;
    // コピーした断片から順に手放し、スマートフォンでもメモリの使用量が倍にならないようにする
    const chunks = this.chunks;
    this.chunks = [];
    for (let i = 0; i < chunks.length; i++) {
      samples.set(chunks[i], o);
      o += chunks[i].length;
      (chunks as (Float32Array | null)[])[i] = null;
    }
    return { samples, sampleRate: this.ctx.sampleRate, startPerf };
  }

  private releaseStream() {
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = null;
  }
}

/** マイクの許可・接続のエラーを日本語に */
export function micErrorText(e: unknown): string {
  const name = (e as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'マイクの使用が許可されていません。ブラウザの設定でこのページのマイクを許可してください。';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'マイクが見つかりません。';
  if (name === 'NotReadableError') return 'マイクを開けません（他のアプリが使用中の可能性があります）。';
  return `マイクを開けません: ${errorText(e)}`;
}
