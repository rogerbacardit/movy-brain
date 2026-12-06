/* Brain's KO FX: the `movy-kofx` audio_fx (repo movy-kofx) played from the Live
 * screen's third pad row (pads 8-15 = modes 0-7), momentary.
 *
 * Where it lives: ONE of the four master-chain FX slots (`mfx:fx1..fx4`). The
 * Brain loads it there when Live switches on and again after a Set switch (the
 * chain set is a whole-set replace, see README of this patch), so it follows the
 * show from song to song.
 *
 * LATENCY. Pad down/up go straight to `paramSet` (movy-host's param queue,
 * serviced by the audio thread before the next render) from the pad handler
 * itself: `fx` then `active=1`, never a get, never the UI tick. Everything that
 * needs a read (which slot is free, is the module loaded, knob labels) happens
 * in `kofxTick`, off the pad path.
 *
 * Per Set (ui-state `brain.kofx`): the 8x8 knob values and a hidden track mask
 * (default all; the module ignores it today, see TODO in the README). */

import { paramGet, paramGetMany, paramSet } from '../host/param.js';

export const KOFX_MODULE = 'movy-kofx';
export const KOFX_MODES = 8;
export const KOFX_KNOBS = 8;
export const KOFX_PAD0 = 8;          // pads 8-15 of the Live screen
export const KOFX_MASK_ALL = 0xFFFF; // 16 tracks
export const KOFX_VERSION = 1;
const MASTER_SLOTS = 4;
const KNOB_STEP = 0.01;              // per knob unit
const SETTLE_QUIET = 20;             // ticks with no chain loads pending before the slot is chosen
const LOAD_POLL_TICKS = 8;
const LOAD_POLL_MAX = 150;

/** The module's own DEFAULTS table (movy-kofx src/kofx.c). */
const DEFAULTS: number[][] = [
    [0.50, 0.00, 0.50, 0.50, 0.00, 0.50, 0.50, 1.00],
    [0.60, 0.70, 0.00, 0.50, 0.50, 0.00, 0.50, 1.00],
    [0.00, 0.60, 0.00, 0.50, 0.50, 0.50, 0.50, 1.00],
    [0.00, 0.40, 0.50, 0.70, 0.50, 0.10, 0.50, 0.60],
    [0.00, 0.50, 0.50, 0.50, 0.50, 0.00, 0.50, 0.60],
    [0.50, 0.00, 0.50, 0.50, 0.00, 0.50, 0.50, 1.00],
    [0.00, 0.50, 0.60, 0.20, 0.50, 0.50, 0.50, 1.00],
    [0.75, 0.00, 0.80, 1.00, 0.50, 0.50, 0.50, 1.00],
];
export const MODE_NAMES = ['LOOP', 'STUTTER', 'SCRATCH', 'UNISON', 'PITCH', 'REVERSE', 'RETRIG', 'QUANTIZE'];
/** Fallback labels (same as the module's KNOB_SHORT); the live ones replace them once read. */
const SHORTS: string[][] = [
    ['LEN', 'OFS', 'SPD', 'FLT', 'DCY', 'STR', 'LVL', 'MIX'],
    ['DIV', 'GATE', 'DCY', 'PIT', 'FLT', 'SWG', 'LVL', 'MIX'],
    ['SPD', 'DPTH', 'SHP', 'RATE', 'FLT', 'STR', 'LVL', 'MIX'],
    ['VAR', 'DTN', 'VOX', 'SPRD', 'FLT', 'ATK', 'LVL', 'MIX'],
    ['INT', 'FINE', 'TONE', 'WIN', 'FLT', 'FB', 'LVL', 'MIX'],
    ['LEN', 'OFS', 'SPD', 'FLT', 'DCY', 'STR', 'LVL', 'MIX'],
    ['PAT', 'DIV', 'GATE', 'DCY', 'STEP', 'FLT', 'LVL', 'MIX'],
    ['GRID', 'SWG', 'GATE', 'FRAG', 'FLT', 'STR', 'LVL', 'MIX'],
];

/** What a Set stores. `slot` = master FX position 1..4 the module was last in (0 = none yet). */
export interface KofxData { v: number; slot: number; k: number[][]; mask: number }

