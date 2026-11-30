import { createStore, del, get, keys, set, type UseStore } from 'idb-keyval';

/** キー・バリュー保存先 */
export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** 深いコピー（structuredClone は iOS 15.4 未満にないため JSON で代用） */
export function deepClone<T>(v: T): T {
  if (v === undefined) return v;
  if (typeof structuredClone === 'function') return structuredClone(v);
  return JSON.parse(JSON.stringify(v)) as T;
}

export function memoryKV(): KV {
  const m = new Map<string, unknown>();
  return {
    async get<T>(k: string) {
      return deepClone(m.get(k)) as T | undefined;
    },
    async set(k, v) {
      m.set(k, deepClone(v));
    },
    async del(k) {
      m.delete(k);
    },
    async keys() {
      return [...m.keys()];
    },
  };
}

export function indexedDbKV(): KV {
  const store: UseStore = createStore('ichimoji-prompter', 'kv');
  return {
    get: <T>(k: string) => get<T>(k, store),
    set: (k, v) => set(k, v, store),
    del: (k) => del(k, store),
    keys: async () => (await keys(store)).map(String),
  };
}

export function localStorageKV(prefix = 'ichimoji:'): KV {
  return {
    async get<T>(k: string) {
      const v = localStorage.getItem(prefix + k);
      return v === null ? undefined : (JSON.parse(v) as T);
    },
    async set(k, v) {
      localStorage.setItem(prefix + k, JSON.stringify(v));
    },
    async del(k) {
      localStorage.removeItem(prefix + k);
    },
    async keys() {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(prefix)) out.push(k.slice(prefix.length));
      }
      return out;
    },
  };
}

/** IndexedDB が使えなければ localStorage、それも無理ならメモリに保存 */
export async function openBestKV(): Promise<{ kv: KV; kind: 'indexeddb' | 'localstorage' | 'memory' }> {
  try {
    if (typeof indexedDB !== 'undefined') {
      const kv = indexedDbKV();
      // file:// などで IndexedDB の応答が返らない環境があるため、時間制限を設ける
      await withTimeout((async () => {
        await kv.set('__probe', 1);
        if ((await kv.get('__probe')) !== 1) throw new Error('probe');
      })(), 3000);
      return { kv, kind: 'indexeddb' };
    }
  } catch {
    /* fallthrough */
  }
  try {
    localStorage.setItem('ichimoji:__probe', '1');
    if (localStorage.getItem('ichimoji:__probe') !== '1') throw new Error('probe');
    return { kv: localStorageKV(), kind: 'localstorage' };
  } catch {
    return { kv: memoryKV(), kind: 'memory' };
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
