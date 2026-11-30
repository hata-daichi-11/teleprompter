import { DEFAULT_DISPLAY, DEFAULT_TIMING } from '../core/defaults';
import type { DisplaySettings, FontKey, ScriptDoc, TimePosition, TimingSettings } from '../core/types';
import type { TimingResult } from '../core/timing';
import { Button, Field, NumberInput, Section, Select, Slider, Toggle } from './common';
import { PreviewStage } from './PreviewStage';
import { boxMetrics } from './stageStyle';

export function SettingsTab({
  timing,
  display,
  doc,
  result,
  sample,
  onTiming,
  onDisplay,
  onDoc,
  onModeChange,
}: {
  timing: TimingSettings;
  display: DisplaySettings;
  doc: ScriptDoc;
  result: TimingResult;
  sample: string;
  onTiming: (p: Partial<TimingSettings>) => void;
  onDisplay: (p: Partial<DisplaySettings>) => void;
  onDoc: (p: Partial<ScriptDoc>) => void;
  onModeChange: (m: ScriptDoc['mode']) => void;
}) {
  const ms = (key: keyof TimingSettings, label: string, max = 10000) => (
    <Field label={label}>
      <NumberInput
        value={timing[key] as number}
        min={0}
        max={max}
        step={50}
        onChange={(v) => onTiming({ [key]: v ?? 0 } as Partial<TimingSettings>)}
        ariaLabel={label}
      />
    </Field>
  );
  const factor = (key: keyof TimingSettings, label: string) => (
    <Field label={label}>
      <NumberInput
        value={timing[key] as number}
        min={0.1}
        max={5}
        step={0.05}
        onChange={(v) => v !== undefined && onTiming({ [key]: v } as Partial<TimingSettings>)}
        ariaLabel={label}
      />
    </Field>
  );

  const fitted = boxMetrics(display, typeof window !== 'undefined' ? window.innerWidth : undefined);
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="order-first lg:order-last">
        <div className="lg:sticky lg:top-2">
          <Section title="プレビュー（リアルタイム反映）">
            <PreviewStage display={display} sample={sample} onChange={onDisplay} />
          </Section>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <Section title="速度・時間">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="時間調整モード">
              <Select
                value={doc.mode}
                onChange={onModeChange}
                options={[
                  { value: 'target', label: '目標時間固定' },
                  { value: 'speed', label: '速度固定' },
                ]}
                ariaLabel="時間調整モード"
              />
            </Field>
            <Field
              label="基本表示間隔（ms/モーラ）"
              hint={doc.mode === 'target' ? `目標時間固定中は自動: ${result.msPerMora.toFixed(0)} ms` : '速度固定モードで使用'}
            >
              <NumberInput
                value={doc.mode === 'target' ? Math.round(result.msPerMora) : doc.baseMsPerMora}
                min={10}
                max={2000}
                step={5}
                disabled={doc.mode === 'target'}
                onChange={(v) => v !== undefined && onDoc({ baseMsPerMora: v })}
                ariaLabel="基本表示間隔"
              />
            </Field>
            <Field label="全体の再生速度（倍）">
              <NumberInput
                value={timing.playbackRate}
                min={0.25}
                max={3}
                step={0.05}
                onChange={(v) => v !== undefined && onTiming({ playbackRate: v })}
                ariaLabel="全体の再生速度"
              />
            </Field>
            {factor('kanjiFactor', '漢字の発音時間補正')}
            {factor('hiraganaFactor', 'ひらがなの発音時間補正')}
            {factor('katakanaFactor', 'カタカナの発音時間補正')}
            {factor('alnumFactor', '英数字の発音時間補正')}
            {ms('interCharGapMs', '文字間の余白時間（ms）', 2000)}
            <Field label="戻る文字数">
              <NumberInput value={timing.backChars} min={1} max={100} step={1} onChange={(v) => v && onTiming({ backChars: Math.round(v) })} ariaLabel="戻る文字数" />
            </Field>
          </div>
        </Section>

        <Section title="句読点・改行・息継ぎの停止時間">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {ms('commaMs', '読点「、」（ms）')}
            {ms('periodMs', '句点「。」（ms）')}
            {ms('questionMs', '疑問符・感嘆符（ms）')}
            {ms('lineBreakMs', '改行（ms）')}
            {ms('paragraphMs', '段落の切り替え（ms）')}
            {ms('breathMs', '息継ぎ（ms）')}
          </div>
          <p className="mt-2 text-xs text-neutral-500">
            句点と改行のように停止が連続する場合は、長いほうの時間だけ停止します（重複して加算しません）。
          </p>
        </Section>

        <Section title="カウントダウン・終了">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="開始前カウントダウン（秒）">
              <NumberInput value={timing.countdownSec} min={0} max={30} step={1} onChange={(v) => onTiming({ countdownSec: v ?? 0 })} ariaLabel="カウントダウン" />
            </Field>
            <Field label="終了後の余白時間（秒）">
              <NumberInput value={timing.endPaddingSec} min={0} max={30} step={0.5} onChange={(v) => onTiming({ endPaddingSec: v ?? 0 })} ariaLabel="終了後の余白時間" />
            </Field>
          </div>
          <Toggle checked={timing.countdownOnResume} onChange={(v) => onTiming({ countdownOnResume: v })} label="一時停止からの再開時にもカウントダウンする" />
          <p className="mt-1 text-xs text-neutral-500">カウントダウンと終了後の余白は目標時間に含みません。</p>
        </Section>

        <Section title="表示単位（同時に表示する文字数）">
          <div className="flex overflow-hidden rounded-md border border-neutral-300 text-sm dark:border-neutral-600" role="group" aria-label="最大同時表示文字数">
            {([1, 2, 3] as const).map((n) => (
              <button
                key={n}
                className={`flex-1 px-2 py-2 ${display.maxChars === n ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-neutral-800'}`}
                onClick={() => onDisplay({ maxChars: n })}
                aria-pressed={display.maxChars === n}
                data-testid={`maxchars-${n}`}
              >
                {n === 1 ? '1文字表示' : `最大${n}文字表示`}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            {display.maxChars === 1
              ? '従来どおり、一文字ずつ同じ位置に表示します。'
              : `単語・熟語・助詞などの自然なまとまりで、1〜${display.maxChars}文字ずつ同じ位置に表示します。区切りはタイミングタブで変更できます。表示モードを変えても目標時間・停止時間は変わりません。`}
          </p>
          <div className={display.maxChars === 1 ? 'opacity-50' : ''}>
            <Toggle checked={timing.autoGroup} onChange={(v) => onTiming({ autoGroup: v })} label="自然な区切りによる自動分割（オフ：先頭から上限の文字数ずつ）" />
            <Toggle checked={timing.attachParticles} onChange={(v) => onTiming({ attachParticles: v })} label="助詞・助動詞を直前の単語にまとめる" />
            <Toggle checked={timing.preferCompounds} onChange={(v) => onTiming({ preferCompounds: v })} label="熟語・複合語を優先してまとめる" />
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="グループ間の余白時間（ms）">
                <NumberInput value={timing.groupGapMs} min={0} max={2000} step={10} onChange={(v) => onTiming({ groupGapMs: v ?? 0 })} ariaLabel="グループ間の余白時間" />
              </Field>
              <Field label={`文字間隔（${display.letterSpacing.toFixed(2)}em）`}>
                <Slider value={display.letterSpacing} min={-0.1} max={0.5} step={0.05} onChange={(v) => onDisplay({ letterSpacing: Math.round(v * 100) / 100 })} ariaLabel="文字間隔" />
              </Field>
            </div>
          </div>
          {fitted.fitted && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300" data-testid="font-fitted">
              この画面の幅では {display.maxChars} 文字分が入りきらないため、文字サイズを {fitted.font}px に縮小して表示します（表示中の文字数では変わりません）。
            </p>
          )}
        </Section>

        <Section title="文字の表示">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label={`文字サイズ（${display.fontSize}px）`}>
              <Slider value={display.fontSize} min={24} max={600} step={2} onChange={(v) => onDisplay({ fontSize: v })} ariaLabel="文字サイズ" />
            </Field>
            <Field label="フォント">
              <Select<FontKey>
                value={display.fontFamily}
                onChange={(v) => onDisplay({ fontFamily: v })}
                options={[
                  { value: 'sans', label: 'ゴシック' },
                  { value: 'serif', label: '明朝' },
                  { value: 'rounded', label: '丸ゴシック' },
                  { value: 'mono', label: '等幅' },
                ]}
                ariaLabel="フォント"
              />
            </Field>
            <Field label={`文字の太さ（${display.fontWeight}）`}>
              <Slider value={display.fontWeight} min={100} max={900} step={100} onChange={(v) => onDisplay({ fontWeight: v })} ariaLabel="文字の太さ" />
            </Field>
            <Field label="文字色">
              <input type="color" className="h-10 w-full rounded-md border border-neutral-300" value={display.color} onChange={(e) => onDisplay({ color: e.target.value })} aria-label="文字色" />
            </Field>
            <Field label="背景色">
              <input type="color" className="h-10 w-full rounded-md border border-neutral-300" value={display.background} onChange={(e) => onDisplay({ background: e.target.value })} aria-label="背景色" />
            </Field>
            <div />
            <Field label="X 座標（%）">
              <NumberInput value={display.posX} min={0} max={100} step={0.5} onChange={(v) => v !== undefined && onDisplay({ posX: v })} ariaLabel="X座標" />
            </Field>
            <Field label="Y 座標（%）">
              <NumberInput value={display.posY} min={0} max={100} step={0.5} onChange={(v) => v !== undefined && onDisplay({ posY: v })} ariaLabel="Y座標" />
            </Field>
            <div className="flex items-end">
              <Button onClick={() => onDisplay({ posX: 50, posY: 50 })}>中央に戻す</Button>
            </div>
          </div>
        </Section>

        <Section title="経過時間・操作ボタン">
          <Toggle checked={display.showTime} onChange={(v) => onDisplay({ showTime: v })} label="経過時間を表示" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="表示位置">
              <Select<TimePosition>
                value={display.timePosition}
                onChange={(v) => onDisplay({ timePosition: v })}
                options={[
                  { value: 'top-left', label: '左上' },
                  { value: 'top-center', label: '上中央' },
                  { value: 'top-right', label: '右上' },
                  { value: 'bottom-left', label: '左下' },
                  { value: 'bottom-center', label: '下中央' },
                  { value: 'bottom-right', label: '右下' },
                ]}
                ariaLabel="経過時間の表示位置"
              />
            </Field>
            <Field label={`文字サイズ（${display.timeFontSize}px）`}>
              <Slider value={display.timeFontSize} min={8} max={48} step={1} onChange={(v) => onDisplay({ timeFontSize: v })} ariaLabel="経過時間の文字サイズ" />
            </Field>
            <Field label={`透明度（${Math.round(display.timeOpacity * 100)}%）`}>
              <Slider value={display.timeOpacity} min={0.05} max={1} step={0.05} onChange={(v) => onDisplay({ timeOpacity: v })} ariaLabel="経過時間の透明度" />
            </Field>
          </div>
          <Toggle checked={display.showProgress} onChange={(v) => onDisplay({ showProgress: v })} label="進捗バーを表示" />
          <Toggle checked={display.showControls} onChange={(v) => onDisplay({ showControls: v })} label="操作ボタンを表示（オフでも画面タップで一時表示）" />
          <Toggle checked={display.autoHideControls} onChange={(v) => onDisplay({ autoHideControls: v })} label="再生中は操作ボタンを自動で隠す" />
        </Section>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="danger"
            onClick={() => {
              if (confirm('時間・停止の設定を初期値に戻しますか？')) onTiming(DEFAULT_TIMING);
            }}
          >
            時間設定を初期化
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              if (confirm('表示設定を初期値に戻しますか？')) onDisplay(DEFAULT_DISPLAY);
            }}
          >
            表示設定を初期化
          </Button>
        </div>
      </div>
    </div>
  );
}
