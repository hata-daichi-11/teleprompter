import { memo, useMemo, useState } from 'react';
import type { GroupInfo, TimingResult } from '../core/timing';
import type { CharInfo, CharOverride, GroupEdit, GroupEdits } from '../core/types';
import { Button, NumberInput, Toggle } from './common';

type Patch = { [K in keyof CharOverride]?: CharOverride[K] | undefined };

/**
 * 表示グループの確認・編集（最大 2・3 文字表示）。
 * 区切りの追加・結合・グループ単位の表示時間の変更・自動への復帰ができる。
 * 選択は「グループの先頭の文字」で持つので、分割・結合でグループの番号が変わっても選択が保たれる。
 */
export function GroupView({
  infos,
  result,
  groupEdits,
  maxChars,
  onGroupEdits,
  onApply,
  onPlayFrom,
  onResetAllGroups,
}: {
  infos: CharInfo[];
  result: TimingResult;
  groupEdits: GroupEdits;
  maxChars: number;
  onGroupEdits: (changes: Record<number, GroupEdit | null>) => void;
  onApply: (indices: number[], patch: Patch) => void;
  onPlayFrom: (i: number) => void;
  onResetAllGroups: () => void;
}) {
  const [heads, setHeads] = useState<number[]>([]);
  const [multi, setMulti] = useState(false);
  const groups = result.groups;

  // 選択中のグループ（先頭の文字 → 現在のグループ番号）
  const selected = useMemo(() => {
    const out = new Set<number>();
    for (const h of heads) {
      const g = result.chars[h]?.group;
      if (g !== undefined && g >= 0) out.add(g);
    }
    return [...out].sort((a, b) => a - b);
  }, [heads, result]);
  const selSet = useMemo(() => new Set(selected), [selected]);

  const paras = useMemo(() => {
    const out: { id: number; groups: number[] }[] = [];
    groups.forEach((g, gi) => {
      const p = infos[g.chars[0]]?.paragraph ?? 0;
      if (!out.length || out[out.length - 1].id !== p) out.push({ id: p, groups: [] });
      out[out.length - 1].groups.push(gi);
    });
    return out;
  }, [groups, infos]);

  const editCount = Object.keys(groupEdits).length;

  const onChip = (gi: number, e: React.MouseEvent) => {
    const h = groups[gi].chars[0];
    if (multi || e.ctrlKey || e.metaKey || e.shiftKey) {
      setHeads((hs) => (hs.includes(h) ? hs.filter((x) => x !== h) : [...hs, h]));
    } else {
      setHeads((hs) => (hs.length === 1 && hs[0] === h ? [] : [h]));
    }
  };

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Toggle checked={multi} onChange={setMulti} label="複数選択" />
          <Button variant="ghost" onClick={() => setHeads([])} disabled={heads.length === 0}>
            選択解除{selected.length ? `（${selected.length}）` : ''}
          </Button>
          <Button
            variant="danger"
            disabled={editCount === 0}
            onClick={() => {
              if (confirm(`手動の区切り（${editCount} か所）をすべて消去して自動分割に戻しますか？`)) onResetAllGroups();
            }}
            data-testid="groups-reset-all"
          >
            すべての区切りを自動に戻す
          </Button>
        </div>
        <p className="mb-2 text-xs text-neutral-500">
          {groups.length} グループ（最大 {maxChars} 文字）。グループをタップすると、区切りの変更・結合・表示時間の変更ができます。
          <span className="ml-1 inline-block h-3 w-3 rounded-sm border border-violet-400 bg-violet-50 align-middle" /> 手動設定あり
          <span className="ml-2 inline-block h-3 w-1 rounded-sm bg-violet-500 align-middle" /> 手動の区切り
        </p>
        {/* パネル（画面下部）を開いている間は、下に余白を足してどのグループも上へスクロールできるようにする */}
        <div className="flex flex-col gap-3" data-testid="group-list" style={selected.length ? { paddingBottom: '55vh' } : undefined}>
          {paras.map((p, pi) => (
            <div key={p.id} className="rounded-lg border border-neutral-200 bg-white p-2 dark:border-neutral-700 dark:bg-neutral-900">
              <div className="mb-1 text-xs font-semibold text-neutral-500">段落 {pi + 1}</div>
              <div className="flex flex-wrap items-stretch gap-1">
                {p.groups.map((gi) => (
                  <Chip key={groups[gi].chars[0]} g={groups[gi]} gi={gi} selected={selSet.has(gi)} onClick={onChip} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <aside
        className={`${selected.length ? 'fixed' : 'hidden'} inset-x-0 bottom-0 z-30 max-h-[50vh] overflow-y-auto rounded-t-2xl border-t border-neutral-300 bg-white p-4 shadow-2xl dark:border-neutral-700 dark:bg-neutral-900 lg:sticky lg:top-2 lg:block lg:max-h-[calc(100vh-1rem)] lg:self-start lg:rounded-lg lg:border lg:shadow-none`}
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}
      >
        {selected.length ? (
          <GroupPanel
            key={selected.join(',')}
            selected={selected}
            result={result}
            infos={infos}
            groupEdits={groupEdits}
            maxChars={maxChars}
            onGroupEdits={onGroupEdits}
            onApply={onApply}
            onPlayFrom={onPlayFrom}
            onClose={() => setHeads([])}
          />
        ) : (
          <p className="text-sm text-neutral-500">グループを選択すると、区切りの追加・結合、表示時間の変更ができます。</p>
        )}
      </aside>
    </div>
  );
}

const Chip = memo(function Chip({
  g,
  gi,
  selected,
  onClick,
}: {
  g: GroupInfo;
  gi: number;
  selected: boolean;
  onClick: (gi: number, e: React.MouseEvent) => void;
}) {
  const cls = g.manual
    ? 'border-violet-400 bg-violet-50 dark:border-violet-500 dark:bg-violet-900/40'
    : 'border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-800';
  return (
    <>
      <button
        type="button"
        onClick={(e) => onClick(gi, e)}
        className={`flex min-w-[52px] flex-col items-center rounded-md border px-1.5 py-1 leading-tight ${cls} ${selected ? 'ring-2 ring-indigo-500 ring-offset-1 dark:ring-offset-neutral-900' : ''}`}
        aria-pressed={selected}
        data-testid={`group-${g.chars[0]}`}
        data-text={g.text}
      >
        <span className="whitespace-pre text-lg font-bold">{g.text}</span>
        <span className="text-[10px] font-semibold tabular-nums">{Math.round(g.duration)}ms</span>
        <span className="text-[9px] tabular-nums text-neutral-400">{(g.start / 1000).toFixed(1)}s</span>
      </button>
      {g.pauseAfter > 0 && g.breakAfter !== 'end' && (
        <span className="self-center text-[10px] tabular-nums text-sky-700 dark:text-sky-300">+{Math.round(g.pauseAfter)}</span>
      )}
      {g.breakAfter === 'manual' && <span className="w-1 self-stretch rounded-sm bg-violet-500" aria-label="手動の区切り" />}
    </>
  );
});

function GroupPanel({
  selected,
  result,
  infos,
  groupEdits,
  maxChars,
  onGroupEdits,
  onApply,
  onPlayFrom,
  onClose,
}: {
  selected: number[];
  result: TimingResult;
  infos: CharInfo[];
  groupEdits: GroupEdits;
  maxChars: number;
  onGroupEdits: (changes: Record<number, GroupEdit | null>) => void;
  onApply: (indices: number[], patch: Patch) => void;
  onPlayFrom: (i: number) => void;
  onClose: () => void;
}) {
  const groups = result.groups;
  const sel = selected.map((gi) => groups[gi]).filter(Boolean);
  const single = sel.length === 1 ? sel[0] : null;
  const gi0 = selected[0];
  const [ms, setMs] = useState<number | undefined>(single ? Math.round(single.duration) : undefined);

  /** グループの表示時間を、各文字の表示時間に（今の比率で）割り振って固定する */
  const setDuration = (g: GroupInfo, total: number) => {
    const durs = g.chars.map((i) => result.chars[i].duration);
    const inner = g.duration - durs.reduce((a, b) => a + b, 0); // グループ内の文字間の余白
    const avail = Math.max(g.chars.length * 10, total - inner);
    const sum = durs.reduce((a, b) => a + b, 0);
    let rest = Math.round(avail);
    g.chars.forEach((i, n) => {
      const v = n === g.chars.length - 1 ? rest : Math.round(sum > 0 ? (avail * durs[n]) / sum : avail / g.chars.length);
      rest -= v;
      onApply([i], { durationMs: Math.max(0, v) });
    });
  };
  const resetDuration = (gs: GroupInfo[]) => onApply(gs.flatMap((g) => g.chars), { durationMs: undefined });
  /** グループの内側と前後の区切りを自動に戻す */
  const resetBreaks = (idxs: number[]) => {
    const ch: Record<number, null> = {};
    for (const gi of idxs) {
      const g = groups[gi];
      for (const i of g.chars) if (groupEdits[i] !== undefined) ch[i] = null;
      const prev = groups[gi - 1];
      if (prev) {
        const pl = prev.chars[prev.chars.length - 1];
        if (groupEdits[pl] !== undefined) ch[pl] = null;
      }
    }
    onGroupEdits(ch);
  };

  /** gi と gi+1 を結合できるか（できない場合は理由） */
  const joinBlock = (gi: number): string | null => {
    const a = groups[gi];
    const b = groups[gi + 1];
    if (!a || !b) return 'となりのグループがありません';
    if (a.breakAfter === 'hard') return '句読点・改行・息継ぎ・停止の位置では結合できません';
    if (a.chars.length + b.chars.length > maxChars) return `結合すると ${maxChars} 文字を超えます`;
    return null;
  };
  /**
   * 手動の分割・結合が周りのグループに波及しないよう、対象の前後の区切り（自動のもの）を固定する。
   * 例：「天然物｜の」の「天」の後で分割しても「天｜然物｜の」になり、「然物の」にはならない。
   */
  const pin = (fromGi: number, toGi: number): Record<number, GroupEdit> => {
    const ch: Record<number, GroupEdit> = {};
    const before = groups[fromGi - 1];
    if (before && before.breakAfter === 'auto') ch[before.chars[before.chars.length - 1]] = 'break';
    const last = groups[toGi];
    if (last && last.breakAfter === 'auto') ch[last.chars[last.chars.length - 1]] = 'break';
    return ch;
  };
  const join = (gi: number) => {
    const a = groups[gi];
    onGroupEdits({ ...pin(gi, gi + 1), [a.chars[a.chars.length - 1]]: 'join' });
  };
  const split = (gi: number, afterChar: number) => onGroupEdits({ ...pin(gi, gi), [afterChar]: 'break' });

  if (single) {
    const prevBlock = joinBlock(gi0 - 1);
    const nextBlock = joinBlock(gi0);
    return (
      <div className="flex flex-col gap-3" data-testid="group-panel">
        <div className="flex items-start justify-between">
          <div>
            <div className="whitespace-pre text-4xl font-bold">{single.text}</div>
            <div className="text-xs text-neutral-500">
              {single.chars.length} 文字 ／ {+single.chars.reduce((a, i) => a + result.chars[i].morae, 0).toFixed(2)} 拍 ／{' '}
              {Math.round(single.duration)} ms ／ {(single.start / 1000).toFixed(2)}秒〜
            </div>
          </div>
          <Button variant="ghost" onClick={onClose} aria-label="閉じる">
            ✕
          </Button>
        </div>

        {single.chars.length > 1 && (
          <div>
            <div className="mb-1 text-xs text-neutral-600 dark:text-neutral-300">分割する位置を選ぶ</div>
            <div className="flex items-center gap-1 text-2xl font-bold">
              {single.chars.map((i, n) => (
                <span key={i} className="flex items-center gap-1">
                  <span>{infos[i].ch}</span>
                  {n < single.chars.length - 1 && (
                    <button
                      className="rounded border border-dashed border-violet-400 px-1.5 py-1 text-sm font-normal text-violet-700 hover:bg-violet-50 dark:text-violet-300"
                      onClick={() => split(gi0, i)}
                      aria-label={`「${infos[i].ch}」の後で分割`}
                      data-testid={`split-after-${i}`}
                    >
                      ｜分割
                    </button>
                  )}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button onClick={() => join(gi0 - 1)} disabled={!!prevBlock} title={prevBlock ?? ''} data-testid="join-prev">
            ← 前と結合
          </Button>
          <Button onClick={() => join(gi0)} disabled={!!nextBlock} title={nextBlock ?? ''} data-testid="join-next">
            次と結合 →
          </Button>
        </div>
        {(prevBlock || nextBlock) && (
          <p className="text-xs text-neutral-500">
            {prevBlock && `前と結合：${prevBlock}。`}
            {nextBlock && `次と結合：${nextBlock}。`}
          </p>
        )}

        <div className="flex items-end gap-2">
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="text-neutral-600 dark:text-neutral-300">グループの表示時間（ms）</span>
            <NumberInput value={ms} min={10} max={60000} step={10} onChange={setMs} ariaLabel="グループの表示時間" />
          </label>
          <Button variant="primary" onClick={() => ms !== undefined && setDuration(single, ms)} data-testid="group-apply-duration">
            適用
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" onClick={() => resetDuration([single])}>
            表示時間を自動に戻す
          </Button>
          <Button variant="danger" onClick={() => resetBreaks([gi0])} data-testid="group-reset-breaks">
            区切りを自動に戻す
          </Button>
          <Button onClick={() => onPlayFrom(single.chars[0])}>▶ ここから再生</Button>
        </div>
      </div>
    );
  }

  // 複数選択
  const contiguous = selected.every((g, n) => n === 0 || g === selected[n - 1] + 1);
  const totalChars = sel.reduce((a, g) => a + g.chars.length, 0);
  const mergeBlock = !contiguous
    ? 'となり合ったグループを選んでください'
    : totalChars > maxChars
      ? `合計 ${totalChars} 文字で ${maxChars} 文字を超えます`
      : selected.slice(0, -1).some((g) => groups[g].breakAfter === 'hard')
        ? '句読点・改行・息継ぎ・停止をまたいでいます'
        : null;
  return (
    <div className="flex flex-col gap-3" data-testid="group-panel">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-lg font-bold">{sel.length} グループを一括編集</div>
          <div className="text-xs text-neutral-500">{sel.map((g) => g.text).join(' ／ ')}</div>
        </div>
        <Button variant="ghost" onClick={onClose} aria-label="閉じる">
          ✕
        </Button>
      </div>
      <div className="flex items-end gap-2">
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="text-neutral-600 dark:text-neutral-300">各グループの表示時間（ms）</span>
          <NumberInput value={ms} min={10} max={60000} step={10} onChange={setMs} placeholder="例: 600" ariaLabel="各グループの表示時間" />
        </label>
        <Button variant="primary" onClick={() => ms !== undefined && sel.forEach((g) => setDuration(g, ms))} data-testid="group-apply-duration">
          適用
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() =>
            onGroupEdits({
              ...pin(selected[0], selected[selected.length - 1]),
              ...Object.fromEntries(sel.slice(0, -1).map((g) => [g.chars[g.chars.length - 1], 'join' as const])),
            })
          }
          disabled={!!mergeBlock}
          title={mergeBlock ?? ''}
          data-testid="groups-merge"
        >
          選択したグループを結合
        </Button>
        <Button variant="danger" onClick={() => resetDuration(sel)}>
          表示時間を自動に戻す
        </Button>
        <Button variant="danger" onClick={() => resetBreaks(selected)}>
          区切りを自動に戻す
        </Button>
      </div>
      {mergeBlock && <p className="text-xs text-neutral-500">結合：{mergeBlock}。</p>}
    </div>
  );
}
