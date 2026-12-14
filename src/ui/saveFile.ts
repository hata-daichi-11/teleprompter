// ファイルの保存。PC ではダウンロード、iPhone のホーム画面アプリではダウンロードが
// 正しく動かないことがあるため、共有シート（「"ファイル" に保存」など）を使う。
import { isIOS, isStandalone } from '../platform';
import { diag, errorText } from '../diagnostics';

export type SaveResult = 'downloaded' | 'shared' | 'cancelled';

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 共有シートで保存するか（iPhone・iPad のホーム画面アプリで、ファイルの共有に対応している場合） */
export function prefersShare(): boolean {
  return isIOS() && isStandalone() && typeof navigator.canShare === 'function';
}

export async function saveFile(name: string, data: string | ArrayBuffer | Uint8Array, type: string): Promise<SaveResult> {
  const blob = new Blob([data as BlobPart], { type: type.startsWith('text/') || type === 'application/json' ? `${type};charset=utf-8` : type });
  if (prefersShare()) {
    const file = new File([blob], name, { type });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
        return 'shared';
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return 'cancelled';
        diag('warn', 'ui', `共有に失敗したためダウンロードします: ${errorText(e)}`);
      }
    }
  }
  download(name, blob);
  return 'downloaded';
}
