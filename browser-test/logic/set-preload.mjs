/* browser-test/logic/set-preload.mjs — the UI side of `set preload`: what is
 * SENT, when (dwell), and that status `spre` is mirrored. The engine's half
 * (build off-thread, swap, cancel/replace) is cargo's. Run by logic.mjs. */

import { eq, ok, _log } from './harness.mjs';

export async function run() {
    _log('\nset preload (UI command):');
    const pre = await import('../../dist/esm/seq/set-preload.js');
    const sent = [];
    const saved = globalThis.host_module_set_param;
    globalThis.host_module_set_param = (k, v) => { if (k === 'set') sent.push(String(v)); return true; };
    try {
        pre.resetPreload();
        pre.preloadSet('u2');
        eq('the command is `set preload <uuid>`', sent.at(-1), 'preload u2');

        pre.resetPreload(); sent.length = 0;
        pre.noteHighlight('u3');
        for (let i = 0; i < pre.PRELOAD_DWELL - 1; i++) pre.preloadTick();
        eq('a cursor still moving asks for nothing', sent.length, 0);
        pre.preloadTick();
        eq('a resting cursor preloads its Set once', sent.join('|'), 'preload u3');
        for (let i = 0; i < 30; i++) pre.preloadTick();
        eq('and does not repeat', sent.length, 1);

        pre.noteHighlight('u4'); pre.preloadTick(); pre.noteHighlight('u5');
        for (let i = 0; i < pre.PRELOAD_DWELL; i++) pre.preloadTick();
        eq('scrolling past a row never preloads it', sent.slice(1).join('|'), 'preload u5');

        pre.noteHighlight(null);
        for (let i = 0; i < 30; i++) pre.preloadTick();
        eq('the open Set is never preloaded', sent.length, 2);

        pre.cancelPreload();
        eq('leaving the page cancels', sent.at(-1), 'unpreload');
        const n = sent.length;
        pre.cancelPreload();
        eq('nothing to cancel, nothing sent', sent.length, n);
    } finally {
        globalThis.host_module_set_param = saved;
    }

}
