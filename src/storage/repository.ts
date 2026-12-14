import { DEFAULT_SETTINGS, makeId, newScript } from '../core/defaults';
import type { ScriptDoc, Settings } from '../core/types';
import { deepClone, type KV } from './kv';

const SCRIPT_PREFIX = 'script:';
const SETTINGS_KEY = 'settings';
const LAST_KEY = 'lastScriptId';

export interface ScriptMeta {
  id: string;
  title: string;
  updatedAt: number;
  length: number;
}

/** 設定を既定値とマージ（項目追加に備える） */
export function normalizeSettings(s: Partial<Settings> | undefined): Settings {
  const display = { ...DEFAULT_SETTINGS.display, ...(s?.display ?? {}) };
  if (![1, 2, 3].includes(display.maxChars)) display.maxChars = 1;
  const recording = { ...DEFAULT_SETTINGS.recording, ...(s?.recording ?? {}) };
  if (!['off', 'local', 'cloud'].includes(recording.transcribe)) recording.transcribe = 'local';
  return {
    timing: { ...DEFAULT_SETTINGS.timing, ...(s?.timing ?? {}) },
    display,
    recording,
  };
}

export function normalizeScript(s: Partial<ScriptDoc>): ScriptDoc {
  const base = newScript();
  const overrides: ScriptDoc['overrides'] = {};
  for (const [k, v] of Object.entries(s.overrides ?? {})) {
    const i = Number(k);
    if (Number.isInteger(i) && i >= 0 && v && typeof v === 'object') overrides[i] = v;
  }
  const groupEdits: ScriptDoc['groupEdits'] = {};
  for (const [k, v] of Object.entries(s.groupEdits ?? {})) {
    const i = Number(k);
    if (Number.isInteger(i) && i >= 0 && (v === 'break' || v === 'join')) groupEdits[i] = v;
  }
  return {
    ...base,
    ...s,
    groupEdits,
    id: typeof s.id === 'string' && s.id ? s.id : base.id,
    title: typeof s.title === 'string' ? s.title : base.title,
    text: typeof s.text === 'string' ? s.text : '',
    targetMs: Number.isFinite(s.targetMs) && s.targetMs! > 0 ? s.targetMs! : base.targetMs,
    mode: s.mode === 'speed' ? 'speed' : 'target',
    baseMsPerMora: Number.isFinite(s.baseMsPerMora) && s.baseMsPerMora! > 0 ? s.baseMsPerMora! : base.baseMsPerMora,
    overrides,
  };
}

export class Repository {
  constructor(private kv: KV) {}

  async listScripts(): Promise<ScriptMeta[]> {
    const keys = (await this.kv.keys()).filter((k) => k.startsWith(SCRIPT_PREFIX));
    const docs = await Promise.all(keys.map((k) => this.kv.get<ScriptDoc>(k)));
    return docs
      .filter((d): d is ScriptDoc => !!d)
      .map((d) => ({ id: d.id, title: d.title, updatedAt: d.updatedAt, length: d.text.length }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getScript(id: string): Promise<ScriptDoc | undefined> {
    const d = await this.kv.get<ScriptDoc>(SCRIPT_PREFIX + id);
    return d ? normalizeScript(d) : undefined;
  }

  async saveScript(doc: ScriptDoc): Promise<void> {
    await this.kv.set(SCRIPT_PREFIX + doc.id, doc);
  }

  async deleteScript(id: string): Promise<void> {
    await this.kv.del(SCRIPT_PREFIX + id);
  }

  async duplicateScript(id: string): Promise<ScriptDoc | undefined> {
    const d = await this.getScript(id);
    if (!d) return undefined;
    const now = Date.now();
    const copy: ScriptDoc = {
      ...deepClone(d),
      id: makeId(),
      title: d.title + ' のコピー',
      createdAt: now,
      updatedAt: now,
    };
    await this.saveScript(copy);
    return copy;
  }

  async getSettings(): Promise<Settings> {
    return normalizeSettings(await this.kv.get<Settings>(SETTINGS_KEY));
  }

  async saveSettings(s: Settings): Promise<void> {
    await this.kv.set(SETTINGS_KEY, s);
  }

  async getLastScriptId(): Promise<string | undefined> {
    return this.kv.get<string>(LAST_KEY);
  }

  async setLastScriptId(id: string): Promise<void> {
    await this.kv.set(LAST_KEY, id);
  }
}
