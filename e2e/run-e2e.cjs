/*
 * ブラウザでの動作確認（ビルド済みの dist を vite preview で配信して検証する）
 *   npm run build && npm run e2e
 * 事前に Playwright（chromium）が利用できること。
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require(path.join(require('child_process').execSync('npm root -g').toString().trim(), 'playwright'));
}
const { chromium, devices } = playwright;

const PORT = 4174;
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

async function waitDict(page) {
  await page.waitForFunction(() => document.querySelector('[data-testid=dict-status]')?.textContent.includes('形態素解析'), null, { timeout: 60000 });
  await page.waitForTimeout(400);
}

async function setManuscript(page, text) {
  await page.click('[data-testid=tab-text]');
  await page.fill('[data-testid=manuscript]', text);
  await page.waitForTimeout(600);
}

async function setSeconds(page, sec) {
  const input = page.getByLabel('目標時間（秒）');
  await input.fill(String(sec));
  await page.getByLabel('目標時間（分）').fill('0');
  await page.waitForTimeout(200);
}

const pos = (page) => page.locator('[data-testid=player]').getAttribute('data-position').then(Number);
const state = (page) => page.locator('[data-testid=player]').getAttribute('data-state');

async function main() {
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
    cwd: path.join(__dirname, '..'),
    stdio: 'ignore',
  });
  try {
    await waitForServer();
    const browser = await chromium.launch();

    // ================= PC =================
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(URL);
      await waitDict(page);

      // ---- 読み仮名の解析と表示時間の自動調整 ----
      await setManuscript(page, '私は研究に取り組む。');
      await setSeconds(page, 10);
      await page.click('[data-testid=tab-timing]');
      const card0 = await page.locator('[data-testid=card-0]').innerText();
      const card1 = await page.locator('[data-testid=card-1]').innerText();
      check('熟語・訓読みの読み仮名が解析される（私→わたし 3拍）', card0.includes('わたし') && card0.includes('3拍'), card0.replace(/\n/g, ' '));
      const ms = (t) => Number(/(\d+)ms/.exec(t)?.[1]);
      check('漢字とひらがなで表示時間が自動調整される', Math.abs(ms(card0) / ms(card1) - 3) < 0.05, `私=${ms(card0)}ms は=${ms(card1)}ms`);
      const total1 = await page.locator('[data-testid=stat-total]').innerText();
      check('目標時間固定で予定時間が目標時間に一致', total1 === '00:10.0', total1);

      // ---- 読み仮名の手動変更 ----
      await page.click('[data-testid=card-0]');
      await page.fill('[data-testid=edit-reading]', 'わたくし');
      await page.waitForTimeout(200);
      const card0b = await page.locator('[data-testid=card-0]').innerText();
      check('読み仮名を手動変更するとモーラ数が再計算される', card0b.includes('わたくし') && card0b.includes('4拍'), card0b.replace(/\n/g, ' '));
      const total2 = await page.locator('[data-testid=stat-total]').innerText();
      check('手動変更後も目標時間を維持（目標時間固定モード）', total2 === '00:10.0', total2);

      // ---- 一文字単位の表示時間変更 ----
      await page.click('[data-testid=card-2]');
      await page.getByLabel('表示時間', { exact: true }).fill('900');
      await page.waitForTimeout(200);
      const card2 = await page.locator('[data-testid=card-2]').innerText();
      check('一文字単位で表示時間を変更できる', ms(card2) === 900 && (await page.locator('[data-testid=card-2]').getAttribute('data-manual')) === '1', card2.replace(/\n/g, ' '));
      await page.getByRole('button', { name: '閉じる' }).click();

      // ---- 息継ぎの追加（原稿タブのカーソル位置） ----
      await page.click('[data-testid=tab-text]');
      await page.locator('[data-testid=manuscript]').evaluate((ta) => {
        ta.focus();
        ta.setSelectionRange(4, 4); // 「私は研究|に」
      });
      await page.click('[data-testid=breath-at-cursor]');
      await page.click('[data-testid=tab-timing]');
      const card3 = await page.locator('[data-testid=card-3]').innerText();
      check('息継ぎを任意の位置に追加できる', card3.includes('息') && card3.includes('+600'), card3.replace(/\n/g, ' '));

      // ---- 速度固定モードへの切り替え ----
      await page.click('[data-testid=mode-speed]');
      await page.waitForTimeout(200);
      check('速度固定モードに切り替えても予定時間を引き継ぐ', (await page.locator('[data-testid=stat-total]').innerText()) === '00:10.0');
      await page.click('[data-testid=mode-target]');

      // ---- 保存と復元 ----
      await page.fill('[data-testid=script-title]', 'E2E 原稿');
      await page.waitForTimeout(800);
      await page.reload();
      await waitDict(page);
      await page.click('[data-testid=tab-timing]');
      const restoredTitle = await page.locator('[data-testid=script-title]').inputValue();
      const restored0 = await page.locator('[data-testid=card-0]').innerText();
      const restored3 = await page.locator('[data-testid=card-3]').innerText();
      check(
        '保存した原稿と個別設定を復元できる',
        restoredTitle === 'E2E 原稿' && restored0.includes('わたくし') && restored3.includes('息'),
        `${restoredTitle} / ${restored0.replace(/\n/g, ' ')}`,
      );

      // ---- 再生：完全に同じ位置に一文字ずつ表示 ----
      await setManuscript(page, '私はAI、LC-MSと「研究」に取り組んだ。\nｗｉｄｅ半角iW1ー！');
      await setSeconds(page, 6);
      await page.click('[data-testid=play-button]');
      await page.waitForSelector('[data-testid=player]');
      await page.evaluate(() => {
        const box = document.querySelector('[data-testid=char-box]');
        window.__rects = [];
        window.__chars = [];
        new MutationObserver(() => {
          const r = box.getBoundingClientRect();
          window.__rects.push([r.left, r.top, r.width, r.height].map((v) => +v.toFixed(3)).join(','));
          window.__chars.push(box.textContent);
        }).observe(box, { childList: true, characterData: true, subtree: true });
      });
      await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'finished', null, { timeout: 20000 });
      const { rects, chars } = await page.evaluate(() => ({ rects: window.__rects, chars: window.__chars }));
      const shown = chars.filter((c) => c && !/^[0-9]$/.test(c) || false);
      const uniqueRects = new Set(rects);
      check('すべての文字が同じ表示枠（同じ座標・同じ大きさ）に表示される', uniqueRects.size === 1, `${rects.length} 回の切り替え, 枠 ${[...uniqueRects].join(' | ')}`);
      check('常に一文字だけを表示する', chars.every((c) => [...c].length <= 1), `表示: ${chars.filter(Boolean).join('')}`);
      check('句読点・記号は表示せず停止として扱う', !chars.some((c) => /[、。！「」\-]/.test(c)) && chars.includes(''), '');
      check('英字・全角英字も表示される', shown.includes('A') && shown.includes('ｗ'), '');

      // ---- 文字の中心座標（実際の描画のインク中心）が動かない ----
      await page.click('[data-testid=play-toggle]'); // finished → 再生開始（カウントダウン）
      await page.click('[data-testid=play-toggle]'); // 一時停止
      // 一時停止後の最初のフレームで描画ループがカウントダウン数字を本来の文字に置き換えるので、落ち着くまで待つ
      await page.waitForTimeout(300);
      const centers = [];
      for (const c of ['あ', '研', 'ー', 'A', 'i', 'W', '1', 'ｗ']) {
        const info = await page.evaluate((ch) => {
          const box = document.querySelector('[data-testid=char-box]');
          box.textContent = ch;
          const r = box.getBoundingClientRect();
          // 文字のレイアウト上の箱（フォントの送り幅 × 行の高さ）の中心
          const range = document.createRange();
          range.selectNodeContents(box);
          const t = range.getBoundingClientRect();
          return { x: r.left, y: r.top, w: r.width, h: r.height, lx: t.left + t.width / 2 - (r.left + r.width / 2), ly: t.top + t.height / 2 - (r.top + r.height / 2) };
        }, c);
        const pad = 40;
        const clip = { x: info.x - pad, y: info.y - pad, width: info.w + pad * 2, height: info.h + pad * 2 };
        const png = await page.screenshot({ clip });
        const ink = await page.evaluate(async (b64) => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + b64;
          await img.decode();
          const cv = document.createElement('canvas');
          cv.width = img.width;
          cv.height = img.height;
          const g = cv.getContext('2d');
          g.drawImage(img, 0, 0);
          const d = g.getImageData(0, 0, cv.width, cv.height).data;
          let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
          for (let y = 0; y < cv.height; y++)
            for (let x = 0; x < cv.width; x++) {
              const i = (y * cv.width + x) * 4;
              if (d[i] + d[i + 1] + d[i + 2] > 384) {
                x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
              }
            }
          return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: cv.width, h: cv.height };
        }, png.toString('base64'));
        centers.push({ c, dx: +(ink.cx - ink.w / 2).toFixed(1), dy: +(ink.cy - ink.h / 2).toFixed(1), lx: +info.lx.toFixed(2), ly: +info.ly.toFixed(2) });
      }
      const maxL = Math.max(...centers.map((v) => Math.max(Math.abs(v.lx), Math.abs(v.ly))));
      const maxDx = Math.max(...centers.map((v) => Math.abs(v.dx)));
      check('文字幅が異なっても文字の中心座標（レイアウト上）が一致する（±1px）', maxL <= 1, centers.map((v) => `${v.c}:(${v.lx},${v.ly})`).join(' '));
      // 実際に描画されたインクの水平中心（字形のデザイン差・フォント差があるため 5% の許容）
      check('描画された文字の水平中心がずれない（±6px / 120px）', maxDx <= 6, centers.map((v) => `${v.c}:${v.dx}`).join(' '));

      // ---- 一時停止・再開で時間がずれない ----
      await page.click('[data-testid=exit-player]');
      await setManuscript(page, 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん'.repeat(2));
      await setSeconds(page, 30);
      await page.click('[data-testid=play-button]');
      await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'playing', null, { timeout: 10000 });
      await page.waitForTimeout(1500);
      const timeText1 = await page.locator('[data-testid=time-text]').innerText();
      check('経過時間がカウントダウン終了後から計測される', timeText1.startsWith('00:01'), timeText1);
      await page.mouse.move(640, 400);
      await page.keyboard.press('Space');
      await page.waitForTimeout(100);
      const p1 = await pos(page);
      await page.waitForTimeout(1500);
      const p2 = await pos(page);
      check('一時停止中は経過時間が進まない', p1 === p2 && (await state(page)) === 'paused', `${p1} → ${p2}`);
      const tResume = Date.now();
      await page.keyboard.press('Space');
      await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'playing', null, { timeout: 10000 });
      const tPlaying = Date.now();
      await page.waitForTimeout(2000);
      const p3 = await pos(page);
      const tNow = Date.now();
      const expected = p2 + (tNow - tPlaying);
      check('再開後の再生位置がずれない（±80ms）', Math.abs(p3 - expected) < 80, `位置 ${p3.toFixed(0)}ms / 期待 ${expected.toFixed(0)}ms（再開時のカウントダウン ${(tPlaying - tResume)}ms は含まない）`);

      // ---- バックグラウンド化で自動一時停止 ----
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForTimeout(100);
      check('タブが非表示になると自動で一時停止する', (await state(page)) === 'paused');
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      });

      // ---- 数文字戻る ----
      const before = await pos(page);
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(100);
      const after = await pos(page);
      check('数文字前に戻れる', after < before, `${before} → ${after}`);
      await page.screenshot({ path: path.join(shotDir, 'pc-player.png') });

      const robots = await page.evaluate(() => document.querySelector('meta[name=robots]')?.getAttribute('content') ?? '');
      check('検索エンジンに登録させない（robots: noindex, nofollow）', robots.includes('noindex') && robots.includes('nofollow'), robots);
      check('PC: ページエラーなし', errors.length === 0, errors.join(' / '));
      await ctx.close();
    }

    // ================= スマートフォン =================
    {
      const ctx = await browser.newContext({ ...devices['iPhone 13'] });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(URL);
      await waitDict(page);
      await page.screenshot({ path: path.join(shotDir, 'phone-editor.png') });
      await page.click('[data-testid=tab-timing]');
      await page.click('[data-testid=card-0]');
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(shotDir, 'phone-timing.png') });
      await page.getByRole('button', { name: '閉じる' }).click();
      await page.click('[data-testid=tab-settings]');
      await page.screenshot({ path: path.join(shotDir, 'phone-settings.png') });

      await page.click('[data-testid=play-button]');
      await page.waitForSelector('[data-testid=player]');
      await page.tap('[data-testid=player]');
      await page.click('[data-testid=adjust-toggle]');
      const box1 = await page.locator('[data-testid=char-box]').boundingBox();
      // 指でドラッグ（Pointer Events）
      const cdp = await ctx.newCDPSession(page);
      const sx = 195, sy = 400;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy }] });
      for (let i = 1; i <= 10; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: sx - i * 4, y: sy - i * 6 }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(300);
      const box2 = await page.locator('[data-testid=char-box]').boundingBox();
      const moved = { dx: +(box2.x - box1.x).toFixed(1), dy: +(box2.y - box1.y).toFixed(1) };
      check('スマートフォンでドラッグして表示位置を変更できる', Math.abs(moved.dx + 40) < 3 && Math.abs(moved.dy + 60) < 3, JSON.stringify(moved));
      await page.screenshot({ path: path.join(shotDir, 'phone-adjust.png') });
      // 画面の上端を越えてドラッグしても文字枠は画面内に留まる
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 500 }] });
      for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195, y: 500 - i * 60 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(200);
      const boxTop = await page.locator('[data-testid=char-box]').boundingBox();
      check('ドラッグで画面外へはみ出さない', boxTop.y >= -0.5, JSON.stringify(boxTop));
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 100 }] });
      for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195 - i * 4, y: 100 + i * 6 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(300);
      const box2b = await page.locator('[data-testid=char-box]').boundingBox();
      box2.x = box2b.x;
      box2.y = box2b.y;
      const scrollY = await page.evaluate(() => window.scrollY);
      check('再生画面でページがスクロールしない', scrollY === 0);
      await page.click('[data-testid=adjust-toggle]');
      await page.click('[data-testid=exit-player]');
      await page.waitForTimeout(600);
      await page.reload();
      await waitDict(page);
      await page.click('[data-testid=play-button]');
      await page.waitForSelector('[data-testid=player]');
      const box3 = await page.locator('[data-testid=char-box]').boundingBox();
      check('変更した表示位置が保存・復元される', Math.abs(box3.x - box2.x) < 1 && Math.abs(box3.y - box2.y) < 1, `${box3.x},${box3.y}`);
      await page.waitForTimeout(4200);
      await page.screenshot({ path: path.join(shotDir, 'phone-player.png') });

      // 横画面
      await page.setViewportSize({ width: 844, height: 390 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(shotDir, 'phone-landscape.png') });
      const box4 = await page.locator('[data-testid=char-box]').boundingBox();
      check('横画面でも文字枠が画面内に収まる', box4.x >= 0 && box4.y >= 0 && box4.x + box4.width <= 844 && box4.y + box4.height <= 390, JSON.stringify(box4));
      check('スマートフォン: ページエラーなし', errors.length === 0, errors.join(' / '));
      await ctx.close();
    }

    // ================= PWA / オフライン =================
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await page.goto(URL);
      await page.waitForFunction(() => navigator.serviceWorker?.controller || navigator.serviceWorker?.ready, null, { timeout: 30000 });
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
      // 辞書の事前キャッシュ完了を待つ
      await page.waitForFunction(async () => {
        const keys = await caches.keys();
        for (const k of keys) {
          const c = await caches.open(k);
          const reqs = await c.keys();
          if (reqs.filter((r) => r.url.includes('/dict/')).length >= 12) return true;
        }
        return false;
      }, null, { timeout: 60000, polling: 500 });
      const manifest = await page.evaluate(() => document.querySelector('link[rel=manifest]')?.getAttribute('href'));
      check('PWA マニフェストが登録されている', !!manifest, manifest);
      if (fs.existsSync(path.join(__dirname, '..', 'dist', 'teleprompter.html'))) {
        // Web 公開版から単体 HTML 版を開けること（Service Worker に横取りされないこと）
        const link = await page.locator('a[download="teleprompter.html"]').count();
        const p2 = await ctx.newPage();
        await p2.goto(URL + 'teleprompter.html');
        await waitDict(p2);
        const foot = await p2.locator('[data-testid=footer]').innerText();
        check('公開版から単体HTML版（teleprompter.html）を配信できる', link === 1 && foot.includes('単体HTML版'), foot.split('\n').pop());
        await p2.close();
      }
      await ctx.setOffline(true);
      await page.reload();
      await waitDict(page);
      check('オフラインでも起動し、形態素解析辞書を利用できる', true);
      await ctx.close();
    }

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
