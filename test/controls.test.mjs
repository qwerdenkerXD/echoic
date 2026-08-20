import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WAVDIR = fileURLToPath(new URL('./wav', import.meta.url));

/** Locate a Chromium: $CHROME, else the newest one Playwright has cached. */
function findChrome() {
  const cache = path.join(process.env.HOME, '.cache', 'ms-playwright');
  const dirs = fs.existsSync(cache)
    ? fs.readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort()
    : [];
  for (const d of dirs.reverse()) {
    for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      const p = path.join(cache, d, sub);
      if (fs.existsSync(p)) return p;
    }
  }
  throw new Error('No Chromium found. Set CHROME=/path/to/chrome or run: npx playwright install chromium');
}

const CHROME = process.env.CHROME || findChrome();
const browser = await chromium.launch({ executablePath: CHROME, args: [
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
  `--use-file-for-fake-audio-capture=${WAVDIR}/A2.wav`,   // never matches G2
  '--autoplay-policy=no-user-gesture-required' ] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

await page.addInitScript(() => localStorage.setItem('echoic.settings.v1', JSON.stringify({
  preset:'custom', lowMidi:43, highMidi:43, exactOctave:true, toleranceCents:50, a4:440,
  flats:true, timbre:'warm', volume:0.2, toneSeconds:0.4, autoReplaySeconds:2,
  showTargetName:false, showLiveNote:false, successSound:true, mainsHz:50,
  sensitivity:4, stableFrames:5, diagnostics:false })));
await page.goto((process.env.BASE_URL || 'http://localhost:8931').replace(/\/$/, '') + '/index.html');
await page.click('#btn-start');
await page.waitForSelector('#trainer:not([hidden])');

const phase = () => page.evaluate(() => document.body.dataset.phase);
const targetHidden = () => page.evaluate(() => document.getElementById('target-name').hidden);
const check = (label, got, want) => {
  const ok = got === want;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label} (got ${got}, want ${want})`);
  return ok ? 0 : 1;
};
let f = 0;
await page.waitForTimeout(900);
f += check('target name hidden by default', await targetHidden(), true);
f += check('listening after tone', await phase(), 'listening');

await page.click('#btn-peek');
f += check('Reveal shows the name', await targetHidden(), false);

await page.click('#btn-pause');
f += check('Pause enters paused', await phase(), 'paused');
f += check('Pause button relabels', await page.textContent('#btn-pause'), 'Resume');
await page.click('#btn-pause');
f += check('Resume returns to listening', await phase(), 'listening');

await page.click('#btn-skip');
await page.waitForTimeout(900);
f += check('Skip starts a new round, listening', await phase(), 'listening');
f += check('Skip counted', await page.evaluate(() => document.getElementById('stat-rounds').textContent), '0');
f += check('name hidden again after skip', await targetHidden(), true);

await page.click('#btn-replay');
f += check('Replay re-enters prompting', await phase(), 'prompting');
await page.waitForTimeout(900);
f += check('Replay falls back to listening', await phase(), 'listening');

// auto-replay is set to 2 s: it must fire and return to listening, not stall
await page.waitForTimeout(2600);
f += check('auto-replay leaves us listening', await phase(), 'listening');

// settings round-trip: flip the octave toggle and confirm it persists
await page.click('#btn-settings');
await page.uncheck('#set-exact');
const persisted = await page.evaluate(() =>
  JSON.parse(localStorage.getItem('echoic.settings.v1')).exactOctave);
f += check('octave toggle persisted to localStorage', persisted, false);
await page.click('#btn-close-settings');

console.log(errors.length ? '\nPAGE ERRORS:\n' + errors.join('\n') : '\nno page errors');
console.log(f || errors.length ? `\n${f} control check(s) failed` : '\nall control checks passed');
await browser.close();
process.exit(f || errors.length ? 1 : 0);
