/* Preloading the Set under the Sets-page cursor: the engine builds its chains
 * off the audio thread, so a later open swaps them in with no gap.
 *
 * Only ONE Set is ever preloaded (the engine replaces the previous request),
 * and a jog that is still moving asks for nothing: the cursor has to rest for
 * DWELL ticks first, so scrolling a long list does not churn the worker. */

import { paramSet } from '../host/param.js';

/** Ticks the cursor rests on a row before its Set is preloaded (~0.5 s at the ~480 Hz tick). */
export const PRELOAD_DWELL = 240;

let want = '';
let sent = '';
let dwell = 0;

/** `set preload <uuid>`: build this Set's chains ahead of its open. */
export function preloadSet(id: string): void {
    sent = id;
    paramSet('set', 'preload ' + id);
}

/** `set unpreload`: drop what was built ahead. */
export function cancelPreload(): void {
    want = '';
    dwell = 0;
    if (sent !== '') paramSet('set', 'unpreload');
    sent = '';
}

/** The cursor landed on `id` (null: no Set, or the open one). */
export function noteHighlight(id: string | null): void {
    if (id === null || id === sent) { want = ''; dwell = 0; return; }
    want = id;
    dwell = PRELOAD_DWELL;
}

/** Per tick while the Sets page is up. */
export function preloadTick(): void {
    if (want === '' || --dwell > 0) return;
    const id = want;
    want = '';
    preloadSet(id);
}

export function resetPreload(): void {
    want = ''; sent = ''; dwell = 0;
}
