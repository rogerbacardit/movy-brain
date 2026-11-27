/* Brain's on-device song editor, as a pure state machine.
 *
 * The Live screen has five modes (`Ed.mode`), one level deeper each:
 *
 *   live  -> songs (the list: create / rename / delete)
 *         -> song  (one song's settings; SEQUENCE opens the step editor)
 *         -> seq   (the order: add / remove / move steps, bars per step)
 *   cues  (Shift + scene pad, from live or seq: what a section sends)
 *
 * Nothing here touches the engine, the screen or storage: live.ts feeds it the
 * controls (jog, click, knobs, pads, Back, Delete) and shows what it left in
 * `Ed` and the BrainSet. Every function that changes the BrainSet returns true,
 * so the glue knows to save the Set and re-check the scheduler. */

import {
    type BrainSet, type BrainSong, type Cue, MAX_CUES, MAX_SONGS, SCENES, brainAddSong, brainDeleteSong,
    cueAdd, cueDefault, cueRemove, songInsertStep, songMoveStep, songRemoveStep, songStepBarsAdd,
} from './model.js';
import { type Device, deviceAt } from './devices.js';
import { type KnobAcc, cueKnob, fillKnob, knobsNew, songKnob } from './knobs.js';
import { macroAssign } from './macro-knobs.js';
export { CUE_FIELDS } from './knobs.js';

export type Mode = 'live' | 'songs' | 'song' | 'seq' | 'cues' | 'devices';

/** Pages of a song's settings (jog turn): 0 = settings, 1 = fill, 2 = knob macros. */
export const SONG_PAGES = 3;

export interface Ed {
    mode: Mode;
    /** The mode Back returns to from `cues`. */
    from: Mode;
    list: number;       // songs: cursor (== songs.length is the [NEW] row)
    song: number;       // song being edited
    acc: KnobAcc[];     // song / cues: each knob's banked detents
    held: number;       // bitmask of knobs a finger is on
    hot: number;        // the knob last turned (-1 = none) ...
    hotAt: number;      // ... and when (ms), so its cell stays lit a moment
    cur: number;        // seq: step cursor
    scene: number;      // cues: scene being edited
    cue: number;        // cues: cursor (== cues.length is the [ADD] row)
    confirm: boolean;   // songs: delete armed
    page: number;       // song: settings page (SONG_PAGES)
    dev: number;        // devices: cursor (== devices.length is the [ADD] row; live.ts moves it)
}

