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
 * The songs live in the Set (ui-state.ts stores `brainToJson()`). With none
 * yet, a default one is built from the scenes that hold a clip (model.ts
 * `defaultSong`); the editor (edit.ts) takes it from there.
 *
 * Fase B adds, on the same screen:
 *  - the song editor: Jog click opens the song list; see edit.ts for the modes.
 *  - cues: Shift + scene pad edits what a section sends when it starts (PC +
 *    bank, CC, mute, tempo). They go out through the cue queue (cues.ts), MIDI
 *    `lead_ms` early per device (devices.ts, devices.json).
 *  - the setlist: the song pads (top row) arm the next song; Shift = next bar.
 *
 * Pads while the screen is up (bottom row = 0):
 *   0 hold   1 skip   16-23 scenes 1-8 (plain: insert in the order, Shift: cues)
 *   24-31 songs 1-8 (arm; Shift = jump at the next bar) */

import { appState, VIEW_BRAIN } from '../app/state.js';
import { platform } from '../platform/index.js';
import { seqCmd } from '../seq/engine.js';
import { seqToast } from '../seq/render.js';
import { isMuted, toggleMute } from '../mixer/track-mutes.js';
import { textEntry } from '../renderer/text-entry-lib.js';
import { seqState } from '../seq/state.js';
import { openParamPage, closeParamPage } from '../seq/param-page.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';
import { C_BLACK, C_GREEN, C_REC_RED, C_WHITE, C_DARKGREY } from '../seq/colors.js';
import {
    type BrainSet, brainParse, brainSerialize, defaultSong, emptyBrain, SCENES, songRename,
} from './model.js';
import {
    type BrainAction, type Readout, TICKS_PER_BAR,
    schedArm, schedBar, schedFix, schedHold, schedNew, schedOff, schedPick, schedPlay, schedRampBpm,
    schedReadout, schedSkip,
} from './sched.js';
import {
    type Ed, cueText, edBack, edClick, edDelete, edFix, edJog, edKnob, edNew,
    edScene, edStep,
} from './edit.js';
import { type Cell, cueCells, songCells } from './knobs.js';
import { type Device, DEVICES_PATH, clockWanted, devicesParse, sharedChannels } from './devices.js';
import {
    type CueOut, type CueRamp, cueCancel, cueCompile, cueEnqueue, cueFlush, cueQueueNew, cueRampAt,
    msToBoundary,
} from './cues.js';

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
const ed: Ed = edNew();
let devices: Device[] = [];
const cueQ = cueQueueNew();
let cueRamp: CueRamp | null = null;
let lastCueRamp = -1;

/** devices.json, read when Brain switches on (a hand edit shows on the next entry). */
function loadDevices(): void {
    try { devices = devicesParse(platform.readFile(DEVICES_PATH)); } catch { devices = []; }
}

/* ---- the Set's data ------------------------------------------------------ */

/** What ui-state.ts saves in the Set. */
export function brainToJson(): BrainSet { return brainSerialize(brain); }

/** A Set was opened (or reset): adopt its songs. A running Brain starts over. */
export function brainLoad(o: unknown): void {
    brain = o === undefined ? emptyBrain() : brainParse(o);
    st.armed = -1;
    cueCancel(cueQ); cueRamp = null;
    Object.assign(ed, edNew());
    if (enabled) { ensureSong(); schedArm(st); lastBar = -1; seqCmd('clockout ' + (clockWanted(devices) ? 1 : 0)); }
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
        ed.mode = 'live'; ed.confirm = false;
        openParamPage(VIEW_BRAIN);
    }
    appState.dirty = true;
}

function brainSwitch(on: boolean): void {
    if (on === enabled) return;
    enabled = on;
    lastBar = -1; lastRamp = -1; awaitReset = false;
    wasPlaying = seqState.playing;
    if (on) { loadDevices(); ensureSong(); schedArm(st); } else { schedOff(st); cueCancel(cueQ); cueRamp = null; }
    seqCmd('clockout ' + (on && clockWanted(devices) ? 1 : 0));
}

/* ---- the show ------------------------------------------------------------ */

/** Wall-clock ms of the next bar line (now, with the transport stopped). */
function nextBarAt(): number {
    return Date.now() + (seqState.playing ? msToBoundary(seqState.engineTick, seqState.bpmX100, TICKS_PER_BAR) : 0);
}

/** Do `actions`. `boundary` = when a launch among them lands (the bar line):
 *  that is when the section's cues are due. */
