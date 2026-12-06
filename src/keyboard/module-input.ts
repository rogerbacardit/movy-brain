/* Input a module can claim on its own track (keyboard/module-feedback.ts
 * documents the keys): the 16 step buttons, Loop + knob, captured knobs and Undo. The glue between
 * the pure key helpers and the active track's port. A module that declares
 * nothing is never touched: every function here answers false for it. */

import { appState, padOwnerModel } from '../app/state.js';
import { deleteActive, markDeleteActed } from '../seq/edit-ops.js';
import { portFor } from '../track/registry.js';
import { TRACK_COUNT } from '../track/ref.js';
import { pedalValue, type PedalEvent } from '../midi/live-logic.js';
import {
    feedbackCapture, knobDeltaWrite, loopKnobWrite, stepPressWrite, stepUpWrite, undoWrite, type FeedbackKeys,
} from './module-feedback.js';

function active(): { keys: FeedbackKeys; track: number; comp: string } | null {
    const track = appState.activeTrack.index;
    const model = padOwnerModel(track);
    const keys = model?.getFeedbackKeys() ?? null;
    if (!model || !keys) return null;
    return { keys, track, comp: model.getComponentKey() };
}

/** The active track's module owns the step row (and so the Loop button). */
export function moduleOwnsStepRow(): boolean {
    return !!active()?.keys.stepKey;
}

/** The active track's module takes Loop + knob. */
export function moduleOwnsLoopKnobs(): boolean {
    return !!active()?.keys.loopKnobKey;
}

/** A step button event. Presses write the index to the module; the release is
 *  swallowed too. False = not the module's, run the sequencer as before. */
export function moduleStepButton(button: number, on: boolean): boolean {
    const a = active();
    if (!a || !a.keys.stepKey) return false;
    if (on) {
        const w = stepPressWrite(a.keys, button);
        if (w) portFor(a.track).setParam(a.comp + ':' + w[0], w[1]);
        appState.dirty = true;
    }
    return true;
}

/** The release of a step press the module took: written to step_up_param when
 *  declared. */
export function moduleStepRelease(button: number): void {
    const a = active();
    if (!a) return;
    const w = stepUpWrite(a.keys, button);
    if (w) portFor(a.track).setParam(a.comp + ':' + w[0], w[1]);
}

/** A knob turn while Loop is held. True = consumed by the module. */
export function moduleLoopKnob(knob: number, delta: number, fine: boolean): boolean {
    const a = active();
    if (!a) return false;
    const w = loopKnobWrite(a.keys, knob, delta, fine);
    if (!w) return false;
    portFor(a.track).setParam(a.comp + ':' + w[0], w[1]);
    appState.dirty = true;
    return true;
}

/** The active track's module has taken the knobs (knob_capture_param reads 1). */
export function moduleKnobsCaptured(): boolean {
    const a = active();
    return !!a && !!a.keys.captureKey && !!a.keys.knobDeltaKey && feedbackCapture(a.track);
}

/** A knob turn the module owns: Loop held -> loop_knob, else captured -> knob_delta.
 *  True = consumed. `loop` = Move's Loop button is held. */
export function moduleKnobTurn(knob: number, delta: number, fine: boolean, loop: boolean): boolean {
    if (loop && moduleLoopKnob(knob, delta, fine)) return true;
    const a = active();
    if (!a || !moduleKnobsCaptured()) return false;
    const del = deleteActive();
    const w = knobDeltaWrite(a.keys, knob, delta, fine, del);
    if (!w) return false;
    if (del) markDeleteActed();                 // Delete + knob wipes automation: its release must not clear the clip
    portFor(a.track).setParam(a.comp + ':' + w[0], w[1]);
    appState.dirty = true;
    return true;
}

/** < / > flip the module's effect page (step_bank_param) while the module says it is on its
 *  PERFORM page (reading the key answers a page >= 0; -1 = not now, the arrows stay movy's). */
export function moduleBankArrow(dir: number): boolean {
    const a = active();
    if (!a || !a.keys.bankKey) return false;
    const port = portFor(a.track);
    const pg = parseInt(port.getParam(a.comp + ':' + a.keys.bankKey) ?? '-1', 10);
    if (!(pg >= 0)) return false;
    port.setParam(a.comp + ':' + a.keys.bankKey, String(dir));
    appState.dirty = true;
    return true;
}

/** The +/- buttons go to the module (plus_minus_param, +1 / -1) when it declares
 *  one: its own octave. False = not the module's, movy's octave runs. */
export function modulePlusMinus(dir: number): boolean {
    const a = active();
    if (!a || !a.keys.plusMinusKey) return false;
    portFor(a.track).setParam(a.comp + ':' + a.keys.plusMinusKey, String(dir));
    appState.dirty = true;
    return true;
}

/** The active track's module takes Undo / Shift+Undo (undo_param). */
export function moduleOwnsUndo(): boolean {
    return !!active()?.keys.undoKey;
}

/** Undo (or redo) goes to the module. False = not the module's, movy undoes. */
export function moduleUndo(redo: boolean): boolean {
    const a = active();
    if (!a) return false;
    const w = undoWrite(a.keys, redo);
    if (!w) return false;
    portFor(a.track).setParam(a.comp + ':' + w[0], w[1]);
    appState.dirty = true;
    return true;
}

/** The track whose module declares pedal_param: the active one if it does, else
 *  the lowest-index one that does. -1 = none loaded. */
export function pedalTrack(): number {
    const has = (t: number): boolean => !!padOwnerModel(t)?.getFeedbackKeys?.()?.pedalKey;
    const cur = appState.activeTrack.index;
    if (has(cur)) return cur;
    for (let t = 0; t < TRACK_COUNT; t++) if (has(t)) return t;
    return -1;
}

/** A Live Logic switch event goes to the pedal module. False = no module
 *  declares pedal_param, so the message is handled as before. */
export function modulePedal(ev: PedalEvent): boolean {
    const t = pedalTrack();
    if (t < 0) return false;
    const model = padOwnerModel(t)!;
    portFor(t).setParam(model.getComponentKey() + ':' + model.getFeedbackKeys()!.pedalKey, pedalValue(ev));
    appState.dirty = true;
    return true;
}
