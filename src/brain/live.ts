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
 * Pads while the screen is up (index i = padNote - padMin, bottom row = 0-7):
 *   column 7 (reserved, every page): 31 HOLD, 23 SKIP, 15 FILL, 7 PANIC (hold 5 s)
 *   0-6 and 8-14: the 14 KO FX (momentary, kofx.ts KOFX_PAD_MODE)
 *   16-22 scenes of the page (plain: LAUNCH that scene at the
 *   next bar and carry on with the song's order afterwards, or insert it in the
 *   order while the order is edited; Shift: cues)
 *   24-30 songs of the page (arm; Shift = jump at the next bar)
 * Pages: the arrows < > turn the scenes' page (32 scenes = 5 pages of 7),
 * Shift + < > the songs' (32 songs = 5 pages of 7; with a setlist, its page). */

import { appState, VIEW_BRAIN } from '../app/state.js';
import { platform } from '../platform/index.js';
import { seqCmd } from '../seq/engine.js';
import { seqToast } from '../seq/render.js';
import { brainPlayLeds, brainPlayReset, brainPlayStep } from './play-track.js';
import { type SongOver, effSong } from './over.js';
import { isMuted, toggleMute } from '../mixer/track-mutes.js';
import { textEntry } from '../renderer/text-entry-lib.js';
import { seqState } from '../seq/state.js';
import { openParamPage, closeParamPage } from '../seq/param-page.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';
import { C_BLACK, C_GREEN, C_REC_RED, C_WHITE, C_LIGHTGREY, WHITE_BRIGHT, WHITE_DIM } from '../seq/colors.js';
import {
    type BrainSet, brainMoveSong, brainParse, brainSerialize, defaultSong, emptyBrain, MAX_SONGS, SCENES, SCENE_PAGE, SCENE_PAGES, SONG_PAGE, songRename,
} from './model.js';
import {
    type BrainAction, type Readout, TICKS_PER_BAR,
    schedArm, schedBar, schedFix, schedHold, schedNew, schedOff, schedPick, schedPlay, schedRampBpm,
    schedFill, schedJump, schedSwap, schedReadout, schedSkip, schedEnter,
} from './sched.js';
import {
    type Ed, cueText, edBack, edClick, edDelete, edFix, edJog, edKnob, edNew,
    edScene, edStep,
} from './edit.js';
import { type Cell, cueCells, fillCells, knobsNew, songCells } from './knobs.js';
import { safeRead, safeWrite } from './safe-file.js';
import { type Device, DEVICES_PATH, clockWanted, devicesParse, devicesSerialize, sharedChannels } from './devices.js';
import { type Macro, macroCells, macroMsg, macroText } from './macros.js';
import { macroTurn } from './macro-knobs.js';
import {
    KOFX_PAD_MODE, kofxActive, kofxData, kofxEnter, kofxKnob, kofxLoad, kofxOnChange, kofxPadColor, kofxPadDown,
    kofxPadUp, kofxPanic, kofxResetMode, KOFX_MODE_NAMES, kofxSerialize, kofxTick, kofxVM, type KofxVM,
} from './kofx.js';
import { devAdd, devCells, devJog, devKnob, devRemove, devText } from './devedit.js';
import { PANIC_PAD, panicBlink, panicCount, panicDue, panicMsgs } from './panic.js';
import {
    slBackIn, slButtonIn, slClickIn, slDevBack, slEdit, slFlush, slJogIn, slLeaveDevices, slLevel, slLoad, slLoaded, slOverNow,
    slMoveIn, slOpenTop, slReset, slReturns, slSongBack, slSongOpened, slTakeEdit,
} from './setlist-live.js';
import { slArmedName, slEntryScene, slHandoff, slPadColor, slPadPress, slPadsOn, slPage, slPageNow, slPages, slSync, slTargetName, slTick } from './setlist-pads.js';
import { slListVM } from './setlist-vm.js';
import {
    type CueOut, type CueRamp, cueCancel, cueCompile, cueEnqueue, cueFlush, cueQueueNew, cueRampAt,
    msToBoundary,
} from './cues.js';