function run(actions: BrainAction[], boundary: number): void {
    for (const a of actions) {
        if (a.kind === 'bpm') { seqCmd('bpm ' + a.x100); seqState.bpmX100 = a.x100; cueRamp = null; }
    }
    /* A new launch replaces whatever was in flight, cues included: the ones
     * not yet sent are the old launch's, and a recalled launch has none. */
    if (actions.some((a) => a.kind === 'launch')) cueCancel(cueQ);
    for (const a of actions) {
        if (a.kind === 'launch') {
            seqCmd('scene ' + a.scene);
            const song = a.song !== undefined ? brain.songs[a.song] : undefined;
            if (song) cueEnqueue(cueQ, cueCompile(song.cues[a.scene], devices, boundary));
        } else if (a.kind === 'stop') { seqCmd('stop'); seqState.playing = false; }
    }
    if (actions.length > 0) appState.dirty = true;
}

/** One due cue output. */
function cueSink(o: CueOut): void {
    if (o.kind === 'midi') platform.externalSend(o.msg);
    else if (o.kind === 'mute') { if (isMuted(o.track) !== o.on) toggleMute(o.track); }
    else if (o.bars <= 0) { seqCmd('bpm ' + o.x100); seqState.bpmX100 = o.x100; cueRamp = null; appState.dirty = true; }
    else { cueRamp = { from: seqState.bpmX100, to: o.x100, tick0: seqState.engineTick, bars: o.bars }; lastCueRamp = -1; }
}

/** Play was pressed with the transport stopped. True = Brain started the show
 *  (the caller must not also send `play`). */
export function brainPlay(): boolean {
    if (!enabled || seqState.playing || brain.songs.length === 0) return false;
    const actions = schedPlay(st, brain);
    run(actions, Date.now());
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
    cueFlush(cueQ, Date.now(), cueSink);
    const playing = seqState.playing;
    if (playing !== wasPlaying) {
        wasPlaying = playing;
        if (!playing) { schedArm(st); cueCancel(cueQ); cueRamp = null; }   // stopped: back to waiting for Play / Skip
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
        run(schedBar(st, brain, bar, seqState.bpmX100), nextBarAt());
        appState.dirty = true;
    }
    if (cueRamp) {
        const c = cueRampAt(cueRamp, tick, TICKS_PER_BAR);
        if (Math.abs(c.x100 - lastCueRamp) >= RAMP_STEP_X100 || c.done) {
            lastCueRamp = c.x100;
            seqCmd('bpm ' + c.x100);
            seqState.bpmX100 = c.x100;
            appState.dirty = true;
        }
        if (c.done) cueRamp = null;
    }
    const r = schedRampBpm(st, tick);
    if (r > 0 && Math.abs(r - lastRamp) >= RAMP_STEP_X100) {
        lastRamp = r;
        seqCmd('bpm ' + r);
        seqState.bpmX100 = r;
        appState.dirty = true;
    }
}

/* ---- controls ------------------------------------------------------------ */

const SCENE_PAD0 = 16;   // pads 16-23: scenes 1-8
const SONG_PAD0 = 24;    // pads 24-31: songs 1-8

/** The song Live is showing: the one playing, else the first. */
function liveSong(): number {
    const r = schedReadout(st, brain, Math.max(lastBar, 0));
    return r.songIdx >= 0 ? r.songIdx : 0;
}

/** The songs changed: save the Set, keep the cursors and the scheduler valid. */
function changed(): void {
    markUiStateDirty();
    edFix(ed, brain);
    schedFix(st, brain);
    appState.dirty = true;
}

/** A pad press on the Live screen. Always consumed. */
export function brainPad(padNote: number, padMin: number, shift = false): void {
    const i = padNote - padMin;
    if (i === PAD_HOLD) run(schedHold(st, !st.held), nextBarAt());
    else if (i === PAD_SKIP) schedSkip(st);
    else if (i >= SCENE_PAD0 && i < SCENE_PAD0 + SCENES) {
        if (edScene(ed, brain, i - SCENE_PAD0, shift, liveSong())) changed();
    } else if (i >= SONG_PAD0 && i - SONG_PAD0 < brain.songs.length) {
        const s = i - SONG_PAD0;
        if (ed.mode === 'songs') ed.list = s;
        run(schedPick(st, brain, s, shift && seqState.playing), nextBarAt());
    }
    appState.dirty = true;
}

