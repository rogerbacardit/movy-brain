/* Brain web manager — the pure operation layer (plans/2026-11-29-brain-web-manager.md).
 *
 * No I/O, no host globals: `snapshot` turns the editable state into a JSON-ready
 * object and `applyOp` applies ONE op from a fixed set, on a copy, through the
 * Brain's own validators and limits (model.ts, setlists.ts). Unknown ops and
 * out-of-range values are rejected, never clamped silently. The caller (the UI
 * tick) owns persistence and the scheduler hand-off. */

import {
    type BrainSet, type BrainSong, type EndMode, BPM_MAX, BPM_MIN, KEYS, MAX_BARS, MAX_ORDER, MAX_TRANSITION_BARS,
    MAX_SONGS, SCENES, brainAddSong, brainDeleteSong, brainParse, brainSerialize, emptyBrain, songInsertStep,
    songMoveStep, songRemoveStep, songRename,
} from './model.js';
import { type SetlistStore, MAX_SL_SONGS, slAdd, slAddSong, slMove, slRemove, slRemoveSong, slRename } from './setlists.js';

/** Everything the web manager edits. `v` rises by one on every accepted change.
 *  `brains` holds ONE Brain per library Set (key = the Set's id); a setlist is a
 *  list of Sets (songs[].uuid = Set id). Every song op names its Set with `set`. */
export interface WebState { v: number; brains: { [setId: string]: BrainSet }; setlists: SetlistStore }

export type WebOp =
    | { op: 'songSet'; set: string; song: number; field: string; value: unknown }
    | { op: 'songSteps'; set: string; song: number; steps: unknown }
    | { op: 'songAdd'; set: string; order?: number[] }
    | { op: 'songDel'; set: string; song: number }
    | { op: 'stepBars'; set: string; song: number; step: number; bars: number }
    | { op: 'stepAdd'; set: string; song: number; at: number; scene: number; bars?: number }
    | { op: 'stepDel'; set: string; song: number; step: number }
    | { op: 'stepMove'; set: string; song: number; step: number; dir: number }
    | { op: 'setlistAdd' }
    | { op: 'setlistDel'; list: string }
    | { op: 'setlistSongAdd'; list: string; set: string; name?: string }
    | { op: 'setlistSongDel'; list: string; song: number }
    | { op: 'setlistSongMove'; list: string; song: number; dir: number }
    | { op: 'setlistRename'; list: string; name: string }
    | { op: 'setlistOrder'; list: string; order: number[] }
    | { op: 'setlistSongSet'; list: string; song: number; set: string; name?: string };

export interface OpResult { ok: boolean; state: WebState; error?: string }

export const webStateNew = (brains: { [setId: string]: BrainSet }, setlists: SetlistStore, v = 1): WebState => ({ v, brains, setlists });

/** JSON-serialisable view of the state (fresh copies, safe to stringify and ship). */
export function snapshot(st: WebState): any {
    const brains: any = {};
    for (const id of Object.keys(st.brains)) {
        const b = brainSerialize(st.brains[id]);
        brains[id] = {
            intro: b.intro,
            songs: b.songs.map((s) => ({
                name: s.name, bpm: s.bpm, key: s.key, end: s.end, ramp: s.transitionBars, bridge: s.bridge,
                bars: s.bars, order: s.order.slice(), stepBars: s.stepBars.some((x) => x > 0) ? s.stepBars.slice() : [],
                steps: s.order.map((scene, i) => ({ scene, bars: s.stepBars[i] > 0 ? s.stepBars[i] : s.bars })),
            })),
        };
    }
    return {
        v: st.v,
        brains,
        setlists: st.setlists.lists.map((l) => ({
            id: l.id, name: l.name, active: l.id === st.setlists.active,
            songs: l.songs.map((x) => ({ set: x.uuid, name: x.name })),
        })),
    };
}

const fail = (state: WebState, error: string): OpResult => ({ ok: false, state, error });
const isInt = (v: unknown, lo: number, hi: number): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

