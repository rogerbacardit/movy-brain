/* The DR32 panel of the /kits page: the 14 parameters of the module's Pad and Shape
 * pages, for the pad in focus on track 1. Runs on the UI's web tick. Pure: the track's
 * params are a ctx (web-bind.ts builds the real one).
 *
 * The focused pad is the MODULE's (`ui_current_pad`): pressing a pad on the Move moves
 * the page, and picking one on the page moves the Move. Reads use DR32's alias for it
 * (`pad_start`), so one bulk read is always about one pad; writes name the pad, so a
 * press on the Move in the middle of a drag cannot redirect it. */

export const PAD_OPS = ['padWatch', 'padPick', 'padSet'];
const PADS = 32;
const POLL_EVERY = 5;             // web ticks: 4 looks a second, one bulk read each
const ACTIVE = 20 * 60 * 3;       // no op for 3 min: the page is gone (it says so every minute)

export interface PadCtx {
    getMany(keys: string[]): (string | null)[];                 // track 1's synth, one round trip
    set(key: string, value: string): void;                      // not undoable (the focus)
    edit(key: string, value: string, old: string, label: string): void;   // a knob turn: undoable
}

interface Spec { min: number; max: number; int?: boolean; opts?: string[]; sample?: boolean }
/* Ranges as in DR32's module.json; `sample` = only a sample pad has it, not a synth engine's. */
const SPEC: { [k: string]: Spec } = {
    start: { min: 0, max: 1, sample: true }, end: { min: 0, max: 1, sample: true },
    transpose: { min: -48, max: 48, int: true }, detune: { min: -50, max: 50, int: true },
    choke: { min: 0, max: 16, int: true }, volume: { min: -36, max: 12 },
    atk_knob: { min: 0, max: 1, sample: true }, hold_knob: { min: 0, max: 1, sample: true }, dcy_knob: { min: 0, max: 1, sample: true },
    env_mode: { min: 0, max: 0, opts: ['Trigger', 'Gate'], sample: true },
    cutoff: { min: 30, max: 22000, sample: true }, resonance: { min: 0, max: 0.9, sample: true }, peak_db: { min: -12, max: 12, sample: true },
    filter_type: { min: 0, max: 0, opts: ['Lowpass 12dB', 'Lowpass', 'Highpass', 'Peak'], sample: true },
    filter_on: { min: 0, max: 1, int: true, sample: true },
};
const KEYS = Object.keys(SPEC), HEAD = ['kit', 'ui_current_pad', 'ui_engine', 'link', 'pad_sample', 'pad_frames'];
const POLL = HEAD.concat(KEYS.map((k) => 'pad_' + k));
const NAMES = Array.from({ length: PADS }, (_, i) => `pad${i + 1}_sample`);

interface Data { n: number; synth: boolean; link: boolean; v: { [k: string]: string }; wave: string }

let active = 0, tick = 0, data: Data | null = null;
let names: string[] = [], sig = '', waveDue = false;

export function padReset(): void { active = tick = 0; data = null; names = []; sig = ''; waveDue = false; }

/** What a pad is called: its sample's file name, or its synth model's. */
const nameOf = (v: string | null): string => (v ?? '').slice((v ?? '').lastIndexOf('/') + 1).replace(/\.(wav|aiff?|flac|mp3)$/i, '');

function poll(ctx: PadCtx): void {
    const r = ctx.getMany(POLL), n = parseInt(r[1] ?? '', 10);
    if (r[2] === null || !(n >= 1 && n <= PADS)) { data = null; sig = ''; return; }     // T1 holds no DR32
    const v: Data['v'] = {};
    KEYS.forEach((k, i) => { const x = r[HEAD.length + i]; if (x !== null) v[k] = x; });
    const now = [r[0], n, r[4], r[5]].join('|');
    const moved = now !== sig;
    data = { n, synth: r[2] !== '0', link: r[3] === 'All', v, wave: moved ? '' : data?.wave ?? '' };
    if (moved) {                            // the picture waits one look, so pads played fast ask for none
        sig = now; waveDue = true;
        names = ctx.getMany(NAMES).map(nameOf);
    } else if (waveDue) {
        waveDue = false;
        data.wave = data.synth ? '' : ctx.getMany(['pad_waveform'])[0] ?? '';
    }
}

/** The text DR32 takes for value `x` of `k`, or null when it is not one. */
function wire(k: string, x: unknown): string | null {
    const s = SPEC[k];
    if (s.opts) return typeof x === 'string' && s.opts.includes(x) ? x : null;
    if (typeof x !== 'number' || !isFinite(x)) return null;
    const c = Math.max(s.min, Math.min(s.max, x));
    return String(s.int ? Math.round(c) : +c.toFixed(4));
}

/** Run one op; an error text or null. */
export function padOp(ctx: PadCtx, op: any): string | null {
    if (active <= 0) tick = -1;             // look on the very next tick
    active = ACTIVE;
    if (op.op === 'padWatch') return null;
    if (!Number.isInteger(op.pad) || op.pad < 1 || op.pad > PADS) return 'bad op';
    if (!data) return 'T1 has no DR32';
    if (op.op === 'padPick') { ctx.set('ui_current_pad', String(op.pad)); tick = -1; return null; }
    if (!Object.prototype.hasOwnProperty.call(SPEC, op.k)) return 'bad op';
    const val = wire(op.k, op.v);
    if (val === null) return 'bad op';
    if (op.pad !== data.n) return 'that pad is no longer selected';
    if (data.synth && SPEC[op.k].sample) return 'bad op';
    const old = data.v[op.k];
    if (old === undefined || old === val) return null;
    ctx.edit(`pad${op.pad}_${op.k}`, val, old, 'PAD ' + op.pad);
    data.v[op.k] = val;
    return null;
}

/** Once per web tick; costs nothing until a page shows the panel. */
export function padTick(ctx: PadCtx): void {
    if (active <= 0) return;
    if (--active === 0) { padReset(); return; }
    if (++tick % POLL_EVERY === 0) poll(ctx);
}

/** The snapshot's `pad`: undefined while no page uses it, null when T1 has no DR32. */
export function padSnap(): object | null | undefined {
    if (active <= 0) return undefined;
    return data ? { ...data, names } : null;
}
