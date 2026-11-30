import { beforeAll, describe, expect, it } from 'vitest';
import { analyzeText, type ReadingDictionary } from '../src/core/analyze';
import { DEFAULT_TIMING } from '../src/core/defaults';
import { computeTiming, type TimingInput } from '../src/core/timing';
import type { GroupEdits, Overrides, TimingSettings } from '../src/core/types';
import { loadDict } from './helpers';

let dict: ReadingDictionary;
beforeAll(async () => {
  dict = await loadDict();
});

const EXAMPLE = '私は現在、博士課程で有機合成と酵素反応を組み合わせた天然物の合成研究に取り組んでいます。';
const TEXTS = [
  EXAMPLE,
  '私は大学院で有機合成の研究に取り組んできました。\n研究では、LC-MSを用いた反応解析を担当し、3年間で100件以上の実験を行いました。\n\nこの経験で培った粘り強さと課題解決力を、御社の研究開発に活かしたいと考えています。',
  '「主体性」と「協調性」を大切にしています！ＤＮＡやAIの研究、2028年までに1,000人規模のプロジェクトへ。',
];

function run(text: string, opts: { max?: number; mode?: 'target' | 'speed'; target?: number; overrides?: Overrides; edits?: GroupEdits; s?: Partial<TimingSettings>; auto?: boolean; attach?: boolean; gap?: number } = {}) {
  const s = { ...DEFAULT_TIMING, ...(opts.s ?? {}) };
  const input: TimingInput = {
    infos: analyzeText(text, dict),
    overrides: opts.overrides ?? {},
    settings: s,
    mode: opts.mode ?? 'target',
    targetMs: opts.target ?? 20_000,
    baseMsPerMora: 150,
    grouping: { maxChars: opts.max ?? 3, auto: opts.auto ?? true, attachParticles: opts.attach ?? true, preferCompounds: true, gapMs: opts.gap ?? 0 },
    groupEdits: opts.edits ?? {},
  };
  return { ...computeTiming(input), infos: input.infos };
}
const texts = (r: ReturnType<typeof run>) => r.groups.map((g) => g.text);

describe('最大 3 文字表示の自動分割', () => {
  it('仕様の例文が自然なまとまりで分割される', () => {
    expect(texts(run(EXAMPLE))).toEqual([
      '私は', '現在', '博士', '課程で', '有機', '合成と', '酵素', '反応を', '組み', '合わせ', 'た',
      '天然物', 'の', '合成', '研究に', '取り', '組んで', 'います',
    ]);
  });

  it('最大文字数を超えず、全文字を順番どおり欠落・重複なく表示する', () => {
    for (const max of [1, 2, 3]) {
      for (const t of TEXTS) {
        const r = run(t, { max });
        const shown = r.chars.filter((c) => c.displayed).map((c) => r.infos[c.i].ch).join('');
        expect(r.groups.every((g) => [...g.text].length <= max && g.chars.length >= 1)).toBe(true);
        expect(r.groups.map((g) => g.text).join('')).toBe(shown);
        const idx = r.groups.flatMap((g) => g.chars);
        expect(idx).toEqual([...idx].sort((a, b) => a - b));
        expect(new Set(idx).size).toBe(idx.length);
      }
    }
  });

  it('最大 2 文字でも単語・熟語のまとまりを保つ', () => {
    const g = texts(run(EXAMPLE, { max: 2 }));
    for (const w of ['私は', '現在', '博士', '課程', '有機', '合成', '酵素', '反応', '組み', '研究', '取り']) expect(g).toContain(w);
  });

  it('句読点・改行・段落・息継ぎ・個別の停止時間をまたがない', () => {
    const t = '研究は楽しい。\n研究は楽しい、研究は楽しい';
    const r = run(t);
    for (const g of r.groups) expect(g.text).not.toMatch(/[。、\n]/);
    // 「研究は」の「研」の後に息継ぎ → 「研」で区切られる
    const b = run('研究は楽しい', { overrides: { 0: { breath: true } } });
    expect(texts(b)[0]).toBe('研');
    const p = run('研究は楽しい', { overrides: { 1: { pauseAfterMs: 300 } } });
    expect(texts(p)[0]).toBe('研究');
    expect(p.groups[0].breakAfter).toBe('hard');
  });

  it('拗音・促音・長音の前で区切らない', () => {
    for (const t of ['しゅっちょうでラーメンを食べっぱなし', 'きゅうりとチョコレート']) {
      const r = run(t);
      for (const g of r.groups) expect(g.text).not.toMatch(/^[ゃゅょぁぃぅぇぉっッャュョァィゥェォーん]/);
    }
  });

  it('自動分割 OFF では上限文字数ずつ区切る', () => {
    expect(texts(run('私は有機合成の研究', { auto: false }))).toEqual(['私は有', '機合成', 'の研究']);
  });

  it('助詞をまとめない設定では助詞が前の語から離れる', () => {
    expect(texts(run('私は研究を', { attach: false }))).toEqual(['私', 'は', '研究', 'を']);
    expect(texts(run('私は研究を'))).toEqual(['私は', '研究を']);
  });
});

