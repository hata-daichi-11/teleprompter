/*
 * 最大 2・3 文字表示（表示グループ）の動作確認。スマートフォン相当の画面とタッチ操作で確認する。
 *   npm run build:pages && npm run e2e:groups                    … Chromium
 *   BROWSER=webkit npm run e2e:groups                            … WebKit（iPhone Safari 相当）
 *   BASE_URL=https://<ユーザー名>.github.io/teleprompter/ ...      … 公開版を確認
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
const BROWSER = process.env.BROWSER || 'chromium';
const browserType = playwright[BROWSER];
const { devices } = playwright;
const DIST = path.join(__dirname, '..', 'dist');
const shotDir = path.join(__dirname, 'screenshots');
fs.mkdirSync(shotDir, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

function serve(port) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.gz': 'application/gzip' };
  return new Promise((res) => {
    const s = http.createServer((q, r) => {
      let u = decodeURIComponent(q.url.split('?')[0]);
      if (!u.startsWith('/teleprompter/')) { r.writeHead(404); return r.end(); }
      u = u.slice('/teleprompter'.length);
      if (u.endsWith('/')) u += 'index.html';
      fs.readFile(path.join(DIST, u), (e, d) => {
        if (e) { r.writeHead(404); return r.end(); }
        r.writeHead(200, { 'Content-Type': types[path.extname(u)] || 'application/octet-stream' });
        r.end(d);
      });
    }).listen(port, () => res(s));
  });
}

const EXAMPLE = '私は現在、博士課程で有機合成と酵素反応を組み合わせた天然物の合成研究に取り組んでいます。\n研究では、LC-MSを用いた反応解析を担当しました。';
const EXPECTED_FIRST = ['私は', '現在', '博士', '課程で', '有機', '合成と', '酵素', '反応を', '組み', '合わせ', 'た', '天然物', 'の', '合成', '研究に', '取り', '組んで', 'います'];

/** グループを、ヘッダーのすぐ下（画面下部のパネルに隠れない位置）までスクロールしてからタップする */
async function tapChip(page, sel) {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const hb = document.querySelector('header').getBoundingClientRect().bottom;
    window.scrollBy(0, el.getBoundingClientRect().top - hb - 8);
  }, sel);
  await page.tap(sel);
}

