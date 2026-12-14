/* First-look dispatcher for sequencer-owned input. midi/router.ts calls
 * this before any existing handler; returning true consumes the event, so
 * the param-page layer stays untouched by sequencer features.
 *
 * Owned: step buttons (notes 16-31), Play, and — while the engine is ready —
 * Left/Right arrows (bar navigation, native behavior; param page/chain nav
 * stays on the jog wheel). Track buttons are observed (watched-clip
 * retarget) without being claimed, so the param-page track switch still
 * runs.
 *
 * The three halves of what it dispatches to live next door — router-steps.ts
 * (the step row), router-pads.ts (pads and the held chord) and
 * router-buttons.ts (the modal/edit buttons). This file keeps the routing plus
 * the transport, encoders and arrows, which are one branch each. */

import { nightButtonLED } from '../app/night.js';
import {
    CC_PLAY, CC_REC,
    NUM_STEP_BUTTONS, PAD_MAX, PAD_MIN, STEP_NOTE_BASE,
} from './constants.js';
import { engineReady, seqCmd } from './engine.js';
import { recToggle } from '../undo/rec-pass.js';
import { loopHeld, loopWheel } from './loop-mode.js';
import { momentaryGesture } from './momentary.js';
import { sessionPad } from './session.js';
import { brainArrow, brainLiveActive, brainPad, brainPadUp, brainPlay, brainStep } from '../brain/live.js';
import { requestLoopWindowAdopt, seqState } from './state.js';
import { anyStepHeld, editNudge, editTranspose, editVelocity } from './step-edit.js';
import { stepRecArrow, stepRecDown, stepRecEnd, stepRecUp } from './step-rec.js';
import { padsPlayNotes } from './router-pads.js';
import { handleStepButton, navigateBar } from './router-steps.js';
import { muteHeld, seqHandleButtonCc } from './router-buttons.js';
import { watchedTrack } from './watch.js';
import { appState } from '../app/state.js';
import { bankStep } from '../track/focus.js';
import { GROUP_SIZE } from '../track/ref.js';
import { seqToast } from './render.js';
import { WHITE_BRIGHT, WHITE_DIM } from './colors.js';
import { moduleBankArrow, modulePlusMinus, moduleStepButton, moduleStepRelease } from '../keyboard/module-input.js';

/* The sequencer's public input surface stays on this module: these are its
 * other halves, re-exported so callers keep one import site. */
export { muteHeld, muteMarkGestured, muteShiftHeld, muteTrack, setMuteHeld } from './router-buttons.js';
export { padsPlayNotes, resetSeqChord, seqNotePadPlayed, seqNotePadReleased } from './router-pads.js';
export { resetMuteMap } from './router-steps.js';

const CC_LEFT = 62;
const CC_RIGHT = 63;
const CC_WHEEL = 14;     // MoveMainKnob — wheel
const CC_VOLUME = 79;    // MoveMaster — Volume encoder
const CC_PLUS = 55;      // MoveUp / +
const CC_MINUS = 54;     // MoveDown / -

/* Step buttons whose press went to a module (their release is the module's too). */
let moduleSteps = 0;

