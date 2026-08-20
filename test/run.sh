#!/usr/bin/env bash
# Full verification sweep. The browser suites need playwright-core plus a
# Chromium; set CHROME=/path/to/chrome to point at a specific one.
set -uo pipefail
cd "$(dirname "$0")"
fail=0
run() { echo; echo "=== $1 ==="; shift; "$@" || fail=1; }

run "note math"                 node music.test.mjs
run "platform advice"           node platform.test.mjs
run "detector accuracy"         node detector-accuracy.test.mjs
run "detector stress"           node detector-stress.test.mjs
run "mains notch"               node mains-notch.test.mjs
run "sample rates"              node sample-rates.test.mjs
run "voice presets"             node voice.test.mjs

if node -e "require.resolve('playwright-core')" 2>/dev/null; then
  python3 make-wavs.py >/dev/null
  node server.mjs .. 8931 >/dev/null 2>&1 &
  srv=$!
  sleep 1
  run "end-to-end (fake mic)"   node e2e.test.mjs
  run "controls"                node controls.test.mjs
  run "android parity"          node android.test.mjs
  run "permission failures"     node permissions.test.mjs
  run "manifest + offline"      node manifest.test.mjs
  run "browser independence"    node degradation.test.mjs
  kill $srv 2>/dev/null
else
  echo; echo "=== browser suites SKIPPED (npm i playwright-core) ==="
fi

echo
[ $fail -eq 0 ] && echo "ALL SUITES PASSED" || echo "SOME SUITES FAILED"
exit $fail
