import type { DictSource } from './kuromojiDict';

/**
 * 辞書の入手元を決める。単体 HTML 版では
 * <script type="application/octet-stream" data-kuromoji-dict="base.dat.gz">base64…</script>
 * の形で辞書が埋め込まれているので、それを使う。
 */
export function detectDictSource(defaultUrl: string): DictSource {
  const els = document.querySelectorAll<HTMLScriptElement>('script[data-kuromoji-dict]');
  if (els.length === 0) return { kind: 'url', url: defaultUrl };
  const files: Record<string, string> = {};
  els.forEach((el) => {
    files[el.dataset.kuromojiDict!] = el.textContent ?? '';
    el.remove(); // DOM から外してメモリを節約
  });
  return { kind: 'embedded', files };
}
