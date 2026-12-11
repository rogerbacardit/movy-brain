/* Shared types and helpers of the web-api ops (web-api.ts, -song, -ls). */

import { type BrainSet } from './model.js';
import { type Setlist, type SetlistStore, ARCHIVED_ID } from './setlists.js';

/** Everything the web manager edits. `v` rises by one on every accepted change.
 *  `brains` holds ONE Brain per library Set (key = the Set's id); a setlist is a
 *  list of Sets (songs[].uuid = Set id). */
export interface WebState { v: number; brains: { [setId: string]: BrainSet }; setlists: SetlistStore }

export const ARCHIVED_MSG = 'ARCHIVED is a system liveset';

export const isInt = (v: unknown, lo: number, hi: number): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
export const validSetId = (id: unknown): id is string =>
    typeof id === 'string' && id.length > 0 && id.length <= 64 && id !== '__proto__';
export const brainOf = (st: WebState, id: unknown): BrainSet | undefined =>
    validSetId(id) && Object.prototype.hasOwnProperty.call(st.brains, id) ? st.brains[id] : undefined;

/** Any liveset, ARCHIVED included (undefined while it is still empty/absent). */
export const listOf = (st: WebState, id: unknown): Setlist | undefined =>
    typeof id !== 'string' ? undefined : id === ARCHIVED_ID ? st.setlists.archived : st.setlists.lists.find((l) => l.id === id);

/** A normal liveset, or an error string (ARCHIVED is never edited like one). */
export function normList(st: WebState, id: unknown): Setlist | string {
    if (id === ARCHIVED_ID) return ARCHIVED_MSG;
    return listOf(st, id) ?? 'no such setlist';
}
