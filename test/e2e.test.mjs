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
// Defaults to the local dev server; set BASE_URL to test a deployment.
const APP_URL = (process.env.BASE_URL || 'http://localhost:8931') .replace(/\/$/, '') + '/index.html';
const WAV = (n) => `${WAVDIR}/${n}.wav`;

const CASES = [
  { name: 'G2 target, G2 played, exact octave',   target: 43, wav: 'G2',  exact: true,  expect: true  },
  { name: 'Bb1 target, Bb1 played (lowest note)', target: 34, wav: 'Bb1', exact: true,  expect: true  },
  { name: 'C5 target, C5 played (highest note)',  target: 72, wav: 'C5',  exact: true,  expect: true  },
  { name: 'G2 target, A2 played  [must NOT match]', target: 43, wav: 'A2', exact: true, expect: false },
  { name: 'G2 target, G3 played, exact octave  [must NOT match]', target: 43, wav: 'G3', exact: true,  expect: false },
  { name: 'G2 target, G3 played, any octave',     target: 43, wav: 'G3',  exact: false, expect: true  },
];

let failures = 0;

for (const c of CASES) {
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${WAV(c.wav)}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.addInitScript((cfg) => {
    localStorage.setItem('echoic.settings.v1', JSON.stringify({
      preset: 'custom', lowMidi: cfg.target, highMidi: cfg.target,
      exactOctave: cfg.exact, toleranceCents: 50, a4: 440, flats: true,
      timbre: 'warm', volume: 0.2, toneSeconds: 0.4, autoReplaySeconds: 0,
      showTargetName: true, showLiveNote: true, successSound: false,
      mainsHz: 50, sensitivity: 4, stableFrames: 4, diagnostics: true,
    }));
  }, { target: c.target, exact: c.exact });

  await page.goto(APP_URL, { waitUntil: 'load' });
  await page.click('#btn-start');

  let started = true;
  try { await page.waitForSelector('#trainer:not([hidden])', { timeout: 8000 }); }
  catch { started = false; }

  let rounds = 0, diag = {};
  if (started) {
    const deadline = Date.now() + 9000;
    while (Date.now() < deadline) {
      rounds = Number(await page.textContent('#stat-rounds'));
      if (rounds >= 2) break;
      await page.waitForTimeout(200);
    }
    diag = await page.evaluate(() => ({
      pipeline: document.getElementById('diag-rate').textContent,
      freq: document.getElementById('diag-freq').textContent,
      note: document.getElementById('diag-note').textContent,
      cents: document.getElementById('diag-cents').textContent,
      conf: document.getElementById('diag-conf').textContent,
      rms: document.getElementById('diag-rms').textContent,
      gate: document.getElementById('diag-gate').textContent,
      target: document.getElementById('target-name').textContent,
    }));
  } else {
    diag.error = (await page.textContent('#start-error').catch(() => '')) || 'trainer never appeared';
  }

  const matched = rounds > 0;
  const pass = started && matched === c.expect && errors.length === 0;
  if (!pass) failures++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${c.name}`);
  console.log(`      rounds=${rounds} expected-match=${c.expect} target=${diag.target || '?'} heard=${diag.note || '?'} ${diag.freq || ''} ${diag.cents || ''} conf=${diag.conf || '?'} gate=${diag.gate || '?'}`);
  if (diag.pipeline) console.log(`      ${diag.pipeline}`);
  if (diag.error) console.log(`      ERROR: ${diag.error}`);
  for (const e of errors.slice(0, 4)) console.log(`      ${e}`);
  await browser.close();
}

console.log(failures ? `\n${failures} of ${CASES.length} cases FAILED` : `\nall ${CASES.length} end-to-end cases passed`);
process.exit(failures ? 1 : 0);
