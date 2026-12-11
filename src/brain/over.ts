/* Per-liveset overrides of a Set's Brain song (plans/web-manager/api-v2.md).
 *
 * A liveset entry references a Set and stores ONLY what differs from the Set's
 * first Brain song. `effSong` merges the two; the scheduler will use it later
 * (not wired yet). Pure; tolerant readers, strict validator for ops. */

import { type BrainSong, type EndMode, BPM_MAX, BPM_MIN, KEYS, MAX_BARS, MAX_ORDER, SCENES, songCopy } from './model.js';
import { type StepExt, MAX_STEP_RAMP, extPad, extTrim, stepExtParse } from './brain-ext.js';

export interface OverSteps extends StepExt { order: number[]; stepBars: number[] }
export interface SongOver { bpm?: number; key?: string; end?: EndMode; steps?: OverSteps }
export const OVER_FIELDS = ['bpm', 'key', 'end', 'steps'];

const isInt = (v: unknown, lo: number, hi: number): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
export const bpmOk = (v: unknown): v is number =>
    typeof v === 'number' && isFinite(v) && (v === 0 || (v >= BPM_MIN && v <= BPM_MAX));

/** Strict: the validated `steps` override, or an error string. */
export function overStepsCheck(v: any): OverSteps | string {
    const bad = 'bad steps override';
    if (!v || typeof v !== 'object' || !Array.isArray(v.order)) return bad;
    const n = v.order.length;
    if (n < 1 || n > MAX_ORDER) return 'steps must be 1-' + MAX_ORDER;
    if (!v.order.every((x: unknown) => isInt(x, 0, SCENES - 1))) return 'step scene out of range';
    const same = (a: unknown) => a === undefined || (Array.isArray(a) && a.length === n);
    if (!same(v.stepBars) || !same(v.stepEnd) || !same(v.stepMute)) return bad + ': arrays must match order';
    if (v.stepBars && !v.stepBars.every((x: unknown) => isInt(x, 0, MAX_BARS))) return 'step bars out of range';
    if (v.stepEnd && !v.stepEnd.every((e: any) => e && typeof e.glide === 'boolean' && isInt(e.ramp, 0, MAX_STEP_RAMP))) return 'bad step end';
    if (v.stepMute && !v.stepMute.every((x: unknown) => isInt(x, 0, 0xFFFF))) return 'mask out of range';
    if (v.stepIntro !== undefined && !isInt(v.stepIntro, -1, n - 1)) return 'step out of range';
    return stepsNorm(v);
}

function stepsNorm(v: any): OverSteps {
    const order: number[] = v.order.slice(0, MAX_ORDER);
    const stepBars = order.map((_, k) => (isInt(v.stepBars?.[k], 0, MAX_BARS) ? v.stepBars[k] : 0));
    const o: OverSteps = { order, stepBars, ...stepExtParse(v, order.length) };
    extTrim(o);
    return o;
}

/** Tolerant reader for setlists.json: bad fields are dropped; undefined when nothing is left. */
export function overNorm(o: any): SongOver | undefined {
    if (!o || typeof o !== 'object') return undefined;
    const out: SongOver = {};
    if (bpmOk(o.bpm)) out.bpm = Math.round(o.bpm * 10) / 10;
    if (typeof o.key === 'string' && KEYS.includes(o.key)) out.key = o.key;
    if (o.end === 'stop' || o.end === 'next' || o.end === 'transition') out.end = o.end;
    if (o.steps && Array.isArray(o.steps.order)) {
        const order = o.steps.order.filter((x: unknown) => isInt(x, 0, SCENES - 1)).length === o.steps.order.length
            && o.steps.order.length >= 1 && o.steps.order.length <= MAX_ORDER;
        if (order) out.steps = stepsNorm(o.steps);
    }
    return Object.keys(out).length ? out : undefined;
}

/** The section list of a song, in override form (stepBars full length, defaults trimmed). */
export function stepsOf(s: BrainSong): OverSteps {
    const t = songCopy(s);
    extPad(t);
    const o: OverSteps = { order: t.order, stepBars: t.order.map((_, k) => t.stepBars[k] ?? 0) };
    if (t.stepEnd) o.stepEnd = t.stepEnd;
    if (t.stepMute) o.stepMute = t.stepMute;
    if (t.stepIntro !== undefined) o.stepIntro = t.stepIntro;
    extTrim(o);
    return o;
}

/** Effective song = the Set's song + the liveset's overrides (a copy). */
export function effSong(base: BrainSong, over?: SongOver): BrainSong {
    const s = songCopy(base);
    if (!over) return s;
    if (over.bpm !== undefined) s.bpm = over.bpm;
    if (over.key !== undefined) s.key = over.key;
    if (over.end !== undefined) s.end = over.end;
    if (over.steps) {
        const p = over.steps;
        s.order = p.order.slice();
        s.stepBars = p.stepBars.some((x) => x > 0) ? p.stepBars.slice() : [];
        delete s.stepEnd; delete s.stepMute; delete s.stepIntro;
        if (p.stepEnd) s.stepEnd = p.stepEnd.map((e) => ({ ...e }));
        if (p.stepMute) s.stepMute = p.stepMute.slice();
        if (p.stepIntro !== undefined) s.stepIntro = p.stepIntro;
    }
    return s;
}

/** `over` with its `steps` replaced by those of `eff` (dropped when equal to `base`'s). undefined = no overrides. */
export function overWithSteps(over: SongOver | undefined, base: BrainSong, eff: BrainSong): SongOver | undefined {
    const o: SongOver = { ...over };
    const st = stepsOf(eff);
    if (JSON.stringify(st) === JSON.stringify(stepsOf(base))) delete o.steps; else o.steps = st;
    return Object.keys(o).length ? o : undefined;
}