export function seqHandleMidi(data: number[], shiftHeld: boolean): boolean {
    const statusType = data[0] & 0xF0;
    const d1 = data[1];
    const d2 = data[2];

    /* Session mode owns the 32 pads as the clip grid. */
    if (!padsPlayNotes()
        && (statusType === 0x90 || statusType === 0x80)
        && d1 >= PAD_MIN && d1 <= PAD_MAX) {
        if (brainLiveActive() && (statusType === 0x80 || d2 === 0)) { brainPadUp(d1, PAD_MIN); return true; }
        if (statusType === 0x90 && d2 > 0) {
            if (brainLiveActive()) { brainPad(d1, PAD_MIN, shiftHeld); return true; }
            momentaryGesture(); // launching a clip while Session is held = temporary peek
            sessionPad(d1, PAD_MIN);
        }
        return true;
    }

    if ((statusType === 0x90 || statusType === 0x80)
        && d1 >= STEP_NOTE_BASE && d1 < STEP_NOTE_BASE + NUM_STEP_BUTTONS) {
        /* Brain's Live screen: the row is the song order's page. Shift keeps the
         * shifted functions (Shift+Step 4 leaves Live). */
        if (brainLiveActive() && !shiftHeld) {
            if (statusType === 0x90 && d2 > 0) brainStep(d1 - STEP_NOTE_BASE);
            return true;
        }
        /* A module that declares step_buttons_param owns the row on its own
         * track (Shift keeps the shifted step functions, Mute the mute map,
         * Session view the track selector). */
        const sb = d1 - STEP_NOTE_BASE, bit = 1 << sb;
        if (statusType === 0x90 && d2 > 0) {
            if (!shiftHeld && !muteHeld() && !seqState.sessionMode && !seqState.trackSelectHold
                && moduleStepButton(sb, true)) { moduleSteps |= bit; return true; }
        } else if (moduleSteps & bit) {          // the release of a press the module took
            moduleSteps &= ~bit;
            moduleStepRelease(sb);
            return true;
        }
        handleStepButton(d1 - STEP_NOTE_BASE, statusType === 0x90 && d2 > 0, shiftHeld);
        return true;
    }

    if (statusType !== 0xB0) return false;

    if (seqHandleButtonCc(d1, d2, shiftHeld)) return true;

    /* Rec: held while stopped = step recording (step-rec.ts); a bare quick tap
     * keeps the old meaning, toggling live recording with its one-bar count-in. */
    if (d1 === CC_REC) {
        if (d2 > 0) {
            if (!stepRecDown()) recToggle(watchedTrack());
        } else if (stepRecUp()) {
            recToggle(watchedTrack());
        }
        return true;
    }

    /* Volume encoder edits held steps' velocity; otherwise not ours. */
    if (d1 === CC_VOLUME) {
        return editVelocity(decodeDelta(d2));
    }

    /* Wheel: Loop+wheel resizes the loop; otherwise it falls through to the
     * param page / chain nav (so a held step can roam pages + modules to
     * automate). It no longer edits note length. */
    if (d1 === CC_WHEEL) {
        if (loopHeld()) return loopWheel(decodeDelta(d2));
        return false;
    }

    if (d1 === CC_PLAY) {
        if (d2 > 0) {
            stepRecEnd();   // step recording is a stopped-transport mode
            if (brainPlay()) return true;   // Brain Live: Play starts the show
            seqCmd(seqState.playing ? 'stop' : 'play');
            seqState.playing = !seqState.playing;
        }
        return true;
    }

    /* +/- buttons transpose held steps; otherwise fall through to octave. */
    if ((d1 === CC_PLUS || d1 === CC_MINUS) && d2 > 0 && anyStepHeld()) {
        return editTranspose(d1 === CC_PLUS ? 1 : -1);
    }
    /* Shift + (+/-): the track bank (focused quartet the four track buttons
     * address), from any view — module/knob view included — and never the
     * octave. Next with +, previous with -, wrapping, skipping empty quartets. */
    if ((d1 === CC_PLUS || d1 === CC_MINUS) && shiftHeld) {
        if (d2 > 0) {
            const before = appState.focusGroup;
            const g = bankStep(d1 === CC_PLUS ? 1 : -1);
            appState.initLedsDone = false; appState.initLedIndex = 0;
            seqToast('TRACKS ' + (g * GROUP_SIZE + 1) + '-' + (g * GROUP_SIZE + GROUP_SIZE)
                     + (g === before ? ' (only bank)' : ''));
            nightButtonLED(d1, WHITE_BRIGHT, true);
        } else {
            nightButtonLED(d1, WHITE_DIM, true);
        }
        appState.dirty = true;
        return true;
    }
    /* No step held: a module with plus_minus_param (ChordGen octave) takes + / -. */
    if ((d1 === CC_PLUS || d1 === CC_MINUS) && d2 > 0 && modulePlusMinus(d1 === CC_PLUS ? 1 : -1)) return true;

    /* Left/Right: step recording (tie the held chord / move the head) takes
     * them first; then nudge held steps; else bar navigation (engine ready);
     * else fall through to the existing param page/chain nav. */
    if ((d1 === CC_LEFT || d1 === CC_RIGHT) && d2 > 0) {
        const dir = d1 === CC_RIGHT ? 1 : -1;
        if (brainLiveActive()) { brainArrow(dir, shiftHeld); return true; }   // Live: scene / song pages
        if (stepRecArrow(dir)) return true;
        if (moduleBankArrow(dir)) return true;      // looper PERFORM: < > = effect page
        if (anyStepHeld()) return editNudge(dir, shiftHeld);
        if (engineReady()) { navigateBar(dir); return true; }
        return false;
    }

    /* Track buttons are NOT handled here. They used to retarget the step view
     * on the way past, which meant the same press moved the track in two files
     * — and each had to resolve the button to a track the same way, since the
     * four buttons address the focused quartet rather than tracks 0-3. The step
     * view now follows the selected track, so midi/router.ts switching it is
     * the whole of the gesture. */

    return false;
}

/* Active module changed: set the watched step-LED lane. lane < 0 = melodic
 * (all notes); lane >= 0 = a drum pad's MIDI note. Emits wlane only on a
 * real change. */
export function seqSetLane(lane: number): void {
    if (lane === seqState.watchLane) return;
    seqState.watchLane = lane;
    seqState.barOffset = 0;
    requestLoopWindowAdopt();
    seqCmd('wlane ' + (lane < 0 ? -1 : lane));
}
