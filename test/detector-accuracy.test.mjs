import { bassoonSignal, detect, loadProcessor } from './lib/yin-harness.mjs';

const NOTES = [
  ['Bb1', 34], ['C2', 36], ['E2', 40], ['G2', 43], ['Bb2', 46], ['D3', 50],
  ['F3', 53], ['A3', 57], ['C4', 60], ['E4', 64], ['G4', 67], ['Bb4', 70], ['C5', 72],
];
const midiToFreq = (m, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);
const centsErr = (f, target) => 1200 * Math.log2(f / target);

for (const sr of [48000, 44100]) {
  const meta = loadProcessor(sr);
  meta.port.out.forEach(m => {
    if (m.type === 'ready') console.log(`\n=== sr=${sr} | decimated=${m.decimatedRate.toFixed(0)} Hz | detects ${m.fMin.toFixed(1)}-${m.fMax.toFixed(0)} Hz | window ${m.windowMs.toFixed(0)} ms ===`);
  });
  console.log('note    target      median-f0   err(cents)  conf   frames  bad');
  for (const [name, midi] of NOTES) {
    const f0 = midiToFreq(midi);
    const sig = bassoonSignal(f0, sr, 0.9, { micHighpass: 70, noise: 0.004 });
    const res = detect(sig, sr).slice(3);   // drop buffer fill-up frames
    const freqs = res.map(r => r.freq).filter(f => f > 0).sort((a, b) => a - b);
    if (!freqs.length) { console.log(`${name.padEnd(7)} ${f0.toFixed(2).padStart(8)}   NO DETECTION`); continue; }
    const med = freqs[Math.floor(freqs.length / 2)];
    const conf = res.map(r => r.confidence).sort((a,b)=>a-b)[Math.floor(res.length/2)];
    const bad = res.filter(r => r.freq > 0 && Math.abs(centsErr(r.freq, f0)) > 50).length;
    const err = centsErr(med, f0);
    const flag = Math.abs(err) > 15 || bad > 0 ? '  <-- CHECK' : '';
    console.log(`${name.padEnd(7)} ${f0.toFixed(2).padStart(8)}   ${med.toFixed(2).padStart(9)}   ${err.toFixed(1).padStart(9)}  ${conf.toFixed(3)}  ${String(res.length).padStart(6)}  ${String(bad).padStart(3)}${flag}`);
  }
}