async function main() {
  let server;
  let URL = process.env.BASE_URL;
  if (!URL) {
    server = await serve(4420);
    URL = 'http://localhost:4420/teleprompter/';
  }
  const browser = await browserType.launch();
  console.log(`${BROWSER} ${browser.version()} で確認: ${URL}\n`);

  for (const devName of ['iPhone 13', 'iPhone SE']) {
    const dev = devices[devName];
    const ctx = await browser.newContext({ ...dev, hasTouch: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(URL);
    await page.waitForSelector('[data-testid=tab-settings]', { timeout: 20000 });
    await page.waitForFunction(() => /形態素解析/.test(document.querySelector('[data-testid=dict-status]')?.textContent || ''), null, { timeout: 90000 });
    const tag = `[${devName}]`;

    // 原稿と目標時間
    await page.tap('[data-testid=tab-text]');
    await page.fill('[data-testid=manuscript]', EXAMPLE);
    await page.getByLabel('目標時間（秒）').fill('20');
    await page.getByLabel('目標時間（分）').fill('0');
    await page.waitForTimeout(900);
    const total1 = await page.locator('[data-testid=stat-total]').innerText();
    const pause1 = await page.locator('text=停止合計').locator('..').innerText();

    // 設定で最大 3 文字表示を選ぶ（タッチ）
    await page.tap('[data-testid=tab-settings]');
    await page.locator('[data-testid=maxchars-3]').scrollIntoViewIfNeeded();
    await page.tap('[data-testid=maxchars-3]');
    await page.waitForTimeout(300);
    const prev = await page.locator('[data-testid=preview-char]').innerText();
    check(`${tag} 設定で最大3文字表示を選ぶとプレビューに反映される`, (await page.locator('[data-testid=maxchars-3]').getAttribute('aria-pressed')) === 'true' && [...prev].length >= 2 && [...prev].length <= 3, `プレビュー「${prev}」`);
    const total3 = await page.locator('[data-testid=stat-total]').innerText();
    const pause3 = await page.locator('text=停止合計').locator('..').innerText();
    check(`${tag} 表示モードを変えても目標時間・停止時間は変わらない`, total1 === total3 && total3 === '00:20.0' && pause1 === pause3, `${total1} → ${total3}`);

    // タイミングタブの表示グループ
    await page.tap('[data-testid=tab-timing]');
    await page.waitForSelector('[data-testid=group-list]');
    let chips = await page.locator('[data-testid=group-list] [data-text]').evaluateAll((els) => els.map((e) => e.getAttribute('data-text')));
    check(`${tag} 自動分割が自然なまとまりになる（例文）`, JSON.stringify(chips.slice(0, EXPECTED_FIRST.length)) === JSON.stringify(EXPECTED_FIRST), chips.slice(0, 20).join(' | '));
    check(`${tag} 最大3文字を超えるグループがない`, chips.every((t) => [...t].length >= 1 && [...t].length <= 3), `${chips.length} グループ`);
    check(`${tag} 全文字が順番どおり・欠落なし`, chips.join('') === EXAMPLE.replace(/[、。\n\-]/g, ''), chips.join('').length + ' 文字');
    await page.screenshot({ path: path.join(shotDir, `groups-${BROWSER}-${devName.replace(' ', '')}-list.png`) });

    // 手動で分割：「天然物」を「天」｜「然物」に
    const tenId = await page.locator('[data-testid=group-list] [data-text="天然物"]').getAttribute('data-testid');
    const tenHead = Number(tenId.replace('group-', ''));
    await tapChip(page, `[data-testid=${tenId}]`);
    await page.tap(`[data-testid=split-after-${tenHead}]`);
    await page.waitForTimeout(300);
    chips = await page.locator('[data-testid=group-list] [data-text]').evaluateAll((els) => els.map((e) => e.getAttribute('data-text')));
    const iTen = chips.indexOf('天');
    // 分割は周りのグループに波及しない（「天｜然物｜の」）
    check(`${tag} グループ内の任意の位置で分割できる（前後のグループは変わらない）`, iTen >= 0 && chips[iTen + 1] === '然物' && chips[iTen + 2] === 'の' && chips[iTen - 1] === 'た', chips.slice(iTen - 1, iTen + 3).join(' | '));
    const totalSplit = await page.locator('[data-testid=stat-total]').innerText();
    // 結合：分割後も「天」が選択されたままなので、そのまま次と結合
    await page.tap('[data-testid=join-next]');
    await page.waitForTimeout(300);
    chips = await page.locator('[data-testid=group-list] [data-text]').evaluateAll((els) => els.map((e) => e.getAttribute('data-text')));
    check(`${tag} 隣接するグループを結合できる`, chips.includes('天然物'), chips.slice(10, 14).join(' | '));
    // 上限を超える結合はできない
    const joinNextDisabled = await page.locator('[data-testid=join-next]').isDisabled();
    check(`${tag} 結合後に最大文字数を超える場合は結合できない`, joinNextDisabled);
    // グループ単位で表示時間を変更
    await page.getByLabel('グループの表示時間').fill('1500');
    await page.tap('[data-testid=group-apply-duration]');
    await page.waitForTimeout(300);
    const dur = await page.locator(`[data-testid=group-${tenHead}]`).innerText();
    const totalAfter = await page.locator('[data-testid=stat-total]').innerText();
    check(`${tag} グループ単位で表示時間を変更でき、目標時間は維持される`, /1500ms/.test(dur) && totalAfter === '00:20.0' && totalSplit === '00:20.0', dur.replace(/\n/g, ' '));
    // 自動に戻す
    await page.tap('[data-testid=group-reset-breaks]');
    await page.getByRole('button', { name: '表示時間を自動に戻す' }).tap();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: '閉じる' }).tap();
    chips = await page.locator('[data-testid=group-list] [data-text]').evaluateAll((els) => els.map((e) => e.getAttribute('data-text')));
    check(`${tag} 自動分割・自動の表示時間に戻せる`, JSON.stringify(chips.slice(0, EXPECTED_FIRST.length)) === JSON.stringify(EXPECTED_FIRST) && (await page.locator(`[data-testid=group-${tenHead}]`).getAttribute('class')).includes('border-neutral'));
    // 複数グループを一括編集・結合：「天然物」の次の「の」と「合成」を選んで結合
    const ids = await page.locator('[data-testid=group-list] [data-text]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-testid'), e.getAttribute('data-text')]));
    const k = ids.findIndex(([, t]) => t === '天然物');
    await page.locator('text=複数選択').scrollIntoViewIfNeeded();
    await page.tap('text=複数選択');
    await tapChip(page, `[data-testid=${ids[k + 1][0]}]`);
    await tapChip(page, `[data-testid=${ids[k + 2][0]}]`);
    await page.tap('[data-testid=groups-merge]');
    await page.waitForTimeout(300);
    chips = await page.locator('[data-testid=group-list] [data-text]').evaluateAll((els) => els.map((e) => e.getAttribute('data-text')));
    check(`${tag} 複数のグループを選択して一括で結合できる`, chips.includes(ids[k + 1][1] + ids[k + 2][1]), chips.slice(k - 1, k + 3).join(' | '));
    await page.getByRole('button', { name: '閉じる' }).tap();
    page.once('dialog', (d) => void d.accept());
    await page.locator('[data-testid=groups-reset-all]').scrollIntoViewIfNeeded();
    await page.tap('[data-testid=groups-reset-all]');
    await page.waitForTimeout(300);
    chips = await page.locator('[data-testid=group-list] [data-text]').evaluateAll((els) => els.map((e) => e.getAttribute('data-text')));
    check(`${tag} すべての区切りを自動に戻せる`, JSON.stringify(chips.slice(0, EXPECTED_FIRST.length)) === JSON.stringify(EXPECTED_FIRST));
    await page.tap('text=複数選択');

    // 再生：グループ全体を同時に、同じ中心に表示
    await page.tap('[data-testid=play-button]');
    await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'playing', null, { timeout: 8000 });
    await page.evaluate(() => {
      const box = document.querySelector('[data-testid=char-box]');
      window.__g = [];
      window.__rects = new Set();
      new MutationObserver(() => {
        const r = box.getBoundingClientRect();
        window.__rects.add([r.left, r.top, r.width, r.height].map((v) => v.toFixed(2)).join());
        const rg = document.createRange();
        rg.selectNodeContents(box);
        const t = rg.getBoundingClientRect();
        window.__g.push({ text: box.textContent, cx: t.left + t.width / 2 - (r.left + r.width / 2), cy: t.top + t.height / 2 - (r.top + r.height / 2), right: r.right, left: r.left, top: r.top, bottom: r.bottom });
      }).observe(box, { childList: true, characterData: true, subtree: true });
    });
    await page.waitForTimeout(5000);
    await page.screenshot({ path: path.join(shotDir, `groups-${BROWSER}-${devName.replace(' ', '')}-player.png`) });
    const g = await page.evaluate(() => ({ list: window.__g.filter((x) => x.text), rects: [...window.__rects] }));
    const texts = g.list.map((x) => x.text);
    check(`${tag} 再生中もグループは最大3文字・句読点を含まない`, texts.length >= 6 && texts.every((t) => [...t].length <= 3 && !/[、。]/.test(t)), texts.join(' | '));
    check(`${tag} 1〜3文字のグループでも中心座標が固定される（±1px）`, g.rects.length === 1 && g.list.every((x) => Math.abs(x.cx) <= 1 && Math.abs(x.cy) <= 1), `枠 ${g.rects.join(' / ')}`);
    const vw = dev.viewport.width;
    check(`${tag} 文字が画面からはみ出さない`, g.list.every((x) => x.left >= 0 && x.right <= vw + 0.5 && x.top >= 0), `画面幅 ${vw}px`);
    await page.tap('[data-testid=player]');
    await page.waitForTimeout(400);
    await page.tap('[data-testid=exit-player]');

    // 最大 2 文字表示
    await page.tap('[data-testid=tab-settings]');
    await page.locator('[data-testid=maxchars-2]').scrollIntoViewIfNeeded();
    await page.tap('[data-testid=maxchars-2]');
    await page.tap('[data-testid=tab-timing]');
    await page.waitForSelector('[data-testid=group-list]');
    const chips2 = await page.locator('[data-testid=group-list] [data-text]').evaluateAll((els) => els.map((e) => e.getAttribute('data-text')));
    check(`${tag} 最大2文字表示：2文字以下で自然なまとまり`, chips2.every((t) => [...t].length <= 2) && ['私は', '現在', '博士', '課程', '有機', '合成', '研究'].every((w) => chips2.includes(w)) && chips2.join('') === chips.join('') && (await page.locator('[data-testid=stat-total]').innerText()) === '00:20.0', chips2.slice(0, 14).join(' | '));

    // 1 文字表示に戻す
    await page.tap('[data-testid=tab-settings]');
    await page.locator('[data-testid=maxchars-1]').scrollIntoViewIfNeeded();
    await page.tap('[data-testid=maxchars-1]');
    await page.tap('[data-testid=play-button]');
    await page.waitForFunction(() => document.querySelector('[data-testid=player]')?.dataset.state === 'playing', null, { timeout: 8000 });
    await page.evaluate(() => {
      const box = document.querySelector('[data-testid=char-box]');
      window.__c = [];
      new MutationObserver(() => window.__c.push(box.textContent)).observe(box, { childList: true, characterData: true, subtree: true });
    });
    await page.waitForTimeout(2500);
    const singles = await page.evaluate(() => window.__c.filter(Boolean));
    check(`${tag} 1文字表示モードは従来どおり1文字ずつ`, singles.length >= 5 && singles.every((t) => [...t].length === 1), singles.join(''));
    check(`${tag} ページエラーなし`, errors.length === 0, errors.join(' / '));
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
