/// <reference lib="webworker" />
import { analyzeText, simpleDictionary, type ReadingDictionary } from '../core/analyze';
import { buildKuromoji, dictLoader, kuromojiDictionary, type DictSource } from './kuromojiDict';

declare const self: DedicatedWorkerGlobalScope;

let dict: ReadingDictionary = simpleDictionary;

async function init(source: DictSource) {
  try {
    self.postMessage({ type: 'status', status: 'loading' });
    const t = await buildKuromoji(dictLoader(source));
    dict = kuromojiDictionary(t);
    self.postMessage({ type: 'status', status: 'ready' });
  } catch (e) {
    self.postMessage({ type: 'status', status: 'error', error: String((e as Error)?.message ?? e) });
  }
}

self.onmessage = (ev: MessageEvent) => {
  const msg = ev.data;
  if (msg.type === 'init') {
    void init(msg.source as DictSource);
  } else if (msg.type === 'analyze') {
    try {
      const chars = analyzeText(msg.text, dict);
      self.postMessage({ type: 'result', id: msg.id, chars, dict: dict.name });
    } catch (e) {
      self.postMessage({ type: 'result', id: msg.id, error: String(e) });
    }
  }
};
