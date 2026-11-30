import { gunzipSync } from 'fflate';
import Tokenizer from 'kuromoji/src/Tokenizer.js';
import DynamicDictionaries from 'kuromoji/src/dict/DynamicDictionaries.js';
import type { DictToken, ReadingDictionary } from '../core/analyze';

export const DICT_FILES = [
  'base.dat.gz',
  'check.dat.gz',
  'tid.dat.gz',
  'tid_pos.dat.gz',
  'tid_map.dat.gz',
  'cc.dat.gz',
  'unk.dat.gz',
  'unk_pos.dat.gz',
  'unk_map.dat.gz',
  'unk_char.dat.gz',
  'unk_compat.dat.gz',
  'unk_invoke.dat.gz',
] as const;

/**
 * gzip 圧縮されていれば展開する。サーバーが Content-Encoding: gzip を付けて
 * 配信し、ブラウザが展開済みのデータを返す場合にも対応する。
 */
export function maybeGunzip(buf: ArrayBuffer): ArrayBuffer {
  const u8 = new Uint8Array(buf);
  if (u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b) {
    const out = gunzipSync(u8);
    return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
  }
  return buf;
}

/** 辞書の入手元：URL から取得するか、HTML に埋め込まれた base64 を使う */
export type DictSource = { kind: 'url'; url: string } | { kind: 'embedded'; files: Record<string, string> };

/** base64 文字列 → ArrayBuffer */
export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const U8 = Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array };
  if (typeof U8.fromBase64 === 'function') {
    const u = U8.fromBase64(clean);
    return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** 入手元に応じた辞書ファイルの読み込み関数 */
export function dictLoader(source: DictSource): (name: string) => Promise<ArrayBuffer> {
  if (source.kind === 'embedded') {
    return async (name) => {
      const b64 = source.files[name];
      if (!b64) throw new Error(`${name}: 埋め込み辞書が見つかりません`);
      return base64ToArrayBuffer(b64);
    };
  }
  const base = source.url.endsWith('/') ? source.url : source.url + '/';
  return async (name) => {
    const res = await fetch(base + name);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return res.arrayBuffer();
  };
}

// kuromoji の内部オブジェクトの最小限の型
interface KTokenizer {
  tokenize(text: string): {
    surface_form: string;
    pos: string;
    reading?: string;
    pronunciation?: string;
  }[];
  viterbi_builder: { trie: { commonPrefixSearch(s: string): { k: string; v: number }[] } };
  token_info_dictionary: {
    target_map: Record<number, number[]>;
    getFeatures(id: number | string): string;
  };
}

/** 辞書ファイル群から kuromoji の Tokenizer を構築する */
export async function buildKuromoji(load: (name: string) => Promise<ArrayBuffer>): Promise<KTokenizer> {
  const bufs = await Promise.all(DICT_FILES.map(async (f) => maybeGunzip(await load(f))));
  const b = Object.fromEntries(DICT_FILES.map((f, i) => [f, bufs[i]])) as Record<(typeof DICT_FILES)[number], ArrayBuffer>;
  const dic = new DynamicDictionaries();
  dic.loadTrie(new Int32Array(b['base.dat.gz']), new Int32Array(b['check.dat.gz']));
  dic.loadTokenInfoDictionaries(
    new Uint8Array(b['tid.dat.gz']),
    new Uint8Array(b['tid_pos.dat.gz']),
    new Uint8Array(b['tid_map.dat.gz']),
  );
  dic.loadConnectionCosts(new Int16Array(b['cc.dat.gz']));
  dic.loadUnknownDictionaries(
    new Uint8Array(b['unk.dat.gz']),
    new Uint8Array(b['unk_pos.dat.gz']),
    new Uint8Array(b['unk_map.dat.gz']),
    new Uint8Array(b['unk_char.dat.gz']),
    new Uint32Array(b['unk_compat.dat.gz']),
    new Uint8Array(b['unk_invoke.dat.gz']),
  );
  return new Tokenizer(dic) as KTokenizer;
}

/** kuromoji を ReadingDictionary として使うアダプタ */
export function kuromojiDictionary(t: KTokenizer): ReadingDictionary {
  const cache = new Map<string, string[]>();
  return {
    name: 'kuromoji',
    tokenize(text: string): DictToken[] {
      return t.tokenize(text).map((x) => ({
        surface: x.surface_form,
        reading: x.reading,
        pronunciation: x.pronunciation,
        pos: x.pos,
      }));
    },
    kanjiReadings(ch: string): string[] {
      const hit = cache.get(ch);
      if (hit) return hit;
      const out = new Set<string>();
      try {
        const entries = t.viterbi_builder.trie.commonPrefixSearch(ch).filter((e) => e.k === ch);
        for (const e of entries) {
          for (const id of t.token_info_dictionary.target_map[e.v] ?? []) {
            const f = t.token_info_dictionary.getFeatures(id).split(',');
            const r = f[8];
            if (r && r !== '*' && /^[ァ-ー]+$/.test(r)) out.add(r);
          }
        }
      } catch {
        /* ignore */
      }
      const list = [...out];
      cache.set(ch, list);
      return list;
    },
  };
}
