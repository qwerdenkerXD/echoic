# Verification status

Read this before changing anything in `src/detector.js`, `src/yin-processor.js`
or the match rule in `src/app.js`. It records what was measured, with numbers,
so the next session does not re-derive it — and, just as importantly, what was
**not** measured.

```sh
cd test
npm install        # playwright-core; only the browser suites need it
./run.sh           # everything
BASE_URL=https://byfra.nz/echoic node e2e.test.mjs   # against the deployment
```

## Verified

| Area | Evidence | Result |
| --- | --- | --- |
| Note maths | `music.test.mjs`, 30 assertions | Frequencies, cents, names, the octave toggle both ways, non-440 references, zero/negative guards |
| Detector range | `detector-accuracy.test.mjs` | 51.9–1200 Hz at 48 kHz, 51.8–1225 Hz at 44.1 kHz; 85 / 93 ms window |
| Pitch accuracy | Synthetic bassoon Bb1→C5, both sample rates, fundamental removed by a 70 Hz highpass | Median error **under 1 cent** throughout, **zero octave errors** |
| Noise, detuning, vibrato, quiet playing, false positives | `detector-stress.test.mjs` | See the four rows below |
| Noise | G2 with additive noise to 0.25 amplitude | −0.3 cents, no octave errors |
| Detuning | −45 to +45 cents off G2 | Tracked to within **0.01 cents** |
| Quiet playing | Amplitude scaled to 1 % | Still detected at RMS 0.0013 |
| Vibrato (reed) | D3, ±30 cents at 5 Hz | 2.2 cents median error |
| False positives | Digital silence, white noise | Silence: no detection. Noise: 0/18 voiced, d′ 0.878 |
| Mains hum | `mains-notch.test.mjs` | Without notch: **18/18 frames voiced at 52 Hz, RMS 0.0073** — louder than quiet playing. With notch: 0/18, d′ 0.878. Bb1/B1/C2/G2 unchanged to four decimals |
| Voice presets | `voice.test.mjs`, source-filter model | E2→G5, vowels /a/ /i/ /u/, scooped onsets, 2 % jitter, breathiness, quiet singing: all match |
| Vibrato (voice) | ±30 / ±50 / ±80 / ±120 cents | Matches to ±80c; ±120c correctly refused as a slide |
| End to end | `e2e.test.mjs`, real Chromium, fake microphone, run against the live site | 6/6, **including two negative controls** |
| Controls | `controls.test.mjs` | 13/13: Replay, Reveal, Skip, Pause, auto-replay, settings persistence, no page errors |
| Sample rates | `sample-rates.test.mjs` | 8 kHz → 96 kHz: every rate detects Bb1→C5 within **2 cents**, no octave errors, anti-alias cutoff always ≤ 0.62 × decimated Nyquist |
| Platform advice | `platform.test.mjs` | iPhone / iPadOS / Android Chrome / Firefox / Samsung Internet / desktop detection, and that iOS advice never leaks to Android (no "ringer", no "Safari") or vice versa |
| Android parity | `android.test.mjs` | Real Chromium with an Android UA, **and with the AudioContext forced to 16 kHz**: Bb1, G2 and C5 all match, no page errors |
| Permission failures | `permissions.test.mjs` | Denial in a tab and in a **real standalone window** (`--app=`, genuine `display-mode: standalone`); the constraint ladder stepping down twice and still detecting; a denial never retried |
| Browser independence | `degradation.test.mjs` | A full round completes with `wakeLock`, `navigator.permissions` and `beforeinstallprompt` all deleted; install steps still render for Firefox, Samsung Internet, Edge and Safari user agents |
| Installability | `manifest.test.mjs` | Chrome's own `Page.getAppManifest` and `getInstallabilityErrors`; every icon and screenshot fetched; SW active and scoping start_url; **shell loads offline** |

Negative controls are not optional here. A matcher that always says yes looks
exactly like a passing suite; `e2e` therefore asserts that a wrong note and a
right-note-wrong-octave both **fail** to advance the round.

## Not verified

Everything device-specific. There is no phone of any kind in the loop, and all
audio is synthetic. Android is covered by an emulated user agent and a forced
16 kHz context, which exercises the code paths but not real hardware:

- **iOS audio routing.** With the mic open, older iOS routes playback to the
  earpiece. The app asks for the `play-and-record` session (16.4+) to prevent
  this; untested on hardware.
- **The silent switch**, mic permission inside a standalone home-screen app,
  and `navigator.wakeLock`.
- **Android hardware.** The UA, the 16 kHz context and standalone mode are all
  simulated in desktop Chromium. Real device audio routing, speaker level and
  mic behaviour are untested.
- **The Android install warning is explained but not fixable here.** It said the
  app "was built for an older version of Android" and did not meet current
  privacy requirements. That is Android's `targetSdkVersion` notice about the
  WebAPK the browser mints on Google's servers, not about anything this
  repository controls; Chrome reports the manifest itself as clean and
  installable. The install steps now pre-empt the warning rather than pretending
  it will not appear. The manifest was nonetheless made path-independent (no
  hardcoded `/echoic/`, `id` omitted so identity defaults to `start_url`).
- **A real bassoon into a real phone mic.** The synthetic model has a weak
  fundamental and formants at 440/1180 Hz; a real reed, a real room and a real
  mic will differ. Turn on Diagnostics on the device to see frequency, cents,
  d′ and the gate state live.

The cheapest way to close this gap is a phone recording of a few sustained
notes, dropped into `test/wav/` and replayed through `e2e.test.mjs`.

**Microphone advice must know where it is running.** A real Android device was
told to use "the icon next to the address bar" while running the installed app,
which has no address bar. Worse, the likeliest reason no prompt appeared is that
the *browser* lacks Android's own microphone permission, in which case no site
setting can help. Advice is now chosen from `display-mode` and from how fast the
rejection came back: a refusal too quick for a dialog leads with the system
permission. `permissions.test.mjs` pins both, using a real standalone window --
CDP `display-mode` emulation is silently ignored by this Chromium, so an earlier
version of that test passed for the wrong reason.

**Decimation is derived from the sample rate, not hardcoded.** This was a real
bug, not a precaution. With the old fixed factor of 4, an Android-style 16 kHz
microphone decimated to 4 kHz — Nyquist 2 kHz — while the anti-alias filter
still passed to 3.4 kHz. Harmonics folded onto non-harmonic frequencies and
**C5 was reported as 261.6 Hz, exactly an octave low, on every frame**. Low
notes survived, which is what made it a nasty failure: it would have looked
like the app merely disliked high notes. `sample-rates.test.mjs` guards the
derivation; keep the cutoff below the decimated Nyquist if you touch it.

## Two findings worth keeping

**The 50 Hz notch is load-bearing, not cosmetic.** Mains hum is periodic, so
YIN reports it as a *confident* ~52 Hz note at a level **above quiet playing**.
No amplitude gate can separate those two. Removing the notch reintroduces
phantom matches near Bb1.

**The hold rule is judged on a median, not a run.** Requiring consecutive
in-tolerance frames failed at ±80 cents of vibrato — longest run 3 of the 4
needed — while the median sat 5 cents from the target. A note now counts when
the median of the last N detections is inside tolerance *and* their spread is
under 300 cents. The spread guard is what still rejects scoops and passing
notes; do not drop it while keeping the median.

One failure in that same run was the **test's** fault, not the app's: the
fixture began at sample zero, so the adaptive noise floor never heard the room.
Real rounds always have room tone first. Fixtures for anything gated by
adaptive state must include the preamble.