function cloneBrains(src: { [setId: string]: BrainSet }): { [setId: string]: BrainSet } {
    const out: { [setId: string]: BrainSet } = {};
    for (const id of Object.keys(src)) out[id] = brainParse(JSON.parse(JSON.stringify(brainSerialize(src[id]))));
    return out;
}

function clone(st: WebState): WebState {
    return {
        v: st.v,
        brains: cloneBrains(st.brains),
        setlists: JSON.parse(JSON.stringify(st.setlists)),
    };
}

/** Apply `op` to a copy of `state`. On success the copy comes back with `v` + 1 (or
 *  the same `v` when the op changed nothing); on failure the original, untouched. */
export function applyOp(state: WebState, op: WebOp): OpResult {
    if (!op || typeof op !== 'object') return fail(state, 'bad op');
    const next = clone(state);
    const err = run(next, op as any);
    if (err) return fail(state, err);
    if (JSON.stringify(snapshot({ ...next, v: 0 })) !== JSON.stringify(snapshot({ ...state, v: 0 }))) next.v = state.v + 1;
    return { ok: true, state: next };
}

function run(st: WebState, op: any): string | null {
    switch (op.op) {
        case 'songSet': return songSet(st, op);
        case 'songSteps': return songSteps(st, op);
        case 'songAdd': return songAdd(st, op);
        case 'songDel': return songDel(st, op);
        case 'stepBars': return stepBars(st, op);
        case 'stepAdd': return stepAdd(st, op);
        case 'stepDel': return stepDel(st, op);
        case 'stepMove': return stepMove(st, op);
        case 'setlistAdd': return slAdd(st.setlists) < 0 ? 'too many setlists' : null;
        case 'setlistDel': return setlistDel(st, op);
        case 'setlistSongAdd': return setlistSongAdd(st, op);
        case 'setlistSongDel': return setlistSongDel(st, op);
        case 'setlistSongMove': return setlistSongMove(st, op);
        case 'setlistRename': return setlistRename(st, op);
        case 'setlistOrder': return setlistOrder(st, op);
        case 'setlistSongSet': return setlistSongSet(st, op);
        default: return 'unknown op';
    }
}

const validSetId = (id: unknown): id is string =>
    typeof id === 'string' && id.length > 0 && id.length <= 64 && id !== '__proto__';
const brainOf = (st: WebState, id: unknown): BrainSet | undefined =>
    validSetId(id) && Object.prototype.hasOwnProperty.call(st.brains, id) ? st.brains[id] : undefined;
/** The song `op.song` of Set `op.set`, or an error string. */
function songOf(st: WebState, op: any): { b: BrainSet; s: BrainSong } | string {
    const b = brainOf(st, op.set);
    if (!b) return 'no such set';
    if (!isInt(op.song, 0, b.songs.length - 1)) return 'no such song';
    return { b, s: b.songs[op.song] };
}

function songSet(st: WebState, op: any): string | null {
    const f = songOf(st, op);
    if (typeof f === 'string') return f;
    const { b, s } = f;
    const v = op.value;
    switch (op.field) {
        case 'name':
            if (typeof v !== 'string' || !v.trim()) return 'name must be a non-empty string';
            songRename(s, v);
            return null;
        case 'bpm':
            if (typeof v !== 'number' || !isFinite(v) || !(v === 0 || (v >= BPM_MIN && v <= BPM_MAX))) return 'bpm out of range';
            s.bpm = Math.round(v * 10) / 10;
            return null;
        case 'key':
            if (typeof v !== 'string' || !KEYS.includes(v)) return 'unknown key';
            s.key = v;
            return null;
        case 'end':
            if (v !== 'stop' && v !== 'next' && v !== 'transition') return 'unknown end mode';
            s.end = v as EndMode;
            return null;
        case 'ramp':
            if (!isInt(v, 1, MAX_TRANSITION_BARS)) return 'ramp out of range';
            s.transitionBars = v;
            return null;
        case 'intro':   // a property of the whole Set, not of one song
            if (!isInt(v, -1, SCENES - 1)) return 'intro scene out of range';
            b.intro = v;
            return null;
        case 'bridge':
            if (!isInt(v, -1, SCENES - 1)) return 'bridge scene out of range';
            s.bridge = v;
            return null;
        default: return 'unknown field';
    }
}

