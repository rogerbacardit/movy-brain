/* The RithmGen panel of the /kits page: the 14 controls of the MIDI FX, wherever it is
 * loaded (track 1 is looked at first). Runs on the UI's web tick, like web-pad.ts. Pure:
 * the tracks' params are a ctx (web-bind.ts builds the real one).
 *
 * All values travel as whole numbers, the way the module's own `state` gives them. A new
 * style also resets density, variation, triplet and layers, and NEW rolls a seed: undo for
 * those two puts the whole `state` back, not just the one value. */

export const GEN_OPS = ['genWatch', 'genSet'];
const TRACKS = 16, SLOTS = ['midi_fx1', 'midi_fx2'];
const POLL_EVERY = 5;             // web ticks: 4 looks a second, one bulk read each
const ACTIVE = 20 * 60 * 3;       // no op for 3 min: the page is gone (it says so every minute)

export interface GenCtx {
    getMany(track: number, keys: string[]): (string | null)[];                                   // one round trip
    edit(track: number, key: string, value: string, old: string): void;                          // a knob turn: undoable
    /** Write `key`, but undo and redo by writing the component's whole `state`. */
    editWhole(track: number, ck: string, key: string, value: string, oldState: string, newState: string): void;
}

const RANGE: { [k: string]: [number, number] } = {
    density: [0, 100], variation: [0, 100], triplet: [0, 100], style: [0, 0], layers: [1, 16], swap: [0, 1], repeat: [0, 2],
    rate: [0, 4], gate: [0, 3], pos: [0, 4], decay: [0, 100], play: [0, 1], follow: [0, 1], regen: [1, 1],
};
interface Data { t: number; ck: string; v: { [k: string]: number }; text: string; steps: string; styles: string[]; short: string[] }

let active = 0, tick = 0, seek = 0, looked = 0, data: Data | null = null, state = '';

export function genReset(): void { active = tick = seek = looked = 0; data = null; state = ''; }

/** The style ids and short names, as the module lists them. */
function styleList(raw: string | null): [string[], string[]] {
    try {
        const p = JSON.parse(raw ?? '').find((x: any) => x.key === 'style');
        return [p.options, p.short_options];
    } catch { return [[], []]; }
}

/** One look at a loaded RithmGen; false when it is no longer there. */
function look(ctx: GenCtx, t: number, ck: string): boolean {
    const [mod, st, text, steps] = ctx.getMany(t, [ck + '_module', ck + ':state', ck + ':status_text', ck + ':step_leds']);
    if (mod !== 'rithmgen' || !st) return false;
    let v: Data['v'];
    try { v = JSON.parse(st); } catch { return false; }
    let same = data && data.t === t + 1 && data.ck === ck ? data : null;
    if (!same || !same.styles.length) {
        const [styles, short] = styleList(ctx.getMany(t, [ck + ':chain_params'])[0]);
        same = { t: t + 1, ck, v, text: '', steps: '', styles, short };
    }
    state = st;
    /* 78 is the playhead on an empty step: left out, or a playing bar would publish 16 snapshots. */
    const still = (steps ?? '').replace(/../g, (c, i) => (c !== '78' ? c : i % 8 === 0 ? '73' : '77'));
    data = { ...same, v, text: (text ?? '').replace(/^\d+:/, ''), steps: still };
    return true;
}

function poll(ctx: GenCtx): void {
    if (data && look(ctx, data.t - 1, data.ck)) return;
    if (data) { data = null; seek = looked = 0; }
    const t = seek, mods = ctx.getMany(t, SLOTS.map((s) => s + '_module'));     // one track a look
    seek = (seek + 1) % TRACKS; looked++;
    const i = mods.indexOf('rithmgen');
    if (i >= 0) look(ctx, t, SLOTS[i]);
}

/** Run one op; an error text or null. */
export function genOp(ctx: GenCtx, op: any): string | null {
    if (active <= 0) tick = -1;             // look on the very next tick
    active = ACTIVE;
    if (op.op === 'genWatch') return null;
    if (!Object.prototype.hasOwnProperty.call(RANGE, op.k) || typeof op.v !== 'number' || !isFinite(op.v)) return 'bad op';
    if (!data) return 'no RithmGen';
    if (op.t !== data.t) return 'RithmGen is on another track';
    const k: string = op.k, t = data.t - 1, [lo, top] = RANGE[k], hi = k === 'style' ? data.styles.length - 1 : top;
    const val = Math.max(lo, Math.min(hi, Math.round(op.v))), old = data.v[k];
    if (k === 'regen') {
        const seed = data.v.seed + 1;
        ctx.editWhole(t, data.ck, k, '1', state, `{"seed":${seed}}`);
        data.v = { ...data.v, seed };
    } else if (old === undefined || val === old) return null;
    else if (k === 'style') {
        ctx.editWhole(t, data.ck, k, String(val), state, `{"style":${val}}`);
        data.v = { ...data.v, style: val };
    } else {
        ctx.edit(t, data.ck + ':' + k, String(val), String(old));
        data.v = { ...data.v, [k]: val };
        state = state.replace(new RegExp(`("${k}":)-?\\d+`), '$1' + val);       // a style picked before the next look
        return null;
    }
    state = JSON.stringify(data.v); tick = -1;
    return null;
}

/** Once per web tick; costs nothing until a page shows the panel. */
export function genTick(ctx: GenCtx): void {
    if (active <= 0) return;
    if (--active === 0) { genReset(); return; }
    if (++tick % POLL_EVERY === 0) poll(ctx);
}

/** The snapshot's `gen`: undefined while unused or still looking, null when no track has RithmGen. */
export function genSnap(): object | null | undefined {
    if (active <= 0) return undefined;
    return data ?? (looked >= TRACKS ? null : undefined);
}
