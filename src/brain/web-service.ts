/* Brain web manager — the UI-tick side (plans/2026-11-29-brain-web-manager.md).
 *
 * The host's HTTP thread only drops ops in a mailbox and serves the last
 * snapshot; THIS runs on the UI thread, so the UI stays the ONLY writer of
 * ui-state.json / setlists.json (no second writer, no torn files). The host
 * calls onWebTick at ~20 Hz and only while the server is running, so with the
 * web off nothing here costs anything.
 *
 * Per tick: (a) up to OPS_PER_TICK ops are popped and applied through the pure
 * web-api.ts; (b) the ones that touch the Set in play go through the ctx's
 * live hand-off (live.ts changed(): the scheduler re-reads the song at the next
 * bar, so the audio never stops) and are refused while the knob editor has that
 * song; (c) the snapshot is published only if it differs from the last one. */

import { type BrainSet, brainParse, brainSerialize, emptyBrain } from './model.js';
import { CLIP_OPS, clipOp } from './web-clip.js';
import { KIT_OPS, type KitsCtx, kitOp, kitsReset, kitsSnap, kitsTick } from './web-kits.js';
import { PAD_OPS, type PadCtx, padOp, padReset, padSnap, padTick } from './web-pad.js';
import { GEN_OPS, type GenCtx, genOp, genReset, genSnap, genTick } from './web-gen.js';
import { MAKE_OPS, type MakeCtx, makeOp, makeReset, makeSnap, makeTick, mixSnap } from './web-make.js';
import { type SetlistStore, slSerialize } from './setlists.js';
import { type FileIo, safeRead, safeWrite } from './safe-file.js';
import { type WebOp, type WebState, applyOp, snapshot, webStateNew } from './web-api.js';

export const OPS_PER_TICK = 4;       // a burst from a browser must not stall a 2 ms tick
const LOADS_PER_TICK = 3;            // other Sets' files are read a few per tick, not all at once
const LAST_OPS = 8;
export const EDITING = 'editing on the Move';

/** Everything the service needs from the app; live.ts builds the real one, tests a fake. */
export interface WebCtx {
    popOp(): string | null;
    publish(json: string, rev: number): boolean;
    io: FileIo & { ensureDir(path: string): boolean };
    openId(): string;                         // uuid of the Set that is open (and playing)
    setIds(): string[];                       // every Set of the library
    uiStatePath(id: string): string;
    openBrain(): BrainSet;                    // the live Brain of the open Set
    applyOpen(b: BrainSet): void;             // adopt it like live.ts changed() (no audio cut)
    editing(song: number): boolean;           // the knob editor has song (-1 = the song list)
    playing(): boolean;
    nowPlaying?(): { list: string; pos: number } | null;   // liveset entry playing now (the page's ▶)
    clipExists?(track: number, slot: number): boolean;     // open Set's session: slot holds a clip
    seq?(cmd: string): void;                               // engine command (clip ops)
    kits?: KitsCtx;                                        // DR32 kits into T1 (the /kits page)
    pad?: PadCtx;                                          // DR32's pad parameters (the /kits panel)
    gen?: GenCtx;                                          // RithmGen's controls (the /kits panel)
    make?: MakeCtx;                                        // sounds + notes from outside (the Movy MCP)
    setlists(): SetlistStore;
    setSetlists(s: SetlistStore): boolean;    // false = could not be saved
}

interface OpLog { id?: string | number; op: string; ok: boolean; error?: string }

/* Module state: one web session. Reset by webServiceReset (tests, Set changes need none). */
let v = 1, rev = 0, lastJson = '', opSeq = 0, rr = 0;
let lastOps: OpLog[] = [];
let others = new Map<string, { raw: string; brain: BrainSet }>();

export function webServiceReset(): void { v = 1; rev = 0; lastJson = ''; opSeq = 0; rr = 0; lastOps = []; others = new Map(); kitsReset(); padReset(); genReset(); makeReset(); }

const json = (b: BrainSet): string => JSON.stringify(brainSerialize(b));

/** The Brain stored in a Set's ui-state.json (empty when none yet). null = file unreadable. */
function readBrain(ctx: WebCtx, id: string): { raw: string; brain: BrainSet } | null {
    const raw = safeRead(ctx.uiStatePath(id), ctx.io);
    if (raw === null) return { raw: '', brain: emptyBrain() };
    try { return { raw, brain: brainParse(JSON.parse(raw).brain) }; } catch { return null; }
}

/** Closed Sets' Brains: loaded lazily a few per tick, then one re-read per tick (round robin) so hand edits show. */
function refreshOthers(ctx: WebCtx): void {
    const ids = ctx.setIds().filter((id) => id !== ctx.openId());
    for (const id of [...others.keys()]) if (!ids.includes(id)) others.delete(id);
    let loads = 0;
    for (const id of ids) {
        if (others.has(id) || loads >= LOADS_PER_TICK) continue;
        loads++;
        const r = readBrain(ctx, id);
        if (r) others.set(id, r);
    }
    if (loads === 0 && ids.length > 0) {
        const id = ids[rr++ % ids.length];
        const r = readBrain(ctx, id);
        if (r && r.raw !== others.get(id)?.raw) others.set(id, r);
    }
}

function buildState(ctx: WebCtx): WebState {
    const brains: { [id: string]: BrainSet } = {};
    others.forEach((o, id) => { brains[id] = o.brain; });
    brains[ctx.openId()] = ctx.openBrain();
    return webStateNew(brains, ctx.setlists(), v);
}

