// 録音（テイク）の保存。分析結果は take:<id>、音声（WAV）は takeaudio:<id>、一覧は takes-index に保存する。
import type { DisplayEvent, SentenceRef, VoiceReport } from '../audio/analyzeVoice';
import type { RecorderInfo } from '../audio/recorder';
import type { TranscribeMode, TranscriptSegment } from '../audio/speech';
import type { AlignOp } from '../audio/transcript';
import type { KV } from './kv';

export interface TakeTranscript {
  /** 'file' は読み込んだテキスト（録音ファイルの分析時） */
  mode: TranscribeMode | 'file';
  segments: TranscriptSegment[];
  text: string;
  error: string | null;
  /** 照合に使った読み（原稿・文字起こし） */
  refReading: string;
  hypReading: string;
  /** 表示用の照合結果（連続する同じ操作をまとめたもの、読みで照合） */
  diff: { op: AlignOp; ref: string; hyp: string }[];
}

export interface Take {
  id: string;
  scriptId: string;
  scriptTitle: string;
  createdAt: number;
  /** 録音時の原稿（あとで原稿を編集しても結果の意味が変わらないように保存） */
  scriptText: string;
  sentences: SentenceRef[];
  events: DisplayEvent[];
  recorder: RecorderInfo | null;
  playback: { rate: number; maxChars: number; plannedMs: number };
  transcript: TakeTranscript | null;
  report: VoiceReport;
  /** 保存した音声（WAV）のサンプリング周波数。音声を保存していなければ null */
  audioRate: number | null;
  /** 録音の入手元（古い記録では省略 = 再生しながら録音） */
  source?: { kind: 'live' } | { kind: 'file'; name: string; size: number };
}

export interface TakeMeta {
  id: string;
  scriptId: string;
  scriptTitle: string;
  createdAt: number;
  durationSec: number;
  score: number;
  hasAudio: boolean;
  medianHz: number | null;
  centroidHz: number | null;
  lufs: number | null;
  moraPerSec: number | null;
  accuracy: number | null;
  fromFile?: boolean;
}

const INDEX = 'takes-index';
const TAKE = 'take:';
const AUDIO = 'takeaudio:';

export function takeMeta(t: Take): TakeMeta {
  return {
    id: t.id,
    scriptId: t.scriptId,
    scriptTitle: t.scriptTitle,
    createdAt: t.createdAt,
    durationSec: t.report.durationSec,
    score: t.report.intelligibility.score,
    hasAudio: t.audioRate !== null,
    medianHz: t.report.pitch.medianHz,
    centroidHz: t.report.brightness.centroidHz,
    lufs: t.report.loudness.integratedLufs,
    moraPerSec: t.report.rate.articulationMoraPerSec,
    accuracy: t.report.transcript?.accuracy ?? null,
    fromFile: t.source?.kind === 'file',
  };
}

export class TakeRepository {
  /** binary: ArrayBuffer を保存できる（IndexedDB）か */
  constructor(private kv: KV, readonly binary: boolean) {}

  async list(scriptId?: string): Promise<TakeMeta[]> {
    const all = (await this.kv.get<TakeMeta[]>(INDEX)) ?? [];
    return all.filter((m) => !scriptId || m.scriptId === scriptId).sort((a, b) => b.createdAt - a.createdAt);
  }

  async get(id: string): Promise<Take | undefined> {
    return this.kv.get<Take>(TAKE + id);
  }

  async getAudio(id: string): Promise<ArrayBuffer | undefined> {
    if (!this.binary) return undefined;
    return this.kv.get<ArrayBuffer>(AUDIO + id);
  }

  /** 保存する。音声を保存できなかった場合は audioRate を null にして保存し、false を返す */
  async save(take: Take, wav: ArrayBuffer | null): Promise<boolean> {
    let audioSaved = false;
    if (wav && this.binary) {
      try {
        await this.kv.set(AUDIO + take.id, wav);
        audioSaved = true;
      } catch {
        audioSaved = false;
      }
    }
    const t = audioSaved ? take : { ...take, audioRate: null };
    await this.kv.set(TAKE + take.id, t);
    const index = ((await this.kv.get<TakeMeta[]>(INDEX)) ?? []).filter((m) => m.id !== take.id);
    index.push(takeMeta(t));
    await this.kv.set(INDEX, index);
    return audioSaved || !wav;
  }

  async delete(id: string): Promise<void> {
    await this.kv.del(TAKE + id);
    await this.kv.del(AUDIO + id);
    const index = ((await this.kv.get<TakeMeta[]>(INDEX)) ?? []).filter((m) => m.id !== id);
    await this.kv.set(INDEX, index);
  }

  async deleteForScript(scriptId: string): Promise<void> {
    for (const m of await this.list(scriptId)) await this.delete(m.id);
  }
}