/** A step button (no Shift) on the Live screen. */
export function brainStep(button: number): void {
    edStep(ed, brain, button);
    appState.dirty = true;
}

export function brainJog(delta: number): void { edJog(ed, brain, delta); appState.dirty = true; }

export function brainKnob(k: number, delta: number, shift = false): void {
    if (edKnob(ed, brain, k, delta, Date.now(), shift)) changed();
    appState.dirty = true;
}

/** A finger on / off knob `k`: its cell lights while held. */
export function brainKnobTouch(k: number, down: boolean): void {
    if (k < 0 || k > 7) return;
    ed.held = down ? ed.held | (1 << k) : ed.held & ~(1 << k);
    appState.dirty = true;
}

/** Back: one level up the editor. False at Live — the caller closes the screen. */
export function brainBack(): boolean {
    const used = edBack(ed);
    if (used) appState.dirty = true;
    return used;
}

/** Deleting a song renumbers the rest, which a running show points into. */
function deleteNow(): void {
    if (ed.mode === 'songs' && ed.confirm && enabled && seqState.playing) {
        ed.confirm = false;
        seqToast('STOP BEFORE DELETING A SONG');
        return;
    }
    if (edDelete(ed, brain)) changed();
}

export function brainClick(): void {
    if (ed.mode === 'songs' && ed.confirm) deleteNow();
    else if (edClick(ed, brain, liveSong())) changed();
    appState.dirty = true;
}

function rename(idx: number): void {
    const song = brain.songs[idx];
    if (!song) return;
    const te = textEntry();
    if (!te) { seqToast('RENAME NEEDS NEWER SCHWUNG'); return; }
    te.openTextEntry({
        title: '',
        initialText: song.name,
        onConfirm: (text: string) => { songRename(song, text); changed(); },
        onCancel: () => { appState.dirty = true; },
    });
}

/** Capture = rename, Delete = delete, on the song (list / settings) or the step / cue. */
export function brainButton(b: 'capture' | 'delete'): void {
    if (b === 'delete') deleteNow();
    else if (ed.mode === 'songs') rename(ed.list);
    else if (ed.mode === 'song') rename(ed.song);
    appState.dirty = true;
}

/* ---- LEDs ---------------------------------------------------------------- */

const SCENE_DIM = [85, 99, 69, 109];    // the dim track colours, one per scene mod 4

/** Colour of pad `i` (0-31) on the Live screen. */
export function brainPadColor(i: number): number {
    if (i === PAD_HOLD) return st.held ? C_REC_RED : C_DARKGREY;
    if (i === PAD_SKIP) return st.skip || st.queued ? C_GREEN : C_WHITE;
    const r = schedReadout(st, brain, Math.max(lastBar, 0));
    if (i >= SCENE_PAD0 && i < SCENE_PAD0 + SCENES) {
        const sc = i - SCENE_PAD0;
        if (ed.mode === 'cues' && ed.scene === sc) return C_REC_RED;
        if (r.scene === sc && st.phase === 'song') return C_GREEN;
        const song = brain.songs[ed.mode === 'live' ? liveSong() : ed.song];
        if (song && song.cues[sc].length > 0) return C_WHITE;
        return song && song.order.includes(sc) ? SCENE_DIM[sc % 4] : C_BLACK;
    }
    if (i >= SONG_PAD0 && i - SONG_PAD0 < brain.songs.length) {
        const s = i - SONG_PAD0;
        if (r.armed === s) return C_WHITE;
        if (r.songIdx === s && st.phase === 'song') return C_GREEN;
        return SCENE_DIM[1];
    }
    return C_BLACK;
}

/** The 16 step buttons on the Live screen: the order while it is being edited
 *  (the page of the cursor), dark otherwise. Null = Live is not up. */
export function brainStepLeds(): number[] | null {
    if (!brainLiveActive()) return null;
    const out: number[] = new Array(16).fill(C_BLACK);
    const song = brain.songs[ed.song];
    if (ed.mode !== 'seq' || !song) return out;
    const r = schedReadout(st, brain, Math.max(lastBar, 0));
    const base = Math.floor(ed.cur / 16) * 16;
    for (let n = 0; n < 16 && base + n < song.order.length; n++) {
        const i = base + n;
        out[n] = i === ed.cur ? C_WHITE
            : r.songIdx === ed.song && st.phase === 'song' && r.step === i + 1 ? C_GREEN
            : SCENE_DIM[song.order[i] % 4];
    }
    return out;
}