/* Column 7 of the pad grid is reserved, top to bottom: HOLD, SKIP, FILL, PANIC. */
const PAD_HOLD = 31;    // hold the current scene
const PAD_SKIP = 23;    // go to the next step at the next bar
const PAD_FILL = 15;    // one bar of the song's fill scene, then back to the section
const PAD_PANIC = PANIC_PAD;   // 7: hold 5 s = panic
const MACRO_SHOW_MS = 1500;
const DEV_SAVE_MS = 400;
const RAMP_STEP_X100 = 10;   // resend the ramp tempo every 0.1 BPM

let brain: BrainSet = emptyBrain();
const st = schedNew();
let enabled = false;
let wasPlaying = false;
let awaitReset = false;      // a start just happened: ignore the old tick until it rewinds
let lastBar = -1;
let lastRamp = -1;
const ed: Ed = edNew();
const devices: Device[] = [];       // mutated in place (the devices page edits it)
const cueQ = cueQueueNew();
let cueRamp: CueRamp | null = null;
let lastCueRamp = -1;
const macroAcc = knobsNew();
const macroPend: (Macro | null)[] = new Array(8).fill(null);   // sent once per tick
let macroShow = '', macroShowAt = 0;
let panicAt = 0;                 // full-screen PANIC!!! for PANIC_SHOW_MS
const PANIC_SHOW_MS = 1500;
let panicDownAt = 0;             // when the PANIC pad went down (0 = up); measured with Date.now
let panicFired = false;
let panicShown = 0;              // last countdown number put on the screen
let scenePage = 0;                   // Live: which 7 scenes the pad row shows (0..SCENE_PAGES-1)
let songPage = 0;                    // Live: which 7 songs the top row shows (no setlist)
let devDirtyAt = 0;                  // when the devices page last changed something (0 = clean)

/** devices.json, read when Brain switches on (a hand edit shows on the next entry). */
function loadDevices(): void {
    devices.length = 0;
    try { devices.push(...devicesParse(safeRead(DEVICES_PATH))); } catch { /* none */ }
}

/** The devices page changed something: save devices.json shortly, apply the clock choice. */
function devFlush(force: boolean): void {
    if (devDirtyAt === 0 || (!force && Date.now() - devDirtyAt < DEV_SAVE_MS)) return;
    devDirtyAt = 0;
    safeWrite(DEVICES_PATH, devicesSerialize(devices));
    if (enabled) seqCmd('clockout ' + (clockWanted(devices) ? 1 : 0));
}

/** Everything quiet: All Notes / Sound Off on every channel, Stop, back to waiting. */
function panic(): void {
    for (const m of panicMsgs()) platform.externalSend(m);
    seqCmd('stop'); seqState.playing = false;
    schedArm(st); cueCancel(cueQ); cueRamp = null;
    kofxPanic();
    panicAt = Date.now();
    appState.dirty = true;
}

/* ---- the Set's data ------------------------------------------------------ */

/** What ui-state.ts saves in the Set. */
export function brainToJson(): BrainSet & { kofx: unknown } { return { ...brainSerialize(brain), kofx: kofxSerialize(kofxData()) }; }

/** A Set was opened (or reset): adopt its songs. A running Brain starts over. */
export function brainLoad(o: unknown): void {
    brain = o === undefined ? emptyBrain() : brainParse(o);
    showCache = null;
    kofxLoad(o === undefined ? undefined : (o as any)?.kofx);
    st.armed = -1; songPage = 0;
    cueCancel(cueQ); cueRamp = null;
    Object.assign(ed, edNew());
    if (enabled) { ensureSong(); schedArm(st); lastBar = -1; seqCmd('clockout ' + (clockWanted(devices) ? 1 : 0)); }
    slLoaded();
    if (slTakeEdit()) openSongEditor();
}

