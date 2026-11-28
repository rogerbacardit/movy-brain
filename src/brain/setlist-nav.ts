/* The SETLISTS screens as a pure state machine (Live mode, jog click opens them).
 *
 *   lists  the concerts: [NEW], Capture rename, Delete twice, Copy duplicates,
 *          Move +/- reorder. A click opens one (and makes it the active one).
 *          [THIS SET] = the open Set's own songs (the old top level), [DEVICES].
 *   songs  the ordered Sets of one concert: [ADD] opens the Set picker, Delete
 *          removes, Move +/- reorder, a click opens that Set's song editor.
 *   pick   the Set browser list: a click adds that Set.
 * Nothing here touches the engine, the screen or storage: setlist-live.ts feeds
 * it the controls and acts on the Effect each one returns. */

import {
    MAX_SETLISTS, MAX_SL_SONGS, type SetlistStore, slActive, slAdd, slAddSong, slDuplicate, slMove, slRemove,
    slRemoveSong,
} from './setlists.js';

export type Level = 'off' | 'lists' | 'songs' | 'pick';

export interface Sl {
    level: Level;
    cur: number;        // lists: cursor (lists.length = [NEW], then [DEVICES])
    sel: number;        // songs: cursor (songs.length = [ADD])
    pick: number;       // pick: cursor
    confirm: boolean;   // lists: a delete is armed
    ret: boolean;       // the song editor was opened from here: Back returns to `songs`
    devBack: boolean;   // the devices page was opened from `lists`
}

export type Effect =
    | { kind: 'none' }
    | { kind: 'changed' }                       // the store changed: save it
    | { kind: 'edit'; uuid: string }            // open this Set's song editor
    | { kind: 'thisSet' }                       // the open Set's own song list (Brain's old top level)
    | { kind: 'devices' };

export const slNew = (): Sl => ({ level: 'off', cur: 0, sel: 0, pick: 0, confirm: false, ret: false, devBack: false });
const NONE: Effect = { kind: 'none' };
const CHANGED: Effect = { kind: 'changed' };
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Rows of the lists level: the setlists, [NEW] while there is room, [THIS SET], [DEVICES]. */
export const listsRows = (st: SetlistStore): number => st.lists.length + (st.lists.length < MAX_SETLISTS ? 1 : 0) + 2;
/** Rows of the songs level: the songs, [ADD] while there is room. */
export const songsRows = (st: SetlistStore): number => {
    const l = slActive(st);
    return l ? l.songs.length + (l.songs.length < MAX_SL_SONGS ? 1 : 0) : 0;
};

export function slOpen(sl: Sl, st: SetlistStore): void {
    sl.level = 'lists'; sl.confirm = false; sl.ret = false; sl.devBack = false;
    const i = st.lists.findIndex((l) => l.id === st.active);
    sl.cur = i >= 0 ? i : 0;
}

export function slJog(sl: Sl, st: SetlistStore, pickRows: number, d: number): void {
    sl.confirm = false;
    if (sl.level === 'lists') sl.cur = clamp(sl.cur + d, 0, listsRows(st) - 1);
    else if (sl.level === 'songs') sl.sel = clamp(sl.sel + d, 0, Math.max(0, songsRows(st) - 1));
    else if (sl.level === 'pick') sl.pick = clamp(sl.pick + d, 0, Math.max(0, pickRows - 1));
}

/** Jog click. `pick` = the Set browser's rows (uuid + name). */
export function slClick(sl: Sl, st: SetlistStore, pick: { uuid: string; name: string }[]): Effect {
    if (sl.level === 'lists') {
        if (sl.confirm) return slDelete(sl, st);
        if (sl.cur < st.lists.length) {
            st.active = st.lists[sl.cur].id; sl.level = 'songs'; sl.sel = 0;
            return CHANGED;
        }
        if (sl.cur === st.lists.length && st.lists.length < MAX_SETLISTS) {
            const n = slAdd(st);
            if (n >= 0) { sl.cur = n; return CHANGED; }
            return NONE;
        }
        if (sl.cur === listsRows(st) - 2) return { kind: 'thisSet' };
        sl.devBack = true;
        return { kind: 'devices' };
    }
    const l = slActive(st);
    if (!l) return NONE;
    if (sl.level === 'songs') {
        if (sl.sel < l.songs.length) return { kind: 'edit', uuid: l.songs[sl.sel].uuid };
        if (sl.sel === l.songs.length && l.songs.length < MAX_SL_SONGS) { sl.level = 'pick'; sl.pick = 0; }
        return NONE;
    }
    if (sl.level === 'pick') {
        const p = pick[sl.pick];
        if (!p) return NONE;
        const n = slAddSong(l, p.uuid, p.name);
        sl.level = 'songs';
        if (n >= 0) sl.sel = n;
        return n >= 0 ? CHANGED : NONE;
    }
    return NONE;
}

/** The Delete button: a setlist (armed, then confirmed) or a song (at once). */
export function slDelete(sl: Sl, st: SetlistStore): Effect {
    if (sl.level === 'lists') {
        if (sl.cur >= st.lists.length) return NONE;
        if (!sl.confirm) { sl.confirm = true; return NONE; }
        sl.confirm = false;
        slRemove(st, sl.cur);
        sl.cur = clamp(sl.cur, 0, listsRows(st) - 1);
        return CHANGED;
    }
    const l = slActive(st);
    if (sl.level === 'songs' && l && sl.sel < l.songs.length) {
        slRemoveSong(l, sl.sel);
        sl.sel = clamp(sl.sel, 0, songsRows(st) - 1);
        return CHANGED;
    }
    return NONE;
}

/** Move +/-: reorder the item under the cursor. */
export function slMoveItem(sl: Sl, st: SetlistStore, dir: number): Effect {
    if (sl.confirm) return NONE;
    if (sl.level === 'lists' && sl.cur < st.lists.length) {
        const j = slMove(st.lists, sl.cur, dir);
        if (j >= 0) { sl.cur = j; return CHANGED; }
    }
    const l = slActive(st);
    if (sl.level === 'songs' && l && sl.sel < l.songs.length) {
        const j = slMove(l.songs, sl.sel, dir);
        if (j >= 0) { sl.sel = j; return CHANGED; }
    }
    return NONE;
}

/** The Copy button on the lists level: duplicate the setlist under the cursor. */
export function slCopy(sl: Sl, st: SetlistStore): Effect {
    if (sl.level !== 'lists' || sl.confirm || sl.cur >= st.lists.length) return NONE;
    const n = slDuplicate(st, sl.cur);
    if (n < 0) return NONE;
    sl.cur = n;
    return CHANGED;
}

/** Back: one level up. False at the top (the caller goes back to Live). */
export function slBack(sl: Sl): boolean {
    if (sl.confirm) { sl.confirm = false; return true; }
    if (sl.level === 'pick') { sl.level = 'songs'; return true; }
    if (sl.level === 'songs') { sl.level = 'lists'; return true; }
    if (sl.level === 'lists') { sl.level = 'off'; return true; }
    return false;
}
