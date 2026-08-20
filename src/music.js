// Note math. Ported from RustTuner/src/note.rs (same MIDI/cents formulas).

export const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** MIDI number -> frequency in Hz, for a given A4 reference. */
export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

/** Frequency -> fractional MIDI number (69.0 == A4). */
export function freqToMidi(freq, a4 = 440) {
  return 69 + 12 * Math.log2(freq / a4);
}

/** Signed cents from `freq` to the nearest equal-tempered note. */
export function centsOff(freq, a4 = 440) {
  const m = freqToMidi(freq, a4);
  return (m - Math.round(m)) * 100;
}

/** "Bb1", "F#3", ... */
export function midiName(midi, flats = true) {
  const names = flats ? FLAT : SHARP;
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return names[pc] + octave;
}

/** Pitch class only: "Bb", "F#", ... */
export function midiPitchClass(midi, flats = true) {
  const names = flats ? FLAT : SHARP;
  return names[((midi % 12) + 12) % 12];
}

/**
 * Does a detected frequency count as the target note?
 * `exactOctave` false compares pitch classes only.
 * `toleranceCents` is the half-width of the accept window; 50 == "nearest note wins".
 */
export function matchesTarget(freq, targetMidi, { a4 = 440, exactOctave = true, toleranceCents = 50 } = {}) {
  if (!(freq > 0)) return null;
  const m = freqToMidi(freq, a4);
  let ref = targetMidi;
  if (!exactOctave) {
    // Snap the target into the octave nearest the detected pitch.
    ref = targetMidi + 12 * Math.round((m - targetMidi) / 12);
  }
  const cents = (m - ref) * 100;
  return { ok: Math.abs(cents) <= toleranceCents, cents, refMidi: ref };
}
