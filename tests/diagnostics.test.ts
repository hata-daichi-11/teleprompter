import { describe, expect, it } from 'vitest';
import { diag, diagnosticsReport, errorText, fmtEntry, getDiagEntries, setDiagState } from '../src/diagnostics';

describe('診断ログ', () => {
  it('記録・状態・レポート', () => {
    diag('info', 'test', 'hello');
    diag('error', 'test', 'boom');
    setDiagState('辞書', '準備完了');
    const e = getDiagEntries();
    expect(e.at(-1)?.msg).toBe('boom');
    expect(fmtEntry(e.at(-1)!)).toContain('ERROR [test] boom');
    const r = diagnosticsReport({ 追加: 'x' });
    expect(r).toContain('辞書: 準備完了');
    expect(r).toContain('[test] hello');
    expect(r).toContain('追加: x');
  });
  it('例外の文字列化', () => {
    expect(errorText(new TypeError('bad'))).toContain('TypeError: bad');
    expect(errorText({ a: 1 })).toBe('{"a":1}');
  });
});
