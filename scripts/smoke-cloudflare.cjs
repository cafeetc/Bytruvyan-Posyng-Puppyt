const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

async function main() {
  const url = process.env.POSE_URL || 'http://127.0.0.1:4174';
  const browser = await chromium.launch({ headless: true, ...(process.env.USE_CHROME_CHANNEL ? { channel: 'chrome' } : {}) });
  const result = { url, devices: [], assets: [] };
  try {
    for (const mobile of [false, true]) {
      const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile });
      const page = await context.newPage(), errors = [], failed = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('requestfailed', r => failed.push(r.url()));
      const requests = [];
      page.on('request', r => requests.push(r.url()));
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.locator('[data-world-canvas]').waitFor();
      assert.equal(await page.locator('[data-model-view]').getAttribute('data-model-view'), 'fk');
      assert.equal(requests.filter(u => u.includes('/assets/textures/')).length, 0, 'Legacy textures should be deferred');
      const before = await page.evaluate(() => JSON.parse(window.render_game_to_text()).joints);
      const rect = await page.locator('[data-joint-dot="fingerTipR"]').boundingBox();
      assert.ok(rect);
      await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await page.mouse.down();
      await page.mouse.move(rect.x + rect.width / 2 - 70, rect.y + rect.height / 2 - 65, { steps: 8 });
      const during = await page.evaluate(() => JSON.parse(window.render_game_to_text()).joints);
      assert.notDeepEqual(during, before, 'Puppet must respond to dragging');
      await page.mouse.up();
      await page.locator('[data-is-posing="false"]').waitFor();
      await page.getByRole('button', { name: 'Legacy', exact: true }).click();
      await page.waitForLoadState('networkidle');
      assert.ok(requests.some(u => u.includes('/assets/textures/')), 'Legacy textures must load on demand');
      await page.getByRole('button', { name: 'FK', exact: true }).click();
      assert.deepEqual(errors, []); assert.deepEqual(failed, []);
      if (process.env.SMOKE_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.SMOKE_SCREENSHOT_DIR, mobile ? 'mobile.png' : 'desktop.png'), fullPage: true });
      result.devices.push({ mobile, drag: 'passed', modelSwitch: 'passed', deferredTextures: 'passed', errors, failed });
      await context.close();
    }
    const root = path.resolve(__dirname, '../dist');
    async function check(directory) {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) { await check(file); continue; }
        if (['_headers', '_redirects', '.DS_Store'].includes(entry.name)) continue;
        const asset = '/' + path.relative(root, file).split(path.sep).join('/');
        const response = await fetch(url + asset);
        assert.equal(response.status, 200, asset);
        const bytes = Buffer.from(await response.arrayBuffer());
        assert.ok(bytes.equals(fs.readFileSync(file)), asset + ' differs from build');
        const cache = response.headers.get('cache-control');
        if (url.startsWith('https:') && /^\/assets\/[^/]+\.(js|css|ttf|otf)$/.test(asset)) assert.ok(cache.includes('immutable'), asset);
        result.assets.push({ path: asset, status: response.status, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), cache });
      }
    }
    await check(root);
    console.log(JSON.stringify(result, null, 2));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
