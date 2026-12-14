import { useRef } from 'react';
import type { ScriptDoc } from '../core/types';
import type { ScriptMeta } from '../storage/repository';
import { Button, TextInput } from './common';
import { IconPlay } from './icons';

export function ScriptBar({
  doc,
  metas,
  onSelect,
  onTitle,
  onNew,
  onDuplicate,
  onDelete,
  onImportFile,
  onExportCurrent,
  onExportAll,
  onPlay,
  canPlay,
  recordOnPlay,
  onRecordOnPlay,
}: {
  doc: ScriptDoc;
  metas: ScriptMeta[];
  onSelect: (id: string) => void;
  onTitle: (t: string) => void;
  onNew: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onImportFile: (f: File) => void;
  onExportCurrent: () => void;
  onExportAll: () => void;
  onPlay: () => void;
  canPlay: boolean;
  /** 再生と同時に録音する（undefined なら録音に非対応のため表示しない） */
  recordOnPlay?: boolean;
  onRecordOnPlay?: (v: boolean) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const close = () => menuRef.current?.removeAttribute('open');
  const item = 'block w-full rounded px-3 py-2 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-700';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        className="min-h-[40px] max-w-[42vw] rounded-md border border-neutral-300 bg-white px-2 text-sm dark:border-neutral-600 dark:bg-neutral-800"
        value={doc.id}
        onChange={(e) => onSelect(e.target.value)}
        aria-label="原稿を選択"
        data-testid="script-select"
      >
        {metas.map((m) => (
          <option key={m.id} value={m.id}>
            {m.title || '無題'}
          </option>
        ))}
      </select>
      <TextInput
        className="min-w-0 flex-1 basis-40 font-semibold"
        value={doc.title}
        onChange={(e) => onTitle(e.target.value)}
        aria-label="原稿タイトル"
        data-testid="script-title"
      />
      <details ref={menuRef} className="relative">
        <summary className="inline-flex min-h-[40px] cursor-pointer list-none items-center rounded-md border border-neutral-300 bg-white px-3 text-sm dark:border-neutral-600 dark:bg-neutral-800" data-testid="file-menu">
          原稿 ▾
        </summary>
        <div className="absolute right-0 z-40 mt-1 w-56 rounded-lg border border-neutral-200 bg-white p-1 shadow-xl dark:border-neutral-700 dark:bg-neutral-800">
          <button className={item} onClick={() => { close(); onNew(); }} data-testid="new-script">新しい原稿</button>
          <button className={item} onClick={() => { close(); onDuplicate(); }}>この原稿を複製</button>
          <button className={item} onClick={() => { close(); fileRef.current?.click(); }}>読み込み（TXT / JSON）</button>
          <button className={item} onClick={() => { close(); onExportCurrent(); }}>この原稿を JSON で書き出し</button>
          <button className={item} onClick={() => { close(); onExportAll(); }}>すべての原稿と設定を書き出し</button>
          <hr className="my-1 border-neutral-200 dark:border-neutral-700" />
          <button className={`${item} text-red-600`} onClick={() => { close(); onDelete(); }}>この原稿を削除</button>
        </div>
      </details>
      <input
        ref={fileRef}
        type="file"
        accept=".txt,.json,text/plain,application/json"
        className="hidden"
        data-testid="file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportFile(f);
          e.target.value = '';
        }}
      />
      {recordOnPlay !== undefined && (
        <button
          type="button"
          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-md border px-3 text-sm font-medium ${recordOnPlay ? 'border-red-400 bg-red-50 text-red-700 dark:border-red-700 dark:bg-red-950 dark:text-red-200' : 'border-neutral-300 bg-white text-neutral-700 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-200'}`}
          aria-pressed={recordOnPlay}
          onClick={() => onRecordOnPlay?.(!recordOnPlay)}
          title="再生と同時にマイクで録音し、声を分析します"
          data-testid="record-on-play"
        >
          <span className={`h-2.5 w-2.5 rounded-full ${recordOnPlay ? 'bg-red-500' : 'border border-neutral-400'}`} aria-hidden />
          録音{recordOnPlay ? 'あり' : 'なし'}
        </button>
      )}
      <Button variant="primary" className="px-5 text-base" onClick={onPlay} disabled={!canPlay} data-testid="play-button">
        <IconPlay /> 再生
      </Button>
    </div>
  );
}
