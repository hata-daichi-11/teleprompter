// 診断ログ：スマートフォン上でも不具合の原因を調べられるように、
// 起動・辞書・再生・エラーの記録を保持する（直近 300 件。localStorage に保存し、
// 強制終了・再読み込みのあとでも前回の記録を確認できる）。

export type DiagLevel = 'info' | 'warn' | 'error';

export interface DiagEntry {
  /** 起動からの経過時間（ms） */
  t: number;
  /** 時刻（ISO） */
  at: string;
  level: DiagLevel;
  cat: string;
  msg: string;
}

const KEY = 'ichimoji:diag';
const PREV_KEY = 'ichimoji:diag-prev';
const MAX = 300;

declare const __APP_VERSION__: string;
declare const __BUILD_TIME__: string;

export const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
export const BUILD_TIME: string = typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : '';

const entries: DiagEntry[] = [];
const state: Record<string, string> = {};
const listeners = new Set<() => void>();
let previous: { entries: DiagEntry[]; cleanExit: boolean } | null = null;
let saveTimer: number | undefined;

function safeLocal(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function persist() {
  if (saveTimer !== undefined) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    try {
      safeLocal()?.setItem(KEY, JSON.stringify({ entries: entries.slice(-MAX), cleanExit: false, version: APP_VERSION }));
    } catch {
      /* 容量不足・プライベートモードなど */
    }
  }, 500) as unknown as number;
}

function notify() {
  for (const l of listeners) {
    try {
      l();
    } catch {
      /* ignore */
    }
  }
}

export function diag(level: DiagLevel, cat: string, msg: string): void {
  const e: DiagEntry = { t: Math.round(performance.now()), at: new Date().toISOString(), level, cat, msg: String(msg).slice(0, 2000) };
  entries.push(e);
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
  if (level !== 'info' && typeof console !== 'undefined') {
    (level === 'error' ? console.error : console.warn)(`[${cat}] ${msg}`);
  }
  persist();
  notify();
}

/** 現在の状態（辞書・再生エンジンなど）を記録する */
export function setDiagState(key: string, value: string): void {
  if (state[key] === value) return;
  state[key] = value;
  notify();
}

export function getDiagState(): Record<string, string> {
  return { ...state };
}

export function getDiagEntries(): DiagEntry[] {
  return entries.slice();
}

export function getPreviousSession() {
  return previous;
}

export function clearDiag(): void {
  entries.length = 0;
  previous = null;
  try {
    safeLocal()?.removeItem(KEY);
    safeLocal()?.removeItem(PREV_KEY);
  } catch {
    /* ignore */
  }
  notify();
}

export function subscribeDiag(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function errorText(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}${e.stack ? '\n' + e.stack.split('\n').slice(0, 4).join('\n') : ''}`;
  try {
    return typeof e === 'string' ? e : JSON.stringify(e);
  } catch {
    return String(e);
  }
}

let installed = false;

/** 起動時に一度だけ呼ぶ：グローバルなエラー捕捉と、前回の記録の読み込み */
export function installDiagnostics(): void {
  if (installed) return;
  installed = true;
  try {
    const raw = safeLocal()?.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as { entries: DiagEntry[]; cleanExit: boolean };
      previous = { entries: p.entries ?? [], cleanExit: !!p.cleanExit };
      safeLocal()?.setItem(PREV_KEY, raw);
    }
  } catch {
    /* ignore */
  }
  // index.html のインラインスクリプトが起動前に捕捉したエラー
  const boot = (window as unknown as { __bootErrors?: string[] }).__bootErrors;
  if (boot?.length) for (const m of boot) diag('error', 'boot', m);
  window.addEventListener('error', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target && target !== (window as unknown as HTMLElement) && (target as HTMLScriptElement).src) {
      diag('error', 'load', `読み込み失敗: ${(target as HTMLScriptElement).src}`);
      return;
    }
    diag('error', 'js', `${ev.message} (${ev.filename?.split('/').pop() ?? ''}:${ev.lineno}:${ev.colno})`);
  }, true);
  window.addEventListener('unhandledrejection', (ev) => diag('error', 'promise', errorText(ev.reason)));
  const markExit = () => {
    try {
      safeLocal()?.setItem(KEY, JSON.stringify({ entries: entries.slice(-MAX), cleanExit: true, version: APP_VERSION }));
    } catch {
      /* ignore */
    }
  };
  window.addEventListener('pagehide', markExit);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') markExit();
    diag('info', 'page', `visibility: ${document.visibilityState}`);
  });
  diag('info', 'boot', `起動 v${APP_VERSION} ${BUILD_TIME} ${location.protocol}//${location.host}${location.pathname}`);
  if (previous && !previous.cleanExit && previous.entries.length) {
    diag('warn', 'boot', '前回はページが正常に閉じられずに終了しました（メモリ不足による強制終了などの可能性）。前回のログを診断画面で確認できます。');
  }
}

