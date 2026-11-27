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
    type BrainSet, type BrainSong, type Cue, type CueKind, BPM_MAX, BPM_MIN, CUE_KINDS, KEYS, MAX_BARS,
    MAX_CUES, MAX_SONGS, MAX_TRANSITION_BARS, SCENES, brainAddSong, brainDeleteSong, cueAdd,
    cueDefault, cueNorm, cueRemove, songInsertStep, songMoveStep, songRemoveStep, songStepBarsAdd,
} from './model.js';
import { type Device, deviceAt } from './devices.js';

export type Mode = 'live' | 'songs' | 'song' | 'seq' | 'cues';

export interface Ed {
    mode: Mode;
    /** The mode Back returns to from `cues`. */
    from: Mode;
    list: number;       // songs: cursor (== songs.length is the [NEW] row)
    song: number;       // song being edited
    row: number;        // song: settings row
    cur: number;        // seq: step cursor
    scene: number;      // cues: scene being edited
    cue: number;        // cues: cursor (== cues.length is the [ADD] row)
    confirm: boolean;   // songs: delete armed
}

export function edNew(): Ed {
    return { mode: 'live', from: 'live', list: 0, song: 0, row: 0, cur: 0, scene: 0, cue: 0, confirm: false };
}

export const SONG_ROWS = ['SEQUENCE', 'BARS', 'END', 'TRANS BARS', 'BRIDGE', 'BPM', 'KEY', 'INTRO'];
const END_MODES = ['stop', 'next', 'transition'] as const;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const songOf = (ed: Ed, b: BrainSet): BrainSong | null => b.songs[ed.song] ?? null;

/** Keep every cursor on something that exists (after a delete, a load). */
export function edFix(ed: Ed, b: BrainSet): void {
    ed.song = clamp(ed.song, 0, Math.max(0, b.songs.length - 1));
    ed.list = clamp(ed.list, 0, b.songs.length >= MAX_SONGS ? b.songs.length - 1 : b.songs.length);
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
        ed.list = clamp(ed.list + delta, 0, b.songs.length >= MAX_SONGS ? b.songs.length - 1 : b.songs.length);
    } else if (ed.mode === 'song') ed.row = clamp(ed.row + delta, 0, SONG_ROWS.length - 1);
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
        let changed = false;
        if (ed.list >= b.songs.length) {
            const n = brainAddSong(b);
            if (n < 0) return false;
            ed.list = n; changed = true;
        }
        ed.song = ed.list; ed.row = 0; ed.mode = 'song';
        return changed;
    }
    if (ed.mode === 'song' && ed.row === 0) { ed.mode = 'seq'; ed.cur = 0; return false; }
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
    ed.mode = ed.mode === 'cues' ? ed.from : ed.mode === 'seq' ? 'song' : ed.mode === 'song' ? 'songs' : 'live';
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

const cycle = (v: number, d: number, n: number): number => ((v + (d > 0 ? 1 : -1)) % n + n) % n;

/** Knob `k` (0-7) turned by `delta`. */
export function edKnob(ed: Ed, b: BrainSet, k: number, delta: number): boolean {
    const s = songOf(ed, b);
    if (!s) return false;
    if (ed.mode === 'song' && k === 0) return songRowTurn(b, s, ed.row, delta);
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
        if (!c) return false;
        if (k === 0) {
            const t = CUE_KINDS[cycle(CUE_KINDS.indexOf(c.t), delta, CUE_KINDS.length)];
            s.cues[ed.scene][ed.cue] = { ...cueDefault(t), dev: c.dev };
            s.cues[ed.scene][ed.cue] = cueNorm(s.cues[ed.scene][ed.cue]);
            return true;
        }
        const key = CUE_FIELDS[c.t][k - 1];
        if (!key) return false;
        const next = { ...c };
        if (c.t === 'mute' && key === 'b') next.b = delta > 0 ? 1 : 0;
        else next[key] = c[key] + delta;
        s.cues[ed.scene][ed.cue] = cueNorm(next);
        return true;
    }
    return false;
}

