// 1 回の録音（テイク）：録音・文字起こし・表示の記録をまとめて扱う
import { diag, errorText } from '../diagnostics';
import type { DisplayEvent } from './analyzeVoice';
import { micErrorText, VoiceRecorder, type RecorderInfo } from './recorder';
import { LiveTranscriber, type TranscribeMode, type TranscriptSegment } from './speech';

export interface RawTake {
  startedAt: number;
  samples: Float32Array;
  sampleRate: number;
  /** 表示の記録（録音の先頭からの秒数） */
  events: DisplayEvent[];
  info: RecorderInfo | null;
  /** 'file' は録音ファイルと一緒に読み込んだ文字起こし */
  transcribeMode: TranscribeMode | 'file';
  transcript: TranscriptSegment[];
  transcriptError: string | null;
  /** 再生速度（録音中に変えた場合は最後の値） */
  rate: number;
}

export type SessionState = 'starting' | 'recording' | 'stopped' | 'error';

export class RecordingSession {
  readonly recorder: VoiceRecorder;
  private transcriber: LiveTranscriber | null;
  private marks: { perf: number; char: number }[] = [];
  private lastChar: number | null = null;
  state: SessionState = 'starting';
  error: string | null = null;
  readonly startedAt = Date.now();
  rate = 1;
  private finishing: Promise<RawTake | null> | null = null;

  /** ユーザー操作（クリック）の中で呼ぶこと */
  constructor(private transcribeMode: TranscribeMode) {
    this.recorder = new VoiceRecorder();
    this.transcriber = transcribeMode === 'off' ? null : new LiveTranscriber(transcribeMode);
  }

  async start(): Promise<void> {
    try {
      await this.recorder.start();
      if (this.state !== 'starting') return;
      this.state = 'recording';
    } catch (e) {
      this.state = 'error';
      this.error = micErrorText(e);
      diag('warn', 'record', `録音を開始できません: ${errorText(e)}`);
      return;
    }
    if (this.transcriber) {
      try {
        await this.transcriber.start();
      } catch (e) {
        diag('warn', 'speech', `文字起こしを開始できません: ${errorText(e)}`);
      }
    }
  }

  get transcriptError(): string | null {
    return this.transcriber?.error ?? null;
  }

  get interim(): string {
    return this.transcriber?.interim ?? '';
  }

  /** 表示中の文字（グループの先頭。-1 は無表示）の切り替わりを記録する */
  mark(char: number, perf = performance.now()): void {
    if (this.state === 'stopped' || char === this.lastChar) return;
    this.lastChar = char;
    this.marks.push({ perf, char });
  }

  /** 録音を終える（何度呼んでも同じ結果） */
  finish(): Promise<RawTake | null> {
    if (!this.finishing) this.finishing = this.doFinish();
    return this.finishing;
  }

  private async doFinish(): Promise<RawTake | null> {
    const wasRecording = this.state === 'recording';
    this.state = 'stopped';
    const endPerf = performance.now();
    const { samples, sampleRate, startPerf } = this.recorder.stop();
    const t0 = startPerf ?? endPerf - (samples.length / sampleRate) * 1000;
    const transcript = this.transcriber ? await this.transcriber.stop(t0) : [];
    if (!wasRecording || samples.length < sampleRate * 1) {
      diag('info', 'record', '録音が短すぎるため保存しません');
      return null;
    }
    // 録音開始前の表示は、録音の先頭（0 秒）の表示として扱う
    const events: DisplayEvent[] = [];
    for (const m of this.marks) {
      const t = Math.max(0, (m.perf - t0) / 1000);
      if (events.length && events[events.length - 1].t >= t) events[events.length - 1] = { t, char: m.char };
      else events.push({ t: Math.round(t * 1000) / 1000, char: m.char });
    }
    diag('info', 'record', `録音終了（${(samples.length / sampleRate).toFixed(1)} 秒、表示の記録 ${events.length} 件、文字起こし ${transcript.length} 件）`);
    return {
      startedAt: this.startedAt,
      samples,
      sampleRate,
      events,
      info: this.recorder.info,
      transcribeMode: this.transcribeMode,
      transcript,
      transcriptError: this.transcriber?.error ?? null,
      rate: this.rate,
    };
  }
}
