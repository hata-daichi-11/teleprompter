import { formatTime, formatTimeTenths } from '../core/format';
import type { TimingResult } from '../core/timing';
import type { ScriptDoc, TimingSettings } from '../core/types';
import type { DictStatus } from '../analysis/readingService';
import { NumberInput } from './common';

export function StatsBar({
  doc,
  result,
  timing,
  dictStatus,
  analyzing,
  engine,
  onTarget,
  onModeChange,
}: {
  doc: ScriptDoc;
  result: TimingResult;
  timing: TimingSettings;
  dictStatus: DictStatus;
  analyzing: boolean;
  engine?: string;
  onTarget: (ms: number) => void;
  onModeChange: (m: ScriptDoc['mode']) => void;
}) {
  const min = Math.floor(doc.targetMs / 60000);
  const secs = Math.round((doc.targetMs % 60000) / 100) / 10;
  const stat = (label: string, value: string, testid?: string) => (
    <div className="flex flex-col">
      <span className="text-[11px] text-neutral-500">{label}</span>
      <span className="text-sm font-semibold tabular-nums" data-testid={testid}>{value}</span>
    </div>
  );
  const real = result.totalMs / (timing.playbackRate || 1);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-700 dark:bg-neutral-900">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
        <div className="flex flex-col">
          <span className="text-[11px] text-neutral-500">目標時間</span>
          <div className="flex items-center gap-1">
            <NumberInput
              className="w-16 py-1 text-center"
              value={min}
              min={0}
              max={600}
              step={1}
              disabled={doc.mode === 'speed'}
              onChange={(v) => onTarget(Math.max(1000, (v ?? 0) * 60000 + secs * 1000))}
              ariaLabel="目標時間（分）"
            />
            <span className="text-sm">分</span>
            <NumberInput
              className="w-20 py-1 text-center"
              value={secs}
              min={0}
              max={59.9}
              step={1}
              disabled={doc.mode === 'speed'}
              onChange={(v) => onTarget(Math.max(1000, min * 60000 + (v ?? 0) * 1000))}
              ariaLabel="目標時間（秒）"
            />
            <span className="text-sm">秒</span>
          </div>
        </div>
        <div className="flex flex-col">
          <span className="text-[11px] text-neutral-500">時間調整</span>
          <div className="flex overflow-hidden rounded-md border border-neutral-300 text-sm dark:border-neutral-600" role="group">
            {(['target', 'speed'] as const).map((m) => (
              <button
                key={m}
                className={`px-2.5 py-1.5 ${doc.mode === m ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-neutral-800'}`}
                onClick={() => onModeChange(m)}
                aria-pressed={doc.mode === m}
                data-testid={`mode-${m}`}
              >
                {m === 'target' ? '目標時間固定' : '速度固定'}
              </button>
            ))}
          </div>
        </div>
        {stat('文字数', `${result.charCount}字`, 'stat-chars')}
        {stat('読み仮名換算', `${result.kanaCount}字`, 'stat-kana')}
        {stat('モーラ数', `${+result.moraTotal.toFixed(1)}拍`, 'stat-morae')}
        {stat('予定時間', formatTimeTenths(result.totalMs), 'stat-total')}
        {timing.playbackRate !== 1 && stat(`実再生（${timing.playbackRate}x）`, formatTime(real))}
        {stat('1モーラ', `${result.msPerMora.toFixed(0)} ms`, 'stat-mpm')}
        {stat('停止合計', `${(result.pauseTotal / 1000).toFixed(1)}秒`)}
        <div className="ml-auto text-[11px] text-neutral-500" data-testid="dict-status" data-engine={engine}>
          {dictStatus === 'ready' ? '読み解析: 形態素解析' : dictStatus === 'loading' ? '辞書を読み込み中…（簡易解析で表示中）' : '辞書を利用できません（簡易解析）'}
          {analyzing ? ' ・解析中' : ''}
        </div>
      </div>
      {result.warnings.map((w) => (
        <div key={w} className="rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900 dark:bg-amber-900/50 dark:text-amber-100" role="alert">
          ⚠ {w}
        </div>
      ))}
    </div>
  );
}
