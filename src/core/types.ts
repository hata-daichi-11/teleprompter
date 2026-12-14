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
  /** 品詞（形態素解析の結果。数字は 'number'）。表示グループの区切りに使う */
  pos?: string;
  /** 品詞細分類 1（接尾・非自立など） */
  posDetail?: string;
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

/** 'break' = ここで必ず区切る / 'join' = ここでは区切らない */
export type GroupEdit = 'break' | 'join';
export type GroupEdits = Record<number, GroupEdit>;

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
  /** 自然な区切りによる自動分割（最大 2・3 文字表示） */
  autoGroup: boolean;
  /** 助詞・助動詞を直前の語にまとめる */
  attachParticles: boolean;
  /** 熟語・複合語を優先してまとめる */
  preferCompounds: boolean;
  /** グループ間の余白時間（ms） */
  groupGapMs: number;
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
  /** 最大同時表示文字数（1 = 従来の一文字表示） */
  maxChars: 1 | 2 | 3;
  /** 文字間隔（em） */
  letterSpacing: number;
}

/** 録音・音声分析の設定 */
export interface RecordingSettings {
  /** 再生と同時に録音する */
  recordOnPlay: boolean;
  /**
   * 文字起こし：'off' しない / 'local' 端末内の音声認識だけを使う /
   * 'cloud' ブラウザの音声認識サービス（外部に音声が送られる場合がある）も使う
   */
  transcribe: 'off' | 'local' | 'cloud';
  /** 録音した音声を保存する（分析結果は常に保存） */
  saveAudio: boolean;
}

export interface Settings {
  timing: TimingSettings;
  display: DisplaySettings;
  recording: RecordingSettings;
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
  /** 表示グループの手動の区切り（キー: 区切りの直前の文字のインデックス） */
  groupEdits: GroupEdits;
  createdAt: number;
  updatedAt: number;
}
