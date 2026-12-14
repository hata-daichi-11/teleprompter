import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { detectDictSource } from './analysis/dictSource';
import { ReadingService, type DictStatus } from './analysis/readingService';
import { analyzeText, simpleDictionary } from './core/analyze';
import { IS_FILE_PROTOCOL, SINGLE_FILE } from './buildInfo';
import { DEFAULT_SETTINGS, SAMPLE_TEXT, newScript } from './core/defaults';
import { cleanOverride, remapOverrides } from './core/overrides';
import { computeTiming } from './core/timing';
import type { CharInfo, CharOverride, DisplaySettings, GroupEdit, ScriptDoc, Settings, TimingSettings } from './core/types';
import { memoryKV, openBestKV } from './storage/kv';
import { buildExport, parseImportJson, scriptFromText } from './storage/importExport';
import { saveFile } from './ui/saveFile';
import { InstallBanner } from './ui/InstallBanner';
import { Repository, type ScriptMeta } from './storage/repository';
import { ManuscriptTab } from './ui/ManuscriptTab';
import { PlayerScreen } from './ui/PlayerScreen';
import { ScriptBar } from './ui/ScriptBar';
import { SettingsTab } from './ui/SettingsTab';
import { StatsBar } from './ui/StatsBar';
import { TimingTab } from './ui/TimingTab';
import { useDebouncedEffect } from './ui/hooks';
import { diag, errorText, setDiagState } from './diagnostics';
import { setBeforeUpdate, setUpdateBlocked } from './pwa';
import { DiagnosticsPanel } from './ui/DiagnosticsPanel';
import { RecordingSession, type RawTake } from './audio/session';
import { recordingSupported } from './audio/recorder';
import { buildTake, type BuildOptions } from './audio/takeBuilder';
import { decodeAudioFile } from './audio/importAudio';
import { parseTranscriptFile } from './audio/transcript';
import type { ImportRequest } from './ui/ImportSection';
import { TakeRepository, type TakeMeta } from './storage/takes';
import { RecordingsTab } from './ui/RecordingsTab';
import type { RecordingSettings } from './core/types';

type Tab = 'text' | 'timing' | 'settings' | 'record';
type Patch = { [K in keyof CharOverride]?: CharOverride[K] | undefined };

let serviceSingleton: ReadingService | null = null;
function getService(): ReadingService {
  if (!serviceSingleton) serviceSingleton = new ReadingService(detectDictSource(new URL('dict/', document.baseURI).href));
  return serviceSingleton;
}

