// Run against the local studio with Playwright Core installed in the test environment.
// POSE_PLAYWRIGHT can point at an external installation to keep the app dependency-free.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.POSE_PLAYWRIGHT || 'playwright-core');

async function main() {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.USE_CHROME_CHANNEL ? { channel: 'chrome' } : {}),
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(process.env.POSE_URL || 'http://localhost:3000');
    const stage = page.locator('[data-stage-viewport]');
    await stage.waitFor();
    const idle = () => page.locator('[data-is-posing="false"]').waitFor();
    const beam = page.locator('[data-finger-laser-beam]');
    const orb = page.locator('[data-sense-orb]');
    async function grab(id) {
      const rect = await page.locator('[data-joint-dot="' + id + '"]').boundingBox();
      assert.ok(rect, id);
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      return { x, y };
    }
    for (const side of ['R', 'L']) {
      await grab('fingerTip' + side);
      assert.equal(await beam.count(), 0);
      await page.mouse.move(side === 'R' ? 120 : 1320, 220, { steps: 8 });
      await beam.waitFor({ state: 'attached' });
      await page.mouse.move(720, 5);
      await idle(); // Release at the stage edge even with pointer capture.
      assert.equal(await beam.count(), 0);
      await page.mouse.up();
    }
    for (const release of ['pointerup', 'pointercancel', 'blur', 'held']) {
      const { x, y } = await grab('lip');
      await page.mouse.move(x + 65, y + 55, { steps: 6 });
      if (release === 'held') await page.keyboard.down('Control');
      if (release === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      if (release === 'pointercancel') {
        await page.locator('[data-world-canvas]').dispatchEvent('pointercancel', { pointerId: 1 });
      }
      await page.mouse.up();
      if (release === 'held') {
        await page.keyboard.up('Control');
        assert.equal(await orb.count(), 0);
        await page.mouse.click(120, 280);
      }
      if (release === 'pointerup' || release === 'held') {
        await orb.waitFor({ state: 'attached', timeout: 1200 });
        await orb.waitFor({ state: 'detached' });
      } else assert.equal(await orb.count(), 0);
      await idle();
    }
    for (const id of ['thumbTipR', 'thumbTipL', 'lumbar', 'pelvis', 'hipR', 'forearmL', 'footR', 'toeL']) {
      const { x, y } = await grab(id);
      await page.mouse.move(x + 38, y - 45, { steps: 5 });
      await page.mouse.up();
      await idle();
    }
    for (const id of ['button-toggle-floor-snap', 'button-toggle-limits', 'button-toggle-spines']) {
      const button = page.getByTestId(id);
      const value = await button.getAttribute('aria-pressed');
      await button.click();
      assert.notEqual(await button.getAttribute('aria-pressed'), value);
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'), value);
    }
    await page.reload();
    await idle();
    assert.deepEqual(errors, []);
    console.log('Stage gestures, circle gate, capture exit, orb release/cancel/hold, toggles and reload passed.');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
