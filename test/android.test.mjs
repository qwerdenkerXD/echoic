/**
 * Android parity, in a real browser.
 *
 * Two things are checked that no unit test can reach: that the page tells an
 * Android user the right thing, and that the audio pipeline still works when
 * the AudioContext runs at 16 kHz -- the rate an Android device may hand out,
 * and the one that broke the old hardcoded decimation.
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
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

let fails = 0;
const check = (label, got, want) => {
  const ok = got === want;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : ` (got ${got}, want ${want})`}`);
  if (!ok) fails++;
};
const contains = (label, got, needle) => {
  const ok = String(got).includes(needle);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : ` (got "${got}")`}`);
  if (!ok) fails++;
};

/** forcedRate: pin the AudioContext sample rate to exercise adaptive decimation. */
async function run({ forcedRate, wav = 'G2', target = 43 }) {
  const browser = await chromium.launch({ executablePath: CHROME, args: [
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${WAVDIR}/${wav}.wav`,
    '--autoplay-policy=no-user-gesture-required' ] });
  const page = await browser.newPage({
    viewport: { width: 412, height: 915 }, deviceScaleFactor: 2,
    userAgent: ANDROID_UA, isMobile: true, hasTouch: true,
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.addInitScript((rate) => {
    if (rate) {
      const Native = window.AudioContext || window.webkitAudioContext;
      const Forced = function (opts) { return new Native({ ...(opts || {}), sampleRate: rate }); };
      Forced.prototype = Native.prototype;
      window.AudioContext = Forced;
      window.webkitAudioContext = Forced;
    }
  }, forcedRate);
  await page.addInitScript((t) => {
    localStorage.setItem('echoic.settings.v1', JSON.stringify({
      preset: 'custom', lowMidi: t, highMidi: t, exactOctave: true, toleranceCents: 50,
      a4: 440, flats: true, timbre: 'warm', volume: 0.2, toneSeconds: 0.4,
      autoReplaySeconds: 0, showTargetName: true, showLiveNote: true, successSound: false,
      mainsHz: 50, sensitivity: 4, stableFrames: 5, diagnostics: true,
    }));
  }, target);

  await page.goto(APP_URL, { waitUntil: 'load' });
  const hint = await page.textContent('#platform-hint');
  await page.click('#btn-start');
  await page.waitForSelector('#trainer:not([hidden])', { timeout: 10000 });

  let rounds = 0;
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    rounds = Number(await page.textContent('#stat-rounds'));
    if (rounds >= 1) break;
    await page.waitForTimeout(200);
  }
  const diag = await page.evaluate(() => ({
    platform: document.getElementById('diag-platform').textContent,
    pipeline: document.getElementById('diag-rate').textContent,
    freq: document.getElementById('diag-freq').textContent,
    note: document.getElementById('diag-note').textContent,
    cents: document.getElementById('diag-cents').textContent,
  }));
  await browser.close();
  return { hint, rounds, diag, errors };
}

console.log('=== Android UA, default sample rate ===');
{
  const r = await run({ forcedRate: null });
  contains('install hint targets Android', r.hint, 'media volume');
  check('hint avoids the iOS ringer switch', r.hint.includes('ringer'), false);
  check('hint avoids Safari', r.hint.includes('Safari'), false);
  contains('diagnostics report android', r.diag.platform, 'android');
  check('round advanced', r.rounds >= 1, true);
  console.log(`      ${r.diag.pipeline}`);
  console.log(`      heard ${r.diag.note} ${r.diag.freq} ${r.diag.cents}`);
  check('no page errors', r.errors.length, 0);
  r.errors.forEach((e) => console.log('      ' + e));
}

console.log('\n=== Android UA, AudioContext forced to 16 kHz ===');
for (const [wav, target, name] of [['G2', 43, 'G2'], ['Bb1', 34, 'Bb1 (lowest)'], ['C5', 72, 'C5 (highest)']]) {
  const r = await run({ forcedRate: 16000, wav, target });
  contains(`${name}: pipeline reports 16000 Hz`, r.diag.pipeline, '16000 Hz');
  check(`${name}: round advanced at 16 kHz`, r.rounds >= 1, true);
  console.log(`      ${r.diag.pipeline}`);
  console.log(`      heard ${r.diag.note} ${r.diag.freq} ${r.diag.cents}`);
  check(`${name}: no page errors`, r.errors.length, 0);
  r.errors.forEach((e) => console.log('      ' + e));
}

console.log(fails ? `\n${fails} Android check(s) FAILED` : '\nall Android checks passed');
process.exit(fails ? 1 : 0);
