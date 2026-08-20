import { midiToFreq, freqToMidi, centsOff, midiName, midiPitchClass, matchesTarget }
  from '../src/music.js';

let fail = 0;
const eq = (label, got, want, tol = 1e-9) => {
  const ok = typeof want === 'number' ? Math.abs(got - want) <= tol : got === want;
  if (!ok) { console.log(`  FAIL ${label}: got ${got}, want ${want}`); fail++; }
};

console.log('note math');
eq('A4 = 440', midiToFreq(69), 440, 1e-9);
eq('Bb1 = 58.27', midiToFreq(34), 58.2705, 1e-3);
eq('C5 = 523.25', midiToFreq(72), 523.2511, 1e-3);
eq('A4 @443', midiToFreq(69, 443), 443, 1e-9);
eq('roundtrip 34', freqToMidi(midiToFreq(34)), 34, 1e-9);
eq('name 34 flats', midiName(34, true), 'Bb1');
eq('name 34 sharps', midiName(34, false), 'A#1');
eq('name 60', midiName(60, true), 'C4');
eq('name 21', midiName(21, true), 'A0');
eq('pc 34', midiPitchClass(34, true), 'Bb');
eq('centsOff exact', centsOff(440), 0, 1e-9);
eq('centsOff +20c', centsOff(440 * Math.pow(2, 20/1200)), 20, 1e-6);
eq('centsOff -49c', centsOff(440 * Math.pow(2, -49/1200)), -49, 1e-6);

console.log('exact-octave matching (target Bb1 = midi 34)');
const T = 34, f = (m, c = 0) => midiToFreq(m) * Math.pow(2, c / 1200);
eq('exact on-pitch',   matchesTarget(f(T),        T, { exactOctave: true }).ok, true);
eq('exact +40c ok',    matchesTarget(f(T, 40),    T, { exactOctave: true }).ok, true);
eq('exact +60c no',    matchesTarget(f(T, 60),    T, { exactOctave: true }).ok, false);
eq('exact octave up no', matchesTarget(f(T + 12), T, { exactOctave: true }).ok, false);
eq('exact semitone no',  matchesTarget(f(T + 1),  T, { exactOctave: true }).ok, false);
eq('tight tol 20c: +30c no', matchesTarget(f(T, 30), T, { exactOctave: true, toleranceCents: 20 }).ok, false);
eq('tight tol 20c: +15c ok', matchesTarget(f(T, 15), T, { exactOctave: true, toleranceCents: 20 }).ok, true);

console.log('any-octave matching');
eq('any octave up ok',    matchesTarget(f(T + 12), T, { exactOctave: false }).ok, true);
eq('any 2 octaves up ok', matchesTarget(f(T + 24), T, { exactOctave: false }).ok, true);
eq('any octave down ok',  matchesTarget(f(T - 12), T, { exactOctave: false }).ok, true);
eq('any semitone no',     matchesTarget(f(T + 13), T, { exactOctave: false }).ok, false);
eq('any tritone no',      matchesTarget(f(T + 6),  T, { exactOctave: false }).ok, false);
eq('any octave+40c ok',   matchesTarget(f(T + 12, 40), T, { exactOctave: false }).ok, true);

console.log('a4 reference is honoured');
eq('443 tuning, note played at 443-scale', matchesTarget(midiToFreq(T, 443), T, { a4: 443 }).ok, true);
eq('443 target vs 440 playing still within 12c', Math.abs(matchesTarget(midiToFreq(T, 440), T, { a4: 443 }).cents) < 15, true);

console.log('guards');
eq('zero freq -> null', matchesTarget(0, T), null);
eq('negative -> null', matchesTarget(-5, T), null);

console.log(fail ? `\n${fail} FAILURE(S)` : '\nall music.js assertions passed');
process.exit(fail ? 1 : 0);
