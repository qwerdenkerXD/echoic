/**
 * Reference tone synthesis.
 *
 * A phone speaker cannot reproduce 58 Hz, so a sine wave for a low bassoon note
 * would be inaudible. The warm timbre is additive with a deliberately weak
 * fundamental and strong upper partials, roughly matching a bassoon's own
 * spectrum: the speaker reproduces the harmonics and the ear reconstructs the
 * missing fundamental, so the pitch reads correctly anyway.
 */

const MAX_HARMONICS = 48;

export class ToneEngine {
  constructor(ctx) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(ctx.destination);
    this.voices = new Set();
    this.waveCache = new Map();
  }

  setVolume(v) {
    this.master.gain.setTargetAtTime(Math.max(0, Math.min(1, v)), this.ctx.currentTime, 0.01);
  }

  /** Formant-shaped harmonic series for a given fundamental. */
  _wave(f0) {
    const key = Math.round(f0 * 4);
    if (this.waveCache.has(key)) return this.waveCache.get(key);

    const nyquist = this.ctx.sampleRate / 2;
    const count = Math.min(MAX_HARMONICS, Math.floor((nyquist * 0.9) / f0));
    const real = new Float32Array(count + 1);
    const imag = new Float32Array(count + 1);

    const res = (f, fc, q) => 1 / Math.sqrt(1 + Math.pow(f / fc - fc / f, 2) / (q * q));

    for (let k = 1; k <= count; k++) {
      const f = k * f0;
      let a = (res(f, 440, 0.6) + 0.7 * res(f, 1180, 0.5) + 0.2) / Math.pow(k, 0.7);
      a *= 1 / (1 + Math.pow(f / 2600, 2));
      // Weak fundamental: bassoon-like, and it is the part the speaker loses anyway.
      if (k === 1) a *= 0.35;
      imag[k] = a;
    }

    let sum = 0;
    for (let k = 1; k <= count; k++) sum += imag[k];
    if (sum > 0) for (let k = 1; k <= count; k++) imag[k] /= sum;

    const wave = this.ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    this.waveCache.set(key, wave);
    return wave;
  }

  /**
   * Play `freq` for `seconds`. Resolves once the tone has fully decayed.
   * `timbre` is 'warm' (default) or 'sine'.
   */
  play(freq, { seconds = 1.6, timbre = 'warm' } = {}) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.02;
    const attack = 0.035;
    const release = 0.18;
    const end = t0 + seconds;

    const osc = ctx.createOscillator();
    if (timbre === 'sine') osc.type = 'sine';
    else osc.setPeriodicWave(this._wave(freq));
    osc.frequency.setValueAtTime(freq, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(1, t0 + attack);
    env.gain.setValueAtTime(1, end);
    env.gain.linearRampToValueAtTime(0.0001, end + release);

    osc.connect(env).connect(this.master);
    osc.start(t0);
    osc.stop(end + release + 0.02);

    const voice = { osc, env };
    this.voices.add(voice);

    return new Promise((resolve) => {
      osc.onended = () => {
        this.voices.delete(voice);
        try { env.disconnect(); } catch { /* already gone */ }
        resolve();
      };
    });
  }

  /** Cut every sounding tone with a short fade, so nothing clicks. */
  stopAll() {
    const now = this.ctx.currentTime;
    for (const { osc, env } of this.voices) {
      try {
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(env.gain.value, now);
        env.gain.linearRampToValueAtTime(0.0001, now + 0.03);
        osc.stop(now + 0.05);
      } catch { /* already stopped */ }
    }
  }

  /** Deliberately unmusical confirmation blip, well above the drill range. */
  blip(ok = true) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(ok ? 1760 : 320, t0);
    osc.frequency.exponentialRampToValueAtTime(ok ? 2640 : 240, t0 + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.28, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + 0.2);
  }
}