/** The first song of the open Set in the song editor (a setlist click); Back returns to the setlist. */
function openSongEditor(): void {
    if (brain.songs.length === 0) return;
    ed.mode = 'song'; ed.song = 0; ed.page = 0; ed.confirm = false;
    slSongOpened();
    appState.dirty = true;
}

export function brainData(): BrainSet { return brain; }

/* What the SCHEDULER plays: the open Set's Brain with the current liveset entry's
 * overrides applied to its first song (over.ts). `brain` stays the Set's own
 * default — it is what knobs edit and what ui-state.json saves. */
let showCache: { src: BrainSet; over: SongOver | undefined; out: BrainSet } | null = null;
function show(): BrainSet {
    const over = slOverNow();
    if (!over || brain.songs.length === 0) return brain;
    if (showCache && showCache.src === brain && showCache.over === over) return showCache.out;
    const out = { ...brain, songs: [effSong(brain.songs[0], over), ...brain.songs.slice(1)] };
    showCache = { src: brain, over, out };
    return out;
}

/* ---- the web manager's doors (brain/web-service.ts) ----------------------- */

/** The web edited the open Set's songs: adopt them like a knob edit (changed()), with
 *  no schedArm / cueCancel — the show keeps playing and re-reads the song at the next bar. */
export function brainWebApply(next: BrainSet): void {
    brain.intro = next.intro;
    brain.songs = next.songs;
    brain.sceneNames = next.sceneNames;
    brain.color = next.color;
    changed();   // (also drops showCache)
}

/** The knob editor has song `song` open (-1 = the song list). The web must not edit under it. */
export function brainWebEditing(song: number): boolean {
    if (!enabled || ed.mode === 'live' || ed.mode === 'devices') return false;
    if (song < 0) return true;
    return ed.mode === 'songs' ? ed.list === song : ed.song === song;
}

export const brainWebPlaying = (): boolean => enabled && seqState.playing;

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
        brainPlayReset();
        ed.mode = 'live'; ed.confirm = false; slReset();
        openParamPage(VIEW_BRAIN);
    }
    appState.dirty = true;
}

