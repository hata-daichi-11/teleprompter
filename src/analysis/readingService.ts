import { analyzeText, simpleDictionary, type ReadingDictionary } from '../core/analyze';
import type { CharInfo } from '../core/types';
import { SINGLE_FILE } from '../buildInfo';
import { diag, errorText, setDiagState } from '../diagnostics';
import { createAnalysisWorker } from './createWorker';
import type { DictSource } from './kuromojiDict';

export type DictStatus = 'loading' | 'ready' | 'error' | 'fallback';

type Listener = (s: DictStatus, error?: string) => void;
type Result = { chars: CharInfo[]; dict: string };

/** Worker から最初の応答がないまま待つ時間 */
const WORKER_START_TIMEOUT = 20_000;
/** 1 回の解析要求の待ち時間（超えたら簡易解析の結果を返す） */
const REQUEST_TIMEOUT = 8_000;
/** Worker の作り直しは 1 回まで */
const MAX_WORKER_STARTS = 2;

/**
 * 読み仮名解析サービス。kuromoji を Web Worker で動かす。
 *
 * 画面の操作を止めないことを最優先にする:
 * - 辞書（展開後 約 96MB）の構築は Worker の中だけで行う。Worker が失敗・無応答の場合は
 *   1 回だけ作り直し、それでも駄目なら簡易解析で続ける（メインスレッドでは構築しない）。
 * - 例外として、ブラウザが Web Worker 自体に対応していない場合と、単体 HTML 版（PC 向け）で
 *   Worker が使えない場合だけ、メインスレッドで構築する。
 * - 解析要求は必ず一定時間内に結果を返す（応答がなければ簡易解析の結果）。
 */
export class ReadingService {
  private worker: Worker | null = null;
  private mainDict: ReadingDictionary | null = null;
  private source: DictSource | null;
  private seq = 0;
  private pending = new Map<number, { resolve: (r: Result) => void; text: string; timer: number }>();
  private heard = false;
  private starts = 0;
  private t0 = performance.now();
  status: DictStatus = 'loading';
  error?: string;
  /** 解析の実行場所 */
  engine: 'worker' | 'main' | 'none' = 'worker';
  private listeners = new Set<Listener>();

  constructor(source: DictSource) {
    this.source = source;
    setDiagState('辞書', '読み込み中');
    setDiagState('辞書の入手元', source.kind === 'embedded' ? 'HTML に内蔵' : source.url);
    if (typeof Worker === 'undefined') {
      diag('warn', 'dict', 'このブラウザは Web Worker に対応していません');
      void this.startMainThread('Web Worker 非対応');
      return;
    }
    this.startWorker();
  }

  private startWorker() {
    this.starts++;
    this.heard = false;
    this.t0 = performance.now();
    let w: Worker;
    try {
      w = createAnalysisWorker();
    } catch (e) {
      // Worker を作れない（Blob/data URL の Worker が禁止されているなど）
      diag('warn', 'dict', `Worker を作成できません: ${errorText(e)}`);
      void this.startMainThread('Worker を作成できない');
      return;
    }
    this.worker = w;
    this.engine = 'worker';
    diag('info', 'dict', `Worker を起動（${this.starts} 回目）`);
    w.onmessage = (ev) => {
      this.heard = true;
      this.onMessage(ev.data);
    };
    w.onerror = (ev) => {
      ev.preventDefault?.();
      this.workerFailed(`Worker のエラー: ${ev.message || '詳細不明'}${ev.filename ? ` (${ev.filename.split('/').pop()}:${ev.lineno})` : ''}`);
    };
    w.onmessageerror = () => diag('warn', 'dict', 'Worker からのメッセージを受け取れませんでした');
    try {
      w.postMessage({ type: 'init', source: this.source });
    } catch (e) {
      this.workerFailed(`Worker に辞書を渡せません: ${errorText(e)}`);
      return;
    }
    setTimeout(() => {
      if (!this.heard && this.worker === w) this.workerFailed(`Worker が ${WORKER_START_TIMEOUT / 1000} 秒以内に応答しません`);
    }, WORKER_START_TIMEOUT);
  }

  private workerFailed(reason: string) {
    diag('error', 'dict', reason);
    try {
      this.worker?.terminate();
    } catch {
      /* ignore */
    }
    this.worker = null;
    this.failPending();
    if (this.starts < MAX_WORKER_STARTS && this.source) {
      diag('info', 'dict', 'Worker を作り直します');
      this.setStatus('loading');
      setTimeout(() => this.startWorker(), 500);
      return;
    }
    // 単体 HTML 版（PC 向け・辞書を内蔵）は、Worker がどうしても使えない場合に限りメインスレッドで構築する
    if (SINGLE_FILE && this.source) {
      void this.startMainThread(reason);
      return;
    }
    this.engine = 'none';
    this.source = null;
    this.setStatus('error', reason);
    setDiagState('辞書', `利用不可（簡易解析で継続）: ${reason}`);
  }

