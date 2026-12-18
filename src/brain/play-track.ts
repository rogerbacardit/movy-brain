/* Brain's Live screen: one click on a step button picks the track to PLAY.
 *
 * The song keeps running and the screen stays Brain's. The pads turn into the
 * track's notes while a track is picked; clicking the same step again hands
 * the pads back to Brain's controls. Only outside the order editor (ed.mode
 * 'seq'), where the 16 steps are still the song order's page. */

import { appState, VIEW_BRAIN } from '../app/state.js';
import { releaseAllLive } from '../keyboard/release.js';
import { twisterColorSync } from '../midi/ext-colors.js';
import { C_BLACK, C_WHITE, trackColorDim } from '../seq/colors.js';
import { selectTrack } from '../track/focus.js';

let picked = -1;   // 0-15 while the pads play that track, -1 = pads are Brain's

/** Brain's Live screen is up AND a track is being played from it. */
export function brainPlaying(): boolean {
    return appState.currentView === VIEW_BRAIN && picked >= 0;
}

/** Entering Brain starts with the pads on Brain's controls. */
export function brainPlayReset(): void {
    picked = -1;
}

/** Step `n` clicked: play that track, or (same step again) give the pads back. */
export function brainPlayStep(n: number): void {
    releaseAllLive();   // a note held across the pad hand-over must not stick
    if (n === picked) picked = -1;
    else { picked = n; selectTrack(n); twisterColorSync(); }
    appState.dirty = true;
}

/** The 16 steps as a track row: every track's dim colour, the played one white. */
export function brainPlayLeds(): number[] {
    const out: number[] = new Array(16).fill(C_BLACK);
    for (let i = 0; i < 16; i++) out[i] = i === picked ? C_WHITE : trackColorDim(i);
    return out;
}
