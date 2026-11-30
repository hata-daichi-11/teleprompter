/*
 * 単体 HTML 版（teleprompter.html）の動作確認。
 * file:// で直接開き、ネットワークを遮断した状態で検証する。
 *   npm run build:single && npm run e2e:single
 */
const path = require('path');
const fs = require('fs');
const os = require('os');

let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require(path.join(require('child_process').execSync('npm root -g').toString().trim(), 'playwright'));
}
const { devices } = playwright;
// BROWSER=webkit で WebKit（iPhone Safari 相当）でも確認できる
const browserType = playwright[process.env.BROWSER || 'chromium'];

const htmlPath = path.resolve(process.argv[2] || path.join(__dirname, '..', 'teleprompter.html'));
// 実際の利用に近づけるため、ダウンロードフォルダ相当の場所にコピーして開く
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-single-'));
const filePath = path.join(tmp, 'teleprompter.html');
fs.copyFileSync(htmlPath, filePath);
const URL = 'file://' + filePath;
const shotDir = path.join(__dirname, 'screenshots');
fs.mkdirSync(shotDir, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

async function openPage(browser, ctxOpts = {}, init) {
  // WebKit は Playwright の offline モードでは file:// を開けず、通信の横取り（route）を使うと
  // Blob URL の Worker も起動できなくなるため、遮断はせず「外部への通信が一切ない」ことを記録で確認する
  const isWebkit = (process.env.BROWSER || 'chromium') === 'webkit';
  const ctx = await browser.newContext({ ...ctxOpts, offline: !isWebkit });
  const page = await ctx.newPage();
  if (init) await page.addInitScript(init);
  const errors = [];
  const requests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('request', (r) => requests.push(r.url()));
  ctx.on('request', (r) => requests.push(r.url()));
  return { ctx, page, errors, requests };
}

async function waitDict(page, timeout = 90000) {
  const t0 = Date.now();
  await page.waitForFunction(() => document.querySelector('[data-testid=dict-status]')?.textContent.includes('形態素解析'), null, { timeout });
  await page.waitForTimeout(500);
  return Date.now() - t0;
}

async function setManuscript(page, text) {
  await page.click('[data-testid=tab-text]');
  await page.fill('[data-testid=manuscript]', text);
  await page.waitForTimeout(700);
}
async function setSeconds(page, sec) {
  await page.getByLabel('目標時間（秒）').fill(String(sec));
  await page.getByLabel('目標時間（分）').fill('0');
  await page.waitForTimeout(200);
}
const ms = (t) => Number(/(\d+)ms/.exec(t)?.[1]);

async function main() {
  const size = fs.statSync(htmlPath).size;
  console.log(`対象: ${htmlPath} (${(size / 1024 / 1024).toFixed(1)} MB)\nURL: ${URL}\n`);
  const browser = await browserType.launch();
  console.log(`ブラウザ: ${process.env.BROWSER || 'chromium'} ${browser.version()}`);

  // ================= PC（file:// ・オフライン） =================
  {
    const { ctx, page, errors, requests } = await openPage(browser, { viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    const t0 = Date.now();
    await page.goto(URL);
    await page.waitForSelector('[data-testid=dict-status]', { timeout: 30000 });
    const firstUi = Date.now() - t0;
    const dictMs = await waitDict(page);
    const engine = await page.locator('[data-testid=dict-status]').getAttribute('data-engine');
    check('file:// で開いて画面が表示される', true, `${firstUi} ms`);
    check('オフラインで形態素解析辞書を読み込める（Web Worker で動作）', engine === 'worker', `engine=${engine}, 辞書準備 ${dictMs} ms`);

    await setManuscript(page, '私は大学院で有機合成の研究に取り組み、2028年までにLC-MSの実験を100%自動化します。');
    await setSeconds(page, 12);
    await page.click('[data-testid=tab-timing]');
    const cards = await page.locator('[data-testid^=card-]').allInnerTexts();
    const reading = (i) => cards[i].split('\n')[1];
    const got = ['私', '大', '学', '院', '研', '究', '取'].map((c) => {
      const i = cards.findIndex((t) => t.startsWith(c));
      return `${c}=${reading(i)}`;
    });
    check(
      '読み仮名解析（熟語・訓読み・数字・英字）',
      got.join(',') === '私=わたし,大=だい,学=がく,院=いん,研=けん,究=きゅう,取=と' &&
        cards.some((t) => t.startsWith('L\nえる')) && cards.some((t) => t.startsWith('%\nぱーせんと')),
      got.join(' '),
    );
    check('モーラ数で時間配分（私 3拍 = は 1拍 × 3）', Math.abs(ms(cards[0]) / ms(cards[1]) - 3) < 0.05, `私=${ms(cards[0])}ms は=${ms(cards[1])}ms`);
    check('目標時間から表示間隔を自動計算（予定時間 = 目標時間）', (await page.locator('[data-testid=stat-total]').innerText()) === '00:12.0');

    // 個別タイミング編集
    await page.click('[data-testid=card-0]');
    await page.fill('[data-testid=edit-reading]', 'わたくし');
    await page.getByLabel('表示時間', { exact: true }).fill('');
    await page.waitForTimeout(200);
    await page.click('[data-testid=card-5]');
    await page.getByLabel('表示時間', { exact: true }).fill('800');
    await page.click('[data-testid=edit-breath]');
    await page.waitForTimeout(200);
    const c0 = await page.locator('[data-testid=card-0]').innerText();
    const c5 = await page.locator('[data-testid=card-5]').innerText();
    check('一文字単位のタイミング編集（読み・表示時間・息継ぎ）', c0.includes('わたくし') && c0.includes('4拍') && ms(c5) === 800 && c5.includes('息'), `${c0.replace(/\n/g, ' ')} | ${c5.replace(/\n/g, ' ')}`);
    check('編集後も目標時間を維持', (await page.locator('[data-testid=stat-total]').innerText()) === '00:12.0');
    await page.getByRole('button', { name: '閉じる' }).click();

    // 設定（停止時間・速度・表示）
    await page.click('[data-testid=tab-settings]');
    await page.getByLabel('読点「、」（ms）').fill('300');
    await page.getByLabel('Y座標').fill('30');
    await page.waitForTimeout(300);
    const pv = await page.locator('[data-testid=preview-stage] > div').nth(2).evaluate((el) => getComputedStyle(el).top);
    check('停止時間・表示位置の設定がプレビューに反映される', !!pv && (await page.locator('[data-testid=stat-total]').innerText()) === '00:12.0', `top=${pv}`);

    // 再生：同じ位置に一文字ずつ・実際の再生時間が目標時間と一致
    await page.click('[data-testid=play-button]');
    await page.waitForSelector('[data-testid=player]');
    await page.evaluate(() => {
      const box = document.querySelector('[data-testid=char-box]');
      const stage = document.querySelector('[data-testid=player]');
      window.__rects = new Set();
      window.__chars = [];
      window.__times = {};
      new MutationObserver(() => {
        const r = box.getBoundingClientRect();
        window.__rects.add([r.left, r.top, r.width, r.height].map((v) => v.toFixed(2)).join(','));
        window.__chars.push(box.textContent);
      }).observe(box, { childList: true, characterData: true, subtree: true });
      new MutationObserver(() => {
        const s = stage.dataset.state;
        if (!(s in window.__times)) window.__times[s] = performance.now();
      }).observe(stage, { attributes: true, attributeFilter: ['data-state'] });
    });
    await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'finished', null, { timeout: 30000 });
    const r = await page.evaluate(() => ({ rects: [...window.__rects], chars: window.__chars, times: window.__times }));
    const played = r.times.ending - r.times.playing;
    check('一文字ずつ同じ位置に表示される', r.rects.length === 1 && r.chars.every((c) => [...c].length <= 1), `枠 ${r.rects.join(' | ')}／表示 ${r.chars.filter((c) => c && !/^\d$/.test(c)).join('')}`);
    check('実際の再生時間が目標時間と一致（±100ms）', Math.abs(played - 12000) < 100, `${played.toFixed(0)} ms / 目標 12000 ms`);
    const tt = await page.locator('[data-testid=time-text]').innerText();
    check('経過時間と目標時間を表示', tt === '00:12 / 00:12', tt);
    await page.screenshot({ path: path.join(shotDir, 'single-pc-player.png') });

    // 全体速度の調整
    await page.click('[data-testid=play-toggle]');
    await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'playing', null, { timeout: 10000 });
    await page.keyboard.press('+');
    await page.keyboard.press('+');
    const rate = await page.locator('[data-testid=rate]').innerText();
    const p1 = Number(await page.locator('[data-testid=player]').getAttribute('data-position'));
    await page.waitForTimeout(1000);
    const p2 = Number(await page.locator('[data-testid=player]').getAttribute('data-position'));
    check('全体速度の調整（1.10x で 1 秒に約 1100ms 進む）', rate === '1.10x' && Math.abs(p2 - p1 - 1100) < 80, `${rate}, ${(p2 - p1).toFixed(0)} ms`);
    const awake = await page.locator('[data-testid=player]').getAttribute('data-awake');
    check('スリープ防止（Wake Lock または代替の動画方式）が動作する', awake === 'wakelock' || awake === 'video', `方式: ${awake}`);
    await page.keyboard.press('-');
    await page.keyboard.press('-');
    await page.click('[data-testid=exit-player]');

    // 保存と読み込み
    await page.fill('[data-testid=script-title]', '単体HTMLの原稿');
    await page.waitForTimeout(900);
    const storage = await page.locator('[data-testid=footer]').innerText();
    await page.reload();
    await page.waitForSelector('[data-testid=script-title]');
    await page.click('[data-testid=tab-timing]');
    const title = await page.locator('[data-testid=script-title]').inputValue();
    const c0b = await page.locator('[data-testid=card-0]').innerText();
    check('原稿・個別設定の保存と復元（file://）', title === '単体HTMLの原稿' && c0b.includes('わたくし'), `${title} / ${/（(\w+)）/.exec(storage)?.[1]}`);
    await page.click('[data-testid=file-menu]');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByText('この原稿を JSON で書き出し').click()]);
    const dlPath = path.join(tmp, 'export.json');
    await dl.saveAs(dlPath);
    const exported = JSON.parse(fs.readFileSync(dlPath, 'utf8'));
    await page.click('[data-testid=file-menu]');
    // 注: Playwright は日本語を含む「パス」指定では setInputFiles が動作しないため、バッファで渡す
    await page.setInputFiles('[data-testid=file-input]', { name: '面接原稿.txt', mimeType: 'text/plain', buffer: Buffer.from('御社を志望した理由は二つあります。\n') });
    await page.waitForTimeout(800);
    const tTitle = await page.locator('[data-testid=script-title]').inputValue();
    await page.setInputFiles('[data-testid=file-input]', dlPath);
    await page.waitForTimeout(800);
    const jTitle = await page.locator('[data-testid=script-title]').inputValue();
    check('JSON 書き出し・JSON/TXT 読み込み', exported.scripts?.[0]?.title === '単体HTMLの原稿' && tTitle === '面接原稿' && jTitle === '単体HTMLの原稿', `${tTitle} / ${jTitle}`);

    const ext = requests.filter((u) => !/^(file|data|blob):/.test(u));
    check('外部への通信が一切ない', ext.length === 0, ext.slice(0, 5).join(' '));
    const robots = await page.evaluate(() => document.querySelector('meta[name=robots]')?.getAttribute('content') ?? '');
    check('検索エンジンに登録させない（robots: noindex, nofollow）', robots.includes('noindex') && robots.includes('nofollow'), robots);
    check('PC: エラーなし', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ================= スマートフォン相当（file:// ・オフライン） =================
  for (const [name, dev] of [['iPhone 13', devices['iPhone 13']], ['Pixel 7', devices['Pixel 7']], ['iPhone SE', devices['iPhone SE']]]) {
    const { ctx, page, errors } = await openPage(browser, { ...dev });
    await page.goto(URL);
    await waitDict(page);
    const vw = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
    await page.screenshot({ path: path.join(shotDir, `single-${name.replace(/ /g, '')}-editor.png`) });
    await page.click('[data-testid=tab-timing]');
    await page.click('[data-testid=card-0]');
    const panel = await page.locator('[data-testid=char-edit-panel]').boundingBox();
    const vw2 = await page.evaluate(() => document.documentElement.scrollWidth);
    await page.screenshot({ path: path.join(shotDir, `single-${name.replace(/ /g, '')}-timing.png`) });
    await page.getByRole('button', { name: '閉じる' }).click();
    await page.click('[data-testid=tab-settings]');
    const vw3 = await page.evaluate(() => document.documentElement.scrollWidth);
    await page.click('[data-testid=play-button]');
    await page.waitForSelector('[data-testid=player]');
    await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'playing', null, { timeout: 10000 });
    await page.tap('[data-testid=player]');
    await page.waitForTimeout(300);
    const box = await page.locator('[data-testid=char-box]').boundingBox();
    const controls = await page.locator('[data-testid=controls] button').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).map((r) => [r.left, r.right, r.top, r.bottom]));
    const timeBox = await page.locator('[data-testid=time-box]').boundingBox();
    const ctlTop = Math.min(...controls.map((c) => c[2]));
    const inside = controls.every(([l, rr, , b]) => l >= 0 && rr <= vw.w + 0.5 && b <= dev.viewport.height + 0.5);
    await page.screenshot({ path: path.join(shotDir, `single-${name.replace(/ /g, '')}-player.png`) });
    check(
      `${name}: レイアウトが崩れない（横スクロールなし・ボタンが画面内・時間表示と重ならない）`,
      vw.sw <= vw.w && vw2 <= vw.w && vw3 <= vw.w && inside && timeBox.y + timeBox.height <= ctlTop && box.y >= 0 && panel.width <= vw.w + 1,
      `幅 ${vw.w}px, 文字枠 y=${box.y.toFixed(0)}, 時間表示下端 ${(timeBox.y + timeBox.height).toFixed(0)} < ボタン上端 ${ctlTop.toFixed(0)}`,
    );
    check(`${name}: エラーなし`, errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ================= Worker が使えない環境（メインスレッドで解析） =================
  {
    const { ctx, page, errors } = await openPage(browser, { viewport: { width: 1024, height: 700 } }, () => {
      // Blob / data: URL の Worker が禁止されたブラウザを再現
      window.Worker = function () {
        throw new Error('Worker blocked');
      };
    });
    await page.goto(URL);
    await waitDict(page);
    const engine = await page.locator('[data-testid=dict-status]').getAttribute('data-engine');
    await page.click('[data-testid=tab-timing]');
    const c = await page.locator('[data-testid=card-0]').innerText();
    check('Worker を使えない場合はメインスレッドで解析する', engine === 'main' && c.includes('わたし'), `engine=${engine}`);
    check('代替動作: エラーなし', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ================= 保存できない環境 =================
  {
    const { ctx, page } = await openPage(browser, { viewport: { width: 1024, height: 700 } }, () => {
      Object.defineProperty(window, 'indexedDB', { get: () => undefined });
      Storage.prototype.setItem = () => {
        throw new Error('SecurityError');
      };
    });
    await page.goto(URL);
    await page.waitForSelector('[data-testid=script-title]');
    const warn = await page.locator('[data-testid=storage-warning]').count();
    check('保存できない環境では警告を表示して一時メモリで動作する', warn === 1);
    await ctx.close();
  }

  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
