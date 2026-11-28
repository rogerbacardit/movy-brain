/* Brain's knob feel and the cells of the settings / cue pages.
 *
 * Both pages are Movy-param-page shaped: knob N edits cell N. A knob CC
 * arrives as a few accumulated detents, so each knob banks them (`KnobAcc`)
 * and only moves its value once `per` detents have piled up -- an enum like
 * END (3 options) takes several detents per step, a BPM takes one. Fast turns
 * on a wide range accelerate (same gap thresholds as Schwung's list knob);
 * a short range never does. The clock is injected, so it is all testable. */

import {
    type BrainSet, type BrainSong, type Cue, type CueKind, BPM_MAX, BPM_MIN, CUE_KINDS, KEYS,
    MAX_BARS, MAX_TRANSITION_BARS, SCENES, cueDefault, cueNorm,
} from './model.js';
import { type Device, deviceAt } from './devices.js';

export interface KnobAcc { acc: number; last: number; rate: number; dir: number }
export const knobsNew = (): KnobAcc[] => Array.from({ length: 8 }, () => ({ acc: 0, last: 0, rate: Infinity, dir: 0 }));

const FAST_MS = 8, BRISK_MS = 14;

/** Whole steps a turn of `delta` detents earns this knob: `per` detents each. */
export function knobSteps(a: KnobAcc, delta: number, now: number, per: number, accel = 0): number {
    if (!delta) return 0;
    if (a.acc !== 0 && Math.sign(a.acc) !== Math.sign(delta)) a.acc = 0;
    const gap = a.last > 0 && now > 0 ? (now - a.last) / Math.abs(delta) : Infinity;
    a.last = now;
    a.rate = isFinite(a.rate) && isFinite(gap) ? a.rate * 0.5 + gap * 0.5 : gap;
    a.acc += delta;
    const n = Math.trunc(a.acc / per);
    if (n === 0) return 0;
    a.acc -= n * per;
    const dir = Math.sign(n);
    let mult = 1;
    if (accel > 1 && dir === a.dir) mult = a.rate <= FAST_MS ? accel : a.rate <= BRISK_MS ? Math.max(1, accel >> 1) : 1;
    a.dir = dir;
    return n * mult;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const wrap = (v: number, n: number): number => ((v % n) + n) % n;
const END_MODES = ['stop', 'next', 'transition'] as const;

/** Detents per step, and fast-turn multiplier, of settings knobs 1-7. */
const SONG_FEEL: [number, number][] = [[0, 0], [2, 4], [6, 1], [2, 4], [4, 1], [1, 5], [4, 1], [4, 1]];

/** Physical knob -> setting: KEY first, BPM last (the user's layout), the rest in order.
 *  Settings: 0 STEPS, 1 BARS, 2 END, 3 RAMP BARS, 4 BRIDGE, 5 BPM, 6 KEY, 7 INTRO. */
export const SONG_LAYOUT: readonly number[] = [6, 0, 1, 2, 3, 4, 7, 5];

/** Physical knob `pk` (0-7) of the settings page. STEPS is opened with a click. */
export function songKnob(a: KnobAcc, b: BrainSet, s: BrainSong, pk: number, delta: number, now: number, shift: boolean): boolean {
    const k = SONG_LAYOUT[pk] ?? 0;
    if (k < 1 || k > 7) return false;
    const [per, accel] = SONG_FEEL[k];
    const fine = k === 5 && shift;
    const n = knobSteps(a, delta, now, per, fine ? 0 : accel);
    if (!n) return false;
    switch (k) {
        case 1: s.bars = clamp(s.bars + n, 1, MAX_BARS); break;
        case 2: s.end = END_MODES[wrap(END_MODES.indexOf(s.end) + n, 3)]; break;
        case 3: s.transitionBars = clamp(s.transitionBars + n, 1, MAX_TRANSITION_BARS); break;
        case 4: s.bridge = clamp(s.bridge + n, -1, SCENES - 1); break;
        case 5: {
            /* 0 = leave the Set's tempo alone; up from it lands on the floor. */
            const st = fine ? 0.1 : 1;
            let v = s.bpm === 0 ? (n > 0 ? BPM_MIN + (n - 1) * st : 0) : s.bpm + n * st;
            v = Math.round(v * 10) / 10;
            s.bpm = v < BPM_MIN ? 0 : Math.min(BPM_MAX, v);
            break;
        }
        case 6: s.key = KEYS[wrap(KEYS.indexOf(s.key) + n, KEYS.length)]; break;
        case 7: b.intro = clamp(b.intro + n, -1, SCENES - 1); break;
    }
    return true;
}

/** Fill page, knob 1: the fill scene (-1 = none). */
export function fillKnob(a: KnobAcc, s: BrainSong, delta: number, now: number): boolean {
    const n = knobSteps(a, delta, now, 3, 0);
    if (!n) return false;
    const v = clamp(s.fill + n, -1, SCENES - 1);
    if (v === s.fill) return false;
    s.fill = v;
    return true;
}

export interface Cell { label: string; value: string }
const sceneName = (n: number): string => (n < 0 ? 'OFF' : String(n + 1));

/** The eight cells of the settings page (cell 0 = the order, opened with a click). */
export function songCells(b: BrainSet, s: BrainSong): Cell[] {
    const cells: Cell[] = [
        { label: 'STEPS', value: String(s.order.length) }, { label: 'BARS', value: String(s.bars) },
        { label: 'END', value: s.end === 'transition' ? 'RAMP' : s.end.toUpperCase() },
        { label: 'RAMP BARS', value: String(s.transitionBars) },
        { label: 'BRIDGE', value: s.bridge < 0 ? 'LAST' : sceneName(s.bridge) },
        { label: 'BPM', value: s.bpm > 0 ? String(s.bpm) : 'SET' }, { label: 'KEY', value: s.key || '--' },
        { label: 'INTRO', value: sceneName(b.intro) },
    ];
    return SONG_LAYOUT.map((k) => cells[k]);
}

/** The fill page: one cell. */
export const fillCells = (s: BrainSong): Cell[] => [{ label: 'FILL', value: sceneName(s.fill) }];

/** Which Cue field each of knobs 2.. edits, per kind. */
export const CUE_FIELDS: Record<CueKind, ('dev' | 'a' | 'b' | 'c')[]> = {
    pc: ['dev', 'a', 'b', 'c'], cc: ['dev', 'a', 'b'], mute: ['dev', 'b'], tempo: ['a', 'b'],
};

/** Knob `k` (0 = type, 1.. = fields) of a cue; returns the edited cue. */
export function cueKnob(a: KnobAcc, c: Cue, k: number, delta: number, now: number): Cue | null {
    const key = k === 0 ? 'type' : CUE_FIELDS[c.t][k - 1];
    if (!key) return null;
    const discrete = key === 'type' || key === 'dev' || (c.t === 'mute' && key === 'b');
    const n = knobSteps(a, delta, now, key === 'type' ? 6 : discrete ? 4 : 1, discrete ? 0 : 6);
    if (!n) return null;
    if (key === 'type') return cueNorm({ ...cueDefault(CUE_KINDS[wrap(CUE_KINDS.indexOf(c.t) + n, CUE_KINDS.length)]), dev: c.dev });
    if (c.t === 'mute' && key === 'b') return cueNorm({ ...c, b: n > 0 ? 1 : 0 });
    return cueNorm({ ...c, [key]: c[key] + n });
}

/** The cells of a cue: TYPE then its fields. */
export function cueCells(c: Cue, devices: Device[]): Cell[] {
    const names: Record<CueKind, string[]> = {
        pc: ['DEV', 'PRG', 'BANK', 'LSB'], cc: ['DEV', 'CC', 'VAL'], mute: ['TRK', 'ON'], tempo: ['BPM', 'RAMP'],
    };
    const v = (key: 'dev' | 'a' | 'b' | 'c'): string => {
        if (c.t === 'mute') return key === 'dev' ? 'T' + (c.dev + 1) : c.b ? 'MUTE' : 'OFF';
        if (key === 'dev') return deviceAt(devices, c.dev).name;
        if ((key === 'b' || key === 'c') && c.t === 'pc') return c[key] < 0 ? '--' : String(c[key]);
        return String(c[key]);
    };
    return [{ label: 'TYPE', value: c.t.toUpperCase() },
        ...CUE_FIELDS[c.t].map((key, i) => ({ label: names[c.t][i], value: v(key) }))];
}
