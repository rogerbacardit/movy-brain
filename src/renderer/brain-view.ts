/* Brain's screens, one visual hierarchy.
 *
 * LIVE (the performance screen), top to bottom:
 *   header   LIVE ........ state (inverted bar)
 *   primary  SONG NAME in the big face
 *   second   [ BPM ] box, KEY, end-mode tag
 *   section  SCENE n .......... STEP x/y
 *   progress bar of the bars played in the step, bars left beside it
 *   next     what comes after (scene / song / ramp / end)
 *   footer   status pills: 1 HOLD, 2 SKIP (inverted while active), armed song
 *
 * The editor pages (songs, settings, order, cues) keep the frame: inverted
 * header with the title, the cursor row inverted, a detail line, then the icon
 * footer of the buttons that work there. */

import type { BrainVM, ListVM } from '../brain/live.js';
import { fontPrint, fontWidth, FONT_HEIGHT } from '../font/index.js';
import { fontPrintBig, fontWidthBig } from '../font/big.js';
import { drawHeader } from './header.js';
import { drawIconFooter, FOOTER_Y } from './button-icons.js';
import { W, HEADER_H } from './layout.js';

const trunc = (s: string, px: number, wf: (s: string) => number = fontWidth): string => {
    while (s.length > 1 && wf(s) > px) s = s.slice(0, -1);
    return s;
};

function state(vm: BrainVM): string {
    if (!vm.enabled) return 'OFF';
    if (vm.phase === 'ended') return 'ENDED';
    if (vm.ramp) return 'RAMP';
    if (vm.held) return 'HOLD';
    if (vm.queued) return 'NEXT >>';
    if (vm.phase === 'intro') return vm.playing ? 'INTRO' : 'PRESS PLAY';
    return vm.playing ? 'PLAYING' : 'STOPPED';
}

/** Text on an inverted box; returns the x after it. */
/* h = font + 4: 1px border, 1px air above and below the text. */
function tag(x: number, y: number, text: string, on: boolean, h = FONT_HEIGHT + 4): number {
    const w = fontWidth(text) + 4;
    if (on) fill_rect(x, y, w, h, 1);
    else outline(x, y, w, h);
    fontPrint(x + 2, y + ((h - FONT_HEIGHT) >> 1), text, on ? 0 : 1);
    return x + w;
}

function outline(x: number, y: number, w: number, h: number): void {
    fill_rect(x, y, w, 1, 1); fill_rect(x, y + h - 1, w, 1, 1);
    fill_rect(x, y, 1, h, 1); fill_rect(x + w - 1, y, 1, h, 1);
}

const endTag = (vm: BrainVM): string => {
    const e = vm.song?.end;
    return e === 'next' ? 'END NEXT' : e === 'transition' ? 'END RAMP ' + vm.song!.transitionBars : 'END STOP';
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

function renderLive(vm: BrainVM): void {
    drawHeader('LIVE', state(vm), true);
    const name = vm.song ? vm.song.name : 'NO SONG';
    fontPrintBig(2, 10, trunc(name, W - 4, fontWidthBig), 1);
    /* Secondary: tempo in a box, key, how the song ends. */
    const y2 = 24;
    let x = tag(2, y2, vm.bpm.toFixed(1) + ' BPM', true) + 4;
    if (vm.song && vm.song.key) x = tag(x, y2, 'KEY ' + vm.song.key, false) + 4;
    /* Section: scene and step. */
    const y3 = 35;
    const step = vm.step > 0 ? vm.step + '/' + vm.total : '-/' + vm.total;
    fontPrint(2, y3, vm.scene >= 0 ? 'SCENE ' + (vm.scene + 1) : 'SCENE -', 1);
    fontPrint(W - fontWidth('STEP ' + step) - 2, y3, 'STEP ' + step, 1);
    /* Progress: bars played in the step, bars left beside the bar. */
    const BAR_X = 2, BAR_W = 92, y4 = 41;
    outline(BAR_X, y4, BAR_W, 6);
    if (vm.bars > 0 && vm.step > 0) {
        const played = Math.max(0, Math.min(vm.bars, vm.bars - vm.remaining + 1));
        const fw = Math.round((BAR_W - 4) * played / vm.bars);
        if (fw > 0) fill_rect(BAR_X + 2, y4 + 2, fw, 2, 1);
    }
    const left = vm.step > 0 ? vm.remaining + (vm.remaining === 1 ? ' BAR' : ' BARS') : '-';
    fontPrint(W - fontWidth(left) - 2, y4 + 1, left, 1);
    const e = vm.song ? endTag(vm) : '';
    fontPrint(W - fontWidth(e) - 2, 49, e, 1);
    fontPrint(2, 49, trunc(nextLine(vm), W - 8 - fontWidth(e)), 1);
    /* Footer: pills; inverted = active. */
    const FY = FOOTER_Y - 2;                       /* 9px pills end on the last row */
    fill_rect(0, FY, W, 9, 0);
    let fx = tag(1, FY, '1 HOLD', vm.held) + 3;
    fx = tag(fx, FY, '2 SKIP', vm.queued) + 3;
    if (vm.armedName) tag(fx, FY, 'ARM ' + trunc(vm.armedName, 40), true);
    else if (vm.warn) fontPrint(fx, FY + 2, vm.warn, 1);
}

const ROW_H = FONT_HEIGHT + 2;
const LIST_TOP = HEADER_H + 2;

function renderList(l: ListVM): void {
    drawHeader(l.title, l.right, true);
    let top = LIST_TOP;
    if (l.big) { fontPrintBig(2, LIST_TOP, trunc(l.big, W - 4, fontWidthBig), 1); top += 14; }
    const DETAIL_Y = FOOTER_Y - ROW_H - 1;
    const rows = Math.floor((DETAIL_Y - top) / ROW_H);
    const first = Math.max(0, Math.min(l.sel - Math.floor(rows / 2), l.rows.length - rows));
    for (let i = 0; i < rows && first + i < l.rows.length; i++) {
        const y = top + i * ROW_H, sel = first + i === l.sel;
        if (sel) fill_rect(0, y - 1, W, ROW_H, 1);
        fontPrint(2, y, trunc(l.rows[first + i], W - 4), sel ? 0 : 1);
    }
    fill_rect(0, DETAIL_Y - 1, W, 1, 1);
    fontPrint(2, DETAIL_Y + 2, trunc(l.detail, W - 4), 1);
    if (l.confirm) {
        const cy = FOOTER_Y - 3 * ROW_H;
        fill_rect(0, cy - 1, W, 2 * ROW_H + 1, 0);
        outline(0, cy - 2, W, 2 * ROW_H + 3);
        fontPrint(4, cy + 1, trunc(l.confirm, W - 8), 1);
        fontPrint(4, cy + 1 + ROW_H, 'DEL OR CLICK  BACK=NO', 1);
    }
    drawIconFooter(l.footer.map((f) => [f, f === 'capture' ? 'RENAME' : 'DEL'] as ['capture' | 'delete', string]));
}

export function renderBrainView(vm: BrainVM): void {
    clear_screen();
    if (vm.list) renderList(vm.list); else renderLive(vm);
}
