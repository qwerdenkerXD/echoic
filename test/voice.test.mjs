/**
 * Does the Voice preset actually work?
 *
 * Voice is not a bassoon: the fundamental is strong, the formants move with the
 * vowel, and singers add vibrato, jitter and a scooped onset. This models a
 * source-filter voice and then replays the app's real matching rule -- a note
 * must stay inside tolerance for `stableFrames` consecutive frames -- to answer
 * the only question that matters: would the round have advanced?
 */
import { detect } from './lib/yin-harness.mjs';

const SR = 48000;
const m2f = (m, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);
const f2m = (f, a4 = 440) => 69 + 12 * Math.log2(f / a4);
const cents = (f, t) => 1200 * Math.log2(f / t);

// Vowel formants, male / female (Hz)
const VOWELS = {
  a: { m: [730, 1090, 2440], f: [850, 1220, 2810] },
  i: { m: [270, 2290, 3010], f: [310, 2790, 3310] },
  u: { m: [300, 870, 2240],  f: [370, 950, 2670] },
};

/** Source-filter voice: glottal harmonics shaped by formants, with vibrato,
 *  jitter, shimmer, breath noise and an optional scooped onset. */
function voice(f0, { seconds = 1.2, vowel = 'a', sex = 'm', vibratoCents = 0,
                     vibratoHz = 5.5, jitter = 0.006, shimmer = 0.04,
                     breath = 0.006, scoopCents = 0, seed = 3, amp = 0.35 } = {}) {
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n);
  const F = VOWELS[vowel][sex];
  let r = seed;
  const rand = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff * 2 - 1; };

  const nyq = SR / 2;
  const kMax = Math.min(60, Math.floor(nyq * 0.9 / f0));
  const amps = [];
  for (let k = 1; k <= kMax; k++) {
    const f = k * f0;
    let a = 1 / Math.pow(k, 1.05);                       // glottal spectral tilt
    for (let i = 0; i < F.length; i++) {
      const bw = 70 + i * 40;
      a *= 1 + (i === 0 ? 3.2 : i === 1 ? 2.2 : 1.2) / (1 + Math.pow((f - F[i]) / bw, 2));
    }
    a *= 1 / (1 + Math.pow(f / 3200, 2));
    amps.push(a);
  }
  const norm = amps.reduce((s, a) => s + a, 0);

  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let f = f0;
    if (vibratoCents) f *= Math.pow(2, (vibratoCents / 100) * Math.sin(2 * Math.PI * vibratoHz * t) / 12);
    if (scoopCents && t < 0.18) f *= Math.pow(2, (scoopCents / 100) * (1 - t / 0.18) / 12);
    f *= 1 + jitter * rand();                             // period-to-period jitter
    phase += 2 * Math.PI * f / SR;
    let v = 0;
    for (let k = 1; k <= kMax; k++) v += amps[k - 1] * Math.sin(k * phase);
    v = v / norm * (1 + shimmer * rand());
    out[i] = v * amp + rand() * breath;
  }
  // phone-mic style highpass
  const hp = (fc) => { const w0 = 2*Math.PI*fc/SR, cw = Math.cos(w0), sw = Math.sin(w0), al = sw/1.414;
    const a0 = 1+al; return { b0:(1+cw)/2/a0, b1:-(1+cw)/a0, b2:(1+cw)/2/a0, a1:-2*cw/a0, a2:(1-al)/a0, x1:0,x2:0,y1:0,y2:0 }; };
  const h1 = hp(70), h2 = hp(70);
  const run = (s, x) => { const y = s.b0*x + s.b1*s.x1 + s.b2*s.x2 - s.a1*s.y1 - s.a2*s.y2;
    s.x2=s.x1; s.x1=x; s.y2=s.y1; s.y1=y; return y; };
  for (let i = 0; i < n; i++) out[i] = run(h2, run(h1, out[i]));
  return out;
}

/** Replay the app's gate + hold rule exactly as src/app.js implements it:
 *  the median of the last `stableFrames` in-window detections must sit inside
 *  tolerance, and their spread must stay under MAX_SPREAD_CENTS. */