/** ブラウザ・機能の情報 */
export function environmentInfo(): Record<string, string> {
  const nav = navigator as Navigator & { deviceMemory?: number; standalone?: boolean; wakeLock?: unknown };
  const yes = (b: unknown) => (b ? '対応' : '非対応');
  const mm = (q: string) => {
    try {
      return matchMedia(q).matches;
    } catch {
      return false;
    }
  };
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const iosVer = /OS (\d+)_(\d+)/.exec(nav.userAgent);
  return {
    'アプリのバージョン': `${APP_VERSION}${BUILD_TIME ? `（${BUILD_TIME}）` : ''}`,
    'URL': location.href.split('#')[0],
    'User-Agent': nav.userAgent,
    'iOS': ios ? (iosVer ? `${iosVer[1]}.${iosVer[2]}` : 'iPadOS/不明') : '—',
    '表示モード': mm('(display-mode: standalone)') || nav.standalone ? 'ホーム画面アプリ（standalone）' : 'ブラウザ',
    '画面': `${innerWidth}×${innerHeight} / DPR ${devicePixelRatio} / タッチ点 ${nav.maxTouchPoints}`,
    '端末メモリ': nav.deviceMemory ? `${nav.deviceMemory} GB` : '不明',
    'オンライン': nav.onLine ? 'はい' : 'いいえ',
    'Web Worker': yes(typeof Worker !== 'undefined'),
    'Service Worker': yes('serviceWorker' in navigator),
    'Service Worker の制御': navigator.serviceWorker?.controller ? '制御中' : 'なし',
    'IndexedDB': yes(typeof indexedDB !== 'undefined'),
    'Wake Lock API': yes(nav.wakeLock),
    '全画面 API': yes(document.fullscreenEnabled || (document as unknown as { webkitFullscreenEnabled?: boolean }).webkitFullscreenEnabled),
    'Pointer Events': yes(typeof PointerEvent !== 'undefined'),
    'structuredClone': yes(typeof structuredClone !== 'undefined'),
  };
}

/** コピー用のテキスト */
export function diagnosticsReport(extra: Record<string, string> = {}): string {
  const lines: string[] = ['# 一文字プロンプター 診断情報', `作成: ${new Date().toISOString()}`, ''];
  lines.push('## 環境');
  let env: Record<string, string> = {};
  try {
    env = environmentInfo();
  } catch (e) {
    env = { '環境情報': `取得できません: ${errorText(e)}` };
  }
  for (const [k, v] of Object.entries({ ...env, ...extra })) lines.push(`${k}: ${v}`);
  lines.push('', '## 状態');
  for (const [k, v] of Object.entries(getDiagState())) lines.push(`${k}: ${v}`);
  lines.push('', '## ログ（今回）');
  for (const e of entries) lines.push(fmtEntry(e));
  if (previous?.entries.length) {
    lines.push('', `## ログ（前回・${previous.cleanExit ? '正常終了' : '異常終了の可能性'}）`);
    for (const e of previous.entries.slice(-100)) lines.push(fmtEntry(e));
  }
  return lines.join('\n');
}

export function fmtEntry(e: DiagEntry): string {
  return `${(e.t / 1000).toFixed(1).padStart(7)}s ${e.level.toUpperCase().padEnd(5)} [${e.cat}] ${e.msg}`;
}

/** Service Worker とキャッシュを消去して再読み込み（原稿データ＝IndexedDB は消さない） */
export async function clearCachesAndReload(): Promise<void> {
  diag('info', 'sw', 'キャッシュを消去して再読み込みします');
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
  } catch (e) {
    diag('warn', 'sw', errorText(e));
  }
  try {
    if (typeof caches !== 'undefined') for (const k of await caches.keys()) await caches.delete(k);
  } catch (e) {
    diag('warn', 'sw', errorText(e));
  }
  location.reload();
}
