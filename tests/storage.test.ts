import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, newScript } from '../src/core/defaults';
import { remapOverrides } from '../src/core/overrides';
import { buildExport, parseImportJson, scriptFromText } from '../src/storage/importExport';
import { memoryKV } from '../src/storage/kv';
import { Repository } from '../src/storage/repository';

describe('保存と復元', () => {
  it('複数原稿の保存・一覧・複製・削除・設定の保存', async () => {
    const repo = new Repository(memoryKV());
    const a = newScript({ title: 'A', text: '私は', targetMs: 45_000, overrides: { 0: { reading: 'わたくし', breath: true } } });
    const b = newScript({ title: 'B', text: '研究', updatedAt: Date.now() + 10 });
    await repo.saveScript(a);
    await repo.saveScript(b);
    expect((await repo.listScripts()).map((m) => m.title)).toEqual(['B', 'A']);
    const got = await repo.getScript(a.id);
    expect(got?.targetMs).toBe(45_000);
    expect(got?.overrides[0]).toEqual({ reading: 'わたくし', breath: true });
    const c = await repo.duplicateScript(a.id);
    expect(c?.title).toBe('A のコピー');
    expect(c?.id).not.toBe(a.id);
    await repo.deleteScript(b.id);
    expect((await repo.listScripts()).length).toBe(2);
    const s = structuredClone(DEFAULT_SETTINGS);
    s.display.posY = 12.5;
    s.timing.commaMs = 333;
    await repo.saveSettings(s);
    const s2 = await repo.getSettings();
    expect(s2.display.posY).toBe(12.5);
    expect(s2.timing.commaMs).toBe(333);
  });

  it('JSON のエクスポートとインポート（ID 重複は振り直す）', () => {
    const a = newScript({ title: 'A', text: 'あいう', overrides: { 1: { durationMs: 500 } } });
    const json = JSON.stringify(buildExport([a], DEFAULT_SETTINGS));
    const parsed = parseImportJson(json, new Set([a.id]));
    expect(parsed.scripts).toHaveLength(1);
    expect(parsed.scripts[0].id).not.toBe(a.id);
    expect(parsed.scripts[0].overrides[1]).toEqual({ durationMs: 500 });
    expect(parsed.settings?.timing.periodMs).toBe(500);
    expect(() => parseImportJson('{', new Set())).toThrow();
  });

  it('TXT の読み込み', () => {
    const s = scriptFromText('自己PR.txt', '﻿一行目\r\n二行目');
    expect(s.title).toBe('自己PR');
    expect(s.text).toBe('一行目\n二行目');
  });
});

describe('原稿編集時の個別設定の移動', () => {
  it('前に挿入すると後ろの設定がずれる', () => {
    expect(remapOverrides('あいう', 'Xあいう', { 2: { breath: true } })).toEqual({ 3: { breath: true } });
  });
  it('後ろに追記しても保持', () => {
    expect(remapOverrides('あいう', 'あいうえ', { 0: { durationMs: 1 } })).toEqual({ 0: { durationMs: 1 } });
  });
  it('変更された文字の設定は破棄', () => {
    expect(remapOverrides('あいう', 'あXう', { 1: { durationMs: 1 }, 2: { breath: true } })).toEqual({ 2: { breath: true } });
  });
});

describe('以前のバージョンのデータとの互換性', () => {
  it('表示グループの設定がない古い設定・原稿も読み込める', async () => {
    const { normalizeScript, normalizeSettings } = await import('../src/storage/repository');
    const st = normalizeSettings({ display: { fontSize: 99 } } as never);
    expect(st.display.fontSize).toBe(99);
    expect(st.display.maxChars).toBe(1);
    expect(st.timing.autoGroup).toBe(true);
    expect(st.timing.attachParticles).toBe(true);
    const old = normalizeScript({ id: 'x', title: '旧', text: 'あいう', overrides: { 1: { durationMs: 300 } } } as never);
    expect(old.groupEdits).toEqual({});
    expect(old.overrides[1]).toEqual({ durationMs: 300 });
    const bad = normalizeScript({ text: 'a', groupEdits: { 0: 'join', 1: 'xx', '-1': 'break' } } as never);
    expect(bad.groupEdits).toEqual({ 0: 'join' });
  });
  it('原稿を編集しても表示グループの手動の区切りが保たれる', () => {
    expect(remapOverrides('天然物の合成', 'まず天然物の合成', { 0: 'break' as const })).toEqual({ 2: 'break' });
  });
});
