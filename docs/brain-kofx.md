# Brain KO FX (movy-kofx on Live's two bottom pad rows)

Hold a pad on the Brain Live screen to play `movy-kofx` (audio_fx, repo movy-kofx)
over the master output; release to return to clean audio.

## Controls
- Live pad layout (index i = padNote - padMin, bottom row 0-7, 8 columns x 4 rows):
  - column 7 reserved on every page: i=31 HOLD, i=23 SKIP, i=15 FILL, i=7 PANIC;
  - KO FX, 14 modes on the two bottom rows (`KOFX_PAD_MODE` / `KOFX_MODE_PAD`, explicit tables):
    bottom row i=0..6 = LOOP, STUTTER, REVERSE, TAPE STOP, FILT SWEEP, DELAY, CRUSH (modes 0,1,5,8,9,10,12);
    row above i=8..14 = SCRATCH, UNISON, PITCH, RETRIG, QUANT, REVERB, GATE (modes 2,3,4,6,7,11,13);
  - scenes i=16..22 (7 per page, 5 pages = 32), songs i=24..30 (7 per page, 5 pages = 32).
    Arrows turn the scene page, Shift+arrows the song page (setlist page when a setlist is active).
    The old pads 5/6 setlist paging is gone.
- PANIC (i=7, always red): hold ~5 s. Released earlier = nothing. While held it blinks faster and the screen
  shows `PANIC` then 4..3..2..1. At 5 s: All Notes Off + All Sound Off on 16 channels, Stop, and KO FX `active=0`.
  Timed with `Date.now` from the UI tick (no blocking).
- Modes 8-13 (TAPE STOP, FILTER SWEEP, DELAY THROW, REVERB THROW, BITCRUSH, GATE) need a 14-mode movy-kofx. Their
  K1..K8 labels come from `kN_short` once read, `K1..K8` before. TODO: their factory defaults in `kofx.ts` are
  PLACEHOLDERS (0.5, last 1.0) until replaced by the DEFAULTS table of movy-kofx's README.
- Momentary only, no latch. Shift + pad does NOT play: it resets that mode's K1-K8 to the module's factory values (`fx`=i, then k1..k8, `active` untouched; stored in the Set; toast `KO <mode> RESET`).
- While an effect is held the Live progress bar (bars left in the step) stays drawn on the bottom rows.
- Down: `fx`=i then `active`=1. Up: `active`=0.
  Two pads held: the last wins; releasing it returns to the other, releasing the older one changes nothing.
- While an effect is held the 8 knobs set its K1..K8 (0.01 per detent step, per mode). With none held they are the
  song macros as before. The screen shows `KO <mode>` and the 8 `kN_short` labels with 0-100 values.
- LEDs: idle KO FX pads dim light-magenta (palette 115, same on both rows), active pad white; PANIC solid red. (Colours not checked on the glass.)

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
Then it polls until the module reports loaded, writes the Set's 14x8 values (per mode: `fx` first, then `k1..k8`)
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
`ui-state.json` -> `brain.kofx = { v:1, slot:<1..4|0>, k:[[8 floats] x 14], mask:65535 }`. Missing = defaults; legacy 8x8 Sets load (modes 8-13 = defaults)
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
