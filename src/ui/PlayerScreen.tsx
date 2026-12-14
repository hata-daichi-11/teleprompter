import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatTime } from '../core/format';
import { PlaybackEngine, type PlayState } from '../core/playback';
import type { TimingResult } from '../core/timing';
import type { CharInfo, DisplaySettings, TimeMode, TimingSettings } from '../core/types';
import { fullscreenSupported, toggleFullscreen, useScrollLock, useWakeLock } from './hooks';
import { acquireKeepAwake, type KeepAwakeMethod } from './keepAwake';
import { diag, errorText, setDiagState } from '../diagnostics';
import { IconBack, IconEdit, IconFullscreen, IconMic, IconMove, IconPause, IconPlay, IconRestart, IconStop } from './icons';
import { RecordingSession, type RawTake } from '../audio/session';
import type { TranscribeMode } from '../audio/speech';
import { TIME_BOTTOM_OFFSET, charBoxStyle, positionBounds, timeBoxStyle } from './stageStyle';

/** これ以上フレームが空いたら正確な再生が保証できないとみなして一時停止 */
const HICCUP_MS = 1500;
/** 操作ボタンを表示した直後のタップを、表示のためのタップとして無視する時間 */
const REVEAL_GUARD_MS = 350;
const CONTROLS_HIDE_MS = 2500;
const RATES = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.75, 2];

export interface PlayerProps {
  infos: CharInfo[];
  timing: TimingResult;
  display: DisplaySettings;
  timingSettings: TimingSettings;
  targetMs: number;
  mode: TimeMode;
  /** この文字から再生（null で先頭から） */
  startChar: number | null;
  autoStart?: boolean;
  onExit: () => void;
  onDisplayChange: (patch: Partial<DisplaySettings>) => void;
  onRateChange: (rate: number) => void;
  /** 再生開始と同時に録音を始めたセッション（編集画面の再生ボタンの操作の中で作ったもの） */
  session?: RecordingSession | null;
  /** 録音機能を使えるか */
  recordingAvailable?: boolean;
  /** 先頭からの再生（最初から・停止後の再生）のたびに録音する */
  recordOnPlay?: boolean;
  transcribe?: TranscribeMode;
  /** 録音を 1 回分終えたとき */
  onTake?: (raw: RawTake) => void;
}

