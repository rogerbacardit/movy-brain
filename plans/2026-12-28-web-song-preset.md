# Web manager: SONG | PRESET in one page

Agreed with the user on 2026-12-28. Read with `plans/web-manager/HANDOFF-2026-12-11.md` and `plans/web-manager/api-v2.md`.

## Goal
One web page with two views. SONG is today's Brain page. PRESET picks and edits the sound of any track of the
open Set. PRESET is designed for an iPad in landscape, mostly for preparing sounds, and must be safe while playing.

## Decisions
- **Top bar** shared: connection, PIN, open Set, `SONG | PRESET`. English, in the Brain page's frame, with the
  big coloured buttons and the Move-screen knobs of `/kits`.
- **`/kits` stays as it is**, as an index or documentation page.
- **Choosing a Set in SONG opens it on the Move.** Stopped: at once. Playing: ask `OPEN ON NEXT BAR` or `EDIT ONLY`.
  Tapping a track in SONG goes to PRESET with that track.
- **PRESET always works on the open Set.** Three columns (the user has a FOURTH in mind, still to be explained; the narrow list leaves room for it):
  1. **Tracks**: all 16, always visible: number, colour, synth, preset, mute, solo, volume. Empty ones dimmed; tapping
     one offers a synth. The selected track is synced both ways with the Move.
  2. **Presets** of the selected device: a quiet, narrow text list (220 px), not big buttons (user, 2026-12-28).
     Favourites first, then `MINE`, then groups or banks, their colour only a dot; a filter menu and search. A tap
     loads at once, also while playing. Only favourites carry a star in the list; there is no starring from the list.
  3. **Editor**: MIDI FX, SYNTH, FX 1, FX 2 stacked, each with its 8 main knobs in ONE row: the same small
     knob everywhere, drawn on the card with no black box behind it (user, 2026-12-28). Tapping one opens all its pages and
     makes column 2 show its presets. Below, the track's clips.
- **Changing a device**: a browser by family with the classic equivalent (`docs/modulos`), installed modules only, and
  the favourites of every synth on top (one tap loads synth and preset). Confirm when the slot already holds something.
- **The star button is in the editor.** Untouched preset: marks it as a favourite. Edited: asks for a name, saves a NEW
  preset and stars it. A factory preset is never overwritten. Own presets can be overwritten or deleted (confirm).
- **Unsaved edits**: the block says `EDITED`; choosing another preset loads it without asking (undo is on the Move).
- **Clips**: 8 per track, fixed, no paging. Launch, stop, copy, move, delete. Move and delete only when stopped (today's
  limit). The engine has 32 slots since 0.107.0: if a track holds a clip above 8, say so instead of hiding it.
- **Own presets** use Schwung's User Presets folder and format: `/data/UserData/schwung/presets/<module-id>/<name>.json`,
  the component's opaque `:state`. Never write when the `:state` read failed.

## Not in the first version
LFO, sends, master FX, note editing, own presets in the Move's favourites page (Mute + Capture).

## Known facts and gaps
- `soundLoad` (`web-make.ts`) already loads a synth and preset on any track; the Brain page's `NOEDIT` text is out of date.
- Kits and the DR32 pad panel are wired to track 1 only (`web-bind.ts`).
- About 17 synths (Plaits, Forge, Fizzik…) and several effects have known preset names but no verified way to load them
  by index. They start with knobs only; their list is added once loading works.
- Opening a Set needs a new web op; the engine already takes `set open <uuid> bar`.

## Order
1. Mockup of PRESET with demo data: `plans/web-manager/preset/`. One page, changed in place, no v2/v3.
2. Shared bar, tracks, presets and knobs of the synth.
3. MIDI FX and effects; changing a device.
4. Clips and own presets.
5. Opening Sets from the web.
