/* Brain's Live mode — the glue between the pure scheduler (sched.ts), the
 * engine and the Set.
 *
 * Shift+Step 4 switches it on and opens the Live screen (renderer/brain-view.ts);
 * pressing it again, with the screen open, switches it off. Back only closes
 * the screen: the song keeps running underneath, like any other page.
 *
 * While on, it does three things:
 *  - Play (seq/router.ts asks `brainPlay`) starts the show: the intro scene, or
 *    the first step of the first song.
 *  - Once per bar of a playing transport it asks the scheduler what to do and
 *    turns the answer into engine commands: `scene <n>` (quantised to the next
 *    bar by the engine), `bpm`, `stop`.
 *  - The engine sends MIDI Clock + Start/Stop to USB (`clockout 1`).
 *
 * The songs live in the Set (ui-state.ts stores `brainToJson()`); until the
 * full editor exists the songs are a default one built from the scenes that
 * hold a clip, in order — see model.ts `defaultSong`. */

import { appState, VIEW_BRAIN } from '../app/state.js';
import { seqCmd } from '../seq/engine.js';
import { seqState } from '../seq/state.js';
import { openParamPage, closeParamPage } from '../seq/param-page.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';
import { C_BLACK, C_GREEN, C_REC_RED, C_WHITE, C_DARKGREY } from '../seq/colors.js';
import {
    type BrainSet, brainParse, brainSerialize, defaultSong, emptyBrain, SCENES,
} from './model.js';
import {
    type BrainAction, type Readout, TICKS_PER_BAR,
    schedArm, schedBar, schedHold, schedNew, schedOff, schedPlay, schedRampBpm,
    schedReadout, schedSkip,
} from './sched.js';

const PAD_HOLD = 0;     // bottom-left pad: hold the current scene
const PAD_SKIP = 1;     // next to it: go to the next step at the next bar
const RAMP_STEP_X100 = 10;   // resend the ramp tempo every 0.1 BPM

let brain: BrainSet = emptyBrain();
const st = schedNew();
let enabled = false;
let wasPlaying = false;
let awaitReset = false;      // a start just happened: ignore the old tick until it rewinds
let lastBar = -1;
let lastRamp = -1;

/* ---- the Set's data ------------------------------------------------------ */

/** What ui-state.ts saves in the Set. */
export function brainToJson(): BrainSet { return brainSerialize(brain); }

/** A Set was opened (or reset): adopt its songs. A running Brain starts over. */
export function brainLoad(o: unknown): void {
    brain = o === undefined ? emptyBrain() : brainParse(o);
    if (enabled) { ensureSong(); schedArm(st); lastBar = -1; seqCmd('clockout 1'); }
}

export function brainData(): BrainSet { return brain; }

/** No songs yet: build the temporary default from the scenes that hold a clip. */
function ensureSong(): void {
    if (brain.songs.length > 0) return;
    let existing = 0;
    for (const t of seqState.session) existing |= t.exist;
    brain.songs.push(defaultSong(existing));
    markUiStateDirty();
}

/* ---- on / off ------------------------------------------------------------ */

export function brainEnabled(): boolean { return enabled; }

/** True while the Live screen is up — the pads are Brain's, not notes. */
export function brainLiveActive(): boolean {
    return appState.currentView === VIEW_BRAIN;
}

/** Shift+Step 4. */
export function brainShortcut(): void {
    if (brainLiveActive()) {
        brainSwitch(false);
        appState.currentView = closeParamPage();
    } else {
        brainSwitch(true);
        openParamPage(VIEW_BRAIN);
    }
    appState.dirty = true;
}

function brainSwitch(on: boolean): void {
    if (on === enabled) return;
    enabled = on;
    lastBar = -1; lastRamp = -1; awaitReset = false;
    wasPlaying = seqState.playing;
    if (on) { ensureSong(); schedArm(st); } else schedOff(st);
    seqCmd('clockout ' + (on ? 1 : 0));
}

/* ---- the show ------------------------------------------------------------ */

function run(actions: BrainAction[]): void {
    for (const a of actions) {
        if (a.kind === 'bpm') { seqCmd('bpm ' + a.x100); seqState.bpmX100 = a.x100; }
    }
    for (const a of actions) {
        if (a.kind === 'launch') seqCmd('scene ' + a.scene);
        else if (a.kind === 'stop') { seqCmd('stop'); seqState.playing = false; }
    }
    if (actions.length > 0) appState.dirty = true;
}

/** Play was pressed with the transport stopped. True = Brain started the show
 *  (the caller must not also send `play`). */
export function brainPlay(): boolean {
    if (!enabled || seqState.playing || brain.songs.length === 0) return false;
    const actions = schedPlay(st, brain);
    run(actions);
    const first = actions.find((a) => a.kind === 'launch');
    const hasClip = first && first.kind === 'launch'
        && seqState.session.some((t) => (t.exist & (1 << first.scene)) !== 0);
    if (!hasClip) seqCmd('play');          // an empty first scene still starts the clock
    seqState.playing = true;
    wasPlaying = true;
    awaitReset = true;
    lastBar = -1; lastRamp = -1;
    return true;
}

/** Once per UI tick. */
export function brainTick(): void {
    if (!enabled) return;
    const playing = seqState.playing;
    if (playing !== wasPlaying) {
        wasPlaying = playing;
        if (!playing) schedArm(st);        // stopped: back to waiting for Play / Skip
        else { schedArm(st); awaitReset = true; }   // started by hand: Skip joins the show
        lastBar = -1; lastRamp = -1;
        appState.dirty = true;
    }
    if (!playing) return;
    const tick = seqState.engineTick;
    if (awaitReset) {
        if (tick >= TICKS_PER_BAR) return;
        awaitReset = false;
    }
    const bar = Math.floor(tick / TICKS_PER_BAR);
    if (bar !== lastBar) {
        lastBar = bar;
        run(schedBar(st, brain, bar, seqState.bpmX100));
        appState.dirty = true;
    }
    const r = schedRampBpm(st, tick);
    if (r > 0 && Math.abs(r - lastRamp) >= RAMP_STEP_X100) {
        lastRamp = r;
        seqCmd('bpm ' + r);
        seqState.bpmX100 = r;
        appState.dirty = true;
    }
}

/* ---- pads ---------------------------------------------------------------- */

/** A pad press on the Live screen. Always consumed. */
export function brainPad(padNote: number, padMin: number): void {
    const i = padNote - padMin;
    if (i === PAD_HOLD) run(schedHold(st, !st.held));
    else if (i === PAD_SKIP) schedSkip(st);
    appState.dirty = true;
}

/** Colour of pad `i` (0-31) on the Live screen. */
export function brainPadColor(i: number): number {
    if (i === PAD_HOLD) return st.held ? C_REC_RED : C_DARKGREY;
    if (i === PAD_SKIP) return st.skip || st.queued ? C_GREEN : C_WHITE;
    return C_BLACK;
}

/* ---- screen -------------------------------------------------------------- */

export interface BrainVM extends Readout { bpm: number; playing: boolean; enabled: boolean; scenes: number; }

export function buildBrainVM(): BrainVM {
    return { ...schedReadout(st, brain, Math.max(lastBar, 0)),
        bpm: seqState.bpmX100 / 100, playing: seqState.playing, enabled, scenes: SCENES };
}
