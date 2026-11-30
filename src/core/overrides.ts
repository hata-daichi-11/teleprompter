import { splitGraphemes } from './text';
import type { Overrides } from './types';

/**
 * 原稿の編集に合わせて文字ごとの設定を移動する。
 * 変更前後で一致する先頭部分・末尾部分の文字に付いた設定は保持し、
 * 変更された範囲の文字の設定は破棄する。
 */
export function remapOverrides(oldText: string, newText: string, overrides: Overrides): Overrides {
  const keys = Object.keys(overrides);
  if (keys.length === 0 || oldText === newText) return overrides;
  const a = splitGraphemes(oldText).map((g) => g.ch);
  const b = splitGraphemes(newText).map((g) => g.ch);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  const shift = b.length - a.length;
  const out: Overrides = {};
  for (const k of keys) {
    const i = Number(k);
    if (i < p) out[i] = overrides[i];
    else if (i >= a.length - q) out[i + shift] = overrides[i];
  }
  return out;
}

/** 空の設定項目を取り除く */
export function cleanOverride<T extends object>(ov: T): T | undefined {
  const entries = Object.entries(ov).filter(([, v]) => v !== undefined && v !== false && !(typeof v === 'number' && Number.isNaN(v)));
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}
