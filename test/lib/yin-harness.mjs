import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const src = fs.readFileSync(ROOT + '/src/yin-processor.js', 'utf8');

// ---- Minimal AudioWorklet shim -------------------------------------------
class MessagePortShim {
  constructor() { this.onmessage = null; this.out = []; }
  postMessage(m) { this.out.push(m); }
}
class AudioWorkletProcessorShim {
  constructor() { this.port = new MessagePortShim(); }
}

/** Mirrors src/detector.js so the harness builds the same graph the app does. */
export const decimationFor = (sr) => Math.max(1, Math.round(sr / 12000));
export const lowpassFor = (sr) => Math.min(3400, (sr / decimationFor(sr)) * 0.31);

export function loadProcessor(sampleRate, dec = decimationFor(sampleRate)) {
  let Klass = null;
  const registerProcessor = (_name, k) => { Klass = k; };
  const fn = new Function(
    'sampleRate', 'registerProcessor', 'AudioWorkletProcessor',
    src + '\n//# sourceURL=yin-processor.js'
  );
  fn(sampleRate, registerProcessor, AudioWorkletProcessorShim);
  return new Klass({ processorOptions: { dec } });
}

// ---- RBJ biquad, mirrors what detector.js puts in front of the worklet ----
function biquadLowpass(fc, sr, Q = 0.707) {
  const w0 = 2 * Math.PI * fc / sr, cw = Math.cos(w0), sw = Math.sin(w0);
  const alpha = sw / (2 * Q);
  const b0 = (1 - cw) / 2, b1 = 1 - cw, b2 = (1 - cw) / 2;
  const a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha;
  return { b0: b0/a0, b1: b1/a0, b2: b2/a0, a1: a1/a0, a2: a2/a0, x1:0, x2:0, y1:0, y2:0 };
}
function biquadHighpass(fc, sr, Q = 0.707) {
  const w0 = 2 * Math.PI * fc / sr, cw = Math.cos(w0), sw = Math.sin(w0);
  const alpha = sw / (2 * Q);
  const b0 = (1 + cw) / 2, b1 = -(1 + cw), b2 = (1 + cw) / 2;
  const a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha;
  return { b0: b0/a0, b1: b1/a0, b2: b2/a0, a1: a1/a0, a2: a2/a0, x1:0, x2:0, y1:0, y2:0 };
}
function runBiquad(s, x) {
  const y = s.b0*x + s.b1*s.x1 + s.b2*s.x2 - s.a1*s.y1 - s.a2*s.y2;
  s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y;
  return y;
}

// ---- Synthetic bassoon ---------------------------------------------------
// Weak fundamental, strong 2nd-5th, formants ~440 and ~1180 Hz. Optionally
// passed through a phone-mic style highpass to model the fundamental loss.
export function bassoonSignal(f0, sr, seconds, { micHighpass = 0, noise = 0, seed = 1 } = {}) {
  const n = Math.floor(sr * seconds);
  const out = new Float32Array(n);
  const nyq = sr / 2;
  const parts = [];
  for (let k = 1; k * f0 < nyq * 0.9 && k <= 40; k++) {
    const f = k * f0;
    const res = (fc, q) => 1 / Math.sqrt(1 + Math.pow((f / fc - fc / f) / q, 2));
    let a = (res(440, 0.6) + 0.7 * res(1180, 0.5) + 0.2) / Math.pow(k, 0.7);
    a *= 1 / (1 + Math.pow(f / 2600, 2));
    if (k === 1) a *= 0.35;              // bassoon: weak fundamental
    parts.push({ f, a, phase: (k * 1.7) % (2 * Math.PI) });
  }
  const norm = parts.reduce((s, p) => s + p.a, 0);
  let rnd = seed;
  const rand = () => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return rnd / 0x7fffffff * 2 - 1; };
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (const p of parts) v += p.a * Math.sin(2 * Math.PI * p.f * i / sr + p.phase);
    out[i] = v / norm * 0.7 + (noise ? rand() * noise : 0);
  }
  if (micHighpass > 0) {
    const h1 = biquadHighpass(micHighpass, sr), h2 = biquadHighpass(micHighpass, sr);
    for (let i = 0; i < n; i++) out[i] = runBiquad(h2, runBiquad(h1, out[i]));
  }
  return out;
}

// ---- Feed a signal through the graph + processor --------------------------
function biquadNotch(fc, sr, Q = 8) {
  const w0 = 2 * Math.PI * fc / sr, cw = Math.cos(w0), sw = Math.sin(w0);
  const alpha = sw / (2 * Q);
  const b0 = 1, b1 = -2 * cw, b2 = 1;
  const a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha;
  return { b0: b0/a0, b1: b1/a0, b2: b2/a0, a1: a1/a0, a2: a2/a0, x1:0, x2:0, y1:0, y2:0 };
}

/** `notchHz` > 0 inserts the mains notch, matching detector.js's real graph. */
export function detect(signal, sr, { notchHz = 0 } = {}) {
  const proc = loadProcessor(sr);
  const cutoff = lowpassFor(sr);
  const hp = biquadHighpass(30, sr);
  const notch = notchHz > 0 ? biquadNotch(notchHz, sr) : null;
  const lp = [biquadLowpass(cutoff, sr), biquadLowpass(cutoff, sr), biquadLowpass(cutoff, sr)];
  const results = [];
  const QUANTUM = 128;
  for (let off = 0; off + QUANTUM <= signal.length; off += QUANTUM) {
    const q = new Float32Array(QUANTUM);
    for (let i = 0; i < QUANTUM; i++) {
      let v = runBiquad(hp, signal[off + i]);
      if (notch) v = runBiquad(notch, v);
      for (const s of lp) v = runBiquad(s, v);
      q[i] = v;
    }
    proc.process([[q]]);
    while (proc.port.out.length) {
      const m = proc.port.out.shift();
      if (m.type === 'pitch') results.push(m);
      if (m.type === 'ready') results.meta = m;
    }
  }
  return results;
}
