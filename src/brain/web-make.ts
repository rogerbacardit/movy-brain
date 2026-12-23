/* Web ops that MAKE music on the open Set (plans/web-manager/api-v2.md): put a sound on a
 * track, write a clip, launch it. The Movy MCP on the Mac is the client.
 *
 * Nothing that holds music or a sound is replaced unless the op says `replace`. A load is
 * asynchronous (the module comes up, then its preset): `ok` only means accepted, and the
 * outcome is the snapshot's `make`. Pure: the Move is a ctx (web-make-bind.ts). */

export const MAKE_OPS = ['soundLoad', 'clipWrite', 'clipLaunch', 'transportStop', 'trackMute', 'trackSolo'];
export const MAX_NOTES = 256;
const TRACKS = 16, SLOTS = 32, STEPS = 256, STEP_TICKS = 24;
const POLL = 4;                 // web ticks (~0.2 s) between looks at a loading module
const GIVE_UP = 20 * 15;        // 15 s: the big ROM and sample modules are slow

export interface MakeCtx {
    openId(): string;
    clipExists(track: number, slot: number): boolean;
    moduleId(track: number): string;
    hasModule(id: string): boolean;                       // installed on this Move
    swap(track: number, id: string): void;                // undoable
    beforePreset(track: number): void;                    // undo point for a preset change
    get(track: number, key: string): string | null;
    set(track: number, key: string, value: string): void;
    edit(track: number, slot: number, cmds: string[]): void;   // one undoable group
    seq(cmd: string): void;
    loaded(track: number, name: string): void;            // refresh the screen
    muted(track: number): boolean;                        // the user's own mute, whatever the solo does
    soloed(track: number): boolean;
    toggleMute(track: number): void;                      // both undoable
    toggleSolo(track: number): void;
}

interface Preset { key: string; index: number; name?: string; nameKey?: string }
interface Load { n: number; track: number; module: string; st: 'loading' | 'ok' | 'error'; preset?: string; error?: string }

let load: Load | null = null, want: { preset?: Preset; left: number; sent: boolean } | null = null, count = 0;

export function makeReset(): void { load = null; want = null; count = 0; }
export const makeSnap = (): object | undefined => load ?? undefined;
/** Own mutes and the soloed track (-1 = none): the Set file only has the engine's mutes, which a solo rewrites. */
export function mixSnap(ctx: MakeCtx): { mute: number[]; solo: number } {
    const mute: number[] = [];
    let solo = -1;
    for (let t = 0; t < TRACKS; t++) { if (ctx.muted(t)) mute.push(t); if (ctx.soloed(t)) solo = t; }
    return { mute, solo };
}

const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isKey = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9_]{1,40}$/.test(v);

/** Run one op; an error text or null. Nothing is sent unless the whole op is valid. */
export function makeOp(ctx: MakeCtx, op: any): string | null {
    if (op.op === 'transportStop') { ctx.seq('stop'); return null; }
    if (typeof op.set !== 'string' || op.set === '' || op.set !== ctx.openId()) return 'that Set is not the one open on the Move';
    if (!int(op.track, 0, TRACKS - 1)) return 'track out of range';
    if (op.op === 'soundLoad') return soundLoad(ctx, op);
    if (op.op === 'trackMute' || op.op === 'trackSolo') {
        if (typeof op.on !== 'boolean') return 'on must be true or false';
        const mute = op.op === 'trackMute';
        if ((mute ? ctx.muted(op.track) : ctx.soloed(op.track)) !== op.on) (mute ? ctx.toggleMute : ctx.toggleSolo)(op.track);
        return null;
    }
    if (!int(op.slot, 0, SLOTS - 1)) return 'slot out of range';
    if (op.op === 'clipWrite') return clipWrite(ctx, op);
    if (!ctx.clipExists(op.track, op.slot)) return 'no clip there';
    ctx.seq('launch ' + op.track + ' ' + op.slot);
    return null;
}

function soundLoad(ctx: MakeCtx, op: any): string | null {
    if (want) return 'still loading the last sound';
    const { track, module: id, preset: p } = op;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id) || !ctx.hasModule(id)) return 'module not installed';
    if (p !== undefined && (!p || !isKey(p.key) || !int(p.index, 0, 99999) || (p.nameKey !== undefined && !isKey(p.nameKey)))) return 'bad preset';
    const now = ctx.moduleId(track);
    if (now !== '' && op.replace !== true) return 'track has ' + now;
    if (now !== id) ctx.swap(track, id);
    else if (p) ctx.beforePreset(track);
    load = { n: ++count, track, module: id, st: 'loading' };
    want = { preset: p, left: GIVE_UP, sent: false };
    return null;
}

/** `notes` = [step, pitch, velocity, length in ticks (24 = one step)]. */
function clipWrite(ctx: MakeCtx, op: any): string | null {
    const { track: t, slot, steps, notes } = op;
    if (!int(steps, 1, STEPS)) return 'steps out of range';
    if (!Array.isArray(notes) || notes.length === 0 || notes.length > MAX_NOTES) return 'bad notes';
    const seen = new Set<number>();
    for (const n of notes) {
        if (!Array.isArray(n) || !int(n[0], 0, steps - 1) || !int(n[1], 0, 127) || !int(n[2], 1, 127) || !int(n[3], 1, STEPS * STEP_TICKS)) return 'bad note';
        const k = n[0] * 128 + n[1];
        if (seen.has(k)) return 'two equal notes on one step';
        seen.add(k);
    }
    const old = ctx.clipExists(t, slot);
    if (old && op.replace !== true) return 'slot occupied';
    /* A clip is rewritten in place, not deleted: a playing one goes on playing. */
    const cmds = ['clipsel ' + t + ' ' + slot];
    if (old) cmds.push('del ' + t + ' 0 255 -1', 'ctr ' + t + ' 0', 'cscl ' + t + ' 1 1');
    cmds.push('loop ' + t + ' 0 16', 'clen ' + t + ' ' + steps);
    for (const [s, p, v, len] of notes) cmds.push(`addp ${t} ${s} ${s} ${p} ${v}`, `slen ${t} ${s} ${s} ${p} ${len}`);
    cmds.push('clen ' + t + ' ' + steps);        // again: adding a note may have grown it
    ctx.edit(t, slot, cmds);
    return null;
}

function finish(ctx: MakeCtx, preset: string | undefined, error?: string): void {
    if (load) load = { ...load, st: error ? 'error' : 'ok', ...(preset ? { preset } : {}), ...(error ? { error } : {}) };
    if (load && !error) ctx.loaded(load.track, preset ?? load.module);
    want = null;
}

/** Once per web tick; free unless a sound is loading. */
export function makeTick(ctx: MakeCtx): void {
    if (!want || !load || --want.left % POLL !== 0) return;
    const t = load.track, p = want.preset, late = want.left <= 0;
    if (ctx.moduleId(t) !== load.module) { if (late) finish(ctx, undefined, 'the module did not load'); return; }
    if (!p) { finish(ctx, undefined); return; }
    const at = want.sent ? parseInt(ctx.get(t, p.key) ?? '', 10) : -1;
    const name = want.sent && p.nameKey ? (ctx.get(t, p.nameKey) ?? '').trim() : '';
    const same = !p.name || name === '' || name === p.name.trim();
    if (at === p.index && same) { finish(ctx, name || p.name); return; }
    if (late) { finish(ctx, name, at === p.index ? 'that position holds another preset' : 'the preset did not load'); return; }
    /* Not there yet: a module still reading its bank drops the write, so say it again. */
    if (at !== p.index) { ctx.set(t, p.key, String(p.index)); want.sent = true; }
}
