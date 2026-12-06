# Brain KO FX (movy-kofx on Live's third pad row)

Hold a pad on the Brain Live screen to play `movy-kofx` (audio_fx, repo movy-kofx)
over the master output; release to return to clean audio.

## Controls
- Pads 8-15 (third row from the top: songs 24-31, scenes 16-23, KO FX 8-15, HOLD/SKIP/FILL 0-7)
  = modes 0..7: LOOP, STUTTER, SCRATCH, UNISON, PITCH, REVERSE, RETRIGGER, QUANTIZE.
- Momentary only, no latch. Shift + pad does NOT play: it resets that mode's K1-K8 to the module's factory values (`fx`=i, then k1..k8, `active` untouched; stored in the Set; toast `KO <mode> RESET`).
- While an effect is held the Live progress bar (bars left in the step) stays drawn on the bottom rows.
- Down: `fx`=i then `active`=1. Up: `active`=0.
  Two pads held: the last wins; releasing it returns to the other, releasing the older one changes nothing.
- While an effect is held the 8 knobs set its K1..K8 (0.01 per detent step, per mode). With none held they are the
  song macros as before. The screen shows `KO <mode>` and the 8 `kN_short` labels with 0-100 values.
- LEDs: idle pads dim light-magenta (palette 115), held pad white. (Colour choice not checked on the glass.)

## Latency path
Pad MIDI -> movy-host mailbox -> `onMidiMessageInternal` -> `seqHandleMidi` -> `brainPad` -> `paramSet("mfx:fxN:fx")`,
`paramSet("mfx:fxN:active")`. `paramSet` = `host_module_set_param`, movy-host's FIFO param queue, which the audio
thread drains before the next render. No getParam, no tick wait, no setParam batching on that path. Cost = the
UI tick period (2.4 ms, `docs/track-performance.md` section 8: it is the MIDI sampling interval) + at most one
128-frame block (2.9 ms). The only faster route would be an engine-native pad->param binding next to the pushed
pad map (Rust, not done). Not measured on hardware; the logic test only proves what is written and in which order.

## Where the module lives
One of the four master FX slots (`mfx:fx1..fx4`). On entering Live and after every Set open/reset the Brain, once
no chain loads are pending for 20 ticks: reads the 4 `mfx:fxN:module` values (`kofxTick`, never in the pad path);
reuses a slot that already holds `movy-kofx` (the saved one first), else loads into the LAST EMPTY slot (so it hears the
whole master chain); never replaces a user's FX (all four taken: toast `MASTER FX FULL: NO KOFX`, pads do nothing).
Then it polls until the module reports loaded, writes the Set's 8x8 values (per mode: `fx` first, then `k1..k8`)
and leaves `fx=0, active=0`. Not unloaded on leaving Live (transparent with active=0, but it keeps processing).

## Set switch
The master chain is part of the per-Set chain document (`chains.json`, entries at `master_index()`), and
`ChainSlots::set_chain_set` / `apply_set` are whole-set replaces: master FX the incoming Set does not name are
unloaded. So the effect does NOT survive a Set switch by itself; `brainLoad` (called by `applyUiState` /
`resetUiState`) puts KO FX back to pending and the check above reloads it. Side effect: because the module sits in
a master slot, the engine saves it into that Set's `chains.json`.
Open question: `parseChainsFile` (UI) drops master entries, so the UI's own `chains` document may not name the
master FX at all; the engine's own restore of `chains.json` may. Either way the re-check handles both.

## Per-Set data
`ui-state.json` -> `brain.kofx = { v:1, slot:<1..4|0>, k:[[8 floats] x 8], mask:65535 }`. Missing = defaults
(the module's own). `mask` = hidden track mask, default all 16 tracks, no UI.
TODO: movy-kofx ignores the mask today; when it supports per-track processing, wire `kofx.mask` to it.

## What audio reaches the master
Engine code (`chain_slots.rs render`): the click is written into `out`, then every movy chain slot
(`MOVY_CHAINS = 16`, i.e. tracks 1-16 including 1-4) and the 3 send buses are summed into it, then
`master.run(out)` (FX, volume, limiter). In standalone (movy-host) there is no separate Schwung/Move mix: tracks 1-4
are movy chains too (`track/migrate.ts` brought them over). `docs/chain-cpu-benchmarks.md` still says tracks 1-4
are Schwung's; that is overtake-era and stale. Also passes through it: the metronome click. Not covered by this
reading: anything the host mixes after the engine (not found in the engine; not verified on the device).

## Tests
`browser-test/logic/kofx.mjs` (in `node browser-test/logic.mjs`): slot choice, pad down/up order, two pads, knobs
vs macros, per-Set persistence (with a legacy Set), reload after Set switch.
