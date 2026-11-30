import { Component, type ReactNode } from 'react';
import { clearCachesAndReload, diag, diagnosticsReport, errorText } from '../diagnostics';

/** 画面の描画中に例外が起きても、白い画面や無反応にせず、エラー内容と再読み込みボタンを表示する */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidMount() {
    (window as unknown as { __appMounted?: boolean }).__appMounted = true;
    document.getElementById('boot-error')?.remove();
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    diag('error', 'react', `${errorText(error)}\n${(info.componentStack ?? '').split('\n').slice(0, 6).join('\n')}`);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const report = diagnosticsReport();
    return (
      <div role="alert" style={{ padding: 16, fontFamily: 'system-ui, sans-serif', lineHeight: 1.6 }}>
        <h1 style={{ fontSize: 18, margin: '0 0 8px' }}>エラーが発生しました</h1>
        <p style={{ margin: '0 0 12px' }}>{errorText(this.state.error).split('\n')[0]}</p>
        <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
          <button style={{ fontSize: 16, padding: '10px 16px' }} onClick={() => location.reload()}>
            再読み込み
          </button>
          <button style={{ fontSize: 16, padding: '10px 16px' }} onClick={() => void clearCachesAndReload()}>
            キャッシュを消去して再読み込み
          </button>
          <button
            style={{ fontSize: 16, padding: '10px 16px' }}
            onClick={() => void navigator.clipboard?.writeText(report).catch(() => undefined)}
          >
            診断情報をコピー
          </button>
        </p>
        <p style={{ fontSize: 13, color: '#555', margin: 0 }}>原稿は端末内に保存されているため、再読み込みしても消えません。</p>
        <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: '#f4f4f5', padding: 8, fontSize: 11, maxHeight: '50vh', overflow: 'auto' }}>{report}</pre>
      </div>
    );
  }
}
