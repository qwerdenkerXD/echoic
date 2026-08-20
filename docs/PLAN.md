# State and plan

## Where it stands

**M1 — single notes: done and deployed** (2026-08-20). Live at
<https://byfra.nz/echoic/>. It plays a random note in the configured range,
waits, and advances on a match. Bassoon and both voice presets are verified;
see [VERIFY.md](VERIFY.md).

**Platform-independent** as of 2026-08-21: installable on iOS, Android and
desktop in any current browser. Install and microphone guidance are chosen at
runtime from platform, browser and `display-mode`; decimation is derived from
the device's actual sample rate; and nothing Chromium-only is required.

**First real-hardware run (Android, 2026-08-21)** found two faults, both closed:
microphone advice pointed at an address bar an installed app does not have, and
Android's WebAPK install warning looked like an app fault when it is not one.
See VERIFY.md.

The gap that remains is a working practice session on a real phone: the fixes
above were verified in emulation, not on hardware.

## Next: on-device shakedown

Before building anything further, run it on a real device and check, in order.
Diagnostics panel on — it now reports the platform and the full pipeline
(`48000 Hz /4 -> 12000 Hz | …`), which answers most questions at a glance:

1. Mic permission is granted inside the **installed** app, not just the browser.
2. The reference tone is loud enough on the speaker with the mic open — this is
   the likeliest failure, and the symptom is a thin or quiet tone.
3. A real bassoon actually matches, low Bb1 included.
4. The screen stays awake through a practice session.
5. **On Android specifically:** check the sample rate the pipeline reports. If
   it is 16 kHz, the adaptive decimation is doing its job; if high notes still
   misbehave there, that is the first place to look.
6. **If the microphone is refused**, read the on-screen steps: they now differ
   between browser and installed app, and lead with Android's own app permission
   when no dialog appeared. Diagnostics reports the live permission state.

**Closed:** the Android install warning was Android's WebAPK target-SDK notice,
not a fault in the app. See VERIFY.md. The install steps now say so before it
appears.

If detection misbehaves, record a few sustained notes on the phone, drop the
WAVs into `test/wav/` and replay them through `e2e.test.mjs`. That converts a
device problem into a reproducible one.

## The actual goal

Single notes are step one. The skill being rebuilt is *playing a tune you can
hear*, and the gap is that reading music wired symbol → hands and left ear →
hands unbuilt. A plausible arc, each step only worth starting once the previous
one feels easy:

- **M2 — intervals.** Play a reference note, then a second note; play back the
  second. Trains relative pitch, which is what melodies actually run on. Needs
  no new audio work: two `tone.play()` calls and a two-stage match.
- **M3 — short phrases.** Three to five notes, played back in order. The match
  rule becomes a sequence matcher over the same per-note detection; the hold
  window already gives a clean "note settled" signal to segment on.
- **M4 — diatonic constraint.** Restrict targets to a key. Chromatic drilling is
  much harder than the tonal music the goal is made of, and *Happy Birthday* is
  diatonic. Cheap: filter the candidate list in `pickTarget`.
- **M5 — per-note statistics.** Which notes are consistently slow. The session
  counter already measures time-to-match; this is persistence plus a view.

M4 is the cheapest and probably helps soonest. M2 is the one that most directly
attacks the missing skill.

## Known limits

- **Vibrato beyond ±100 cents** will not match, by design — that is a slide, not
  a note. ±80c does match.
- **Tolerance is capped at 50 cents** and should stay there: wider would overlap
  the neighbouring semitone and make the drill meaningless.
- **Monophonic only.** YIN reports one pitch; double stops or a piano chord are
  out of scope.
- **Installing on Android always shows Android's older-version warning.** It
  comes from the browser-generated package and cannot be suppressed from a web
  app. Continuing past it is safe.
- **Bluetooth mics are unusable** for this. Narrowband earbud mics do not carry
  a bassoon fundamental.
- **The lowest notes depend on the mains notch.** See VERIFY.md.

## Things deliberately not done

- **The target note's name is hidden by default.** This is the whole point, not
  an oversight; surfacing it turns the app back into a reading exercise. The
  setting exists, but the default must stay off.
- **No account, no sync, no backend.** Static files on Pages; settings live in
  `localStorage`. Keeping it a pure static site is what makes it installable and
  offline-capable with no maintenance.
- **No build step.** Plain ES modules, editable in Sublime without a toolchain.
  Anything that needs bundling should be weighed against losing that.
