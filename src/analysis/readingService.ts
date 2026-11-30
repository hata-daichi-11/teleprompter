import { analyzeText, simpleDictionary, type ReadingDictionary } from '../core/analyze';
import type { CharInfo } from '../core/types';
import { createAnalysisWorker } from './createWorker';
import type { DictSource } from './kuromojiDict';

export type DictStatus = 'loading' | 'ready' | 'error' | 'fallback';

type Listener = (s: DictStatus, error?: string) => void;

/** Worker から応答がない場合に、起動に失敗したとみなすまでの時間 */
const WORKER_START_TIMEOUT = 8000;

/**
 * 読み仮名解析サービス。kuromoji を Web Worker で動かす。
 * Worker を起動できない環境では、メインスレッドで kuromoji を動かす。
 * 辞書の読み込み中・失敗時は簡易解析で代替する。
 */
export class ReadingService {
  private worker: Worker | null = null;
  private mainDict: ReadingDictionary | null = null;
  private source: DictSource | null;
  private seq = 0;
  private pending = new Map<number, (r: { chars: CharInfo[]; dict: string }) => void>();
  private heard = false;
  private mainStarted = false;
  status: DictStatus = 'loading';
  error?: string;
  /** 解析の実行場所 */
  engine: 'worker' | 'main' | 'none' = 'worker';
  private listeners = new Set<Listener>();

  constructor(source: DictSource) {
    this.source = source;
    try {
      const w = createAnalysisWorker();
      this.worker = w;
      w.onmessage = (ev) => {
        this.heard = true;
        this.onMessage(ev.data);
      };
      w.onerror = (ev) => {
        ev.preventDefault?.();
        this.workerFailed(ev.message || 'Worker error');
      };
      w.postMessage({ type: 'init', source });
      setTimeout(() => {
        if (!this.heard && this.worker === w) this.workerFailed('Worker が応答しません');
      }, WORKER_START_TIMEOUT);
    } catch (e) {
      this.workerFailed(String(e));
    }
  }

  private workerFailed(reason: string) {
    this.worker?.terminate();
    this.worker = null;
    this.failPending();
    void this.startMainThread(reason);
  }

  /** Worker が使えないときはメインスレッドで辞書を構築する */
  private async startMainThread(reason: string) {
    if (this.mainStarted) return;
    this.mainStarted = true;
    this.engine = 'main';
    if (!this.source) {
      this.engine = 'none';
      this.setStatus('fallback', reason);
      return;
    }
    this.setStatus('loading');
    // 画面の描画を先に済ませる
    await new Promise((r) => setTimeout(r, 50));
    try {
      const { buildKuromoji, dictLoader, kuromojiDictionary } = await import('./kuromojiDict');
      const t = await buildKuromoji(dictLoader(this.source));
      this.mainDict = kuromojiDictionary(t);
      this.source = null;
      this.setStatus('ready');
    } catch (e) {
      this.engine = 'none';
      this.setStatus('error', `${reason} / ${String((e as Error)?.message ?? e)}`);
    }
  }

  private onMessage(msg: { type: string; status?: DictStatus; error?: string; id?: number; chars?: CharInfo[]; dict?: string }) {
    if (msg.type === 'status') {
      if (msg.status === 'ready') this.source = null; // 埋め込み辞書の文字列を解放
      if (msg.status === 'error') {
        this.workerFailed(msg.error ?? 'error');
        return;
      }
      this.setStatus(msg.status!, msg.error);
    } else if (msg.type === 'result') {
      const cb = this.pending.get(msg.id!);
      this.pending.delete(msg.id!);
      cb?.({ chars: msg.chars ?? [], dict: msg.dict ?? 'simple' });
    }
  }

  private failPending() {
    for (const [, cb] of this.pending) cb({ chars: [], dict: 'error' });
    this.pending.clear();
  }

  private setStatus(s: DictStatus, error?: string) {
    this.status = s;
    this.error = error;
    for (const l of this.listeners) l(s, error);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  analyze(text: string): Promise<{ chars: CharInfo[]; dict: string }> {
    if (this.mainDict) {
      return Promise.resolve({ chars: analyzeText(text, this.mainDict), dict: this.mainDict.name });
    }
    if (!this.worker) {
      return Promise.resolve({ chars: analyzeText(text, simpleDictionary), dict: 'simple' });
    }
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.pending.set(id, (r) => {
        if (r.dict === 'error') resolve({ chars: analyzeText(text, simpleDictionary), dict: 'simple' });
        else resolve(r);
      });
      this.worker!.postMessage({ type: 'analyze', id, text });
    });
  }
}
