/** 文字の種別 */
export type CharKind = 'speech' | 'punct' | 'newline' | 'space' | 'silent';
/** 停止の種別 */
export type PauseKind = 'comma' | 'period' | 'question' | 'line' | 'paragraph';
/** 発音時間補正のための文字種 */
export type ScriptClass = 'kanji' | 'hiragana' | 'katakana' | 'alnum' | 'other';

/** 原稿解析の結果（1文字＝1要素） */
export interface CharInfo {
  /** 文字インデックス（コードポイント単位・結合文字は前の文字に含める） */
  i: number;
  ch: string;
  /** UTF-16 オフセット（textarea のカーソル位置との対応用） */
  offset: number;
  kind: CharKind;
  pause?: PauseKind;
  script: ScriptClass;
  /** 自動取得した読み（ひらがな）。発音しない文字は空文字 */
  reading: string;
  /** 自動推定したモーラ数（小数あり） */
  morae: number;
  /** 単語全体の読みを暫定配分した文字 */
  estimated: boolean;
  /** 読み取得に使った単語の番号 */
  word: number;
  sentence: number;
  paragraph: number;
}

/** 文字ごとの手動設定 */
export interface CharOverride {
  /** 読み仮名（モーラ数は自動再計算） */
  reading?: string;
  /** 発音の長さ（モーラ数）を直接指定 */
  morae?: number;
  /** 表示時間を固定（ms） */
  durationMs?: number;
  /** 個別速度補正係数（表示時間に掛ける。1.5 で 1.5 倍長く表示） */
  speed?: number;
  /** 文字表示後の停止時間（ms）。句読点・改行では停止時間そのものを置き換える */
  pauseAfterMs?: number;
  /** この文字の後に息継ぎ */
  breath?: boolean;
  /** 息継ぎ時間の個別指定（ms） */
  breathMs?: number;
}

export type Overrides = Record<number, CharOverride>;

export type TimeMode = 'target' | 'speed';

export interface TimingSettings {
  commaMs: number;
  periodMs: number;
  lineBreakMs: number;
  paragraphMs: number;
  breathMs: number;
  questionMs: number;
  interCharGapMs: number;
  countdownSec: number;
  endPaddingSec: number;
  kanjiFactor: number;
  hiraganaFactor: number;
  katakanaFactor: number;
  alnumFactor: number;
  /** 再生速度（1 = 等速） */
  playbackRate: number;
  /** 「数文字前に戻る」の文字数 */
  backChars: number;
  /** 再開時にもカウントダウンする */
  countdownOnResume: boolean;
}

export type TimePosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export type FontKey = 'sans' | 'serif' | 'rounded' | 'mono';

export interface DisplaySettings {
  fontSize: number;
  fontFamily: FontKey;
  fontWeight: number;
  color: string;
  background: string;
  /** 文字中心の X 座標（画面幅に対する %） */
  posX: number;
  /** 文字中心の Y 座標（画面高さに対する %） */
  posY: number;
  showTime: boolean;
  timePosition: TimePosition;
  timeFontSize: number;
  timeOpacity: number;
  showProgress: boolean;
  /** 再生中に操作ボタンを自動で隠す */
  autoHideControls: boolean;
  /** 操作ボタンを表示する（false の場合は画面タップで一時的に表示） */
  showControls: boolean;
}

export interface Settings {
  timing: TimingSettings;
  display: DisplaySettings;
}

export interface ScriptDoc {
  id: string;
  title: string;
  text: string;
  targetMs: number;
  mode: TimeMode;
  /** 速度固定モードの 1 モーラあたりの時間（基本表示間隔） */
  baseMsPerMora: number;
  overrides: Overrides;
  createdAt: number;
  updatedAt: number;
}
