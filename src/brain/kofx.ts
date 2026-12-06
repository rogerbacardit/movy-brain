/* Brain's KO FX: the `movy-kofx` audio_fx (repo movy-kofx) played from the Live
 * screen's two bottom pad rows (pads 0-6 and 8-14 = 14 modes, see KOFX_PAD_MODE), momentary.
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
 * Per Set (ui-state `brain.kofx`): the 14x8 knob values and a hidden track mask
 * (default all; the module ignores it today, see TODO in the README). */

import { paramGet, paramGetMany, paramSet } from '../host/param.js';

export const KOFX_MODULE = 'movy-kofx';
export const KOFX_MODES = 14;
export const KOFX_KNOBS = 8;
/** Live pad (index i = padNote - padMin) -> module mode, -1 = not a KO FX pad.
 *  Bottom row (i 0-6): LOOP STUTTER REVERSE TAPE-STOP FILTER-SWEEP DELAY-THROW BITCRUSH.
 *  Row above (i 8-14): SCRATCH UNISON PITCH RETRIGGER QUANTIZE REVERB-THROW GATE.
 *  Column 7 (i 7, 15, 23, 31) is the reserved HOLD / SKIP / FILL / PANIC column. */
export const KOFX_PAD_MODE: readonly number[] = [
    0, 1, 5, 8, 9, 10, 12, -1,
    2, 3, 4, 6, 7, 11, 13, -1,
    -1, -1, -1, -1, -1, -1, -1, -1,
    -1, -1, -1, -1, -1, -1, -1, -1,
];
/** Module mode -> Live pad index (the inverse of KOFX_PAD_MODE). */
export const KOFX_MODE_PAD: readonly number[] = [0, 1, 8, 9, 10, 2, 11, 12, 3, 4, 5, 13, 6, 14];
export const KOFX_MASK_ALL = 0xFFFF; // 16 tracks
export const KOFX_VERSION = 1;
const KOFX_LEGACY_MODES = 8;        // Sets saved before the 14-mode module hold 8x8
const KF_MASTER_SLOTS = 4;
const KF_KNOB_STEP = 0.01;              // per knob unit
const KF_SETTLE_QUIET = 20;             // ticks with no chain loads pending before the slot is chosen
const KF_POLL_TICKS = 8;
const KF_POLL_MAX = 150;

/** Factory K1..K8 per mode: a COPY of DEFAULTS[N_MODES][8] in movy-kofx src/kofx.c
 *  (repo /Users/rogerbacardit/movy-kofx). Keep in sync; never read from the engine. */
const KF_DEFAULTS: number[][] = [
    [0.50, 0.00, 0.50, 0.50, 0.00, 0.50, 0.50, 1.00],
    [0.60, 0.70, 0.00, 0.50, 0.50, 0.00, 0.50, 1.00],
    [0.00, 0.60, 0.00, 0.50, 0.50, 0.50, 0.50, 1.00],
    [0.00, 0.40, 0.50, 0.70, 0.50, 0.10, 0.50, 0.60],
    [0.00, 0.50, 0.50, 0.50, 0.50, 0.00, 0.50, 0.60],
    [0.50, 0.00, 0.50, 0.50, 0.00, 0.50, 0.50, 1.00],
    [0.00, 0.50, 0.60, 0.20, 0.50, 0.50, 0.50, 1.00],
    [0.75, 0.00, 0.80, 1.00, 0.50, 0.50, 0.50, 1.00],
    /* TODO(kofx-defaults): modes 8-13 are PLACEHOLDERS. Replace with the DEFAULTS table of
     * /Users/rogerbacardit/movy-kofx/README.md once it is published (and keep in sync with src/kofx.c). */
    [0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 1.00],   // 8 TAPE STOP
    [0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 1.00],   // 9 FILTER SWEEP
    [0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 1.00],   // 10 DELAY THROW
    [0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 1.00],   // 11 REVERB THROW
    [0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 1.00],   // 12 BITCRUSH
    [0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 0.50, 1.00],   // 13 GATE
];
export const KOFX_MODE_NAMES = ['LOOP', 'STUTTER', 'SCRATCH', 'UNISON', 'PITCH', 'REVERSE', 'RETRIG', 'QUANT',
    'TAPE STOP', 'FILT SWEEP', 'DELAY', 'REVERB', 'CRUSH', 'GATE'];
