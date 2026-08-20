import { bassoonSignal, detect } from './lib/yin-harness.mjs';
const SR = 48000;
const midiToFreq = (m, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);
const cents = (f, t) => 1200 * Math.log2(f / t);

function summarise(label, sig, target) {
  const res = detect(sig, SR).slice(3);
  const voiced = res.filter(r => r.freq > 0);
  if (!voiced.length) return console.log(`${label.padEnd(34)} NO DETECTION (${res.length} frames)`);
  const fs = voiced.map(r => r.freq).sort((a,b)=>a-b);
  const med = fs[Math.floor(fs.length/2)];
  const bad = voiced.filter(r => Math.abs(cents(r.freq, target)) > 50).length;
  const oct = voiced.filter(r => { const c = Math.abs(cents(r.freq, target)); return c > 1000 && c < 1400; }).length;
  console.log(`${label.padEnd(34)} med ${med.toFixed(2).padStart(8)} Hz  err ${cents(med,target).toFixed(1).padStart(7)}c  voiced ${voiced.length}/${res.length}  >50c:${bad}  octErr:${oct}`);
}

console.log('--- noise robustness (G2 = 98 Hz, mic HP 70 Hz) ---');
for (const nz of [0.005, 0.02, 0.05, 0.12, 0.25]) {
  summarise(`noise ${nz}`, bassoonSignal(98, SR, 0.9, { micHighpass: 70, noise: nz }), 98);
}

console.log('\n--- detuned notes: does the cents readout track? ---');
for (const off of [-45, -25, -10, 0, 10, 25, 45]) {
  const t = midiToFreq(43) * Math.pow(2, off / 1200);
  const res = detect(bassoonSignal(t, SR, 0.8, { micHighpass: 70, noise: 0.01 }), SR).slice(3)
    .filter(r => r.freq > 0).map(r => r.freq).sort((a,b)=>a-b);
  const med = res[Math.floor(res.length/2)];
  console.log(`  played ${String(off).padStart(3)}c off G2 -> measured ${cents(med, midiToFreq(43)).toFixed(1).padStart(6)}c  (err ${(cents(med, midiToFreq(43)) - off).toFixed(2)}c)`);
}

console.log('\n--- quiet playing (amplitude scaled) ---');
for (const amp of [1, 0.3, 0.1, 0.03, 0.01]) {
  const s = bassoonSignal(116.54, SR, 0.9, { micHighpass: 70, noise: 0.003 });
  for (let i = 0; i < s.length; i++) s[i] *= amp;
  const res = detect(s, SR).slice(3);
  const v = res.filter(r => r.freq > 0);
  const rms = res.length ? res[res.length-1].rms : 0;
  const med = v.length ? v.map(r=>r.freq).sort((a,b)=>a-b)[Math.floor(v.length/2)] : 0;
  console.log(`  amp ${String(amp).padEnd(5)} rms ${rms.toFixed(5)}  ->  ${med ? med.toFixed(2)+' Hz  err '+cents(med,116.54).toFixed(1)+'c' : 'none'}  voiced ${v.length}/${res.length}`);
}

console.log('\n--- vibrato (+/-30 cents at 5 Hz, D3) ---');
{
  const f0 = midiToFreq(50), n = Math.floor(SR*0.9), s = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const f = f0 * Math.pow(2, (0.30 * Math.sin(2*Math.PI*5*i/SR)) / 12);
    ph += 2*Math.PI*f/SR;
    s[i] = 0.3*Math.sin(ph) + 0.5*Math.sin(2*ph) + 0.35*Math.sin(3*ph) + 0.2*Math.sin(4*ph) + 0.1*Math.sin(5*ph);
  }
  summarise('  vibrato D3', s, f0);
}

console.log('\n--- FALSE POSITIVE checks (must report unvoiced / be gated) ---');
console.log('    (this file exercises the worklet WITHOUT the input filters; the mains-hum\n     row is expected to fail here and is fixed in mains-notch.test.mjs)');
{
  const n = Math.floor(SR*0.9);
  const silence = new Float32Array(n);
  summarise('  digital silence', silence, 100);
  const noise = new Float32Array(n);
  let r = 7; const rnd = () => { r = (r*1103515245+12345)&0x7fffffff; return r/0x7fffffff*2-1; };
  for (let i=0;i<n;i++) noise[i] = rnd()*0.15;
  const res = detect(noise, SR).slice(3);
  const v = res.filter(x=>x.freq>0);
  console.log(`  white noise: voiced ${v.length}/${res.length}  medianConf ${res.map(x=>x.confidence).sort((a,b)=>a-b)[Math.floor(res.length/2)].toFixed(3)}  rms ${res[0].rms.toFixed(4)}`);
  const room = new Float32Array(n);
  for (let i=0;i<n;i++) room[i] = rnd()*0.02 + 0.01*Math.sin(2*Math.PI*50*i/SR);  // mains hum + hiss
  const rr = detect(room, SR).slice(3);
  const rv = rr.filter(x=>x.freq>0);
  console.log(`  room hiss + 50 Hz hum: voiced ${rv.length}/${rr.length}  ${rv.length? 'median '+rv.map(x=>x.freq).sort((a,b)=>a-b)[Math.floor(rv.length/2)].toFixed(1)+' Hz':''}  rms ${rr[0].rms.toFixed(4)}`);
}
