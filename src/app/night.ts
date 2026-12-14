/* Night mode: Shift + the master volume knob steps the LED brightness through
 * 7 levels (0 = normal ... 6 = darkest, backgrounds off). The level is saved in
 * NIGHT_FILE so it survives a reopen. Every LED write funnels through
 * nightLED / nightButtonLED (the only callers of the host's setLED /
 * setButtonLED); tick.ts repaints once when the level changes (nightTakeChanged).
 * Ported from the binary post-patch night-mode.patch (Dec 5) into source. */
import { platform } from '../platform/index.js';

const NIGHT_FILE = '/data/UserData/schwung/movy-night.txt';
export const NIGHT_MAX = 6;
/* Buttons that take a palette colour (the rest are white-intensity buttons). */
const NIGHT_PALETTE_CCS = [40, 41, 42, 43, 71, 72, 73, 74, 75, 76, 77, 78, 85, 86, 118];
const NIGHT_WHITE = [1, 0.7, 0.5, 0.35, 0.2, 0.1, 0.04];
const NIGHT_DIM = [0, 65, 67, 69, 71, 73, 75, 77, 79, 81, 83, 85, 87, 89, 91, 93, 95, 97, 99, 101, 103, 105, 107, 109, 111, 113, 115, 65, 73, 79, 77, 87, 85, 103, 109, 111, 77, 73, 77, 77, 77, 77, 77, 91, 91, 91, 91, 95, 95, 95, 111, 111, 111, 91, 91, 91, 91, 111, 111, 111, 111, 77, 77, 111, 111, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 123, 119, 123, 123, 123, 123, 124, 101, 85, 67];
const NIGHT_DARK = [0, 66, 68, 70, 72, 74, 76, 78, 80, 82, 84, 86, 88, 90, 92, 94, 96, 98, 100, 102, 104, 106, 108, 110, 112, 114, 116, 66, 74, 80, 78, 88, 86, 104, 110, 112, 78, 74, 78, 78, 78, 78, 78, 92, 92, 92, 92, 96, 96, 96, 112, 112, 112, 92, 92, 92, 92, 112, 112, 112, 112, 78, 78, 112, 112, 66, 66, 68, 68, 70, 70, 72, 72, 74, 74, 76, 76, 78, 78, 80, 80, 82, 82, 84, 84, 86, 86, 88, 88, 90, 90, 92, 92, 94, 94, 96, 96, 98, 98, 100, 100, 102, 102, 104, 104, 106, 106, 108, 108, 110, 110, 112, 112, 114, 114, 116, 116, 117, 119, 124, 119, 119, 119, 119, 124, 102, 86, 68];

let level = 0;
let loaded = false;
let acc = 0;
let changed = false;

function load(): void {
    if (loaded) return;
    loaded = true;
    const raw = platform.readFile(NIGHT_FILE);
    const n = raw === null ? 0 : parseInt(raw, 10);
    level = n >= 0 && n <= NIGHT_MAX ? n : 0;
}

export function nightLevel(): number { load(); return level; }

export function nightColor(c: number, alt: number): number {
    load();
    if (level === 0 || c <= 0 || c > 127) return c;
    const bg = c >= 65 && c <= 116;
    switch (level) {
        case 1: return alt ? NIGHT_DIM[c] : c;
        case 2: return NIGHT_DIM[c];
        case 3: return alt ? NIGHT_DARK[c] : NIGHT_DIM[c];
        case 6: return bg ? 0 : NIGHT_DARK[c];
        default: return NIGHT_DARK[c];
    }
}

/** Checkerboard parity of a pad note, so the dim levels keep a visible grid. */
export function nightAlt(note: number): number {
    const k = note >= 68 ? note - 68 : note - 16;
    return ((k & 7) + (k >> 3)) & 1;
}

export function nightWhite(v: number): number {
    load();
    if (level === 0 || v <= 0) return v;
    return Math.max(1, Math.round(v * NIGHT_WHITE[level]));
}

/** setLED through night mode. */
export function nightLED(note: number, color: number, force: boolean): void {
    setLED(note, nightColor(color, nightAlt(note)), force);
}

/** setButtonLED through night mode. */
export function nightButtonLED(cc: number, color: number, force: boolean): void {
    setButtonLED(cc, NIGHT_PALETTE_CCS.indexOf(cc) >= 0 ? nightColor(color, 1) : nightWhite(color), force);
}

/** Shift + master knob detents: 5 detents = one level. */
export function nightTurn(delta: number): void {
    load();
    acc += delta;
    if (Math.abs(acc) < 5) return;
    const dir = acc > 0 ? 1 : -1;
    acc = 0;
    const n = Math.max(0, Math.min(NIGHT_MAX, level + dir));
    if (n === level) return;
    level = n;
    platform.writeFile(NIGHT_FILE, String(level));
    changed = true;
}

/** True once after the level changed: the caller repaints every LED. */
export function nightTakeChanged(): boolean {
    const c = changed;
    changed = false;
    return c;
}

export function nightToast(): string {
    return 'Brillo LED ' + (NIGHT_MAX + 1 - level) + '/' + (NIGHT_MAX + 1);
}
