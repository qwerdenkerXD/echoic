/**
 * The app does not get to choose its sample rate. Desktop and iOS hand out
 * 44.1 or 48 kHz, but an Android device may open the microphone at 16 kHz, and
 * a browser may resample anywhere in between. Decimation and the anti-alias
 * cutoff are therefore derived from the rate; this checks the derivation holds
 * across everything a real device might hand us.
 */
import { bassoonSignal, detect, loadProcessor, decimationFor, lowpassFor } from './lib/yin-harness.mjs';

const RATES = [8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000];
const NOTES = [['Bb1', 34], ['G2', 43], ['D3', 50], ['A3', 57], ['C5', 72]];
const m2f = (m) => 440 * Math.pow(2, (m - 69) / 12);
const cents = (f, t) => 1200 * Math.log2(f / t);

let fails = 0;

console.log('rate    dec  decRate   LPcut  LP/Nyq   W/tauMax   fMin    fMax  window');
for (const sr of RATES) {
  const proc = loadProcessor(sr);
  const info = proc.port.out.find((m) => m.type === 'ready');
  const dec = decimationFor(sr);
  const decRate = sr / dec;
  const cut = lowpassFor(sr);
  const ratio = cut / (decRate / 2);
  const wOverTau = 1024 / Math.min(1023, Math.ceil(decRate / 52));
  // Aliasing guard: the cutoff must sit below the decimated Nyquist.
  if (ratio >= 1) { console.log(`  ALIASING RISK at ${sr}`); fails++; }
  console.log(
    `${String(sr).padStart(6)} ${String(dec).padStart(4)} ${String(Math.round(decRate)).padStart(8)}` +
    ` ${String(Math.round(cut)).padStart(7)} ${ratio.toFixed(2).padStart(7)} ${wOverTau.toFixed(1).padStart(10)}` +
    ` ${info.fMin.toFixed(1).padStart(6)} ${info.fMax.toFixed(0).padStart(7)} ${info.windowMs.toFixed(0).padStart(5)}ms`);
}

console.log('\nDetection accuracy at each rate (synthetic bassoon, 70 Hz mic highpass):');
console.log('rate     ' + NOTES.map(([n]) => n.padStart(9)).join(''));
for (const sr of RATES) {
  const cellText = [];
  for (const [, midi] of NOTES) {
    const target = m2f(midi);
    // Skip notes the rate genuinely cannot represent well.
    if (target > sr / 2 * 0.4) { cellText.push('      n/a'); continue; }
    const sig = bassoonSignal(target, sr, 0.9, { micHighpass: 70, noise: 0.01 });
    const res = detect(sig, sr, { notchHz: 50 }).slice(3).filter((r) => r.freq > 0);
    if (!res.length) { cellText.push('     NONE'); fails++; continue; }
    const med = res.map((r) => r.freq).sort((a, b) => a - b)[Math.floor(res.length / 2)];
    const err = cents(med, target);
    const octErr = res.filter((r) => Math.abs(cents(r.freq, target)) > 600).length;
    if (Math.abs(err) > 10 || octErr > 0) fails++;
    cellText.push(`${err.toFixed(1).padStart(7)}c${octErr ? '!' : ' '}`);
  }
  console.log(String(sr).padStart(6) + '  ' + cellText.join(''));
}

console.log(fails
  ? `\n${fails} sample-rate problem(s) -- values over 10 cents, octave errors (!) or NONE`
  : '\nevery sample rate detects every note within 10 cents, no octave errors');
process.exit(fails ? 1 : 0);
