import { midiToFreq, midiName, midiPitchClass, matchesTarget, freqToMidi, centsOff } from './music.js';
import { Detector, requestMicrophone } from './detector.js';
import { ToneEngine } from './tone.js';
import { PRESETS, DEFAULTS, loadSettings, saveSettings, resetSettings } from './settings.js';
import {
  detectPlatform, browserFamily, installHint, installSteps, explainMicError,
  isSecure, isStandalone, micPermissionState, missingOptionalFeatures, audioWorkletSupported,
} from './platform.js';

const $ = (id) => document.getElementById(id);

const PLATFORM = detectPlatform();
const BROWSER = browserFamily();

const MAX_MISSES = 2;          // dead frames tolerated inside a held note
const MAX_SPREAD_CENTS = 300;  // wider than this is a slide, not a note

const state = {
  settings: loadSettings(),
  phase: 'idle',            // idle | prompting | listening | matched | paused
  target: null,             // midi number
  previous: null,
  recent: [],               // cents offsets of the last N usable detections
  misses: 0,
  roundStart: 0,
  replayTimer: null,
  peeked: false,
  session: { rounds: 0, totalMs: 0, peeks: 0, skips: 0 },
};

let ctx = null;
let tone = null;
const detector = new Detector();

// ---------------------------------------------------------------- note choice

function pickTarget() {
  const { lowMidi, highMidi } = state.settings;
  const lo = Math.min(lowMidi, highMidi);
  const hi = Math.max(lowMidi, highMidi);
  const span = hi - lo + 1;
  if (span <= 1) return lo;
  let next;
  do {
    next = lo + Math.floor(Math.random() * span);
  } while (next === state.previous && span > 1);
  return next;
}

// ------------------------------------------------------------------ lifecycle

async function startSession() {
  setStatus('Starting audio…');
  hideStartError();
  try {
    // Create and kick the AudioContext synchronously, before any await, so the
    // autoplay policy still sees the user activation from the tap. resume()
    // is only awaited after the microphone request, which may sit on a dialog.
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      tone = new ToneEngine(ctx);
    }
    const resuming = ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();

    if (!audioWorkletSupported()) {
      throw Object.assign(new Error('AudioWorklet unavailable'), { name: 'NoAudioWorklet' });
    }

    const { stream, relaxed } = await requestMicrophone();
    await resuming;
    tone.setVolume(state.settings.volume);

    const info = await detector.start(ctx, { mainsHz: state.settings.mainsHz, stream });
    applyDetectorSettings();
    detector.onPitch = onPitch;

    $('diag-rate').textContent =
      `${info.sampleRate} Hz /${info.decimation} -> ${info.decimatedRate.toFixed(0)} Hz | ` +
      `${info.fMin.toFixed(1)}-${info.fMax.toFixed(0)} Hz | ${info.windowMs.toFixed(0)} ms window`;
    $('diag-platform').textContent =
      `${PLATFORM}${isStandalone() ? ' (installed)' : ' (browser)'}`;
    const missing = missingOptionalFeatures();
    $('diag-browser').textContent =
      `${BROWSER}${missing.length ? ' — no ' + missing.join(', ') : ' — all optional APIs present'}`;
    $('diag-mic').textContent = relaxed
      ? 'fallback constraints — device audio processing may be active'
      : 'raw (processing disabled)';

    requestWakeLock();
    $('start-screen').hidden = true;
    $('trainer').hidden = false;
    nextRound();
  } catch (err) {
    setStatus('');
    showStartError(err);
  }
}

function hideStartError() {
  $('start-error').hidden = true;
}