function brainSwitch(on: boolean): void {
    if (on === enabled) return;
    enabled = on;
    lastBar = -1; lastRamp = -1; awaitReset = false;
    wasPlaying = seqState.playing;
    if (on) { loadDevices(); slLoad(); ensureSong(); schedArm(st); kofxOnChange(markUiStateDirty); kofxEnter(); } else { schedOff(st); cueCancel(cueQ); cueRamp = null; slFlush(true); }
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
    if (actions.some((a) => a.kind === 'launch' && !a.fill)) cueCancel(cueQ);
    for (const a of actions) {
        if (a.kind === 'launch') {
            if (!a.now) seqCmd('scene ' + a.scene);
            const song = a.song !== undefined ? brain.songs[a.song] : undefined;
            if (song) cueEnqueue(cueQ, cueCompile(song.cues[a.scene], devices, boundary));
            if (a.mute !== undefined) {         // the section's muted-track mask lands on its bar line
                const m = a.mute;
                for (let tr = 0; tr < 16; tr++) cueEnqueue(cueQ, [{ at: boundary, kind: 'mute', track: tr, on: (m & (1 << tr)) !== 0 }]);
            }
        } else if (a.kind === 'stop') { seqCmd('stop'); seqState.playing = false; }
        else if (a.kind === 'handoff') slHandoff();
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
    const actions = schedPlay(st, show());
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
    const kmsg = kofxTick(seqState.chainPending);
    if (kmsg) seqToast(kmsg);
    devFlush(false);
    if (!seqState.playing) slTick(0, false);
    for (let k = 0; k < 8; k++) {
        const m = macroPend[k];
        if (m) { macroPend[k] = null; platform.externalSend(macroMsg(m, devices)); }
    }
    if (panicDownAt > 0) {
        const now = Date.now();
        if (!brainLiveActive()) { panicDownAt = 0; panicShown = 0; }   // left the screen with the pad down: its release never comes
        else if (!panicFired && panicDue(panicDownAt, now)) { panicFired = true; panicShown = 0; panic(); }
        else {
            const n = panicFired ? 0 : panicCount(panicDownAt, now);
            if (n !== panicShown) { panicShown = n; appState.dirty = true; }
        }
    }
    if (panicAt && Date.now() - panicAt > PANIC_SHOW_MS) { panicAt = 0; appState.dirty = true; }
    if (macroShow && Date.now() - macroShowAt > MACRO_SHOW_MS) { macroShow = ''; appState.dirty = true; }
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
    if (slTick(bar, true)) {
        /* A setlist hand-over has swapped in: step 1 of its song sounds from this very bar
         * (the engine launched it with the swap), so the bars count from here. */
        lastBar = bar;
        run(schedEnter(st, show(), bar, slEntryScene()), Date.now());
        appState.dirty = true;
    }
    if (bar !== lastBar) {
        lastBar = bar;
        slSync(st);
        run(schedBar(st, show(), bar, seqState.bpmX100), nextBarAt());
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

const SCENE_PAD0 = 16;   // pads 16-22: the 7 scenes of the page
const SONG_PAD0 = 24;    // pads 24-30: the 7 songs of the page

/** The song Live is showing: the one playing, else the first. */
function liveSong(): number {
    const r = schedReadout(st, show(), Math.max(lastBar, 0));
    return r.songIdx >= 0 ? r.songIdx : 0;
}

/** The songs changed: save the Set, keep the cursors and the scheduler valid. */
function changed(): void {
    showCache = null;
    markUiStateDirty();
    edFix(ed, brain);
    schedFix(st, show());
    songPage = Math.min(songPage, pageCount(brain.songs.length, SONG_PAGE) - 1);
    appState.dirty = true;
}

/** A pad press on the Live screen. Always consumed. */
export function brainPad(padNote: number, padMin: number, shift = false): void {
    const i = padNote - padMin;
    /* KO FX first: the only work before its param write is the index. */
    const km = i >= 0 && i < KOFX_PAD_MODE.length ? KOFX_PAD_MODE[i] : -1;
    if (km >= 0) {
        if (shift) { if (kofxResetMode(km)) seqToast('KO ' + KOFX_MODE_NAMES[km] + ' RESET'); }
        else kofxPadDown(km);
        appState.dirty = true; return;
    }
    if (i === PAD_PANIC) { if (panicDownAt === 0) { panicDownAt = Date.now(); panicFired = false; } }
    else if (i === PAD_HOLD) run(schedHold(st, !st.held), nextBarAt());
    else if (i === PAD_SKIP) schedSkip(st);
    else if (i === PAD_FILL) run(schedFill(st, show()), nextBarAt());
    else if (i >= SCENE_PAD0 && i < SCENE_PAD0 + SCENE_PAGE) {
        const sc = scenePage * SCENE_PAGE + i - SCENE_PAD0;
        if (sc >= SCENES) { /* past the last scene: nothing */ }
        else if (!shift && ed.mode === 'live' && !onSetlist()) jumpScene(sc);
        else if (edScene(ed, brain, sc, shift, liveSong())) changed();
    } else if (i >= SONG_PAD0 && i < SONG_PAD0 + SONG_PAGE && slPadsOn()) {
        /* The intro loops forever: a song picked there enters on the next bar. */
        const now = (shift || st.phase === 'intro') && seqState.playing;
        if (slPadPress(i - SONG_PAD0, now, st)) run(schedPick(st, show(), 0, now), nextBarAt());
    } else if (i >= SONG_PAD0 && i < SONG_PAD0 + SONG_PAGE && songPage * SONG_PAGE + i - SONG_PAD0 < brain.songs.length) {
        const s = songPage * SONG_PAGE + i - SONG_PAD0;
        if (ed.mode === 'songs') ed.list = s;
        run(schedPick(st, show(), s, (shift || st.phase === 'intro') && seqState.playing), nextBarAt());
    }
    appState.dirty = true;
}

/** Live, plain scene pad: launch `scene` at the next bar over the song in course
 *  (sched.ts schedJump). Nothing when the show is not playing or the scene holds no clip. */
function jumpScene(scene: number): void {
    if (!enabled || !seqState.playing) return;
    if (!seqState.session.some((t) => (t.exist & (1 << scene)) !== 0)) return;
    run(schedJump(st, brain, scene), nextBarAt());
}

const pageCount = (n: number, per: number): number => Math.max(1, Math.ceil(n / per));

/** The Move's < > on the Live screen (always consumed there). Plain: the scenes'
 *  page; Shift: the songs' page (with a setlist: its page). */
export function brainArrow(dir: number, shift: boolean): void {
    if (!onSetlist() && ed.mode !== 'devices') {
        if (!shift) scenePage = Math.max(0, Math.min(SCENE_PAGES - 1, scenePage + dir));
        else if (slPadsOn()) slPage(dir);
        else songPage = Math.max(0, Math.min(pageCount(brain.songs.length, SONG_PAGE) - 1, songPage + dir));
        appState.dirty = true;
    }
}

/** LED of the < / > arrow on the Live screen: lit while that page exists. */
export function brainArrowLed(dir: number, shift: boolean): number {
    const lo = 0, hi = !shift ? SCENE_PAGES - 1 : slPadsOn() ? slPages() - 1 : pageCount(brain.songs.length, SONG_PAGE) - 1;
    const p = !shift ? scenePage : slPadsOn() ? slPageNow() : songPage;
    return (dir < 0 ? p > lo : p < hi) ? WHITE_BRIGHT : WHITE_DIM;
}

/** A pad released (releasing PANIC before 5 s cancels it). */
export function brainPadUp(padNote: number, padMin: number): void {
    const i = padNote - padMin;
    const km = i >= 0 && i < KOFX_PAD_MODE.length ? KOFX_PAD_MODE[i] : -1;
    if (km >= 0) { kofxPadUp(km); appState.dirty = true; return; }
    if (i === PAD_PANIC) { panicDownAt = 0; panicFired = false; if (panicShown !== 0) { panicShown = 0; appState.dirty = true; } }
}

/** A step button (no Shift) on the Live screen. */
export function brainStep(button: number): void {
    if (ed.mode !== 'seq') brainPlayStep(button);   // one click = play that track
    else edStep(ed, brain, button);
    appState.dirty = true;
}

/** Live with a setlist screen up: the controls are the setlist's, not the Set's. */
const onSetlist = (): boolean => ed.mode === 'live' && slLevel() !== 'off';

export function brainJog(delta: number): void {
    if (onSetlist()) slJogIn(delta);
    else if (ed.mode === 'devices') ed.dev = devJog(ed.dev, devices, delta);
    else edJog(ed, brain, delta);
    appState.dirty = true;
}

/** Live: knob `k` turns its macro (a CC to its device), values saved with the song. */
function liveMacro(k: number, delta: number): void {
    const song = brain.songs[liveSong()];
    const m = song && k >= 0 && k < 8 ? macroTurn(macroAcc[k], song.macros[k], delta, Date.now()) : null;
    if (!song || !m) return;
    song.macros[k] = m;
    macroPend[k] = m;
    macroShow = 'K' + (k + 1) + ' ' + macroText(m, devices); macroShowAt = Date.now();
    markUiStateDirty();
}

export function brainKnob(k: number, delta: number, shift = false): void {
    if (kofxKnob(k, delta)) { appState.dirty = true; return; }
    if (onSetlist()) return;
    if (ed.mode === 'live') liveMacro(k, delta);
    else if (ed.mode === 'devices') {
        ed.hot = k; ed.hotAt = Date.now();
        if (devKnob(ed.acc[k], devices, ed.dev, k, delta, Date.now())) devDirtyAt = Date.now();
    } else    if (edKnob(ed, brain, k, delta, Date.now(), shift)) changed();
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
    if (ed.mode === 'devices') devFlush(true);
    if (ed.mode === 'devices' && slDevBack()) { slLeaveDevices(); ed.mode = 'live'; appState.dirty = true; return true; }
    if (ed.mode === 'song' && slReturns()) { ed.mode = 'live'; slSongBack(); appState.dirty = true; return true; }
    if (onSetlist()) { slBackIn(); appState.dirty = true; return true; }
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

function setlistClick(): void {
    const e = slClickIn();
    if (e.kind === 'devices') { ed.mode = 'devices'; ed.dev = 0; }
    else if (e.kind === 'thisSet') { ed.mode = 'songs'; ed.list = liveSong(); ed.confirm = false; }
    else if (e.kind === 'edit' && slEdit(e.uuid)) openSongEditor();
}

export function brainClick(): void {
    if (ed.mode === 'live') { if (slLevel() === 'off') slOpenTop(); else setlistClick(); }
    else if (ed.mode === 'devices') { ed.dev = devAdd(devices, ed.dev); devDirtyAt = Date.now(); }
    else if (ed.mode === 'songs' && ed.confirm) deleteNow();
    else if (edClick(ed, brain, liveSong())) changed();
    appState.dirty = true;
}

function rename(idx: number): void {
    const song = brain.songs[idx];
    const dev = ed.mode === 'devices' ? devices[idx] : undefined;
    if (dev) {
        const te = textEntry();
        if (te) te.openTextEntry({ title: '', initialText: dev.name,
            onConfirm: (text: string) => { const n = text.trim().slice(0, 12); if (n) { dev.name = n; devDirtyAt = Date.now(); } appState.dirty = true; },
            onCancel: () => { appState.dirty = true; } });
        return;
    }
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

/** Songs list: Move's -/+ move the selected song one place (the setlist order). True = consumed. */
export function brainMove(dir: number): boolean {
    if (onSetlist()) return slMoveIn(dir);
    if (ed.mode !== 'songs' || ed.confirm || ed.list >= brain.songs.length) return false;
    const from = ed.list;
    const to = brainMoveSong(brain, from, dir);
    if (to < 0) return true;
    schedSwap(st, from, to);
    ed.list = to;
    if (ed.song === from) ed.song = to; else if (ed.song === to) ed.song = from;
    changed();
    return true;
}

/** Capture = rename, Delete = delete, on the song (list / settings) or the step / cue. */
/** Copy: duplicates the setlist under the cursor. True = consumed. */
export function brainCopy(): boolean {
    if (!onSetlist()) return false;
    slButtonIn('copy');
    appState.dirty = true;
    return true;
}

export function brainButton(b: 'capture' | 'delete'): void {
    if (onSetlist()) slButtonIn(b);
    else if (b === 'delete' && ed.mode === 'devices') { ed.dev = devRemove(devices, ed.dev); devDirtyAt = Date.now(); }
    else if (b === 'delete') deleteNow();
    else if (ed.mode === 'devices') rename(ed.dev);
    else if (ed.mode === 'songs') rename(ed.list);
    else if (ed.mode === 'song') rename(ed.song);
    appState.dirty = true;
}

/* ---- LEDs ---------------------------------------------------------------- */

const SCENE_DIM = [85, 99, 69, 109];    // the dim track colours (songs / order steps)
const SCENE_CLIPS = 99;                 // dim blue: a scene that holds clips (never green)

/** Does any track hold a clip in scene row `sc`? (the engine's per-track slot bitmap) */
function sceneHasClips(sc: number): boolean {
    const ss = seqState.session;
    for (let t = 0; t < ss.length; t++) if (ss[t] && (ss[t].exist >>> sc) & 1) return true;
    return false;
}

/** The blink of the scene that sounds: on for the first half of each beat when the
 *  clock runs (96 PPQN, so 24 ticks a beat), else ~2 Hz off the wall clock. The pad
 *  cache only sends a colour when it CHANGES, so this costs two LED writes per beat. */
function beatOn(): boolean {
    if (seqState.playing) return seqState.engineTick % 24 < 12;
    return Math.floor(Date.now() / 250) % 2 === 0;
}

/** Colour of pad `i` (0-31) on the Live screen. */
export function brainPadColor(i: number): number {
    // HOLD / SKIP / FILL: white, the same dim level idle, full white while active.
    // FILL is dark when the song has no fill scene. PANIC: solid red (blinks faster while held).
    if (i === PAD_HOLD) return st.held ? C_WHITE : C_LIGHTGREY;
    if (i === PAD_SKIP) return st.skip || st.queued ? C_WHITE : C_LIGHTGREY;
    if (i === PAD_FILL) return !brain.songs[liveSong()] || brain.songs[liveSong()].fill < 0 ? C_BLACK : st.fillBar >= 0 ? C_WHITE : C_LIGHTGREY;
    if (i === PAD_PANIC) return panicDownAt > 0 && !panicBlink(panicDownAt, Date.now()) ? C_BLACK : C_REC_RED;
    const kc = kofxPadColor(i);
    if (kc >= 0) return kc;
    const r = schedReadout(st, show(), Math.max(lastBar, 0));
    const sp = slPadColor(i);
    if (sp >= 0 && slPadsOn()) return sp;
    if (i >= SCENE_PAD0 && i < SCENE_PAD0 + SCENE_PAGE) {
        const sc = scenePage * SCENE_PAGE + i - SCENE_PAD0;
        if (sc >= SCENES) return C_BLACK;
        if (ed.mode === 'cues' && ed.scene === sc) return C_REC_RED;
        /* Never green on this row (the songs' and the step row's green mean
         * "playing" elsewhere). Sounding scene: white, blinking on the beat.
         * Entering at the next bar: steady dim white. Otherwise dim blue when
         * the scene holds a clip on any track, dark when it is empty. */
        const has = sceneHasClips(sc);
        if (r.scene === sc && (st.phase === 'song' || st.phase === 'intro')) return beatOn() ? C_WHITE : has ? SCENE_CLIPS : C_BLACK;
        if (st.queued && st.queued.kind === 'step' && st.queued.scene === sc) return C_LIGHTGREY;
        return has ? SCENE_CLIPS : C_BLACK;
    }
    if (i >= SONG_PAD0 && i < SONG_PAD0 + SONG_PAGE && songPage * SONG_PAGE + i - SONG_PAD0 < brain.songs.length) {
        const s = songPage * SONG_PAGE + i - SONG_PAD0;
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
    if (ed.mode !== 'seq') return brainPlayLeds();
    if (!song) return out;
    const r = schedReadout(st, show(), Math.max(lastBar, 0));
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
    rowsRight?: string[];        // right-aligned text per row (songs: BPM + key)
    cells?: Cell[];              // param-page cells (knob N = cell N), instead of rows
    lit?: number;                // bitmask of the cells a finger / a recent turn lights
    sel: number;                 // -1 = none highlighted
    detail: string;              // one line under the list
    footer: ('capture' | 'delete')[];
    confirm: string;             // non-empty = a delete is armed
    view?: 'devices';            // a page with its own layout (renderer/brain-devices-view.ts)
}

export interface BrainVM extends Readout {
    bpm: number; playing: boolean; enabled: boolean; scenes: number;
    scenePage: number; scenePages: number;   // Live pad row: page of 7 scenes (0-based) / how many
    songPage: number; songPages: number;     // same for the songs (setlist: its own page)
    list: ListVM | null;         // null = the Live screen itself
    nextText: string;            // name of the next song, for the preview
    armedName: string;           // the song armed to follow, '' = none
    warn: string;                // optional: devices sharing a MIDI channel
    panic: boolean;              // full white screen, PANIC!!! centred
    panicHold: number;           // PANIC pad held: 0 = not held / first second, else the countdown 4..1
    panicHeld: boolean;          // PANIC pad is down (counting down)
    kofx: KofxVM | null;         // the KO FX held on the two bottom rows (null = none)
    macroText: string;           // last macro turned ("K3 PRO-800 CC74=90"), '' after a moment
    custom: boolean;             // the song plays with its liveset's overrides (shown as '*')
}

function listVM(): ListVM | null {
    if (ed.mode === 'live' && slLevel() !== 'off') return slListVM(brain);
    const song = brain.songs[ed.song];
    const lit = ed.held | (ed.hot >= 0 && Date.now() - ed.hotAt < 700 ? 1 << ed.hot : 0);
    const r = schedReadout(st, show(), Math.max(lastBar, 0));
    if (ed.mode === 'songs') {
        const rows = brain.songs.map((s, i) => (i + 1) + ' ' + s.name
            + (r.armed === i ? ' NEXT' : r.songIdx === i && st.phase === 'song' ? ' >' : ''));
        const rowsRight = brain.songs.map((s) => (s.bpm > 0 ? String(Math.round(s.bpm)) : '-') + (s.key ? ' ' + s.key : ''));
        if (brain.songs.length < MAX_SONGS) rows.push('[NEW]');
        rows.push('[DEVICES]');
        const del = ed.confirm ? brain.songs[ed.list] : undefined;
        return { title: 'SONGS', right: brain.songs.length + '/' + MAX_SONGS, rows, rowsRight, sel: ed.list,
            detail: 'PADS = ARM  SH+<> PAGE', footer: ['capture', 'delete'],
            confirm: del ? 'DELETE ' + del.name + '?' : '' };
    }
    if (ed.mode === 'devices') {
        const dv = devices[ed.dev];
        const rows = devices.map(devText);
        if (devices.length < 16) rows.push('[ADD]');
        return { title: 'DEVICES', right: devices.length + '/16', rows: devices.map((d) => d.name).concat(rows.slice(devices.length)),
            sel: ed.dev, lit, view: 'devices', big: dv?.name,
            cells: dv ? devCells(dv) : undefined, detail: '', footer: [], confirm: '' };
    }
    if (!song) return null;
    if (ed.mode === 'song') {
        return { title: song.name, right: (ed.song + 1) + '/' + brain.songs.length + ' P' + (ed.page + 1),
            rows: [], lit, sel: -1, footer: ['capture'], confirm: '',
            cells: ed.page === 1 ? fillCells(song) : ed.page === 2 ? macroCells(song.macros, devices) : songCells(brain, song),
            detail: ed.page === 0 ? 'CLICK=ORDER' : 'JOG=PAGE' };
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
    const r = schedReadout(st, show(), Math.max(lastBar, 0));
    const idx = r.phase === 'intro' ? (st.armed >= 0 ? st.armed : 0)
        : r.next.kind === 'song' || r.next.kind === 'ramp' ? r.next.song : -1;
    const s = brain.songs[idx];
    const r2 = schedReadout(st, show(), Math.max(lastBar, 0));
    if (r2.next.kind === 'setlist' || (r2.next.kind === 'ramp' && r2.next.song < 0 && st.foreign >= 0)) return slTargetName();
    return s ? s.name : '';
}

export function buildBrainVM(): BrainVM {
    const shared = sharedChannels(devices);
    return { ...schedReadout(st, show(), Math.max(lastBar, 0)),
        bpm: seqState.bpmX100 / 100, playing: seqState.playing, enabled, scenes: SCENES,
        scenePage, scenePages: SCENE_PAGES,
        songPage: slPadsOn() ? slPageNow() : songPage, songPages: slPadsOn() ? slPages() : pageCount(brain.songs.length, SONG_PAGE),
        list: listVM(), nextText: nextSongText(), armedName: brain.songs[st.armed]?.name ?? slArmedName(),
        warn: shared.length ? 'SHARED CH ' + shared.join(',') : '', macroText: macroShow, panic: panicAt > 0, panicHeld: panicDownAt > 0 && !panicFired, panicHold: panicDownAt > 0 && !panicFired ? panicCount(panicDownAt, Date.now()) : 0, kofx: kofxVM(), custom: slOverNow() !== undefined };
}
