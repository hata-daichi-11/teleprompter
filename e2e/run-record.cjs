/*
 * 録音・音声分析のブラウザ確認（Chromium の疑似マイクに合成音声の WAV を流す）
 *   npm run build && npm run e2e:record
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require(path.join(require('child_process').execSync('npm root -g').toString().trim(), 'playwright'));
}
const { chromium } = playwright;

const PORT = 4177;
const URL = `http://localhost:${PORT}/`;
const shotDir = path.join(__dirname, 'screenshots');
fs.mkdirSync(shotDir, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

/**
 * 声の代わりの音：基本周波数 F0 Hz の倍音を音節ごとの山形の音量で並べ、文の間に無音を入れる。
 * Chromium は疑似マイクの WAV を繰り返し流すので、繰り返しても自然な長さ（約 12 秒）にする。
 */
const F0 = 180;
function makeWav(file) {
  const sr = 48000;
  const parts = [];
  const silence = (sec) => parts.push(new Float32Array(Math.round(sec * sr)));
  const syllables = (n, f0) => {
    const syl = 0.12;
    const gap = 0.025;
    const per = syl + gap;
    const x = new Float32Array(Math.round(n * per * sr));
    let ph = 0;
    for (let i = 0; i < x.length; i++) {
      const t = (i / sr) % per;
      // 文の中でゆるやかに高さを変える（抑揚）
      const f = f0 * (1 + 0.08 * Math.sin((2 * Math.PI * i) / x.length));
      ph += (2 * Math.PI * f) / sr;
      if (t >= syl) continue;
      const env = Math.sqrt(Math.sin((Math.PI * t) / syl));
      let v = 0;
      for (let k = 1; k <= 15; k++) v += Math.sin(k * ph) / k;
      x[i] = 0.18 * env * v;
    }
    parts.push(x);
  };
  silence(1.5);
  for (let s = 0; s < 4; s++) {
    syllables(14, F0);
    silence(0.6);
  }
  silence(1.5);
  const n = parts.reduce((a, p) => a + p.length, 0);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  let o = 44;
  let seed = 7;
  for (const p of parts) {
    for (let i = 0; i < p.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const v = Math.max(-1, Math.min(1, p[i] + 0.0008 * (seed / 2 ** 32 - 0.5)));
      buf.writeInt16LE(Math.round(v * 32767), o);
      o += 2;
    }
  }
  fs.writeFileSync(file, buf);
}

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(URL);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('preview server did not start');
}

