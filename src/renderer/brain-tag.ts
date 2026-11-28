/* Boxes shared by Brain's screens: `tag` = text on a box, `outline` = its frame. */

import { fontPrint, fontWidth, FONT_HEIGHT } from '../font/index.js';

/** Text in a box; returns the x after it. on = inverted (filled), off = outlined.
 *  h = font + 4: 1px border, 1px air above and below the text. `minW` pads the
 *  box so two states of one value (ON / OFF) are the same size. */
export function tag(x: number, y: number, text: string, on: boolean, h = FONT_HEIGHT + 4, minW = 0): number {
    const w = Math.max(fontWidth(text) + 4, minW);
    if (on) fill_rect(x, y, w, h, 1);
    else outline(x, y, w, h);
    fontPrint(x + ((w - fontWidth(text)) >> 1), y + ((h - FONT_HEIGHT) >> 1), text, on ? 0 : 1);
    return x + w;
}

export function outline(x: number, y: number, w: number, h: number): void {
    fill_rect(x, y, w, 1, 1); fill_rect(x, y + h - 1, w, 1, 1);
    fill_rect(x, y, 1, h, 1); fill_rect(x + w - 1, y, 1, h, 1);
}
