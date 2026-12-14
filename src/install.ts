// ホーム画面への追加（PWA のインストール）。
// Android の Chrome などは beforeinstallprompt を出すので、それを取っておいてボタンから使う。
// iPhone・iPad の Safari にはこの仕組みがないため、共有メニューからの手順を案内する。
import { IS_FILE_PROTOCOL, SINGLE_FILE } from './buildInfo';
import { diag } from './diagnostics';
import { isIOS, isStandalone } from './platform';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallKind = 'prompt' | 'ios-safari' | 'ios-other' | null;

const DISMISS_KEY = 'ichimoji:install-dismissed';
let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

export function initInstall(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // ブラウザ既定のミニバーではなく、アプリ内のボタンから出す
    deferred = e as BeforeInstallPromptEvent;
    diag('info', 'pwa', 'ホーム画面に追加できる状態です');
    notify();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    diag('info', 'pwa', 'ホーム画面に追加されました');
    notify();
  });
}

export function subscribeInstall(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** いま案内できる追加方法（不要なら null） */
export function installKind(): InstallKind {
  if (SINGLE_FILE || IS_FILE_PROTOCOL || installed || isStandalone()) return null;
  if (deferred) return 'prompt';
  if (isIOS()) {
    // iOS 16.4 以降は Chrome などからも追加できるが、手順が分かりやすい Safari を案内する
    const ua = navigator.userAgent;
    return /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua) ? 'ios-other' : 'ios-safari';
  }
  return null;
}

/** ブラウザのインストール確認を出す */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null;
  await e.prompt();
  const { outcome } = await e.userChoice;
  diag('info', 'pwa', `ホーム画面への追加: ${outcome}`);
  notify();
  return outcome === 'accepted';
}

export function installDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissInstall(): void {
  try {
    localStorage.setItem(DISMISS_KEY, '1');
  } catch {
    /* ignore */
  }
  notify();
}

/** 設定画面などから案内を再表示する */
export function resetInstallDismissed(): void {
  try {
    localStorage.removeItem(DISMISS_KEY);
  } catch {
    /* ignore */
  }
  notify();
}