async function main() {
  const wav = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ichimoji-rec-')), 'voice.wav');
  makeWav(wav);
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: path.join(__dirname, '..'), stdio: 'ignore' });
  try {
    await waitForServer();
    const browser = await chromium.launch({
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'],
    });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['microphone'] });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(URL);
    await page.waitForFunction(() => document.querySelector('[data-testid=dict-status]')?.textContent.includes('形態素解析'), null, { timeout: 60000 });

    await page.click('[data-testid=tab-text]');
    await page.fill('[data-testid=manuscript]', '私は大学院で研究に取り組んできました。\nこの経験を御社で活かしたいと考えています。');
    await page.getByLabel('目標時間（秒）').fill('9');
    await page.getByLabel('目標時間（分）').fill('0');
    await page.waitForTimeout(800);

    // ---- 録音タブの表示 ----
    await page.click('[data-testid=tab-record]');
    check('録音タブに録音の設定が表示される', await page.locator('[data-testid=recordings-tab]').isVisible());
    const status = await page.locator('[data-testid=transcribe-status]').innerText();
    check('文字起こしの可否を表示する（端末内のみ）', status.length > 0, status.slice(0, 60));

    // ---- 録音しながら再生 ----
    await page.click('[data-testid=record-on-play]');
    check('「録音あり」に切り替えられる', (await page.locator('[data-testid=record-on-play]').getAttribute('aria-pressed')) === 'true');
    await page.click('[data-testid=play-button]');
    await page.waitForSelector('[data-testid=player]');
    await page.waitForSelector('[data-testid=rec-indicator][data-rec=on]', { timeout: 10000 });
    check('再生画面で録音中の表示が出る', true);
    const lvl = await page
      .waitForFunction(() => {
        const t = document.querySelector('[data-testid=rec-indicator] span.origin-left')?.style.transform ?? '';
        return /scaleX\(0\.[1-9]|scaleX\(1/.test(t) && t;
      }, null, { timeout: 6000 })
      .then((h) => h.jsonValue())
      .catch(() => 'scaleX(0)');
    check('録音中の音量メーターが動く', lvl !== 'scaleX(0)', lvl);
    await page.screenshot({ path: path.join(shotDir, 'record-player.png') });
    // 最後まで再生（カウントダウン 3 秒 + 9 秒 + 余白 1 秒）
    await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'finished', null, { timeout: 30000 });
    check('再生が終わると録音が終わる', (await page.locator('[data-testid=rec-indicator]').count()) === 0);
    await page.click('[data-testid=exit-player]');

    // ---- 分析結果 ----
    await page.waitForSelector('[data-testid=take-report]', { timeout: 30000 });
    await page.waitForSelector('[data-testid=take-processing]', { state: 'detached', timeout: 30000 });
    check('録音が一覧に追加される', (await page.locator('[data-testid=take-row]').count()) === 1);
    const score = Number(await page.locator('[data-testid=intelligibility-score]').innerText());
    check('聞き取りやすさの点数を表示する', score > 0 && score <= 100, String(score));
    const reportText = await page.locator('[data-testid=take-report]').innerText();
    const hz = Number(/声の高さ（中央値）\s*([\d.]+) Hz/.exec(reportText)?.[1]);
    check(`声の高さを正しく測る（合成音 ${F0}Hz 付近）`, Math.abs(hz - F0) < F0 * 0.1, `${hz} Hz`);
    const lufs = Number(/ラウドネス（統合）\s*(-[\d.]+) LUFS/.exec(reportText)?.[1]);
    check('ラウドネスを表示する', Number.isFinite(lufs) && lufs < -5 && lufs > -50, `${lufs} LUFS`);
    const rate = Number(/話す速さ（間を除く）\s*([\d.]+) モーラ\/秒/.exec(reportText)?.[1]);
    check('話す速さ（モーラ/秒）を表示する', rate > 1 && rate < 20, `${rate}`);
    const cent = Number(/スペクトル重心（中央値）\s*([\d.]+) Hz/.exec(reportText)?.[1]);
    check('明るさ（スペクトル重心）を表示する', cent > 100 && cent < 8000, `${cent} Hz`);
    const pauses = /間の回数・平均・最長\s*(\d+) 回/.exec(reportText)?.[1];
    check('間を検出する', Number(pauses) >= 1, `${pauses} 回`);
    check('文ごとの記録（2 文）', (await page.locator('[data-testid=sentence-table] tbody tr').count()) === 2);
    check('時系列グラフを表示する', (await page.locator('[data-testid=timeline-charts] svg circle').count()) > 50);
    const audioDur = await page.locator('[data-testid=take-audio]').evaluate(
      (a) => new Promise((res) => (a.readyState >= 1 ? res(a.duration) : a.addEventListener('loadedmetadata', () => res(a.duration)))),
    );
    check('録音した音声を再生できる（WAV）', audioDur > 8, `${audioDur.toFixed(1)} 秒`);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid=export-take-json]')]);
    const json = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    check('分析結果を JSON で書き出せる（10ms ごとの記録を含む）', json.report.frames.f0.length > 800 && json.events.length > 5, `frames ${json.report.frames.f0.length}, events ${json.events.length}`);
    await page.screenshot({ path: path.join(shotDir, 'record-report.png'), fullPage: true });

    // ---- 再生画面の録音ボタンで録音・停止 ----
    await page.click('[data-testid=record-on-play]'); // 録音なし
    await page.click('[data-testid=play-button]');
    await page.waitForSelector('[data-testid=player]');
    check('「録音なし」では録音しない', (await page.locator('[data-testid=rec-indicator]').count()) === 0);
    // 隠れている操作ボタンを表示してから押す（表示のためのタップは操作として扱われない）
    const press = async (sel) => {
      if ((await page.locator('[data-testid=controls]').getAttribute('data-visible')) !== '1') {
        await page.locator('[data-testid=player]').click({ position: { x: 600, y: 300 } });
        await page.waitForTimeout(450);
      }
      await page.click(sel);
    };
    await press('[data-testid=rec-toggle]');
    await page.waitForSelector('[data-testid=rec-indicator][data-rec=on]', { timeout: 10000 });
    await page.waitForTimeout(3000);
    await press('[data-testid=rec-toggle]');
    check('録音ボタンで録音を終了できる', (await page.locator('[data-testid=rec-indicator]').count()) === 0);
    await press('[data-testid=exit-player]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=take-row]').length === 2, null, { timeout: 30000 }).catch(async (e) => {
      const log = await page.evaluate(() => localStorage.getItem('ichimoji:diag'));
      console.log(JSON.parse(log).entries.slice(-25).map((x) => `${x.cat} ${x.msg}`).join('\n'));
      throw e;
    });
    check('再生画面の録音ボタンで録音・終了できる', true);

    // ---- 再読み込み後も残る・削除 ----
    await page.reload();
    await page.waitForSelector('[data-testid=tab-record]');
    await page.click('[data-testid=tab-record]');
    await page.waitForSelector('[data-testid=take-report]');
    check('再読み込み後も録音が残る', (await page.locator('[data-testid=take-row]').count()) === 2);
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: '削除' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=take-row]').length === 1, null, { timeout: 5000 });
    check('録音を削除できる', true);

    // ---- 文字データでの書き出し ----
    {
      const [d1] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid=export-take-text]')]);
      const txt = fs.readFileSync(await d1.path(), 'utf8');
      if (!/声の高さ（中央値）：[\d.]+ Hz/.test(txt)) console.log(txt.slice(0, 800));
      check('分析レポートをテキストで書き出せる', /声の高さ（中央値）：[\d.]+ Hz/.test(txt) && txt.includes('文ごとの記録'), txt.split('\n')[0]);
      const [d2] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid=export-take-zip]')]);
      const zip = fs.readFileSync(await d2.path());
      const names = ['report.txt', 'sentences.csv', 'frames.csv', 'segments.csv', 'analysis.json'];
      check('文字データ一式を ZIP で書き出せる（音声なし）', zip.subarray(0, 2).toString() === 'PK' && names.every((n) => zip.includes(Buffer.from(n))) && !zip.includes(Buffer.from('.wav')), `${zip.length} バイト`);
      const [d3] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid=export-takes-csv]')]);
      const csv = fs.readFileSync(await d3.path(), 'utf8');
      check('録音の一覧を CSV で書き出せる', csv.startsWith('\ufeffrecorded_at,') && csv.trim().split('\n').length === 2, d3.suggestedFilename());
    }

    // ---- 録音ファイルを読み込んで分析 ----
    {
      const before = await page.locator('[data-testid=take-row]').count();
      await page.setInputFiles('[data-testid=import-file]', wav);
      check('録音ファイルを選べる', (await page.locator('[data-testid=import-file-name]').innerText()).includes('voice.wav'));
      await page.fill('[data-testid=import-transcript]', '1\n00:00:01,500 --> 00:00:03,700\n私は大学院で研究に取り組んできました。\n\n2\n00:00:04,000 --> 00:00:06,000\nこの経験を御社で活かしたいと考えています。\n');
      await page.click('[data-testid=import-analyze]');
      await page.waitForFunction((n) => document.querySelectorAll('[data-testid=take-row]').length === n + 1, before, { timeout: 30000 });
      await page.waitForSelector('[data-testid=take-processing]', { state: 'detached', timeout: 30000 });
      await page.waitForFunction(() => document.querySelector('[data-testid=take-report]')?.textContent.includes('読み込んだ録音ファイル'), null, { timeout: 10000 });
      const rep = await page.locator('[data-testid=take-report]').innerText();
      const hz2 = Number(/声の高さ（中央値）\s*([\d.]+) Hz/.exec(rep)?.[1]);
      check(`読み込んだ録音の声の高さを測る（${F0}Hz 付近）`, Math.abs(hz2 - F0) < F0 * 0.1, `${hz2} Hz`);
      check('読み込んだ録音は文の区間を推定する', rep.includes('発話区間とモーラ数から推定') && (await page.locator('[data-testid=sentence-table] tbody tr').count()) === 2);
      const acc = /原稿との一致率（読み仮名で照合）：\s*([\d.]+)%/.exec(rep);
      if (!acc || Number(acc[1]) !== 100) {
        const [dj] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid=export-take-json]')]);
        const tj = JSON.parse(fs.readFileSync(await dj.path(), 'utf8'));
        console.log('REF', tj.transcript.refReading, '\nHYP', tj.transcript.hypReading, '\nTXT', tj.transcript.text);
      }
      check('読み込んだ文字起こし（字幕形式）を原稿と照合する', acc && Number(acc[1]) === 100, acc?.[0]);
      check('一覧にファイルの印が付く', (await page.locator('[data-testid=take-row]', { hasText: 'ファイル' }).count()) === 1);
      const dur2 = await page.locator('[data-testid=take-audio]').evaluate(
        (a) => new Promise((res) => (a.readyState >= 1 ? res(a.duration) : a.addEventListener('loadedmetadata', () => res(a.duration)))),
      );
      check('読み込んだ録音の音声も保存・再生できる', Math.abs(dur2 - 13.52) < 0.1, `${dur2.toFixed(2)} 秒`);
      await page.screenshot({ path: path.join(shotDir, 'record-import.png'), fullPage: true });

      // 読み込めない形式
      const bad = path.join(path.dirname(wav), 'bad.mp3');
      fs.writeFileSync(bad, 'not audio');
      await page.setInputFiles('[data-testid=import-file]', bad);
      await page.click('[data-testid=import-analyze]');
      await page.waitForFunction(() => [...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('読み込めません')), null, { timeout: 10000 });
      check('読み込めないファイルはエラーを表示する', (await page.locator('[data-testid=take-row]').count()) === before + 1);
    }

    check('ページエラーなし', errors.length === 0, errors.join(' | '));
    await browser.close();
  } finally {
    server.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