describe('表示グループの時間', () => {
  it('グループの表示時間は各文字の表示時間の合計（1モーラ150msの例）', () => {
    const r = run('私は現在、博士。有機。天然物。研究に', { mode: 'speed' });
    const ms = Object.fromEntries(r.groups.map((g) => [g.text, Math.round(g.duration)]));
    expect(ms['私は']).toBe(600);
    expect(ms['現在']).toBe(600);
    expect(ms['博士']).toBe(450);
    expect(ms['有機']).toBe(450);
    expect(ms['天然物']).toBe(900);
    expect(ms['研究に']).toBe(750);
    for (const g of r.groups) expect(g.duration).toBeCloseTo(g.chars.reduce((a, i) => a + r.chars[i].duration, 0), 6);
  });

  it('表示モードを変えても目標時間・全体の再生時間・停止時間は変わらない', () => {
    for (const t of TEXTS) {
      const target = [1, 2, 3].map((max) => run(t, { max, target: 30_000 }));
      for (const r of target) {
        expect(r.totalMs).toBeCloseTo(30_000, 6);
        expect(r.pauseTotal).toBe(target[0].pauseTotal);
      }
      const speed = [1, 2, 3].map((max) => run(t, { max, mode: 'speed', s: { interCharGapMs: 40 } }));
      for (const r of speed) expect(r.totalMs).toBeCloseTo(speed[0].totalMs, 6);
    }
  });

  it('文字間の余白はグループ内では画面を消さずに表示時間へ加算する', () => {
    const r = run('研究に', { mode: 'speed', s: { interCharGapMs: 50 } });
    expect(r.groups).toHaveLength(1);
    expect(r.segments).toEqual([{ start: 0, end: r.groups[0].duration, char: 0, text: '研究に' }]);
    expect(r.groups[0].duration).toBeCloseTo(r.chars[0].duration + r.chars[1].duration + r.chars[2].duration + 100, 6);
  });

  it('手動で固定した文字の表示時間がグループの合計に反映される', () => {
    const r = run('研究に', { mode: 'speed', overrides: { 1: { durationMs: 1000 } } });
    expect(r.groups[0].duration).toBeCloseTo(300 + 1000 + 150, 6);
    expect(r.groups[0].manual).toBe(true);
  });

  it('グループ間の余白時間は停止時間として目標時間に含める', () => {
    const r = run(EXAMPLE, { gap: 120, target: 20_000 });
    expect(r.totalMs).toBeCloseTo(20_000, 6);
    expect(r.segments.filter((s) => s.char === -1).length).toBeGreaterThanOrEqual(r.groups.length - 1);
  });
});

describe('表示グループの手動編集', () => {
  it('任意の文字間で区切る・結合する（上限は超えない）', () => {
    const t = '天然物の合成';
    expect(texts(run(t))).toEqual(['天然物', 'の', '合成']);
    // 「天然」と「物」の間で区切る
    expect(texts(run(t, { edits: { 1: 'break' } }))).toEqual(['天然', '物の', '合成']);
    // 「の」と「合」を結合
    expect(texts(run(t, { edits: { 3: 'join' } }))).toEqual(['天然物', 'の合成']);
    // 上限を超える結合指定は無視される（グループは 3 文字以下のまま）
    const over = run(t, { edits: { 2: 'join', 3: 'join', 4: 'join' } });
    expect(over.groups.every((g) => g.chars.length <= 3)).toBe(true);
  });

  it('1 文字表示モードは従来どおり 1 文字ずつ', () => {
    const r = run(EXAMPLE, { max: 1 });
    expect(r.groups.every((g) => g.chars.length === 1)).toBe(true);
    expect(r.segments.every((s) => s.text === undefined)).toBe(true);
  });
});