/** steps: scene numbers 0-7, or { scene, bars } (bars 0 = follow the song's bars). */
function songSteps(st: WebState, op: any): string | null {
    const f = songOf(st, op);
    if (typeof f === 'string') return f;
    const s = f.s;
    if (!Array.isArray(op.steps) || op.steps.length < 1 || op.steps.length > MAX_ORDER) return 'steps must be 1-' + MAX_ORDER;
    const order: number[] = [], stepBars: number[] = [];
    for (const x of op.steps) {
        const scene = typeof x === 'number' ? x : x?.scene;
        const bars = typeof x === 'number' ? 0 : x?.bars ?? 0;
        if (!isInt(scene, 0, SCENES - 1)) return 'step scene out of range';
        if (!isInt(bars, 0, MAX_BARS)) return 'step bars out of range';
        order.push(scene); stepBars.push(bars);
    }
    s.order = order;
    s.stepBars = stepBars.some((b) => b > 0) ? stepBars : [];
    return null;
}

/** A song in a Set's Brain; the Set's Brain is created on the first songAdd. */
function songAdd(st: WebState, op: any): string | null {
    if (!validSetId(op.set)) return 'bad set id';
    let order: number[] | undefined;
    if (op.order !== undefined) {
        if (!Array.isArray(op.order) || op.order.length < 1 || op.order.length > MAX_ORDER) return 'order must be 1-' + MAX_ORDER + ' scenes';
        if (!op.order.every((x: unknown) => isInt(x, 0, SCENES - 1))) return 'step scene out of range';
        order = op.order;
    }
    const b = brainOf(st, op.set) ?? (st.brains[op.set] = emptyBrain());
    if (b.songs.length >= MAX_SONGS) return 'too many songs';
    brainAddSong(b, order);
    return null;
}

function songDel(st: WebState, op: any): string | null {
    const f = songOf(st, op);
    if (typeof f === 'string') return f;
    brainDeleteSong(f.b, op.song);
    return null;
}

function stepOf(st: WebState, op: any): { s: BrainSong } | string {
    const f = songOf(st, op);
    if (typeof f === 'string') return f;
    if (!isInt(op.step, 0, f.s.order.length - 1)) return 'no such step';
    return { s: f.s };
}

/** Bars of ONE step (0 = follow the song's bars); the same scene may repeat with other durations. */
function stepBars(st: WebState, op: any): string | null {
    const f = stepOf(st, op);
    if (typeof f === 'string') return f;
    if (!isInt(op.bars, 0, MAX_BARS)) return 'step bars out of range';
    while (f.s.stepBars.length < f.s.order.length) f.s.stepBars.push(0);
    f.s.stepBars[op.step] = op.bars;
    if (!f.s.stepBars.some((x) => x > 0)) f.s.stepBars = [];
    return null;
}

/** Insert `scene` after step `at` (-1 = at the top). */
function stepAdd(st: WebState, op: any): string | null {
    const f = songOf(st, op);
    if (typeof f === 'string') return f;
    const s = f.s;
    if (!isInt(op.at, -1, s.order.length - 1)) return 'step position out of range';
    if (!isInt(op.scene, 0, SCENES - 1)) return 'step scene out of range';
    const bars = op.bars === undefined ? 0 : op.bars;
    if (!isInt(bars, 0, MAX_BARS)) return 'step bars out of range';
    if (s.order.length >= MAX_ORDER) return 'song is full';
    const i = songInsertStep(s, op.at, op.scene);
    s.stepBars[i] = bars;
    if (!s.stepBars.some((x) => x > 0)) s.stepBars = [];
    return null;
}

