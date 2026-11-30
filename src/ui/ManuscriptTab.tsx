import { useRef, useState } from 'react';
import { offsetToIndex } from '../core/text';
import type { CharInfo, Overrides } from '../core/types';
import { Button } from './common';

export function ManuscriptTab({
  text,
  infos,
  overrides,
  onText,
  onToggleBreath,
  onPlayFrom,
}: {
  text: string;
  infos: CharInfo[];
  overrides: Overrides;
  onText: (t: string) => void;
  onToggleBreath: (i: number) => boolean;
  onPlayFrom: (i: number) => void;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const breaths = Object.entries(overrides).filter(([, v]) => v.breath).length;

  const cursorIndex = () => {
    const pos = ta.current?.selectionStart ?? 0;
    return offsetToIndex(infos, pos);
  };

  return (
    <div className="flex flex-col gap-2">
      <textarea
        ref={ta}
        className="min-h-[45vh] w-full resize-y rounded-lg border border-neutral-300 bg-white p-3 text-base leading-relaxed text-neutral-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 dark:border-neutral-600 dark:bg-neutral-900 dark:text-neutral-100"
        value={text}
        onChange={(e) => onText(e.target.value)}
        placeholder="ここに原稿を入力してください。改行・空行（段落）はそのまま停止時間として反映されます。"
        aria-label="原稿"
        data-testid="manuscript"
        spellCheck={false}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={() => {
            const i = cursorIndex();
            onPlayFrom(i);
          }}
        >
          ▶ カーソル位置から再生
        </Button>
        <Button
          onClick={() => {
            const i = cursorIndex() - 1;
            if (i < 0 || !infos[i]) {
              setMsg('息継ぎを入れたい位置（文字の直後）にカーソルを置いてください。');
              return;
            }
            const added = onToggleBreath(i);
            setMsg(`「${infos[i].ch === '\n' ? '改行' : infos[i].ch}」の後の息継ぎを${added ? '追加' : '解除'}しました。`);
            ta.current?.focus();
          }}
          data-testid="breath-at-cursor"
        >
          ＋ カーソル位置に息継ぎ
        </Button>
        <span className="text-xs text-neutral-500">息継ぎ {breaths} か所</span>
      </div>
      {msg && <p className="text-sm text-sky-700 dark:text-sky-300" role="status">{msg}</p>}
      <p className="text-xs text-neutral-500">
        原稿を編集すると、読み仮名とタイミングは自動で再計算されます。変更していない部分の手動設定は保持されます。
      </p>
    </div>
  );
}
