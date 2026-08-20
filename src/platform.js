/**
 * Platform differences that reach the user.
 *
 * The audio engine is platform-neutral; what genuinely differs is how you
 * install the app, how you grant the microphone, and which volume control
 * matters. Only that belongs here.
 *
 * The microphone advice is the fiddly part, and getting it wrong is worse than
 * saying nothing. Two traps in particular:
 *
 *   - An installed app has no address bar, so "the icon next to the address
 *     bar" is useless advice there. `standalone` must change what we say.
 *   - On Android the browser itself holds an OS-level microphone permission.
 *     If that is denied, getUserMedia rejects immediately and no web prompt is
 *     ever shown, so no site setting can fix it. That path has to come first.
 */

export function detectPlatform() {
  const ua = navigator.userAgent || '';
  // iPadOS reports as a Mac, so touch points are the only reliable tell.
  const isIOS = /iPad|iPhone|iPod/.test(ua)
    || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (isIOS) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

/** Already running from the home screen rather than a browser tab? */
export function isStandalone() {
  try {
    return window.matchMedia('(display-mode: standalone)').matches
      || window.matchMedia('(display-mode: fullscreen)').matches
      || window.matchMedia('(display-mode: minimal-ui)').matches
      || window.navigator.standalone === true;
  } catch {
    return window.navigator.standalone === true;
  }
}

/** Secure context is non-negotiable: getUserMedia does not exist without it. */
export function isSecure() {
  return window.isSecureContext !== false
    && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

/** 'granted' | 'denied' | 'prompt' | 'unknown'. Not supported everywhere. */
export async function micPermissionState() {
  try {
    if (!navigator.permissions || !navigator.permissions.query) return 'unknown';
    const status = await navigator.permissions.query({ name: 'microphone' });
    return status.state || 'unknown';
  } catch {
    return 'unknown';   // Firefox and Safari reject the 'microphone' name
  }
}

const INSTALL_HINT = {
  ios: 'To install: tap Share, then “Add to Home Screen”. '
     + 'Keep the ringer switch on and the volume up.',
  android: 'To install: use “Install app” or “Add to Home screen” in the browser menu. '
         + 'Turn the media volume up.',
  desktop: 'Runs in the browser. Install it from the address bar if you would rather have a window. '
         + 'Turn the volume up.',
};

export function installHint(platform = detectPlatform()) {
  if (isStandalone()) return 'Installed and running from your home screen. Turn the volume up.';
  return INSTALL_HINT[platform] || INSTALL_HINT.desktop;
}

/** Where a *blocked* microphone is unblocked, most-likely cause first. */
function deniedSteps(platform, standalone, noPromptShown) {
  if (platform === 'android') {
    const osStep = 'Android Settings → Apps → '
      + (standalone ? 'Echoic (or your browser)' : 'your browser (Chrome, Firefox, Samsung Internet…)')
      + ' → Permissions → Microphone → Allow.';
    if (standalone) {
      // An installed app has no address bar, so never lead with it.
      return [osStep,
        'Then reopen Echoic.',
        'If it is still blocked, open byfra.nz/echoic in the browser, allow the '
        + 'microphone there, and install it again.'];
    }
    const siteStep = 'In the browser, tap the icon at the left of the address bar '
      + '(a slider, lock or "i") → Permissions → Microphone → Allow, then reload.';
    // If no dialog appeared at all, the system-level block is the likelier cause,
    // and no site setting will override it.
    return noPromptShown ? [osStep, siteStep] : [siteStep, osStep];
  }
  if (platform === 'ios') {
    return standalone
      ? ['iOS Settings → Echoic → Microphone → on, then reopen the app.',
         'If Echoic is not listed there, open the site in Safari once and allow the microphone first.']
      : ['iOS Settings → Apps → Safari → Microphone → Allow.',
         'Then reload this page and tap Start again.'];
  }
  return standalone
    ? ['Open the app menu → site settings → Microphone → Allow, then reopen the app.',
       'Or open byfra.nz/echoic in a browser tab and allow the microphone there.']
    : ['Click the icon at the left of the address bar → Microphone → Allow, then reload.',
       'If nothing is listed, check your browser’s global microphone setting.'];
}

/**
 * Turn a getUserMedia rejection into something a person can actually act on.
 * `noPromptShown` means the call failed too fast for a dialog to have appeared,
 * which points at a system-level block rather than a per-site one.
 */
export function explainMicError(err, {
  platform = detectPlatform(),
  standalone = isStandalone(),
  noPromptShown = false,
} = {}) {
  const name = err && err.name;

  if (!isSecure()) {
    return {
      title: 'This page needs a secure (HTTPS) connection.',
      steps: ['Open https://byfra.nz/echoic/ — the microphone is unavailable over plain HTTP.'],
    };
  }
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return {
        title: noPromptShown
          ? 'The microphone is blocked, and no permission dialog was shown.'
          : 'Microphone permission was denied.',
        steps: deniedSteps(platform, standalone, noPromptShown),
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        title: 'No microphone was found.',
        steps: ['Connect a microphone, or check that the built-in one is not disabled.'],
      };
    case 'NotReadableError':
    case 'TrackStartError':
      return {
        title: 'The microphone is in use by something else.',
        steps: ['Close any other app, tab or call that is using it, then tap Try again.',
                'On Android a voice recorder or a call in the background is the usual cause.'],
      };
    case 'OverconstrainedError':
      return {
        title: 'This microphone would not open with the requested settings.',
        steps: ['Tap Try again — a simpler request is used as a fallback.',
                'If it keeps failing, try a different input device.'],
      };
    case 'AbortError':
      return {
        title: 'The microphone could not be started.',
        steps: ['Tap Try again. If it persists, restart the browser or the device.'],
      };
    default:
      return {
        title: 'Audio could not be started.',
        steps: [(err && err.message) ? String(err.message) : 'Unknown error.',
                'Tap Try again.'],
      };
  }
}