export default function App() {
  const service = getService();
  const repoRef = useRef<Repository | null>(null);
  const takeRepoRef = useRef<TakeRepository | null>(null);
  const [takes, setTakes] = useState<TakeMeta[]>([]);
  const [selectedTake, setSelectedTake] = useState<string | null>(null);
  const [processing, setProcessing] = useState<number | null>(null);
  const sessionForPlay = useRef<RecordingSession | null>(null);
  const canRecord = useMemo(() => recordingSupported(), []);
  const [loaded, setLoaded] = useState(false);
  const [storageKind, setStorageKind] = useState<string>('');
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [doc, setDoc] = useState<ScriptDoc | null>(null);
  const [metas, setMetas] = useState<ScriptMeta[]>([]);
  const [screen, setScreen] = useState<'edit' | 'play'>('edit');
  const [tab, setTab] = useState<Tab>('text');
  const [playFrom, setPlayFrom] = useState<number | null>(null);
  const [analysis, setAnalysis] = useState<{ text: string; infos: CharInfo[]; dict: string }>({ text: '', infos: [], dict: 'none' });
  const [dictStatus, setDictStatus] = useState<DictStatus>(service.status);
  const [toast, setToast] = useState<string | null>(null);

  // ---- 初期読み込み ----
  useEffect(() => {
    let cancelled = false;
    const load = async (useMemory: boolean) => {
      const { kv, kind } = useMemory
        ? { kv: memoryKV(), kind: 'memory' as const }
        : await openBestKV().catch((e) => {
            diag('error', 'storage', `保存先を開けません: ${errorText(e)}`);
            return { kv: memoryKV(), kind: 'memory' as const };
          });
      const repo = new Repository(kv);
      repoRef.current = repo;
      takeRepoRef.current = new TakeRepository(kv, kind === 'indexeddb');
      const s = await repo.getSettings();
      let list = await repo.listScripts();
      let current: ScriptDoc | undefined;
      const last = await repo.getLastScriptId();
      if (last) current = await repo.getScript(last);
      if (!current && list.length) current = await repo.getScript(list[0].id);
      if (!current) {
        current = newScript({ title: 'サンプル原稿（自己PR）', text: SAMPLE_TEXT, targetMs: 30_000 });
        await repo.saveScript(current);
        list = await repo.listScripts();
      }
      if (cancelled) return;
      setStorageKind(kind);
      setDiagState('保存先', kind);
      diag('info', 'storage', `保存先: ${kind} / 原稿 ${list.length} 件`);
      setSettings(s);
      setMetas(list);
      setDoc(current);
      setAnalysis({ text: current.text, infos: analyzeText(current.text, simpleDictionary), dict: 'simple' });
      setLoaded(true);
      diag('info', 'boot', '編集画面の準備完了');
    };
    // 保存領域の読み込みに失敗しても、一時メモリで起動して操作できるようにする
    load(false).catch((e) => {
      diag('error', 'boot', `初期化に失敗したため一時メモリで起動します: ${errorText(e)}`);
      return load(true);
    }).catch((e) => diag('error', 'boot', `起動に失敗: ${errorText(e)}`));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => service.subscribe((s) => setDictStatus(s)), [service]);

  const docId = doc?.id;
  const refreshTakes = useCallback(async () => {
    if (!takeRepoRef.current || !docId) return;
    try {
      setTakes(await takeRepoRef.current.list(docId));
    } catch (e) {
      diag('error', 'record', `録音の一覧を読み込めません: ${errorText(e)}`);
    }
  }, [docId]);
  useEffect(() => {
    void refreshTakes();
  }, [refreshTakes, loaded]);

  // ---- 読み仮名の解析（入力が落ち着いてから Worker で実行） ----
  const latestText = useRef('');
  latestText.current = doc?.text ?? '';
  useDebouncedEffect(
    () => {
      if (!doc) return;
      const text = doc.text;
      void service.analyze(text).then((r) => {
        if (latestText.current === text) setAnalysis({ text, infos: r.chars, dict: r.dict });
      });
    },
    [doc?.text, dictStatus, loaded],
    200,
  );

  const infos = analysis.infos;
  const result = useMemo(
    () =>
      computeTiming({
        infos,
        overrides: doc?.overrides ?? {},
        settings: settings.timing,
        mode: doc?.mode ?? 'target',
        targetMs: doc?.targetMs ?? 60000,
        baseMsPerMora: doc?.baseMsPerMora ?? 150,
        grouping: {
          maxChars: settings.display.maxChars,
          auto: settings.timing.autoGroup,
          attachParticles: settings.timing.attachParticles,
          preferCompounds: settings.timing.preferCompounds,
          gapMs: settings.timing.groupGapMs,
        },
        groupEdits: doc?.groupEdits ?? {},
      }),
    [infos, doc?.overrides, doc?.groupEdits, doc?.mode, doc?.targetMs, doc?.baseMsPerMora, settings.timing, settings.display.maxChars],
  );

  // ---- 自動保存 ----
  const docRef = useRef(doc);
  docRef.current = doc;
  const dirty = useRef(false);
  const flush = useCallback(async () => {
    const d = docRef.current;
    const repo = repoRef.current;
    if (!d || !repo || !dirty.current) return;
    dirty.current = false;
    await repo.saveScript(d);
    await repo.setLastScriptId(d.id);
    setMetas(await repo.listScripts());
  }, []);
  useDebouncedEffect(() => void flush(), [doc], 400);
  useDebouncedEffect(
    () => {
      if (loaded) void repoRef.current?.saveSettings(settings);
    },
    [settings],
    300,
  );
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [flush]);

  useEffect(() => {
    setBeforeUpdate(flush);
    return () => setBeforeUpdate(null);
  }, [flush]);
  useEffect(() => {
    setUpdateBlocked(screen === 'play');
    setDiagState('画面', screen === 'play' ? '再生モード' : '原稿編集モード');
  }, [screen]);

  const showToast = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast((t) => (t === m ? null : t)), 3500);
  };

  const updateDoc = useCallback((fn: (d: ScriptDoc) => ScriptDoc) => {
    setDoc((d) => {
      if (!d) return d;
      dirty.current = true;
      return { ...fn(d), updatedAt: Date.now() };
    });
  }, []);

  const onText = (t: string) =>
    updateDoc((d) => ({
      ...d,
      text: t,
      overrides: remapOverrides(d.text, t, d.overrides),
      groupEdits: remapOverrides(d.text, t, d.groupEdits ?? {}),
    }));

  /** 表示グループの区切りを変更（null は自動に戻す） */
  const setGroupEdits = useCallback(
    (changes: Record<number, GroupEdit | null>) =>
      updateDoc((d) => {
        const ge = { ...(d.groupEdits ?? {}) };
        for (const [k, v] of Object.entries(changes)) {
          if (v === null) delete ge[Number(k)];
          else ge[Number(k)] = v;
        }
        return { ...d, groupEdits: ge };
      }),
    [updateDoc],
  );

  const applyOverrides = useCallback(
    (indices: number[], patch: Patch) =>
      updateDoc((d) => {
        const ov = { ...d.overrides };
        for (const i of indices) {
          const merged = cleanOverride({ ...(ov[i] ?? {}), ...patch } as CharOverride);
          if (merged) ov[i] = merged;
          else delete ov[i];
        }
        return { ...d, overrides: ov };
      }),
    [updateDoc],
  );

  const resetOverrides = useCallback(
    (indices: number[]) =>
      updateDoc((d) => {
        const ov = { ...d.overrides };
        for (const i of indices) delete ov[i];
        return { ...d, overrides: ov };
      }),
    [updateDoc],
  );

  const toggleBreath = (i: number): boolean => {
    const on = !doc?.overrides[i]?.breath;
    applyOverrides([i], { breath: on || undefined, breathMs: undefined });
    return on;
  };

  const onModeChange = (m: ScriptDoc['mode']) => {
    if (!doc || m === doc.mode) return;
    if (m === 'speed') updateDoc((d) => ({ ...d, mode: m, baseMsPerMora: Math.max(10, Math.round(result.msPerMora)) }));
    else updateDoc((d) => ({ ...d, mode: m, targetMs: Math.max(1000, Math.round(result.totalMs / 1000) * 1000) }));
  };

  const setTiming = (p: Partial<TimingSettings>) => setSettings((s) => ({ ...s, timing: { ...s.timing, ...p } }));
  const setDisplay = useCallback((p: Partial<DisplaySettings>) => setSettings((s) => ({ ...s, display: { ...s.display, ...p } })), []);
  const setRecording = useCallback((p: Partial<RecordingSettings>) => setSettings((s) => ({ ...s, recording: { ...s.recording, ...p } })), []);

  // ---- 録音の分析と保存 ----
  const latest = useRef({ doc, infos: analysis.infos, result: null as ReturnType<typeof computeTiming> | null, settings });
  const processTake = useCallback(
    async (raw: RawTake | (() => Promise<RawTake>), opts: Omit<BuildOptions, 'saveAudio'> & { saveAudio?: boolean } = {}) => {
      const { doc: d, infos: inf, result: res, settings: st } = latest.current;
      const repo = takeRepoRef.current;
      if (!d || !res || !repo) return;
      setProcessing(0);
      try {
        const rawTake = typeof raw === 'function' ? await raw() : raw;
        const { take, wav } = await buildTake(
          rawTake,
          { scriptId: d.id, scriptTitle: d.title, text: d.text, infos: inf, timing: res, maxChars: st.display.maxChars },
          {
            analyze: async (text) => (await service.analyze(text)).chars,
            onProgress: (r) => setProcessing(r),
            yieldFn: () => new Promise((r) => setTimeout(r, 0)),
          },
          { ...opts, saveAudio: opts.saveAudio ?? st.recording.saveAudio },
        );
        const ok = await repo.save(take, wav);
        setSelectedTake(take.id);
        await refreshTakes();
        diag('info', 'record', `録音を保存（${take.report.durationSec} 秒、聞き取りやすさ ${take.report.intelligibility.score}）`);
        showToast(ok ? '録音を分析して保存しました（録音タブ）' : '分析結果を保存しました（この保存先では音声は保存できません）');
      } catch (e) {
        diag('error', 'record', `録音の分析・保存に失敗: ${errorText(e)}`);
        showToast(`録音の分析・保存に失敗しました: ${errorText(e)}`);
      } finally {
        setProcessing(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [service, refreshTakes],
  );
  const onTake = useCallback((raw: RawTake) => processTake(raw), [processTake]);

  /** 録音ファイルを読み込んで分析する */
  const onImport = useCallback(
    (req: ImportRequest) => {
      diag('info', 'record', `録音ファイルを読み込み（${req.file.name}, ${req.file.size} バイト）`);
      const parsed = req.transcript.trim() ? parseTranscriptFile(req.transcript) : null;
      void processTake(
        async () => {
          const { samples, sampleRate, channels } = await decodeAudioFile(req.file);
          return {
            // ファイルの更新日時を録音日時とみなす
            startedAt: req.file.lastModified > 0 ? req.file.lastModified : Date.now(),
            samples,
            sampleRate,
            events: [],
            info: { sampleRate, method: 'file', deviceLabel: `${req.file.name}（${channels} ch → モノラル）` },
            transcribeMode: 'off',
            transcript: parsed?.segments ?? [],
            transcriptError: null,
            rate: 1,
          };
        },
        { source: { kind: 'file', name: req.file.name, size: req.file.size }, useScript: req.useScript, saveAudio: req.saveAudio },
      );
    },
    [processTake],
  );

  const startPlay = async (from: number | null) => {
    if (!doc) return;
    diag('info', 'ui', `再生ボタン（${from === null ? '先頭から' : `${from} 文字目から`}）`);
    // 録音の準備は、ボタン操作の中で（await の前に）行う必要がある（iPhone の音声の制約）
    sessionForPlay.current = null;
    if (settings.recording.recordOnPlay && canRecord) {
      try {
        sessionForPlay.current = new RecordingSession(settings.recording.transcribe);
      } catch (e) {
        diag('warn', 'record', `録音を準備できません: ${errorText(e)}`);
      }
    }
    try {
      if (analysis.text !== doc.text) {
        // 解析結果が原稿に追いついていない場合だけ待つ。Worker が忙しくても最大 1.5 秒で打ち切り、
        // 簡易解析（メインスレッドで即時）で再生を始める。再生を止めることはしない。
        const text = doc.text;
        const r = await Promise.race([
          service.analyze(text),
          new Promise<null>((res) => setTimeout(() => res(null), 1500)),
        ]);
        if (r) setAnalysis({ text, infos: r.chars, dict: r.dict });
        else {
          diag('warn', 'ui', '読み仮名の解析が間に合わないため、簡易解析で再生します');
          setAnalysis({ text, infos: analyzeText(text, simpleDictionary), dict: 'simple' });
        }
      }
    } catch (e) {
      diag('error', 'ui', `再生前の解析に失敗: ${errorText(e)}`);
    }
    setPlayFrom(from);
    setScreen('play');
  };

  // ---- 原稿の管理 ----
  const selectScript = async (id: string) => {
    await flush();
    const d = await repoRef.current!.getScript(id);
    if (d) {
      setDoc(d);
      setAnalysis({ text: d.text, infos: analyzeText(d.text, simpleDictionary), dict: 'simple' });
      await repoRef.current!.setLastScriptId(id);
    }
  };
  const createScript = async (partial: Partial<ScriptDoc> = {}) => {
    await flush();
    const d = newScript(partial);
    await repoRef.current!.saveScript(d);
    await repoRef.current!.setLastScriptId(d.id);
    setMetas(await repoRef.current!.listScripts());
    setDoc(d);
    setAnalysis({ text: d.text, infos: analyzeText(d.text, simpleDictionary), dict: 'simple' });
    setTab('text');
    return d;
  };
  const duplicateScript = async () => {
    if (!doc) return;
    await flush();
    const c = await repoRef.current!.duplicateScript(doc.id);
    if (c) {
      setMetas(await repoRef.current!.listScripts());
      await selectScript(c.id);
      showToast('原稿を複製しました');
    }
  };
  const deleteScript = async () => {
    if (!doc || !confirm(`「${doc.title}」を削除しますか？この操作は取り消せません。`)) return;
    dirty.current = false;
    await repoRef.current!.deleteScript(doc.id);
    await takeRepoRef.current?.deleteForScript(doc.id).catch((e) => diag('warn', 'record', `録音の削除に失敗: ${errorText(e)}`));
    const list = await repoRef.current!.listScripts();
    setMetas(list);
    if (list.length) await selectScript(list[0].id);
    else await createScript();
    showToast('原稿を削除しました');
  };
  const importFile = async (f: File) => {
    const text = await f.text();
    try {
      if (/\.json$/i.test(f.name) || f.type === 'application/json') {
        const ids = new Set(metas.map((m) => m.id));
        const parsed = parseImportJson(text, ids);
        for (const s of parsed.scripts) await repoRef.current!.saveScript(s);
        if (parsed.settings && confirm('ファイルに表示・時間設定が含まれています。現在の設定を置き換えますか？')) {
          setSettings(parsed.settings);
        }
        setMetas(await repoRef.current!.listScripts());
        if (parsed.scripts[0]) await selectScript(parsed.scripts[0].id);
        showToast(`${parsed.scripts.length} 件の原稿を読み込みました`);
      } else {
        await flush();
        const d = scriptFromText(f.name, text);
        await repoRef.current!.saveScript(d);
        setMetas(await repoRef.current!.listScripts());
        await selectScript(d.id);
        showToast('テキストを新しい原稿として読み込みました');
      }
    } catch (e) {
      alert(`読み込みに失敗しました: ${(e as Error).message}`);
    }
  };
  const exportCurrent = async () => {
    if (!doc) return;
    await flush();
    await saveFile(`${safeName(doc.title)}.json`, JSON.stringify(buildExport([doc], settings), null, 2), 'application/json');
  };
  const exportAll = async () => {
    await flush();
    const repo = repoRef.current!;
    const list = await repo.listScripts();
    const docs = (await Promise.all(list.map((m) => repo.getScript(m.id)))).filter((d): d is ScriptDoc => !!d);
    await saveFile(`ichimoji-prompter-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(buildExport(docs, settings), null, 2), 'application/json');
  };

  latest.current = { doc, infos, result, settings };

  if (!loaded || !doc) {
    return <div className="flex min-h-screen items-center justify-center text-neutral-500">読み込み中…</div>;
  }

  if (screen === 'play') {
    return (
      <PlayerScreen
        infos={infos}
        timing={result}
        display={settings.display}
        timingSettings={settings.timing}
        targetMs={doc.targetMs}
        mode={doc.mode}
        startChar={playFrom}
        onExit={() => {
          setScreen('edit');
          sessionForPlay.current = null;
        }}
        session={sessionForPlay.current}
        recordingAvailable={canRecord}
        recordOnPlay={settings.recording.recordOnPlay}
        transcribe={settings.recording.transcribe}
        onTake={(raw) => {
          setTab('record');
          void onTake(raw);
        }}
        onDisplayChange={setDisplay}
        onRateChange={(r) => setTiming({ playbackRate: r })}
      />
    );
  }

  // プレビューの見本：最大文字数のグループ（なければ最初のグループ）
  const sample =
    (result.groups.find((g) => g.chars.length === settings.display.maxChars) ?? result.groups[0])?.text ??
    infos.find((c) => c.kind === 'speech')?.ch ??
    'あ';
  const tabBtn = (t: Tab, label: string) => (
    <button
      key={t}
      role="tab"
      aria-selected={tab === t}
      onClick={() => {
        diag('info', 'ui', `タブ: ${label}`);
        setTab(t);
      }}
      className={`min-w-0 flex-1 whitespace-nowrap rounded-md px-1.5 py-2 text-sm font-semibold max-[359px]:text-[13px] sm:flex-none sm:px-3 ${tab === t ? 'bg-indigo-600 text-white' : 'text-neutral-700 hover:bg-neutral-200 dark:text-neutral-200 dark:hover:bg-neutral-800'}`}
      data-testid={`tab-${t}`}
    >
      {label}
    </button>
  );

  return (
    <div className="min-h-screen bg-neutral-100 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      {/* ホーム画面から開いた iPhone では状態バーの文字が白なので、その下を黒くして読めるようにする */}
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-30 bg-black" style={{ height: 'env(safe-area-inset-top, 0px)' }} />
      <header
        className="sticky top-0 z-20 border-b border-neutral-200 bg-white/95 px-3 py-2 backdrop-blur dark:border-neutral-800 dark:bg-neutral-900/95"
        style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 12px)', paddingRight: 'calc(env(safe-area-inset-right, 0px) + 12px)' }}
      >
        <div className="mx-auto flex max-w-6xl flex-col gap-2">
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-bold tracking-wide">一文字プロンプター</h1>
            <span className="text-[11px] text-neutral-500">原稿編集モード</span>
          </div>
          <ScriptBar
            doc={doc}
            metas={metas}
            onSelect={(id) => void selectScript(id)}
            onTitle={(t) => updateDoc((d) => ({ ...d, title: t }))}
            onNew={() => void createScript()}
            onDuplicate={() => void duplicateScript()}
            onDelete={() => void deleteScript()}
            onImportFile={(f) => void importFile(f)}
            onExportCurrent={() => void exportCurrent()}
            onExportAll={() => void exportAll()}
            onPlay={() => void startPlay(null)}
            canPlay={result.displayedCount > 0}
            recordOnPlay={canRecord ? settings.recording.recordOnPlay : undefined}
            onRecordOnPlay={(v) => setRecording({ recordOnPlay: v })}
          />
        </div>
      </header>

      <main
        className="mx-auto flex max-w-6xl flex-col gap-3 px-3 py-3 pb-28"
        style={{ paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 12px)', paddingRight: 'calc(env(safe-area-inset-right, 0px) + 12px)' }}
      >
        {storageKind === 'memory' && (
          <div className="rounded-md bg-red-100 px-3 py-2 text-sm text-red-900 dark:bg-red-900/50 dark:text-red-100" role="alert" data-testid="storage-warning">
            ⚠ このブラウザ（またはこの開き方）では原稿を保存できません。ページを閉じると内容が消えるため、「原稿 ▾ → この原稿を JSON で書き出し」で保存してください。次回は「読み込み」から復元できます。
          </div>
        )}
        <InstallBanner />
        <StatsBar
          doc={doc}
          result={result}
          timing={settings.timing}
          dictStatus={dictStatus}
          analyzing={analysis.text !== doc.text}
          engine={dictStatus === 'ready' ? service.engine : undefined}
          onTarget={(ms) => updateDoc((d) => ({ ...d, targetMs: ms }))}
          onModeChange={onModeChange}
        />
        <div className="flex gap-1 rounded-lg bg-neutral-200/70 p-1 dark:bg-neutral-900" role="tablist">
          {tabBtn('text', '原稿')}
          {tabBtn('timing', 'タイミング')}
          {tabBtn('record', takes.length ? `録音 (${takes.length})` : '録音')}
          {tabBtn('settings', '設定')}
        </div>
        {processing !== null && (
          <div className="rounded-md bg-indigo-50 px-3 py-2 text-sm text-indigo-900 dark:bg-indigo-950 dark:text-indigo-100" role="status" data-testid="take-processing">
            録音を分析しています… {Math.round(processing * 100)}%
          </div>
        )}
        {tab === 'text' && (
          <ManuscriptTab
            text={doc.text}
            infos={infos}
            overrides={doc.overrides}
            onText={onText}
            onToggleBreath={toggleBreath}
            onPlayFrom={(i) => void startPlay(i)}
          />
        )}
        {tab === 'timing' && (
          <TimingTab
            infos={infos}
            result={result}
            overrides={doc.overrides}
            timing={settings.timing}
            onApply={applyOverrides}
            onReset={resetOverrides}
            onResetAll={() => updateDoc((d) => ({ ...d, overrides: {} }))}
            maxChars={settings.display.maxChars}
            groupEdits={doc.groupEdits ?? {}}
            onGroupEdits={setGroupEdits}
            onResetAllGroups={() => updateDoc((d) => ({ ...d, groupEdits: {} }))}
            onOpenSettings={() => setTab('settings')}
            onPlayFrom={(i) => void startPlay(i)}
          />
        )}
        {tab === 'settings' && (
          <SettingsTab
            timing={settings.timing}
            display={settings.display}
            doc={doc}
            result={result}
            sample={sample}
            onTiming={setTiming}
            onDisplay={setDisplay}
            onDoc={(p) => updateDoc((d) => ({ ...d, ...p }))}
            onModeChange={onModeChange}
          />
        )}
        {tab === 'record' && takeRepoRef.current && (
          <RecordingsTab
            repo={takeRepoRef.current}
            takes={takes}
            selected={selectedTake}
            onSelect={setSelectedTake}
            onChanged={() => void refreshTakes()}
            recording={settings.recording}
            onRecording={setRecording}
            canRecord={canRecord}
            onPlay={() => void startPlay(null)}
            canPlay={result.displayedCount > 0}
            onImport={onImport}
            scriptTitle={doc.title}
            busy={processing !== null}
          />
        )}
        {tab === 'settings' && <InstallBanner always />}
        {tab === 'settings' && <DiagnosticsPanel storageKind={storageKind} dictStatus={dictStatus} />}
        <footer className="flex flex-col gap-1 pt-4 text-center text-[11px] text-neutral-500" data-testid="footer">
          <span>
            原稿と設定はこの端末のブラウザ内（{storageKind === 'indexeddb' ? 'IndexedDB' : storageKind === 'localstorage' ? 'LocalStorage' : '一時メモリ'}）にのみ保存され、外部へ送信されません。
          </span>
          {SINGLE_FILE ? (
            <span>
              単体HTML版{IS_FILE_PROTOCOL ? '（ファイルから起動）' : ''}：辞書を内蔵しているため、インターネット接続なしで動作します。
              {IS_FILE_PROTOCOL && ' 保存先はブラウザごと・ファイルの置き場所ごとに異なる場合があるため、大切な原稿は「原稿 ▾ → JSON で書き出し」でバックアップしてください。'}
            </span>
          ) : (
            import.meta.env.PROD && (
              <a className="text-indigo-600 underline dark:text-indigo-300" href="./teleprompter.html" download="teleprompter.html">
                オフライン用の単体HTML版（teleprompter.html）をダウンロード
              </a>
            )
          )}
        </footer>
      </main>

      {toast && (
        <div className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+16px)] left-1/2 z-50 -translate-x-1/2 rounded-md bg-neutral-900 px-4 py-2 text-sm text-white shadow-lg" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function safeName(s: string): string {
  return (s || 'script').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
}