/* ---- screen -------------------------------------------------------------- */

/** A list page of the editor (songs, settings, order, cues). */
export interface ListVM {
    title: string;
    big?: string;                // the primary line, in the big face
    right: string;
    rows: string[];
    cells?: Cell[];              // param-page cells (knob N = cell N), instead of rows
    lit?: number;                // bitmask of the cells a finger / a recent turn lights
    sel: number;                 // -1 = none highlighted
    detail: string;              // one line under the list
    footer: ('capture' | 'delete')[];
    confirm: string;             // non-empty = a delete is armed
}

export interface BrainVM extends Readout {
    bpm: number; playing: boolean; enabled: boolean; scenes: number;
    list: ListVM | null;         // null = the Live screen itself
    nextText: string;            // name of the next song, for the preview
    armedName: string;           // the song armed to follow, '' = none
    warn: string;                // optional: devices sharing a MIDI channel
}

function listVM(): ListVM | null {
    const song = brain.songs[ed.song];
    const lit = ed.held | (ed.hot >= 0 && Date.now() - ed.hotAt < 700 ? 1 << ed.hot : 0);
    const r = schedReadout(st, brain, Math.max(lastBar, 0));
    if (ed.mode === 'songs') {
        const rows = brain.songs.map((s, i) => (i + 1) + ' ' + s.name
            + (r.armed === i ? ' NEXT' : r.songIdx === i && st.phase === 'song' ? ' >' : ''));
        if (brain.songs.length < 8) rows.push('[NEW]');
        const del = ed.confirm ? brain.songs[ed.list] : undefined;
        return { title: 'SONGS', right: brain.songs.length + '/8', rows, sel: ed.list,
            detail: 'PADS 25-32 = ARM', footer: ['capture', 'delete'],
            confirm: del ? 'DELETE ' + del.name + '?' : '' };
    }
    if (!song) return null;
    if (ed.mode === 'song') {
        return { title: song.name, right: (ed.song + 1) + '/' + brain.songs.length,
            rows: [], cells: songCells(brain, song), lit, sel: -1,
            detail: 'CLICK=ORDER', footer: ['capture'], confirm: '' };
    }
    if (ed.mode === 'seq') {
        const n = song.order.length, i = ed.cur;
        const own = song.stepBars[i] > 0;
        const strip: string[] = [];
        for (let k = Math.max(0, i - 3); k < Math.min(n, i + 5); k++)
            strip.push(k === i ? '[' + (song.order[k] + 1) + ']' : String(song.order[k] + 1));
        return { title: song.name, right: 'PG ' + (Math.floor(i / 16) + 1) + '/' + Math.ceil(n / 16),
            big: 'STEP ' + (i + 1) + '/' + n,
            rows: ['SCENE ' + (song.order[i] + 1) + '  BARS ' + (own ? song.stepBars[i] : song.bars + ' (SONG)'),
                strip.join(' ')],
            sel: -1, detail: 'PAD=ADD K1=MOVE K2=BARS', footer: ['delete'], confirm: '' };
    }
    if (ed.mode === 'cues') {
        const cues = song.cues[ed.scene];
        const rows = cues.map((c) => cueText(c, devices));
        if (cues.length < 8) rows.push('[ADD]');
        const c = cues[ed.cue];
        return { title: 'CUES SCENE ' + (ed.scene + 1), right: song.name, rows, sel: ed.cue,
            cells: c ? cueCells(c, devices) : undefined, lit,
            detail: c ? '' : 'CLICK = ADD CUE',
            footer: ['delete'], confirm: '' };
    }
    return null;
}

/** Name of the song that follows the current segment (or of the first, from the intro). */
function nextSongText(): string {
    const r = schedReadout(st, brain, Math.max(lastBar, 0));
    const idx = r.phase === 'intro' ? (st.armed >= 0 ? st.armed : 0)
        : r.next.kind === 'song' || r.next.kind === 'ramp' ? r.next.song : -1;
    const s = brain.songs[idx];
    return s ? s.name : '';
}

export function buildBrainVM(): BrainVM {
    const shared = sharedChannels(devices);
    return { ...schedReadout(st, brain, Math.max(lastBar, 0)),
        bpm: seqState.bpmX100 / 100, playing: seqState.playing, enabled, scenes: SCENES,
        list: listVM(), nextText: nextSongText(), armedName: brain.songs[st.armed]?.name ?? '',
        warn: shared.length ? 'SHARED CH ' + shared.join(',') : '' };
}
