/*
 * スマートフォン表示の確認（Chromium で Android・iPhone の画面と UA を再現する）
 *   npm run build && npm run e2e:mobile
 * - ホーム画面への追加（マニフェスト・Service Worker・インストールの案内）
 * - 狭い画面で横にはみ出さないこと
 * - 録音・バックグラウンド化での録音の保存・録音ファイルの読み込み・共有シートでの書き出し
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { F0, makeWav } = require('./synthVoice.cjs');

let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require(path.join(require('child_process').execSync('npm root -g').toString().trim(), 'playwright'));
}
const { chromium, devices } = playwright;

const PORT = 4178;
const URL = `http://localhost:${PORT}/`;
const shotDir = path.join(__dirname, 'screenshots');
fs.mkdirSync(shotDir, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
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

const SCRIPT = '私は大学院で研究に取り組んできました。\nこの経験を御社で活かしたいと考えています。';

async function openApp(page) {
  await page.goto(URL);
  await page.waitForFunction(() => document.querySelector('[data-testid=dict-status]')?.textContent.includes('形態素解析'), null, { timeout: 60000 });
}

async function setScript(page) {
  await page.click('[data-testid=tab-text]');
  await page.fill('[data-testid=manuscript]', SCRIPT);
  await page.getByLabel('目標時間（秒）').fill('9');
  await page.getByLabel('目標時間（分）').fill('0');
  await page.waitForTimeout(800);
}

/** 横にはみ出している幅（px） */
const overflowX = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function checkTabsFit(page, label) {
  const bad = [];
  for (const t of ['text', 'timing', 'record', 'settings']) {
    await page.click(`[data-testid=tab-${t}]`);
    await page.waitForTimeout(250);
    const o = await overflowX(page);
    if (o > 0) bad.push(`${t}: ${o}px`);
  }
  check(`${label}：どのタブも横にはみ出さない`, bad.length === 0, bad.join(', '));
}

