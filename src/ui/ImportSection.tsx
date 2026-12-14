// 録音ファイルを読み込んで分析する
import { useRef, useState } from 'react';
import { AUDIO_ACCEPT, MAX_IMPORT_MB, MAX_IMPORT_MIN, fileSizeProblem } from '../audio/importAudio';
import { parseTranscriptFile } from '../audio/transcript';
import { Button, Section, Toggle } from './common';

export interface ImportRequest {
  file: File;
  /** 原稿を最初から最後まで読んだ録音として対応付ける */
  useScript: boolean;
  /** 文字起こし（任意。テキスト・SRT・WebVTT） */
  transcript: string;
  saveAudio: boolean;
}

export function ImportSection({
  scriptTitle,
  binary,
  onImport,
  busy,
}: {
  scriptTitle: string;
  binary: boolean;
  onImport: (req: ImportRequest) => void;
  busy: boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const sizeProblem = file ? fileSizeProblem(file.size) : null;
  const [useScript, setUseScript] = useState(true);
  const [saveAudio, setSaveAudio] = useState(true);
  const [transcript, setTranscript] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const parsed = transcript.trim() ? parseTranscriptFile(transcript) : null;

  return (
    <Section title="録音ファイルを読み込んで分析">
      <div className="flex flex-col gap-2 text-sm" data-testid="import-section">
        <p className="text-neutral-600 dark:text-neutral-300">
          ほかのアプリで録音・録画したファイル（WAV・MP3・M4A・動画の音声など、{MAX_IMPORT_MIN} 分・{MAX_IMPORT_MB}MB まで）を、この端末の中で同じ方法で分析します。
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => fileRef.current?.click()} data-testid="import-choose">
            録音ファイルを選ぶ
          </Button>
          <span className="min-w-0 truncate text-neutral-600 dark:text-neutral-300" data-testid="import-file-name">
            {file ? `${file.name}（${(file.size / 1024 / 1024).toFixed(1)} MB）` : '未選択'}
          </span>
          <input
            ref={fileRef}
            type="file"
            accept={AUDIO_ACCEPT}
            className="hidden"
            data-testid="import-file"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
        </div>
        {sizeProblem && (
          <p className="rounded-md bg-amber-50 p-2 text-amber-800 dark:bg-amber-950 dark:text-amber-200" role="alert" data-testid="import-size-problem">
            {sizeProblem}
          </p>
        )}
        <Toggle
          checked={useScript}
          onChange={setUseScript}
          label={<>原稿「{scriptTitle || '無題'}」を最初から最後まで読んだ録音として照合する（文ごとの記録・話す速さ・文字起こしの一致率を計算）</>}
        />
        {binary && <Toggle checked={saveAudio} onChange={setSaveAudio} label="音声も保存する（分析結果は常に保存）" />}
        <label className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2 text-neutral-600 dark:text-neutral-300">
            文字起こし（任意）：テキストを貼り付けるか、ファイル（.txt・.srt・.vtt）から読み込む
            <Button variant="ghost" className="min-h-[32px] px-2 text-xs" onClick={() => textRef.current?.click()}>
              ファイルから読み込む
            </Button>
          </span>
          <textarea
            className="min-h-[72px] w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-600 dark:bg-neutral-800"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder="例：私は大学院で有機合成の研究に取り組んできました。…"
            data-testid="import-transcript"
          />
          <input
            ref={textRef}
            type="file"
            accept=".txt,.srt,.vtt,text/plain,text/vtt"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setTranscript(await f.text());
              e.target.value = '';
            }}
          />
          {parsed && parsed.segments.length > 1 && (
            <span className="text-xs text-neutral-500">字幕形式として読み込みます（{parsed.segments.length} 区切り、時刻・番号は除きます）。</span>
          )}
        </label>
        <div>
          <Button
            variant="primary"
            disabled={!file || busy || !!sizeProblem}
            onClick={() => file && onImport({ file, useScript, transcript, saveAudio: binary && saveAudio })}
            data-testid="import-analyze"
          >
            {busy ? '分析中…' : 'この録音を分析する'}
          </Button>
        </div>
        <p className="text-xs text-neutral-500">
          読み込んだ録音には再生画面の表示の記録がないため、文ごとの区間は、発話区間と原稿のモーラ数から推定します（文の境目は近くの間に合わせます）。原稿の一部だけを読んだ録音や、原稿にない話が入った録音では、照合をオフにしてください（声の高さ・明るさ・大きさ・間・音節の速さは照合なしでも分析します）。
        </p>
      </div>
    </Section>
  );
}
