/* Where movy's Sets live: its own library.
 *
 * The Set that is open is the one the UI WANTS — seeded from the engine's
 * last-open record at boot, changed by the Sets page — and the session's
 * identity poll reads it here. */

/* The tree the overtake build kept Sets in, keyed by Move's Set ids. Only ever
 * READ, by the library's copy-import (sets-lib.ts): a Set nobody has opened
 * since the switch still needs it. */
export const LEGACY_SETS_DIR = '/data/UserData/schwung/modules/tools/movy/sets';
/* Outside the module directory on purpose: a reinstall must not take the
 * user's Sets with it (Dronage keeps its projects beside this for the same
 * reason). */
export const LIBRARY_ROOT = '/data/UserData/UserLibrary/Movy';
export const LIBRARY_SETS_DIR = LIBRARY_ROOT + '/Sets';

let wanted = '';
/* A setlist hand-over: this Set is to be opened ON THE BAR (`set open <uuid> bar`). */
let barOpen = '';
let barScene = -1;      // the scene the engine starts on that bar (-1 = none)

/** A session reset; the suites. */
export function resetWantedSet(): void { wanted = ''; barOpen = ''; barScene = -1; }

export function setsDir(): string { return LIBRARY_SETS_DIR; }

/** The library Set the UI wants open; '' until the library has answered. */
export function wantedSet(): string { return wanted; }
export function wantSet(id: string): void { wanted = id; }

/** Open `id` like `wantSet`, but quantised to the next bar of a running transport (setlist hand-over). */
export function wantSetAtBar(id: string, scene = -1): void { wanted = id; barOpen = id; barScene = scene; }
/** openSet asks: the scene to start ON the swap's downbeat, or -1. */
export function barSceneFor(id: string): number { return barOpen === id ? barScene : -1; }
/** openSet asks: is this open the bar-quantised one? */
export function barOpenFor(id: string): boolean { return barOpen !== '' && barOpen === id; }
/** brainLoad asks (once per load): was the Set just loaded a bar-quantised hand-over? Clears it. */
export function takeBarOpen(): boolean { const b = barOpen !== ''; barOpen = ''; return b; }
