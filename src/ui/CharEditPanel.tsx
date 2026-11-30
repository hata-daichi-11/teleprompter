import { countMorae } from '../core/text';
import type { TimingResult } from '../core/timing';
import type { CharInfo, CharOverride, Overrides, TimingSettings } from '../core/types';
import { Button, Field, NumberInput, TextInput, Toggle } from './common';

type Patch = { [K in keyof CharOverride]?: CharOverride[K] | undefined };

/** 選択中の文字の共通の値（異なる場合は undefined と mixed=true） */
function common<K extends keyof CharOverride>(sel: number[], ov: Overrides, key: K): { value: CharOverride[K] | undefined; mixed: boolean } {
  const vals = sel.map((i) => ov[i]?.[key]);
  const first = vals[0];
  const mixed = vals.some((v) => v !== first);
  return { value: mixed ? undefined : first, mixed };
}

export function CharEditPanel({
  selected,
  infos,
  result,
  overrides,
  timing,
  onApply,
  onReset,
  onClose,
  onPlayFrom,
}: {
  selected: number[];
  infos: CharInfo[];
  result: TimingResult;
  overrides: Overrides;
  timing: TimingSettings;
  onApply: (indices: number[], patch: Patch) => void;
  onReset: (indices: number[]) => void;
  onClose: () => void;
  onPlayFrom: (i: number) => void;
}) {
  const sel = selected.filter((i) => i < infos.length);
  if (sel.length === 0) return null;
  const single = sel.length === 1 ? infos[sel[0]] : null;
  const tc = single ? result.chars[single.i] : null;
  const speechSel = sel.filter((i) => infos[i].kind === 'speech');
  const allSpeech = speechSel.length === sel.length;
  const nonSpeechOnly = speechSel.length === 0;

  const reading = common(sel, overrides, 'reading');
  const morae = common(sel, overrides, 'morae');
  const duration = common(sel, overrides, 'durationMs');
  const speed = common(sel, overrides, 'speed');
  const pause = common(sel, overrides, 'pauseAfterMs');
  const breath = common(sel, overrides, 'breath');
  const breathMs = common(sel, overrides, 'breathMs');

  const apply = (p: Patch) => onApply(sel, p);
  const mixedPh = (m: boolean, auto: string) => (m ? '（複数の値）' : auto);

  const autoReading = single ? single.reading : '';
  const autoMorae = single ? +single.morae.toFixed(2) : undefined;
  const effMorae = single && tc ? +tc.morae.toFixed(2) : undefined;
  const pauseLabel = nonSpeechOnly ? '停止時間（ms）' : '文字表示後の停止時間（ms・追加）';
  const autoPause = single && tc ? (single.kind === 'speech' ? '0' : String(Math.round(tc.pauseOwn))) : '';

  return (
    <div className="flex flex-col gap-3" data-testid="char-edit-panel">
      <div className="flex items-start justify-between gap-2">
        <div>
          {single ? (
            <div className="flex items-baseline gap-3">
              <span className="text-4xl font-bold">{displayChar(single.ch)}</span>
              <span className="text-xs text-neutral-500">
                {kindLabel(single)} ／ {(tc!.start / 1000).toFixed(2)}秒〜 ／ 表示 {Math.round(tc!.duration)} ms
              </span>
            </div>
          ) : (
            <div className="text-lg font-bold">{sel.length} 文字を一括編集</div>
          )}
          {single?.estimated && !overrides[single.i]?.reading && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
              単語全体の読みを各文字に暫定配分しています。必要に応じて修正してください。
            </p>
          )}
        </div>
        <Button variant="ghost" onClick={onClose} aria-label="閉じる">
          ✕
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {allSpeech && (
          <Field label="読み仮名" hint={single ? `自動: ${autoReading || '（なし）'}` : '一括では同じ読みを設定'}>
            <TextInput
              value={reading.value ?? ''}
              placeholder={mixedPh(reading.mixed, autoReading || '読み')}
              onChange={(e) => {
                const v = e.target.value;
                apply({ reading: v === '' ? undefined : v });
              }}
              aria-label="読み仮名"
              data-testid="edit-reading"
            />
          </Field>
        )}
        {allSpeech && (
          <Field
            label="発音の長さ（モーラ）"
            hint={
              single
                ? `自動: ${autoMorae}${reading.value ? ` ／ 読みから: ${countMorae(reading.value)}` : ''} ／ 現在: ${effMorae}`
                : undefined
            }
          >
            <NumberInput
              value={morae.value}
              allowEmpty
              min={0}
              max={50}
              step={0.5}
              placeholder={mixedPh(morae.mixed, '自動')}
              onChange={(v) => apply({ morae: v })}
              ariaLabel="発音の長さ"
            />
          </Field>
        )}
        <Field label="表示時間（ms・固定）" hint={single && tc ? `現在: ${Math.round(tc.duration)} ms` : '空欄で自動計算'}>
          <NumberInput
            value={duration.value}
            allowEmpty
            min={0}
            max={60000}
            step={10}
            placeholder={mixedPh(duration.mixed, '自動')}
            onChange={(v) => apply({ durationMs: v })}
            ariaLabel="表示時間"
          />
        </Field>
        {allSpeech && (
          <Field label="速度補正係数（×表示時間）" hint="1.5 で 1.5 倍長く表示">
            <NumberInput
              value={speed.value}
              allowEmpty
              min={0.05}
              max={20}
              step={0.1}
              placeholder={mixedPh(speed.mixed, '1.0')}
              onChange={(v) => apply({ speed: v })}
              ariaLabel="速度補正係数"
            />
          </Field>
        )}
        <Field label={pauseLabel}>
          <NumberInput
            value={pause.value}
            allowEmpty
            min={0}
            max={60000}
            step={50}
            placeholder={mixedPh(pause.mixed, single ? autoPause : '自動')}
            onChange={(v) => apply({ pauseAfterMs: v })}
            ariaLabel="停止時間"
          />
        </Field>
        <div className="flex flex-col gap-1">
          <Toggle
            checked={!!breath.value}
            onChange={(v) => apply({ breath: v || undefined, breathMs: v ? breathMs.value : undefined })}
            label={<span data-testid="edit-breath">この後に息継ぎ{breath.mixed ? '（一部）' : ''}</span>}
          />
          {breath.value && (
            <NumberInput
              value={breathMs.value}
              allowEmpty
              min={0}
              max={10000}
              step={50}
              placeholder={`${timing.breathMs}（既定）`}
              onChange={(v) => apply({ breathMs: v })}
              ariaLabel="息継ぎ時間"
            />
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="danger" onClick={() => onReset(sel)} data-testid="edit-reset">
          自動計算に戻す
        </Button>
        <Button onClick={() => onPlayFrom(Math.min(...sel))}>▶ この文字から再生</Button>
      </div>
    </div>
  );
}

export function displayChar(ch: string): string {
  if (ch === '\n') return '↵';
  if (ch === ' ' || ch === '　') return '␣';
  return ch;
}

function kindLabel(c: CharInfo): string {
  switch (c.kind) {
    case 'speech':
      return '発音';
    case 'punct':
      return c.pause === 'comma' ? '読点' : c.pause === 'period' ? '句点' : '疑問符・感嘆符';
    case 'newline':
      return c.pause === 'paragraph' ? '段落' : '改行';
    case 'space':
      return '空白';
    default:
      return '記号（表示なし）';
  }
}