/** Render the structured advice, and say plainly what the browser reports. */
async function showStartError(err) {
  const help = (err && err.name === 'NoAudioWorklet')
    ? {
        title: 'This browser cannot run the pitch detector.',
        steps: ['Echoic needs AudioWorklet, which every current browser supports.',
                'Update your browser, or try Chrome, Firefox, Edge or Safari.'],
      }
    : explainMicError(err, {
        platform: PLATFORM,
        standalone: isStandalone(),
        noPromptShown: !!(err && err.noPromptShown),
      });
  $('start-error-title').textContent = help.title;
  const list = $('start-error-steps');
  list.innerHTML = '';
  for (const step of help.steps) {
    const li = document.createElement('li');
    li.textContent = step;
    list.appendChild(li);
  }
  const state = (err && err.name === 'NoAudioWorklet') ? 'unknown' : await micPermissionState();
  if (state !== 'unknown') {
    const li = document.createElement('li');
    li.textContent = `The browser currently reports microphone permission as “${state}”.`;
    list.appendChild(li);
  }
  $('start-error').hidden = false;
}

function applyDetectorSettings() {
  detector.sensitivity = state.settings.sensitivity;
  detector.setMains(state.settings.mainsHz);
}

async function nextRound() {
  clearReplay();
  state.target = pickTarget();
  state.previous = state.target;
  resetHold();
  state.peeked = false;
  setPhase('prompting');
  renderTarget();
  await playTarget();
  if (state.phase !== 'prompting') return;   // paused or skipped mid-tone
  beginListening();
}

async function playTarget() {
  const freq = midiToFreq(state.target, state.settings.a4);
  detector.suspendFor((state.settings.toneSeconds + 0.18) * 1000 + 250);
  setStatus('Listen…');
  await tone.play(freq, { seconds: state.settings.toneSeconds, timbre: state.settings.timbre });
}

function beginListening() {
  setPhase('listening');
  state.roundStart = performance.now();
  setStatus('Now play it');
  scheduleReplay();
}

function scheduleReplay() {
  clearReplay();
  const secs = state.settings.autoReplaySeconds;
  if (!secs) return;
  state.replayTimer = setTimeout(async () => {
    if (state.phase !== 'listening') return;
    setPhase('prompting');
    await playTarget();
    if (state.phase === 'prompting') beginListening();
  }, secs * 1000);
}

function clearReplay() {
  if (state.replayTimer) { clearTimeout(state.replayTimer); state.replayTimer = null; }
}

function onMatched() {
  clearReplay();
  setPhase('matched');
  const ms = performance.now() - state.roundStart;
  state.session.rounds += 1;
  state.session.totalMs += ms;
  if (state.peeked) state.session.peeks += 1;
  renderStats();
  setStatus(`${midiName(state.target, state.settings.flats)} — ${(ms / 1000).toFixed(1)} s`);
  $('target-name').textContent = midiName(state.target, state.settings.flats);
  $('target-name').hidden = false;
  if (state.settings.successSound) tone.blip(true);
  setTimeout(() => { if (state.phase === 'matched') nextRound(); }, 900);
}

function skipRound() {
  if (state.phase === 'idle') return;
  tone.stopAll();
  state.session.skips += 1;
  renderStats();
  nextRound();
}

async function replayNow() {
  if (state.phase === 'idle' || state.phase === 'matched') return;
  clearReplay();
  tone.stopAll();
  setPhase('prompting');
  await playTarget();
  if (state.phase === 'prompting') beginListening();
}

function peek() {
  if (!state.target) return;
  state.peeked = true;
  $('target-name').textContent = midiName(state.target, state.settings.flats);
  $('target-name').hidden = false;
}

function togglePause() {
  if (state.phase === 'paused') {
    setPhase('listening');
    scheduleReplay();
    setStatus('Now play it');
  } else {
    clearReplay();
    tone.stopAll();
    setPhase('paused');
    setStatus('Paused');
  }
  renderPauseButton();
}

// ------------------------------------------------------------------ detection

