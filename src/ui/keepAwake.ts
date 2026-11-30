// 再生中に画面がスリープしないようにする。
//  1. Screen Wake Lock API（Chrome / Edge / Safari 16.4+ など。HTTPS や file:// で利用可）
//  2. 使えない・失敗した場合は、無音・極小のループ動画を再生してスリープを防ぐ
//     （NoSleep.js の動画データを使用。MIT License, Copyright (c) Rich Tibbett）
//  3. どちらも使えない場合は 'none' を返し、画面に案内を表示する
import media from 'nosleep.js/src/media.js';

export type KeepAwakeMethod = 'wakelock' | 'video' | 'none';

type Sentinel = { release(): Promise<void>; addEventListener?(t: string, f: () => void): void };
type WakeLockNav = Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } };

let sentinel: Sentinel | null = null;
let video: HTMLVideoElement | null = null;
let wanted = false;
let method: KeepAwakeMethod = 'none';

function ensureVideo(): HTMLVideoElement {
  if (video) return video;
  const v = document.createElement('video');
  v.setAttribute('title', 'keep awake');
  v.setAttribute('playsinline', '');
  v.setAttribute('aria-hidden', 'true');
  v.muted = true;
  v.loop = true;
  v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-10px;top:-10px;';
  for (const [type, src] of [['webm', media.webm], ['mp4', media.mp4]] as const) {
    const s = document.createElement('source');
    s.src = src;
    s.type = `video/${type}`;
    v.appendChild(s);
  }
  // mp4 は 1 秒以上あるので、終わる前に巻き戻してループさせる
  v.addEventListener('timeupdate', () => {
    if (v.duration > 1 && v.currentTime > 0.5) v.currentTime = Math.random() * 0.4;
  });
  document.body.appendChild(v);
  video = v;
  return v;
}

/** スリープ防止を開始する（ユーザー操作の中から呼ぶと動画方式も確実に動く） */
export async function acquireKeepAwake(): Promise<KeepAwakeMethod> {
  wanted = true;
  if (sentinel) return (method = 'wakelock');
  const nav = navigator as WakeLockNav;
  if (nav.wakeLock && document.visibilityState === 'visible') {
    try {
      // iOS のホーム画面アプリなどで request() が解決しない場合があるため、3 秒で打ち切る
      const req = nav.wakeLock.request('screen');
      let timedOut = false;
      const s = (await Promise.race([
        req,
        new Promise((_, rej) =>
          setTimeout(() => {
            timedOut = true;
            // 遅れて取得できた場合は、使われないまま残らないよう解放する
            req.then((late) => void late.release().catch(() => undefined)).catch(() => undefined);
            rej(new Error('wakeLock timeout'));
          }, 3000),
        ),
      ])) as Sentinel;
      if (timedOut) throw new Error('wakeLock timeout');
      if (!wanted) {
        void s.release();
        return method;
      }
      sentinel = s;
      s.addEventListener?.('release', () => {
        if (sentinel === s) sentinel = null;
      });
      video?.pause();
      return (method = 'wakelock');
    } catch {
      /* 権限ポリシー・省電力モードなど → 動画方式へ */
    }
  }
  try {
    const v = ensureVideo();
    // play() の Promise が解決しないブラウザがあるため、3 秒で打ち切る
    await Promise.race([
      v.play(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('video play timeout')), 3000)),
    ]);
    if (!wanted) v.pause();
    return (method = 'video');
  } catch {
    return (method = 'none');
  }
}

export function releaseKeepAwake(): void {
  wanted = false;
  const s = sentinel;
  sentinel = null;
  void s?.release().catch(() => undefined);
  video?.pause();
}

export function keepAwakeMethod(): KeepAwakeMethod {
  return method;
}

// タブが再表示されたら Wake Lock を取り直す（非表示になると自動で解除されるため）
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (wanted && document.visibilityState === 'visible') void acquireKeepAwake();
  });
}
