/* Brain's DEVICES page — devices.json edited on the Move instead of by hand.
 *
 * A list of the devices (jog = cursor, [ADD] row = new one, Delete = remove,
 * Capture = rename) and under it one row of cells, knob N = cell N:
 *   1 CH (MIDI channel)  2 CLK (clock_out)  3 LEAD (lead_ms)  4 PC (accepts_pc)
 * Edits mutate the array in place; live.ts saves it (debounced) and applies
 * the clock choice. Pure otherwise. */

import { type Device, MAX_LEAD_MS } from './devices.js';
import { type KnobAcc, type Cell, knobSteps } from './knobs.js';

export const MAX_DEVS = 16;
const LEAD_STEP = 5;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Rows of the list: the devices, then [ADD] while there is room. */
export const devRows = (d: Device[]): number => d.length + (d.length < MAX_DEVS ? 1 : 0);

export function devJog(cur: number, d: Device[], delta: number): number {
    return clamp(cur + delta, 0, devRows(d) - 1);
}

/** Click on [ADD]: a new device on the next free channel. Returns the cursor. */
export function devAdd(d: Device[], cur: number): number {
    if (cur < d.length || d.length >= MAX_DEVS) return Math.min(cur, Math.max(0, d.length - 1));
    let n = d.length + 1;
    const used = new Set(d.map((x) => x.name));
    while (used.has('DEV ' + n)) n++;
    d.push({ name: 'DEV ' + n, channel: Math.min(16, d.length + 1), clockOut: false, leadMs: 0, acceptsPc: true });
    return d.length - 1;
}

/** Delete device `cur`. Returns the cursor to use. */
export function devRemove(d: Device[], cur: number): number {
    if (cur < 0 || cur >= d.length) return cur;
    d.splice(cur, 1);
    return clamp(cur, 0, devRows(d) - 1);
}

/** Knob `k` (0-3) of device `cur`. True when something changed. */
export function devKnob(a: KnobAcc, d: Device[], cur: number, k: number, delta: number, now: number): boolean {
    const dev = d[cur];
    if (!dev || k < 0 || k > 3) return false;
    const n = knobSteps(a, delta, now, k === 2 ? 1 : 4, k === 2 ? 5 : 0);
    if (!n) return false;
    if (k === 0) dev.channel = clamp(dev.channel + n, 1, 16);
    else if (k === 1) dev.clockOut = n > 0;
    else if (k === 2) dev.leadMs = clamp(dev.leadMs + n * LEAD_STEP, 0, MAX_LEAD_MS);
    else dev.acceptsPc = n > 0;
    return true;
}

export function devCells(dev: Device): Cell[] {
    return [{ label: 'CH', value: String(dev.channel) }, { label: 'CLOCK', value: dev.clockOut ? 'ON' : 'OFF' },
        { label: 'LEAD ms', value: String(dev.leadMs) }, { label: 'PC', value: dev.acceptsPc ? 'ON' : 'OFF' }];
}

export function devText(dev: Device): string {
    return dev.name + ' CH' + dev.channel + (dev.clockOut ? ' CLK' : '');
}
