# Brain live web manager — PRIORITY TODO (approved idea, not started)

Edit everything of the Brain from a browser on the LAN, live, while Movy plays:
songs (name, BPM, key, end, ramp, intro, bridge, steps), setlists (Set per song,
order), module presets per track, cues, devices. Mockups: `plans/web-manager/`.

## Architecture (option a)
- `host/web.c` (+ split files): HTTP + SSE thread in movy-host, started beside
  `testbus_start()` (host/main.c:139), off the audio core, port 7750, opt-in in
  prefs, PIN shown on the Move screen. No arbitrary JS (do not reuse UI_EVAL).
- Mailbox serviced on the UI tick (`ui_web_service` beside `ui_eval_service`,
  host/ui.c:112) → `src/brain/web-api.ts` applies a fixed op set through the
  Brain's own functions. The UI stays the single writer of ui-state.json
  (`brain`), setlists.json and devices.json (`safeWrite`).
- UI publishes a versioned snapshot on change; browser gets it via SSE.
- Edits to the playing song go through `schedArm`/`cueCancel` like `brainLoad`
  (live.ts:128). Web shows "editing on the Move" when the knob editor has it.

## Phases
1. Songs + setlists live (Set picker needs the engine set library list).
2. Presets per track: UI helper like `stepPreset` (schwung-preset-knob.ts) + list read.
3. Cues + devices.

## Tests
Pure ops in browser-test/logic/, C test for HTTP parser + PIN, perf test of UI
tick with a client attached, device gate: edit from phone while playing, zero
underruns in frame_stats.