/** What the module answers to `fx_name` for the first 8 modes (older movy-kofx builds). */
const KF_MODULE_NAMES = ['LOOP', 'STUTTER', 'SCRATCH', 'UNISON', 'PITCH', 'REVERSE', 'RETRIG', 'QUANTIZE'];
/** Fallback labels (same as the module's KNOB_SHORT); the live ones replace them once read. */
const KF_SHORTS: string[][] = [
    ['LEN', 'OFS', 'SPD', 'FLT', 'DCY', 'STR', 'LVL', 'MIX'],
    ['DIV', 'GATE', 'DCY', 'PIT', 'FLT', 'SWG', 'LVL', 'MIX'],
    ['SPD', 'DPTH', 'SHP', 'RATE', 'FLT', 'STR', 'LVL', 'MIX'],
    ['VAR', 'DTN', 'VOX', 'SPRD', 'FLT', 'ATK', 'LVL', 'MIX'],
    ['INT', 'FINE', 'TONE', 'WIN', 'FLT', 'FB', 'LVL', 'MIX'],
    ['LEN', 'OFS', 'SPD', 'FLT', 'DCY', 'STR', 'LVL', 'MIX'],
    ['PAT', 'DIV', 'GATE', 'DCY', 'STEP', 'FLT', 'LVL', 'MIX'],
    ['GRID', 'SWG', 'GATE', 'FRAG', 'FLT', 'STR', 'LVL', 'MIX'],
    /* Modes 8-13: no static names; the module's kN_short replace these once read. */
    ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8'],
    ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8'],
    ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8'],
    ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8'],
    ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8'],
    ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8'],
];

/** What a Set stores. `slot` = master FX position 1..4 the module was last in (0 = none yet). */
export interface KofxData { v: number; slot: number; k: number[][]; mask: number }

export function kofxNew(): KofxData {
    return { v: KOFX_VERSION, slot: 0, k: KF_DEFAULTS.map((r) => r.slice()), mask: KOFX_MASK_ALL };
}

const kfClamp01 = (n: unknown, d: number): number =>
    typeof n === 'number' && isFinite(n) ? Math.max(0, Math.min(1, n)) : d;

/** Tolerant reader: anything absent or from another version = defaults. */
export function kofxParse(o: unknown): KofxData {
    const b = o as any;
    const d = kofxNew();
    if (!b || typeof b !== 'object' || b.v !== KOFX_VERSION) return d;
    if (typeof b.slot === 'number' && b.slot >= 1 && b.slot <= KF_MASTER_SLOTS) d.slot = b.slot | 0;
    if (Array.isArray(b.k)) {
        for (let m = 0; m < KOFX_MODES; m++)
            for (let j = 0; j < KOFX_KNOBS; j++) d.k[m][j] = kfClamp01(b.k[m]?.[j], KF_DEFAULTS[m][j]);
    }
    d.mask = typeof b.mask === 'number' && isFinite(b.mask) ? (b.mask | 0) & 0xFFFF : KOFX_MASK_ALL;
    return d;
}

export function kofxSerialize(d: KofxData): KofxData {
    return { v: KOFX_VERSION, slot: d.slot, k: d.k.map((r) => r.map((x) => Math.round(x * 1000) / 1000)), mask: d.mask };
}

type State = 'idle' | 'pending' | 'loading' | 'ready' | 'full' | 'failed';

let kfData: KofxData = kofxNew();
let kfState: State = 'idle';
let kfSlot = 0;                       // resolved master position 1..4 (0 = none)
let kfQuiet = 0;
let kfPolls = 0;
let kfTick = 0;
const kfHeld: number[] = [];          // modes kfHeld, in press order (last wins)
let kfNames: (string[] | null)[] = new Array(KOFX_MODES).fill(null);
let kfDirty: (() => void) | null = null;

export function kofxData(): KofxData { return kfData; }
export function kofxState(): string { return kfState; }
export function kofxSlot(): number { return kfSlot; }
export function kofxOnChange(fn: () => void): void { kfDirty = fn; }

