/* Brain macros' knob feel (macros.ts has the data). Kept apart from it so the
 * data model does not import the knob code, which imports the data model. */

import { type KnobAcc, knobSteps } from './knobs.js';
import { type Macro, macroNorm } from './macros.js';

/** Live: knob turned. Returns the macro with its new value, or null (unassigned / no change). */
export function macroTurn(a: KnobAcc, m: Macro, delta: number, now: number): Macro | null {
    const n = knobSteps(a, delta, now, 1, 4);
    if (!n || m.cc < 0) return null;
    const val = Math.max(0, Math.min(127, m.val + n));
    return val === m.val ? null : { ...m, val };
}

/** Macro page: knob turned assigns the CC (Shift: the device slot). */
export function macroAssign(a: KnobAcc, m: Macro, delta: number, now: number, shift: boolean): Macro | null {
    const n = shift ? knobSteps(a, delta, now, 4, 0) : knobSteps(a, delta, now, 1, 6);
    if (!n) return null;
    return shift ? macroNorm({ ...m, dev: m.dev + n }) : macroNorm({ ...m, cc: m.cc + n });
}
