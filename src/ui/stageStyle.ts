import type { CSSProperties } from 'react';
import { FONT_STACKS } from '../core/defaults';
import type { DisplaySettings, TimePosition } from '../core/types';

/** 経過時間を下部に表示するとき、操作ボタンと重ならないよう空ける高さ（px） */
export const TIME_BOTTOM_OFFSET = 150;

/** 文字表示枠の一辺（フォントサイズに対する倍率）。枠は文字によらず固定。 */
export const BOX_RATIO = 1.3;

/**
 * 文字表示枠のスタイル。枠の大きさ・位置は表示する文字によらず固定で、
 * 文字は枠の中央に配置されるため、文字幅が違っても中心座標は動かない。
 */
export function charBoxStyle(d: DisplaySettings, scale = 1): CSSProperties {
  const size = d.fontSize * scale * BOX_RATIO;
  return {
    position: 'absolute',
    // 画面の向きや大きさが変わっても文字枠が画面外にはみ出さないよう制限する
    left: `clamp(${size / 2}px, ${d.posX}%, calc(100% - ${size / 2}px))`,
    top: `clamp(${size / 2}px, ${d.posY}%, calc(100% - ${size / 2}px))`,
    width: `${size}px`,
    height: `${size}px`,
    marginLeft: `${-size / 2}px`,
    marginTop: `${-size / 2}px`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    whiteSpace: 'pre',
    overflow: 'visible',
    fontSize: `${d.fontSize * scale}px`,
    lineHeight: 1,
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
  const half = (d.fontSize * scale * BOX_RATIO) / 2;
  const bx = Math.min(50, (half / Math.max(1, stageW)) * 100);
  const by = Math.min(50, (half / Math.max(1, stageH)) * 100);
  return { minX: bx, maxX: 100 - bx, minY: by, maxY: 100 - by };
}
