import { segmentAt, type Segment } from './timing';

export type PlayState = 'idle' | 'countdown' | 'playing' | 'paused' | 'ending' | 'finished';

export interface Snapshot {
  state: PlayState;
  /** 原稿上の位置（ms） */
  position: number;
  /** 表示中の文字（-1 は無表示） */
  char: number;
  /** 表示する文字列（グループ表示のとき） */
  text?: string;
  /** カウントダウン残り（ms） */
  countdownLeft: number;
  totalMs: number;
  rate: number;
}

export interface EngineOptions {
  countdownMs: number;
  endPaddingMs: number;
  rate: number;
}

/**
 * 再生エンジン。performance.now() などの絶対時刻を基準に位置を計算するため、
 * フレームごとの誤差が累積しない。
 */
export class PlaybackEngine {
  state: PlayState = 'idle';
  private pos = 0;
  private anchorReal = 0;
  private anchorPos = 0;
  private countdownEnd = 0;
  private endAt = 0;
  private segments: Segment[] = [];
  private total = 0;
  opts: EngineOptions;

  constructor(segments: Segment[], totalMs: number, opts: EngineOptions) {
    this.opts = { ...opts };
    this.setTimeline(segments, totalMs);
  }

  get rate(): number {
    return this.opts.rate;
  }

  setTimeline(segments: Segment[], totalMs: number): void {
    this.segments = segments;
    this.total = totalMs;
    if (this.pos > totalMs) this.pos = totalMs;
  }

  /** 現在の原稿上の位置 */
  positionAt(now: number): number {
    if (this.state === 'playing') {
      return Math.min(this.total, this.anchorPos + (now - this.anchorReal) * this.opts.rate);
    }
    return this.pos;
  }

  /** 指定位置から再生（カウントダウン付き） */
  start(now: number, fromPos = 0, countdown = true): void {
    this.pos = clamp(fromPos, 0, this.total);
    if (countdown && this.opts.countdownMs > 0) {
      this.state = 'countdown';
      this.countdownEnd = now + this.opts.countdownMs;
    } else {
      this.beginPlaying(now);
    }
  }

  private beginPlaying(realStart: number): void {
    this.state = 'playing';
    this.anchorReal = realStart;
    this.anchorPos = this.pos;
  }

  pause(now: number): void {
    if (this.state === 'playing') {
      this.pos = this.positionAt(now);
      this.state = 'paused';
    } else if (this.state === 'countdown') {
      this.state = 'paused';
    }
  }

  resume(now: number, countdown: boolean): void {
    if (this.state !== 'paused') return;
    this.start(now, this.pos, countdown);
  }

  stop(): void {
    this.state = 'idle';
    this.pos = 0;
  }

  /** 位置を移動（再生中は再生を続ける） */
  seek(now: number, pos: number): void {
    const p = clamp(pos, 0, this.total);
    if (this.state === 'playing') {
      this.pos = p;
      this.beginPlaying(now);
    } else {
      this.pos = p;
      if (this.state === 'finished' || this.state === 'ending' || this.state === 'idle') this.state = 'paused';
    }
  }

  setRate(now: number, rate: number): void {
    if (this.state === 'playing') {
      this.pos = this.positionAt(now);
      this.anchorReal = now;
      this.anchorPos = this.pos;
    }
    this.opts.rate = rate;
  }

  /** 時刻を進めて状態を更新し、現在の表示内容を返す */
  update(now: number): Snapshot {
    if (this.state === 'countdown' && now >= this.countdownEnd) {
      // フレームの遅れに関係なく、カウントダウン終了時刻を再生開始時刻とする
      this.beginPlaying(this.countdownEnd);
    }
    if (this.state === 'playing') {
      const p = this.anchorPos + (now - this.anchorReal) * this.opts.rate;
      if (p >= this.total) {
        this.endAt = this.anchorReal + (this.total - this.anchorPos) / this.opts.rate + this.opts.endPaddingMs;
        this.pos = this.total;
        this.state = 'ending';
      } else {
        this.pos = p;
      }
    }
    if (this.state === 'ending' && now >= this.endAt) {
      this.state = 'finished';
    }
    const seg = this.state === 'countdown' || this.state === 'ending' || this.state === 'finished' ? -1 : segmentAt(this.segments, this.pos);
    return {
      state: this.state,
      position: this.pos,
      char: seg >= 0 ? this.segments[seg].char : -1,
      text: seg >= 0 ? this.segments[seg].text : undefined,
      countdownLeft: this.state === 'countdown' ? Math.max(0, this.countdownEnd - now) : 0,
      totalMs: this.total,
      rate: this.opts.rate,
    };
  }

  /** 位置 pos 以前で最後に表示された文字の表示順の番号 */
  ordinalAt(pos: number, order: number[], starts: Map<number, number>): number {
    let lo = 0;
    let hi = order.length - 1;
    let ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((starts.get(order[mid]) ?? 0) <= pos + 0.001) {
        ans = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return ans;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
