// public/favicon.svg から PWA 用の PNG アイコンを生成する（Playwright を使用）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
(async () => {
  const pub = path.join(__dirname, '..', 'public');
  const svg = fs.readFileSync(path.join(pub, 'favicon.svg'), 'utf8');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [name, size, pad] of [['pwa-192.png', 192, 0], ['pwa-512.png', 512, 0], ['apple-touch-icon.png', 180, 0]]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:#000">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    await page.screenshot({ path: path.join(pub, name), omitBackground: false });
  }
  await browser.close();
  console.log('icons generated');
})();
