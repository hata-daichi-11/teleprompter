import type { CSSProperties } from 'react';
import { FONT_STACKS } from '../core/defaults';
import type { DisplaySettings, TimePosition } from '../core/types';

/** 経過時間を下部に表示するとき、操作ボタンと重ならないよう空ける高さ（px） */
export const TIME_BOTTOM_OFFSET = 150;

/** 文字表示枠の一辺（フォントサイズに対する倍率）。枠は文字によらず固定。 */
export const BOX_RATIO = 1.3;

/** 画面の端から確保する余白（px） */
const EDGE_MARGIN = 8;

/**
 * 文字表示枠の大きさ。枠は「最大同時表示文字数」を基準に確保し、表示中の文字数
 * （1〜3 文字）によらず固定する。設定した文字サイズでは画面の幅に収まらない場合だけ、
 * 画面幅に合わせた文字サイズにする（表示中の文字数では変えない）。
 * @param stageWidth 表示領域の幅（px・縮小前）。省略時は収まるかを考慮しない
 */
export function boxMetrics(d: DisplaySettings, stageWidth?: number) {
  const n = d.maxChars ?? 1;
  const ls = d.letterSpacing ?? 0;
  const widthEm = n * (1 + ls) + (BOX_RATIO - 1);
  let font = d.fontSize;
  if (stageWidth && stageWidth > 0) {
    const fit = (stageWidth - EDGE_MARGIN * 2) / widthEm;
    if (font > fit) font = Math.max(8, Math.floor(fit));
  }
  return { font, width: font * widthEm, height: font * BOX_RATIO, fitted: font < d.fontSize };
}

/**
 * 文字表示枠のスタイル。枠の大きさ・位置は表示する文字によらず固定で、
 * 文字（グループ）は枠の中央に配置されるため、文字数・文字幅が違っても中心座標は動かない。
 */
export function charBoxStyle(d: DisplaySettings, scale = 1, stageWidth?: number): CSSProperties {
  const m = boxMetrics(d, stageWidth);
  const w = m.width * scale;
  const h = m.height * scale;
  const ls = d.letterSpacing ?? 0;
  return {
    position: 'absolute',
    // 画面の向きや大きさが変わっても文字枠が画面外にはみ出さないよう制限する
    left: `clamp(${w / 2}px, ${d.posX}%, calc(100% - ${w / 2}px))`,
    top: `clamp(${h / 2}px, ${d.posY}%, calc(100% - ${h / 2}px))`,
    width: `${w}px`,
    height: `${h}px`,
    marginLeft: `${-w / 2}px`,
    marginTop: `${-h / 2}px`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    whiteSpace: 'pre',
    overflow: 'visible',
    fontSize: `${m.font * scale}px`,
    lineHeight: 1,
    // 文字間隔は各文字の後ろに付くため、左にも同じ幅を空けて中心をそろえる
    letterSpacing: ls ? `${ls}em` : undefined,
    paddingLeft: ls ? `${ls}em` : undefined,
    boxSizing: 'border-box',
    fontFamily: FONT_STACKS[d.fontFamily] ?? FONT_STACKS.sans,
    fontWeight: d.fontWeight,
    color: d.color,
    pointerEvents: 'none',
    userSelect: 'none',
    fontKerning: 'none',
    fontFeatureSettings: '"palt" 0',
  };
}

export function timeBoxStyle(pos: TimePosition, scale = 1, bottomOffset = 0): CSSProperties {
  const s: CSSProperties = { position: 'absolute', pointerEvents: 'none' };
  const pad = 12 * scale;
  if (pos.startsWith('top')) s.top = `calc(env(safe-area-inset-top, 0px) * ${scale} + ${pad}px)`;
  else s.bottom = `calc(env(safe-area-inset-bottom, 0px) * ${scale} + ${pad + bottomOffset * scale}px)`;
  if (pos.endsWith('left')) {
    s.left = `calc(env(safe-area-inset-left, 0px) * ${scale} + ${pad}px)`;
    s.textAlign = 'left';
  } else if (pos.endsWith('right')) {
    s.right = `calc(env(safe-area-inset-right, 0px) * ${scale} + ${pad}px)`;
    s.textAlign = 'right';
  } else {
    s.left = '50%';
    s.transform = 'translateX(-50%)';
    s.textAlign = 'center';
  }
  return s;
}

/** 文字枠が画面内に収まる座標（%）の範囲 */
export function positionBounds(d: DisplaySettings, stageW: number, stageH: number, scale = 1) {
  const m = boxMetrics(d, stageW / (scale || 1));
  const hx = (m.width * scale) / 2;
  const hy = (m.height * scale) / 2;
  const bx = Math.min(50, (hx / Math.max(1, stageW)) * 100);
  const by = Math.min(50, (hy / Math.max(1, stageH)) * 100);
  return { minX: bx, maxX: 100 - bx, minY: by, maxY: 100 - by };
}
