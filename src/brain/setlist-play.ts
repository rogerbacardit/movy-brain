/* Playing a setlist: arming songs that live in OTHER Sets, as a pure state
 * machine (no engine, no clock — setlist-live.ts feeds it and runs its answers).
 *
 *   arm      a pad on a song of another Set: `set preload <uuid>` right away
 *            (the engine builds that Set's chains off the audio thread). Shift
 *            = also enter at the next bar. The same pad again disarms.
 *   handoff  the scheduler says the song is over (end mode next / transition,
 *            after the ramp): the target is the armed song, else the next one
 *            of the setlist. It becomes DUE.
 *   tick     a due target opens as soon as the engine says `spre=<uuid>:1`;
 *            `set open <uuid> bar` then lands it on the bar line at its own
 *            tempo. Not ready yet: it keeps waiting (the current Set keeps
 *            playing); after WAIT_MS it opens anyway rather than block the show.
 * A song of the CURRENT Set is not handled here: it is an ordinary Brain song. */

import type { Setlist } from './setlists.js';

export const WAIT_MS = 8000;

export interface Pl {
    armed: number;      // setlist index armed by hand, -1 = none
    due: boolean;       // enter `target` as soon as it is ready
    target: number;     // setlist index to enter
    dueAt: number;      // when it became due (ms)
    asked: string;      // uuid whose preload was last requested
    cur: number;        // setlist index last entered, -1 = unknown
}

export type PlAct =
    | { kind: 'preload'; uuid: string }
    | { kind: 'unpreload' }
    | { kind: 'open'; uuid: string; idx: number }
    | { kind: 'local' };           // the song is in the current Set: Brain's own pick

export const plNew = (): Pl => ({ armed: -1, due: false, target: -1, dueAt: 0, asked: '', cur: -1 });

/** Index of the song playing: the one last entered if still current, else the first with this Set. */
export function plCur(pl: Pl, l: Setlist | null, curUuid: string): number {
    if (!l) return -1;
    if (pl.cur >= 0 && l.songs[pl.cur]?.uuid === curUuid) return pl.cur;
    return l.songs.findIndex((s) => s.uuid === curUuid);
}

/** Setlist index the next handoff goes to: the armed song, else the one after the current. */
export function plTarget(pl: Pl, l: Setlist | null, curUuid: string): number {
    if (!l) return -1;
    if (pl.armed >= 0 && pl.armed < l.songs.length) return pl.armed;
    const n = plCur(pl, l, curUuid) + 1;
    return n > 0 && n < l.songs.length ? n : -1;
}

/** A song pad was pressed. */
export function plArm(pl: Pl, l: Setlist | null, idx: number, curUuid: string, shift: boolean, now: number): PlAct[] {
    const s = l?.songs[idx];
    if (!l || !s) return [];
    if (s.uuid === curUuid) {
        const had = pl.armed >= 0 || pl.due;
        pl.armed = -1; pl.due = false;
        return had ? [{ kind: 'unpreload' }, { kind: 'local' }] : [{ kind: 'local' }];
    }
    if (pl.armed === idx && !shift) {
        pl.armed = -1; pl.due = false; pl.asked = '';
        return [{ kind: 'unpreload' }];
    }
    pl.armed = idx; pl.target = idx; pl.due = shift; pl.dueAt = now;
    const out: PlAct[] = [];
    if (pl.asked !== s.uuid) { pl.asked = s.uuid; out.push({ kind: 'preload', uuid: s.uuid }); }
    return out;
}

/** Keep the preload warm for what is likely next: the armed song, else the next one. Returns the request, if any. */
export function plWarm(pl: Pl, l: Setlist | null, curUuid: string): PlAct | null {
    const t = plTarget(pl, l, curUuid);
    const s = t >= 0 ? l!.songs[t] : null;
    if (!s || s.uuid === curUuid || pl.asked === s.uuid) return null;
    pl.asked = s.uuid;
    return { kind: 'preload', uuid: s.uuid };
}

/** The scheduler finished the song: the target becomes due. */
export function plHandoff(pl: Pl, l: Setlist | null, curUuid: string, now: number): void {
    const t = plTarget(pl, l, curUuid);
    if (t < 0) return;
    pl.target = t; pl.due = true; pl.dueAt = now;
}

/** Per tick. `spre` = the engine's `spre` field ('' / `<uuid>:<0|1>`). */
export function plTick(pl: Pl, l: Setlist | null, spre: string, now: number): PlAct | null {
    if (!pl.due) return null;
    const s = l?.songs[pl.target];
    if (!s) { pl.due = false; return null; }
    if (spre === s.uuid + ':1' || now - pl.dueAt >= WAIT_MS) {
        pl.due = false; pl.armed = -1; pl.cur = pl.target; pl.asked = '';
        return { kind: 'open', uuid: s.uuid, idx: pl.target };
    }
    if (pl.asked !== s.uuid) { pl.asked = s.uuid; return { kind: 'preload', uuid: s.uuid }; }
    return null;
}

/** Setlist songs were reordered / removed: drop what can no longer be trusted. */
export function plReset(pl: Pl): void { Object.assign(pl, plNew()); }
