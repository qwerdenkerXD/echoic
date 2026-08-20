/**
 * The platform module decides what the user is told: how to install, and what
 * to do when the microphone is refused. Wrong advice is worse than none -- a
 * real device sent the user to "the icon next to the address bar" while running
 * an installed app, which has no address bar. Every branch is pinned here.
 */
const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ipad:   'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0',
  samsung: 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
  mac:    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  linux:  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  edgeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 EdgA/126.0.0.0',
  operaAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 OPR/79.0.0.0',
  chromeIOS: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.0.0 Mobile/15E148 Safari/604.1',
  firefoxDesktop: 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
  edgeDesktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
};

function stub({ ua, touchPoints = 0, secure = true, standalone = false, permission = null }) {
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      userAgent: ua, maxTouchPoints: touchPoints,
      mediaDevices: secure ? { getUserMedia: () => {} } : undefined,
      permissions: permission ? { query: async () => ({ state: permission }) } : undefined,
    },
    configurable: true, writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: {
      isSecureContext: secure, navigator: { standalone: false },
      matchMedia: (q) => ({ matches: standalone && q.includes('standalone') }),
    },
    configurable: true, writable: true,
  });
}

let fails = 0;
const eq = (label, got, want) => {
  if (got !== want) { console.log(`  FAIL ${label}\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`); fails++; }
  else console.log(`  ok   ${label}`);
};
const yes = (label, cond, detail = '') => {
  if (!cond) { console.log(`  FAIL ${label} ${detail}`); fails++; }
  else console.log(`  ok   ${label}`);
};

stub({ ua: UA.linux });
const mod = await import('../src/platform.js');
const { detectPlatform, browserFamily, installHint, installSteps, explainMicError,
        isSecure, isStandalone, micPermissionState } = mod;

console.log('platform detection');
stub({ ua: UA.iphone });               eq('iPhone', detectPlatform(), 'ios');
stub({ ua: UA.ipad, touchPoints: 5 }); eq('iPadOS masquerading as Mac', detectPlatform(), 'ios');
stub({ ua: UA.mac });                  eq('desktop Mac', detectPlatform(), 'desktop');
stub({ ua: UA.androidChrome });        eq('Android Chrome', detectPlatform(), 'android');
stub({ ua: UA.androidFirefox });       eq('Android Firefox', detectPlatform(), 'android');
stub({ ua: UA.samsung });              eq('Samsung Internet', detectPlatform(), 'android');
stub({ ua: UA.linux });                eq('Linux desktop', detectPlatform(), 'desktop');

console.log('\nbrowser family (Samsung/Edge/Opera all claim to be Chrome)');
stub({ ua: UA.androidChrome });   eq('Chrome Android', browserFamily(), 'chrome');
stub({ ua: UA.edgeAndroid });     eq('Edge Android', browserFamily(), 'edge');
stub({ ua: UA.operaAndroid });    eq('Opera Android', browserFamily(), 'opera');
stub({ ua: UA.samsung });         eq('Samsung Internet', browserFamily(), 'samsung');
stub({ ua: UA.androidFirefox });  eq('Firefox Android', browserFamily(), 'firefox');
stub({ ua: UA.chromeIOS });       eq('Chrome on iOS', browserFamily(), 'chrome');
stub({ ua: UA.safariMac });       eq('Safari', browserFamily(), 'safari');
stub({ ua: UA.firefoxDesktop });  eq('Firefox desktop', browserFamily(), 'firefox');
stub({ ua: UA.edgeDesktop });     eq('Edge desktop', browserFamily(), 'edge');

console.log('\ninstall steps exist for every browser, on every platform');
{
  const browsers = ['chrome', 'firefox', 'edge', 'samsung', 'opera', 'safari', 'unknown'];
  stub({ ua: UA.androidChrome });
  let bad = 0;
  for (const platform of ['android', 'ios', 'desktop']) {
    for (const b of browsers) {
      const steps = installSteps(platform, b);
      if (!steps.length || steps.some((x) => !x || !x.trim())) {
        console.log(`  FAIL empty steps for ${platform}/${b}`); bad++;
      }
    }
  }
  yes('no platform/browser combination is left without guidance', bad === 0);
  yes('Android Chrome names its menu item',
      installSteps('android', 'chrome').join(' ').includes('Install app'));
  yes('Samsung Internet gets its own wording',
      installSteps('android', 'samsung').join(' ').includes('Add page to'));
  yes('Edge Android gets its own wording',
      installSteps('android', 'edge').join(' ').includes('Add to phone'));
  yes('Firefox desktop is told it cannot install, not given fake steps',
      installSteps('desktop', 'firefox').join(' ').includes('cannot install'));
  yes('iOS non-Safari is redirected to Safari',
      installSteps('ios', 'chrome').join(' ').includes('Safari'));
  yes('unknown browser still gets generic guidance',
      installSteps('desktop', 'unknown').join(' ').length > 20);
  yes('Android install steps pre-empt the older-Android warning',
      installSteps('android', 'chrome').join(' ').includes('older version of Android'));
  stub({ ua: UA.androidChrome, standalone: true });
  yes('already installed says so instead of giving steps',
      installSteps('android', 'chrome')[0].includes('Already installed'));
}

