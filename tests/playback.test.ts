import { describe, expect, it } from 'vitest';
import { PlaybackEngine } from '../src/core/playback';
import type { Segment } from '../src/core/timing';

// 0:あ(0-100) 1:無(100-600) 2:い(600-700) 3:う(700-1000)
const segs: Segment[] = [
  { start: 0, end: 100, char: 0 },
  { start: 100, end: 600, char: -1 },
  { start: 600, end: 700, char: 2 },
  { start: 700, end: 1000, char: 3 },
];
const mk = (rate = 1) => new PlaybackEngine(segs, 1000, { countdownMs: 3000, endPaddingMs: 1000, rate });

describe('再生エンジン', () => {
  it('カウントダウン後に再生が始まり、絶対時刻で文字が決まる', () => {
    const e = mk();
    e.start(10_000);
    expect(e.update(10_500).state).toBe('countdown');
    expect(e.update(10_500).countdownLeft).toBe(2500);
    // カウントダウン終了時刻は 13000。フレームが遅れても位置は 13000 基準
    const s = e.update(13_050);
    expect(s.state).toBe('playing');
    expect(s.position).toBe(50);
    expect(s.char).toBe(0);
    expect(e.update(13_300).char).toBe(-1);
    expect(e.update(13_650).char).toBe(2);
    expect(e.update(13_800).char).toBe(3);
  });

  it('フレーム間隔に関係なく誤差が累積しない', () => {
    const a = mk();
    const b = mk();
    a.start(0, 0, false);
    b.start(0, 0, false);
    let t = 0;
    while (t < 690) {
      t += 16.6667;
      a.update(t);
    }
    b.update(t);
    expect(a.update(t).position).toBe(b.update(t).position);
  });

  it('一時停止・再開で再生時間がずれない', () => {
    const e = mk();
    e.start(0, 0, false);
    e.update(300);
    e.pause(400);
    expect(e.update(5000).position).toBe(400);
    expect(e.state).toBe('paused');
    e.resume(10_000, false);
    expect(e.update(10_250).position).toBe(650);
    // 再開時にカウントダウンする場合
    e.pause(10_250);
    e.resume(20_000, true);
    expect(e.update(21_000).position).toBe(650);
    expect(e.update(23_100).position).toBe(750);
  });

  it('終了後の余白時間の後に finished になる', () => {
    const e = mk();
    e.start(0, 0, false);
    expect(e.update(1000).state).toBe('ending');
    expect(e.update(1999).state).toBe('ending');
    expect(e.update(2000).state).toBe('finished');
  });

  it('任意の位置から再生・数文字戻る', () => {
    const e = mk();
    e.start(0, 600, false);
    expect(e.update(50).char).toBe(2);
    const order = [0, 2, 3];
    const starts = new Map([[0, 0], [2, 600], [3, 700]]);
    const pos = e.positionAt(150);
    expect(e.ordinalAt(pos, order, starts)).toBe(2);
    e.seek(150, starts.get(order[Math.max(0, 2 - 2)])!);
    expect(e.update(160).char).toBe(0);
    expect(e.state).toBe('playing');
  });

  it('再生速度を変えても位置が連続する', () => {
    const e = mk();
    e.start(0, 0, false);
    e.update(200);
    e.setRate(200, 2);
    expect(e.update(300).position).toBe(400);
    expect(e.rate).toBe(2);
  });

  it('停止で先頭に戻る', () => {
    const e = mk();
    e.start(0, 0, false);
    e.update(500);
    e.stop();
    expect(e.update(600)).toMatchObject({ state: 'idle', position: 0 });
  });
});