function wouldMatch(frames, targetMidi, { tolerance = 50, stableFrames = 5, sensitivity = 4 } = {}) {
  const MAX_MISSES = 2, MAX_SPREAD = 300;
  let floor = 0.002, misses = 0, recent = [], hits = 0, best = 0;
  for (const p of frames) {
    if (p.rms < floor) floor = floor * 0.9 + p.rms * 0.1; else floor *= 1.0005;
    floor = Math.min(0.05, Math.max(0.0005, floor));
    const loud = p.rms > Math.max(0.003, floor * sensitivity);
    const clear = p.freq > 0 && p.confidence < 0.25;
    if (!loud || !clear) {
      if (++misses > MAX_MISSES) { recent = []; misses = 0; }
      continue;
    }
    misses = 0;
    recent.push((f2m(p.freq) - targetMidi) * 100);
    if (recent.length > stableFrames) recent.shift();
    best = Math.max(best, recent.filter((c) => Math.abs(c) <= tolerance).length);
    if (recent.length < stableFrames) continue;
    const sorted = [...recent].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (Math.abs(median) <= tolerance && sorted[sorted.length - 1] - sorted[0] <= MAX_SPREAD) hits++;
  }
  return { matched: hits > 0, longestRun: best };
}

/** Prepend a second of room tone, as every real listening phase has. */
function withRoomTone(sig, level = 0.004, seconds = 1.0) {
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n + sig.length);
  let r = 11;
  const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff * 2 - 1; };
  for (let i = 0; i < n; i++) out[i] = rnd() * level;
  out.set(sig, n);
  return out;
}

let fails = 0;
const report = (label, midi, sig, opts = {}) => {
  const frames = detect(sig, SR, { notchHz: 50 }).slice(3);
  const voiced = frames.filter(f => f.freq > 0);
  const target = m2f(midi);
  const med = voiced.length ? voiced.map(f => f.freq).sort((a,b)=>a-b)[Math.floor(voiced.length/2)] : 0;
  const { matched, longestRun } = wouldMatch(frames, midi, opts);
  const expect = opts.expect !== undefined ? opts.expect : true;
  const ok = matched === expect;
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(38)} ` +
    `${med ? med.toFixed(1).padStart(6) + ' Hz ' + cents(med, target).toFixed(0).padStart(4) + 'c' : '   none    '}` +
    `  run ${String(longestRun).padStart(2)}  ${matched ? 'MATCH' : 'no match'}`);
};

console.log('--- male range, sustained vowels (Voice (low) preset: E2-E4) ---');
for (const [name, midi] of [['E2', 40], ['A2', 45], ['D3', 50], ['A3', 57], ['E4', 64]]) {
  for (const vowel of ['a', 'i', 'u']) {
    report(`${name} /${vowel}/`, midi, voice(m2f(midi), { vowel, sex: 'm' }));
  }
}

console.log('\n--- female / high range (Voice (high) preset: G3-G5) ---');
for (const [name, midi] of [['G3', 55], ['C4', 60], ['G4', 67], ['C5', 72], ['G5', 79]]) {
  report(`${name} /a/`, midi, voice(m2f(midi), { vowel: 'a', sex: 'f' }));
}

console.log('\n--- singer behaviour: vibrato, scooped onset, heavy jitter ---');
report('D3 vibrato +/-30c',       50, voice(m2f(50), { vibratoCents: 30 }));
report('D3 vibrato +/-50c',       50, voice(m2f(50), { vibratoCents: 50 }));
report('D3 vibrato +/-80c (wide)',50, voice(m2f(50), { vibratoCents: 80 }));
report('D3 vibrato +/-120c [neg]',50, voice(m2f(50), { vibratoCents: 120 }), { expect: false });
report('A3 scoop up from -200c',  57, voice(m2f(57), { scoopCents: -200 }));
report('A3 heavy jitter 2%',      57, voice(m2f(57), { jitter: 0.02 }));
report('A3 breathy (noise 0.05)', 57, voice(m2f(57), { breath: 0.05 }));
// A real round always has room tone before the note, which is what lets the
// noise floor adapt. Prepending it is not a kindness to the test; it is the
// actual signal the app sees.
report('E2 quiet (amp 0.05), room tone first', 40, withRoomTone(voice(m2f(40), { amp: 0.05 })));
report('E2 very quiet (amp 0.03), room tone',  40, withRoomTone(voice(m2f(40), { amp: 0.03 })), { sensitivity: 1.5 });

console.log('\n--- negative controls: must NOT match ---');
report('target D3, sang C#3 [neg]', 50, voice(m2f(49), { vowel: 'a' }), { expect: false });
report('target D3, sang Eb3 [neg]', 50, voice(m2f(51), { vowel: 'a' }), { expect: false });
report('target D3, sang D4  [neg]', 50, voice(m2f(62), { vowel: 'a' }), { expect: false });

console.log(fails ? `\n${fails} voice case(s) FAILED` : '\nall voice cases behaved as expected');
process.exit(fails ? 1 : 0);
