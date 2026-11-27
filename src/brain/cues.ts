/* Cues — what a section sends when it starts, and WHEN.
 *
 * `cueCompile` turns a scene's cues into timed outputs: MIDI for a device goes
 * out `lead_ms` BEFORE the bar line (the device's own latency), anything
 * internal (mute, tempo) lands ON it. The outputs wait in `CueQueue`, drained
 * once per UI tick by `flush` — at most PER_TICK a tick, separate from the
 * engine's own queue. Pure: the clock and the sinks are passed in.
 *
 * The UI tick is ~24 Hz, so a cue lands within one tick (~40 ms) of its time:
 * `lead_ms` is for the device's latency, not for sample accuracy. */

import type { Cue } from './model.js';
import { type Device, deviceAt } from './devices.js';

export const PER_TICK = 10;
const PPQN = 96;

export type CueOut =
    | { at: number; kind: 'midi'; msg: number[] }
    | { at: number; kind: 'mute'; track: number; on: boolean }
    | { at: number; kind: 'tempo'; x100: number; bars: number };

/** USB-MIDI packet (cable 0) for a channel message. */
const packet = (status: number, d1: number, d2: number): number[] =>
    [status >> 4, status, d1, d2];

/** Timed outputs for `cues`; `boundary` = wall-clock ms of the section's first bar line. */
export function cueCompile(cues: Cue[], devices: Device[], boundary: number): CueOut[] {
    const out: CueOut[] = [];
    for (const c of cues) {
        if (c.t === 'mute') { out.push({ at: boundary, kind: 'mute', track: c.dev, on: c.b === 1 }); continue; }
        if (c.t === 'tempo') { out.push({ at: boundary, kind: 'tempo', x100: c.a * 100, bars: c.b }); continue; }
        const d = deviceAt(devices, c.dev);
        const at = boundary - d.leadMs, ch = d.channel - 1;
        if (c.t === 'cc') { out.push({ at, kind: 'midi', msg: packet(0xB0 | ch, c.a, c.b) }); continue; }
        if (!d.acceptsPc) continue;
        if (c.b >= 0) out.push({ at, kind: 'midi', msg: packet(0xB0 | ch, 0, c.b) });
        if (c.c >= 0) out.push({ at, kind: 'midi', msg: packet(0xB0 | ch, 32, c.c) });
        out.push({ at, kind: 'midi', msg: packet(0xC0 | ch, c.a, 0) });
    }
    return out;
}

/** Milliseconds from `tick` to the next bar line at `bpmX100`. */
export function msToBoundary(tick: number, bpmX100: number, ticksPerBar: number): number {
    const left = ticksPerBar - (((tick % ticksPerBar) + ticksPerBar) % ticksPerBar);
    const bpm = bpmX100 > 0 ? bpmX100 / 100 : 120;
    return left * 60000 / (bpm * PPQN);
}

export interface CueQueue { items: CueOut[]; }

export function cueQueueNew(): CueQueue { return { items: [] }; }

/** Add outputs, kept in time order (stable: same-time entries keep their order). */
export function cueEnqueue(q: CueQueue, outs: CueOut[]): void {
    for (const o of outs) {
        let i = q.items.length;
        while (i > 0 && q.items[i - 1].at > o.at) i--;
        q.items.splice(i, 0, o);
    }
}

/** Drop everything not yet sent (a launch was recalled or replaced). */
export function cueCancel(q: CueQueue): void { q.items.length = 0; }

/** Hand every output due at `now` to `sink`, up to `max`. Returns how many went. */
export function cueFlush(q: CueQueue, now: number, sink: (o: CueOut) => void, max = PER_TICK): number {
    let n = 0;
    while (n < max && q.items.length > 0 && q.items[0].at <= now) { sink(q.items.shift()!); n++; }
    return n;
}

/** A tempo ramp started by a cue. */
export interface CueRamp { from: number; to: number; tick0: number; bars: number; }

/** Ramp tempo (BPM x100) at `tick`; `done` once it has arrived. */
export function cueRampAt(r: CueRamp, tick: number, ticksPerBar: number): { x100: number; done: boolean } {
    const p = (tick - r.tick0) / (r.bars * ticksPerBar);
    const c = p < 0 ? 0 : p > 1 ? 1 : p;
    return { x100: Math.round(r.from + (r.to - r.from) * c), done: p >= 1 };
}
