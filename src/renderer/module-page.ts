/* A module's knob page on the main screen (keyboard/module-page.ts): 2 rows x 4
 * cells, a dial or a boxed word each, the label under it, a title bar left and
 * right. Drawn with Schwung's OWN widget functions (the pinned
 * render_page_movy.mjs, through schwung-lib) at the knob grid's own geometry, so
 * it is the same picture as a real parameter page. */

import { schwungLib } from './schwung-lib.js';
import { movyCtx } from './schwung-ctx.js';
import type { PageState } from '../keyboard/module-page.js';

export function drawModulePage(p: PageState): void {
    clear_screen();
    const L = schwungLib(), ctx = movyCtx(), g = L.GRID_GEOM;
    L.drawHeader(ctx, p.left, p.right, false);
    for (let i = 0; i < p.cells.length; i++) {
        const c = p.cells[i], col = i & 3, row = i >> 2;
        const rowY = row ? L.ROW1_Y : L.ROW0_Y, lblY = row ? L.LBL1_Y : L.LBL0_Y;
        const x0 = g.x0 + col * g.cellW;
        if (c.dial) L.drawArcKnob(ctx, x0 + Math.floor((g.cellW - L.KW) / 2), rowY, c.pos);
        else L.drawEnumSquare(ctx, x0 + Math.floor((g.cellW - L.ENUM_W) / 2), rowY, c.text, null, 0, '', null, false);
        const held = p.focus === i + 1;
        L.drawLabelCell(ctx, g, col, lblY, c.label, c.text, held, held, false);
    }
}
