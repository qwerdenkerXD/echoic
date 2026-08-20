/**
 * Installability, judged by Chrome itself rather than by reading the spec.
 *
 * A real Android install produced a warning, so this asks the browser for its
 * own manifest diagnostics and checks every asset the manifest promises is
 * actually served. `in-incognito` is the one error we ignore: it is a property
 * of the test's fresh profile, not of the site.
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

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
const BASE = (process.env.BASE_URL || 'http://localhost:8931').replace(/\/$/, '');
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

let fails = 0;
const yes = (label, cond, detail = '') => {
  if (!cond) { console.log(`FAIL  ${label}${detail ? '\n      ' + detail : ''}`); fails++; }
  else console.log(`PASS  ${label}`);
};

const browser = await chromium.launch({ executablePath: CHROME });
const context = await browser.newContext({
  viewport: { width: 412, height: 915 }, userAgent: ANDROID_UA, isMobile: true, hasTouch: true,
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send('Page.enable');
await page.goto(BASE + '/index.html', { waitUntil: 'load' });
await page.waitForTimeout(1500);

const man = await cdp.send('Page.getAppManifest');
yes('manifest parses with no errors', (man.errors || []).length === 0, JSON.stringify(man.errors));

let installability = [];
try {
  const r = await cdp.send('Page.getInstallabilityErrors');
  installability = (r.installabilityErrors || []).filter((e) => e.errorId !== 'in-incognito');
} catch { /* not available in every build */ }
yes('no installability errors', installability.length === 0, JSON.stringify(installability));

const m = JSON.parse(man.data);
// `id` is deliberately absent: Chrome then defaults app identity to start_url,
// which keeps the manifest independent of the path it is deployed under. A
// hardcoded "/echoic/" was wrong everywhere except production.
yes('id is omitted, or resolves to start_url',
    m.id === undefined || new URL(m.id, man.url).href === new URL(m.start_url, man.url).href,
    JSON.stringify(m.id));
yes('display is standalone', m.display === 'standalone', m.display);
yes('has a 192px icon', m.icons.some((i) => i.sizes === '192x192'));
yes('has a 512px icon', m.icons.some((i) => i.sizes === '512x512'));
yes('has a maskable icon (Android adaptive icons)',
    m.icons.some((i) => (i.purpose || '').includes('maskable')));
yes('has narrow screenshots (richer Android install dialog)',
    (m.screenshots || []).some((s) => s.form_factor === 'narrow'));

const startUrl = new URL(m.start_url, man.url).href;
yes('start_url is inside scope',
    startUrl.startsWith(new URL(m.scope, man.url).href), `${startUrl} vs ${m.scope}`);
yes('manifest carries no absolute paths (deployable under any prefix)',
    !JSON.stringify(m).includes('"/echoic/'), JSON.stringify(m).slice(0, 200));

console.log('\nevery asset the manifest promises:');
for (const asset of [...m.icons, ...(m.screenshots || [])]) {
  const url = new URL(asset.src, man.url).href;
  const res = await page.request.get(url);
  const ok = res.ok() && (res.headers()['content-type'] || '').startsWith('image/');
  yes(`  ${asset.src} (${asset.sizes})`, ok, `${res.status()} ${res.headers()['content-type']}`);
}

const sw = await page.evaluate(async () => {
  const r = await navigator.serviceWorker.getRegistration();
  return r && r.active ? { scope: r.scope, state: r.active.state } : null;
});
yes('service worker is active', !!sw && sw.state === 'activated', JSON.stringify(sw));
yes('service worker scope covers start_url',
    !!sw && startUrl.startsWith(sw.scope), `${sw && sw.scope} vs ${startUrl}`);

// Offline: the shell must come back from cache.
await context.setOffline(true);
const offline = await page.goto(BASE + '/index.html', { waitUntil: 'load' }).catch(() => null);
yes('shell loads offline from cache', !!offline && offline.ok());
yes('offline page still renders the Start button', await page.isVisible('#btn-start'));
await context.setOffline(false);

await browser.close();
console.log(fails ? `\n${fails} manifest check(s) FAILED` : '\nall manifest checks passed');
process.exit(fails ? 1 : 0);
