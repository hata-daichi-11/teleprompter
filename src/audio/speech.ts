// 文字起こし（Web Speech API）。
// 端末内で処理できるブラウザ（processLocally）を優先し、外部の音声認識サービスに
// 音声が送られる方式は、利用者が設定で明示的に許可した場合だけ使う。
import { diag, errorText } from '../diagnostics';

export type TranscribeMode = 'off' | 'local' | 'cloud';

export interface TranscriptSegment {
  /** 確定した時刻（録音の先頭からの秒数。認識結果が届いた時刻なので、発話の終わりより少し遅い） */
  t: number;
  text: string;
  confidence: number | null;
}

/* Web Speech API の型（TypeScript の lib に含まれないため最小限を定義） */
interface SRAlternative {
  transcript: string;
  confidence: number;
}
interface SRResult {
  isFinal: boolean;
  length: number;
  [i: number]: SRAlternative;
}
interface SREvent {
  resultIndex: number;
  results: { length: number; [i: number]: SRResult };
}
interface SRInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  mode?: string;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: { error: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
interface SRStatic {
  new (): SRInstance;
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
  availableOnDevice?: (lang: string) => Promise<string>;
  installOnDevice?: (lang: string) => Promise<boolean>;
}

const LANG = 'ja-JP';

function ctor(): SRStatic | null {
  const w = window as unknown as { SpeechRecognition?: SRStatic; webkitSpeechRecognition?: SRStatic };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type LocalAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported' | 'crashed';

const PROBE_KEY = 'ichimoji:local-speech';

function store(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** 端末内の音声認識に対応する API があるか（呼び出さずに確認） */
export function localSpeechApi(): boolean {
  const SR = ctor();
  return !!(SR && (SR.available || SR.availableOnDevice));
}

/**
 * 前回確認した結果（未確認なら null）。確認中にページが落ちた場合は 'crashed'。
 * 一部のブラウザでは確認の呼び出しでタブが落ちることがあるため、自動では確認しない。
 */
export function cachedLocalSpeech(): LocalAvailability | null {
  if (!localSpeechApi()) return 'unsupported';
  const v = store()?.getItem(PROBE_KEY);
  if (v === 'pending') return 'crashed';
  return (v as LocalAvailability | null) ?? null;
}

/** 端末内の日本語音声認識が使えるか（利用者の操作で呼ぶ。結果は保存する） */
export async function localSpeechAvailability(): Promise<LocalAvailability> {
  const SR = ctor();
  if (!SR || !(SR.available || SR.availableOnDevice)) return 'unsupported';
  const ls = store();
  // 確認中にタブが落ちた場合に、次回の起動で分かるよう先に印を付ける
  ls?.setItem(PROBE_KEY, 'pending');
  let result: LocalAvailability = 'unavailable';
  try {
    if (SR.available) result = normalizeAvail(await SR.available({ langs: [LANG], processLocally: true }));
    else if (SR.availableOnDevice) result = normalizeAvail(await SR.availableOnDevice(LANG));
  } catch (e) {
    diag('warn', 'speech', `端末内の音声認識の確認に失敗: ${errorText(e)}`);
  }
  ls?.setItem(PROBE_KEY, result);
  return result;
}

function normalizeAvail(s: string): LocalAvailability {
  return s === 'available' || s === 'downloadable' || s === 'downloading' ? s : 'unavailable';
}

/** 端末内の日本語音声認識のデータをダウンロードする（ユーザー操作の中で呼ぶ） */
export async function installLocalSpeech(): Promise<boolean> {
  const SR = ctor();
  if (!SR) return false;
  try {
    let ok = false;
    if (SR.install) ok = await SR.install({ langs: [LANG], processLocally: true });
    else if (SR.installOnDevice) ok = await SR.installOnDevice(LANG);
    if (ok) store()?.setItem(PROBE_KEY, 'available');
    return ok;
  } catch (e) {
    diag('warn', 'speech', `端末内の音声認識のダウンロードに失敗: ${errorText(e)}`);
  }
  return false;
}

export function speechSupported(): boolean {
  return ctor() !== null;
}

/**
 * 録音中の文字起こし。継続認識が途中で終わっても、停止するまで自動で再開する。
 */
export class LiveTranscriber {
  segments: TranscriptSegment[] = [];
  /** 確定前の認識結果（表示用） */
  interim = '';
  error: string | null = null;
  private rec: SRInstance | null = null;
  private active = false;
  /** 確定した時刻（performance.now()） */
  private perfs: number[] = [];
  private restarts = 0;
  private endWaiter: (() => void) | null = null;

  constructor(private mode: Exclude<TranscribeMode, 'off'>) {}

  async start(): Promise<void> {
    const SR = ctor();
    if (!SR) {
      this.error = 'このブラウザは文字起こし（音声認識）に対応していません';
      return;
    }
    if (this.mode === 'local') {
      // 録音中にタブが落ちないよう、ここでは確認の呼び出しをせず、設定画面で確認した結果を使う
      const a = cachedLocalSpeech();
      if (a !== 'available') {
        this.error =
          a === 'downloadable' || a === 'downloading'
            ? '端末内の音声認識のデータがまだありません（録音タブからダウンロードできます）'
            : a === null
              ? '端末内の音声認識を使えるか未確認のため、文字起こしをしませんでした（録音タブの「確認する」で確認できます）'
              : 'このブラウザでは端末内の音声認識を使えないため、文字起こしをしませんでした（録音タブで外部の音声認識を許可すると使えます）';
        return;
      }
    }
    this.active = true;
    this.open(SR);
  }

  private open(SR: SRStatic) {
    const rec = new SR();
    rec.lang = LANG;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    if (this.mode === 'local') {
      if ('processLocally' in rec) rec.processLocally = true;
      else rec.mode = 'ondevice-only';
    }
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const alt = r[0];
        if (!alt) continue;
        if (r.isFinal) {
          const text = alt.transcript.trim();
          if (text) {
            this.perfs.push(performance.now());
            this.segments.push({
              t: 0,
              text,
              confidence: Number.isFinite(alt.confidence) && alt.confidence > 0 ? Math.round(alt.confidence * 1000) / 1000 : null,
            });
          }
        } else interim += alt.transcript;
      }
      this.interim = interim;
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      diag('warn', 'speech', `音声認識のエラー: ${e.error}${e.message ? ` ${e.message}` : ''}`);
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'language-not-supported' || e.error === 'network') {
        this.error = {
          'not-allowed': '音声認識が許可されていません',
          'service-not-allowed': '音声認識のサービスを利用できません',
          'language-not-supported': '日本語の音声認識に対応していません',
          network: '音声認識のサービスに接続できません（オフライン）',
        }[e.error]!;
        this.active = false;
      }
    };
    rec.onend = () => {
      if (this.active && this.restarts < 200) {
        // 無音が続くと認識が終わるブラウザがあるので、録音中は再開する
        this.restarts++;
        try {
          this.open(SR);
          return;
        } catch (err) {
          diag('warn', 'speech', `音声認識を再開できません: ${errorText(err)}`);
        }
      }
      this.rec = null;
      this.endWaiter?.();
    };
    this.rec = rec;
    try {
      rec.start();
    } catch (e) {
      this.error = `音声認識を開始できません: ${errorText(e)}`;
      this.active = false;
      this.rec = null;
    }
  }

  /**
   * 認識を止め、確定していない結果を待ってから（最大 2 秒）結果を返す。
   * t0Perf: 録音の先頭に対応する performance.now()
   */
  async stop(t0Perf: number): Promise<TranscriptSegment[]> {
    this.active = false;
    const rec = this.rec;
    if (rec) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2000);
        this.endWaiter = () => {
          clearTimeout(timer);
          resolve();
        };
        try {
          rec.stop();
        } catch {
          resolve();
        }
      });
    }
    if (this.interim.trim()) {
      // 確定しないまま終わった最後の部分も記録する
      this.perfs.push(performance.now());
      this.segments.push({ t: 0, text: this.interim.trim(), confidence: null });
      this.interim = '';
    }
    return this.segments.map((s, i) => ({ ...s, t: Math.max(0, Math.round(this.perfs[i] - t0Perf) / 1000) }));
  }
}
