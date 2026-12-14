/* Brain's screens, one visual hierarchy.
 *
 * LIVE (the performance screen), top to bottom:
 *   header   LIVE ........ state (inverted bar)
 *   primary  SONG NAME in the big face
 *   second   [ BPM ] box, KEY, end-mode tag
 *   section  SCENE n .......... STEP x/y
 *   progress bar of the bars played in the step, bars left beside it
 *   next     what comes after (scene / song / ramp / end)
 *   footer   status pills: HOLD, SKIP, FILL (inverted while active), armed song
 * While the PANIC pad (bottom-right) is held the screen counts down PANIC 4..1.
 *
 * The editor pages (songs, settings, order, cues) keep the frame: inverted
 * header with the title, the cursor row inverted, a detail line, then the icon
 * footer of the buttons that work there. */

import type { Cell } from '../brain/knobs.js';
import type { BrainVM, ListVM } from '../brain/live.js';
import { fontPrint, fontWidth, FONT_HEIGHT } from '../font/index.js';
import { fontPrintBig, fontWidthBig } from '../font/big.js';
import { drawHeader } from './header.js';
import { tag, outline } from './brain-tag.js';
import { renderDevices } from './brain-devices-view.js';
import { drawIconFooter, FOOTER_Y } from './button-icons.js';
import { W, HEADER_H, LBL_H } from './layout.js';

/* Brain's 4+4 grid is packed tighter than the param grid: the label band of
 * row 2 must end at least 3px above FOOTER_Y (57), so the grid's own LBL1_Y 51
 * (ends 58) is not used here. */
/* No hint footer on the grid page: rows spread over the full height. */
const ROW0_Y = 11, LBL0_Y = 26, ROW1_Y = 38, LBL1_Y = 53;

const trunc = (s: string, px: number, wf: (s: string) => number = fontWidth): string => {
    while (s.length > 1 && wf(s) > px) s = s.slice(0, -1);
    return s;
};

const popcount = (m: number): number => { let n = 0; for (; m; m &= m - 1) n++; return n; };

function state(vm: BrainVM): string {
    if (!vm.enabled) return 'OFF';
    if (vm.phase === 'ended') return 'ENDED';
    if (vm.ramp) return 'RAMP';
    if (vm.held) return 'HOLD';
    if (vm.queued) return 'NEXT >>';
    if (vm.phase === 'intro') return vm.playing ? 'INTRO' : 'PRESS PLAY';
    return vm.playing ? 'PLAYING' : 'STOPPED';
}

const endTag = (vm: BrainVM): string => {
    const e = vm.song?.end;
    return e === 'next' ? 'END NEXT' : e === 'transition' ? 'END RAMP ' + (vm.rampBars || vm.song!.transitionBars) : 'END STOP';
};

function nextLine(vm: BrainVM): string {
    const n = vm.next;
    if (vm.phase === 'intro') return 'NEXT  ' + (vm.nextText || 'SONG 1');
    if (n.kind === 'scene') return 'NEXT  SCENE ' + (n.scene + 1);
    if (n.kind === 'song') return 'NEXT  ' + vm.nextText;
    if (n.kind === 'ramp') return 'NEXT  RAMP' + (vm.nextText ? ' > ' + vm.nextText : '');
    if (n.kind === 'end') return 'NEXT  END OF SET';
    return '';
}

/* Progress: bars played in the step, bars left beside the bar. Shared by the Live
 * screen and the KO FX view (so the bar stays visible while an effect is held). */
function drawProgress(vm: BrainVM, y4: number): void {
    const BAR_X = 2, BAR_W = 92;
    outline(BAR_X, y4, BAR_W, 6);
    if (vm.bars > 0 && vm.step > 0) {
        const played = Math.max(0, Math.min(vm.bars, vm.bars - vm.remaining + 1));
        const fw = Math.round((BAR_W - 4) * played / vm.bars);
        if (fw > 0) fill_rect(BAR_X + 2, y4 + 2, fw, 2, 1);
    }
    const left = vm.step > 0 ? vm.remaining + (vm.remaining === 1 ? ' BAR' : ' BARS') : '-';
    fontPrint(W - fontWidth(left) - 2, y4 + 1, left, 1);
}

