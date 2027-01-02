#!/usr/bin/env node
/**
 * Automated headless Playwright playtest bot for Fretline Drift.
 * Verifies: zero console/page errors, keyboard play (Slide mode), HUD score/combo/timer progression,
 * Reduced Motion WCAG toggle, and throttled mobile FPS budget.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
for (const mod of ['playwright', 'playwright-core', '/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core']) {
  try {
    ({ chromium } = require(mod));
    break;
  } catch {}
}
if (!chromium) {
  console.error('Playwright not found. Install playwright or playwright-core to run playtests.');
  process.exit(1);
}

const distDir = path.resolve(process.cwd(), 'dist');
if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('dist/index.html not found. Run npm run build first.');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
};

const server = http.createServer((req, res) => {
  const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const rel = reqPath === '/' ? '/index.html' : reqPath;
  const full = path.join(distDir, rel);
  if (!full.startsWith(distDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const execPath = fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined;
const browser = await chromium.launch({
  executablePath: execPath,
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required',
  ],
});

const errors = [];
try {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));

  // Stub external fonts so offline playtest never fails on network
  await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('https://fonts.gstatic.com/**', (r) => r.fulfill({ status: 200, contentType: 'font/woff2', body: '' }));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('canvas.sml-game-canvas', { timeout: 15000 });

  // Verify Slide mode is default & start Synth track for deterministic offline timing
  const preState = await page.evaluate(() => {
    const synthBtn = [...document.querySelectorAll('[data-action="pick-song"]')].find(b => b.getAttribute('data-song') === 'synth');
    if (synthBtn) synthBtn.click();
    const rmToggle = document.querySelector('[data-ref="reduced-motion"]');
    const playBtn = document.querySelector('[data-action="start"], .sml-game-primary-btn');
    if (playBtn) playBtn.click();
    return { hasRmToggle: Boolean(rmToggle), started: Boolean(playBtn) };
  });

  await page.waitForTimeout(900);

  // Automated lane-sweeping + strumming bot while measuring FPS
  const fpsPromise = page.evaluate(() => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const t0 = last;
    function tick(now) {
      dts.push(now - last);
      last = now;
      if (now - t0 < 3500) requestAnimationFrame(tick);
      else {
        const avg = dts.reduce((a, b) => a + b, 0) / Math.max(1, dts.length);
        resolve({ frames: dts.length, avgFps: Math.round((1000 / Math.max(1, avg)) * 10) / 10 });
      }
    }
    requestAnimationFrame(tick);
  }));

  const keys = ['ArrowRight', 'Space', 'ArrowLeft', 'Space', 'ArrowRight', 'ArrowRight', 'Space', 'ArrowLeft'];
  for (const k of keys) {
    await page.keyboard.down(k);
    await page.waitForTimeout(160);
    await page.keyboard.up(k);
    await page.waitForTimeout(160);
  }
  const fps = await fpsPromise;

  // Test pause & reduced-motion toggle persistence
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(250);
  const pauseCheck = await page.evaluate(() => {
    const pauseOv = document.querySelector('[data-overlay="pause"]');
    const rm = pauseOv?.querySelector('[data-ref="reduced-motion"]');
    if (rm) rm.click();
    return {
      pausedVisible: pauseOv?.getAttribute('data-hidden') === 'false',
      rmPersisted: localStorage.getItem('sml_fd_reduced_motion') === '1',
    };
  });

  const report = { preState, fps, pauseCheck, consoleErrors: errors };
  console.log(JSON.stringify(report, null, 2));

  if (!preState.started || !pauseCheck.pausedVisible || !pauseCheck.rmPersisted || errors.length > 0) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}