console.log('\nstandalone detection and install hints');
stub({ ua: UA.androidChrome, standalone: true });
eq('display-mode standalone detected', isStandalone(), true);
yes('installed app is not told to install again', !/To install/.test(installHint('android')), installHint('android'));
stub({ ua: UA.androidChrome, standalone: false });
yes('Android browser mentions media volume', installHint('android').includes('media volume'));
yes('Android never mentions the ringer switch', !installHint('android').includes('ringer'));
yes('Android never mentions Safari', !installHint('android').includes('Safari'));
// Install instructions live in installSteps(); the hint now only carries the
// volume advice, which is what differs per platform.
yes('iOS Safari steps say Add to Home Screen',
    installSteps('ios', 'safari').join(' ').includes('Add to Home Screen'));
yes('iOS hint mentions the ringer switch', installHint('ios').includes('ringer'));

const denied = { name: 'NotAllowedError' };
const first = (h) => h.steps[0];
const all = (h) => h.steps.join(' | ');

console.log('\nTHE BUG: installed app must never be sent to the address bar');
stub({ ua: UA.androidChrome, standalone: true });
{
  const h = explainMicError(denied, { platform: 'android', standalone: true });
  yes('android/installed: first step is Android Settings', first(h).includes('Android Settings'), first(h));
  yes('android/installed: first step has no address bar', !first(h).includes('address bar'), first(h));
  yes('android/installed: names the app itself', all(h).includes('Echoic'));
}
{
  const h = explainMicError(denied, { platform: 'ios', standalone: true });
  yes('ios/installed: goes to iOS Settings > Echoic', first(h).includes('Echoic'), first(h));
  yes('ios/installed: does not say Safari first', !first(h).includes('Safari'), first(h));
}
{
  const h = explainMicError(denied, { platform: 'desktop', standalone: true });
  yes('desktop/installed: first step has no address bar', !first(h).includes('address bar'), first(h));
}

console.log('\nno dialog shown => lead with the system-level block');
{
  const shown = explainMicError(denied, { platform: 'android', standalone: false, noPromptShown: false });
  const silent = explainMicError(denied, { platform: 'android', standalone: false, noPromptShown: true });
  yes('prompt shown: site setting first', first(shown).includes('address bar'), first(shown));
  yes('no prompt: OS permission first', first(silent).includes('Android Settings'), first(silent));
  yes('no prompt: title says no dialog appeared', silent.title.includes('no permission dialog'), silent.title);
  yes('both still offer the other route', all(shown).includes('Android Settings') && all(silent).includes('address bar'));
}

console.log('\nother failures are named accurately');
stub({ ua: UA.androidChrome });
yes('no microphone', explainMicError({ name: 'NotFoundError' }).title.includes('No microphone'));
yes('busy microphone', explainMicError({ name: 'NotReadableError' }).title.includes('in use'));
yes('busy names the Android cause', all(explainMicError({ name: 'NotReadableError' })).includes('Android'));
yes('overconstrained mentions the fallback', all(explainMicError({ name: 'OverconstrainedError' })).includes('fallback'));
yes('abort suggests retry', all(explainMicError({ name: 'AbortError' })).includes('Try again'));
yes('unknown surfaces the message', all(explainMicError({ name: 'Weird', message: 'kaboom' })).includes('kaboom'));
yes('every branch offers at least one step',
  [ 'NotAllowedError','NotFoundError','NotReadableError','OverconstrainedError','AbortError','Weird' ]
    .every((n) => explainMicError({ name: n }).steps.length > 0));

console.log('\ninsecure context is caught before anything else');
stub({ ua: UA.androidChrome, secure: false });
eq('isSecure() false on http', isSecure(), false);
yes('insecure beats the error name', explainMicError(denied).title.includes('HTTPS'));
yes('insecure with no error at all', explainMicError(null).title.includes('HTTPS'));

console.log('\npermission state query degrades gracefully');
stub({ ua: UA.androidChrome, permission: 'denied' });
eq('reports denied', await micPermissionState(), 'denied');
stub({ ua: UA.androidChrome });
eq('unsupported -> unknown', await micPermissionState(), 'unknown');

console.log(fails ? `\n${fails} platform check(s) FAILED` : '\nall platform checks passed');
process.exit(fails ? 1 : 0);
