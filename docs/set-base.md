# Set base: defaults when a Set opens

Opening a Set (Movy start-up, every Set change, coming back through the
setlist) restores the synths, track FX (fx1/fx2), sends and each track's
volume / pan / mute from the Set's **base**, not from whatever was played last.
What the user touches live stays while the Set is open and is gone on the next
open.

- File: `<library>/Sets/<uuid>/chains.base.json`, beside `chains.json`. Same
  length-prefixed chain document (6 fields per record: slot, component, module,
  state, mix `gain,pan,muted`, lfo). Never rotated, never enveloped: it is
  written write-temp -> fsync -> rename (`set_store.rs atomic_write`), so a
  reader never sees a partial file.
- Created by the engine on a Set's FIRST open, from the then-current
  `chains.json` (`ensure_base`, never overwrites). Replaced ONLY by the gesture
  below (`save_base`). A base that does not parse is ignored (the open falls
  back to `chains.json`); a Set that predates the base opens as before and gets
  one on that open.
- Loaded by the engine's open (`read_open_chains`, also used by preloads) and by
  the UI's `restoreSetChains` (`set-load.ts`). The master chain (slot `mi`, where
  the KO FX lives) is always taken from the LIVE `chains.json`: KO FX keeps its
  own per-Set saving (`brain.kofx`). Clips (`seq-state.json`) and `ui-state.json`
  are not involved.
- Gesture: **Mute + Capture** (hold Mute, press Capture) on any screen except
  the Sets page. Shift + Capture is taken by Schwung's skip-back recorder and
  never reaches Movy (MANUAL.md). The UI sends `set base`; the engine saves the
  chains in hand (same path as the autosave), then copies `chains.json` to
  `chains.base.json`, and answers in the Set status (`base=<n>`/`basefail=<n>`).
  The UI shows `BASE SAVED` only on that answer (`BASE FAILED` on a refusal or
  after ~3 s of silence). Refused while an open or a chain restore is in flight.
- Emptying a Set (`blank`) deletes its base. Restoring a version rewrites
  `chains.json` only: the next open still loads the base.
- Revert: delete `chains.base.json` (the next open recreates it from
  `chains.json`), or press Mute + Capture to re-base. Downgrading the engine is
  safe: an engine without this feature ignores the file.
