/* The engine's route for an external USB-A keyboard (engine ext_route.rs): which
 * chain the keys play, and on a drum track which note each key's pad plays —
 * for the active track, and for each track that claims a MIDI channel
 * (track/midi-in.ts).
 *
 * Pushed by comparison every tick, as pad-route.ts does and for its reason: the
 * things that change it (track switch, module change, a rack redeclaring its
 * voices) are a list that would rot. Unlike the pad map it ignores Session view
 * and held buttons — those change what the PADS mean, not the keyboard. */

import { appState } from '../app/state.js';
import { drumNoteOfPad } from '../keyboard/drum-grid.js';
import type { DrumConfig } from '../types/param.js';
import { drumConfigFor } from './pad-route.js';
import { chainInstance, TRACK_COUNT } from './ref.js';
import { trackForChannel, MIDI_IN_MAX } from './midi-in.js';
import { pedalTrack } from '../keyboard/module-input.js';

/* Note the first drum pad sits on: the GM / Move kick. One key per pad upward. */
export const EXT_DRUM_BASE = 36;

let pushed = '';

/** The pitch an external key plays on this drum rack, or -1 for a key with no pad. */
export function extDrumPitch(note: number, cfg: DrumConfig): number {
    const pad = note - EXT_DRUM_BASE + 1;
    return pad >= 1 && pad <= cfg.padCount ? drumNoteOfPad(pad, cfg) : -1;
}

/* One destination: `<chain>` or `<chain>,<p0>,…` for a drum rack. */
function destFor(t: number, pedal = false): string {
    const drum = drumConfigFor(t);
    const parts: number[] = [chainInstance(t)];
    if (drum && drum.padCount < 1) return '-1';   // a rack with no pads: the bare chain would play it melodically
    if (drum) for (let pad = 1; pad <= drum.padCount; pad++) parts.push(drumNoteOfPad(pad, drum));
    /* Channel 1 while a pedal module is loaded: the Blackstar's notes 1-4 must
     * not sound. The engine has no per-note mute, but a drum-style list makes
     * notes below its base (36) dead and keeps CCs (the Twister's, CC1) routed
     * to the chain, so list 36..127 as themselves. Costs ch1 keys below C2. */
    else if (pedal) for (let n = EXT_DRUM_BASE; n < 128; n++) parts.push(n);
    return parts.join(',');
}

/* `<active>[;<ch>:<dest>]*`. A Set where no track claims a channel pushes
 * exactly what it always did. */
function buildMap(): string {
    const pedal = pedalTrack() >= 0;
    const segs = [destFor(appState.activeTrack.index)];
    let ch1 = pedal;   // ch1 needs its own segment unless a track claims it
    for (let ch = 1; ch <= MIDI_IN_MAX; ch++) {
        const t = trackForChannel(ch);
        if (t >= 0 && t < TRACK_COUNT) { segs.push(ch + ':' + destFor(t, pedal && ch === 1)); if (ch === 1) ch1 = false; }
    }
    if (ch1) segs.push('1:' + destFor(appState.activeTrack.index, true));
    return segs.join(';');
}

export function syncExtRoute(send: (key: string, value: string) => void): void {
    const next = buildMap();
    if (next === pushed) return;
    pushed = next;
    send('extmap', next);
}

/** A re-dlopened engine has no route; forget what the last one was told. */
export function resetExtRoute(): void {
    pushed = '';
}
