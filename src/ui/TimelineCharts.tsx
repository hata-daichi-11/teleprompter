// 録音の時系列グラフ：声の高さ・音量・明るさを、時間軸を揃えた 3 つのグラフで表示する
// （単位の違う量を 1 つの軸に重ねない）。文の区間・間を背景に示し、再生位置と連動する。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { VoiceReport } from '../audio/analyzeVoice';
import { median } from '../audio/dsp';

const PANEL_H = 92;
const GAP = 14;
const LEFT = 46;
const RIGHT = 10;
const TOP = 6;
const AXIS_H = 20;

interface Panel {
  key: 'f0' | 'db' | 'centroid';
  label: string;
  unit: string;
  lo: number;
  hi: number;
  log: boolean;
  ticks: number[];
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setW(Math.max(280, el.clientWidth));
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function TimelineCharts({
  report,
  currentTime,
  onSeek,
}: {
  report: VoiceReport;
  currentTime: number;
  onSeek?: (t: number) => void;
}) {
  const [boxRef, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const fr = report.frames;
  const n = fr.db.length;
  const dur = Math.max(report.durationSec, 0.1);
  const plotW = width - LEFT - RIGHT;
  const x = (t: number) => LEFT + (t / dur) * plotW;

  const panels: Panel[] = useMemo(() => {
    const voiced = fr.f0.filter((v) => v > 0);
    let fLo = 70;
    let fHi = 400;
    if (voiced.length > 10) {
      const s = [...voiced].sort((a, b) => a - b);
      fLo = Math.max(50, s[Math.floor(s.length * 0.02)] / 1.25);
      fHi = Math.min(600, s[Math.floor(s.length * 0.98)] * 1.25);
    }
    const fTicks = [60, 80, 100, 150, 200, 300, 400, 500].filter((v) => v >= fLo && v <= fHi);
    const sp = fr.db.filter((_, i) => fr.speech[i]);
    const dbHi = Math.min(0, Math.ceil(((sp.length ? Math.max(...sp) : -20) + 3) / 10) * 10);
    const dbLo = Math.max(-100, Math.floor((report.loudness.noiseFloorDbfs - 5) / 10) * 10);
    const dbTicks: number[] = [];
    for (let v = dbHi; v >= dbLo; v -= dbHi - dbLo > 40 ? 20 : 10) dbTicks.push(v);
    const cents = fr.centroid.filter((v) => v > 0);
    const cHi = cents.length ? Math.min(8000, Math.ceil((Math.max(...cents.slice().sort((a, b) => a - b).slice(0, Math.ceil(cents.length * 0.99))) * 1.1) / 500) * 500) : 4000;
    const cTicks = [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000].filter((v) => v <= cHi);
    return [
      { key: 'f0', label: '声の高さ', unit: 'Hz', lo: fLo, hi: fHi, log: true, ticks: fTicks },
      { key: 'db', label: '音量', unit: 'dBFS', lo: dbLo, hi: dbHi, log: false, ticks: dbTicks },
      { key: 'centroid', label: '明るさ（スペクトル重心）', unit: 'Hz', lo: 0, hi: cHi, log: false, ticks: cTicks },
    ];
  }, [fr, report.loudness.noiseFloorDbfs]);

  const panelTop = (i: number) => TOP + i * (PANEL_H + GAP + 14) + 14;
  const height = panelTop(panels.length) - 14 + AXIS_H;
  const y = (p: Panel, i: number, v: number) => {
    const a = p.log ? Math.log(v / p.lo) / Math.log(p.hi / p.lo) : (v - p.lo) / (p.hi - p.lo);
    return panelTop(i) + PANEL_H * (1 - Math.max(0, Math.min(1, a)));
  };

  // 1 ピクセルごとにまとめた描画用のデータ
  const paths = useMemo(() => {
    const cols = Math.max(1, Math.floor(plotW));
    const per = n / cols;
    const f0Pts: [number, number][] = [];
    const dbSeg: string[] = [];
    const cSeg: string[] = [];
    let dbCur = '';
    let cCur = '';
    for (let c = 0; c < cols; c++) {
      const a = Math.floor(c * per);
      const b = Math.max(a + 1, Math.floor((c + 1) * per));
      const f0s: number[] = [];
      const cs: number[] = [];
      let dmax = -Infinity;
      for (let f = a; f < Math.min(b, n); f++) {
        if (fr.f0[f] > 0) f0s.push(fr.f0[f]);
        if (fr.speech[f] && fr.centroid[f] > 0) cs.push(fr.centroid[f]);
        dmax = Math.max(dmax, fr.db[f]);
      }
      const px = LEFT + c + 0.5;
      if (f0s.length) f0Pts.push([px, median(f0s)]);
      if (Number.isFinite(dmax)) {
        dbCur += `${dbCur ? 'L' : 'M'}${px.toFixed(1)},${y(panels[1], 1, dmax).toFixed(1)}`;
      }
      if (cs.length) cCur += `${cCur ? 'L' : 'M'}${px.toFixed(1)},${y(panels[2], 2, median(cs)).toFixed(1)}`;
      else if (cCur) {
        cSeg.push(cCur);
        cCur = '';
      }
    }
    if (dbCur) dbSeg.push(dbCur);
    if (cCur) cSeg.push(cCur);
    return { f0Pts, dbSeg, cSeg };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fr, plotW, panels]);

  const xTicks = useMemo(() => {
    const step = dur > 240 ? 60 : dur > 120 ? 30 : dur > 50 ? 10 : dur > 20 ? 5 : 2;
    const out: number[] = [];
    for (let t = 0; t <= dur + 1e-6; t += step) out.push(t);
    return out;
  }, [dur]);

  const toT = (clientX: number) => {
    const r = boxRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(dur, ((clientX - r.left - LEFT) / plotW) * dur));
  };
  const hf = hover === null ? -1 : Math.max(0, Math.min(n - 1, Math.round((hover - fr.t0) / fr.hop)));
  const hoverSentence = hover === null ? null : report.sentences.find((s) => hover >= s.start && hover <= s.end);

  return (
    <div ref={boxRef} className="relative w-full select-none" data-testid="timeline-charts">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label="声の高さ・音量・明るさの時間変化"
        className="block cursor-crosshair text-indigo-600 dark:text-indigo-300"
        onPointerMove={(e) => setHover(toT(e.clientX))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => onSeek?.(toT(e.clientX))}
      >
        {panels.map((p, i) => (
          <g key={p.key}>
            <text x={LEFT} y={panelTop(i) - 4} className="fill-neutral-700 text-[11px] font-semibold dark:fill-neutral-200">
              {p.label}
              <tspan className="fill-neutral-500 font-normal"> （{p.unit}）</tspan>
            </text>
            {/* 文の区間（交互に薄い背景）と間 */}
            {report.sentences.map((s, k) => (
              <rect
                key={s.index}
                x={x(s.start)}
                y={panelTop(i)}
                width={Math.max(0, x(s.end) - x(s.start))}
                height={PANEL_H}
                className={k % 2 ? 'fill-neutral-200/70 dark:fill-neutral-700/50' : 'fill-neutral-100 dark:fill-neutral-800/70'}
              />
            ))}
            {report.pauses.map(([a, b], k) => (
              <rect key={k} x={x(a)} y={panelTop(i) + PANEL_H - 3} width={Math.max(1, x(b) - x(a))} height={3} className="fill-amber-500/70" />
            ))}
            {p.ticks.map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={width - RIGHT} y1={y(p, i, v)} y2={y(p, i, v)} className="stroke-neutral-300 dark:stroke-neutral-700" strokeWidth={0.5} />
                <text x={LEFT - 4} y={y(p, i, v) + 3} textAnchor="end" className="fill-neutral-500 text-[10px] tabular-nums">
                  {v}
                </text>
              </g>
            ))}
            <line x1={LEFT} x2={width - RIGHT} y1={panelTop(i) + PANEL_H} y2={panelTop(i) + PANEL_H} className="stroke-neutral-400 dark:stroke-neutral-600" strokeWidth={1} />
          </g>
        ))}
        {/* データ */}
        {paths.f0Pts.map(([px, v], k) => (
          <circle key={k} cx={px} cy={y(panels[0], 0, v)} r={1.3} fill="currentColor" />
        ))}
        {paths.dbSeg.map((d, k) => (
          <path key={k} d={d} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinejoin="round" />
        ))}
        {paths.cSeg.map((d, k) => (
          <path key={k} d={d} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinejoin="round" />
        ))}
        {/* 時間軸 */}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={height - 6} textAnchor="middle" className="fill-neutral-500 text-[10px] tabular-nums">
            {t >= 60 ? `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}` : `${t}s`}
          </text>
        ))}
        {/* 再生位置 */}
        {currentTime > 0 && (
          <line x1={x(currentTime)} x2={x(currentTime)} y1={TOP} y2={height - AXIS_H} className="stroke-red-600 dark:stroke-red-400" strokeWidth={1.5} />
        )}
        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={TOP} y2={height - AXIS_H} className="stroke-neutral-900 dark:stroke-white" strokeWidth={1} strokeDasharray="3 2" />
        )}
      </svg>
      {hover !== null && hf >= 0 && (
        <div
          className="pointer-events-none absolute top-0 z-10 w-max max-w-[220px] rounded-md border border-neutral-200 bg-white/95 px-2 py-1 text-[11px] leading-snug text-neutral-800 shadow dark:border-neutral-700 dark:bg-neutral-900/95 dark:text-neutral-100"
          style={x(hover) > width / 2 ? { right: width - x(hover) + 8 } : { left: x(hover) + 8 }}
        >
          <div className="font-semibold tabular-nums">{hover.toFixed(2)} 秒</div>
          <div className="tabular-nums">高さ：{fr.f0[hf] > 0 ? `${fr.f0[hf].toFixed(1)} Hz` : '無声'}</div>
          <div className="tabular-nums">音量：{fr.db[hf].toFixed(1)} dBFS</div>
          <div className="tabular-nums">明るさ：{fr.centroid[hf] > 0 ? `${fr.centroid[hf]} Hz` : '—'}</div>
          <div>{fr.speech[hf] ? '発話中' : '無音・間'}</div>
          {hoverSentence && <div className="mt-0.5 line-clamp-2 text-neutral-500">{hoverSentence.text}</div>}
        </div>
      )}
      <p className="mt-1 text-[11px] text-neutral-500">
        背景の濃淡は原稿の文の区間、下端の橙色は間（0.25 秒以上の無音）です。グラフをクリックすると、その位置から録音を再生します。
      </p>
    </div>
  );
}

