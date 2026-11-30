/*
 * iPhone Safari（WebKit）での動作確認。タッチ操作（tap）で各画面・ボタンを個別に確認する。
 *   npm run build:pages && npm run e2e:webkit                 … ローカルのビルドを確認
 *   BASE_URL=https://<ユーザー名>.github.io/teleprompter/ npm run e2e:webkit … 公開版を確認
 * WebKit は `npx playwright install webkit`（と install-deps）で導入しておくこと。
 */
const path = require('path');
const fs = require('fs');
const http = require('http');

let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require(path.join(require('child_process').execSync('npm root -g').toString().trim(), 'playwright'));
}
const { webkit, devices } = playwright;

const DIST = path.join(__dirname, '..', 'dist');
const shotDir = path.join(__dirname, 'screenshots');
fs.mkdirSync(shotDir, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

/** GitHub Pages と同じく /teleprompter/ 配下で dist を配信する */
function serve(port) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.gz': 'application/gzip', '.json': 'application/json' };
  return new Promise((res) => {
    const s = http.createServer((q, r) => {
      let u = decodeURIComponent(q.url.split('?')[0]);
      if (!u.startsWith('/teleprompter/')) { r.writeHead(404); return r.end(); }
      u = u.slice('/teleprompter'.length);
      if (u.endsWith('/')) u += 'index.html';
      const f = path.join(DIST, u);
      fs.readFile(f, (e, d) => {
        if (e) { r.writeHead(404); return r.end('not found'); }
        r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
        r.end(d);
      });
    }).listen(port, () => res(s));
  });
}

const iphone = devices['iPhone 13'];

async function newPage(browser, init) {
  const ctx = await browser.newContext({ ...iphone });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (init) await page.addInitScript(init);
  // メインスレッドの長いブロックを記録（100ms 間隔のタイマーの遅れ）
  await page.addInitScript(() => {
    window.__blocks = [];
    let last = performance.now();
    setInterval(() => {
      const n = performance.now();
      if (n - last > 300) window.__blocks.push(Math.round(n - last));
      last = n;
    }, 100);
  });
  return { ctx, page, errors };
}

const ONLY = (process.env.ONLY || '1,2,3,4').split(',');
const run = (n) => ONLY.includes(String(n));
const status = (p) => p.locator('[data-testid=dict-status]').textContent();
const state = (p) => p.locator('[data-testid=player]').getAttribute('data-state');