  /** Web Worker に非対応のブラウザだけ、メインスレッドで辞書を構築する */
  private async startMainThread(reason: string) {
    this.engine = 'main';
    if (!this.source) {
      this.engine = 'none';
      this.setStatus('fallback', reason);
      return;
    }
    this.setStatus('loading');
    diag('info', 'dict', 'メインスレッドで辞書を構築します（数秒間、画面の反応が遅くなります）');
    // 画面の描画を先に済ませる
    await new Promise((r) => setTimeout(r, 300));
    const t = performance.now();
    try {
      const { buildKuromoji, dictLoader, kuromojiDictionary } = await import('./kuromojiDict');
      const tk = await buildKuromoji(dictLoader(this.source));
      this.mainDict = kuromojiDictionary(tk);
      this.source = null;
      diag('info', 'dict', `辞書の準備完了（メインスレッド, ${Math.round(performance.now() - t)} ms）`);
      setDiagState('辞書', `準備完了（メインスレッド, ${Math.round(performance.now() - t)} ms）`);
      this.setStatus('ready');
    } catch (e) {
      this.engine = 'none';
      this.source = null;
      diag('error', 'dict', `${reason} / メインスレッドでの構築にも失敗: ${errorText(e)}`);
      setDiagState('辞書', '利用不可（簡易解析で継続）');
      this.setStatus('error', `${reason} / ${String((e as Error)?.message ?? e)}`);
    }
  }

  private onMessage(msg: { type: string; status?: DictStatus; error?: string; id?: number; chars?: CharInfo[]; dict?: string; detail?: string }) {
    if (msg.type === 'status') {
      if (msg.status === 'error') {
        this.workerFailed(`辞書の読み込みに失敗: ${msg.error ?? '詳細不明'}`);
        return;
      }
      if (msg.status === 'ready') {
        const ms = Math.round(performance.now() - this.t0);
        this.source = null; // 埋め込み辞書の文字列を解放
        diag('info', 'dict', `辞書の準備完了（Worker, ${ms} ms${msg.detail ? ', ' + msg.detail : ''}）`);
        setDiagState('辞書', `準備完了（Worker, ${ms} ms）`);
      } else if (msg.status === 'loading') {
        diag('info', 'dict', '辞書を読み込み中');
      }
      this.setStatus(msg.status!, msg.error);
    } else if (msg.type === 'progress') {
      diag('info', 'dict', msg.detail ?? '');
    } else if (msg.type === 'result') {
      const p = this.pending.get(msg.id!);
      if (!p) return;
      this.pending.delete(msg.id!);
      clearTimeout(p.timer);
      if (msg.error) {
        diag('error', 'analyze', `解析エラー: ${msg.error}`);
        p.resolve(this.simple(p.text));
      } else {
        p.resolve({ chars: msg.chars ?? [], dict: msg.dict ?? 'simple' });
      }
    }
  }

  private simple(text: string): Result {
    return { chars: analyzeText(text, simpleDictionary), dict: 'simple' };
  }

  private failPending() {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve(this.simple(p.text));
    }
    this.pending.clear();
  }

  private setStatus(s: DictStatus, error?: string) {
    this.status = s;
    this.error = error;
    setDiagState('辞書の状態', `${s}${error ? ` (${error})` : ''} / 実行場所: ${this.engine}`);
    for (const l of this.listeners) {
      try {
        l(s, error);
      } catch {
        /* ignore */
      }
    }
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** 読み仮名を解析する。どんな場合も REQUEST_TIMEOUT 以内に結果を返す。 */
  analyze(text: string): Promise<Result> {
    try {
      if (this.mainDict) return Promise.resolve({ chars: analyzeText(text, this.mainDict), dict: this.mainDict.name });
    } catch (e) {
      diag('error', 'analyze', errorText(e));
    }
    if (!this.worker) return Promise.resolve(this.simple(text));
    const id = ++this.seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        diag('warn', 'analyze', `解析が ${REQUEST_TIMEOUT / 1000} 秒以内に終わらないため簡易解析を使います`);
        resolve(this.simple(text));
      }, REQUEST_TIMEOUT) as unknown as number;
      this.pending.set(id, { resolve, text, timer });
      try {
        this.worker!.postMessage({ type: 'analyze', id, text });
      } catch (e) {
        this.pending.delete(id);
        clearTimeout(timer);
        diag('error', 'analyze', `Worker に送信できません: ${errorText(e)}`);
        resolve(this.simple(text));
      }
    });
  }
}
