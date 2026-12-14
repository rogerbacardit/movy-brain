/* The Set's BASE snapshot: "defaults when the Set opens".
 *
 * Opening a Set restores its synths, track FX and track mixer (volume, pan,
 * mute) from `chains.base.json` — the same chain document as `chains.json`, kept
 * beside it — instead of from the live `chains.json` that the autosave rewrites
 * with whatever was last played. The base is created by the engine on a Set's
 * first open and replaced ONLY by this gesture (Mute + Capture).
 *
 * The engine does the work: it saves the chains in hand, then copies
 * chains.json to chains.base.json by write-temp + rename (set_saver.rs `base`).
 * This side sends the command and waits for the engine's own answer in the Set
 * status (`base=<n>` / `basefail=<n>`), so a refused or lost command never
 * claims BASE SAVED. Docs: docs/set-base.md. */

import { appState } from '../app/state.js';
import { paramGet, paramSet } from '../host/param.js';
import { seqToast } from './render.js';

/** Ticks to wait for the engine before giving up (~3 s at the device tick). */
const WAIT_TICKS = 400;
/** Ticks between status reads while waiting: the read is param traffic. */
const POLL_EVERY = 12;

let waiting = 0;
let sinceRead = 0;
let ok0 = 0;
let fail0 = 0;

function counts(): { ok: number; fail: number } | null {
    const s = paramGet('set');
    if (s === null) return null;
    const ok = s.match(/(?:^| )base=(\d+)/);
    const fail = s.match(/(?:^| )basefail=(\d+)/);
    return { ok: ok ? Number(ok[1]) : 0, fail: fail ? Number(fail[1]) : 0 };
}

/** Mute + Capture: make the chains as they are now the Set's base. */
export function saveChainsBase(): void {
    if (waiting > 0) return;   // one in flight
    const c = counts();
    ok0 = c ? c.ok : 0;
    fail0 = c ? c.fail : 0;
    if (!paramSet('set', 'base')) { seqToast('BASE FAILED'); appState.dirty = true; return; }
    waiting = WAIT_TICKS;
    sinceRead = 0;
}

export function chainsBasePending(): boolean { return waiting > 0; }

/** Once per UI tick; free when nothing is pending. */
export function chainsBaseTick(): void {
    if (waiting <= 0) return;
    waiting--;
    if (++sinceRead < POLL_EVERY && waiting > 0) return;
    sinceRead = 0;
    const c = counts();
    if (c && c.ok > ok0) { waiting = 0; seqToast('BASE SAVED'); appState.dirty = true; }
    else if (c && c.fail > fail0) { waiting = 0; seqToast('BASE FAILED'); appState.dirty = true; }
    else if (waiting === 0) { seqToast('BASE FAILED'); appState.dirty = true; }
}
