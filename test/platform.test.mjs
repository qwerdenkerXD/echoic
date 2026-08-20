/**
 * The platform module decides what the user is told: how to install, and what
 * to do when the microphone is refused. Wrong advice is worse than none, so
 * each branch is pinned here against real user-agent strings.
 */
const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ipad:   'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0',
  samsung: 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
  mac:    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  linux:  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};

function stub({ ua, touchPoints = 0, secure = true, standalone = false }) {
  Object.defineProperty(globalThis, 'navigator', {
    value: { userAgent: ua, maxTouchPoints: touchPoints,
             mediaDevices: secure ? { getUserMedia: () => {} } : undefined },
    configurable: true, writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: { isSecureContext: secure, navigator: { standalone },
             matchMedia: () => ({ matches: false }) },
    configurable: true, writable: true,
  });
}

let fails = 0;
const eq = (label, got, want) => {
  if (got !== want) { console.log(`  FAIL ${label}\n       got  ${got}\n       want ${want}`); fails++; }
  else console.log(`  ok   ${label} -> ${want}`);
};
const has = (label, got, needle) => {
  if (!String(got).includes(needle)) { console.log(`  FAIL ${label}: ${got}`); fails++; }
  else console.log(`  ok   ${label}`);
};

stub({ ua: UA.linux });
const { detectPlatform, installHint, explainMicError, isSecure } = await import('../src/platform.js');

console.log('platform detection');
stub({ ua: UA.iphone });                        eq('iPhone', detectPlatform(), 'ios');
stub({ ua: UA.ipad, touchPoints: 5 });          eq('iPadOS (masquerades as Mac)', detectPlatform(), 'ios');
stub({ ua: UA.mac, touchPoints: 0 });           eq('desktop Mac', detectPlatform(), 'desktop');
stub({ ua: UA.androidChrome });                 eq('Android Chrome', detectPlatform(), 'android');
stub({ ua: UA.androidFirefox });                eq('Android Firefox', detectPlatform(), 'android');
stub({ ua: UA.samsung });                       eq('Samsung Internet', detectPlatform(), 'android');
stub({ ua: UA.linux });                         eq('Linux desktop', detectPlatform(), 'desktop');

console.log('\ninstall hints are platform-appropriate');
has('iOS mentions Add to Home Screen', installHint('ios'), 'Add to Home Screen');
has('iOS mentions the ringer switch', installHint('ios'), 'ringer');
has('Android mentions media volume', installHint('android'), 'media volume');
has('desktop does not mention a ringer switch',
    installHint('desktop').includes('ringer') ? 'LEAKED' : 'clean', 'clean');
has('Android does not mention a ringer switch',
    installHint('android').includes('ringer') ? 'LEAKED' : 'clean', 'clean');
has('Android does not send you to Safari',
    installHint('android').includes('Safari') ? 'LEAKED' : 'clean', 'clean');

console.log('\nmicrophone errors give actionable, platform-correct advice');
stub({ ua: UA.androidChrome });
has('Android denial -> address bar', explainMicError({ name: 'NotAllowedError' }, 'android'), 'address bar');
stub({ ua: UA.iphone });
has('iOS denial -> Settings', explainMicError({ name: 'NotAllowedError' }, 'ios'), 'Settings');
has('iOS denial does not mention the address bar',
    explainMicError({ name: 'NotAllowedError' }, 'ios').includes('address bar') ? 'LEAKED' : 'clean', 'clean');
has('no microphone', explainMicError({ name: 'NotFoundError' }, 'android'), 'No microphone');
has('microphone busy (common on Android)', explainMicError({ name: 'NotReadableError' }, 'android'), 'busy');
has('overconstrained', explainMicError({ name: 'OverconstrainedError' }, 'android'), 'another input device');
has('unknown error falls back to its message',
    explainMicError({ name: 'WeirdError', message: 'kaboom' }, 'desktop'), 'kaboom');

console.log('\ninsecure context is caught before anything else');
stub({ ua: UA.androidChrome, secure: false });
eq('isSecure() false on http', isSecure(), false);
has('insecure beats the error name', explainMicError({ name: 'NotAllowedError' }, 'android'), 'HTTPS');
has('insecure with no error at all', explainMicError(null, 'android'), 'HTTPS');

console.log(fails ? `\n${fails} platform check(s) FAILED` : '\nall platform checks passed');
process.exit(fails ? 1 : 0);
