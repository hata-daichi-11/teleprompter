import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildKuromoji, kuromojiDictionary } from '../src/analysis/kuromojiDict';
import type { ReadingDictionary } from '../src/core/analyze';

const dictDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../node_modules/kuromoji/dict');
let dictPromise: Promise<ReadingDictionary> | null = null;

export function loadDict(): Promise<ReadingDictionary> {
  if (!dictPromise) {
    dictPromise = buildKuromoji(async (name) => {
      const b = await readFile(path.join(dictDir, name));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    }).then(kuromojiDictionary);
  }
  return dictPromise;
}