function onPitch(p) {
  renderMeter(p);
  renderDiagnostics(p);

  if (state.phase !== 'listening') { resetHold(); return; }

  // A short gap is a breath or a bow change, not the end of the note. Only give
  // up on the run after a few consecutive dead frames.
  if (!p.usable) {
    if (++state.misses > MAX_MISSES) resetHold();
    renderLive(null);
    return;
  }
  state.misses = 0;

  const m = matchesTarget(p.freq, state.target, {
    a4: state.settings.a4,
    exactOctave: state.settings.exactOctave,
    toleranceCents: state.settings.toleranceCents,
  });
  renderLive(p, m);
  if (!m) { resetHold(); return; }

  // Judge the *median* of the recent window rather than demanding an unbroken
  // run of in-tolerance frames. Vibrato swings a held note in and out of a
  // 50-cent window many times a second; its median sits right on the note. The
  // spread guard stops a scoop or a passing note from qualifying.
  const window = state.settings.stableFrames;
  state.recent.push(m.cents);
  if (state.recent.length > window) state.recent.shift();
  if (state.recent.length < window) return;

  const sorted = [...state.recent].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const spread = sorted[sorted.length - 1] - sorted[0];
  if (Math.abs(median) <= state.settings.toleranceCents && spread <= MAX_SPREAD_CENTS) onMatched();
}

function resetHold() {
  state.recent.length = 0;
  state.misses = 0;
}

/** How many in-tolerance frames the window currently holds, for the progress ring. */
function holdProgress() {
  if (!state.settings.stableFrames) return 0;
  const tol = state.settings.toleranceCents;
  const hits = state.recent.reduce((n, c) => n + (Math.abs(c) <= tol ? 1 : 0), 0);
  return Math.min(1, hits / state.settings.stableFrames);
}

// --------------------------------------------------------------------- render

function setPhase(phase) {
  state.phase = phase;
  document.body.dataset.phase = phase;
  if (phase !== 'matched') $('target-name').hidden = !state.settings.showTargetName;
}

function setStatus(text) { $('status').textContent = text; }

function renderTarget() {
  const name = midiName(state.target, state.settings.flats);
  $('target-name').textContent = name;
  $('target-name').hidden = !state.settings.showTargetName;
  $('ring').style.setProperty('--fill', '0');
  renderLive(null);
}

function renderMeter(p) {
  const floor = Math.max(p.noiseFloor * state.settings.sensitivity, 0.003);
  const level = Math.min(1, Math.log10(1 + 9 * Math.min(1, p.rms / (floor * 4))));
  $('level').style.transform = `scaleX(${level.toFixed(3)})`;
  $('level').classList.toggle('gated', !p.loudEnough);
}

function renderLive(p, m) {
  const el = $('live');
  const needle = $('needle');
  if (!p || !p.usable) {
    el.textContent = state.settings.showLiveNote ? '—' : '';
    needle.style.opacity = '0';
    $('ring').style.setProperty('--fill', String(holdProgress()));
    return;
  }
  const midi = Math.round(freqToMidi(p.freq, state.settings.a4));
  if (state.settings.showLiveNote) {
    const label = state.settings.exactOctave
      ? midiName(midi, state.settings.flats)
      : midiPitchClass(midi, state.settings.flats);
    el.textContent = label;
  } else {
    el.textContent = '';
  }
  if (m) {
    needle.style.opacity = '1';
    const pos = Math.max(-1, Math.min(1, m.cents / 100));
    needle.style.transform = `translateX(${(pos * 50).toFixed(1)}%)`;
    needle.classList.toggle('near', Math.abs(m.cents) <= state.settings.toleranceCents);
  }
  $('ring').style.setProperty('--fill', String(holdProgress()));
}

function renderDiagnostics(p) {
  if (!state.settings.diagnostics) return;
  $('diag-freq').textContent = p.freq ? `${p.freq.toFixed(2)} Hz` : '—';
  $('diag-note').textContent = p.freq
    ? `${midiName(Math.round(freqToMidi(p.freq, state.settings.a4)), state.settings.flats)}` : '—';
  $('diag-cents').textContent = p.freq
    ? `${centsOff(p.freq, state.settings.a4).toFixed(1)} c` : '—';
  $('diag-conf').textContent = p.confidence.toFixed(3);
  $('diag-rms').textContent = `${p.rms.toFixed(4)} (floor ${p.noiseFloor.toFixed(4)})`;
  $('diag-gate').textContent = p.suspended ? 'suspended (own tone)'
    : p.usable ? 'open' : (!p.loudEnough ? 'too quiet' : 'unclear pitch');
}

