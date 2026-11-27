/* Brain data model — the songs of a Set, as plain data.
 *
 * Pure: no engine, no screen, no storage. A Set holds up to MAX_SONGS songs; a
 * song is an ORDER of scene refs (0-7, any order, repeats allowed, capped at
 * MAX_ORDER steps), how many bars each step lasts, what happens at its end and
 * its BPM. `intro` is the scene that loops, with no auto-advance, from Play
 * until the first song is launched.
 *
 * Saved inside the Set (the `brain` field of ui-state.json, seq/ui-state.ts),
 * versioned: `v` is bumped when the shape changes, and `brainParse` only
 * accepts versions it knows — a future file is dropped to defaults rather than
 * half-read. Everything the parser returns is clamped, so the scheduler never
 * has to re-validate. */

export const BRAIN_VERSION = 1;
export const SCENES = 8;          // clip slots per track = scenes
export const MAX_SONGS = 8;
export const MAX_ORDER = 128;     // steps in one song's order
export const MAX_BARS = 64;       // bars per step
export const DEF_BARS = 4;
export const DEF_TRANSITION_BARS = 4;
export const MAX_TRANSITION_BARS = 32;
export const BPM_MIN = 20;
export const BPM_MAX = 300;

export type EndMode = 'stop' | 'next' | 'transition';

export interface BrainSong {
    name: string;
    /** Scene (0-7) played at each step, in order. Repeats are fine. */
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
}

export interface BrainSet {
    v: number;
    /** Scene that loops from Play until the first song is launched; -1 = none. */
    intro: number;
    songs: BrainSong[];
}

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number =>
    typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : dflt;

export function emptyBrain(): BrainSet {
    return { v: BRAIN_VERSION, intro: -1, songs: [] };
}

export function newSong(name: string, order: number[]): BrainSong {
    return {
        name, order: order.slice(0, MAX_ORDER), bars: DEF_BARS, stepBars: [],
        end: 'stop', transitionBars: DEF_TRANSITION_BARS, bridge: -1, bpm: 0,
    };
}

/** The temporary default song: the scenes that hold a clip, in order (scenes
 *  1..8 when none does yet). `existing` is a bit per scene. */
export function defaultSong(existing: number): BrainSong {
    const order: number[] = [];
    for (let s = 0; s < SCENES; s++) if (existing & (1 << s)) order.push(s);
    if (order.length === 0) for (let s = 0; s < SCENES; s++) order.push(s);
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
    const end: EndMode = o.end === 'next' || o.end === 'transition' ? o.end : 'stop';
    const bpm = clampInt(o.bpm, 0, BPM_MAX, 0);
    return {
        name: typeof o.name === 'string' && o.name ? o.name.slice(0, 12) : 'SONG ' + (i + 1),
        order,
        bars: clampInt(o.bars, 1, MAX_BARS, DEF_BARS),
        stepBars,
        end,
        transitionBars: clampInt(o.transitionBars, 1, MAX_TRANSITION_BARS, DEF_TRANSITION_BARS),
        bridge: clampInt(o.bridge, -1, SCENES - 1, -1),
        bpm: bpm > 0 && bpm < BPM_MIN ? BPM_MIN : bpm,
    };
}

/** The JSON-ready form (what ui-state.ts stores). */
export function brainSerialize(b: BrainSet): BrainSet {
    return { v: BRAIN_VERSION, intro: b.intro, songs: b.songs.map((s) => ({ ...s, order: s.order.slice(), stepBars: s.stepBars.slice() })) };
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
    return { v: BRAIN_VERSION, intro: clampInt(b.intro, -1, SCENES - 1, -1), songs };
}