export function kofxNew(): KofxData {
    return { v: KOFX_VERSION, slot: 0, k: DEFAULTS.map((r) => r.slice()), mask: KOFX_MASK_ALL };
}

const clamp01 = (n: unknown, d: number): number =>
    typeof n === 'number' && isFinite(n) ? Math.max(0, Math.min(1, n)) : d;

/** Tolerant reader: anything absent or from another version = defaults. */
export function kofxParse(o: unknown): KofxData {
    const b = o as any;
    const d = kofxNew();
    if (!b || typeof b !== 'object' || b.v !== KOFX_VERSION) return d;
    if (typeof b.slot === 'number' && b.slot >= 1 && b.slot <= MASTER_SLOTS) d.slot = b.slot | 0;
    if (Array.isArray(b.k)) {
        for (let m = 0; m < KOFX_MODES; m++)
            for (let j = 0; j < KOFX_KNOBS; j++) d.k[m][j] = clamp01(b.k[m]?.[j], DEFAULTS[m][j]);
    }
    d.mask = typeof b.mask === 'number' && isFinite(b.mask) ? (b.mask | 0) & 0xFFFF : KOFX_MASK_ALL;
    return d;
}

export function kofxSerialize(d: KofxData): KofxData {
    return { v: KOFX_VERSION, slot: d.slot, k: d.k.map((r) => r.map((x) => Math.round(x * 1000) / 1000)), mask: d.mask };
}

type State = 'idle' | 'pending' | 'loading' | 'ready' | 'full' | 'failed';

let data: KofxData = kofxNew();
let state: State = 'idle';
let slot = 0;                       // resolved master position 1..4 (0 = none)
let quiet = 0;
let polls = 0;
let tickN = 0;
const held: number[] = [];          // modes held, in press order (last wins)
let names: (string[] | null)[] = new Array(KOFX_MODES).fill(null);
let dirty: (() => void) | null = null;

export function kofxData(): KofxData { return data; }
export function kofxState(): string { return state; }
export function kofxSlot(): number { return slot; }
export function kofxOnChange(fn: () => void): void { dirty = fn; }

/** A Set was opened or reset: its data, and the module must be re-checked once its chains have settled. */
export function kofxLoad(o: unknown): void {
    data = o === undefined ? kofxNew() : kofxParse(o);
    held.length = 0;
    names = new Array(KOFX_MODES).fill(null);
    slot = 0;
    state = 'pending'; quiet = 0; polls = 0;
}

/** Live switched on: make sure the module is there. */
export function kofxEnter(): void {
    if (state === 'ready' || state === 'loading') return;
    state = 'pending'; quiet = 0; polls = 0;
}

/** Test hook. */
export function kofxReset(): void {
    data = kofxNew(); state = 'idle'; slot = 0; quiet = 0; polls = 0; tickN = 0; held.length = 0;
    names = new Array(KOFX_MODES).fill(null); dirty = null;
}

const key = (rest: string): string => 'mfx:fx' + slot + ':' + rest;
const f3 = (x: number): string => (Math.round(x * 1000) / 1000).toString();

/* ---- the pad path: sets only, nothing else ---------------------------------- */

/** Pad `i` (0-7) pressed. True when it was sent. */
export function kofxPadDown(i: number): boolean {
    if (state !== 'ready' || i < 0 || i >= KOFX_MODES) return false;
    const at = held.indexOf(i);
    if (at >= 0) held.splice(at, 1);
    held.push(i);
    paramSet(key('fx'), String(i));       // fx BEFORE anything that follows
    paramSet(key('active'), '1');
    return true;
}

/** Pad `i` released: back to the pad still held, or silence. */
export function kofxPadUp(i: number): void {
    const at = held.indexOf(i);
    if (at < 0) return;
    const wasTop = at === held.length - 1;
    held.splice(at, 1);
    if (state !== 'ready' || !wasTop) return;
    if (held.length > 0) {
        paramSet(key('fx'), String(held[held.length - 1]));
        paramSet(key('active'), '1');
    } else {
        paramSet(key('active'), '0');
    }
}

export const kofxActive = (): boolean => held.length > 0 && state === 'ready';
export const kofxMode = (): number => (held.length > 0 ? held[held.length - 1] : -1);