function renderStats() {
  const s = state.session;
  const avg = s.rounds ? (s.totalMs / s.rounds / 1000).toFixed(1) : '—';
  $('stat-rounds').textContent = s.rounds;
  $('stat-avg').textContent = s.rounds ? `${avg} s` : '—';
  $('stat-peeks').textContent = s.peeks;
}

function renderPauseButton() {
  $('btn-pause').textContent = state.phase === 'paused' ? 'Resume' : 'Pause';
}

// -------------------------------------------------------------------- wake lock

let wakeLock = null;
async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* denied */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !wakeLock) requestWakeLock();
});

// --------------------------------------------------------------------- settings UI

function noteOptions(select, selected) {
  select.innerHTML = '';
  for (let m = 24; m <= 96; m++) {
    const opt = document.createElement('option');
    opt.value = String(m);
    opt.textContent = `${midiName(m, state.settings.flats)}  (${midiToFreq(m, state.settings.a4).toFixed(1)} Hz)`;
    if (m === selected) opt.selected = true;
    select.appendChild(opt);
  }
}

function bindSettings() {
  const s = state.settings;

  const presetSel = $('set-preset');
  presetSel.innerHTML = '';
  for (const [key, p] of Object.entries(PRESETS)) {
    const o = document.createElement('option');
    o.value = key; o.textContent = p.label;
    if (key === s.preset) o.selected = true;
    presetSel.appendChild(o);
  }
  const custom = document.createElement('option');
  custom.value = 'custom'; custom.textContent = 'Custom range';
  if (s.preset === 'custom') custom.selected = true;
  presetSel.appendChild(custom);

  noteOptions($('set-low'), s.lowMidi);
  noteOptions($('set-high'), s.highMidi);

  $('set-exact').checked = s.exactOctave;
  $('set-tolerance').value = s.toleranceCents;
  $('set-tolerance-out').textContent = `${s.toleranceCents} cents`;
  $('set-a4').value = s.a4;
  $('set-flats').checked = s.flats;
  $('set-timbre').value = s.timbre;
  $('set-volume').value = s.volume;
  $('set-tone-seconds').value = s.toneSeconds;
  $('set-tone-seconds-out').textContent = `${s.toneSeconds.toFixed(1)} s`;
  $('set-autoreplay').value = s.autoReplaySeconds;
  $('set-autoreplay-out').textContent = s.autoReplaySeconds ? `${s.autoReplaySeconds} s` : 'off';
  $('set-show-target').checked = s.showTargetName;
  $('set-show-live').checked = s.showLiveNote;
  $('set-success-sound').checked = s.successSound;
  $('set-mains').value = String(s.mainsHz);
  $('set-sensitivity').value = s.sensitivity;
  $('set-sensitivity-out').textContent = `${s.sensitivity.toFixed(1)}x`;
  $('set-stable').value = s.stableFrames;
  $('set-stable-out').textContent = `${s.stableFrames} frames (~${Math.round(s.stableFrames * 43)} ms)`;
  $('set-diagnostics').checked = s.diagnostics;
  $('diagnostics').hidden = !s.diagnostics;
}

function commit(patch) {
  Object.assign(state.settings, patch);
  saveSettings(state.settings);
  applyDetectorSettings();
  if (tone) tone.setVolume(state.settings.volume);
  $('diagnostics').hidden = !state.settings.diagnostics;
  if (state.phase !== 'matched') $('target-name').hidden = !state.settings.showTargetName;
}

