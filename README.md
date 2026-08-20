# Echoic

*Echoic memory* is the auditory buffer: the couple of seconds a sound survives in
your head after it stops. This app drills exactly that, and the hands attached
to it.

A tuner works one way: you play, it names the note. This one runs backwards.
It **plays a note and waits for you to play it back**. Match it, and the next
one comes.

The point is to build the ear → hands path directly. Reading from sheet music
trains symbol → hands, which is why you can sight-read a part and still stall on
*Happy Birthday*. Here there is no symbol at all: **the target note's name is
hidden by default**, so the only thing you can act on is the sound. Turning
"Show the target note's name" on in Settings quietly converts the app back into
a reading exercise — leave it off, and use **Reveal** only when genuinely stuck.

**Live: <https://byfra.nz/echoic/>**

Installable: open it in Safari on iOS and *Share → Add to Home Screen*. It then
runs full-screen, keeps the screen awake while you practise, and works offline.

## Using it

| Control | What it does |
| --- | --- |
| **Replay** | Play the target again (also auto-replays every 8 s by default) |
| **Reveal** | Show the note's name for this round; counted separately in the stats |
| **Skip** | Give up on this one, move to the next |
| **Pause** | Stop listening without losing the session |

On a desktop keyboard: `r` replay, `p` reveal, `s` skip, `space` pause.

## Settings that matter

- **Instrument** — presets for bassoon (Bb1–C5), bassoon extended (Bb1–E5),
  two voice ranges and a wide chromatic range. Any of them can be overridden
  with the explicit lowest/highest note pickers.
- **Require the exact octave** — on by default. Off means any octave of the
  right pitch class counts, which is the easier drill and the more useful one
  if the goal is playing melodies by ear rather than absolute placement.
- **Tolerance** — how far off you may be and still count, 10–50 cents. 50 means
  "nearest note wins"; tighten it once the notes themselves are easy.
- **Hold for** — the size of the window the match is judged over. A note counts
  when the *median* of the last N detections sits inside tolerance and their
  spread stays under 300 cents. Judging the median rather than demanding an
  unbroken run matters for anything with vibrato: vibrato swings a correctly
  held note in and out of a 50-cent window several times a second, while its
  median sits right on the note. The spread guard is what still rejects a scoop,
  a slide, or a neighbouring note in passing.
- **Mains notch** — 50 Hz in Europe. See below; do not switch this off casually.
- **A4 reference** — set it to whatever your ensemble tunes to (442/443 are
  common) so the app agrees with the people you play with.

## How it works

```
mic ─► HP 30 Hz ─► mains notch ─► LP 3.4 kHz ×3 ─► YIN worklet ─► match
```

**Pitch detection** is YIN in an `AudioWorklet`, in two stages: a coarse pass on
a 4×-decimated signal (cheap enough to run continuously on a phone even with the
long lags a 58 Hz fundamental needs), then refinement of the winning lag at the
full sample rate so the cents readout stays accurate at the top of the range.
YIN's absolute-threshold step — taking the *first* dip below threshold rather
than the global minimum — is what stops a weak-fundamental low bassoon note from
being reported an octave high.

Three details are specific to this instrument and this platform:

- **`echoCancellation`, `noiseSuppression` and `autoGainControl` are all
  disabled.** They default to on, and all three mangle low frequencies — exactly
  where a bassoon lives.
- **The 50 Hz notch is not cosmetic.** Mains hum is highly periodic, so YIN
  reports it as a confident ~52 Hz "note" at a level *louder than quiet
  playing*. No amplitude gate can separate those two; the notch can, and it
  leaves Bb1 (58.27 Hz) measurably untouched.
- **The reference tone is not a sine wave.** A phone speaker cannot reproduce
  58 Hz, so a low sine would simply be inaudible. The "warm" timbre is additive
  with a deliberately weak fundamental and strong upper partials, roughly a
  bassoon's own spectrum: the speaker reproduces the harmonics and your ear
  reconstructs the missing fundamental, so the pitch still reads correctly.

The app also stops its own tone and suspends the detector for ~250 ms afterwards,
so it can never hear itself and score a match against its own speaker.

## Project docs

- [`docs/VERIFY.md`](docs/VERIFY.md) — what has been measured, with numbers, and
  what has not. Read it before touching the detector or the match rule.
- [`docs/PLAN.md`](docs/PLAN.md) — current state, the on-device shakedown that
  comes next, and the arc from single notes towards melodies.

## Verification

```sh
cd test
npm install          # playwright-core, for the browser suites only
./run.sh
```

- `music.test.mjs` — note/frequency/cents math and the match rules, including
  the octave toggle in both directions.
- `detector-accuracy.test.mjs` — YIN against synthetic bassoon tones from Bb1
  to C5 at 44.1 and 48 kHz, with the fundamental removed by a 70 Hz highpass to
  imitate a phone mic. Median error is under a cent throughout.
- `detector-stress.test.mjs` — noise up to 0.25 amplitude, deliberate detuning
  from −45 to +45 cents, quiet playing, vibrato, and false-positive checks on
  silence and white noise.
- `mains-notch.test.mjs` — shows the hum false positive and that the notch
  removes it without shifting the low notes.
- `voice.test.mjs` — the Voice presets, using a source-filter voice model rather
  than a bassoon spectrum: three vowels across both ranges, plus vibrato,
  scooped onsets, 2% jitter, breathiness and quiet singing. It replays the app's
  actual gate and hold rule, so each case answers "would the round have
  advanced?" rather than merely "was the frequency right?". Vibrato up to ±80
  cents matches; ±120 cents deliberately does not, since that is a slide.
- `e2e.test.mjs` — drives the real page in Chromium with a **fake microphone**
  fed from generated WAVs. Includes negative controls: a wrong note and a right
  note in the wrong octave must *not* advance the round.
- `controls.test.mjs` — Replay / Reveal / Skip / Pause, auto-replay, and
  settings persistence.

## Deployment

Static files only, no build step. Deployed by GitHub Pages from `main`, root
path, reached through the account's custom domain at <https://byfra.nz/echoic/>.
`.nojekyll` is present so the `src/` directory is served as-is.

Serving over **HTTPS is not optional**: `getUserMedia` refuses to run otherwise,
including inside an iOS home-screen web app. Pages leaves `https_enforced` off
when a custom domain is in play, so it was switched on explicitly:

```sh
gh api -X PUT repos/qwerdenkerXD/echoic/pages -F https_enforced=true
```

The browser suites can be pointed at any deployment:

```sh
BASE_URL=https://byfra.nz/echoic node test/e2e.test.mjs
```

To ship a change, bump `CACHE` in `sw.js`; otherwise the service worker will
keep serving the old shell.

## Known device caveats

- Microphone access inside a home-screen web app needs **iOS 14.3+**.
- If the tone sounds thin or quiet, check the ringer switch and volume. The app
  asks for the `play-and-record` audio session on iOS 16.4+ so that playback
  keeps using the speaker while the mic is open; on older versions audio may be
  routed to the earpiece instead.
- Bluetooth earbuds are a bad idea here: their microphones are narrowband and
  will not deliver a usable bassoon fundamental. Use the phone's own mic.

## Prior art in this repo family

`RustTuner`/`RUST_Tuner` is the conventional direction — CPAL plus `yin_rs`,
native. Its `Note::from_frequency` maths is reproduced in `src/music.js`. Note
that its detection floor is 60 Hz, which sits above Bb1; this app's floor is
52 Hz for that reason.
