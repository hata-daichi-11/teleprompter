import { useEffect, useRef, useState } from 'react';
import { acquireKeepAwake, releaseKeepAwake, type KeepAwakeMethod } from './keepAwake';

/**
 * 表示中はスリープを防ぐ（Wake Lock API → 無音動画 → 非対応の順に試す）。
 * 使えた方式を返す（判定中は null）。
 */
export function useWakeLock(active: boolean): KeepAwakeMethod | null {
  const [m, setM] = useState<KeepAwakeMethod | null>(null);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    try {
      void acquireKeepAwake()
        .then((r) => {
          if (!disposed) setM(r);
        })
        .catch(() => {
          if (!disposed) setM('none');
        });
    } catch {
      setM('none');
    }
    return () => {
      disposed = true;
      try {
        releaseKeepAwake();
      } catch {
        /* ignore */
      }
    };
  }, [active]);
  return m;
}

type FsDoc = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };

export function fullscreenSupported(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenEnabled || d.webkitFullscreenEnabled);
}

export function isFullscreen(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenElement || d.webkitFullscreenElement);
}

export async function toggleFullscreen(): Promise<void> {
  const d = document as FsDoc;
  const el = document.documentElement as FsEl;
  try {
    if (isFullscreen()) {
      if (d.exitFullscreen) await d.exitFullscreen();
      else d.webkitExitFullscreen?.();
    } else if (el.requestFullscreen) {
      await el.requestFullscreen({ navigationUI: 'hide' });
    } else {
      el.webkitRequestFullscreen?.();
    }
  } catch {
    /* ignore */
  }
}

/** 値が変わってから delay ms 後にコールバックを呼ぶ */
export function useDebouncedEffect(fn: () => void, deps: unknown[], delay: number): void {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    const t = setTimeout(() => fnRef.current(), delay);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** 再生中のページスクロール・ズーム・引っ張り更新を防ぐ */
export function useScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const html = document.documentElement;
    html.classList.add('scroll-locked');
    const prevent = (e: TouchEvent) => {
      if (e.touches.length > 1 || (e.target as HTMLElement)?.closest?.('[data-allow-scroll]') == null) e.preventDefault();
    };
    document.addEventListener('touchmove', prevent, { passive: false });
    return () => {
      html.classList.remove('scroll-locked');
      document.removeEventListener('touchmove', prevent);
    };
  }, [active]);
}