export function edNew(): Ed {
    return { mode: 'live', from: 'live', list: 0, song: 0, acc: knobsNew(), held: 0, hot: -1, hotAt: 0, cur: 0, scene: 0, cue: 0, confirm: false, page: 0, dev: 0 };
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
/** Last row of the song list: songs, [NEW] while there is room, [DEVICES]. */
export const listMax = (b: BrainSet): number => (b.songs.length >= MAX_SONGS ? b.songs.length : b.songs.length + 1);
const songOf = (ed: Ed, b: BrainSet): BrainSong | null => b.songs[ed.song] ?? null;

/** Keep every cursor on something that exists (after a delete, a load). */
export function edFix(ed: Ed, b: BrainSet): void {
    ed.song = clamp(ed.song, 0, Math.max(0, b.songs.length - 1));
    ed.list = clamp(ed.list, 0, listMax(b));
    const s = songOf(ed, b);
    if (!s) { if (ed.mode !== 'live' && ed.mode !== 'songs') ed.mode = 'songs'; return; }
    ed.cur = clamp(ed.cur, 0, s.order.length - 1);
    ed.cue = clamp(ed.cue, 0, Math.min(s.cues[ed.scene]?.length ?? 0, MAX_CUES - 1));
}

/** Jog turn: moves the cursor of the current mode. */
export function edJog(ed: Ed, b: BrainSet, delta: number): void {
    const s = songOf(ed, b);
    if (ed.mode === 'songs') {
        ed.confirm = false;
        ed.list = clamp(ed.list + delta, 0, listMax(b));
    } else if (ed.mode === 'song') ed.page = clamp(ed.page + Math.sign(delta), 0, SONG_PAGES - 1);
    else if (ed.mode === 'seq' && s) ed.cur = clamp(ed.cur + delta, 0, s.order.length - 1);
    else if (ed.mode === 'cues' && s) {
        const n = s.cues[ed.scene].length;
        ed.cue = clamp(ed.cue + delta, 0, n >= MAX_CUES ? n - 1 : n);
    }
}

/** Jog click. `liveSong` = the song Live is showing (the one the list opens on). */
export function edClick(ed: Ed, b: BrainSet, liveSong: number): boolean {
    if (ed.mode === 'live') {
        ed.mode = 'songs';
        ed.list = clamp(liveSong, 0, Math.max(0, b.songs.length - 1));
        ed.confirm = false;
        return false;
    }
    if (ed.mode === 'songs') {
        if (ed.confirm) return edDelete(ed, b);
        if (ed.list === listMax(b)) { ed.mode = 'devices'; ed.dev = 0; return false; }
        let changed = false;
        if (ed.list >= b.songs.length) {
            const n = brainAddSong(b);
            if (n < 0) return false;
            ed.list = n; changed = true;
        }
        ed.song = ed.list; ed.mode = 'song'; ed.page = 0;
        return changed;
    }
    if (ed.mode === 'song') { if (ed.page === 0) { ed.mode = 'seq'; ed.cur = 0; } return false; }
    if (ed.mode === 'cues') {
        const s = songOf(ed, b);
        if (s && ed.cue >= s.cues[ed.scene].length && cueAdd(s, ed.scene, cueDefault('pc'))) return true;
    }
    return false;
}

/** Back. True = consumed (one level up); false = already at Live: the caller leaves. */
export function edBack(ed: Ed): boolean {
    if (ed.confirm) { ed.confirm = false; return true; }
    if (ed.mode === 'live') return false;
    ed.mode = ed.mode === 'cues' ? ed.from : ed.mode === 'seq' ? 'song' : ed.mode === 'song' || ed.mode === 'devices' ? 'songs' : 'live';
    return true;
}

/** The Delete button: a song (twice, or Delete then jog click), a step, a cue. */
export function edDelete(ed: Ed, b: BrainSet): boolean {
    const s = songOf(ed, b);
    if (ed.mode === 'songs') {
        if (ed.list >= b.songs.length) return false;
        if (!ed.confirm) { ed.confirm = true; return false; }
        ed.confirm = false;
        brainDeleteSong(b, ed.list);
        edFix(ed, b);
        return true;
    }
    if (ed.mode === 'seq' && s) {
        const n = s.order.length;
        ed.cur = songRemoveStep(s, ed.cur);
        return s.order.length !== n;
    }
    if (ed.mode === 'cues' && s) {
        const n = s.cues[ed.scene].length;
        cueRemove(s, ed.scene, ed.cue);
        edFix(ed, b);
        return s.cues[ed.scene].length !== n;
    }
    return false;
}

/** A step button (0-15) while the order is on screen: select that step. */
export function edStep(ed: Ed, b: BrainSet, button: number): void {
    const s = songOf(ed, b);
    if (ed.mode !== 'seq' || !s) return;
    const i = Math.floor(ed.cur / 16) * 16 + button;
    if (i < s.order.length) ed.cur = i;
}

/** A scene pad. Plain: insert that scene after the cursor (seq). Shift: its cues. */
export function edScene(ed: Ed, b: BrainSet, scene: number, shift: boolean, liveSong: number): boolean {
    if (scene < 0 || scene >= SCENES) return false;
    if (shift) {
        if (ed.mode === 'live') ed.song = clamp(liveSong, 0, Math.max(0, b.songs.length - 1));
        if (!songOf(ed, b) || (ed.mode !== 'live' && ed.mode !== 'seq' && ed.mode !== 'cues')) return false;
        if (ed.mode !== 'cues') ed.from = ed.mode;
        ed.mode = 'cues'; ed.scene = scene; ed.cue = 0;
        return false;
    }
    const s = songOf(ed, b);
    if (ed.mode !== 'seq' || !s) return false;
    const i = songInsertStep(s, ed.cur, scene);
    if (i === ed.cur) return false;
    ed.cur = i;
    return true;
}

/** Knob `k` (0-7) turned by `delta` detents at `now` ms (Shift = fine). */
export function edKnob(ed: Ed, b: BrainSet, k: number, delta: number, now = 0, shift = false): boolean {
    const s = songOf(ed, b);
    if (!s) return false;
    if (k >= 0 && k < 8 && (ed.mode === 'song' || ed.mode === 'cues')) { ed.hot = k; ed.hotAt = now; }
    if (ed.mode === 'song') {
        if (ed.page === 1) return k === 0 && fillKnob(ed.acc[k], s, delta, now);
        if (ed.page === 2) {
            const m = macroAssign(ed.acc[k], s.macros[k], delta, now, shift);
            if (m) s.macros[k] = m;
            return !!m;
        }
        return songKnob(ed.acc[k], b, s, k, delta, now, shift);
    }
    if (ed.mode === 'seq') {
        if (k === 0) {                       // move the step along the order
            let moved = false;
            for (let n = Math.abs(delta); n > 0; n--) {
                const j = songMoveStep(s, ed.cur, delta);
                if (j === ed.cur) break;
                ed.cur = j; moved = true;
            }
            return moved;
        }
        if (k === 1) { songStepBarsAdd(s, ed.cur, delta); return true; }
        return false;
    }
    if (ed.mode === 'cues') {
        const c = s.cues[ed.scene][ed.cue];
        const next = c && k < 8 ? cueKnob(ed.acc[k], c, k, delta, now) : null;
        if (!next) return false;
        s.cues[ed.scene][ed.cue] = next;
        return true;
    }
    return false;
}

/* ---- text for the screen ---------------------------------------------------- */

/** One-line text of a cue. */
export function cueText(c: Cue, devices: Device[]): string {
    const dn = (): string => deviceAt(devices, c.dev).name;
    if (c.t === 'pc') return 'PC ' + dn() + ' ' + c.a + (c.b >= 0 ? ' B' + c.b + (c.c >= 0 ? '.' + c.c : '') : '');
    if (c.t === 'cc') return 'CC ' + dn() + ' ' + c.a + '=' + c.b;
    if (c.t === 'mute') return (c.b ? 'MUTE T' : 'UNMUTE T') + (c.dev + 1);
    return 'TEMPO ' + c.a + (c.b > 0 ? ' R' + c.b : '');
}
