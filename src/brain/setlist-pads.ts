/* Live setlists — playback: the top-row pads are the active setlist's songs
 * (7 per page, pads 24-30; the arrows turn the page). See setlist-play.ts for
 * the arming rules. A song of the open Set is an ordinary Brain song (its first). */

import { seqState } from '../seq/state.js';
import { currentSetUuid } from '../seq/set-session.js';
import { wantSetAtBar } from '../seq/set-source.js';
import { cancelPreload, preloadSet } from '../seq/set-preload.js';
import { C_BLACK, C_GREEN, C_WHITE } from '../seq/colors.js';
import type { Sched } from './sched.js';
import { type PlAct, plArm, plCur, plHandoff, plTarget, plTick, plWarm } from './setlist-play.js';
import { infoOf, nameOf } from './setlist-info.js';
import { list, pl, ui } from './setlist-state.js';
import { slFlush } from './setlist-live.js';

const DIM = 99;
export const PAGE = 7;

export function slPadsOn(): boolean { const l = list(); return !!l && l.songs.length > 0; }

function act(a: PlAct): boolean {
    if (a.kind === 'preload') preloadSet(a.uuid);
    else if (a.kind === 'unpreload') cancelPreload();
    else if (a.kind === 'open') { ui.entryScene = infoOf(a.uuid).scene; wantSetAtBar(a.uuid, ui.entryScene); }
    return a.kind === 'local';
}

/** A pad of the top row (0-6). True = the song is in the open Set: Brain picks its own song 0. */
export function slPadPress(i: number, shift: boolean, st: Sched): boolean {
    return slArm(ui.page * PAGE + i, shift, st);
}

/** Song of the setlist the previous / next pad (d = -1 / +1) goes to, -1 = none. */
export function slStepIdx(d: number): number {
    const l = list();
    if (!l) return -1;
    const base = pl.armed >= 0 ? pl.armed : plCur(pl, l, currentSetUuid());
    const n = base + d;
    return base >= 0 && n >= 0 && n < l.songs.length ? n : -1;
}

/** Previous / next song: arms it like its pad and shows its page. True = same as slPadPress. */
export function slStep(d: number, shift: boolean, st: Sched): boolean {
    const n = slStepIdx(d);
    if (n < 0) return false;
    ui.page = Math.floor(n / PAGE);
    return slArm(n, shift, st);
}

function slArm(idx: number, shift: boolean, st: Sched): boolean {
    let local = false;
    for (const a of plArm(pl, list(), idx, currentSetUuid(), shift, Date.now())) local = act(a) || local;
    if (pl.armed >= 0) st.armed = -1;
    return local;
}

export function slPage(d: number): void {
    const l = list();
    if (l) ui.page = Math.max(0, Math.min(Math.floor((l.songs.length - 1) / PAGE), ui.page + d));
}

export const slPageNow = (): number => ui.page;
export function slPages(): number { const l = list(); return l ? Math.max(1, Math.ceil(l.songs.length / PAGE)) : 1; }

/** LED colour of a pad on the Live screen, -1 = not a setlist pad. */
export function slPadColor(i: number): number {
    const l = list();
    if (!l) return -1;
    if (i < 24 || i >= 24 + PAGE) return -1;
    const idx = ui.page * PAGE + i - 24;
    if (idx >= l.songs.length) return C_BLACK;
    if (idx === pl.armed) return C_WHITE;
    return idx === plCur(pl, l, currentSetUuid()) ? C_GREEN : DIM;
}

/** Before each bar: tell the scheduler whether the next song lives in another Set. */
export function slSync(st: Sched): void {
    const l = list(), cur = currentSetUuid();
    const t = plTarget(pl, l, cur), s = t >= 0 ? l!.songs[t] : null;
    if (!s || s.uuid === cur) { st.foreign = -1; st.foreignArmed = false; return; }
    st.foreign = Math.round(infoOf(s.uuid).bpm * 100);
    st.foreignArmed = pl.armed === t;
    const w = plWarm(pl, l, cur);
    if (w) act(w);
}

/** The scheduler finished the song and the next one is in another Set. */
export function slHandoff(): void { plHandoff(pl, list(), currentSetUuid(), Date.now()); }

/** Every tick. True = Brain must start the new Set's song from step 1 now. */
export function slTick(bar: number, playing: boolean): boolean {
    slFlush(false);
    const a = plTick(pl, list(), seqState.setPreload, Date.now());
    if (a) act(a);
    if (!playing) ui.pendingStart = false;
    if (ui.pendingStart && bar >= ui.entryBar) { ui.pendingStart = false; return true; }
    return false;
}

/** The scene the engine started with the last hand-over's swap (-1 = none). */
export const slEntryScene = (): number => ui.entryScene;

/** Name of the song the next handoff goes to ('' = none). */
export function slTargetName(): string {
    const l = list(), t = plTarget(pl, l, currentSetUuid());
    return t >= 0 ? nameOf(l!.songs[t].uuid, l!.songs[t].name) : '';
}

export function slArmedName(): string {
    const l = list(), s = l?.songs[pl.armed];
    return s ? nameOf(s.uuid, s.name) : '';
}
