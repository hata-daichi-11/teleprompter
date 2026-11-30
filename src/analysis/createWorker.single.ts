// 単体 HTML 版：Worker のコードをバンドルに埋め込み、Blob URL（失敗時は data: URL）から起動する
import AnalysisWorker from './analysis.worker.ts?worker&inline';

export function createAnalysisWorker(): Worker {
  return new AnalysisWorker();
}
