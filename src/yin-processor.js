/**
 * YIN pitch detection in an AudioWorklet.
 *
 * Two stages, because a bassoon spans Bb1 (58.3 Hz) to well above C5:
 *   1. Coarse YIN on a 4x-decimated signal. Cheap enough to run continuously
 *      on a phone even with the long lags a 58 Hz fundamental needs.
 *   2. Refinement of the winning lag at the full sample rate, so the cents
 *      readout stays accurate at the top of the range where a decimated lag
 *      is only ~20 samples long.
 *
 * The input is expected to be band-limited already (the graph puts biquads in
 * front of this node); decimation here is a plain sample drop.
 *
 * The decimation factor is derived from the actual sample rate rather than
 * hardcoded. Desktop and iOS hand out 44.1 or 48 kHz, but an Android device may
 * open the mic at 16 kHz; a fixed factor of 4 would then put the anti-alias
 * filter above the decimated Nyquist and fold harmonics onto non-harmonic
 * frequencies, which is exactly what breaks YIN.
 */

const TARGET_DEC_RATE = 12000;   // Hz, what we aim to decimate down to
const F_MIN = 52;         // Hz. Below Bb1 (58.27) with room for a flat reed.
const F_MAX = 1200;       // Hz. Above C6.
const W_DEC = 1024;       // analysis window, decimated samples
const HOP_DEC = 512;      // decimated samples between analyses (~23 Hz update)
const W_FULL = 2048;      // refinement window, full-rate samples
const THRESHOLD = 0.15;   // YIN absolute threshold
const CONF_LIMIT = 0.55;  // above this d'(tau) we call it unvoiced

/** Decimation factor for a given rate. Must match detector.js, which sizes the
 *  anti-alias filter from the same number. */
function decimationFor(sr) {
  return Math.max(1, Math.round(sr / TARGET_DEC_RATE));
}

class YinProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.dec = opts.dec > 0 ? opts.dec : decimationFor(sampleRate);
    this.srDec = sampleRate / this.dec;

    this.tauMaxDec = Math.min(W_DEC - 1, Math.ceil(this.srDec / F_MIN));
    this.tauMinDec = Math.max(2, Math.floor(this.srDec / F_MAX));
    this.tauMaxFull = this.tauMaxDec * this.dec + this.dec;

    this.decLen = W_DEC + this.tauMaxDec;
    this.fullLen = W_FULL + this.tauMaxFull;
    this.decBuf = new Float32Array(this.decLen);
    this.fullBuf = new Float32Array(this.fullLen);
    this.cmnd = new Float32Array(this.tauMaxDec + 1);

    this.decPhase = 0;
    this.sinceAnalysis = 0;
    this.running = true;

    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'stop') this.running = false;
      if (e.data && e.data.type === 'start') this.running = true;
    };

    this.port.postMessage({
      type: 'ready',
      sampleRate,
      decimation: this.dec,
      decimatedRate: this.srDec,
      fMin: this.srDec / this.tauMaxDec,
      fMax: this.srDec / this.tauMinDec,
      windowMs: (W_DEC / this.srDec) * 1000,
    });
  }

  process(inputs) {
    const chan = inputs[0] && inputs[0][0];
    if (!chan || !this.running) return true;
    const n = chan.length;

    // Slide the full-rate window and append this quantum.
    this.fullBuf.copyWithin(0, n);
    this.fullBuf.set(chan, this.fullLen - n);

    // Decimate into a scratch run, then slide the decimated window.
    let produced = 0;
    const scratch = this.scratch || (this.scratch = new Float32Array(n));
    for (let i = 0; i < n; i++) {
      if (this.decPhase === 0) scratch[produced++] = chan[i];
      this.decPhase = (this.decPhase + 1) % this.dec;
    }
    if (produced > 0) {
      this.decBuf.copyWithin(0, produced);
      this.decBuf.set(scratch.subarray(0, produced), this.decLen - produced);
      this.sinceAnalysis += produced;
    }

    if (this.sinceAnalysis >= HOP_DEC) {
      this.sinceAnalysis = 0;
      this.analyse();
    }
    return true;
  }

  analyse() {
    const buf = this.decBuf;
    const tauMax = this.tauMaxDec;
    const tauMin = this.tauMinDec;
    const cmnd = this.cmnd;

    // Level, measured on the full-rate tail so the gate sees real loudness.
    let energy = 0;
    for (let i = this.fullLen - W_FULL; i < this.fullLen; i++) {
      energy += this.fullBuf[i] * this.fullBuf[i];
    }
    const rms = Math.sqrt(energy / W_FULL);

    // Step 1+2: difference function, cumulative mean normalised.
    cmnd[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let j = 0; j < W_DEC; j++) {
        const d = buf[j] - buf[j + tau];
        sum += d * d;
      }
      runningSum += sum;
      cmnd[tau] = runningSum === 0 ? 1 : (sum * tau) / runningSum;
    }

    // Step 3: absolute threshold. Taking the FIRST dip below the threshold
    // rather than the global minimum is what keeps a weak-fundamental low
    // bassoon note from being reported an octave high.
    let tauEst = -1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (cmnd[tau] < THRESHOLD) {
        while (tau + 1 <= tauMax && cmnd[tau + 1] < cmnd[tau]) tau++;
        tauEst = tau;
        break;
      }
    }
    if (tauEst < 0) {
      let best = tauMin;
      for (let tau = tauMin + 1; tau <= tauMax; tau++) {
        if (cmnd[tau] < cmnd[best]) best = tau;
      }
      tauEst = best;
    }

    const confidence = cmnd[tauEst];
    if (confidence > CONF_LIMIT) {
      this.port.postMessage({ type: 'pitch', freq: 0, confidence, rms });
      return;
    }

    // Step 4: parabolic interpolation on the coarse curve.
    const tauDec = parabolic(cmnd, tauEst, tauMin, tauMax);

    // Step 5: refine at the full sample rate around dec * tauDec. With dec == 1
    // the coarse pass already ran at full rate and this simply polishes it.
    const freq = this.refine(tauDec * this.dec);

    this.port.postMessage({ type: 'pitch', freq, confidence, rms });
  }

  /** Minimise the raw squared-difference function near `centre` at full rate. */
  refine(centre) {
    const span = this.dec + 1;
    const lo = Math.max(1, Math.round(centre) - span);
    const hi = Math.min(this.tauMaxFull, Math.round(centre) + span);
    if (hi - lo < 2) return sampleRate / centre;

    const buf = this.fullBuf;
    const base = this.fullLen - W_FULL - this.tauMaxFull;
    const d = this.refineScratch
      || (this.refineScratch = new Float32Array(4 * this.dec + 8));
    let bestIdx = 0;
    let bestVal = Infinity;

    for (let tau = lo; tau <= hi; tau++) {
      let sum = 0;
      for (let j = 0; j < W_FULL; j++) {
        const diff = buf[base + j] - buf[base + j + tau];
        sum += diff * diff;
      }
      const idx = tau - lo;
      d[idx] = sum;
      if (sum < bestVal) { bestVal = sum; bestIdx = idx; }
    }

    const refined = parabolic(d, bestIdx, 0, hi - lo) + lo;
    return refined > 0 ? sampleRate / refined : 0;
  }
}

/** Sub-sample minimum of `arr` around integer index `t`, clamped to [lo, hi]. */
function parabolic(arr, t, lo, hi) {
  if (t <= lo || t >= hi) return t;
  const s0 = arr[t - 1], s1 = arr[t], s2 = arr[t + 1];
  const denom = 2 * (2 * s1 - s2 - s0);
  if (denom === 0) return t;
  const shift = (s2 - s0) / denom;
  return Math.abs(shift) > 1 ? t : t + shift;
}

registerProcessor('yin-processor', YinProcessor);
