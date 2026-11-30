import { memo, useMemo, useRef, useState } from 'react';
import type { TimedChar, TimingResult } from '../core/timing';
import type { CharInfo, CharOverride, GroupEdit, GroupEdits, Overrides, TimingSettings } from '../core/types';
import { CharEditPanel, displayChar } from './CharEditPanel';
import { Button, Toggle } from './common';
import { GroupView } from './GroupView';

type Patch = { [K in keyof CharOverride]?: CharOverride[K] | undefined };

interface Group {
  id: number;
  chars: number[];
}
interface Para {
  id: number;
  sentences: Group[];
  start: number;
  end: number;
}

export function TimingTab({
  infos,
  result,
  overrides,
  timing,
  onApply,
  onReset,
  onResetAll,
  onPlayFrom,
  maxChars,
  groupEdits,
  onGroupEdits,
  onResetAllGroups,
  onOpenSettings,
}: {
  infos: CharInfo[];
  result: TimingResult;
  overrides: Overrides;
  timing: TimingSettings;
  onApply: (indices: number[], patch: Patch) => void;
  onReset: (indices: number[]) => void;
  onResetAll: () => void;
  onPlayFrom: (i: number) => void;
  maxChars: number;
  groupEdits: GroupEdits;
  onGroupEdits: (changes: Record<number, GroupEdit | null>) => void;
  onResetAllGroups: () => void;
  onOpenSettings: () => void;
}) {
  const [view, setView] = useState<'chars' | 'groups'>(maxChars > 1 ? 'groups' : 'chars');
  const [selected, setSelected] = useState<number[]>([]);
  const [multi, setMulti] = useState(false);
  const anchor = useRef<number | null>(null);
  const [collapsedP, setCollapsedP] = useState<Set<number>>(new Set());
  const [collapsedS, setCollapsedS] = useState<Set<number>>(new Set());

  const paras = useMemo<Para[]>(() => {
    const out: Para[] = [];
    for (const c of infos) {
      let p = out[out.length - 1];
      if (!p || p.id !== c.paragraph) {
        p = { id: c.paragraph, sentences: [], start: Infinity, end: 0 };
        out.push(p);
      }
      let s = p.sentences[p.sentences.length - 1];
      if (!s || s.id !== c.sentence) {
        s = { id: c.sentence, chars: [] };
        p.sentences.push(s);
      }
      s.chars.push(c.i);
      const tc = result.chars[c.i];
      if (tc?.displayed) {
        p.start = Math.min(p.start, tc.start);
        p.end = Math.max(p.end, tc.start + tc.duration + tc.pauseAfter);
      }
    }
    return out;
  }, [infos, result]);

  const longThreshold = useMemo(() => {
    const d = result.chars.filter((c) => c.displayed && c.auto).map((c) => c.duration).sort((a, b) => a - b);
    if (d.length === 0) return Infinity;
    const median = d[Math.floor(d.length / 2)];
    // 中央値の 2.5 倍以上（3 モーラ以上の漢字や手動で長くした文字など）
    return Math.max(median * 2.5, 400);
  }, [result]);

  const selSet = useMemo(() => new Set(selected), [selected]);

  const onCardClick = (i: number, e: React.MouseEvent) => {
    if (e.shiftKey && anchor.current !== null) {
      const [a, b] = [Math.min(anchor.current, i), Math.max(anchor.current, i)];
      const range: number[] = [];
      for (let k = a; k <= b; k++) range.push(k);
      setSelected(range);
      return;
    }
    anchor.current = i;
    if (multi || e.ctrlKey || e.metaKey) {
      setSelected((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i].sort((x, y) => x - y)));
    } else {
      setSelected((s) => (s.length === 1 && s[0] === i ? [] : [i]));
    }
  };

  const sentenceSelect = (g: Group) => {
    setMulti(true);
    setSelected(g.chars.filter((i) => infos[i].kind === 'speech'));
  };

  const toggle = (set: Set<number>, id: number, fn: (s: Set<number>) => void) => {
    const n = new Set(set);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    fn(n);
  };

  const manualCount = Object.keys(overrides).length;

  const viewSwitch = (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <div className="flex overflow-hidden rounded-md border border-neutral-300 text-sm dark:border-neutral-600" role="group" aria-label="表示単位">
        {(['chars', 'groups'] as const).map((v) => (
          <button
            key={v}
            className={`px-3 py-1.5 ${view === v ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-neutral-800'}`}
            onClick={() => setView(v)}
            aria-pressed={view === v}
            data-testid={`view-${v}`}
          >
            {v === 'chars' ? '文字単位' : '表示グループ'}
          </button>
        ))}
      </div>
      <span className="text-xs text-neutral-500">{maxChars === 1 ? '現在は 1 文字表示です' : `最大 ${maxChars} 文字表示`}</span>
    </div>
  );

  if (view === 'groups') {
    return (
      <div>
        {viewSwitch}
        {maxChars === 1 ? (
          <div className="rounded-lg border border-neutral-200 bg-white p-4 text-sm dark:border-neutral-700 dark:bg-neutral-900">
            <p className="mb-2">1 文字表示では、表示グループは 1 文字ずつです。</p>
            <Button onClick={onOpenSettings}>設定タブで最大 2・3 文字表示を選ぶ</Button>
          </div>
        ) : (
          <GroupView
            infos={infos}
            result={result}
            groupEdits={groupEdits}
            maxChars={maxChars}
            onGroupEdits={onGroupEdits}
            onApply={onApply}
            onPlayFrom={onPlayFrom}
            onResetAllGroups={onResetAllGroups}
          />
        )}
      </div>
    );
  }

  return (
    <div>
    {viewSwitch}
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Toggle checked={multi} onChange={setMulti} label="複数選択" />
          <Button variant="ghost" onClick={() => setSelected([])} disabled={selected.length === 0}>
            選択解除{selected.length > 0 ? `（${selected.length}）` : ''}
          </Button>
          <Button variant="ghost" onClick={() => { setCollapsedP(new Set()); setCollapsedS(new Set()); }}>
            すべて展開
          </Button>
          <Button variant="ghost" onClick={() => setCollapsedP(new Set(paras.map((p) => p.id)))}>
            段落を折りたたむ
          </Button>
          <Button
            variant="danger"
            disabled={manualCount === 0}
            onClick={() => {
              if (confirm(`手動設定（${manualCount} 文字）をすべて消去して自動計算に戻しますか？`)) onResetAll();
            }}
          >
            手動設定をすべて消去
          </Button>
        </div>
        <Legend />
        <p className="mb-2 text-xs text-neutral-500">
          文字をタップすると編集できます。Shift+クリックで範囲選択、Ctrl/⌘+クリックまたは「複数選択」で個別に追加選択できます。
        </p>

        {paras.length === 0 && <p className="py-8 text-center text-neutral-500">原稿を入力してください。</p>}

        {/* 編集パネル（画面下部）を開いている間は、下に余白を足してどの文字も上へスクロールできるようにする */}
        <div className="flex flex-col gap-3" style={selected.length ? { paddingBottom: '60vh' } : undefined}>
          {paras.map((p, pi) => {
            const pc = collapsedP.has(p.id);
            return (
              <div key={p.id} className="rounded-lg border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-900">
                <button
                  className="flex w-full items-center justify-between gap-2 rounded-t-lg px-3 py-2 text-left text-sm font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800"
                  onClick={() => toggle(collapsedP, p.id, setCollapsedP)}
                  aria-expanded={!pc}
                >
                  <span>
                    {pc ? '▶' : '▼'} 段落 {pi + 1}
                    <span className="ml-2 font-normal text-neutral-500">{previewText(infos, p.sentences.flatMap((s) => s.chars))}</span>
                  </span>
                  <span className="shrink-0 font-normal tabular-nums text-neutral-500">
                    {Number.isFinite(p.start) ? `${sec(p.start)}〜 ／ ${((p.end - p.start) / 1000).toFixed(1)}秒` : ''}
                  </span>
                </button>
                {!pc && (
                  <div className="flex flex-col gap-2 border-t border-neutral-100 p-2 dark:border-neutral-800">
                    {p.sentences.map((s) => {
                      const sc = collapsedS.has(s.id);
                      const disp = s.chars.map((i) => result.chars[i]).filter((c) => c?.displayed);
                      const st = disp[0]?.start ?? 0;
                      const last = disp[disp.length - 1];
                      const en = last ? last.start + last.duration + last.pauseAfter : st;
                      return (
                        <div key={s.id}>
                          <div className="flex items-center gap-2 text-xs text-neutral-500">
                            <button className="rounded px-1 py-0.5 hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => toggle(collapsedS, s.id, setCollapsedS)} aria-expanded={!sc}>
                              {sc ? '▶' : '▼'} 文 {s.id + 1}
                            </button>
                            <span className="tabular-nums">
                              {sec(st)}〜 {((en - st) / 1000).toFixed(1)}秒
                            </span>
                            {sc && <span className="truncate">{previewText(infos, s.chars)}</span>}
                            <button className="ml-auto rounded px-1 py-0.5 hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => sentenceSelect(s)}>
                              文を選択
                            </button>
                          </div>
                          {!sc && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {s.chars.map((i) => (
                                <Card
                                  key={i}
                                  info={infos[i]}
                                  tc={result.chars[i]}
                                  manual={!!overrides[i]}
                                  selected={selSet.has(i)}
                                  long={!!result.chars[i]?.displayed && result.chars[i].duration > longThreshold}
                                  onClick={onCardClick}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <aside
        className={`${selected.length ? 'fixed' : 'hidden'} inset-x-0 bottom-0 z-30 max-h-[62vh] overflow-y-auto rounded-t-2xl border-t border-neutral-300 bg-white p-4 shadow-2xl dark:border-neutral-700 dark:bg-neutral-900 lg:sticky lg:top-2 lg:block lg:max-h-[calc(100vh-1rem)] lg:self-start lg:rounded-lg lg:border lg:shadow-none`}
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}
      >
        {selected.length ? (
          <CharEditPanel
            selected={selected}
            infos={infos}
            result={result}
            overrides={overrides}
            timing={timing}
            onApply={onApply}
            onReset={onReset}
            onClose={() => setSelected([])}
            onPlayFrom={onPlayFrom}
          />
        ) : (
          <p className="text-sm text-neutral-500">文字を選択すると、読み仮名・発音の長さ・表示時間・停止時間・息継ぎを編集できます。</p>
        )}
      </aside>
    </div>
    </div>
  );
}

const Card = memo(function Card({
  info,
  tc,
  manual,
  selected,
  long,
  onClick,
}: {
  info: CharInfo;
  tc: TimedChar | undefined;
  manual: boolean;
  selected: boolean;
  long: boolean;
  onClick: (i: number, e: React.MouseEvent) => void;
}) {
  if (!tc) return null;
  const isSpeech = info.kind === 'speech';
  let cls = 'border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-800';
  if (!tc.displayed) cls = 'border-neutral-200 bg-neutral-100 text-neutral-500 dark:border-neutral-700 dark:bg-neutral-800/50';
  if (long) cls = 'border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-900/40';
  if (manual) cls = 'border-violet-400 bg-violet-50 dark:border-violet-500 dark:bg-violet-900/40';
  const ring = selected ? 'ring-2 ring-indigo-500 ring-offset-1 dark:ring-offset-neutral-900' : '';
  const dashed = info.estimated && isSpeech && !manual ? 'border-dashed' : '';
  const breath = tc.breath;
  return (
    <button
      type="button"
      onClick={(e) => onClick(info.i, e)}
      className={`relative flex ${isSpeech || tc.displayed ? 'w-[66px]' : 'w-[48px]'} flex-col items-center rounded-md border px-0.5 py-1 text-center leading-tight transition-colors ${cls} ${ring} ${dashed}`}
      data-testid={`card-${info.i}`}
      data-manual={manual ? '1' : '0'}
      aria-pressed={selected}
      title={info.estimated ? '読みを暫定配分' : undefined}
    >
      <span className="text-xl font-bold">{displayChar(info.ch)}</span>
      {isSpeech ? (
        <>
          <span className="max-w-full truncate text-[10px] text-neutral-600 dark:text-neutral-300">{tc.reading || '？'}</span>
          <span className="text-[10px] tabular-nums">{+tc.morae.toFixed(2)}拍</span>
          <span className="text-[11px] font-semibold tabular-nums">{Math.round(tc.duration)}ms</span>
        </>
      ) : (
        <span className="text-[10px] tabular-nums">{tc.pauseOwn > 0 ? `停${Math.round(tc.pauseOwn)}` : tc.displayed ? `${Math.round(tc.duration)}ms` : '—'}</span>
      )}
      {tc.displayed && tc.pauseAfter > 0 && <span className="text-[10px] tabular-nums text-sky-700 dark:text-sky-300">+{Math.round(tc.pauseAfter)}</span>}
      {(isSpeech || tc.displayed) && <span className="text-[9px] tabular-nums text-neutral-400">{(tc.start / 1000).toFixed(1)}s</span>}
      <span className={`absolute right-0.5 top-0.5 rounded px-0.5 text-[8px] ${manual ? 'bg-violet-500 text-white' : 'text-neutral-400'}`}>{manual ? '手' : '自'}</span>
      {breath && (
        <span className="absolute -right-1 top-1/2 -translate-y-1/2 rounded bg-sky-500 px-0.5 text-[9px] font-bold text-white" aria-label="息継ぎ">
          息
        </span>
      )}
    </button>
  );
});

function Legend() {
  const item = (cls: string, label: string) => (
    <span className="flex items-center gap-1">
      <span className={`inline-block h-3 w-3 rounded-sm border ${cls}`} />
      {label}
    </span>
  );
  return (
    <div className="mb-2 flex flex-wrap gap-3 text-xs text-neutral-600 dark:text-neutral-300">
      {item('border-violet-400 bg-violet-50', '手動設定')}
      {item('border-amber-300 bg-amber-50', '表示時間が長い')}
      {item('border-sky-500 bg-sky-500', '息継ぎ')}
      {item('border-dashed border-neutral-500 bg-white', '読みを暫定配分')}
      {item('border-neutral-200 bg-neutral-100', '表示しない（停止）')}
    </div>
  );
}

function previewText(infos: CharInfo[], idx: number[]): string {
  const s = idx.map((i) => infos[i].ch).join('').replace(/\n/g, ' ').trim();
  return s.length > 24 ? s.slice(0, 24) + '…' : s;
}

function sec(ms: number): string {
  return `${(ms / 1000).toFixed(1)}秒`;
}
