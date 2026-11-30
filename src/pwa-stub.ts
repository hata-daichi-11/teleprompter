// 単体 HTML 版では Service Worker（PWA）を使わない（file:// では登録できないため）
export function registerSW(_options?: unknown): (reload?: boolean) => Promise<void> {
  return async () => undefined;
}
