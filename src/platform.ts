// 端末・表示モードの判定（スマートフォン向けの動作の切り替えに使う）

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  // iPadOS 13 以降は Mac と同じ UA なので、タッチ対応で見分ける
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function isAndroid(): boolean {
  return typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent);
}

/** スマートフォン・タブレット */
export function isMobile(): boolean {
  return isIOS() || isAndroid() || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820);
}

/** ホーム画面から起動したアプリ（standalone）として表示しているか */
export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  try {
    return !!nav.standalone || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
  } catch {
    return false;
  }
}