function stepDel(st: WebState, op: any): string | null {
    const f = stepOf(st, op);
    if (typeof f === 'string') return f;
    if (f.s.order.length <= 1) return 'a song keeps at least one step';
    songRemoveStep(f.s, op.step);
    if (!f.s.stepBars.some((x) => x > 0)) f.s.stepBars = [];
    return null;
}

function stepMove(st: WebState, op: any): string | null {
    const f = stepOf(st, op);
    if (typeof f === 'string') return f;
    if (op.dir !== -1 && op.dir !== 1) return 'dir must be -1 or 1';
    const j = op.step + op.dir;
    if (j < 0 || j >= f.s.order.length) return 'step cannot move that way';
    songMoveStep(f.s, op.step, op.dir);
    if (!f.s.stepBars.some((x) => x > 0)) f.s.stepBars = [];
    return null;
}

const listOf = (st: WebState, id: unknown) => (typeof id === 'string' ? st.setlists.lists.find((l) => l.id === id) : undefined);

function setlistRename(st: WebState, op: any): string | null {
    const l = listOf(st, op.list);
    if (!l) return 'no such setlist';
    if (typeof op.name !== 'string' || !op.name.trim()) return 'name must be a non-empty string';
    slRename(l, op.name);
    return null;
}

/** order: a permutation of the list's current song indices. */
function setlistOrder(st: WebState, op: any): string | null {
    const l = listOf(st, op.list);
    if (!l) return 'no such setlist';
    const n = l.songs.length;
    if (!Array.isArray(op.order) || op.order.length !== n) return 'order must list every song once';
    const seen = new Set<number>();
    for (const i of op.order) {
        if (!isInt(i, 0, n - 1) || seen.has(i)) return 'order must be a permutation';
        seen.add(i);
    }
    l.songs = op.order.map((i: number) => l.songs[i]);
    return null;
}

function setlistSongSet(st: WebState, op: any): string | null {
    const l = listOf(st, op.list);
    if (!l) return 'no such setlist';
    if (!isInt(op.song, 0, Math.min(l.songs.length, MAX_SL_SONGS - 1))) return 'song index out of range';
    if (typeof op.set !== 'string' || !op.set || op.set.length > 64) return 'bad set id';
    const name = typeof op.name === 'string' ? op.name.slice(0, 48) : '';
    if (op.song === l.songs.length) l.songs.push({ uuid: op.set, name });   // one past the end appends
    else l.songs[op.song] = { uuid: op.set, name: name || (l.songs[op.song].uuid === op.set ? l.songs[op.song].name : '') };
    return null;
}

function setlistDel(st: WebState, op: any): string | null {
    const l = listOf(st, op.list);
    if (!l) return 'no such setlist';
    slRemove(st.setlists, st.setlists.lists.indexOf(l));
    return null;
}

function setlistSongAdd(st: WebState, op: any): string | null {
    const l = listOf(st, op.list);
    if (!l) return 'no such setlist';
    if (!validSetId(op.set)) return 'bad set id';
    if (l.songs.length >= MAX_SL_SONGS) return 'setlist is full';
    slAddSong(l, op.set, typeof op.name === 'string' ? op.name : '');
    return null;
}

function setlistSongDel(st: WebState, op: any): string | null {
    const l = listOf(st, op.list);
    if (!l) return 'no such setlist';
    if (!isInt(op.song, 0, l.songs.length - 1)) return 'song index out of range';
    slRemoveSong(l, op.song);
    return null;
}

function setlistSongMove(st: WebState, op: any): string | null {
    const l = listOf(st, op.list);
    if (!l) return 'no such setlist';
    if (!isInt(op.song, 0, l.songs.length - 1)) return 'song index out of range';
    if (op.dir !== -1 && op.dir !== 1) return 'dir must be -1 or 1';
    return slMove(l.songs, op.song, op.dir) < 0 ? 'song cannot move that way' : null;
}
