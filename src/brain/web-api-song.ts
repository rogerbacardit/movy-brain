/* Web ops on Sets and their Brain songs / sections (plans/web-manager/api-v2.md).
 * Section ops address a Set song (`set`+`song`) or a liveset entry (`list`+`pos`);
 * in the second case they edit the EFFECTIVE song and store the result in `over.steps`. */

import {
    type BrainSet, type BrainSong, type EndMode, BPM_MAX, BPM_MIN, KEYS, MAX_BARS, MAX_ORDER, MAX_SONGS,
    MAX_TRANSITION_BARS, SCENES, brainAddSong, brainDeleteSong, emptyBrain, songRename,
} from './model.js';
import { COLORS, sceneNameNorm } from './brain-ext.js';
import { type WebState, brainOf, isInt, validSetId } from './web-api-util.js';

function songOf(st: WebState, op: any): { b: BrainSet; s: BrainSong } | string {
    const b = brainOf(st, op.set);
    if (!b) return 'no such set';
    if (!isInt(op.song, 0, b.songs.length - 1)) return 'no such song';
    return { b, s: b.songs[op.song] };
}

export function songSet(st: WebState, op: any): string | null {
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

/** steps: scene numbers 0-7, or { scene, bars } (bars 0 = follow the song's bars). Resets end/mute/intro. */
export function songSteps(st: WebState, op: any): string | null {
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
    const keepExt = order.length === s.order.length;   // same length: per-step end/mute/intro stay aligned
    s.order = order;
    s.stepBars = stepBars.some((b) => b > 0) ? stepBars : [];
    if (!keepExt) { delete s.stepEnd; delete s.stepMute; delete s.stepIntro; }
    return null;
}

/** A song in a Set's Brain; the Set's Brain is created on the first songAdd. */
export function songAdd(st: WebState, op: any): string | null {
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

export function songDel(st: WebState, op: any): string | null {
    const f = songOf(st, op);
    if (typeof f === 'string') return f;
    brainDeleteSong(f.b, op.song);
    return null;
}

export function setSceneName(st: WebState, op: any): string | null {
    const b = brainOf(st, op.set);
    if (!b) return 'no such set';
    if (!isInt(op.scene, 0, SCENES - 1)) return 'scene out of range';
    if (typeof op.name !== 'string') return 'bad scene name';
    const n = sceneNameNorm(op.name);
    if (n === null) return 'bad scene name';
    const names = b.sceneNames ? b.sceneNames.slice() : new Array(SCENES).fill('');
    names[op.scene] = n;
    if (names.some((x) => x)) b.sceneNames = names; else delete b.sceneNames;
    return null;
}

export function setSetColor(st: WebState, op: any): string | null {
    const b = brainOf(st, op.set);
    if (!b) return 'no such set';
    if (!isInt(op.color, -1, COLORS - 1)) return 'color out of range';
    if (op.color < 0) delete b.color; else b.color = op.color;
    return null;
}
