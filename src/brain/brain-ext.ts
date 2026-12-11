/* Optional extensions of the Brain model (plans/web-manager/api-v2.md): per-section
 * end/mute/intro, scene names and a color per Set. A leaf module (no imports) so
 * model.ts can use it. Every field is OPTIONAL and an absent one means "as before":
 * only the web manager writes them, the scheduler ignores them for now. */

export const MAX_STEP_RAMP = 16;
export const SCENE_NAME_LEN = 8;
export const COLORS = 16;
export const SCENE_COUNT = 8;

/** What happens at the end of a section: cut (default) or glide the BPM `ramp` bars. */
export interface StepEnd { glide: boolean; ramp: number }
export interface StepExt {
    /** Per step, parallel to `order`. */
    stepEnd?: StepEnd[];
    /** Per step: 16-bit mask of muted tracks. */
    stepMute?: number[];
    /** Index of the INTRO section; absent = none. */
    stepIntro?: number;
}
type WithOrder = StepExt & { order: number[] };

const int = (v: unknown, lo: number, hi: number, d: number): number =>
    typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d;

export const stepEndDef = (): StepEnd => ({ glide: false, ramp: 0 });
export const stepEndNorm = (o: any): StepEnd => ({ glide: o?.glide === true, ramp: int(o?.ramp, 0, MAX_STEP_RAMP, 0) });

/** Tolerant reader of the optional per-step fields; arrays are cut/padded to `n`. */
export function stepExtParse(o: any, n: number): StepExt {
    const out: StepExt = {};
    if (Array.isArray(o?.stepEnd)) {
        out.stepEnd = [];
        for (let k = 0; k < n; k++) out.stepEnd.push(stepEndNorm(o.stepEnd[k]));
    }
    if (Array.isArray(o?.stepMute)) {
        out.stepMute = [];
        for (let k = 0; k < n; k++) out.stepMute.push(int(o.stepMute[k], 0, 0xFFFF, 0));
    }
    const i = o?.stepIntro;
    if (typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < n) out.stepIntro = i;
    return out;
}

/** Copy of the optional fields (for serialising / cloning); absent stay absent. */
export function stepExtCopy(s: StepExt): StepExt {
    const out: StepExt = {};
    if (s.stepEnd) out.stepEnd = s.stepEnd.map((e) => ({ ...e }));
    if (s.stepMute) out.stepMute = s.stepMute.slice();
    if (s.stepIntro !== undefined) out.stepIntro = s.stepIntro;
    return out;
}

/** Pad the arrays that exist to the order's length. */
export function extPad(s: WithOrder): void {
    if (s.stepEnd) while (s.stepEnd.length < s.order.length) s.stepEnd.push(stepEndDef());
    if (s.stepMute) while (s.stepMute.length < s.order.length) s.stepMute.push(0);
}

/** Call BEFORE `order` gets the new step at `i`. */
export function extInsert(s: WithOrder, i: number): void {
    extPad(s);
    if (s.stepEnd) s.stepEnd.splice(i, 0, stepEndDef());
    if (s.stepMute) s.stepMute.splice(i, 0, 0);
    if (s.stepIntro !== undefined && s.stepIntro >= i) s.stepIntro++;
}

/** Call BEFORE `order` loses step `i`. */
export function extRemove(s: WithOrder, i: number): void {
    extPad(s);
    if (s.stepEnd) s.stepEnd.splice(i, 1);
    if (s.stepMute) s.stepMute.splice(i, 1);
    if (s.stepIntro === i) delete s.stepIntro;
    else if (s.stepIntro !== undefined && s.stepIntro > i) s.stepIntro--;
}

/** Call when steps i and j swap places. */
export function extSwap(s: WithOrder, i: number, j: number): void {
    extPad(s);
    if (s.stepEnd) [s.stepEnd[i], s.stepEnd[j]] = [s.stepEnd[j], s.stepEnd[i]];
    if (s.stepMute) [s.stepMute[i], s.stepMute[j]] = [s.stepMute[j], s.stepMute[i]];
    if (s.stepIntro === i) s.stepIntro = j;
    else if (s.stepIntro === j) s.stepIntro = i;
}

/** Drop arrays that hold only defaults, so an untouched song serialises as before. */
export function extTrim(s: StepExt): void {
    if (s.stepEnd && !s.stepEnd.some((e) => e.glide || e.ramp > 0)) delete s.stepEnd;
    if (s.stepMute && !s.stepMute.some((m) => m > 0)) delete s.stepMute;
    if (s.stepIntro !== undefined && s.stepIntro < 0) delete s.stepIntro;
}

/** 8 names, <=8 chars, uppercase printable ASCII; undefined when none is set. */
export function sceneNamesNorm(v: unknown): string[] | undefined {
    if (!Array.isArray(v)) return undefined;
    const out: string[] = [];
    for (let i = 0; i < SCENE_COUNT; i++) {
        const s = typeof v[i] === 'string' ? sceneNameNorm(v[i]) : '';
        out.push(s ?? '');
    }
    return out.some((s) => s) ? out : undefined;
}

/** Uppercased, trimmed name, or null when longer than 8 or not printable ASCII. */
export function sceneNameNorm(s: string): string | null {
    const n = s.trim().toUpperCase();
    return n.length <= SCENE_NAME_LEN && /^[\x20-\x7e]*$/.test(n) ? n : null;
}

export const colorNorm = (v: unknown): number | undefined =>
    typeof v === 'number' && isFinite(v) && v >= 0 && v < COLORS ? Math.round(v) : undefined;
