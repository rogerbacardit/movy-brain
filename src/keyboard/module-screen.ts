/* A module's own 128x64 1-bit picture (keyboard/module-feedback.ts `screen_param`).
 *
 *   "<seq>|<hex>"   hex = 2048 digits = 1024 bytes, row-major, 16 bytes a row,
 *                   MSB = leftmost pixel, 1 = lit.   "" = nothing to draw.
 *
 * The module bumps seq for every new picture; movy parses the hex only when the
 * seq changes. Pure: no platform globals. */

export const SCREEN_W = 128;
export const SCREEN_H = 64;
export const SCREEN_ROW_BYTES = SCREEN_W / 8;
export const SCREEN_BYTES = SCREEN_ROW_BYTES * SCREEN_H;

export interface ScreenState {
    seq: number;
    bits: Uint8Array;     // SCREEN_BYTES
}

function nibble(c: number): number {
    if (c >= 48 && c <= 57) return c - 48;
    if (c >= 97 && c <= 102) return c - 87;
    if (c >= 65 && c <= 70) return c - 55;
    return -1;
}

/** "<seq>|<hex>" -> state. `prev` with the same seq is returned as is (no
 *  re-parse). Null for "" and for anything malformed (never half a picture). */
export function parseScreen(raw: string | null | undefined, prev?: ScreenState | null): ScreenState | null {
    if (!raw) return null;
    const bar = raw.indexOf('|');
    if (bar < 1) return null;
    const seq = parseInt(raw.slice(0, bar), 10);
    if (!(seq >= 0)) return null;
    if (prev && prev.seq === seq) return prev;
    if (raw.length - bar - 1 !== SCREEN_BYTES * 2) return null;
    const bits = new Uint8Array(SCREEN_BYTES);
    for (let i = 0, p = bar + 1; i < SCREEN_BYTES; i++, p += 2) {
        const hi = nibble(raw.charCodeAt(p)), lo = nibble(raw.charCodeAt(p + 1));
        if (hi < 0 || lo < 0) return null;
        bits[i] = (hi << 4) | lo;
    }
    return { seq, bits };
}

/** Horizontal runs of lit pixels, row by row, with identical runs of
 *  consecutive rows merged into one rectangle. Calls rect(x, y, w, h) for each.
 *  Returns the number of rectangles. Worst case (a checkerboard) is one per
 *  pixel run; a line-art frame is a few hundred. */
export function screenRects(bits: Uint8Array, rect: (x: number, y: number, w: number, h: number) => void): number {
    let n = 0;
    /* open[x] = [start row, width] of a rectangle whose run began at column x */
    let prevX: number[] = [], prevW: number[] = [], prevY: number[] = [];
    for (let y = 0; y < SCREEN_H; y++) {
        const curX: number[] = [], curW: number[] = [], curY: number[] = [];
        const row = y * SCREEN_ROW_BYTES;
        let x = 0;
        while (x < SCREEN_W) {
            if (!((bits[row + (x >> 3)] >> (7 - (x & 7))) & 1)) {
                /* skip a whole dark byte quickly */
                x = (x & 7) === 0 && bits[row + (x >> 3)] === 0 ? x + 8 : x + 1;
                continue;
            }
            const x0 = x;
            while (x < SCREEN_W && ((bits[row + (x >> 3)] >> (7 - (x & 7))) & 1)) x++;
            const w = x - x0;
            let y0 = y;
            for (let k = 0; k < prevX.length; k++) {
                if (prevX[k] === x0 && prevW[k] === w) { y0 = prevY[k]; prevX[k] = -1; break; }
            }
            curX.push(x0); curW.push(w); curY.push(y0);
        }
        /* rectangles that did not continue into this row are finished */
        for (let k = 0; k < prevX.length; k++) {
            if (prevX[k] >= 0) { rect(prevX[k], prevY[k], prevW[k], y - prevY[k]); n++; }
        }
        prevX = curX; prevW = curW; prevY = curY;
    }
    for (let k = 0; k < prevX.length; k++) { rect(prevX[k], prevY[k], prevW[k], SCREEN_H - prevY[k]); n++; }
    return n;
}
