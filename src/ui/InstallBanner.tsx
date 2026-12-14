import { useEffect, useReducer } from 'react';
import { dismissInstall, installDismissed, installKind, promptInstall, subscribeInstall } from '../install';
import { Button } from './common';

/** ホーム画面への追加の案内。always を付けると、閉じた後も表示する（設定画面用） */
export function InstallBanner({ always = false }: { always?: boolean }) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeInstall(rerender), []);
  const kind = installKind();
  if (!kind || (!always && installDismissed())) return null;
  return (
    <div className="flex flex-col gap-2 rounded-md bg-indigo-50 px-3 py-2 text-sm text-indigo-950 dark:bg-indigo-950/60 dark:text-indigo-100" data-testid="install-banner" data-kind={kind}>
      <div className="flex items-start gap-2">
        <p className="flex-1">
          <b>ホーム画面に追加</b>すると、アプリのように全画面で開け、インターネットに接続していなくても使えます。
        </p>
        {!always && (
          <button type="button" className="-m-1 p-1 text-lg leading-none text-indigo-700 dark:text-indigo-300" aria-label="追加の案内を非表示にする" onClick={dismissInstall} data-testid="install-dismiss">
            ×
          </button>
        )}
      </div>
      {kind === 'prompt' && (
        <div>
          <Button variant="primary" onClick={() => void promptInstall()} data-testid="install-button">
            ホーム画面に追加する
          </Button>
        </div>
      )}
      {kind === 'ios-safari' && (
        <ol className="list-decimal pl-5 text-[13px]" data-testid="install-ios-steps">
          <li>
            画面下（iPad は右上）の <ShareGlyph /> <b>共有</b>ボタンを押す
          </li>
          <li>
            メニューを下へスクロールし、<b>「ホーム画面に追加」</b>を選ぶ
          </li>
          <li>
            右上の<b>「追加」</b>を押す
          </li>
        </ol>
      )}
      {kind === 'ios-other' && (
        <p className="text-[13px]" data-testid="install-ios-steps">
          このページを <b>Safari</b> で開き、<ShareGlyph /> <b>共有 → 「ホーム画面に追加」</b>を選んでください（iOS 16.4 以降は、このブラウザの共有メニューからも追加できます）。
        </p>
      )}
    </div>
  );
}

function ShareGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" className="inline-block align-[-3px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="共有">
      <path d="M12 3v12M8 7l4-4 4 4" />
      <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}
