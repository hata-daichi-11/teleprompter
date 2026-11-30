// Service Worker（PWA）の登録と更新。
// 新しいバージョンが公開されたら、再生中を除いてすぐに適用して再読み込みする
// （再生中は終了後に適用）。古い HTML と新しい JS が混ざらないよう、
// 更新はページ全体の再読み込みで行う。
// Service Worker 自体は skipWaiting で即時に有効化するので、旧版（自動更新方式）の
// ページからも確実に新版へ切り替わる。
import { registerSW } from 'virtual:pwa-register';
import { IS_FILE_PROTOCOL, SINGLE_FILE } from './buildInfo';
import { diag, errorText, setDiagState } from './diagnostics';

let updateSW: ((reload?: boolean) => Promise<void>) | null = null;
let pending = false;
let blocked = false;
let beforeUpdate: (() => Promise<void>) | null = null;
let registration: ServiceWorkerRegistration | undefined;

export function initPwa(): void {
  if (SINGLE_FILE || IS_FILE_PROTOCOL || !import.meta.env.PROD) {
    setDiagState('Service Worker', SINGLE_FILE || IS_FILE_PROTOCOL ? '使用しない（単体HTML版）' : '使用しない（開発版）');
    return;
  }
  if (!('serviceWorker' in navigator)) {
    setDiagState('Service Worker', '非対応');
    return;
  }
  // 新しい Service Worker が有効になり、このページの制御を引き継いだら再読み込みする
  // （初回のインストール時は除く）。再生中は終了するまで待つ。
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    pending = true;
    setDiagState('Service Worker', '新しいバージョンに切り替わりました');
    diag('info', 'sw', '新しいバージョンの Service Worker に切り替わりました');
    void applyUpdateIfPossible();
  });
  try {
    updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        pending = true;
        setDiagState('Service Worker', '新しいバージョンを検出');
        diag('info', 'sw', '新しいバージョンを検出しました');
        void applyUpdateIfPossible();
      },
      onOfflineReady() {
        setDiagState('Service Worker', 'オフライン利用の準備完了');
        diag('info', 'sw', 'オフラインで利用できる状態になりました');
      },
      onRegisteredSW(url, reg) {
        registration = reg;
        setDiagState('Service Worker', navigator.serviceWorker.controller ? `登録済み・制御中（${url.split('/').pop()}）` : `登録済み（${url.split('/').pop()}）`);
        // 開いたままでも更新を確認する
        setInterval(() => void reg?.update().catch(() => undefined), 30 * 60 * 1000);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') void reg?.update().catch(() => undefined);
        });
      },
      onRegisterError(e) {
        setDiagState('Service Worker', '登録失敗');
        diag('warn', 'sw', `登録に失敗: ${errorText(e)}`);
      },
    });
  } catch (e) {
    diag('warn', 'sw', `登録処理で例外: ${errorText(e)}`);
  }
}

/** 再生中など、再読み込みしてほしくない間は true にする */
export function setUpdateBlocked(b: boolean): void {
  blocked = b;
  if (!b) void applyUpdateIfPossible();
}

/** 更新の直前に呼ぶ処理（未保存の原稿の保存など） */
export function setBeforeUpdate(fn: (() => Promise<void>) | null): void {
  beforeUpdate = fn;
}

let reloading = false;

async function applyUpdateIfPossible(): Promise<void> {
  if (!pending || blocked || reloading) return;
  pending = false;
  reloading = true;
  diag('info', 'sw', '新しいバージョンを適用して再読み込みします');
  try {
    await beforeUpdate?.();
  } catch (e) {
    diag('warn', 'sw', `更新前の保存に失敗: ${errorText(e)}`);
  }
  if (registration?.waiting && updateSW) {
    // 待機中の Service Worker があれば有効化してから再読み込み
    await updateSW(true);
  } else {
    location.reload();
  }
}

/** 診断画面の「更新を確認」 */
export async function checkForUpdate(): Promise<string> {
  if (!registration) return 'Service Worker は登録されていません';
  try {
    await registration.update();
    return registration.waiting || registration.installing ? '新しいバージョンを取得しています' : '最新版です';
  } catch (e) {
    return `確認に失敗しました: ${errorText(e)}`;
  }
}