/** Knob `k` (0-7) turned while an effect is held: its K(k+1). False = not in effect mode. */
export function kofxKnob(k: number, delta: number): boolean {
    if (!kofxActive() || k < 0 || k >= KOFX_KNOBS) return false;
    const m = held[held.length - 1];
    const v = clamp01(data.k[m][k] + delta * KNOB_STEP, 0);
    if (v === data.k[m][k]) return true;
    data.k[m][k] = v;
    paramSet(key('k' + (k + 1)), f3(v));
    if (dirty) dirty();
    return true;
}

/* ---- off the pad path -------------------------------------------------------- */

/** One Live tick. `chainPending` = chain loads the engine still has queued. Does
 *  every read (slot choice, load poll, labels); never called from a pad handler. */
export function kofxTick(chainPending: number): string {
    tickN++;
    if (state === 'pending') {
        quiet = chainPending === 0 ? quiet + 1 : 0;
        if (quiet < SETTLE_QUIET) return '';
        return resolve();
    }
    if (state === 'loading' && tickN % LOAD_POLL_TICKS === 0) {
        if (paramGet(key('module')) === KOFX_MODULE) { replay(); state = 'ready'; return ''; }
        if (++polls > LOAD_POLL_MAX) { state = 'failed'; return 'KOFX LOAD FAILED'; }
    }
    return '';
}

/** Choose the master slot: where movy-kofx already is (the saved slot first), else
 *  the LAST empty one, so it hears the whole master chain. Never replaces a user's FX. */
function resolve(): string {
    const mods = paramGetMany(Array.from({ length: MASTER_SLOTS }, (_, n) => 'mfx:fx' + (n + 1) + ':module'))
        .map((v) => v ?? '');
    let pick = 0;
    if (data.slot >= 1 && mods[data.slot - 1] === KOFX_MODULE) pick = data.slot;
    else if (mods.indexOf(KOFX_MODULE) >= 0) pick = mods.indexOf(KOFX_MODULE) + 1;
    const loaded = pick > 0;
    if (!loaded) {
        for (let n = MASTER_SLOTS; n >= 1; n--) if (mods[n - 1] === '') { pick = n; break; }
    }
    if (pick === 0) { state = 'full'; slot = 0; return 'MASTER FX FULL: NO KOFX'; }
    slot = pick;
    if (data.slot !== slot) { data.slot = slot; if (dirty) dirty(); }
    if (loaded) { replay(); state = 'ready'; return ''; }
    paramSet(key('module'), KOFX_MODULE);
    state = 'loading'; polls = 0;
    return '';
}

/** Write the Set's 8x8 values (each mode: `fx` first, then its knobs), read the labels, leave it transparent. */
function replay(): void {
    for (let m = 0; m < KOFX_MODES; m++) {
        paramSet(key('fx'), String(m));
        for (let j = 0; j < KOFX_KNOBS; j++) paramSet(key('k' + (j + 1)), f3(data.k[m][j]));
        const r = paramGetMany([key('fx_name')].concat(SHORTS[m].map((_, j) => key('k' + (j + 1) + '_short'))));
        names[m] = r[0] === MODE_NAMES[m] && r.slice(1).every((s) => !!s) ? r.slice(1).map((s) => s as string) : null;
    }
    paramSet(key('fx'), '0');
    paramSet(key('active'), '0');
}

/** What the Live screen shows while an effect is held. */
export interface KofxVM { mode: number; name: string; cells: { label: string; value: string }[] }

export function kofxVM(): KofxVM | null {
    const m = kofxMode();
    if (!kofxActive()) return null;
    const lab = names[m] ?? SHORTS[m];
    return { mode: m, name: MODE_NAMES[m],
        cells: lab.map((l, j) => ({ label: l, value: String(Math.round(data.k[m][j] * 100)) })) };
}

/* ---- LEDs --------------------------------------------------------------------- */

const LED_IDLE = 115;   // Light Magenta, dim: no scene / song colour uses it
const LED_ACTIVE = 120; // white while the effect sounds

/** Colour of Live pad `i` (8-15), or -1 when the pad is not a KO FX pad. */
export function kofxPadColor(i: number): number {
    if (i < KOFX_PAD0 || i >= KOFX_PAD0 + KOFX_MODES) return -1;
    return held.indexOf(i - KOFX_PAD0) >= 0 && state === 'ready' ? LED_ACTIVE : state === 'ready' ? LED_IDLE : 0;
}
