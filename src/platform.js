/**
 * Platform differences that reach the user.
 *
 * The audio engine is platform-neutral; what genuinely differs is how you
 * install the app, how you grant the microphone, and which volume control
 * matters. Only that belongs here.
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
  return window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

/** Secure context is non-negotiable: getUserMedia does not exist without it. */
export function isSecure() {
  return window.isSecureContext !== false && !!(navigator.mediaDevices?.getUserMedia);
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
  return INSTALL_HINT[platform] || INSTALL_HINT.desktop;
}

const MIC_HELP = {
  ios: 'Allow it in Settings → Apps → Safari → Microphone, then reload.',
  android: 'Tap the icon to the left of the address bar → Permissions → Microphone, then reload.',
  desktop: 'Allow it from the site settings in the address bar, then reload.',
};

/** Turn a getUserMedia rejection into something a person can act on. */
export function explainMicError(err, platform = detectPlatform()) {
  const name = err && err.name;
  if (!isSecure()) {
    return 'This page needs to be served over HTTPS. The microphone is unavailable '
         + 'on an insecure connection, so open the https:// address.';
  }
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return `Microphone permission was denied. ${MIC_HELP[platform] || MIC_HELP.desktop}`;
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone was found. Connect one, or check that it is not disabled.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'The microphone is busy. Close any other app or tab that is using it, then try again.';
    case 'OverconstrainedError':
      return 'This microphone could not be opened with the required settings. Try another input device.';
    case 'SecurityError':
      return 'The browser blocked microphone access for this page. Check its site settings.';
    default:
      return (err && err.message) ? String(err.message) : 'Audio could not be started.';
  }
}
