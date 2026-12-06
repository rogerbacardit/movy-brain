/* Which track is being edited, and which quartet the four track buttons and the
 * session clip grid address.
 *
 * These two always move together: selecting a track from the step-row selector
 * has to refocus the group, otherwise the track buttons keep addressing a
 * different quartet than the one on screen. */

import { appState } from '../app/state.js';
import { requestLoopWindowAdopt, seqState } from '../seq/state.js';
import { moduleReadKey } from '../chain/config.js';
import { GROUP_SIZE, TRACK_COUNT, trackGroup, trackRef } from './ref.js';
import { portFor } from './registry.js';

/* Selecting a track is also what the STEP view means by a track: the engine is
 * told by comparison (seq/watch.ts), but the bar the steps show and the loop
 * window they sit in are UI state and move now, in the gesture, so a step
 * pressed in the same breath as the track button reads the new track's view.
 *
 * Guarded on a real change: pressing the track button you are already on is a
 * no-op today, and resetting the bar view under it would be a surprise. */
export function selectTrack(index: number): void {
    if (index < 0 || index >= TRACK_COUNT) return;
    const moved = index !== appState.activeTrack.index;
    appState.activeTrack = trackRef(index);
    appState.focusGroup  = trackGroup(index);
    if (moved) {
        seqState.barOffset = 0;
        requestLoopWindowAdopt();   // the new track's window may start past bar 1
    }
}

/** Track addressed by track button `n` (0-3) within the focused group. */
export function focusedTrack(n: number): number {
    return appState.focusGroup * GROUP_SIZE + n;
}

/* Which way the octave buttons scroll the Session grid. The grid is read as a
 * list of tracks running down the screen, so "up" walks towards track 1 and
 * "down" towards track 16 — the button follows the direction the eye moves,
 * not the direction the group index counts. Both the router and the LEDs take
 * their direction from here so the two can never disagree. */
export const GROUP_DIR_UP   = -1;
export const GROUP_DIR_DOWN = +1;

/** Move the focus group without changing which track is active. Used by the
 *  octave buttons in Session view, where the user is browsing groups rather
 *  than committing to a track. */
export function focusGroupStep(dir: number): boolean {
    const g = appState.focusGroup + dir;
    if (g < 0 || g * GROUP_SIZE >= TRACK_COUNT) return false;
    appState.focusGroup = g;
    return true;
}

/** First track of the group `dir` steps away, or -1 when there is none. */
export function groupStep(dir: number): number {
    const g = appState.focusGroup + dir;
    if (g < 0 || g * GROUP_SIZE >= TRACK_COUNT) return -1;
    return g * GROUP_SIZE;
}

/** True when `track` has a sound generator loaded in its chain (the synth
 *  slot's module id read back from the engine; empty when nothing is loaded). */
export function trackHasSynth(track: number): boolean {
    try {
        return String(portFor(track).getParam(moduleReadKey('synth')) || '').trim() !== '';
    } catch (_e) { return false; }
}

/** A group is "empty" when none of its tracks has a sound generator loaded. */
export function groupHasInstrument(group: number): boolean {
    for (let n = 0; n < GROUP_SIZE; n++) {
        const t = group * GROUP_SIZE + n;
        if (t < TRACK_COUNT && trackHasSynth(t)) return true;
    }
    return false;
}

/** Track bank: move the focus group `dir` steps, wrapping past either end, so
 *  Shift+(+) / Shift+(-) cycle through the quartets from any view, SKIPPING
 *  groups with no instrument loaded. When no other group has one the focus
 *  stays put (the current group is always a valid destination). Like
 *  focusGroupStep it leaves the active track alone. Returns the new group. */
export function bankStep(dir: number): number {
    const groups = Math.ceil(TRACK_COUNT / GROUP_SIZE);
    const step = dir < 0 ? -1 : 1;
    let g = appState.focusGroup;
    for (let k = 1; k < groups; k++) {
        const c = (((appState.focusGroup + step * k) % groups) + groups) % groups;
        if (groupHasInstrument(c)) { g = c; break; }
    }
    appState.focusGroup = g;
    return g;
}
