/* mute-fav.ts — hold Mute and use the jog: click = add/remove the loaded kit
 * as a favourite, turn = step through every kit of the module (Shift+turn = walk the favourites). Taken before the
 * sequencer router sees the jog (midi/router.ts), only while the knobs' module
 * has a preset list to name a kit. */

import { appState } from '../app/state.js';
import { pageOwnerOf } from '../app/page-owner.js';
import { seqState } from '../seq/state.js';
import { muteHeld, muteMarkGestured } from '../seq/router.js';
import { knobModel } from './router.js';
import { kitFavToggle, kitFavTurn, kitStepAll } from './ext-kits.js';

let muteFavClickSwallow = false;

function muteFavTargetOk(): boolean {
    try {
        if (seqState.sessionMode) return false;
        const owner = pageOwnerOf(knobModel());
        if (!owner.page) return false;
        const at = owner.page.presetPeek();
        return !!(at && at.name);
    } catch { return false; }
}

export function muteFavIntercept(data: number[]): boolean {
    if ((data[0] & 0xF0) !== 0xB0) return false;
    const k = data[1], v = data[2];
    if (k === MoveMainButton && v === 0 && muteFavClickSwallow) { muteFavClickSwallow = false; return true; }
    if (!muteHeld()) return false;
    if (appState.shiftHeld && k !== MoveMainKnob) return false;
    if (k === MoveMainButton && v > 0) {
        if (!muteFavTargetOk()) return false;
        muteMarkGestured();
        muteFavClickSwallow = true;
        kitFavToggle();
        return true;
    }
    if (k === MoveMainKnob) {
        const delta = decodeDelta(v);
        if (delta === 0 || !muteFavTargetOk()) return false;
        muteMarkGestured();
        if (appState.shiftHeld) kitFavTurn(delta); else kitStepAll(delta);
        return true;
    }
    return false;
}
