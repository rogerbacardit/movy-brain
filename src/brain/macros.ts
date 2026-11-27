/* Brain's knob macros — what Live's knobs 1-8 send, per song.
 *
 * A macro is a destination (a devices.json slot + a CC number) and the value
 * it last had. Live turns its value and sends `CC <cc> = <val>` on the
 * device's MIDI channel. External MIDI is the only seam: a Movy track param
 * has no clean one from here (params live in the chain/engine, with their own
 * owners), so macros are CC-only. The values are saved with the song.
 *
 * Pure: normalise, edit, build the USB-MIDI packet. Sending is live.ts. */

import { type Device, deviceAt } from './devices.js';

export const MACROS = 8;
const MAX_DEV = 16;

/** `cc` -1 = knob unassigned (does nothing in Live). */
export interface Macro { dev: number; cc: number; val: number }

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number =>
    typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : dflt;

export const macroNorm = (o: any): Macro =>
    ({ dev: clampInt(o?.dev, 0, MAX_DEV - 1, 0), cc: clampInt(o?.cc, -1, 127, -1), val: clampInt(o?.val, 0, 127, 0) });

/** Always MACROS long. */
export function macrosNorm(a: unknown): Macro[] {
    return Array.from({ length: MACROS }, (_, i) => macroNorm(Array.isArray(a) ? a[i] : null));
}

/** USB-MIDI packet (cable 0) of the macro's CC. */
export function macroMsg(m: Macro, devices: Device[]): number[] {
    const st = 0xB0 | (deviceAt(devices, m.dev).channel - 1);
    return [st >> 4, st, m.cc, m.val];
}

/** "PRO-800 CC74=90" for the Live screen. */
export function macroText(m: Macro, devices: Device[]): string {
    return deviceAt(devices, m.dev).name + ' CC' + m.cc + '=' + m.val;
}

/** Cells of the macro page (and of Live's own readout): device above CC. */
export function macroCells(ms: Macro[], devices: Device[]): { label: string; value: string }[] {
    return ms.map((m, i) => ({ label: m.cc < 0 ? 'K' + (i + 1) : deviceAt(devices, m.dev).name,
        value: m.cc < 0 ? '--' : 'CC' + m.cc }));
}
