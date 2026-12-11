/* Live setlists — controls, the file and the Set hand-offs. live.ts calls the
 * hooks here; the pure parts are setlists.ts (data), setlist-nav.ts (screens)
 * and setlist-play.ts (arming); setlist-pads.ts is the playback side and
 * setlist-vm.ts what the screens show.
 *
 * Jog click on Live opens SETLISTS; Back goes up a level. Capture renames,
 * Delete deletes (a setlist: twice), Copy (the Sets page's duplicate button)
 * duplicates a setlist, Move +/- reorder. A click on a song opens that Set's
 * song editor (opening the Set first if it is not the current one). */

import { safeRead, safeWrite } from './safe-file.js';
import { currentSetUuid } from '../seq/set-session.js';
import { libRefresh, libState } from '../seq/sets-lib.js';
import { wantSet, wantedSet, takeBarOpen } from '../seq/set-source.js';
import { textEntry } from '../renderer/text-entry-lib.js';
import { appState } from '../app/state.js';
import { SETLISTS_PATH, type Setlist, slParse, slRename, slSerialize } from './setlists.js';
import { type Effect, type Level, slBack, slClick, slCopy, slDelete, slJog, slMoveItem, slOpen } from './setlist-nav.js';
import { plCur, plReset } from './setlist-play.js';
import type { SongOver } from './over.js';
import { infoForget, infoReset } from './setlist-info.js';
import { barNow, list, pl, sl, store, ui } from './setlist-state.js';

const SAVE_MS = 400;

/** setlists.json, read when Brain switches on. */
export function slLoad(): void {
    let o = slParse(null);
    try { o = slParse(safeRead(SETLISTS_PATH)); } catch { /* none */ }
    store.active = o.active; store.lists = o.lists; store.archived = o.archived;
    infoReset(); plReset(pl); ui.page = 0;
}

export function save(): void { ui.dirtyAt = Date.now(); appState.dirty = true; }

export function slFlush(force: boolean): void {
    if (ui.dirtyAt === 0 || (!force && Date.now() - ui.dirtyAt < SAVE_MS)) return;
    ui.dirtyAt = 0;
    safeWrite(SETLISTS_PATH, slSerialize(store));
}

export const slLevel = (): Level => sl.level;
export const slReturns = (): boolean => sl.ret;
export const slDevBack = (): boolean => sl.devBack;
export function slLeaveDevices(): void { sl.devBack = false; }
export function slSongBack(): void { sl.ret = false; sl.level = 'songs'; }
export function slSongOpened(): void { sl.ret = true; }

export function slOpenTop(): void { libRefresh(); slOpen(sl, store); }

export const pickRows = (): { uuid: string; name: string }[] =>
    (libState()?.rows ?? []).map((r) => ({ uuid: r.id, name: r.name }));

export function slJogIn(d: number): void { slJog(sl, store, pickRows().length, d); }

export function slClickIn(): Effect {
    const e = slClick(sl, store, pickRows());
    if (e.kind === 'changed') save();
    return e;
}

function renameList(l: Setlist): void {
    const te = textEntry();
    if (!te) return;
    te.openTextEntry({ title: '', initialText: l.name,
        onConfirm: (t: string) => { slRename(l, t); save(); }, onCancel: () => { appState.dirty = true; } });
}

export function slButtonIn(b: 'capture' | 'delete' | 'copy'): void {
    let e: Effect = { kind: 'none' };
    if (b === 'delete') e = slDelete(sl, store);
    else if (b === 'copy') e = slCopy(sl, store);
    else {
        const l = sl.level === 'lists' ? store.lists[sl.cur] : list();
        if (l) renameList(l);
    }
    if (e.kind === 'changed') { plReset(pl); save(); }
}

/** Move +/-. True = consumed. */
export function slMoveIn(dir: number): boolean {
    if (sl.level !== 'lists' && sl.level !== 'songs') return false;
    if (slMoveItem(sl, store, dir).kind === 'changed') { plReset(pl); save(); }
    return true;
}

export const slBackIn = (): boolean => slBack(sl);

/* ---- opening a Set's song editor ------------------------------------------ */

/** Click on a song: true = this Set is already open (go straight to its editor). */
export function slEdit(uuid: string): boolean {
    if (uuid === currentSetUuid()) return true;
    ui.pendingEdit = uuid;
    wantSet(uuid);
    return false;
}

/** A Set just loaded: was it the one to edit? */
export function slTakeEdit(): boolean {
    if (!ui.pendingEdit || ui.pendingEdit !== wantedSet()) return false;
    ui.pendingEdit = '';
    return true;
}

/** brainLoad: a Set was loaded. A bar-quantised hand-over starts Brain once it swaps. */
export function slLoaded(): void {
    infoForget(currentSetUuid());
    if (takeBarOpen()) { ui.pendingStart = true; ui.entryBar = barNow(); } else plReset(pl);
}

/** Live was (re)entered: back to the performance screen. */
export function slReset(): void { sl.level = 'off'; sl.confirm = false; sl.ret = false; sl.devBack = false; }

/** Overrides of the liveset entry the open Set is playing as (undefined = none / not from a liveset). */
export function slOverNow(): SongOver | undefined {
    const l = list();
    const i = plCur(pl, l, currentSetUuid());
    return i >= 0 ? l!.songs[i].over : undefined;
}
