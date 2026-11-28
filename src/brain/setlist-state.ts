/* Shared state of the live setlists (setlist-live / setlist-pads / setlist-vm). */

import { type Setlist, type SetlistStore, slActive, slStoreNew } from './setlists.js';
import { type Sl, slNew } from './setlist-nav.js';
import { seqState } from '../seq/state.js';
import { plNew } from './setlist-play.js';

export const store: SetlistStore = slStoreNew();    // replaced in place (slLoad)
export const sl: Sl = slNew();
export const pl = plNew();
export const ui = {
    dirtyAt: 0,             // when the store last changed (0 = saved)
    page: 0,                // setlist pads: page of 8 songs
    pendingEdit: '',        // open this Set's song editor once it has loaded
    pendingStart: false,    // a hand-over opened on the bar: start Brain once it has swapped
    entryBar: 0,
    entryScene: -1,         // the scene the engine starts on the swap's downbeat (-1 = none)
};

export const list = (): Setlist | null => slActive(store);
export const barNow = (): number => Math.floor(seqState.engineTick / 384);
