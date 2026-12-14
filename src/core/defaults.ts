import type { DisplaySettings, RecordingSettings, ScriptDoc, Settings, TimingSettings } from './types';

export const DEFAULT_TIMING: TimingSettings = {
  commaMs: 200,
  periodMs: 500,
  lineBreakMs: 400,
  paragraphMs: 800,
  breathMs: 600,
  questionMs: 500,
  interCharGapMs: 0,
  countdownSec: 3,
  endPaddingSec: 1,
  kanjiFactor: 1,
  hiraganaFactor: 1,
  katakanaFactor: 1,
  alnumFactor: 1,
  playbackRate: 1,
  backChars: 5,
  countdownOnResume: true,
  autoGroup: true,
  attachParticles: true,
  preferCompounds: true,
  groupGapMs: 0,
};

export const DEFAULT_DISPLAY: DisplaySettings = {
  fontSize: 120,
  fontFamily: 'sans',
  fontWeight: 700,
  color: '#ffffff',
  background: '#000000',
  posX: 50,
  posY: 22,
  showTime: true,
  timePosition: 'bottom-center',
  timeFontSize: 14,
  timeOpacity: 0.6,
  showProgress: true,
  autoHideControls: true,
  showControls: true,
  maxChars: 1,
  letterSpacing: 0,
};

export const DEFAULT_RECORDING: RecordingSettings = {
  recordOnPlay: false,
  transcribe: 'local',
  saveAudio: true,
};

export const DEFAULT_SETTINGS: Settings = {
  timing: DEFAULT_TIMING,
  display: DEFAULT_DISPLAY,
  recording: DEFAULT_RECORDING,
};

export const SAMPLE_TEXT = `私は大学院で有機合成の研究に取り組んできました。
研究では、LC-MSを用いた反応解析を担当し、3年間で100件以上の実験を行いました。

この経験で培った粘り強さと課題解決力を、御社の研究開発に活かしたいと考えています。`;

export function newScript(partial: Partial<ScriptDoc> = {}): ScriptDoc {
  const now = Date.now();
  return {
    id: makeId(),
    title: '無題の原稿',
    text: '',
    targetMs: 60_000,
    mode: 'target',
    baseMsPerMora: 150,
    overrides: {},
    groupEdits: {},
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

export function makeId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return g.crypto.randomUUID();
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export const FONT_STACKS: Record<string, string> = {
  sans: '"Hiragino Kaku Gothic ProN", "Hiragino Sans", "Noto Sans JP", "Yu Gothic", "Meiryo", system-ui, sans-serif',
  serif: '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", "MS PMincho", serif',
  rounded: '"Hiragino Maru Gothic ProN", "M PLUS Rounded 1c", "Arial Rounded MT Bold", "Hiragino Sans", sans-serif',
  mono: '"Osaka-Mono", "MS Gothic", "Noto Sans Mono CJK JP", ui-monospace, monospace',
};
