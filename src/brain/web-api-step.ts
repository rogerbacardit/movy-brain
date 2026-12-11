/* Web ops on the sections (steps) of a song. They address a Set song (`set`+`song`) or a
 * liveset entry (`list`+`pos`); in the second case they edit the EFFECTIVE song and store
 * the result in `over.steps` (plans/web-manager/api-v2.md). */

import { type BrainSong, MAX_BARS, MAX_ORDER, SCENES, songInsertStep, songMoveStep, songRemoveStep } from './model.js';
import { MAX_STEP_RAMP, extPad, extTrim, stepEndDef } from './brain-ext.js';
import { effSong, overWithSteps } from './over.js';
import { type WebState, brainOf, isInt, normList } from './web-api-util.js';

interface Target { s: BrainSong; done(): string | null }

function target(st: WebState, op: any): Target | string {
    if (op.list !== undefined) {                      // a liveset entry: edit the effective song
        const l = normList(st, op.list);
        if (typeof l === 'string') return l;
        if (!isInt(op.pos, 0, l.songs.length - 1)) return 'no such liveset song';
        const e = l.songs[op.pos];
        const base = brainOf(st, e.uuid)?.songs[0];
        if (!base) return 'set has no song';
        const s = effSong(base, e.over);
        return { s, done: () => {
            const o = overWithSteps(e.over, base, s);
            if (o) e.over = o; else delete e.over;
            return null;
        } };
    }
    const b = brainOf(st, op.set);
    if (!b) return 'no such set';
    if (!isInt(op.song, 0, b.songs.length - 1)) return 'no such song';
    return { s: b.songs[op.song], done: () => null };
}

function stepTarget(st: WebState, op: any): Target | string {
    const t = target(st, op);
    if (typeof t === 'string') return t;
    return isInt(op.step, 0, t.s.order.length - 1) ? t : 'no such step';
}

function finish(t: Target): string | null {
    if (!t.s.stepBars.some((x) => x > 0)) t.s.stepBars = [];
    extTrim(t.s);
    return t.done();
}
const padAll = (s: BrainSong): void => { while (s.stepBars.length < s.order.length) s.stepBars.push(0); extPad(s); };

/** Bars of ONE step (0 = follow the song's bars); the web turns repetitions into bars. */
export function stepBars(st: WebState, op: any): string | null {
    const t = stepTarget(st, op);
    if (typeof t === 'string') return t;
    if (!isInt(op.bars, 0, MAX_BARS)) return 'step bars out of range';
    padAll(t.s);
    t.s.stepBars[op.step] = op.bars;
    return finish(t);
}

/** Insert `scene` after step `at` (-1 = at the top). */
export function stepAdd(st: WebState, op: any): string | null {
    const t = target(st, op);
    if (typeof t === 'string') return t;
    const s = t.s;
    if (!isInt(op.at, -1, s.order.length - 1)) return 'step position out of range';
    if (!isInt(op.scene, 0, SCENES - 1)) return 'step scene out of range';
    const bars = op.bars === undefined ? 0 : op.bars;
    if (!isInt(bars, 0, MAX_BARS)) return 'step bars out of range';
    if (s.order.length >= MAX_ORDER) return 'song is full';
    s.stepBars[songInsertStep(s, op.at, op.scene)] = bars;
    return finish(t);
}

export function stepDel(st: WebState, op: any): string | null {
    const t = stepTarget(st, op);
    if (typeof t === 'string') return t;
    if (t.s.order.length <= 1) return 'a song keeps at least one step';
    songRemoveStep(t.s, op.step);
    return finish(t);
}

export function stepMove(st: WebState, op: any): string | null {
    const t = stepTarget(st, op);
    if (typeof t === 'string') return t;
    if (op.dir !== -1 && op.dir !== 1) return 'dir must be -1 or 1';
    const j = op.step + op.dir;
    if (j < 0 || j >= t.s.order.length) return 'step cannot move that way';
    songMoveStep(t.s, op.step, op.dir);
    return finish(t);
}

export function stepScene(st: WebState, op: any): string | null {
    const t = stepTarget(st, op);
    if (typeof t === 'string') return t;
    if (!isInt(op.scene, 0, SCENES - 1)) return 'step scene out of range';
    t.s.order[op.step] = op.scene;
    return finish(t);
}

/** glide / ramp of a section's end; at least one of them. */
export function stepEnd(st: WebState, op: any): string | null {
    const t = stepTarget(st, op);
    if (typeof t === 'string') return t;
    if (op.glide === undefined && op.ramp === undefined) return 'glide or ramp required';
    if (op.glide !== undefined && typeof op.glide !== 'boolean') return 'glide must be boolean';
    if (op.ramp !== undefined && !isInt(op.ramp, 0, MAX_STEP_RAMP)) return 'ramp out of range';
    padAll(t.s);
    const cur = (t.s.stepEnd ??= t.s.order.map(stepEndDef));
    if (op.glide !== undefined) cur[op.step].glide = op.glide;
    if (op.ramp !== undefined) cur[op.step].ramp = op.ramp;
    return finish(t);
}

export function stepMute(st: WebState, op: any): string | null {
    const t = stepTarget(st, op);
    if (typeof t === 'string') return t;
    if (!isInt(op.mask, 0, 0xFFFF)) return 'mask out of range';
    padAll(t.s);
    (t.s.stepMute ??= t.s.order.map(() => 0))[op.step] = op.mask;
    return finish(t);
}

/** The INTRO section; `step` -1 clears it. */
export function stepIntro(st: WebState, op: any): string | null {
    const t = target(st, op);
    if (typeof t === 'string') return t;
    if (!isInt(op.step, -1, t.s.order.length - 1)) return 'no such step';
    if (op.step < 0) delete t.s.stepIntro; else t.s.stepIntro = op.step;
    return finish(t);
}
