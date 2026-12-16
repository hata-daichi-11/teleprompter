import { useEffect, useMemo, useRef, useState } from 'react';
import { IDEAL_MORA_PER_SEC, MIN_PAUSE_SEC, type VoiceReport } from '../audio/analyzeVoice';
import { cachedLocalSpeech, installLocalSpeech, localSpeechAvailability, speechSupported, type LocalAvailability } from '../audio/speech';
import { MAX_RECORD_MIN } from '../audio/recorder';
import type { RecordingSettings } from '../core/types';
import { saveFile } from './saveFile';
import type { Take, TakeMeta, TakeRepository } from '../storage/takes';
import { Button, Section, Select, Toggle } from './common';
import { TimelineCharts } from './TimelineCharts';
import { IconPlay } from './icons';
import { diag, errorText } from '../diagnostics';
import { framesCsv, micNotes, segmentsCsv, sentencesCsv, sourceText, speechModeNote, takeReportText, takesSummaryCsv, textBundle, timelineText, transcriptText } from '../audio/reportText';
import { ImportSection, type ImportRequest } from './ImportSection';

const fmt = (v: number | null | undefined, digits = 0, unit = '') =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(digits)}${unit ? ` ${unit}` : ''}`;

const dateText = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const durText = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

export function RecordingsTab({
  repo,
  takes,
  selected,
  onSelect,
  onChanged,
  recording,
  onRecording,
  canRecord,
  onPlay,
  canPlay,
  onImport,
  scriptTitle,
  busy,
}: {
  repo: TakeRepository;
  takes: TakeMeta[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChanged: () => void;
  recording: RecordingSettings;
  onRecording: (p: Partial<RecordingSettings>) => void;
  canRecord: boolean;
  onPlay: () => void;
  canPlay: boolean;
  /** 録音ファイルを読み込んで分析する */
  onImport: (req: ImportRequest) => void;
  scriptTitle: string;
  busy: boolean;
}) {
  const current = takes.find((t) => t.id === selected) ?? takes[0] ?? null;
  const prev = current ? takes[takes.indexOf(current) + 1] ?? null : null;
  return (
    <div className="flex flex-col gap-3" data-testid="recordings-tab">
      <RecordingSettingsSection recording={recording} onRecording={onRecording} canRecord={canRecord} binary={repo.binary} onPlay={onPlay} canPlay={canPlay} />
      <ImportSection scriptTitle={scriptTitle} binary={repo.binary} onImport={onImport} busy={busy} />
      {takes.length > 0 && (
        <Section title={`録音の記録（${takes.length} 件）`}>
          <TakeList takes={takes} current={current?.id ?? null} onSelect={onSelect} />
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              onClick={async () => {
                const all = (await Promise.all(takes.map((t) => repo.get(t.id)))).filter((t): t is Take => !!t);
                saveFile(`録音の一覧_${scriptTitle || '原稿'}.csv`.replace(/[\\/:*?"<>|]/g, '_'), takesSummaryCsv(all), 'text/csv');
              }}
              data-testid="export-takes-csv"
            >
              一覧を CSV で書き出し（全 {takes.length} 件の数値・文字起こし）
            </Button>
          </div>
        </Section>
      )}
      {current && <TakeReport key={current.id} repo={repo} meta={current} prevId={prev?.id ?? null} onDeleted={() => { onSelect(null); onChanged(); }} />}
    </div>
  );
}

function RecordingSettingsSection({
  recording,
  onRecording,
  canRecord,
  binary,
  onPlay,
  canPlay,
}: {
  recording: RecordingSettings;
  onRecording: (p: Partial<RecordingSettings>) => void;
  canRecord: boolean;
  binary: boolean;
  onPlay: () => void;
  canPlay: boolean;
}) {
  const [local, setLocal] = useState<LocalAvailability | null>(() => cachedLocalSpeech());
  const [busy, setBusy] = useState(false);
  const probe = async () => {
    setBusy(true);
    setLocal(await localSpeechAvailability());
    setBusy(false);
  };

  if (!canRecord) {
    return (
      <Section title="録音・音声分析">
        <p className="text-sm text-neutral-600 dark:text-neutral-300" data-testid="record-unsupported">
          このブラウザ（またはこの開き方）ではマイクを使えないため、録音できません。マイクは HTTPS のページ（Web 公開版）か、PC の Chrome・Edge で開いた単体 HTML 版で使えます。
        </p>
      </Section>
    );
  }
  return (
    <Section title="録音・音声分析">
      <div className="flex flex-col gap-2 text-sm">
        <p className="text-neutral-600 dark:text-neutral-300">
          原稿を読み上げる声を録音し、<b>声のトーン（高さ・抑揚）・明るさ・大きさ・速さ・聞き取りやすさ</b>を 10 ミリ秒ごとに記録・分析します。録音と分析はこの端末の中だけで行います。
        </p>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
          <Toggle checked={recording.recordOnPlay} onChange={(v) => onRecording({ recordOnPlay: v })} label="再生と同時に録音する" />
          <Toggle checked={recording.saveAudio} onChange={(v) => onRecording({ saveAudio: v })} label="音声も保存する（分析結果は常に保存）" />
          {recording.recordOnPlay && (
            <Button variant="primary" onClick={onPlay} disabled={!canPlay} data-testid="record-play">
              <IconPlay /> 録音しながら再生
            </Button>
          )}
        </div>
        {!binary && recording.saveAudio && <p className="text-xs text-amber-700 dark:text-amber-300">この保存先（{'LocalStorage・一時メモリ'}）では音声を保存できないため、分析結果だけを保存します。</p>}
        <div className="grid gap-2 sm:grid-cols-[minmax(0,240px)_1fr] sm:items-start">
          <label className="flex flex-col gap-1">
            <span className="text-neutral-600 dark:text-neutral-300">文字起こし</span>
            <Select
              value={recording.transcribe}
              onChange={(v) => onRecording({ transcribe: v })}
              options={[
                { value: 'local', label: '端末内の音声認識だけを使う' },
                { value: 'cloud', label: 'ブラウザの音声認識サービスも使う' },
                { value: 'off', label: '文字起こししない' },
              ]}
              ariaLabel="文字起こし"
            />
          </label>
          <div className="text-xs text-neutral-600 dark:text-neutral-400 sm:pt-6" data-testid="transcribe-status">
            {!speechSupported() && recording.transcribe !== 'off' && 'このブラウザは音声認識に対応していないため、文字起こしはできません（声の分析はできます）。'}
            {speechSupported() && recording.transcribe === 'local' && (
              <>
                {(local === null || local === 'crashed') && (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    {local === 'crashed'
                      ? '前回の確認中にページが終了したため、このブラウザでは端末内の音声認識を使えない可能性があります。'
                      : '端末内の日本語音声認識を使えるか、まだ確認していません。'}
                    <Button disabled={busy} onClick={() => void probe()} data-testid="probe-local-speech">
                      {busy ? '確認中…' : local === 'crashed' ? 'もう一度確認する' : '確認する'}
                    </Button>
                  </span>
                )}
                {local === 'available' && '✓ 端末内の日本語音声認識を使えます。音声は外部に送信されません。'}
                {(local === 'downloadable' || local === 'downloading') && (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    端末内の日本語音声認識のデータ（初回のみ）が必要です。
                    <Button
                      disabled={busy || local === 'downloading'}
                      onClick={async () => {
                        setBusy(true);
                        const ok = await installLocalSpeech();
                        setBusy(false);
                        if (ok) setLocal('available');
                        else await probe();
                      }}
                    >
                      {busy || local === 'downloading' ? 'ダウンロード中…' : 'ダウンロード'}
                    </Button>
                  </span>
                )}
                {(local === 'unavailable' || local === 'unsupported') &&
                  'このブラウザでは端末内の音声認識を使えないため、文字起こしはしません（声の分析はできます）。文字起こしが必要な場合は「ブラウザの音声認識サービスも使う」を選んでください。'}
              </>
            )}
            {speechSupported() && recording.transcribe === 'cloud' && (
              <span className="text-amber-800 dark:text-amber-300">
                ⚠ ブラウザによっては、録音中の音声がブラウザの提供元の音声認識サーバー（Chrome では Google、Safari では Apple）に送られます。原稿の内容を外部に送りたくない場合は使わないでください。
              </span>
            )}
          </div>
        </div>
        <details className="text-xs text-neutral-600 dark:text-neutral-400">
          <summary className="cursor-pointer select-none">録音の方法と注意</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>再生画面の「録音」ボタンでも録音を開始・終了できます。原稿の最後まで再生する・停止する・最初から再生する・編集に戻ると、そこまでを 1 回分として分析・保存します。</li>
            <li>正確に測るため、ブラウザの自動音量調整・雑音除去・エコー除去を切って、圧縮せずに録音します（端末によっては切れない場合があり、その場合は分析画面の「録音の条件」に表示します）。</li>
            <li>音量・明るさの値はマイクと距離に左右されます。同じ端末・同じ位置で録音した回どうしで比べてください。</li>
            <li>1 回の録音は最長 {MAX_RECORD_MIN} 分です。音声は 24kHz・16bit で保存します（1 分あたり約 2.9MB）。</li>
          </ul>
        </details>
      </div>
    </Section>
  );
}

function TakeList({ takes, current, onSelect }: { takes: TakeMeta[]; current: string | null; onSelect: (id: string) => void }) {
  const th = 'px-2 py-1 text-left font-medium text-neutral-500 whitespace-nowrap';
  const td = 'px-2 py-1.5 tabular-nums whitespace-nowrap';
  return (
    <div className="-mx-1 overflow-x-auto" data-allow-scroll>
      <table className="w-full text-sm" data-testid="take-list">
        <thead>
          <tr className="border-b border-neutral-200 dark:border-neutral-700">
            <th className={th}>日時</th>
            <th className={th}>長さ</th>
            <th className={th}>聞き取りやすさ</th>
            <th className={th}>高さ</th>
            <th className={th}>明るさ</th>
            <th className={th}>大きさ</th>
            <th className={th}>速さ</th>
            <th className={th}>認識一致</th>
          </tr>
        </thead>
        <tbody>
          {takes.map((t) => (
            <tr
              key={t.id}
              onClick={() => onSelect(t.id)}
              className={`cursor-pointer border-b border-neutral-100 last:border-0 dark:border-neutral-800 ${t.id === current ? 'bg-indigo-50 dark:bg-indigo-950/60' : 'hover:bg-neutral-50 dark:hover:bg-neutral-800'}`}
              aria-selected={t.id === current}
              data-testid="take-row"
            >
              <td className={td}>
                {dateText(t.createdAt)}
                {t.fromFile && <span className="ml-1 rounded bg-neutral-200 px-1 text-[10px] text-neutral-600 dark:bg-neutral-700 dark:text-neutral-300">ファイル</span>}
              </td>
              <td className={td}>{durText(t.durationSec)}</td>
              <td className={`${td} font-semibold`}>{t.score}</td>
              <td className={td}>{fmt(t.medianHz, 0, 'Hz')}</td>
              <td className={td}>{fmt(t.centroidHz, 0, 'Hz')}</td>
              <td className={td}>{fmt(t.lufs, 1, 'LUFS')}</td>
              <td className={td}>{fmt(t.moraPerSec, 2, 'モーラ/秒')}</td>
              <td className={td}>{t.accuracy === null ? '—' : `${(t.accuracy * 100).toFixed(0)}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TakeReport({ repo, meta, prevId, onDeleted }: { repo: TakeRepository; meta: TakeMeta; prevId: string | null; onDeleted: () => void }) {
  const [take, setTake] = useState<Take | null>(null);
  const [prev, setPrev] = useState<Take | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const wavRef = useRef<ArrayBuffer | null>(null);

  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    (async () => {
      try {
        const t = await repo.get(meta.id);
        if (!alive) return;
        if (!t) {
          setError('録音のデータが見つかりません');
          return;
        }
        setTake(t);
        if (prevId) void repo.get(prevId).then((p) => alive && setPrev(p ?? null));
        if (t.audioRate) {
          const wav = await repo.getAudio(meta.id);
          if (wav && alive) {
            wavRef.current = wav;
            url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
            setAudioUrl(url);
          }
        }
      } catch (e) {
        setError(`録音を読み込めません: ${errorText(e)}`);
      }
    })();
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [repo, meta.id, prevId]);

  // 再生位置をグラフに反映
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    let raf = 0;
    const tick = () => {
      setTime(a.currentTime);
      if (!a.paused) raf = requestAnimationFrame(tick);
    };
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };
    a.addEventListener('play', on);
    a.addEventListener('seeked', on);
    a.addEventListener('timeupdate', on);
    return () => {
      cancelAnimationFrame(raf);
      a.removeEventListener('play', on);
      a.removeEventListener('seeked', on);
      a.removeEventListener('timeupdate', on);
    };
  }, [audioUrl]);

  if (error) return <Section title="録音の分析">{error}</Section>;
  if (!take) return <Section title="録音の分析">読み込み中…</Section>;
  const r = take.report;
  const p = prev?.report ?? null;
  const base = `録音_${take.scriptTitle || '原稿'}_${new Date(take.createdAt).toISOString().slice(0, 16).replace(/[:T]/g, '-')}`.replace(/[\\/:*?"<>|]/g, '_');

  const seek = (t: number) => {
    const a = audioRef.current;
    if (!a) return;
    a.currentTime = t;
    void a.play().catch(() => {});
  };

  return (
    <div className="flex flex-col gap-3" data-testid="take-report">
      <Section title={`録音の分析（${dateText(take.createdAt)}・${durText(r.durationSec)}）`}>
        <div className="flex flex-col gap-3">
          {audioUrl ? (
            <audio ref={audioRef} src={audioUrl} controls className="w-full" data-testid="take-audio" />
          ) : (
            <p className="text-xs text-neutral-500">音声は保存されていません（分析結果のみ）。</p>
          )}
          <p className="text-xs text-neutral-500">
            {sourceText(take)}・{r.rate.basis === 'transcript' ? '発話' : '文'}の区間は{timelineText(r)}もの
          </p>
          {[speechModeNote(r), ...micNotes(take)].filter(Boolean).map((n) => (
            <p key={n} className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/60 dark:text-amber-200" data-testid="take-note">
              {n}
            </p>
          ))}
          <div className="flex flex-col gap-1.5 rounded-md bg-neutral-50 p-2 dark:bg-neutral-800/60" data-testid="text-export">
            <span className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">文字データで書き出す（音声は含みません）</span>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => saveFile(`${base}_report.txt`, takeReportText(take), 'text/plain')} data-testid="export-take-text">
                分析レポート（テキスト）
              </Button>
              <Button onClick={() => saveFile(`${base}_text.zip`, textBundle(take), 'application/zip')} data-testid="export-take-zip">
                文字データ一式（ZIP）
              </Button>
              {take.transcript?.text && (
                <Button onClick={() => saveFile(`${base}_transcript.txt`, transcriptText(take), 'text/plain')} data-testid="export-transcript">
                  文字起こし（テキスト）
                </Button>
              )}
              <Button onClick={() => saveFile(`${base}_sentences.csv`, sentencesCsv(r), 'text/csv')}>文ごとの記録（CSV）</Button>
              <Button onClick={() => saveFile(`${base}_frames.csv`, framesCsv(r), 'text/csv')}>10ms ごとの記録（CSV）</Button>
              <Button onClick={() => saveFile(`${base}_segments.csv`, segmentsCsv(r), 'text/csv')}>発話区間と間（CSV）</Button>
              <Button onClick={() => saveFile(`${base}.json`, JSON.stringify(take, null, 2), 'application/json')} data-testid="export-take-json">
                すべての値（JSON）
              </Button>
            </div>
            <span className="text-[11px] text-neutral-500">ZIP には report.txt・transcript.txt・sentences.csv・frames.csv・segments.csv・analysis.json が入ります。CSV は Excel でそのまま開けます（UTF-8 BOM 付き）。</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {wavRef.current && (
              <Button variant="ghost" onClick={() => saveFile(`${base}.wav`, wavRef.current!, 'audio/wav')}>
                音声ファイル（WAV）
              </Button>
            )}
            <Button
              variant="danger"
              className="ml-auto"
              onClick={async () => {
                if (!confirm('この録音と分析結果を削除しますか？')) return;
                try {
                  await repo.delete(take.id);
                  onDeleted();
                } catch (e) {
                  diag('error', 'record', `録音の削除に失敗: ${errorText(e)}`);
                }
              }}
            >
              削除
            </Button>
          </div>
          <TimelineCharts report={r} currentTime={time} onSeek={audioUrl ? seek : undefined} />
        </div>
      </Section>

      <div className="grid gap-3 md:grid-cols-2">
        <ScoreCard r={r} prev={p} />
        <MetricCard
          title="声のトーン（高さ・抑揚）"
          rows={[
            ['声の高さ（中央値）', fmt(r.pitch.medianHz, 1, 'Hz'), delta(r.pitch.medianHz, p?.pitch.medianHz, 1, 'Hz')],
            ['高さの範囲（10〜90%）', `${fmt(r.pitch.p10Hz, 0)}〜${fmt(r.pitch.p90Hz, 0, 'Hz')}`, null],
            ['抑揚の幅', fmt(r.pitch.rangeSt, 1, '半音'), delta(r.pitch.rangeSt, p?.pitch.rangeSt, 1, '半音')],
            ['抑揚のばらつき（標準偏差）', fmt(r.pitch.sdSt, 2, '半音'), delta(r.pitch.sdSt, p?.pitch.sdSt, 2, '半音')],
            ['有声の割合', fmt(r.pitch.voicedRatio * 100, 0, '%'), null],
          ]}
          note="抑揚の幅が 4 半音未満だと単調に聞こえやすく、8 半音以上だと表情豊かに聞こえる傾向があります（目安）。"
        />
        <MetricCard
          title="明るさ（声の音色）"
          rows={[
            ['スペクトル重心（中央値）', fmt(r.brightness.centroidHz, 0, 'Hz'), delta(r.brightness.centroidHz, p?.brightness.centroidHz, 0, 'Hz')],
            ['重心の範囲（10〜90%）', `${fmt(r.brightness.centroidP10Hz, 0)}〜${fmt(r.brightness.centroidP90Hz, 0, 'Hz')}`, null],
            ['高域の強さ（アルファ比）', fmt(r.brightness.alphaRatioDb, 1, 'dB'), delta(r.brightness.alphaRatioDb, p?.brightness.alphaRatioDb, 1, 'dB')],
            ['声の澄み具合（HNR）', fmt(r.pitch.hnrDb, 1, 'dB'), delta(r.pitch.hnrDb, p?.pitch.hnrDb, 1, 'dB')],
          ]}
          note="スペクトル重心・アルファ比が高いほど、高い周波数の成分が多い「明るい・張りのある」音色です。口角を上げる・口を大きく開けると上がる傾向があります。マイクにも左右されるため、同じ条件の録音どうしで比べてください。"
        />
        <MetricCard
          title="大きさ"
          rows={[
            ['ラウドネス（統合）', fmt(r.loudness.integratedLufs, 1, 'LUFS'), delta(r.loudness.integratedLufs, p?.loudness.integratedLufs, 1, 'LU')],
            ['ラウドネスレンジ', fmt(r.loudness.rangeLu, 1, 'LU'), null],
            ['発話の音量（中央値）', fmt(r.loudness.speechDbfs, 1, 'dBFS'), delta(r.loudness.speechDbfs, p?.loudness.speechDbfs, 1, 'dB')],
            ['音量の幅（10〜90%）', fmt(r.loudness.speechSpreadDb, 1, 'dB'), null],
            ['ピーク', `${fmt(r.loudness.peakDbfs, 1, 'dBFS')}${r.loudness.clipRatio > 0 ? `（音割れ ${(r.loudness.clipRatio * 100).toFixed(3)}%）` : ''}`, null],
            ['雑音の大きさ / S/N 比', `${fmt(r.loudness.noiseFloorDbfs, 1, 'dBFS')} / ${fmt(r.loudness.snrDb, 1, 'dB')}`, null],
          ]}
          note="ラウドネスは ITU-R BS.1770-4（EBU R128）の方法で計算した、人の耳の感じ方に近い大きさです。"
        />
        <MetricCard
          title="速さ・間"
          rows={[
            ['話す速さ（間を除く）', fmt(r.rate.articulationMoraPerSec, 2, 'モーラ/秒'), delta(r.rate.articulationMoraPerSec, p?.rate.articulationMoraPerSec, 2, '')],
            ['話す速さ（間を含む）', fmt(r.rate.speakingMoraPerSec, 2, 'モーラ/秒'), delta(r.rate.speakingMoraPerSec, p?.rate.speakingMoraPerSec, 2, '')],
            ['1 分あたりの文字数', fmt(r.rate.charsPerMin, 0, '字/分'), delta(r.rate.charsPerMin, p?.rate.charsPerMin, 0, '字')],
            ['音節の速さ（音声のみから推定）', fmt(r.rate.nucleiPerSec, 2, '音節/秒'), null],
            ['読んだ時間 / 発話 / 間', `${fmt(r.rate.readingSec, 1)} / ${fmt(r.rate.speechSec, 1)} / ${fmt(r.rate.pauseSec, 1, '秒')}`, null],
            ['間の回数・平均・最長', `${r.rate.pauseCount} 回・${fmt(r.rate.meanPauseSec, 2)}・${fmt(r.rate.longestPauseSec, 2, '秒')}`, null],
            ...(r.rate.basis === 'transcript' ? [] : [['表示から声が出るまで', fmt(r.rate.onsetLagSec, 2, '秒'), null] as [string, string, null]]),
          ]}
          note={`モーラ数は${r.rate.basis === 'transcript' ? '文字起こしの読み仮名' : '原稿の読み仮名'}（${fmt(r.rate.moraeRead, 0)} モーラ）から数えます。間を除いた速さ ${IDEAL_MORA_PER_SEC[0]}〜${IDEAL_MORA_PER_SEC[1]} モーラ/秒、または 250〜350 字/分が聞き取りやすい目安です。${MIN_PAUSE_SEC} 秒以上の無音を「間」として数えます。`}
        />
      </div>

      <SentenceTable r={r} />
      {take.transcript && <TranscriptView take={take} />}
      <RecorderConditions take={take} />
    </div>
  );
}

function delta(cur: number | null | undefined, prev: number | null | undefined, digits: number, unit: string): string | null {
  if (cur === null || cur === undefined || prev === null || prev === undefined || !Number.isFinite(cur) || !Number.isFinite(prev)) return null;
  const d = cur - prev;
  const s = Math.abs(d) < 0.5 * 10 ** -digits ? '±0' : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(digits)}`;
  return `前回比 ${s}${unit ? ` ${unit}` : ''}`;
}

function MetricCard({ title, rows, note }: { title: string; rows: [string, string, string | null][]; note?: string }) {
  return (
    <Section title={title}>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
        {rows.map(([k, v, d]) => (
          <div key={k} className="contents">
            <dt className="text-neutral-600 dark:text-neutral-400">{k}</dt>
            <dd className="text-right tabular-nums">
              <span className="font-semibold">{v}</span>
              {d && <span className="ml-1.5 text-xs text-neutral-500">{d}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {note && <p className="mt-2 text-xs text-neutral-500">{note}</p>}
    </Section>
  );
}

function ScoreCard({ r, prev }: { r: VoiceReport; prev: VoiceReport | null }) {
  const { score, components } = r.intelligibility;
  return (
    <Section title="聞き取りやすさ（総合）">
      <div className="flex items-baseline gap-2">
        <span className="text-4xl font-bold tabular-nums" data-testid="intelligibility-score">
          {score}
        </span>
        <span className="text-sm text-neutral-500">/ 100</span>
        {prev && <span className="text-xs text-neutral-500">{delta(score, prev.intelligibility.score, 0, '点')}</span>}
      </div>
      <ul className="mt-2 flex flex-col gap-1.5">
        {components.map((c) => (
          <li key={c.key} className="text-sm" title={c.hint}>
            <div className="flex justify-between gap-2">
              <span className="text-neutral-600 dark:text-neutral-300">{c.label}</span>
              <span className="tabular-nums">
                <span className="text-xs text-neutral-500">{c.value}</span> <b>{c.score}</b>
              </span>
            </div>
            <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700">
              <div className="h-full rounded-full bg-indigo-600 dark:bg-indigo-400" style={{ width: `${c.score}%` }} />
            </div>
            <p className="mt-0.5 text-[11px] text-neutral-500">{c.hint}</p>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-neutral-500">
        音響的な指標を重み付けして合計した目安です（{components.map((c) => `${c.label} ${c.weight}`).join('・')}）。人が聞いたときの評価そのものではありません。
      </p>
    </Section>
  );
}

function SentenceTable({ r }: { r: VoiceReport }) {
  const th = 'px-2 py-1 text-left font-medium text-neutral-500 whitespace-nowrap';
  const td = 'px-2 py-1 tabular-nums whitespace-nowrap text-right';
  if (!r.sentences.length) return null;
  return (
    <Section title={r.rate.basis === 'transcript' ? '発話ごとの記録（文字起こしの区切り）' : '文ごとの記録'}>
      <div className="-mx-1 overflow-x-auto" data-allow-scroll>
        <table className="w-full text-sm" data-testid="sentence-table">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-neutral-700">
              <th className={th}>{r.rate.basis === 'transcript' ? '発話' : '文'}</th>
              <th className={th}>区間（秒）</th>
              <th className={th}>速さ（モーラ/秒）</th>
              <th className={th}>高さ（Hz）</th>
              <th className={th}>抑揚（半音）</th>
              <th className={th}>語尾の高さ</th>
              <th className={th}>音量（dBFS）</th>
              <th className={th}>語尾の音量</th>
              <th className={th}>明るさ（Hz）</th>
            </tr>
          </thead>
          <tbody>
            {r.sentences.map((s) => (
              <tr key={s.index} className="border-b border-neutral-100 last:border-0 dark:border-neutral-800">
                <td className="max-w-[16rem] truncate px-2 py-1" title={s.text}>
                  {s.text}
                </td>
                <td className={td}>
                  {s.start.toFixed(1)}–{s.end.toFixed(1)}
                </td>
                <td className={td}>{fmt(s.moraPerSec, 2)}</td>
                <td className={td}>{fmt(s.f0MedianHz, 0)}</td>
                <td className={td}>{fmt(s.f0RangeSt, 1)}</td>
                <td className={td}>{s.endingSt === null ? '—' : `${s.endingSt > 0 ? '↑ +' : '↓ −'}${Math.abs(s.endingSt).toFixed(1)}`}</td>
                <td className={td}>{fmt(s.levelDb, 1)}</td>
                <td className={td}>{s.endingDropDb === null ? '—' : `${s.endingDropDb >= 0 ? '−' : '+'}${Math.abs(s.endingDropDb).toFixed(1)} dB`}</td>
                <td className={td}>{fmt(s.centroidHz, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-neutral-500">
        {r.rate.basis === 'transcript'
          ? '区間は、文字起こしの結果が確定した時刻で区切ったものです（確定は話し終わりより少し遅れるため、境目は目安です）。'
          : r.timeline === 'estimated'
          ? '区間は、表示の記録がないため、発話区間と原稿のモーラ数から推定したものです（文の境目は近くの間に合わせています）。'
          : '区間は、文字を表示した時刻に「表示から声が出るまで」の遅れを加えたものです。'}
        語尾の高さは文の最後 0.3 秒の高さと文全体の差（半音、↓ は下がる）、語尾の音量は文の最後の 4 分の 1 の音量の下がり幅です。
      </p>
    </Section>
  );
}

function TranscriptView({ take }: { take: Take }) {
  const tr = take.transcript!;
  const r = take.report.transcript;
  const cls = { eq: '', sub: 'bg-amber-200 dark:bg-amber-800', del: 'bg-red-200 line-through dark:bg-red-900', ins: 'bg-sky-200 dark:bg-sky-800' } as const;
  const diff = useMemo(() => tr.diff, [tr.diff]);
  return (
    <Section title="文字起こし">
      {tr.error && <p className="mb-2 text-sm text-amber-800 dark:text-amber-300">{tr.error}</p>}
      {tr.text ? (
        <div className="flex flex-col gap-2 text-sm">
          <p className="whitespace-pre-wrap rounded-md bg-neutral-50 p-2 dark:bg-neutral-800" data-testid="transcript-text">
            {tr.text}
          </p>
          {take.report.rate.basis === 'transcript' && <p className="text-xs text-neutral-500">自由に話した録音のため、原稿との一致率は計算していません。</p>}
          {r && (
            <p>
              原稿との一致率（読み仮名で照合）：<b className="tabular-nums">{(r.accuracy * 100).toFixed(1)}%</b>
              <span className="ml-2 text-xs text-neutral-500">
                {r.n} 文字中 置換 {r.sub}・脱落 {r.del}・挿入 {r.ins}
              </span>
            </p>
          )}
          {diff.length > 0 && take.report.rate.basis !== 'transcript' && (
            <details>
              <summary className="cursor-pointer select-none text-xs text-neutral-600 dark:text-neutral-400">読み仮名での照合結果を表示</summary>
              <p className="mt-1 break-all leading-7">
                {diff.map((d, i) =>
                  d.op === 'eq' ? (
                    <span key={i}>{d.ref}</span>
                  ) : d.op === 'sub' ? (
                    <span key={i} className={`${cls.sub} rounded px-0.5`} title={`原稿「${d.ref}」→ 認識「${d.hyp}」`}>
                      {d.hyp}
                    </span>
                  ) : d.op === 'del' ? (
                    <span key={i} className={`${cls.del} rounded px-0.5`} title="認識されなかった部分">
                      {d.ref}
                    </span>
                  ) : (
                    <span key={i} className={`${cls.ins} rounded px-0.5`} title="原稿にない部分">
                      {d.hyp}
                    </span>
                  ),
                )}
              </p>
              <p className="mt-1 text-[11px] text-neutral-500">黄：違う読みに認識　赤（取り消し線）：認識されなかった　青：原稿にない</p>
            </details>
          )}
          <p className="text-xs text-neutral-500">
            {tr.mode === 'file'
              ? '文字起こし：録音ファイルと一緒に読み込んだテキスト。'
              : `文字起こし：${tr.mode === 'local' ? '端末内の音声認識' : 'ブラウザの音声認識サービス'}。認識結果は機械による推定で、言い間違いと認識の誤りの両方を含みます。`}
          </p>
        </div>
      ) : (
        !tr.error && <p className="text-sm text-neutral-500">文字起こしの結果はありません。</p>
      )}
    </Section>
  );
}

function RecorderConditions({ take }: { take: Take }) {
  const i = take.recorder;
  const onOff = (v: boolean | undefined) => (v === undefined ? '不明' : v ? 'オン' : 'オフ');
  return (
    <details className="rounded-lg border border-neutral-200 bg-white p-3 text-xs text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-400">
      <summary className="cursor-pointer select-none text-sm font-bold text-neutral-800 dark:text-neutral-100">録音の条件・測定方法</summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <dt>マイク</dt>
        <dd>{i?.deviceLabel || '不明'}</dd>
        <dt>録音方式</dt>
        <dd>
          {i ? `${i.sampleRate} Hz・${i.method === 'worklet' ? 'AudioWorklet' : 'ScriptProcessor'}・非圧縮` : '不明'}
          {take.audioRate ? `（保存は ${take.audioRate} Hz・16bit WAV）` : ''}
        </dd>
        <dt>自動音量調整 / 雑音除去 / エコー除去</dt>
        <dd>
          {onOff(i?.autoGainControl)} / {onOff(i?.noiseSuppression)} / {onOff(i?.echoCancellation)}
          {i?.autoGainControl ? '（自動音量調整がオンのため、音量の値は参考程度です）' : ''}
        </dd>
        <dt>再生速度</dt>
        <dd>
          {take.playback.rate}x（予定 {(take.playback.plannedMs / 1000).toFixed(1)} 秒・最大 {take.playback.maxChars} 文字表示）
        </dd>
      </dl>
      <ul className="mt-2 list-disc space-y-0.5 pl-5">
        <li>声の高さ：YIN 法（8kHz・30ms 窓）で 10ms ごとに基本周波数を推定し、放物線補間でサンプル以下の精度にしています。前後と 7 半音以上離れた値・30ms 未満の有声区間は誤検出として除きます。</li>
        <li>明るさ：16kHz・32ms（ハン窓）の振幅スペクトルの重心（50Hz〜8kHz）。アルファ比は 1〜5kHz と 50Hz〜1kHz のエネルギー比です。</li>
        <li>大きさ：ITU-R BS.1770-4 の K 特性・ゲート処理による統合ラウドネスと、EBU Tech 3342 のラウドネスレンジ。dBFS は 25ms 窓の RMS です。</li>
        <li>発話区間：音量が「雑音の大きさ + 9dB」と「最大 − 40dB」を超える部分。{MIN_PAUSE_SEC} 秒未満の無音は発話に含め、80ms 未満の音は雑音とみなします。</li>
        <li>表示の時刻と録音の時刻は、音声データの到着時刻から推定して対応付けています（誤差は数十ミリ秒程度）。</li>
      </ul>
    </details>
  );
}

