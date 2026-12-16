// 録音の分析結果を文字データ（テキスト・CSV・JSON）に書き出す。音声は含めない。
import { strToU8, zipSync } from 'fflate';
import type { Take } from '../storage/takes';
import type { VoiceReport } from './analyzeVoice';

const BOM = '﻿';

const num = (v: number | null | undefined, digits = 0, unit = '') =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(digits)}${unit ? ` ${unit}` : ''}`;

export function dateTimeText(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function sourceText(t: Take): string {
  return t.source?.kind === 'file' ? `読み込んだ録音ファイル（${t.source.name}）` : '再生しながら録音';
}

export function timelineText(r: VoiceReport): string {
  if (r.rate.basis === 'transcript') return '文字起こしの区切り（結果が確定した時刻）から求めた';
  const tl = r.timeline ?? 'display';
  return tl === 'display'
    ? '再生画面の表示の記録から求めた'
    : tl === 'estimated'
      ? '発話区間とモーラ数から推定した（原稿全体を読んだものとして）'
      : '原稿と対応付けていない';
}

/** 自由に話した録音・原稿どおりに読んでいない録音の注意書き */
export function speechModeNote(r: VoiceReport): string | null {
  if (r.rate.basis === 'transcript')
    return '原稿どおりではなく自由に話した録音として分析しました（文字起こしが原稿と大きく違うため）。話す速さは文字起こしのモーラ数から求め、原稿との一致率は計算していません。';
  if (r.rate.scriptMismatch)
    return `表示した原稿（${Math.round(r.rate.moraeRead)} モーラ）に比べて話している量がずっと多いため、原稿どおりに読んでいないとみなし、話す速さを点数から除きました。自由に話す練習では、文字起こしを使うと話した内容から速さを測れます（「音節の速さ」は原稿によらない目安です）。`;
  return null;
}

/** 録音の条件についての注意（Bluetooth のマイクなど） */
export function micNotes(t: Take): string[] {
  const notes: string[] = [];
  const label = t.recorder?.deviceLabel ?? '';
  if (/airpods|bluetooth|buds|headset|hands-?free|beats|wf-|wh-|jabra|bose/i.test(label))
    notes.push('Bluetooth のマイク（イヤホン）は音声を電話並みの音質（高い音を含まない）で送るため、明るさ（スペクトル重心）・声の澄み具合が低めに、音量も小さめに出ます。ほかの録音と比べるときは同じマイクで録音してください。端末内蔵のマイクのほうが正確に測れます。');
  if (t.report.loudness.speechDbfs !== null && t.report.loudness.speechDbfs < -40)
    notes.push('録音の音量がかなり小さめです。マイクを口元に近づけるか、少し大きめの声で話すと、声の高さなどをより正確に測れます。');
  return notes;
}

/** 人が読むための分析レポート（プレーンテキスト） */
export function takeReportText(t: Take): string {
  const r = t.report;
  const L: string[] = [];
  const h = (s: string) => L.push('', `■ ${s}`);
  const row = (k: string, v: string) => L.push(`  ${k}：${v}`);
  L.push('一文字プロンプター 録音の分析', '='.repeat(30));
  row('原稿', t.scriptTitle || '無題');
  row('録音日時', dateTimeText(t.createdAt));
  row('録音の長さ', `${r.durationSec.toFixed(2)} 秒`);
  row('録音の方法', sourceText(t));
  row('文の区間', timelineText(r));
  const note = speechModeNote(r);
  if (note) L.push('', ...wrap(`※ ${note}`).map((l) => `  ${l}`));

  h(`聞き取りやすさ（総合）　${r.intelligibility.score} / 100`);
  for (const c of r.intelligibility.components) row(c.label, `${c.value}　${c.score} 点（重み ${c.weight}）`);
  L.push('  ※ 音響的な指標を重み付けして合計した目安で、人が聞いたときの評価そのものではありません。');

  h('声のトーン（高さ・抑揚）');
  row('声の高さ（中央値）', num(r.pitch.medianHz, 1, 'Hz'));
  row('声の高さ（平均）', num(r.pitch.meanHz, 1, 'Hz'));
  row('高さの範囲（10〜90%）', `${num(r.pitch.p10Hz, 1)}〜${num(r.pitch.p90Hz, 1, 'Hz')}`);
  row('抑揚の幅（10〜90%）', num(r.pitch.rangeSt, 2, '半音'));
  row('抑揚のばらつき（標準偏差）', num(r.pitch.sdSt, 2, '半音'));
  row('有声の割合', num(r.pitch.voicedRatio * 100, 0, '%'));

  h('明るさ（声の音色）');
  row('スペクトル重心（中央値）', num(r.brightness.centroidHz, 0, 'Hz'));
  row('重心の範囲（10〜90%）', `${num(r.brightness.centroidP10Hz, 0)}〜${num(r.brightness.centroidP90Hz, 0, 'Hz')}`);
  row('高域の強さ（アルファ比）', num(r.brightness.alphaRatioDb, 1, 'dB'));
  row('声の澄み具合（HNR）', num(r.pitch.hnrDb, 1, 'dB'));

  h('大きさ');
  row('ラウドネス（統合, BS.1770-4）', num(r.loudness.integratedLufs, 1, 'LUFS'));
  row('ラウドネスレンジ（EBU Tech 3342）', num(r.loudness.rangeLu, 1, 'LU'));
  row('発話の音量（中央値）', num(r.loudness.speechDbfs, 1, 'dBFS'));
  row('音量の幅（10〜90%）', num(r.loudness.speechSpreadDb, 1, 'dB'));
  row('ピーク', num(r.loudness.peakDbfs, 1, 'dBFS'));
  row('音割れしたサンプルの割合', `${(r.loudness.clipRatio * 100).toFixed(4)} %`);
  row('雑音の大きさ', num(r.loudness.noiseFloorDbfs, 1, 'dBFS'));
  row('S/N 比', num(r.loudness.snrDb, 1, 'dB'));

  h('速さ・間');
  row('話す速さ（間を除く）', num(r.rate.articulationMoraPerSec, 2, 'モーラ/秒'));
  row('話す速さ（間を含む）', num(r.rate.speakingMoraPerSec, 2, 'モーラ/秒'));
  row('1 分あたりの文字数', num(r.rate.charsPerMin, 0, '字/分'));
  row('音節の速さ（音声のみから推定）', num(r.rate.nucleiPerSec, 2, '音節/秒'));
  row(r.rate.basis === 'transcript' ? '話したモーラ数・文字数（文字起こしから）' : '読んだモーラ数・文字数', `${num(r.rate.moraeRead, 0)} モーラ・${r.rate.charsRead} 字`);
  row('読んだ時間 / 発話 / 間', `${num(r.rate.readingSec, 2)} / ${num(r.rate.speechSec, 2)} / ${num(r.rate.pauseSec, 2, '秒')}`);
  row('間の回数・平均・最長', `${r.rate.pauseCount} 回・${num(r.rate.meanPauseSec, 2, '秒')}・${num(r.rate.longestPauseSec, 2, '秒')}`);
  if (r.rate.basis !== 'transcript') row('表示から声が出るまで', num(r.rate.onsetLagSec, 2, '秒'));

  if (r.sentences.length) {
    h(`${r.rate.basis === 'transcript' ? '発話ごと' : '文ごと'}の記録（区間は${timelineText(r)}もの）`);
    r.sentences.forEach((s, i) => {
      L.push(`  ${i + 1}. ${s.text}`);
      L.push(
        `     区間 ${s.start.toFixed(2)}〜${s.end.toFixed(2)} 秒 / 速さ ${num(s.moraPerSec, 2, 'モーラ/秒')} / 高さ ${num(s.f0MedianHz, 1, 'Hz')} / 抑揚 ${num(s.f0RangeSt, 1, '半音')}`,
      );
      L.push(
        `     語尾の高さ ${s.endingSt === null ? '—' : `${s.endingSt > 0 ? '上がる +' : '下がる −'}${Math.abs(s.endingSt).toFixed(1)} 半音`} / 音量 ${num(s.levelDb, 1, 'dBFS')} / 語尾の音量 ${s.endingDropDb === null ? '—' : `${s.endingDropDb >= 0 ? '−' : '+'}${Math.abs(s.endingDropDb).toFixed(1)} dB`} / 明るさ ${num(s.centroidHz, 0, 'Hz')}`,
      );
    });
  }

  if (r.pauses.length) {
    h('間（0.25 秒以上の無音）');
    r.pauses.forEach(([a, b], i) => L.push(`  ${i + 1}. ${a.toFixed(2)}〜${b.toFixed(2)} 秒（${(b - a).toFixed(2)} 秒）`));
  }

  const tr = t.transcript;
  if (tr) {
    h('文字起こし');
    if (tr.error) L.push(`  ${tr.error}`);
    if (tr.text) {
      L.push(...wrap(tr.text).map((l) => `  ${l}`));
      if (r.rate.basis === 'transcript') L.push('', '  （自由に話した録音のため、原稿との一致率は計算していません）');
      else if (r.transcript) {
        L.push('');
        row('原稿との一致率（読み仮名で照合）', `${(r.transcript.accuracy * 100).toFixed(1)} %（${r.transcript.n} 文字中 置換 ${r.transcript.sub}・脱落 ${r.transcript.del}・挿入 ${r.transcript.ins}）`);
        const diffs = tr.diff.filter((d) => d.op !== 'eq');
        if (diffs.length) {
          L.push('  原稿と違った部分（読み仮名）：');
          for (const d of diffs.slice(0, 100)) {
            L.push(
              d.op === 'sub' ? `    ・「${d.ref}」→「${d.hyp}」` : d.op === 'del' ? `    ・「${d.ref}」が認識されなかった` : `    ・原稿にない「${d.hyp}」`,
            );
          }
          if (diffs.length > 100) L.push(`    ほか ${diffs.length - 100} か所`);
        }
      }
    } else if (!tr.error) L.push('  （文字起こしの結果なし）');
  }

  h('原稿（録音時）');
  L.push(...t.scriptText.split('\n').map((l) => `  ${l}`));

  h('録音の条件');
  const i = t.recorder;
  const onOff = (v: boolean | undefined) => (v === undefined ? '不明' : v ? 'オン' : 'オフ');
  if (i) {
    row('マイク・入力', i.deviceLabel || '不明');
    row('サンプリング周波数', `${i.sampleRate} Hz`);
    row('自動音量調整 / 雑音除去 / エコー除去', `${onOff(i.autoGainControl)} / ${onOff(i.noiseSuppression)} / ${onOff(i.echoCancellation)}`);
  }
  for (const n of micNotes(t)) L.push(...wrap(`※ ${n}`).map((l) => `  ${l}`));
  if (t.source?.kind === 'file') {
    row('ファイル', `${t.source.name}（${(t.source.size / 1024 / 1024).toFixed(2)} MB）`);
    row('分析したサンプリング周波数', `${r.sampleRate} Hz`);
  } else row('再生速度', `${t.playback.rate}x（予定 ${(t.playback.plannedMs / 1000).toFixed(1)} 秒）`);
  L.push('', '10 ミリ秒ごとの記録は frames.csv、文ごとの記録は sentences.csv、すべての値は analysis.json にあります。');
  return L.join('\n') + '\n';
}

function wrap(s: string, width = 60): string[] {
  const out: string[] = [];
  for (const para of s.split('\n')) {
    const chars = [...para];
    if (!chars.length) out.push('');
    for (let i = 0; i < chars.length; i += width) out.push(chars.slice(i, i + width).join(''));
  }
  return out;
}

const csvCell = (v: unknown) => {
  if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: unknown[][]) => BOM + rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';

/** 10ms ごとの記録 */
export function framesCsv(r: VoiceReport): string {
  const f = r.frames;
  const rows: unknown[][] = [['time_s', 'rms_dbfs', 'f0_hz', 'spectral_centroid_hz', 'speech']];
  for (let i = 0; i < f.db.length; i++) rows.push([(f.t0 + i * f.hop).toFixed(3), f.db[i], f.f0[i] || '', f.centroid[i] || '', f.speech[i]]);
  return csv(rows);
}

/** 文ごとの記録 */
export function sentencesCsv(r: VoiceReport): string {
  return csv([
    ['index', 'text', 'start_s', 'end_s', 'morae', 'speech_s', 'pause_s', 'mora_per_s', 'f0_median_hz', 'f0_range_st', 'ending_st', 'level_dbfs', 'ending_drop_db', 'centroid_hz'],
    ...r.sentences.map((s) => [s.index, s.text, s.start, s.end, s.morae, s.speechSec, s.pauseSec, s.moraPerSec, s.f0MedianHz, s.f0RangeSt, s.endingSt, s.levelDb, s.endingDropDb, s.centroidHz]),
  ]);
}

/** 発話区間と間 */
export function segmentsCsv(r: VoiceReport): string {
  const rows: unknown[][] = [['kind', 'start_s', 'end_s', 'duration_s']];
  const all = [...r.segments.map((s) => ['speech', ...s] as const), ...r.pauses.map((p) => ['pause', ...p] as const)].sort((a, b) => a[1] - b[1]);
  for (const [k, a, b] of all) rows.push([k, a, b, Math.round((b - a) * 100) / 100]);
  return csv(rows);
}

/** 文字起こし（時刻付き） */
export function transcriptText(t: Take): string {
  const tr = t.transcript;
  if (!tr) return '';
  const lines = tr.segments.map((s) => `[${s.t.toFixed(2)}s]${s.confidence !== null ? ` (信頼度 ${s.confidence})` : ''} ${s.text}`);
  return [`文字起こし：${t.scriptTitle}（${dateTimeText(t.createdAt)}）`, '', tr.text, '', '--- 区切りごと（時刻は認識結果が確定した時刻）---', ...lines].join('\n') + '\n';
}

/** 複数の録音を 1 行ずつ並べた一覧（推移の比較用） */
export function takesSummaryCsv(takes: Take[]): string {
  const head = [
    'recorded_at',
    'script',
    'source',
    'duration_s',
    'intelligibility',
    'f0_median_hz',
    'f0_range_st',
    'f0_sd_st',
    'voiced_ratio',
    'hnr_db',
    'centroid_hz',
    'alpha_ratio_db',
    'loudness_lufs',
    'loudness_range_lu',
    'speech_dbfs',
    'snr_db',
    'clip_ratio',
    'articulation_mora_per_s',
    'speaking_mora_per_s',
    'chars_per_min',
    'nuclei_per_s',
    'pause_count',
    'pause_mean_s',
    'onset_lag_s',
    'asr_accuracy',
    'transcript',
  ];
  return csv([
    head,
    ...takes.map((t) => {
      const r = t.report;
      return [
        dateTimeText(t.createdAt),
        t.scriptTitle,
        t.source?.kind === 'file' ? `file:${t.source.name}` : 'live',
        r.durationSec,
        r.intelligibility.score,
        r.pitch.medianHz,
        r.pitch.rangeSt,
        r.pitch.sdSt,
        r.pitch.voicedRatio,
        r.pitch.hnrDb,
        r.brightness.centroidHz,
        r.brightness.alphaRatioDb,
        r.loudness.integratedLufs,
        r.loudness.rangeLu,
        r.loudness.speechDbfs,
        r.loudness.snrDb,
        r.loudness.clipRatio,
        r.rate.articulationMoraPerSec,
        r.rate.speakingMoraPerSec,
        r.rate.charsPerMin,
        r.rate.nucleiPerSec,
        r.rate.pauseCount,
        r.rate.meanPauseSec,
        r.rate.onsetLagSec,
        r.transcript?.accuracy,
        t.transcript?.text ?? '',
      ];
    }),
  ]);
}

/** 文字データ一式（音声を含まない ZIP） */
export function textBundle(t: Take): Uint8Array {
  const files: Record<string, Uint8Array> = {
    'report.txt': strToU8(takeReportText(t)),
    'sentences.csv': strToU8(sentencesCsv(t.report)),
    'frames.csv': strToU8(framesCsv(t.report)),
    'segments.csv': strToU8(segmentsCsv(t.report)),
    'analysis.json': strToU8(JSON.stringify(t, null, 2)),
  };
  if (t.transcript) files['transcript.txt'] = strToU8(transcriptText(t));
  return zipSync(files, { level: 6 });
}