/** Writes a closed Set's Brain into its ui-state.json, keeping every other field. */
function writeClosed(ctx: WebCtx, id: string, b: BrainSet): boolean {
    const path = ctx.uiStatePath(id);
    const raw = safeRead(path, ctx.io);
    let o: any = {};
    if (raw !== null) { try { o = JSON.parse(raw); } catch { return false; } }   // never overwrite what we cannot read
    if (!o || typeof o !== 'object') return false;
    o.brain = brainSerialize(b);
    const dir = path.slice(0, path.lastIndexOf('/'));
    ctx.io.ensureDir(dir);
    const out = JSON.stringify(o);
    if (!safeWrite(path, out, ctx.io)) return false;
    others.set(id, { raw: out, brain: b });
    return true;
}

/** Which song of Set `op.set` an op touches: -1 = the song list itself (a delete renumbers it). */
const touched = (op: any): number => (op.op === 'songDel' ? -1 : typeof op.song === 'number' ? op.song : 0);
/** Set-level ops that no knob-editor screen of the Move holds open. */
const SET_LEVEL = ['setSceneName', 'setSetColor'];

/** Apply one op; returns an error text or null. */
function handle(ctx: WebCtx, op: any): string | null {
    if (!op || typeof op !== 'object' || typeof op.op !== 'string') return 'bad op';
    if (CLIP_OPS.includes(op.op)) return ctx.seq && ctx.clipExists ? clipOp({ ...ctx, seq: ctx.seq, clipExists: ctx.clipExists }, op) : 'unknown op';
    if (KIT_OPS.includes(op.op)) return ctx.kits ? kitOp(ctx.kits, op) : 'unknown op';
    if (PAD_OPS.includes(op.op)) return ctx.pad ? padOp(ctx.pad, op) : 'unknown op';
    if (GEN_OPS.includes(op.op)) return ctx.gen ? genOp(ctx.gen, op) : 'unknown op';
    if (MAKE_OPS.includes(op.op)) return ctx.make ? makeOp(ctx.make, op) : 'unknown op';
    const setId = typeof op.set === 'string' ? op.set : '';
    const isOpen = setId !== '' && setId === ctx.openId();
    if (setId && !isOpen) {                    // a closed Set: re-read it so a stale cache never overwrites a hand edit
        const r = readBrain(ctx, setId);
        if (!r) return 'set file unreadable';
        others.set(setId, r);
    }
    if (isOpen) {
        if (!SET_LEVEL.includes(op.op) && ctx.editing(touched(op))) return EDITING;
        if (op.op === 'songDel' && ctx.playing()) return 'stop before deleting a song';
    }
    const before = buildState(ctx);
    const r = applyOp(before, op as WebOp);
    if (!r.ok) return r.error ?? 'rejected';
    for (const id of Object.keys(r.state.brains)) {
        const b = r.state.brains[id];
        if (id in before.brains && json(b) === json(before.brains[id])) continue;
        if (id === ctx.openId()) ctx.applyOpen(b);
        else if (!writeClosed(ctx, id, b)) return 'could not save the Set';
    }
    if (slSerialize(r.state.setlists) !== slSerialize(before.setlists) && !ctx.setSetlists(r.state.setlists)) return 'could not save setlists';
    v = r.state.v;
    return null;
}

function popOps(ctx: WebCtx): void {
    for (let i = 0; i < OPS_PER_TICK; i++) {
        const raw = ctx.popOp();
        if (raw === null) return;
        let op: any = null, err: string | null;
        try { op = JSON.parse(raw); err = handle(ctx, op); } catch { err = op ? 'op failed' : 'bad json'; }
        const id = op && (typeof op.id === 'string' || typeof op.id === 'number') ? op.id : undefined;
        const e: OpLog = { op: op && typeof op.op === 'string' ? op.op : '?', ok: err === null };
        if (id !== undefined) e.id = id;
        if (err !== null) e.error = err;
        lastOps.push(e);
        opSeq++;
    }
    if (lastOps.length > LAST_OPS) lastOps = lastOps.slice(-LAST_OPS);
}

/** Once per web tick. */
export function webServiceTick(ctx: WebCtx): void {
    refreshOthers(ctx);
    popOps(ctx);
    if (ctx.kits) kitsTick(ctx.kits);
    if (ctx.pad) padTick(ctx.pad);
    if (ctx.gen) genTick(ctx.gen);
    if (ctx.make) makeTick(ctx.make);
    const snap = snapshot(buildState(ctx));
    const kits = kitsSnap();
    if (kits) snap.kits = kits;
    const pad = padSnap();
    if (pad !== undefined) snap.pad = pad;
    const gen = genSnap();
    if (gen !== undefined) snap.gen = gen;
    const make = makeSnap();
    if (make) snap.make = make;
    if (ctx.make) snap.mix = mixSnap(ctx.make);
    snap.lastOps = lastOps;
    const np = ctx.nowPlaying?.();
    if (np) snap.playing = np;
    snap.open = ctx.openId();                   // the Set that is open on the Move: its clips can be edited
    snap.opSeq = opSeq;                         // lets the page tell a new result from an old one
    const out = JSON.stringify(snap);
    if (out === lastJson) return;
    lastJson = out;                             // even if too big to publish: do not retry it every tick
    ctx.publish(out, ++rev);
}