export function PlayerScreen(props: PlayerProps) {
  const { infos, timing, display, timingSettings: ts } = props;
  const charRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLDivElement>(null);
  const remainRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const engineRef = useRef<PlaybackEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new PlaybackEngine(timing.segments, timing.totalMs, {
      countdownMs: ts.countdownSec * 1000,
      endPaddingMs: ts.endPaddingSec * 1000,
      rate: ts.playbackRate,
    });
  }
  const engine = engineRef.current;

  const [state, setState] = useState<PlayState>('idle');
  const [rate, setRate] = useState(ts.playbackRate);
  const [notice, setNotice] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  // 画面幅（向きの変更に追従）。文字枠が画面からはみ出さないよう文字サイズの上限に使う
  const [stageWidth, setStageWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setStageWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);
  const [awake, setAwake] = useState(true);
  const awakeTimer = useRef<number | undefined>(undefined);

  // 最新の値をループから参照するための ref
  const live = useRef({ infos, timing, targetMs: props.targetMs, mode: props.mode, adjusting, display });
  live.current = { infos, timing, targetMs: props.targetMs, mode: props.mode, adjusting, display };

  useEffect(() => {
    engine.setTimeline(timing.segments, timing.totalMs);
    engine.opts.countdownMs = ts.countdownSec * 1000;
    engine.opts.endPaddingMs = ts.endPaddingSec * 1000;
  }, [engine, timing, ts.countdownSec, ts.endPaddingSec]);

  const starts = useMemo(() => new Map(timing.chars.map((c) => [c.i, c.start])), [timing]);

  const startPos = useMemo(() => {
    if (props.startChar == null) return 0;
    const c = timing.chars.find((x) => x.i >= props.startChar! && x.displayed);
    if (!c) return 0;
    // 最大 2・3 文字表示では、その文字を含むグループの先頭から
    return timing.groups[c.group]?.start ?? c.start;
  }, [props.startChar, timing]);

  const isRunning = state === 'playing' || state === 'countdown';
  const initialAwake = useWakeLock(true);
  const [awakeRetry, setAwakeRetry] = useState<KeepAwakeMethod | null>(null);
  const awakeMethod = awakeRetry ?? initialAwake;
  // 再生ボタンなどのユーザー操作の中で取り直す（動画方式は操作が必要なブラウザがある）
  const retryAwake = useCallback(() => {
    // スリープ防止は補助機能。失敗しても再生には影響させない
    try {
      void acquireKeepAwake()
        .then(setAwakeRetry)
        .catch((e) => diag('warn', 'awake', `スリープ防止に失敗: ${errorText(e)}`));
    } catch (e) {
      diag('warn', 'awake', `スリープ防止に失敗: ${errorText(e)}`);
    }
  }, []);
  useEffect(() => {
    if (awakeMethod) setDiagState('スリープ防止', { wakelock: 'Wake Lock API', video: '無音動画（代替）', none: '利用不可' }[awakeMethod]);
  }, [awakeMethod]);
  useScrollLock(true);

  // ---- 録音 ----
  const sessionRef = useRef<RecordingSession | null>(null);
  const [rec, setRec] = useState<'off' | 'starting' | 'on'>('off');
  const recTimeRef = useRef<HTMLSpanElement>(null);
  const recLevelRef = useRef<HTMLDivElement>(null);
  const onTakeRef = useRef(props.onTake);
  onTakeRef.current = props.onTake;
  const endSession = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    sessionRef.current = null;
    setRec('off');
    const err = s.transcriptError;
    const raw = await s.finish();
    if (err) diag('warn', 'speech', err);
    if (raw) onTakeRef.current?.(raw);
  }, []);
  const endSessionRef = useRef(endSession);
  endSessionRef.current = endSession;
  /** 録音を始める（ユーザー操作の中で作ったセッションを渡す） */
  const beginSession = useCallback(
    (s: RecordingSession) => {
      sessionRef.current = s;
      s.rate = engine.rate;
      setRec('starting');
      s.recorder.onFull = () => {
        void endSessionRef.current();
        setNotice('録音が上限の長さに達したため、録音を終了しました');
      };
      void s.start().then(() => {
        if (sessionRef.current !== s) return;
        if (s.state === 'error') {
          sessionRef.current = null;
          setRec('off');
          setNotice(s.error);
          return;
        }
        setRec('on');
        if (s.transcriptError) setNotice(s.transcriptError);
      });
    },
    [engine],
  );
  const newSession = useCallback(() => new RecordingSession(props.transcribe ?? 'off'), [props.transcribe]);
  // 画面を離れたら録音を終える（開発時の StrictMode の再マウントでは終えない）
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      setTimeout(() => {
        if (!mounted.current) void endSessionRef.current();
      }, 0);
    };
  }, []);
  const initialSession = useRef(props.session ?? null);
  useEffect(() => {
    const s = initialSession.current;
    if (s && !sessionRef.current && s.state === 'starting') beginSession(s);
  }, [beginSession]);

  const controlsVisibleRef = useRef(true);
  const revealedAt = useRef(0);
  const poke = useCallback(() => {
    setAwake(true);
    window.clearTimeout(awakeTimer.current);
    awakeTimer.current = window.setTimeout(() => setAwake(false), CONTROLS_HIDE_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(awakeTimer.current), []);

  // ---- 描画ループ（絶対時刻で位置を計算） ----
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastText = '\u0000';
    let lastState: PlayState | null = null;
    let lastTime = '';
    let lastRemain = '';
    let lastProgress = -1;
    let lastCountdown = false;
    const frame = () => {
      // 次のフレームを先に予約し、途中で例外が起きても再生ループが止まらないようにする
      raf = requestAnimationFrame(frame);
      try {
        frameBody(performance.now());
      } catch (e) {
        if (!loopErrorLogged) diag('error', 'player', `描画処理で例外: ${errorText(e)}`);
        loopErrorLogged = true;
      }
    };
    let loopErrorLogged = false;
    // rAF の引数ではなく performance.now() を使う（ブラウザによって時刻の基準が異なるため）
    const frameBody = (now: number) => {
      const L = live.current;
      // 1.5 秒以上フレームが止まった（画面ロック・アプリ切り替えなどで処理が凍結された）場合は、
      // 正確な再生を保証できないので一時停止する
      if (engine.state === 'playing' && now - last > HICCUP_MS) {
        engine.pause(last);
        setNotice('処理が一時的に止まったため一時停止しました');
        diag('warn', 'player', `フレームが ${Math.round(now - last)} ms 止まったため一時停止`);
      }
      last = now;
      const snap = engine.update(now);
      let text = '';
      const countdown = snap.state === 'countdown';
      if (countdown) text = String(Math.max(1, Math.ceil(snap.countdownLeft / 1000)));
      else if (snap.char >= 0) text = snap.text ?? L.infos[snap.char]?.ch ?? '';
      else if (L.adjusting) text = sampleText(L.infos, L.timing);
      if (text !== lastText && charRef.current) {
        charRef.current.textContent = text;
        lastText = text;
      }
      if (countdown !== lastCountdown && charRef.current) {
        charRef.current.style.opacity = countdown ? '0.55' : '1';
        lastCountdown = countdown;
      }
      const r = snap.rate || 1;
      const elapsed = snap.position / r;
      const goal = L.mode === 'target' ? L.targetMs : snap.totalMs / r;
      const remaining = (snap.totalMs - snap.position) / r;
      const tText = `${formatTime(elapsed)} / ${formatTime(goal)}`;
      const rText = `残り ${formatTime(Math.max(0, remaining) + 999)}`;
      if (tText !== lastTime && timeRef.current) {
        timeRef.current.textContent = tText;
        lastTime = tText;
      }
      if (rText !== lastRemain && remainRef.current) {
        remainRef.current.textContent = rText;
        lastRemain = rText;
      }
      const prog = snap.totalMs > 0 ? Math.min(1, snap.position / snap.totalMs) : 0;
      if (Math.abs(prog - lastProgress) > 0.0005 && progressRef.current) {
        progressRef.current.style.width = `${(prog * 100).toFixed(2)}%`;
        lastProgress = prog;
      }
      if (stageRef.current) stageRef.current.dataset.position = snap.position.toFixed(1);
      const sess = sessionRef.current;
      if (sess) {
        // 再生中に表示している文字だけを記録する（一時停止中・カウントダウン中は無表示とみなす）
        sess.mark(snap.state === 'playing' ? snap.char : -1, now);
        if (recTimeRef.current) {
          const e = Math.floor(sess.recorder.elapsedSec);
          const t = `${Math.floor(e / 60)}:${String(e % 60).padStart(2, '0')}`;
          if (recTimeRef.current.textContent !== t) recTimeRef.current.textContent = t;
        }
        if (recLevelRef.current) {
          // −60〜0 dBFS をバーの長さに
          const w = Math.max(0, Math.min(1, (sess.recorder.level + 60) / 60));
          recLevelRef.current.style.transform = `scaleX(${w.toFixed(3)})`;
        }
        if (snap.state === 'finished') void endSessionRef.current();
      }
      if (snap.state !== lastState) {
        diag('info', 'player', `状態: ${lastState ?? '—'} → ${snap.state}（位置 ${Math.round(snap.position)} ms / ${Math.round(snap.totalMs)} ms）`);
        setDiagState('再生エンジン', `${snap.state}（位置 ${Math.round(snap.position)} / ${Math.round(snap.totalMs)} ms, 速度 ${snap.rate}x）`);
        lastState = snap.state;
        setState(snap.state);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  // ---- バックグラウンド化で自動一時停止 ----
  useEffect(() => {
    const onHide = (e: Event) => {
      if (document.visibilityState !== 'hidden' && e.type !== 'pagehide') return;
      const wasPlaying = engine.state === 'playing' || engine.state === 'countdown';
      if (wasPlaying) {
        engine.pause(performance.now());
        diag('info', 'player', `画面が非表示になったため一時停止（${document.visibilityState}）`);
      }
      // スマートフォンではバックグラウンドでマイクが止まり、そのまま閉じられることもあるため、
      // 録音はここまでの分で区切って保存する（再開すると新しい録音として始まる）
      if (sessionRef.current) {
        diag('info', 'player', '画面が非表示になったため録音を区切って保存');
        void endSessionRef.current();
        setNotice('画面が非表示になったため一時停止し、ここまでの録音を保存しました');
      } else if (wasPlaying) {
        setNotice('画面が非表示になったため一時停止しました');
      }
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [engine]);

  // ---- 操作 ----
  const play = useCallback(() => {
    const now = performance.now();
    setNotice(null);
    if (engine.state === 'paused') engine.resume(now, ts.countdownOnResume);
    else if (engine.state === 'idle' || engine.state === 'finished') {
      engine.start(now, 0, true);
      if (props.recordOnPlay && props.recordingAvailable && !sessionRef.current) beginSession(newSession());
    }
    setAdjusting(false);
    retryAwake();
    poke();
  }, [engine, ts.countdownOnResume, poke, retryAwake, props.recordOnPlay, props.recordingAvailable, beginSession, newSession]);

  const pause = useCallback(() => {
    engine.pause(performance.now());
    poke();
  }, [engine, poke]);

  const togglePlay = useCallback(() => {
    diag('info', 'ui', `再生/一時停止ボタン（状態: ${engine.state}）`);
    if (engine.state === 'playing' || engine.state === 'countdown') pause();
    else play();
  }, [engine, pause, play]);

  const stop = useCallback(() => {
    engine.stop();
    setNotice(null);
    void endSession();
    poke();
  }, [engine, poke, endSession]);

  const restart = useCallback(() => {
    setNotice(null);
    // 録音中なら、ここまでを 1 回分として保存し、新しい録音を始める
    const wasRecording = !!sessionRef.current;
    void endSession();
    engine.start(performance.now(), 0, true);
    if (props.recordingAvailable && (wasRecording || props.recordOnPlay)) beginSession(newSession());
    setAdjusting(false);
    retryAwake();
    poke();
  }, [engine, poke, retryAwake, endSession, beginSession, newSession, props.recordingAvailable, props.recordOnPlay]);

  const toggleRecording = useCallback(() => {
    diag('info', 'ui', `録音ボタン（${sessionRef.current ? '終了' : '開始'}）`);
    if (sessionRef.current) void endSession();
    else beginSession(newSession());
    poke();
  }, [endSession, beginSession, newSession, poke]);

  const back = useCallback(() => {
    const now = performance.now();
    const pos = engine.positionAt(now);
    const order = live.current.timing.order;
    if (order.length === 0) return;
    const ord = engine.ordinalAt(pos, order, starts);
    const target = Math.max(0, ord - ts.backChars);
    engine.seek(now, starts.get(order[target]) ?? 0);
    poke();
  }, [engine, starts, ts.backChars, poke]);

  const changeRate = useCallback(
    (dir: 1 | -1) => {
      const idx = RATES.findIndex((r) => r >= rate - 1e-9);
      const next = RATES[Math.min(RATES.length - 1, Math.max(0, (idx < 0 ? RATES.length - 1 : idx) + dir))];
      engine.setRate(performance.now(), next);
      if (sessionRef.current) sessionRef.current.rate = next;
      setRate(next);
      props.onRateChange(next);
      poke();
    },
    [engine, rate, props, poke],
  );

  // 自動再生
  const started = useRef(false);
  useEffect(() => {
    if (started.current || props.autoStart === false) return;
    started.current = true;
    engine.start(performance.now(), startPos, true);
    poke();
  }, [engine, startPos, props.autoStart, poke]);

  // ---- キーボード ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' && !adjusting) {
        e.preventDefault();
        back();
      } else if (e.key === 'r' || e.key === 'R') restart();
      else if (e.key === 's' || e.key === 'S') stop();
      else if (e.key === 'f' || e.key === 'F') void toggleFullscreen();
      else if (e.key === '+' || e.key === '=') changeRate(1);
      else if (e.key === '-') changeRate(-1);
      else if (e.key === 'Escape') {
        if (adjusting) setAdjusting(false);
        else props.onExit();
      } else if (adjusting && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const d = e.shiftKey ? 2 : 0.5;
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0;
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
        const b = positionBounds(display, window.innerWidth, window.innerHeight);
        props.onDisplayChange({
          posX: round1(clamp(clamp(display.posX, b.minX, b.maxX) + dx, b.minX, b.maxX)),
          posY: round1(clamp(clamp(display.posY, b.minY, b.maxY) + dy, b.minY, b.maxY)),
        });
      }
      poke();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, back, restart, stop, changeRate, adjusting, props, display.posX, display.posY, poke]);

  // ---- ドラッグで位置調整 ----
  const drag = useRef<{ x: number; y: number; px: number; py: number; id: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    // 隠れている操作ボタンを表示するためのタップ。直後の click がボタンに届かないよう時刻を記録
    if (!controlsVisibleRef.current) revealedAt.current = performance.now();
    poke();
    if (!adjusting) return;
    drag.current = { x: e.clientX, y: e.clientY, px: display.posX, py: display.posY, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const b = positionBounds(display, rect.width, rect.height);
    // 開始位置が範囲外（別の画面向きで保存された値など）でも、見た目の位置から動かす
    const px = clamp(d.px, b.minX, b.maxX);
    const py = clamp(d.py, b.minY, b.maxY);
    props.onDisplayChange({
      posX: round1(clamp(px + ((e.clientX - d.x) / rect.width) * 100, b.minX, b.maxX)),
      posY: round1(clamp(py + ((e.clientY - d.y) / rect.height) * 100, b.minY, b.maxY)),
    });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };

  const controlsVisible = adjusting || (isRunning ? (display.autoHideControls ? awake : display.showControls || awake) : display.showControls || awake);
  controlsVisibleRef.current = controlsVisible;

  const boxStyle = charBoxStyle(display, 1, stageWidth);
  const btn =
    'inline-flex h-12 min-w-[48px] items-center justify-center gap-1 rounded-full bg-white/10 px-3 text-sm max-[359px]:min-w-[40px] max-[359px]:px-2 font-medium text-white backdrop-blur active:bg-white/25 hover:bg-white/20';

  return (
    <div
      ref={stageRef}
      className="player-stage fixed inset-0 select-none overflow-hidden"
      style={{ background: display.background, touchAction: 'none', cursor: controlsVisible ? 'default' : 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      data-testid="player"
      data-state={state}
      data-awake={awakeMethod ?? ''}
    >
      {adjusting && (
        <>
          <div className="pointer-events-none absolute inset-y-0 w-px bg-sky-400/60" style={{ left: `${display.posX}%` }} />
          <div className="pointer-events-none absolute inset-x-0 h-px bg-sky-400/60" style={{ top: `${display.posY}%` }} />
          <div
            className="pointer-events-none absolute border-2 border-dashed border-sky-400/80"
            style={{ ...boxStyle, display: 'block' }}
          />
        </>
      )}
      {/* 文字表示枠：位置・大きさは固定。中身だけを書き換える */}
      <div ref={charRef} style={boxStyle} data-testid="char-box" aria-live="off" />

      {display.showTime && (
        <div
          style={{ ...timeBoxStyle(display.timePosition, 1, display.timePosition.startsWith('bottom') ? TIME_BOTTOM_OFFSET : 0), opacity: display.timeOpacity, color: display.color, fontSize: display.timeFontSize }}
          className="tabular-nums"
          data-testid="time-box"
        >
          <div ref={timeRef} data-testid="time-text" className="font-semibold leading-tight" />
          <div ref={remainRef} className="leading-tight opacity-80" style={{ fontSize: '0.85em' }} />
          {display.showProgress && (
            <div className="mt-1 h-1 overflow-hidden rounded-full" style={{ width: `${Math.max(120, display.timeFontSize * 11)}px`, background: hexAlpha(display.color, 0.25) }}>
              <div ref={progressRef} className="h-full" style={{ width: '0%', background: display.color }} />
            </div>
          )}
        </div>
      )}

      {rec !== 'off' && (
        <div
          className="pointer-events-none absolute left-[calc(env(safe-area-inset-left,0px)+12px)] top-[calc(env(safe-area-inset-top,0px)+12px)] flex items-center gap-2 rounded-full bg-black/50 px-2.5 py-1 text-xs font-semibold text-white"
          style={{ opacity: controlsVisible ? 1 : 0.6 }}
          data-testid="rec-indicator"
          data-rec={rec}
        >
          <span className={`h-2.5 w-2.5 rounded-full ${rec === 'on' ? 'animate-pulse bg-red-500' : 'bg-neutral-400'}`} />
          <span>{rec === 'on' ? '録音中' : 'マイク準備中'}</span>
          <span ref={recTimeRef} className="tabular-nums">0:00</span>
          <span className="h-1.5 w-12 overflow-hidden rounded-full bg-white/20" aria-hidden>
            <span ref={recLevelRef} className="block h-full w-full origin-left bg-emerald-400" style={{ transform: 'scaleX(0)' }} />
          </span>
        </div>
      )}

      {notice && (
        <div className="pointer-events-none absolute left-1/2 top-[calc(env(safe-area-inset-top,0px)+12px)] -translate-x-1/2 rounded-md bg-amber-500/90 px-3 py-1.5 text-sm font-medium text-black" role="status">
          {notice}
        </div>
      )}

      {adjusting && (
        <div
          className="pointer-events-none absolute left-1/2 w-max max-w-[90vw] -translate-x-1/2 rounded-md bg-sky-500/90 px-3 py-1.5 text-center text-sm text-white"
          style={display.posY < 50 ? { top: '58%' } : { top: 'calc(env(safe-area-inset-top, 0px) + 56px)' }}
        >
          画面をドラッグして文字の位置を調整（X {display.posX.toFixed(1)}% / Y {display.posY.toFixed(1)}%）
        </div>
      )}

      <div
        className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 px-3 pt-6"
        style={{
          paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)',
          opacity: controlsVisible ? 1 : 0,
          pointerEvents: controlsVisible ? 'auto' : 'none',
          background: controlsVisible ? 'linear-gradient(to top, rgba(0,0,0,0.55), rgba(0,0,0,0))' : 'transparent',
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onClickCapture={(e) => {
          if (performance.now() - revealedAt.current < REVEAL_GUARD_MS) {
            e.stopPropagation();
            e.preventDefault();
            diag('info', 'ui', '操作ボタンを表示したタップのため、ボタン操作は無視しました');
          }
        }}
        data-testid="controls"
        data-visible={controlsVisible ? '1' : '0'}
      >
        {awakeMethod === 'none' && (
          <p className="max-w-[90vw] text-center text-xs text-amber-300" data-testid="awake-warning">
            このブラウザではスリープ防止を利用できません。端末の自動ロック（画面の消灯）までの時間を長めに設定してください。
          </p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2 max-[359px]:gap-1">
          <button className={btn} onClick={restart} title="最初から再生 (R)" aria-label="最初から再生">
            <IconRestart />
          </button>
          <button className={btn} onClick={back} title={`${ts.backChars}文字戻る (←)`} aria-label={`${ts.backChars}文字戻る`}>
            <IconBack />
            <span className="text-xs max-[359px]:hidden">{ts.backChars}字</span>
          </button>
          <button
            className={`${btn} h-14 min-w-[64px] bg-white/90 text-black hover:bg-white active:bg-white/80`}
            onClick={togglePlay}
            title="再生 / 一時停止 (Space)"
            aria-label={isRunning ? '一時停止' : state === 'paused' ? '再開' : '再生'}
            data-testid="play-toggle"
          >
            {isRunning ? <IconPause /> : <IconPlay />}
            <span className="text-sm max-[359px]:hidden">{isRunning ? '一時停止' : state === 'paused' ? '再開' : '再生'}</span>
          </button>
          <button className={btn} onClick={stop} title="停止 (S)" aria-label="停止">
            <IconStop />
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 max-[359px]:gap-1">
          <div className="flex items-center gap-1 rounded-full bg-white/10 px-1 text-white">
            <button className="h-10 w-9 rounded-full text-lg hover:bg-white/20 max-[359px]:w-8" onClick={() => changeRate(-1)} aria-label="遅く">
              −
            </button>
            <span className="w-12 text-center text-sm tabular-nums max-[359px]:w-10" data-testid="rate">
              {rate.toFixed(2)}x
            </span>
            <button className="h-10 w-9 rounded-full text-lg hover:bg-white/20 max-[359px]:w-8" onClick={() => changeRate(1)} aria-label="速く">
              ＋
            </button>
          </div>
          {props.recordingAvailable && (
            <button
              className={`${btn} ${rec !== 'off' ? 'bg-red-600/80 hover:bg-red-600' : ''}`}
              onClick={toggleRecording}
              aria-pressed={rec !== 'off'}
              aria-label={rec !== 'off' ? '録音を終了' : '録音を開始'}
              title={rec !== 'off' ? '録音を終了して分析' : '録音を開始'}
              data-testid="rec-toggle"
            >
              <IconMic />
              <span className="hidden sm:inline">{rec !== 'off' ? '録音終了' : '録音'}</span>
            </button>
          )}
          <button
            className={`${btn} ${adjusting ? 'bg-sky-500/70' : ''}`}
            onClick={() => {
              if (!adjusting) pause();
              setAdjusting((a) => !a);
            }}
            aria-pressed={adjusting}
            data-testid="adjust-toggle"
          >
            <IconMove />
            <span className={adjusting ? '' : 'hidden sm:inline'}>{adjusting ? '調整終了' : '位置'}</span>
          </button>
          {fullscreenSupported() && (
            <button className={btn} onClick={() => void toggleFullscreen()} aria-label="全画面" title="全画面 (F)">
              <IconFullscreen />
            </button>
          )}
          <button className={btn} onClick={props.onExit} data-testid="exit-player" aria-label="編集に戻る" title="編集に戻る (Esc)">
            <IconEdit />
            <span className="hidden sm:inline">編集</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** 位置調整中に表示する見本（最大文字数のグループがあればそれを使う） */
function sampleText(infos: CharInfo[], timing: TimingResult): string {
  const longest = timing.groups.find((g) => g.chars.length === timing.maxChars) ?? timing.groups[0];
  return longest?.text ?? infos.find((c) => c.kind === 'speech')?.ch ?? 'あ';
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
function round1(v: number) {
  return Math.round(v * 10) / 10;
}

export function hexAlpha(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return `rgba(255,255,255,${a})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
