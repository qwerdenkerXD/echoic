const KEY = 'echoic.settings.v1';

export const PRESETS = {
  bassoon:     { label: 'Bassoon',            low: 34, high: 72, flats: true  }, // Bb1 - C5
  bassoonExt:  { label: 'Bassoon (extended)', low: 34, high: 76, flats: true  }, // Bb1 - E5
  voiceLow:    { label: 'Voice (low)',        low: 40, high: 64, flats: false }, // E2 - E4
  voiceHigh:   { label: 'Voice (high)',       low: 55, high: 79, flats: false }, // G3 - G5
  wide:        { label: 'Chromatic (wide)',   low: 36, high: 84, flats: false }, // C2 - C6
};

export const DEFAULTS = {
  preset: 'bassoon',
  lowMidi: 34,
  highMidi: 72,
  exactOctave: true,          // your choice; the toggle is in Settings
  toleranceCents: 50,         // 50 == "nearest note wins"
  a4: 440,
  flats: true,
  timbre: 'warm',
  volume: 0.9,
  toneSeconds: 1.6,
  autoReplaySeconds: 8,       // 0 disables
  showTargetName: false,      // see README: hiding this is the whole point
  showLiveNote: false,
  successSound: true,
  mainsHz: 50,
  sensitivity: 4,
  stableFrames: 5,          // window size for the median hold test; odd is cleaner
  diagnostics: false,
};

export function loadSettings() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { stored = {}; }
  return { ...DEFAULTS, ...stored };
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

export function resetSettings() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  return { ...DEFAULTS };
}
