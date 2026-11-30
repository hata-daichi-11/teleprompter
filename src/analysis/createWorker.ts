// Web 公開版：Worker を別ファイル（モジュール Worker）として読み込む
export function createAnalysisWorker(): Worker {
  return new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
}
