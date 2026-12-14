/* Brain data model — the songs of a Set, as plain data.
 *
 * Pure: no engine, no screen, no storage. A Set holds up to MAX_SONGS songs; a
 * song is an ORDER of scene refs (0-31, any order, repeats allowed, capped at
 * MAX_ORDER steps), how many bars each step lasts, what happens at its end and
 * its BPM. `intro` is the scene that loops, with no auto-advance, from Play
 * until the first song is launched.
 *
 * Saved inside the Set (the `brain` field of ui-state.json, seq/ui-state.ts),
 * versioned: `v` is bumped when the shape changes, and `brainParse` only
 * accepts versions it knows — a future file is dropped to defaults rather than
 * half-read. Everything the parser returns is clamped, so the scheduler never
 * has to re-validate. */

import { type Macro, macrosNorm } from './macros.js';
import {
    type StepExt, colorNorm, extInsert, extRemove, extSwap, sceneNamesNorm, stepExtCopy, stepExtParse,
} from './brain-ext.js';

export const BRAIN_VERSION = 1;
export const SCENES = 32;         // clip slots per track = scenes (engine CLIPS_PER_TRACK)
export const SCENE_PAGE = 7;      // scenes per page of the Live pad row (column 7 is reserved)
export const SCENE_PAGES = Math.ceil(SCENES / SCENE_PAGE);   // 5: the last page holds scenes 29-32
export const MAX_SONGS = 32;
export const SONG_PAGE = 7;       // songs per page of the Live pad row (column 7 is reserved)
export const MAX_ORDER = 128;     // steps in one song's order
export const MAX_BARS = 64;       // bars per step
export const DEF_BARS = 4;
export const DEF_TRANSITION_BARS = 4;
export const MAX_TRANSITION_BARS = 32;
export const BPM_MIN = 20;
export const BPM_MAX = 300;

export const MAX_CUES = 8;        // cues per scene of a song
export const MAX_DEVICES = 16;    // device slots a cue can name (devices.ts)
export const MAX_TRACKS = 16;