function wireSettings() {
  $('set-preset').addEventListener('change', (e) => {
    const key = e.target.value;
    if (key === 'custom') { commit({ preset: 'custom' }); return; }
    const p = PRESETS[key];
    commit({ preset: key, lowMidi: p.low, highMidi: p.high, flats: p.flats });
    bindSettings();
  });
  $('set-low').addEventListener('change', (e) =>
    commit({ lowMidi: Number(e.target.value), preset: 'custom' }));
  $('set-high').addEventListener('change', (e) =>
    commit({ highMidi: Number(e.target.value), preset: 'custom' }));
  $('set-exact').addEventListener('change', (e) => commit({ exactOctave: e.target.checked }));
  $('set-tolerance').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    $('set-tolerance-out').textContent = `${v} cents`;
    commit({ toleranceCents: v });
  });
  $('set-a4').addEventListener('change', (e) => {
    commit({ a4: Number(e.target.value) || 440 });
    bindSettings();
  });
  $('set-flats').addEventListener('change', (e) => { commit({ flats: e.target.checked }); bindSettings(); });
  $('set-timbre').addEventListener('change', (e) => commit({ timbre: e.target.value }));
  $('set-volume').addEventListener('input', (e) => commit({ volume: Number(e.target.value) }));
  $('set-tone-seconds').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    $('set-tone-seconds-out').textContent = `${v.toFixed(1)} s`;
    commit({ toneSeconds: v });
  });
  $('set-autoreplay').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    $('set-autoreplay-out').textContent = v ? `${v} s` : 'off';
    commit({ autoReplaySeconds: v });
  });
  $('set-show-target').addEventListener('change', (e) => commit({ showTargetName: e.target.checked }));
  $('set-show-live').addEventListener('change', (e) => commit({ showLiveNote: e.target.checked }));
  $('set-success-sound').addEventListener('change', (e) => commit({ successSound: e.target.checked }));
  $('set-mains').addEventListener('change', (e) => commit({ mainsHz: Number(e.target.value) }));
  $('set-sensitivity').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    $('set-sensitivity-out').textContent = `${v.toFixed(1)}x`;
    commit({ sensitivity: v });
  });
  $('set-stable').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    $('set-stable-out').textContent = `${v} frames (~${Math.round(v * 43)} ms)`;
    commit({ stableFrames: v });
  });
  $('set-diagnostics').addEventListener('change', (e) => commit({ diagnostics: e.target.checked }));
  $('set-reset').addEventListener('click', () => {
    state.settings = resetSettings();
    bindSettings();
    applyDetectorSettings();
  });

  $('btn-settings').addEventListener('click', () => { $('settings').hidden = false; });
  $('btn-close-settings').addEventListener('click', () => { $('settings').hidden = true; });
}

// ------------------------------------------------------------------------ boot

/** Android and desktop Chrome offer a real install prompt; iOS does not. */
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('btn-install').hidden = false;
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  $('btn-install').hidden = true;
});

/** Always available, and never dependent on a Chromium-only install event. */
function renderInstallHelp() {
  const list = $('install-steps');
  list.innerHTML = '';
  for (const step of installSteps(PLATFORM, BROWSER)) {
    const li = document.createElement('li');
    li.textContent = step;
    list.appendChild(li);
  }
  $('install-help').hidden = isStandalone();
}

function wire() {
  $('platform-hint').textContent = installHint(PLATFORM);
  renderInstallHelp();
  if (!isSecure()) showStartError(null);
  $('btn-retry').addEventListener('click', startSession);
  $('btn-install').addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null;
    $('btn-install').hidden = true;
  });
  $('btn-start').addEventListener('click', startSession);
  $('btn-replay').addEventListener('click', replayNow);
  $('btn-skip').addEventListener('click', skipRound);
  $('btn-peek').addEventListener('click', peek);
  $('btn-pause').addEventListener('click', togglePause);
  document.addEventListener('keydown', (e) => {
    if ($('settings').hidden === false) return;
    if (e.key === 'r') replayNow();
    if (e.key === 's') skipRound();
    if (e.key === 'p') peek();
    if (e.key === ' ') { e.preventDefault(); togglePause(); }
  });
  wireSettings();
  bindSettings();
  renderStats();
  renderPauseButton();
}

wire();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('../sw.js', import.meta.url)).catch(() => { /* offline only */ });
  });
}
