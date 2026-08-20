/**
 * Microphone front end.
 *
 * Graph:  mic -> HP 30 Hz -> mains notch -> LP 3.4 kHz (x3) -> YIN worklet
 *
 * The lowpass cascade is the anti-alias filter for the worklet's 4x decimation.
 * The notch matters more than it looks: 50 Hz mains hum is highly periodic, so
 * YIN happily reports it as a confident ~52 Hz "note" that is louder than
 * genuinely quiet playing. No amplitude gate can separate those two; the notch
 * can, and it leaves Bb1 (58.27 Hz) untouched.
 */

const TARGET_DEC_RATE = 12000;   // must match yin-processor.js
const LP_CUTOFF_MAX = 3400;      // Hz, plenty of harmonics for YIN
const LP_CUTOFF_FRACTION = 0.31; // of the decimated rate, ~0.62 of its Nyquist
const LP_STAGES = 3;
const HP_CUTOFF = 30;
const NOTCH_Q = 8;

/** Decimation factor for a given rate. Must match yin-processor.js. */
export function decimationFor(sampleRate) {
  return Math.max(1, Math.round(sampleRate / TARGET_DEC_RATE));
}

/**
 * Anti-alias cutoff for the decimated rate. At 44.1/48 kHz this stays a flat
 * 3.4 kHz, exactly as before. It only bites on devices that open the mic at a
 * low rate -- common on Android -- where a fixed 3.4 kHz would sit above the
 * decimated Nyquist and fold harmonics onto non-harmonic frequencies.
 */
export function lowpassFor(sampleRate) {
  const decRate = sampleRate / decimationFor(sampleRate);
  return Math.min(LP_CUTOFF_MAX, decRate * LP_CUTOFF_FRACTION);
}

/**
 * Constraint ladder, most specific first.
 *
 * The processing flags are the ones that matter: all three mangle the low
 * frequencies a bassoon lives in. But some Android devices refuse a stream they
 * cannot configure, and a refused stream is far worse than a processed one, so
 * we step down rather than give up.
 */
const CONSTRAINT_LADDER = [
  { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  true,
];

/**
 * Ask for the microphone, stepping down through the ladder on device-side
 * failures. A denial is never retried: it would only prompt twice.
 *
 * Rejections are tagged with `noPromptShown` when they came back too fast for a
 * dialog to have been on screen, which distinguishes a system-level block from
 * a user tapping "no".
 */
export async function requestMicrophone() {
  if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) {
    const err = new Error('getUserMedia is unavailable in this context');
    err.name = 'SecurityError';
    throw err;
  }
  let lastErr = null;
  for (let i = 0; i < CONSTRAINT_LADDER.length; i++) {
    const started = (performance && performance.now) ? performance.now() : Date.now();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: CONSTRAINT_LADDER[i],
        video: false,
      });
      return { stream, relaxed: i > 0 };
    } catch (err) {
      const elapsed = ((performance && performance.now) ? performance.now() : Date.now()) - started;
      try { err.noPromptShown = elapsed < 250; } catch { /* frozen error object */ }
      lastErr = err;
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError'
          || err.name === 'SecurityError') throw err;
    }
  }
  throw lastErr;
}

export class Detector {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.stream = null;
    this.onPitch = null;
    this.onError = null;
    this.info = null;

    this.noiseFloor = 0.002;
    this.minRms = 0.003;
    this.sensitivity = 4;      // gate = rms > noiseFloor * sensitivity
    this.confLimit = 0.25;     // stricter than the worklet's unvoiced cut
    this.suspendUntil = 0;     // ignore input until this ctx time (speaker ring-out)
  }

  get running() { return !!this.node; }

  /** `stream` may be supplied by the caller, which is how the app keeps the
   *  permission request inside the original user gesture. */
  async start(ctx, { mainsHz = 50, stream = null } = {}) {
    if (this.node) return this.info;
    this.ctx = ctx;

    // iOS 16.4+: declare the session so playback keeps using the speaker while
    // the mic is open, instead of dropping to the earpiece.
    if (navigator.audioSession) {
      try { navigator.audioSession.type = 'play-and-record'; } catch { /* not fatal */ }
    }

    this.stream = stream || (await requestMicrophone()).stream;

    await ctx.audioWorklet.addModule(new URL('./yin-processor.js', import.meta.url));

    const source = ctx.createMediaStreamSource(this.stream);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = HP_CUTOFF;

    let tail = source;
    tail.connect(hp);
    tail = hp;

    if (mainsHz > 0) {
      const notch = ctx.createBiquadFilter();
      notch.type = 'notch';
      notch.frequency.value = mainsHz;
      notch.Q.value = NOTCH_Q;
      tail.connect(notch);
      tail = notch;
      this.notch = notch;
    }

    const lpCutoff = lowpassFor(ctx.sampleRate);
    for (let i = 0; i < LP_STAGES; i++) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = lpCutoff;
      tail.connect(lp);
      tail = lp;
    }

    this.node = new AudioWorkletNode(ctx, 'yin-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { dec: decimationFor(ctx.sampleRate) },
    });
    tail.connect(this.node);

    // A worklet is only pulled if it reaches the destination. Silence it there.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    this.node.connect(sink).connect(ctx.destination);

    const ready = new Promise((resolve) => {
      const onMsg = (e) => {
        if (e.data.type === 'ready') { this.info = e.data; resolve(e.data); }
        else if (e.data.type === 'pitch') this._handle(e.data);
      };
      this.node.port.onmessage = onMsg;
    });

    this.info = await ready;
    return this.info;
  }

  setMains(hz) {
    if (!this.notch) return;
    if (hz > 0) this.notch.frequency.value = hz;
  }

  /** Ignore the next `ms` of input, so the app never hears its own tone. */
  suspendFor(ms) {
    if (this.ctx) this.suspendUntil = this.ctx.currentTime + ms / 1000;
  }

  _handle(d) {
    const suspended = this.ctx ? this.ctx.currentTime < this.suspendUntil : false;

    // Track the noise floor: drop fast toward quiet, creep up slowly, and never
    // learn from our own tone.
    if (!suspended) {
      if (d.rms < this.noiseFloor) this.noiseFloor = this.noiseFloor * 0.9 + d.rms * 0.1;
      else this.noiseFloor *= 1.0005;
      this.noiseFloor = Math.min(0.05, Math.max(0.0005, this.noiseFloor));
    }

    const loudEnough = d.rms > Math.max(this.minRms, this.noiseFloor * this.sensitivity);
    const clear = d.freq > 0 && d.confidence < this.confLimit;
    const usable = !suspended && loudEnough && clear;

    if (this.onPitch) {
      this.onPitch({
        freq: d.freq,
        confidence: d.confidence,
        rms: d.rms,
        noiseFloor: this.noiseFloor,
        suspended,
        loudEnough,
        usable,
      });
    }
  }

  async stop() {
    if (this.node) { this.node.port.onmessage = null; this.node.disconnect(); this.node = null; }
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
  }
}
