/* Web ops on the clips of the OPEN Set (plans/web-manager/api-v2.md): delete, copy
 * and move a clip between slots of one track. They reuse the engine's own session
 * verbs (`clipdelat`, `clipcopy` + `clippaste`), so there is no new Rust: the engine
 * owns seq-state.json and writes it as for any edit made on the Move. A closed Set
 * has no live engine behind it, so it is refused. Pure: the engine is a ctx. */

export const CLIP_OPS = ['clipDel', 'clipCopy', 'clipMove'];

export interface ClipCtx {
    openId(): string;
    playing(): boolean;
    clipExists(track: number, slot: number): boolean;
    seq(cmd: string): void;
}

const int = (v: unknown, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < hi;

/** Run one clip op; an error text or null. Nothing is sent unless the whole op is valid. */
export function clipOp(ctx: ClipCtx, op: any): string | null {
    if (typeof op.set !== 'string' || op.set === '') return 'bad op';
    if (op.set !== ctx.openId()) return 'open this Set on the Move to edit its clips';
    if (!int(op.track, 16)) return 'track out of range';
    const t = op.track as number;
    if (op.op === 'clipDel') {
        if (!int(op.slot, 8)) return 'slot out of range';
        if (ctx.playing()) return 'stop before editing clips';
        if (!ctx.clipExists(t, op.slot)) return 'no clip there';
        ctx.seq('clipdelat ' + t + ' ' + op.slot);
        return null;
    }
    if (!int(op.from, 8) || !int(op.to, 8)) return 'slot out of range';
    if (op.from === op.to) return 'same slot';
    if (!ctx.clipExists(t, op.from)) return 'no clip there';
    if (ctx.clipExists(t, op.to) && op.replace !== true) return 'slot occupied';
    const move = op.op === 'clipMove';
    if (move && ctx.playing()) return 'stop before editing clips';
    ctx.seq('clipcopy ' + t + ' ' + op.from);
    ctx.seq('clippaste ' + t + ' ' + op.to);
    if (move) ctx.seq('clipdelat ' + t + ' ' + op.from);
    return null;
}
