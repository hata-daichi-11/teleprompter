import { useEffect, useMemo, useRef, useState } from 'react';
import type { DictStatus } from '../analysis/readingService';
import {
  clearCachesAndReload,
  clearDiag,
  diag,
  diagnosticsReport,
  environmentInfo,
  fmtEntry,
  getDiagEntries,
  getDiagState,
  getPreviousSession,
  subscribeDiag,
} from '../diagnostics';
import { checkForUpdate } from '../pwa';
import { Button, Section } from './common';

/** 設定タブの「診断」：スマートフォン上で不具合の原因を確認・コピーできるようにする */
export function DiagnosticsPanel({ storageKind, dictStatus }: { storageKind: string; dictStatus: DictStatus }) {
  const [, setTick] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [showPrev, setShowPrev] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const reportRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => subscribeDiag(() => setTick((t) => t + 1)), []);

  let env: Record<string, string>;
  try {
    env = environmentInfo();
  } catch {
    env = {};
  }
  const st = getDiagState();
  const entries = getDiagEntries();
  const prev = getPreviousSession();
  const errors = entries.filter((e) => e.level === 'error').length;
  const report = useMemo(
    () => diagnosticsReport({ '保存先（現在）': storageKind, '辞書（現在）': dictStatus }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showReport, entries.length, storageKind, dictStatus],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setMsg('診断情報をコピーしました。');
      diag('info', 'diag', '診断情報をコピー');
      return;
    } catch {
      /* クリップボード API が使えない場合は手動で選択してもらう */
    }
    setShowReport(true);
    setTimeout(() => {
      const ta = reportRef.current;
      if (!ta) return;
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      try {
        const ok = document.execCommand('copy');
        setMsg(ok ? '診断情報をコピーしました。' : '下の欄を長押しして「すべてを選択」→「コピー」してください。');
      } catch {
        setMsg('下の欄を長押しして「すべてを選択」→「コピー」してください。');
      }
    }, 50);
  };

  const row = (k: string, v: string) => (
    <div key={k} className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 border-b border-neutral-100 py-1 text-xs dark:border-neutral-800">
      <span className="text-neutral-500">{k}</span>
      <span className="break-all">{v}</span>
    </div>
  );

  return (
    <Section title="診断（不具合の調査用）">
      <div className="flex flex-col gap-3" data-testid="diagnostics">
        <p className="text-xs text-neutral-500">
          動作に問題があるときは「診断情報をコピー」を押し、内容を添えてお知らせください。原稿の本文は含まれません。
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => void copy()} data-testid="diag-copy">
            診断情報をコピー
          </Button>
          <Button onClick={() => setShowReport((v) => !v)}>{showReport ? '全文を閉じる' : '全文を表示'}</Button>
          <Button
            onClick={async () => {
              setMsg('更新を確認しています…');
              setMsg(await checkForUpdate());
            }}
          >
            更新を確認
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              if (confirm('アプリのキャッシュを消去して再読み込みします。原稿と設定は消えません。よろしいですか？')) void clearCachesAndReload();
            }}
          >
            キャッシュを消去して再読み込み
          </Button>
          <Button variant="ghost" onClick={() => clearDiag()}>
            ログを消去
          </Button>
        </div>
        {msg && (
          <p className="text-sm text-sky-700 dark:text-sky-300" role="status">
            {msg}
          </p>
        )}
        {showReport && (
          <textarea
            ref={reportRef}
            readOnly
            className="h-48 w-full rounded border border-neutral-300 p-2 font-mono text-[11px] dark:border-neutral-600 dark:bg-neutral-800"
            value={report}
            aria-label="診断情報"
            data-testid="diag-report"
          />
        )}

        <div>
          <h4 className="mb-1 text-xs font-bold text-neutral-700 dark:text-neutral-200">状態</h4>
          {row('保存先', storageKind || '—')}
          {row('辞書の状態', dictStatus)}
          {Object.entries(st).map(([k, v]) => row(k, v))}
          {row('エラー件数', String(errors))}
        </div>

        <details>
          <summary className="cursor-pointer text-xs font-bold text-neutral-700 dark:text-neutral-200">ブラウザ・機能</summary>
          <div className="mt-1">{Object.entries(env).map(([k, v]) => row(k, v))}</div>
        </details>

        <div>
          <h4 className="mb-1 text-xs font-bold text-neutral-700 dark:text-neutral-200">ログ（新しい順・{entries.length} 件）</h4>
          <ol className="max-h-64 overflow-auto rounded bg-neutral-50 p-2 font-mono text-[11px] leading-snug dark:bg-neutral-800" data-testid="diag-log">
            {entries
              .slice()
              .reverse()
              .map((e, i) => (
                <li
                  key={i}
                  className={e.level === 'error' ? 'text-red-600 dark:text-red-400' : e.level === 'warn' ? 'text-amber-700 dark:text-amber-300' : ''}
                >
                  {fmtEntry(e)}
                </li>
              ))}
          </ol>
        </div>

        {prev && prev.entries.length > 0 && (
          <div>
            <button className="text-xs font-bold text-neutral-700 underline dark:text-neutral-200" onClick={() => setShowPrev((v) => !v)}>
              前回の起動時のログ（{prev.cleanExit ? '正常に終了' : '正常に終了しなかった可能性'}）{showPrev ? 'を閉じる' : 'を表示'}
            </button>
            {showPrev && (
              <ol className="mt-1 max-h-64 overflow-auto rounded bg-neutral-50 p-2 font-mono text-[11px] leading-snug dark:bg-neutral-800">
                {prev.entries
                  .slice()
                  .reverse()
                  .map((e, i) => (
                    <li key={i} className={e.level === 'error' ? 'text-red-600' : e.level === 'warn' ? 'text-amber-700' : ''}>
                      {fmtEntry(e)}
                    </li>
                  ))}
              </ol>
            )}
          </div>
        )}
      </div>
    </Section>
  );
}
