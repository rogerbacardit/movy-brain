/* The FAVORITOS list: favourite kits, first by module, then the kits of one
 * module. Pure — the page (midi/favs-page.ts) builds the rows, this draws them.
 * Same row metrics as the BACKUPS list. */

import { fontPrint, fontWidth, FONT_HEIGHT } from '../font/index.js';
import { drawHeader } from './header.js';
import { W, HEADER_H, TOAST_Y } from './layout.js';

const ROW_H = FONT_HEIGHT + 2;
const LIST_TOP = HEADER_H + 2;
export const FAVS_ROWS = Math.floor((TOAST_Y - 1 - LIST_TOP) / ROW_H);

export interface FavsVM {
    title: string;
    right: string | null;
    rows: string[];
    selected: number;
}

function fit(text: string, w: number): string {
    let out = text;
    while (out.length > 0 && fontWidth(out) > w) out = out.slice(0, -1);
    return out;
}

function centre(y: number, text: string): void {
    fontPrint(Math.floor((W - fontWidth(text)) / 2), y, text, 1);
}

export function renderFavsView(vm: FavsVM): void {
    clear_screen();
    drawHeader(vm.title, vm.right, true);
    if (vm.rows.length === 0) {
        centre(22, 'SIN FAVORITOS');
        centre(34, 'MUTE + CLICK JOG');
        centre(42, 'EN UN PRESET');
        return;
    }
    const first = Math.max(0, Math.min(vm.selected - Math.floor(FAVS_ROWS / 2), vm.rows.length - FAVS_ROWS));
    for (let i = 0; i < FAVS_ROWS && first + i < vm.rows.length; i++) {
        const y = LIST_TOP + i * ROW_H;
        const sel = first + i === vm.selected;
        if (sel) fill_rect(0, y - 1, W, ROW_H, 1);
        fontPrint(2, y, fit(vm.rows[first + i], W - 4), sel ? 0 : 1);
    }
}