/** A Set was opened or reset: its data, and the module must be re-checked once its chains have settled. */
export function kofxLoad(o: unknown): void {
    kfData = o === undefined ? kofxNew() : kofxParse(o);
    kfHeld.length = 0;
    kfNames = new Array(KOFX_MODES).fill(null);
    kfSlot = 0;
    kfState = 'pending'; kfQuiet = 0; kfPolls = 0;
}

/** Live switched on: make sure the module is there. */
export function kofxEnter(): void {
    if (kfState === 'ready' || kfState === 'loading') return;
    kfState = 'pending'; kfQuiet = 0; kfPolls = 0;
}

/** Test hook. */
export function kofxReset(): void {
    kfData = kofxNew(); kfState = 'idle'; kfSlot = 0; kfQuiet = 0; kfPolls = 0; kfTick = 0; kfHeld.length = 0;
    kfNames = new Array(KOFX_MODES).fill(null); kfDirty = null;
}

const kfKey = (rest: string): string => 'mfx:fx' + kfSlot + ':' + rest;
const kfF3 = (x: number): string => (Math.round(x * 1000) / 1000).toString();

/* ---- the pad path: sets only, nothing else ---------------------------------- */

/** Mode `i` (0-13) pressed. True when it was sent. */
export function kofxPadDown(i: number): boolean {
    if (kfState !== 'ready' || i < 0 || i >= KOFX_MODES) return false;
    const at = kfHeld.indexOf(i);
    if (at >= 0) kfHeld.splice(at, 1);
    kfHeld.push(i);
    paramSet(kfKey('fx'), String(i));       // fx BEFORE anything that follows
    paramSet(kfKey('active'), '1');
    return true;
}

/** Shift + pad of mode `i` (0-13): the 8 knobs of THAT mode back to the module's factory values.
 *  `fx`=i first, then k1..k8; `active` is not touched. If another pad is still held
 *  its mode is selected again afterwards so its sound does not change. */
export function kofxResetMode(i: number): boolean {
    if (kfState !== 'ready' || i < 0 || i >= KOFX_MODES) return false;
    paramSet(kfKey('fx'), String(i));
    for (let j = 0; j < KOFX_KNOBS; j++) {
        kfData.k[i][j] = KF_DEFAULTS[i][j];
        paramSet(kfKey('k' + (j + 1)), kfF3(KF_DEFAULTS[i][j]));
    }
    if (kfHeld.length > 0 && kfHeld[kfHeld.length - 1] !== i) paramSet(kfKey('fx'), String(kfHeld[kfHeld.length - 1]));
    if (kfDirty) kfDirty();
    return true;
}

/** Mode `i` released: back to the pad still kfHeld, or silence. */
export function kofxPadUp(i: number): void {
    const at = kfHeld.indexOf(i);
    if (at < 0) return;
    const wasTop = at === kfHeld.length - 1;
    kfHeld.splice(at, 1);
    if (kfState !== 'ready' || !wasTop) return;
    if (kfHeld.length > 0) {
        paramSet(kfKey('fx'), String(kfHeld[kfHeld.length - 1]));
        paramSet(kfKey('active'), '1');
    } else {
        paramSet(kfKey('active'), '0');
    }
}

/** PANIC fired: drop every held effect and switch the module off. */
export function kofxPanic(): void {
    kfHeld.length = 0;
    if (kfState === 'ready') paramSet(kfKey('active'), '0');
}

export const kofxActive = (): boolean => kfHeld.length > 0 && kfState === 'ready';
export const kofxMode = (): number => (kfHeld.length > 0 ? kfHeld[kfHeld.length - 1] : -1);

/** Knob `k` (0-7) turned while an effect is kfHeld: its K(k+1). False = not in effect mode. */
export function kofxKnob(k: number, delta: number): boolean {
    if (!kofxActive() || k < 0 || k >= KOFX_KNOBS) return false;
    const m = kfHeld[kfHeld.length - 1];
    const v = kfClamp01(kfData.k[m][k] + delta * KF_KNOB_STEP, 0);
    if (v === kfData.k[m][k]) return true;
    kfData.k[m][k] = v;
    paramSet(kfKey('k' + (k + 1)), kfF3(v));
    if (kfDirty) kfDirty();
    return true;
}

/* ---- off the pad path -------------------------------------------------------- */

