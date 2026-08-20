/**
 * The microphone failure paths, in a real browser.
 *
 * A real Android device produced two of these: no permission dialog at all, and
 * advice pointing at an address bar that an installed app does not have. Both
 * are reproduced here -- denial via Chrome's own permission machinery, and
 * standalone mode via CDP media emulation.
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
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
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

let fails = 0;
const yes = (label, cond, detail = '') => {
  if (!cond) { console.log(`FAIL  ${label}${detail ? '\n      ' + detail : ''}`); fails++; }
  else console.log(`PASS  ${label}`);
};

function baseArgs(allowMic) {
  const args = ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream',
                `--use-file-for-fake-audio-capture=${WAVDIR}/G2.wav`];
  if (allowMic) args.push('--use-fake-ui-for-media-stream');
  return args;
}

async function open({ allowMic, init = null }) {
  const browser = await chromium.launch({ executablePath: CHROME, args: baseArgs(allowMic) });
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 }, userAgent: ANDROID_UA, isMobile: true, hasTouch: true,
  });
  if (!allowMic) await context.clearPermissions();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  if (init) await page.addInitScript(init);
  await page.goto(APP_URL, { waitUntil: 'load' });
  return { browser, page, errors, close: () => browser.close() };
}

/**
 * A genuinely standalone window. CCD media emulation of `display-mode` is not
 * honoured by this Chromium, and a stubbed matchMedia would only test our own
 * stub -- so this launches a real --app= window, which reports
 * `display-mode: standalone` exactly as an installed PWA does.
 */
async function openStandalone({ allowMic, init = null }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echoic-prof-'));
  const context = await chromium.launchPersistentContext(dir, {
    executablePath: CHROME,
    args: [...baseArgs(allowMic), `--app=${APP_URL}`],
    viewport: { width: 412, height: 915 }, userAgent: ANDROID_UA,
  });
  if (!allowMic) await context.clearPermissions();
  if (init) await context.addInitScript(init);
  await new Promise((r) => setTimeout(r, 800));
  const page = context.pages()[0] || (await context.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(APP_URL, { waitUntil: 'load' });
  return {
    page, errors,
    close: async () => {
      await context.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

console.log('=== microphone denied, running in a browser tab ===');
{
  const { page, errors, close } = await open({ allowMic: false });
  await page.click('#btn-start');
  await page.waitForSelector('#start-error:not([hidden])', { timeout: 15000 });
  const title = await page.textContent('#start-error-title');
  const steps = await page.$$eval('#start-error-steps li', (ns) => ns.map((n) => n.textContent));
  yes('the error box is shown', !!title, title);
  yes('at least two routes are offered', steps.length >= 2, JSON.stringify(steps));
  yes('a Try again button is present', await page.isVisible('#btn-retry'));
  yes('trainer stays hidden', await page.getAttribute('#trainer', 'hidden') !== null);
  yes('reports the live permission state',
      steps.some((s) => /permission as/.test(s)), JSON.stringify(steps));
  yes('no page errors', errors.length === 0, errors.join('\n'));
  console.log(`      title: ${title}`);
  steps.forEach((s, i) => console.log(`      ${i + 1}. ${s}`));
  await close();
}

console.log('\n=== microphone denied, running as an INSTALLED app ===');
{
  const { page, errors, close } = await openStandalone({ allowMic: false });
  await page.click('#btn-start');
  await page.waitForSelector('#start-error:not([hidden])', { timeout: 15000 });
  const steps = await page.$$eval('#start-error-steps li', (ns) => ns.map((n) => n.textContent));
  yes('standalone was detected', await page.evaluate(
    () => window.matchMedia('(display-mode: standalone)').matches));
  yes('FIRST step does not mention the address bar',
      !/address bar/i.test(steps[0]), steps[0]);
  yes('FIRST step points at system settings',
      /Settings/i.test(steps[0]), steps[0]);
  yes('no page errors', errors.length === 0, errors.join('\n'));
  steps.forEach((s, i) => console.log(`      ${i + 1}. ${s}`));
  await close();
}

console.log('\n=== constraint ladder: device refuses the strict request twice ===');
{
  const init = () => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.__gum = [];
    let n = 0;
    navigator.mediaDevices.getUserMedia = async (c) => {
      window.__gum.push(JSON.stringify(c.audio));
      if (++n <= 2) { const e = new Error('no'); e.name = 'OverconstrainedError'; throw e; }
      return real(c);
    };
  };
  const { page, errors, close } = await open({ allowMic: true, init });
  await page.addInitScript(() => localStorage.setItem('echoic.settings.v1', JSON.stringify({
    preset: 'custom', lowMidi: 43, highMidi: 43, exactOctave: true, toleranceCents: 50, a4: 440,
    flats: true, timbre: 'warm', volume: 0.2, toneSeconds: 0.4, autoReplaySeconds: 0,
    showTargetName: true, showLiveNote: true, successSound: false, mainsHz: 50,
    sensitivity: 4, stableFrames: 5, diagnostics: true })));
  await page.reload({ waitUntil: 'load' });
  await page.click('#btn-start');
  await page.waitForSelector('#trainer:not([hidden])', { timeout: 15000 });
  const gum = await page.evaluate(() => window.__gum);
  yes('it stepped down through all three requests', gum.length === 3, JSON.stringify(gum, null, 1));
  yes('the first request asks for raw audio', /echoCancellation":false/.test(gum[0]), gum[0]);
  yes('the last request is a bare audio:true', gum[2] === 'true', gum[2]);
  yes('diagnostics admit the fallback',
      /fallback/.test(await page.textContent('#diag-mic')), await page.textContent('#diag-mic'));
  let rounds = 0;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    rounds = Number(await page.textContent('#stat-rounds'));
    if (rounds >= 1) break;
    await page.waitForTimeout(200);
  }
  yes('it still detects and advances on relaxed constraints', rounds >= 1, `rounds=${rounds}`);
  yes('no page errors', errors.length === 0, errors.join('\n'));
  await close();
}

console.log('\n=== a denial is never retried (no double prompt) ===');
{
  const init = () => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.__gum = [];
    navigator.mediaDevices.getUserMedia = async (c) => {
      window.__gum.push(JSON.stringify(c.audio));
      const e = new Error('denied'); e.name = 'NotAllowedError'; throw e;
    };
    void real;
  };
  const { page, errors, close } = await open({ allowMic: true, init });
  await page.click('#btn-start');
  await page.waitForSelector('#start-error:not([hidden])', { timeout: 15000 });
  const gum = await page.evaluate(() => window.__gum);
  yes('exactly one request was made', gum.length === 1, JSON.stringify(gum));
  yes('no page errors', errors.length === 0, errors.join('\n'));
  await close();
}

console.log(fails ? `\n${fails} permission check(s) FAILED` : '\nall permission checks passed');
process.exit(fails ? 1 : 0);
