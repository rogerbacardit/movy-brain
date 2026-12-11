/* Live setlists (concerts) — a global, ordered list of Sets, as plain data.
 *
 * One song of a concert = one Movy Set (its Brain song is the Set's first). A
 * setlist only names the Sets and their order. Global like devices.json (a
 * concert is not part of any one Set): setlists.json sits next to it, and
 * records which setlist is the active one.
 *
 *   { "v": 1, "active": "<id>", "lists": [
 *       { "id": "<id>", "name": "TOUR", "songs": [ { "uuid": "<set uuid>", "name": "NIGHT DRIVE" } ] } ] }
 *
 * `name` is a fallback for a Set that was deleted since. Pure: parse, serialise
 * and the list operations; the file is read and written in setlist-live.ts. */

import { type SongOver, overNorm } from './over.js';

export const SETLISTS_PATH = '/data/UserData/schwung/modules/tools/movy/setlists.json';
export const SETLISTS_VERSION = 1;
export const MAX_SETLISTS = 16;
export const MAX_SL_SONGS = 32;
export const NAME_LEN = 12;

export const ARCHIVED_ID = 'archived';
export const MAX_ARCHIVED = 512;   // safety cap only; the design has no limit

/** `over` = overrides on the Set's Brain song (over.ts); `from` = origin liveset name (ARCHIVED only). */
export interface SlSong { uuid: string; name: string; over?: SongOver; from?: string }
export interface Setlist { id: string; name: string; songs: SlSong[] }
/** `archived` is the ARCHIVED system liveset: kept out of `lists` so the Move's screens and the 16-limit never see it. */
export interface SetlistStore { active: string; lists: Setlist[]; archived?: Setlist }

export const slSongCopy = (s: SlSong): SlSong => JSON.parse(JSON.stringify(s));
export const archivedOf = (st: SetlistStore): Setlist =>
    st.archived ?? (st.archived = { id: ARCHIVED_ID, name: 'ARCHIVED', songs: [] });

export const slStoreNew = (): SetlistStore => ({ active: '', lists: [] });

const str = (v: unknown, n: number): string => (typeof v === 'string' ? v.slice(0, n) : '');

/** Tolerant reader: anything unusable (or from a newer version) = no setlists. */
export function slParse(raw: string | null | undefined): SetlistStore {
    const out = slStoreNew();
    if (!raw) return out;
    let o: any;
    try { o = JSON.parse(raw); } catch { return out; }
    if (!o || o.v !== SETLISTS_VERSION || !Array.isArray(o.lists)) return out;
    const ids = new Set<string>();
    for (const l of o.lists) {
        if (out.lists.length >= MAX_SETLISTS || !l || typeof l !== 'object') continue;
        let id = str(l.id, 24);
        if (!id || ids.has(id)) id = slUniqueId(ids);
        ids.add(id);
        const songs = songsParse(l.songs, MAX_SL_SONGS);
        out.lists.push({ id, name: str(l.name, NAME_LEN) || 'SETLIST', songs });
    }
    if (o.archived && Array.isArray(o.archived.songs)) {
        const songs = songsParse(o.archived.songs, MAX_ARCHIVED);
        if (songs.length) out.archived = { id: ARCHIVED_ID, name: 'ARCHIVED', songs };
    }
    const a = str(o.active, 24);
    out.active = out.lists.some((l) => l.id === a) ? a : '';
    return out;
}

function songsParse(raw: unknown, max: number): SlSong[] {
    const songs: SlSong[] = [];
    for (const s of Array.isArray(raw) ? raw : []) {
        const uuid = str(s?.uuid, 64);
        if (!uuid || songs.length >= max) continue;
        const e: SlSong = { uuid, name: str(s.name, 48) };
        const over = overNorm(s.over), from = str(s.from, NAME_LEN);
        if (over) e.over = over;
        if (from) e.from = from;
        songs.push(e);
    }
    return songs;
}

export function slSerialize(st: SetlistStore): string {
    const o: any = { v: SETLISTS_VERSION, active: st.active, lists: st.lists };
    if (st.archived && st.archived.songs.length) o.archived = { songs: st.archived.songs };
    return JSON.stringify(o);
}

function slUniqueId(used: Set<string>): string {
    let n = used.size + 1;
    while (used.has('sl' + n)) n++;
    return 'sl' + n;
}

const clampName = (s: string): string => s.trim().slice(0, NAME_LEN);

/** A new empty setlist "SETLIST n". Returns its index, -1 when full. */
export function slAdd(st: SetlistStore): number {
    if (st.lists.length >= MAX_SETLISTS) return -1;
    const ids = new Set(st.lists.map((l) => l.id));
    const names = new Set(st.lists.map((l) => l.name));
    let n = st.lists.length + 1;
    while (names.has('SETLIST ' + n)) n++;
    st.lists.push({ id: slUniqueId(ids), name: 'SETLIST ' + n, songs: [] });
    return st.lists.length - 1;
}

/** Copy of list `i`, right after it ("NAME 2"). Returns its index, -1 when full / bad. */
export function slDuplicate(st: SetlistStore, i: number): number {
    const l = st.lists[i];
    if (!l || st.lists.length >= MAX_SETLISTS) return -1;
    const ids = new Set(st.lists.map((x) => x.id));
    const base = l.name.replace(/ \d+$/, '').slice(0, NAME_LEN - 2);
    let n = 2;
    while (st.lists.some((x) => x.name === base + ' ' + n)) n++;
    st.lists.splice(i + 1, 0, { id: slUniqueId(ids), name: base + ' ' + n, songs: l.songs.map(slSongCopy) });
    return i + 1;
}

export function slRemove(st: SetlistStore, i: number): void {
    const l = st.lists[i];
    if (!l) return;
    st.lists.splice(i, 1);
    if (st.active === l.id) st.active = '';
}

export function slRename(l: Setlist, name: string): void {
    const n = clampName(name);
    if (n) l.name = n;
}

/** Add a Set at the end. Returns its index, -1 when full. */
export function slAddSong(l: Setlist, uuid: string, name: string): number {
    if (l.songs.length >= MAX_SL_SONGS) return -1;
    l.songs.push({ uuid, name: name.slice(0, 48) });
    return l.songs.length - 1;
}

export function slRemoveSong(l: Setlist, i: number): void {
    if (i >= 0 && i < l.songs.length) l.songs.splice(i, 1);
}

/** Swap item `i` with its neighbour (`dir` -1 earlier / +1 later) in any array. Returns the new index, -1 = no move. */
export function slMove<T>(a: T[], i: number, dir: number): number {
    const j = i + dir;
    if (i < 0 || i >= a.length || j < 0 || j >= a.length) return -1;
    const t = a[i]; a[i] = a[j]; a[j] = t;
    return j;
}

export const slActive = (st: SetlistStore): Setlist | null => st.lists.find((l) => l.id === st.active) ?? null;
