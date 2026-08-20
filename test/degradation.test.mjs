/**
 * Browser independence.
 *
 * Everything Chromium-only must be an enhancement, never a requirement. This
 * strips those APIs out and runs a real round anyway, so the app cannot quietly
 * grow a dependency on Chrome. Install guidance in particular must not rely on
 * `beforeinstallprompt`, which no other engine fires.
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WAVDIR = fileURLToPath(new URL('./wav', import.meta.url));
function findChrome() {
  const cache = path.join(process.env.HOME, '.cache', 'ms-playwright');
  const dirs = fs.existsSync(cache)
    ? fs.readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort() : [];
  for (const d of dirs.reverse()) {
    for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      const p = path.join(cache, d, sub);
      if (fs.existsSync(p)) return p;
    }
  }
  throw new Error('No Chromium found. Set CHROME=/path/to/chrome');
}
const CHROME = process.env.CHROME || findChrome();
const APP_URL = (process.env.BASE_URL || 'http://localhost:8931').replace(/\/$/, '') + '/index.html';

const UAS = {
  'Firefox Android': 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0',
  'Samsung Internet': 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
  'Edge Android': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 EdgA/126.0.0.0',
  'Safari iOS': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
};

let fails = 0;
const yes = (label, cond, detail = '') => {
  if (!cond) { console.log(`FAIL  ${label}${detail ? '\n      ' + detail : ''}`); fails++; }
  else console.log(`PASS  ${label}`);
};

/** Remove the APIs that only Chromium provides. */
const strip = () => {
  try { delete Navigator.prototype.wakeLock; } catch { /* ignore */ }
  try { delete Navigator.prototype.permissions; } catch { /* ignore */ }
  try { delete Window.prototype.onbeforeinstallprompt; } catch { /* ignore */ }
  try { delete window.onbeforeinstallprompt; } catch { /* ignore */ }
};

async function runWith({ ua, stripApis }) {
  const browser = await chromium.launch({ executablePath: CHROME, args: [
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${WAVDIR}/G2.wav`,
    '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({
    viewport: { width: 412, height: 915 }, userAgent: ua, isMobile: true, hasTouch: true,
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  if (stripApis) await page.addInitScript(strip);
  await page.addInitScript(() => localStorage.setItem('echoic.settings.v1', JSON.stringify({
    preset: 'custom', lowMidi: 43, highMidi: 43, exactOctave: true, toleranceCents: 50, a4: 440,
    flats: true, timbre: 'warm', volume: 0.2, toneSeconds: 0.4, autoReplaySeconds: 0,
    showTargetName: true, showLiveNote: true, successSound: false, mainsHz: 50,
    sensitivity: 4, stableFrames: 5, diagnostics: true })));
  await page.goto(APP_URL, { waitUntil: 'load' });

  const present = await page.evaluate(() => ({
    wakeLock: 'wakeLock' in navigator,
    permissions: !!(navigator.permissions && navigator.permissions.query),
    installEvent: 'onbeforeinstallprompt' in window,
  }));
  const steps = await page.$$eval('#install-steps li', (ns) => ns.map((n) => n.textContent));

  await page.click('#btn-start');
  await page.waitForSelector('#trainer:not([hidden])', { timeout: 15000 });
  let rounds = 0;
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    rounds = Number(await page.textContent('#stat-rounds'));
    if (rounds >= 1) break;
    await page.waitForTimeout(200);
  }
  const diagBrowser = await page.textContent('#diag-browser');
  await browser.close();
  return { present, steps, rounds, errors, diagBrowser };
}

console.log('=== every optional API removed ===');
{
  const r = await runWith({ ua: UAS['Firefox Android'], stripApis: true });
  yes('wakeLock really is gone', r.present.wakeLock === false);
  yes('permissions API really is gone', r.present.permissions === false);
  yes('beforeinstallprompt really is gone', r.present.installEvent === false);
  yes('install guidance is still shown', r.steps.length >= 2, JSON.stringify(r.steps));
  yes('a full round still completes', r.rounds >= 1, `rounds=${r.rounds}`);
  yes('diagnostics name what is missing', /no /.test(r.diagBrowser), r.diagBrowser);
  yes('no page errors', r.errors.length === 0, r.errors.join('\n'));
  console.log(`      ${r.diagBrowser}`);
  r.steps.forEach((s, i) => console.log(`      ${i + 1}. ${s}`));
}

console.log('\n=== install guidance per browser, with no install event ===');
for (const [name, ua] of Object.entries(UAS)) {
  const r = await runWith({ ua, stripApis: true });
  const joined = r.steps.join(' ');
  yes(`${name}: gets steps and completes a round`,
      r.steps.length >= 1 && r.rounds >= 1, `steps=${r.steps.length} rounds=${r.rounds}`);
  yes(`${name}: guidance is not Chrome-specific boilerplate`,
      !/Install app/.test(joined) || name.includes('Edge') === false, joined.slice(0, 90));
  console.log(`      ${name}: ${r.steps[0]}`);
}

console.log(fails ? `\n${fails} degradation check(s) FAILED` : '\nall degradation checks passed');
process.exit(fails ? 1 : 0);