/* KO FX held on the two bottom pad rows: the mode in the big face, K1-K8 as 4+4 cells. */
function renderKofx(vm: BrainVM): void {
    const k = vm.kofx!;
    /* 128x64: title 10-21, cells rows at 23 and 35 (label+value, 12px), bar on the last rows. */
    fontPrintBig(2, 10, 'KO ' + k.name, 1);
    const w = 32;
    k.cells.forEach((c, i) => {
        const x = (i & 3) * w, y = i < 4 ? 23 : 35;
        fontPrint(x + ((w - fontWidth(c.label)) >> 1), y, trunc(c.label, w - 2), 1);
        fontPrint(x + ((w - fontWidth(c.value)) >> 1), y + 7, c.value, 1);
    });
    drawProgress(vm, 57);
}

/* PANIC pad held: big countdown (nothing but the word in the first second). */
function renderPanicHold(vm: BrainVM): void {
    const t = vm.panicHold > 0 ? 'PANIC ' + vm.panicHold : 'PANIC';
    fontPrintBig((W - fontWidthBig(t)) >> 1, 22, t, 1);
    const h = 'KEEP HOLDING';
    fontPrint((W - fontWidth(h)) >> 1, 42, h, 1);
}

function renderLive(vm: BrainVM): void {
    /* The pad rows' pages: S = scenes (< >), G = songs (Shift + < >, shown when there are several). */
    drawHeader('LIVE S' + ((vm.scenePage ?? 0) + 1) + (vm.songPages > 1 ? ' G' + (vm.songPage + 1) : ''), state(vm), true);
    if (vm.panicHeld) { renderPanicHold(vm); return; }
    if (vm.kofx) { renderKofx(vm); return; }
    const name = vm.song ? vm.song.name + (vm.custom ? '*' : '') : 'NO SONG';
    fontPrintBig(2, 10, trunc(name, W - 4, fontWidthBig), 1);
    /* Secondary: tempo in a box, key, how the song ends. */
    const y2 = 24;
    let x = tag(2, y2, vm.bpm.toFixed(1) + ' BPM', true) + 4;
    if (vm.song && vm.song.key) x = tag(x, y2, 'KEY ' + vm.song.key, false) + 4;
    /* Section: scene and step. */
    const y3 = 35;
    const step = vm.step > 0 ? vm.step + '/' + vm.total : '-/' + vm.total;
    const scn = vm.scene >= 0 ? 'SCENE ' + (vm.scene + 1) : 'SCENE -';
    fontPrint(2, y3, scn, 1);
    /* This section's extras from the web manager: INTRO, and how many tracks it mutes. */
    const extra = [vm.intro ? 'INTRO' : '', vm.mute ? 'M' + popcount(vm.mute) : ''].filter(Boolean).join(' ');
    if (extra) fontPrint(2 + fontWidth(scn) + 6, y3, trunc(extra, W - 2 - fontWidth('STEP ' + step) - 6 - (2 + fontWidth(scn) + 6)), 1);
    fontPrint(W - fontWidth('STEP ' + step) - 2, y3, 'STEP ' + step, 1);
    drawProgress(vm, 41);
    const e = vm.song ? endTag(vm) : '';
    fontPrint(W - fontWidth(e) - 2, 49, e, 1);
    fontPrint(2, 49, trunc(vm.macroText || nextLine(vm), W - 8 - fontWidth(e)), 1);
    /* Footer: pills; inverted = active. */
    const FY = FOOTER_Y - 2;                       /* 9px pills end on the last row */
    fill_rect(0, FY, W, 9, 0);
    let fx = tag(1, FY, 'HOLD', vm.held) + 3;
    fx = tag(fx, FY, 'SKIP', vm.queued) + 3;
    if (vm.hasFill) fx = tag(fx, FY, 'FILL', vm.filling) + 3;
    if (vm.armedName) tag(fx, FY, 'ARM ' + trunc(vm.armedName, W - fx - 22), true);
    else if (vm.warn) fontPrint(fx, FY + 2, vm.warn, 1);
}

const ROW_H = FONT_HEIGHT + 2;
const LIST_TOP = HEADER_H + 2;

/* One param-page cell: the value above, the label in a band below that
 * inverts while the knob is touched (Movy's own look). */
