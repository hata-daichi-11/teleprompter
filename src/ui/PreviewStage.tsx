import { useEffect, useRef, useState } from 'react';
import type { DisplaySettings } from '../core/types';
import { hexAlpha } from './PlayerScreen';
import { TIME_BOTTOM_OFFSET, charBoxStyle, positionBounds, timeBoxStyle } from './stageStyle';

/**
 * 再生画面の縮小プレビュー。画面の縦横比を再現し、ドラッグで文字位置を変更できる。
 */
export function PreviewStage({
  display,
  sample,
  onChange,
  timeText = '00:23 / 01:00',
}: {
  display: DisplaySettings;
  sample: string;
  onChange: (patch: Partial<DisplaySettings>) => void;
  timeText?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const aspect = vp.h / vp.w;
  // 縦長の画面では高さを抑える
  const maxH = 360;
  const w = Math.min(width, maxH / aspect);
  const scale = w / vp.w;
  const drag = useRef<{ id: number } | null>(null);

  const setFromEvent = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const b = positionBounds(display, rect.width, rect.height, scale);
    const cl = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v)) * 10) / 10;
    onChange({
      posX: cl(((e.clientX - rect.left) / rect.width) * 100, b.minX, b.maxX),
      posY: cl(((e.clientY - rect.top) / rect.height) * 100, b.minY, b.maxY),
    });
  };

  return (
    <div ref={ref} className="w-full">
      <div
        className="relative mx-auto cursor-crosshair overflow-hidden rounded-lg ring-1 ring-neutral-400"
        style={{ width: w, height: w * aspect, background: display.background, touchAction: 'none' }}
        onPointerDown={(e) => {
          drag.current = { id: e.pointerId };
          e.currentTarget.setPointerCapture(e.pointerId);
          setFromEvent(e);
        }}
        onPointerMove={(e) => {
          if (drag.current?.id === e.pointerId) setFromEvent(e);
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        data-testid="preview-stage"
        role="application"
        aria-label="プレビュー（ドラッグで文字位置を変更）"
      >
        <div className="pointer-events-none absolute inset-y-0 w-px bg-sky-400/40" style={{ left: `${display.posX}%` }} />
        <div className="pointer-events-none absolute inset-x-0 h-px bg-sky-400/40" style={{ top: `${display.posY}%` }} />
        <div style={charBoxStyle(display, scale, vp.w)} data-testid="preview-char">{sample}</div>
        {display.showTime && (
          <div
            style={{
              ...timeBoxStyle(display.timePosition, scale, display.timePosition.startsWith('bottom') ? TIME_BOTTOM_OFFSET : 0),
              opacity: display.timeOpacity,
              color: display.color,
              fontSize: display.timeFontSize * scale,
            }}
            className="tabular-nums"
          >
            <div className="font-semibold leading-tight">{timeText}</div>
            {display.showProgress && (
              <div
                className="mt-0.5 overflow-hidden rounded-full"
                style={{ height: Math.max(1, 4 * scale), width: Math.max(120, display.timeFontSize * 11) * scale, background: hexAlpha(display.color, 0.25) }}
              >
                <div className="h-full" style={{ width: '38%', background: display.color }} />
              </div>
            )}
          </div>
        )}
      </div>
      <p className="mt-1 text-center text-xs text-neutral-500">
        この端末の画面比率でのプレビュー。タップ・ドラッグで文字の中心位置を変更できます。
      </p>
    </div>
  );
}