/** Keys a song can be tagged with (display only; '' = none). */
export const KEYS: string[] = [''];
for (const n of ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']) KEYS.push(n);
for (const n of ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']) KEYS.push(n + 'm');

export type EndMode = 'stop' | 'next' | 'transition';

/** An action sent when a section (scene) of a song starts. One flat shape:
 *   pc     dev, a = program, b = bank MSB (-1 none), c = bank LSB (-1 none)
 *   cc     dev, a = controller, b = value
 *   mute   dev = track (0-15), b = 1 mute / 0 unmute
 *   tempo  a = BPM, b = ramp bars (0 = jump) */
export type CueKind = 'pc' | 'cc' | 'mute' | 'tempo';
export const CUE_KINDS: CueKind[] = ['pc', 'cc', 'mute', 'tempo'];
export interface Cue { t: CueKind; dev: number; a: number; b: number; c: number; }

export interface BrainSong extends StepExt {
    name: string;
    /** Scene (0-31) played at each step, in order. Repeats are fine. */
    order: number[];
    /** Bars every step lasts, unless `stepBars` says otherwise. */
    bars: number;
    /** Per-step bars override, parallel to `order`; 0 = use `bars`. Optional. */
    stepBars: number[];
    /** What happens after the last step. */
    end: EndMode;
    /** `transition`: bars of BPM ramp (the last scene keeps sounding, or the bridge). */
    transitionBars: number;
    /** `transition`: scene played during the ramp, or -1 = keep the last scene. */
    bridge: number;
    /** BPM the song runs at; 0 = leave the Set's tempo alone. */
    bpm: number;
    /** Musical key, shown on the Live screen (KEYS); '' = none. No transposition. */
    key: string;
    /** Cues per scene (0-31), sent when that section starts. Always SCENES long. */
    cues: Cue[][];
    /** Scene (0-31) the Fill pad plays for one bar; -1 = no fill. */
    fill: number;
    /** Live knobs 1-8: CC destination + last value. Always MACROS long. */
    macros: Macro[];
}

export interface BrainSet {
    v: number;
    /** Scene that loops from Play until the first song is launched; -1 = none. */
    intro: number;
    songs: BrainSong[];
    /** Names of scenes 1-8 (web manager); absent = unnamed. */
    sceneNames?: string[];
    /** Color 0-15 of the Set (web manager); absent = the pad's own. */
    color?: number;
}

const clampN = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number =>
    typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : dflt;

export function emptyBrain(): BrainSet {
    return { v: BRAIN_VERSION, intro: -1, songs: [] };
}

export function newSong(name: string, order: number[]): BrainSong {
    return {
        name, order: order.slice(0, MAX_ORDER), bars: DEF_BARS, stepBars: [],
        end: 'stop', transitionBars: DEF_TRANSITION_BARS, bridge: -1, bpm: 0, key: '',
        cues: emptyCues(), fill: -1, macros: macrosNorm(null),
    };
}

function emptyCues(): Cue[][] {
    const c: Cue[][] = [];
    for (let s = 0; s < SCENES; s++) c.push([]);
    return c;
}

/** A cue of kind `t` with sane defaults. */
export function cueDefault(t: CueKind): Cue {
    return cueNorm({ t, dev: 0, a: t === 'tempo' ? 120 : 0, b: t === 'pc' ? -1 : t === 'mute' ? 1 : 0, c: -1 });
}

/** Clamp every field of a cue to what its kind allows. */
export function cueNorm(o: any): Cue {
    const t: CueKind = CUE_KINDS.includes(o?.t) ? o.t : 'pc';
    if (t === 'pc') return { t, dev: clampInt(o.dev, 0, MAX_DEVICES - 1, 0), a: clampInt(o.a, 0, 127, 0),
        b: clampInt(o.b, -1, 127, -1), c: clampInt(o.c, -1, 127, -1) };
    if (t === 'cc') return { t, dev: clampInt(o.dev, 0, MAX_DEVICES - 1, 0), a: clampInt(o.a, 0, 127, 0),
        b: clampInt(o.b, 0, 127, 0), c: -1 };
    if (t === 'mute') return { t, dev: clampInt(o.dev, 0, MAX_TRACKS - 1, 0), a: 0,
        b: o.b === 0 ? 0 : 1, c: -1 };
    return { t, dev: 0, a: clampInt(o.a, BPM_MIN, BPM_MAX, 120), b: clampInt(o.b, 0, MAX_TRANSITION_BARS, 0), c: -1 };
}

/** The temporary default song: the scenes that hold a clip, in order (scenes
 *  1..8 when none does yet). `existing` is a bit per scene (32 bits). */
export function defaultSong(existing: number): BrainSong {
    const order: number[] = [];
    for (let s = 0; s < SCENES; s++) if (existing & (1 << s)) order.push(s);
    if (order.length === 0) for (let s = 0; s < 8; s++) order.push(s);   // nothing held: the first 8 scenes
    return newSong('SONG 1', order);
}

/** Bars step `i` of `song` lasts. */
export function stepBarsOf(song: BrainSong, i: number): number {
    const o = song.stepBars[i];
    return o > 0 ? o : song.bars;
}

function parseSong(o: any, i: number): BrainSong | null {
    if (!o || typeof o !== 'object' || !Array.isArray(o.order)) return null;
    const order: number[] = [];
    for (const s of o.order) {
        if (order.length >= MAX_ORDER) break;
        if (typeof s === 'number' && s >= 0 && s < SCENES) order.push(s | 0);
    }
    if (order.length === 0) return null;
    const stepBars: number[] = [];
    if (Array.isArray(o.stepBars)) {
        for (let k = 0; k < order.length; k++) stepBars.push(clampInt(o.stepBars[k], 0, MAX_BARS, 0));
    }
    const cues = emptyCues();
    if (Array.isArray(o.cues)) {
        for (let sc = 0; sc < SCENES; sc++) {
            const l = o.cues[sc];
            if (Array.isArray(l)) for (const c of l) if (cues[sc].length < MAX_CUES && c && typeof c === 'object') cues[sc].push(cueNorm(c));
        }
    }
    const end: EndMode = o.end === 'next' || o.end === 'transition' ? o.end : 'stop';
    const bpm = typeof o.bpm === 'number' && isFinite(o.bpm) ? Math.round(clampN(o.bpm, 0, BPM_MAX) * 10) / 10 : 0;
    return {
        name: typeof o.name === 'string' && o.name ? o.name.slice(0, 12) : 'SONG ' + (i + 1),
        order,
        bars: clampInt(o.bars, 1, MAX_BARS, DEF_BARS),
        stepBars,
        end,
        transitionBars: clampInt(o.transitionBars, 1, MAX_TRANSITION_BARS, DEF_TRANSITION_BARS),
        bridge: clampInt(o.bridge, -1, SCENES - 1, -1),
        bpm: bpm > 0 && bpm < BPM_MIN ? BPM_MIN : bpm,
        key: typeof o.key === 'string' && KEYS.includes(o.key) ? o.key : '',
        cues,
        fill: clampInt(o.fill, -1, SCENES - 1, -1),
        macros: macrosNorm(o.macros),
        ...stepExtParse(o, order.length),
    };
}

/** The JSON-ready form (what ui-state.ts stores). */
export function brainSerialize(b: BrainSet): BrainSet {
    const out: BrainSet = { v: BRAIN_VERSION, intro: b.intro, songs: b.songs.map(songCopy) };
    if (b.sceneNames) out.sceneNames = b.sceneNames.slice();
    if (b.color !== undefined) out.color = b.color;
    return out;
}

/** Deep copy of a song (optional fields stay absent when absent). */
export function songCopy(s: BrainSong): BrainSong {
    return { ...s, order: s.order.slice(), stepBars: s.stepBars.slice(),
        cues: s.cues.map((l) => l.map((c) => ({ ...c }))), macros: s.macros.map((m) => ({ ...m })), ...stepExtCopy(s) };
}

/** Tolerant reader: anything unknown or from a newer version = no songs. */
export function brainParse(o: unknown): BrainSet {
    const b = o as any;
    if (!b || typeof b !== 'object' || b.v !== BRAIN_VERSION || !Array.isArray(b.songs)) return emptyBrain();
    const songs: BrainSong[] = [];
    for (let i = 0; i < b.songs.length && songs.length < MAX_SONGS; i++) {
        const s = parseSong(b.songs[i], songs.length);
        if (s) songs.push(s);
    }
    const out: BrainSet = { v: BRAIN_VERSION, intro: clampInt(b.intro, -1, SCENES - 1, -1), songs };
    const names = sceneNamesNorm(b.sceneNames), color = colorNorm(b.color);
    if (names) out.sceneNames = names;
    if (color !== undefined) out.color = color;
    return out;
}

/* ---- editing (the on-device song editor, brain/edit.ts) -------------------- */

const padBars = (s: BrainSong): void => { while (s.stepBars.length < s.order.length) s.stepBars.push(0); };

/** Insert `scene` after step `at` (-1 = at the top). Returns the new step's
 *  index, or `at` when the order is full. */
export function songInsertStep(s: BrainSong, at: number, scene: number): number {
    if (s.order.length >= MAX_ORDER || scene < 0 || scene >= SCENES) return at;
    padBars(s);
    const i = Math.max(-1, Math.min(s.order.length - 1, at)) + 1;
    extInsert(s, i);
    s.order.splice(i, 0, scene);
    s.stepBars.splice(i, 0, 0);
    return i;
}

/** Remove step `i`; a song keeps at least one step. Returns the cursor to use. */
export function songRemoveStep(s: BrainSong, i: number): number {
    if (s.order.length <= 1 || i < 0 || i >= s.order.length) return i;
    padBars(s);
    extRemove(s, i);
    s.order.splice(i, 1);
    s.stepBars.splice(i, 1);
    return Math.min(i, s.order.length - 1);
}

/** Swap step `i` with its neighbour (`dir` = -1 / +1). Returns its new index. */
export function songMoveStep(s: BrainSong, i: number, dir: number): number {
    const j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || i >= s.order.length || j < 0 || j >= s.order.length) return i;
    padBars(s);
    extSwap(s, i, j);
    [s.order[i], s.order[j]] = [s.order[j], s.order[i]];
    [s.stepBars[i], s.stepBars[j]] = [s.stepBars[j], s.stepBars[i]];
    return j;
}

/** Bars of step `i` moved by `d`; 0 = follow the song's `bars`. */
export function songStepBarsAdd(s: BrainSong, i: number, d: number): void {
    if (i < 0 || i >= s.order.length) return;
    padBars(s);
    s.stepBars[i] = clampInt(s.stepBars[i] + d, 0, MAX_BARS, 0);
}

/** Add a song built from `order` (default: one step, scene 1). Index, or -1 when full. */
export function brainAddSong(b: BrainSet, order?: number[]): number {
    if (b.songs.length >= MAX_SONGS) return -1;
    let n = b.songs.length + 1;
    const used = new Set(b.songs.map((s) => s.name));
    while (used.has('SONG ' + n)) n++;
    b.songs.push(newSong('SONG ' + n, order && order.length ? order : [0]));
    return b.songs.length - 1;
}

export function brainDeleteSong(b: BrainSet, i: number): void {
    if (i < 0 || i >= b.songs.length) return;
    b.songs.splice(i, 1);
}

/** Swap song `i` with its neighbour (`dir` -1 = earlier, +1 = later). Returns the new index, -1 = no move. */
export function brainMoveSong(b: BrainSet, i: number, dir: number): number {
    const j = i + dir;
    if (i < 0 || i >= b.songs.length || j < 0 || j >= b.songs.length) return -1;
    const t = b.songs[i]; b.songs[i] = b.songs[j]; b.songs[j] = t;
    return j;
}

export function songRename(s: BrainSong, name: string): void {
    const n = name.trim().slice(0, 12);
    if (n) s.name = n;
}

/** Add a cue to a scene. False when the scene already holds MAX_CUES. */
export function cueAdd(s: BrainSong, scene: number, c: Cue): boolean {
    const l = s.cues[scene];
    if (!l || l.length >= MAX_CUES) return false;
    l.push(c);
    return true;
}

export function cueRemove(s: BrainSong, scene: number, i: number): void {
    const l = s.cues[scene];
    if (l && i >= 0 && i < l.length) l.splice(i, 1);
}
