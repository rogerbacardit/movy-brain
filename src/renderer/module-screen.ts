/* A module's own 128x64 1-bit picture (keyboard/module-screen.ts), drawn as
 * rectangles: horizontal runs, identical consecutive rows merged. No header, no
 * chrome: the module owns every pixel. */

import { screenRects, type ScreenState } from '../keyboard/module-screen.js';

export function drawModuleScreen(s: ScreenState): void {
    clear_screen();
    screenRects(s.bits, (x, y, w, h) => fill_rect(x, y, w, h, 1));
}
