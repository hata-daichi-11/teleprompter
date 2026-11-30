// 単体 HTML 版では Service Worker（PWA）を使わない（file:// では登録できないため）
export function registerSW(): () => Promise<void> {
  return async () => undefined;
}