async function main() {
  const wav = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ichimoji-mobile-')), 'voice.wav');
  makeWav(wav);
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: path.join(__dirname, '..'), stdio: 'ignore' });
  try {
    await waitForServer();
    const browser = await chromium.launch({
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'],
    });
    const errors = [];

    // ================= Android（Pixel 7） =================
    {
      const ctx = await browser.newContext({ ...devices['Pixel 7'], permissions: ['microphone'] });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`android: ${e.message}`));
      await openApp(page);

      // ---- ホーム画面に追加できる条件 ----
      const manifest = await page.evaluate(async () => {
        const href = document.querySelector('link[rel=manifest]')?.getAttribute('href');
        if (!href) return null;
        return (await fetch(href)).json();
      });
      check(
        'マニフェスト（全画面表示・アイコン 192/512・maskable）',
        !!manifest && manifest.display === 'standalone' && manifest.icons.some((i) => i.sizes === '192x192') && manifest.icons.some((i) => i.purpose === 'maskable') && manifest.start_url && manifest.id,
        manifest ? `${manifest.name} / ${manifest.display}` : 'なし',
      );
      const sw = await page.evaluate(() =>
        Promise.race([navigator.serviceWorker.ready.then((r) => !!r.active), new Promise((r) => setTimeout(() => r(false), 20000))]),
      );
      check('Service Worker が有効（オフラインで起動できる）', sw);
      check('インストールできない間は案内を出さない', (await page.locator('[data-testid=install-banner]').count()) === 0);

      // Chrome がインストール可能と判断したとき（beforeinstallprompt）を再現する
      const prevented = await page.evaluate(() => {
        const e = new Event('beforeinstallprompt', { cancelable: true });
        e.prompt = async () => {
          window.__prompted = true;
        };
        e.userChoice = Promise.resolve({ outcome: 'accepted' });
        window.dispatchEvent(e);
        return e.defaultPrevented;
      });
      await page.waitForSelector('[data-testid=install-banner][data-kind=prompt]', { timeout: 3000 });
      check('Android：「ホーム画面に追加する」ボタンを表示する', prevented);
      await page.screenshot({ path: path.join(shotDir, 'mobile-android-install.png') });
      await page.click('[data-testid=install-button]');
      check('ボタンでブラウザの追加の確認を出す', await page.evaluate(() => window.__prompted === true));
      await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
      await page.waitForTimeout(200);
      check('追加後は案内を消す', (await page.locator('[data-testid=install-banner]').count()) === 0);

      // ---- 画面の幅 ----
      await setScript(page);
      await checkTabsFit(page, 'Android（412px）');

      // ---- 録音中にアプリを切り替えたとき ----
      await page.click('[data-testid=record-on-play]');
      await page.click('[data-testid=play-button]');
      await page.waitForSelector('[data-testid=rec-indicator][data-rec=on]', { timeout: 10000 });
      await page.waitForTimeout(5000);
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForTimeout(300);
      const state = await page.locator('[data-testid=player]').getAttribute('data-state');
      check('アプリを切り替えると一時停止し、録音を区切る', state === 'paused' && (await page.locator('[data-testid=rec-indicator]').count()) === 0, `state=${state}`);
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const notice = await page.locator('[data-testid=player] [role=status]').innerText().catch(() => '');
      check('録音を保存したことを知らせる', notice.includes('録音を保存'), notice);
      // 閉じる（操作ボタンが隠れていれば表示してから）
      if ((await page.locator('[data-testid=controls]').getAttribute('data-visible')) !== '1') {
        await page.locator('[data-testid=player]').tap({ position: { x: 200, y: 300 } });
        await page.waitForTimeout(450);
      }
      await page.click('[data-testid=exit-player]');
      await page.waitForSelector('[data-testid=take-report]', { timeout: 30000 });
      await page.waitForSelector('[data-testid=take-processing]', { state: 'detached', timeout: 30000 });
      check('切り替えるまでの録音が保存・分析される', (await page.locator('[data-testid=take-row]').count()) === 1);
      const report = await page.locator('[data-testid=take-report]').innerText();
      const hz = Number(/声の高さ（中央値）\s*([\d.]+) Hz/.exec(report)?.[1]);
      check(`スマートフォン表示でも分析できる（${F0}Hz 付近）`, Math.abs(hz - F0) < F0 * 0.1, `${hz} Hz`);
      check('分析結果の画面が横にはみ出さない', (await overflowX(page)) <= 0, `${await overflowX(page)}px`);
      await page.screenshot({ path: path.join(shotDir, 'mobile-android-report.png'), fullPage: true });
      await ctx.close();
    }

    // ================= iPhone SE（Safari・320px） =================
    {
      const ctx = await browser.newContext({ ...devices['iPhone SE'], permissions: ['microphone'] });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`iphone: ${e.message}`));
      await openApp(page);
      await page.waitForSelector('[data-testid=install-banner]', { timeout: 3000 }).catch(() => {});
      check('iPhone（Safari）：ホーム画面への追加の手順を表示する', (await page.locator('[data-testid=install-banner][data-kind=ios-safari] [data-testid=install-ios-steps]').count()) === 1);
      await page.screenshot({ path: path.join(shotDir, 'mobile-iphone-install.png') });
      await checkTabsFit(page, 'iPhone SE（320px）');
      await page.click('[data-testid=tab-text]');
      await page.click('[data-testid=install-dismiss]');
      await page.reload();
      await page.waitForSelector('[data-testid=tab-text]');
      await page.waitForTimeout(500);
      check('閉じた案内は次から表示しない', (await page.locator('[data-testid=install-banner]').count()) === 0);
      await page.click('[data-testid=tab-settings]');
      check('設定タブではいつでも手順を見られる', (await page.locator('[data-testid=install-banner]').count()) === 1);
      await ctx.close();
    }

    // ================= iPhone のホーム画面から起動したとき =================
    {
      const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['microphone'] });
      await ctx.addInitScript(() => {
        Object.defineProperty(navigator, 'standalone', { get: () => true });
        window.__shared = [];
        navigator.canShare = (d) => !!d?.files?.length;
        navigator.share = async (d) => {
          for (const f of d.files) window.__shared.push({ name: f.name, size: f.size, type: f.type });
        };
      });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`standalone: ${e.message}`));
      await openApp(page);
      check('ホーム画面から開いたときは追加の案内を出さない', (await page.locator('[data-testid=install-banner]').count()) === 0);
      await setScript(page);

      // 録音ファイルを読み込んで分析（写真・ファイルアプリから選んだ場合）
      await page.click('[data-testid=tab-record]');
      await page.setInputFiles('[data-testid=import-file]', wav);
      await page.click('[data-testid=import-analyze]');
      await page.waitForSelector('[data-testid=take-report]', { timeout: 30000 });
      await page.waitForSelector('[data-testid=take-processing]', { state: 'detached', timeout: 30000 });
      check('録音ファイルを読み込んで分析できる', (await page.locator('[data-testid=take-row]').count()) === 1);

      // 書き出しは共有シート（「"ファイル" に保存」など）で行う
      let downloaded = false;
      page.on('download', () => (downloaded = true));
      await page.click('[data-testid=export-take-text]');
      await page.click('[data-testid=export-take-zip]');
      await page.waitForTimeout(300);
      const shared = await page.evaluate(() => window.__shared);
      check(
        '書き出しは共有シートで渡す（テキスト・ZIP）',
        shared.length === 2 && shared[0].name.endsWith('_report.txt') && shared[0].size > 500 && shared[1].name.endsWith('_text.zip') && !downloaded,
        shared.map((s) => `${s.name.slice(-16)} ${s.size}B`).join(', '),
      );
      check('分析結果の画面が横にはみ出さない（390px）', (await overflowX(page)) <= 0);
      await page.screenshot({ path: path.join(shotDir, 'mobile-iphone-report.png'), fullPage: true });
      await ctx.close();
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