/** One Live tick. `chainPending` = chain loads the engine still has queued. Does
 *  every read (slot choice, load poll, labels); never called from a pad handler. */
export function kofxTick(chainPending: number): string {
    kfTick++;
    if (kfState === 'pending') {
        kfQuiet = chainPending === 0 ? kfQuiet + 1 : 0;
        if (kfQuiet < KF_SETTLE_QUIET) return '';
        return kfResolve();
    }
    if (kfState === 'loading' && kfTick % KF_POLL_TICKS === 0) {
        if (paramGet(kfKey('module')) === KOFX_MODULE) { kfReplay(); kfState = 'ready'; return ''; }
        if (++kfPolls > KF_POLL_MAX) { kfState = 'failed'; return 'KOFX LOAD FAILED'; }
    }
    return '';
}

/** Choose the master slot: where movy-kofx already is (the saved slot first), else
 *  the LAST empty one, so it hears the whole master chain. Never replaces a user's FX. */
function kfResolve(): string {
    const mods = paramGetMany(Array.from({ length: KF_MASTER_SLOTS }, (_, n) => 'mfx:fx' + (n + 1) + ':module'))
        .map((v) => v ?? '');
    let pick = 0;
    if (kfData.slot >= 1 && mods[kfData.slot - 1] === KOFX_MODULE) pick = kfData.slot;
    else if (mods.indexOf(KOFX_MODULE) >= 0) pick = mods.indexOf(KOFX_MODULE) + 1;
    const loaded = pick > 0;
    if (!loaded) {
        for (let n = KF_MASTER_SLOTS; n >= 1; n--) if (mods[n - 1] === '') { pick = n; break; }
    }
    if (pick === 0) { kfState = 'full'; kfSlot = 0; return 'MASTER FX FULL: NO KOFX'; }
    kfSlot = pick;
    if (kfData.slot !== kfSlot) { kfData.slot = kfSlot; if (kfDirty) kfDirty(); }
    if (loaded) { kfReplay(); kfState = 'ready'; return ''; }
    paramSet(kfKey('module'), KOFX_MODULE);
    kfState = 'loading'; kfPolls = 0;
    return '';
}

/** Write the Set's 14x8 values (each mode: `fx` first, then its knobs), read the labels, leave it transparent. */
function kfReplay(): void {
    for (let m = 0; m < KOFX_MODES; m++) {
        paramSet(kfKey('fx'), String(m));
        for (let j = 0; j < KOFX_KNOBS; j++) paramSet(kfKey('k' + (j + 1)), kfF3(kfData.k[m][j]));
        const r = paramGetMany([kfKey('fx_name')].concat(KF_SHORTS[m].map((_, j) => kfKey('k' + (j + 1) + '_short'))));
        const nameOk = m < KOFX_LEGACY_MODES ? r[0] === KF_MODULE_NAMES[m] : !!r[0];
        kfNames[m] = nameOk && r.slice(1).every((s) => !!s) ? r.slice(1).map((s) => s as string) : null;
    }
    paramSet(kfKey('fx'), '0');
    paramSet(kfKey('active'), '0');
}

/** What the Live screen shows while an effect is kfHeld. */
export interface KofxVM { mode: number; name: string; cells: { label: string; value: string }[] }

export function kofxVM(): KofxVM | null {
    const m = kofxMode();
    if (!kofxActive()) return null;
    const lab = kfNames[m] ?? KF_SHORTS[m];
    return { mode: m, name: KOFX_MODE_NAMES[m],
        cells: lab.map((l, j) => ({ label: l, value: String(Math.round(kfData.k[m][j] * 100)) })) };
}

/* ---- LEDs --------------------------------------------------------------------- */

const KF_LED_IDLE = 115;   // Light Magenta, dim: no scene / song colour uses it
const KF_LED_ACTIVE = 120; // white while the effect sounds

/** Colour of Live pad `i`, or -1 when the pad is not a KO FX pad. */
export function kofxPadColor(i: number): number {
    const m = i >= 0 && i < KOFX_PAD_MODE.length ? KOFX_PAD_MODE[i] : -1;
    if (m < 0) return -1;
    return kfHeld.indexOf(m) >= 0 && kfState === 'ready' ? KF_LED_ACTIVE : kfState === 'ready' ? KF_LED_IDLE : 0;
}
