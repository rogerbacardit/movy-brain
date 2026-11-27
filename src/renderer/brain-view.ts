/* The Live screen (Brain): song name, which step of how many, bars left in the
 * step, and the tempo. Nothing on it is editable — the pads hold / skip and the
 * song itself is built elsewhere (brain/model.ts). */

import type { BrainVM } from '../brain/live.js';
import { fontPrint, fontWidth } from '../font/index.js';
import { drawHeader } from './header.js';
import { W } from './layout.js';

const trunc = (s: string, px: number): string => {
    while (s.length > 1 && fontWidth(s) > px) s = s.slice(0, -1);
    return s;
};

function state(vm: BrainVM): string {
    if (!vm.enabled) return 'OFF';
    if (vm.phase === 'ended') return 'SONG ENDED';
    if (vm.ramp) return 'TEMPO RAMP';
    if (vm.held) return 'HOLD';
    if (vm.queued) return 'NEXT >>';
    if (vm.phase === 'intro') return vm.playing ? 'INTRO - SKIP TO START' : 'PRESS PLAY';
    return vm.playing ? 'PLAYING' : 'STOPPED';
}

export function renderBrainView(vm: BrainVM): void {
    clear_screen();
    const bpm = vm.bpm.toFixed(1);
    drawHeader('LIVE', bpm + ' BPM');
    fontPrint(2, 14, vm.song ? trunc(vm.song.name, W - 4) : 'NO SONG', 1);
    const step = vm.step > 0 ? vm.step + '/' + vm.total : '-/' + vm.total;
    fontPrint(2, 26, 'STEP ' + step, 1);
    const bars = vm.step > 0 ? String(vm.remaining) : '-';
    fontPrint(2, 36, 'BARS LEFT ' + bars, 1);
    fontPrint(2, 48, state(vm), 1);
    fontPrint(W - fontWidth('PAD1 HOLD') - 2, 26, 'PAD1 HOLD', 1);
    fontPrint(W - fontWidth('PAD2 SKIP') - 2, 36, 'PAD2 SKIP', 1);
}
