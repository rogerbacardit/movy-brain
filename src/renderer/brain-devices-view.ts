/* Brain's DEVICES page: the selected device's settings on the left two thirds
 * (name, then CH / CLOCK / LEAD ms / PC as a 2x2 of label over value), the
 * list of all devices (up to 16) on the right third, scrolled by the jog with
 * the selected row inverted. Booleans are ON (filled box) / OFF (outlined box),
 * both the same size. */

import type { ListVM } from '../brain/live.js';
import { fontPrint, fontWidth } from '../font/index.js';
import { fontPrintBig, fontWidthBig } from '../font/big.js';
import { drawHeader } from './header.js';
import { drawIconFooter, FOOTER_Y } from './button-icons.js';
import { HEADER_H, LBL_H } from './layout.js';
import { tag } from './brain-tag.js';

const LIST_X = 86, LIST_W = 42, ROW_H = 7, TOP = HEADER_H + 2;
const LEFT_W = 84, CELL_W = 42;
const LBL_Y = [21, 39], VAL_Y = [28, 46], VAL_H = 9;
const BOOL_W = fontWidth('OFF') + 4;

const trunc = (s: string, px: number, wf: (s: string) => number = fontWidth): string => {
    while (s.length > 1 && wf(s) > px) s = s.slice(0, -1);
    return s;
};

function drawCell(label: string, value: string, x: number, row: number, lit: boolean): void {
    const lw = fontWidth(label);
    if (lit) fill_rect(x, LBL_Y[row] - 1, lw + 2, LBL_H - 1, 1);
    fontPrint(x + 1, LBL_Y[row], label, lit ? 0 : 1);
    if (value === 'ON' || value === 'OFF') tag(x, VAL_Y[row], value, value === 'ON', VAL_H, BOOL_W);
    else fontPrint(x + 2, VAL_Y[row] + 2, trunc(value, CELL_W - 4), 1);
}

export function renderDevices(l: ListVM): void {
    drawHeader(l.title, l.right, true);
    fill_rect(LIST_X - 1, HEADER_H, 1, FOOTER_Y - HEADER_H, 1);
    const rows = Math.floor((FOOTER_Y - 1 - TOP) / ROW_H);
    const first = Math.max(0, Math.min(l.sel - (rows >> 1), l.rows.length - rows));
    for (let i = 0; i < rows && first + i < l.rows.length; i++) {
        const y = TOP + i * ROW_H, sel = first + i === l.sel;
        if (sel) fill_rect(LIST_X, y - 1, LIST_W, ROW_H, 1);
        fontPrint(LIST_X + 2, y, trunc(l.rows[first + i], LIST_W - 3), sel ? 0 : 1);
    }
    if (l.cells && l.big) {
        fontPrintBig(1, TOP, trunc(l.big, LEFT_W - 2, fontWidthBig), 1);
        l.cells.forEach((c, i) => drawCell(c.label, c.value, 1 + (i & 1) * CELL_W, i >> 1, ((l.lit ?? 0) >> i & 1) === 1));
    } else fontPrint(2, TOP + 2, 'CLICK = ADD', 1);
    drawIconFooter(l.footer.map((f) => [f, f === 'capture' ? 'RENAME' : 'DEL'] as ['capture' | 'delete', string]));
}