function drawCell(c: Cell, x: number, w: number, valY: number, lblY: number, lit: boolean): void {
    const big = fontWidthBig(c.value) <= w;   /* "A#m" is 32px: may fill the whole cell */
    const vw = big ? fontWidthBig(c.value) : fontWidth(c.value);
    const vx = x + ((w - Math.min(vw, w)) >> 1);
    if (big) fontPrintBig(vx, valY + 2, c.value, 1);
    else fontPrint(vx, valY + 6, trunc(c.value, w - 2), 1);
    const label = trunc(c.label, w - 2);
    const lw = fontWidth(label);
    if (lit) fill_rect(x + ((w - lw) >> 1) - 1, lblY, lw + 2, LBL_H, 1);
    fontPrint(x + ((w - lw) >> 1), lblY + 1, label, lit ? 0 : 1);
}

/** 4+4 grid (the settings page) or one row of up to 5 (cues, under the list). */
function drawCells(cells: Cell[], lit: number, row1Y?: number): void {
    if (row1Y !== undefined) {
        const w = Math.floor(W / 5);
        cells.forEach((c, i) => drawCell(c, i * w + 1, w - 1, row1Y, row1Y + 15, (lit >> i & 1) === 1));
        return;
    }
    cells.forEach((c, i) => {
        const r = i >> 2, col = i & 3;
        drawCell(c, col * 32, 32, r ? ROW1_Y : ROW0_Y, r ? LBL1_Y : LBL0_Y, (lit >> i & 1) === 1);
    });
}

function renderList(l: ListVM): void {
    if (l.view === 'devices') { renderDevices(l); return; }
    drawHeader(l.title, l.right, true);
    if (l.cells && l.rows.length === 0) {
        drawCells(l.cells, l.lit ?? 0);   /* Capture/jog hints live in the manual */
        return;
    }
    let top = LIST_TOP;
    if (l.big) { fontPrintBig(2, LIST_TOP, trunc(l.big, W - 4, fontWidthBig), 1); top += 14; }
    const CELLS_Y = FOOTER_Y - 25;
    /* Pages with no hints (setlists): the list takes the whole height. */
    const bare = !l.cells && !l.detail && l.footer.length === 0;
    const DETAIL_Y = bare ? 64 + 1 : l.cells ? CELLS_Y - 2 : FOOTER_Y - ROW_H - 1;
    const rows = Math.floor((DETAIL_Y - top) / ROW_H);
    const first = Math.max(0, Math.min(l.sel - Math.floor(rows / 2), l.rows.length - rows));
    for (let i = 0; i < rows && first + i < l.rows.length; i++) {
        const y = top + i * ROW_H, sel = first + i === l.sel;
        if (sel) fill_rect(0, y - 1, W, ROW_H, 1);
        const rt = l.rowsRight?.[first + i] ?? '';
        const rw = rt ? fontWidth(rt) : 0;
        fontPrint(2, y, trunc(l.rows[first + i], W - 4 - (rw ? rw + 4 : 0)), sel ? 0 : 1);
        if (rt) fontPrint(W - 2 - rw, y, rt, sel ? 0 : 1);
    }
    if (!l.cells && !bare) fill_rect(0, DETAIL_Y - 1, W, 1, 1);
    if (!l.cells && !bare) fontPrint(2, DETAIL_Y + 2, trunc(l.detail, W - 4), 1);
    if (l.cells) drawCells(l.cells, l.lit ?? 0, CELLS_Y);
    if (l.confirm) {
        const cy = FOOTER_Y - 3 * ROW_H;
        fill_rect(0, cy - 1, W, 2 * ROW_H + 1, 0);
        outline(0, cy - 2, W, 2 * ROW_H + 3);
        fontPrint(4, cy + 1, trunc(l.confirm, W - 8), 1);
        fontPrint(4, cy + 1 + ROW_H, 'DEL OR CLICK  BACK=NO', 1);
    }
    if (l.footer.length) drawIconFooter(l.footer.map((f) => [f, f === 'capture' ? 'RENAME' : 'DEL'] as ['capture' | 'delete', string]));
}

export function renderBrainView(vm: BrainVM): void {
    clear_screen();
    if (vm.panic) {                       /* the whole screen white, PANIC!!! centred */
        const t = 'PANIC!!!';
        fill_rect(0, 0, W, 64, 1);
        fontPrintBig((W - fontWidthBig(t)) >> 1, 25, t, 0);
        return;
    }
    if (vm.list) renderList(vm.list); else renderLive(vm);
}