/** Which Cue field each of knobs 2.. edits, per kind. */
export const CUE_FIELDS: Record<CueKind, ('dev' | 'a' | 'b' | 'c')[]> = {
    pc: ['dev', 'a', 'b', 'c'], cc: ['dev', 'a', 'b'], mute: ['dev', 'b'], tempo: ['a', 'b'],
};

function songRowTurn(b: BrainSet, s: BrainSong, row: number, d: number): boolean {
    switch (row) {
        case 1: s.bars = clamp(s.bars + d, 1, MAX_BARS); return true;
        case 2: s.end = END_MODES[cycle(END_MODES.indexOf(s.end), d, 3)]; return true;
        case 3: s.transitionBars = clamp(s.transitionBars + d, 1, MAX_TRANSITION_BARS); return true;
        case 4: s.bridge = clamp(s.bridge + d, -1, SCENES - 1); return true;
        case 5: {
            /* 0 = leave the Set's tempo alone; turning up from it lands on the floor. */
            let v = s.bpm === 0 ? (d > 0 ? BPM_MIN + d - 1 : 0) : s.bpm + d;
            if (v < BPM_MIN) v = 0;
            s.bpm = Math.min(BPM_MAX, v);
            return true;
        }
        case 6: s.key = KEYS[cycle(KEYS.indexOf(s.key), d, KEYS.length)]; return true;
        case 7: b.intro = clamp(b.intro + d, -1, SCENES - 1); return true;
    }
    return false;
}

/* ---- text for the screen ---------------------------------------------------- */

const sceneName = (n: number): string => (n < 0 ? 'OFF' : String(n + 1));

/** Value shown on settings row `row`. */
export function songRowText(b: BrainSet, s: BrainSong, row: number): string {
    switch (row) {
        case 0: return s.order.length + ' STEPS';
        case 1: return String(s.bars);
        case 2: return s.end.toUpperCase();
        case 3: return String(s.transitionBars);
        case 4: return s.bridge < 0 ? 'LAST' : sceneName(s.bridge);
        case 5: return s.bpm > 0 ? String(s.bpm) : 'SET';
        case 6: return s.key || '--';
        case 7: return sceneName(b.intro);
    }
    return '';
}

/** One-line text of a cue. */
export function cueText(c: Cue, devices: Device[]): string {
    const dn = (): string => deviceAt(devices, c.dev).name;
    if (c.t === 'pc') return 'PC ' + dn() + ' ' + c.a + (c.b >= 0 ? ' B' + c.b + (c.c >= 0 ? '.' + c.c : '') : '');
    if (c.t === 'cc') return 'CC ' + dn() + ' ' + c.a + '=' + c.b;
    if (c.t === 'mute') return (c.b ? 'MUTE T' : 'UNMUTE T') + (c.dev + 1);
    return 'TEMPO ' + c.a + (c.b > 0 ? ' R' + c.b : '');
}

/** The editable fields of a cue as "K2 name value" cells for the screen. */
export function cueFieldsText(c: Cue, devices: Device[]): string {
    const out: string[] = [];
    const v = (key: 'dev' | 'a' | 'b' | 'c'): string => {
        if (c.t === 'mute') return key === 'dev' ? 'T' + (c.dev + 1) : c.b ? 'MUTE' : 'UNMUTE';
        if (key === 'dev') return deviceAt(devices, c.dev).name;
        if ((key === 'b' || key === 'c') && c.t === 'pc') return c[key] < 0 ? '--' : String(c[key]);
        return String(c[key]);
    };
    const names: Record<CueKind, string[]> = {
        pc: ['DEV', 'PRG', 'BNK', 'LSB'], cc: ['DEV', 'CC', 'VAL'], mute: ['TRK', 'ON'], tempo: ['BPM', 'RAMP'],
    };
    CUE_FIELDS[c.t].forEach((key, i) => out.push(names[c.t][i] + ' ' + v(key)));
    return out.join(' ');
}