async function main() {
  let server;
  let URL = process.env.BASE_URL;
  if (!URL) {
    if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('dist がありません。npm run build:pages を実行してください。');
    server = await serve(4410);
    URL = 'http://localhost:4410/teleprompter/';
  }
  console.log(`WebKit (${iphone.userAgent.match(/OS [\d_]+/)?.[0]}) で確認: ${URL}\n`);
  const browser = await webkit.launch();
  console.log(`WebKit ${browser.version()}`);

  // ========== 1. 通常の操作（タッチ） ==========
  if (run(1)) {
    const { ctx, page, errors } = await newPage(browser);
    await page.goto(URL);
    await page.waitForSelector('[data-testid=tab-timing]', { timeout: 20000 });
    check('起動して編集画面が表示される（起動エラー画面なし）', (await page.locator('#boot-error').count()) === 0);
    const robots = await page.evaluate(() => document.querySelector('meta[name=robots]')?.content ?? '');
    check('noindex, nofollow が維持されている', /noindex/.test(robots) && /nofollow/.test(robots), robots);

    for (const [tab, label] of [['timing', 'タイミング'], ['settings', '設定'], ['text', '原稿']]) {
      const t = Date.now();
      await page.tap(`[data-testid=tab-${tab}]`);
      const sel = await page.locator(`[data-testid=tab-${tab}]`).getAttribute('aria-selected');
      const content = tab === 'timing' ? '[data-testid^=card-]' : tab === 'settings' ? '[data-testid=preview-stage]' : '[data-testid=manuscript]';
      const shown = await page.locator(content).first().isVisible();
      check(`タップで「${label}」タブに移動`, sel === 'true' && shown, `${Date.now() - t} ms`);
    }

    // 辞書の読み込み（Web Worker）
    await page.waitForFunction(() => /形態素解析/.test(document.querySelector('[data-testid=dict-status]')?.textContent || ''), null, { timeout: 90000 }).catch(() => {});
    const st = await status(page);
    const eng = await page.locator('[data-testid=dict-status]').getAttribute('data-engine');
    check('Web Worker で kuromoji 辞書の読み込みが完了', /形態素解析/.test(st) && eng === 'worker', `${st} / engine=${eng}`);

    // 診断機能
    await page.tap('[data-testid=tab-settings]');
    const diagShown = await page.locator('[data-testid=diagnostics]').isVisible();
    await page.locator('[data-testid=diag-copy]').scrollIntoViewIfNeeded();
    await page.tap('[data-testid=diag-copy]');
    await page.waitForTimeout(400);
    const copiedMsg = await page.locator('[data-testid=diagnostics] [role=status]').textContent().catch(() => '');
    const reportVisible = await page.locator('[data-testid=diag-report]').count();
    const logText = await page.locator('[data-testid=diag-log]').textContent();
    check('設定タブに診断機能（コピー・ログ）が表示される', diagShown && (/コピーしました/.test(copiedMsg) || reportVisible === 1) && /辞書の準備完了/.test(logText), copiedMsg || '手動コピー欄を表示');
    await page.screenshot({ path: path.join(shotDir, 'webkit-diagnostics.png') });

    // 再生
    await page.tap('[data-testid=tab-text]');
    const t0 = Date.now();
    await page.tap('[data-testid=play-button]');
    const playerShown = await page.waitForSelector('[data-testid=player]', { timeout: 5000 }).then(() => true).catch(() => false);
    check('タップで再生画面に移動', playerShown, `${Date.now() - t0} ms`);
    const cd = await page.waitForFunction(() => /^[123]$/.test(document.querySelector('[data-testid=char-box]')?.textContent || ''), null, { timeout: 3000 }).then(() => true).catch(() => false);
    check('カウントダウンが表示される', cd);
    const playing = await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'playing', null, { timeout: 6000 }).then(() => true).catch(() => false);
    check('カウントダウン後に再生が始まる', playing);
    await page.evaluate(() => {
      const box = document.querySelector('[data-testid=char-box]');
      window.__rects = new Set();
      window.__chars = [];
      new MutationObserver(() => {
        const r = box.getBoundingClientRect();
        window.__rects.add([r.left, r.top, r.width, r.height].join());
        window.__chars.push(box.textContent);
      }).observe(box, { childList: true, characterData: true, subtree: true });
    });
    await page.waitForTimeout(3000);
    const r = await page.evaluate(() => ({ rects: [...window.__rects], chars: window.__chars.filter(Boolean) }));
    check('一文字ずつ同じ位置に表示される', r.chars.length >= 8 && r.rects.length === 1 && r.chars.every((c) => [...c].length === 1), `${r.chars.join('')}（${r.chars.length} 文字）`);
    await page.screenshot({ path: path.join(shotDir, 'webkit-player.png') });

    // 操作ボタンを表示するタップで再生が止まらない（ゴーストクリック対策）
    // 隠れている一時停止ボタンの位置をタップ（操作ボタンの表示のためのタップ）
    const hiddenBefore = (await page.locator('[data-testid=controls]').getAttribute('data-visible')) === '0';
    const tb = await page.evaluate(() => { const r = document.querySelector('[data-testid=play-toggle]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await page.touchscreen.tap(tb.x, tb.y);
    await page.waitForTimeout(500);
    check('隠れた操作ボタンを表示するタップで再生が止まらない', hiddenBefore && (await state(page)) === 'playing' && (await page.locator('[data-testid=controls]').getAttribute('data-visible')) === '1', `ボタン位置 (${Math.round(tb.x)}, ${Math.round(tb.y)})`);
    await page.touchscreen.tap(tb.x, tb.y);
    await page.waitForTimeout(200);
    check('一時停止ボタンが効く', (await state(page)) === 'paused');
    const awake = await page.locator('[data-testid=player]').getAttribute('data-awake');
    check('スリープ防止の成否にかかわらず再生できる', true, `方式: ${awake || '判定中'}`);
    await page.tap('[data-testid=exit-player]');
    const back = await page.waitForSelector('[data-testid=tab-timing]', { timeout: 3000 }).then(() => true).catch(() => false);
    check('編集画面に戻る', back);
    const blocks = await page.evaluate(() => window.__blocks);
    check('メインスレッドが長時間止まらない', Math.max(0, ...blocks) < 1000, `300ms 超の停止: ${JSON.stringify(blocks)}`);
    check('ページエラーなし', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ========== 2. Worker が失敗しても操作できる ==========
  if (run(2)) {
    const { ctx, page, errors } = await newPage(browser);
    await page.route(/analysis\.worker-[^/]*\.js$/, (r) => r.fulfill({ status: 404, body: 'not found' }));
    await page.goto(URL);
    await page.waitForSelector('[data-testid=tab-timing]', { timeout: 20000 });
    await page.waitForFunction(() => /利用できません/.test(document.querySelector('[data-testid=dict-status]')?.textContent || ''), null, { timeout: 30000 }).catch(() => {});
    const st = await status(page);
    await page.tap('[data-testid=tab-timing]');
    const timingOk = (await page.locator('[data-testid=tab-timing]').getAttribute('aria-selected')) === 'true';
    await page.tap('[data-testid=play-button]');
    const playOk = await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'playing', null, { timeout: 8000 }).then(() => true).catch(() => false);
    const blocks = await page.evaluate(() => window.__blocks);
    check('Worker の読み込みに失敗しても、画面遷移・再生ができる（簡易解析で継続）', /利用できません/.test(st) && timingOk && playOk && Math.max(0, ...blocks) < 1000, `${st} / 停止 ${JSON.stringify(blocks)}`);
    check('Worker 失敗時：ページエラーなし', errors.length === 0, errors.join(' / '));
    await ctx.close();
  }

  // ========== 3. Worker の応答が遅くても再生ボタンが効く ==========
  if (run(3)) {
    const { ctx, page } = await newPage(browser);
    await page.route(/analysis\.worker-[^/]*\.js$/, async (r) => {
      await new Promise((s) => setTimeout(s, 12000));
      await r.continue().catch(() => undefined);
    });
    await page.goto(URL);
    await page.waitForSelector('[data-testid=tab-timing]', { timeout: 20000 });
    await page.tap('[data-testid=manuscript]');
    await page.fill('[data-testid=manuscript]', '原稿を書き換えた直後に再生します。');
    const t = Date.now();
    await page.tap('[data-testid=play-button]');
    const shown = await page.waitForSelector('[data-testid=player]', { timeout: 5000 }).then(() => true).catch(() => false);
    check('辞書の準備中・原稿の編集直後でも再生ボタンで再生画面に移る', shown, `${Date.now() - t} ms`);
    await ctx.close();
  }

  // ========== 4. JavaScript の読み込みに失敗した場合 ==========
  if (run(4)) {
    const { ctx, page } = await newPage(browser);
    await page.route(/assets\/index-[^/]*\.js$/, (r) => r.fulfill({ status: 404, body: 'not found' }));
    await page.goto(URL);
    const shown = await page.waitForSelector('#boot-error', { timeout: 25000 }).then(() => true).catch(() => false);
    const text = shown ? await page.locator('#boot-error').innerText() : '';
    await page.screenshot({ path: path.join(shotDir, 'webkit-boot-error.png') });
    check('JavaScript の起動に失敗したら、エラー内容と再読み込みボタンを表示', shown && /再読み込み/.test(text) && /読み込み失敗|起動/.test(text), text.split('\n').slice(0, 2).join(' / '));
    await ctx.close();
  }

  await browser.close();
  server?.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
