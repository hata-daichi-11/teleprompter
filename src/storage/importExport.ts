import { makeId, newScript } from '../core/defaults';
import type { ScriptDoc, Settings } from '../core/types';
import { normalizeScript, normalizeSettings } from './repository';

export const EXPORT_FORMAT = 'ichimoji-prompter';
export const EXPORT_VERSION = 1;

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  scripts: ScriptDoc[];
  settings?: Settings;
}

export function buildExport(scripts: ScriptDoc[], settings?: Settings): ExportFile {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    scripts,
    ...(settings ? { settings } : {}),
  };
}

export interface ParsedImport {
  scripts: ScriptDoc[];
  settings?: Settings;
}

/**
 * JSON を読み込む。エクスポート形式のほか、原稿 1 件だけの JSON も受け付ける。
 * 既存の ID と重複する原稿には新しい ID を振る。
 */
export function parseImportJson(json: string, existingIds: Set<string>): ParsedImport {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('JSON の形式が正しくありません。');
  }
  if (!data || typeof data !== 'object') throw new Error('JSON の内容が正しくありません。');
  const obj = data as Record<string, unknown>;
  let rawScripts: unknown[] = [];
  if (Array.isArray(obj.scripts)) rawScripts = obj.scripts;
  else if (typeof obj.text === 'string') rawScripts = [obj];
  else if (!obj.settings) throw new Error('原稿または設定が見つかりません。');
  const now = Date.now();
  const scripts = rawScripts
    .filter((s): s is Partial<ScriptDoc> => !!s && typeof s === 'object' && typeof (s as ScriptDoc).text === 'string')
    .map((s) => {
      const doc = normalizeScript(s);
      if (existingIds.has(doc.id)) doc.id = makeId();
      existingIds.add(doc.id);
      doc.updatedAt = now;
      return doc;
    });
  const settings = obj.settings && typeof obj.settings === 'object' ? normalizeSettings(obj.settings as Settings) : undefined;
  return { scripts, settings };
}

/** TXT ファイルから原稿を作る */
export function scriptFromText(fileName: string, text: string): ScriptDoc {
  const title = fileName.replace(/\.[^.]+$/, '') || '読み込んだ原稿';
  return newScript({ title, text: text.replace(/\r\n?/g, '\n').replace(/^﻿/, '') });
}

export function downloadFile(name: string, content: string, type = 'application/json'): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
