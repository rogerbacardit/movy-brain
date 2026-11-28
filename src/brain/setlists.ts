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

export const SETLISTS_PATH = '/data/UserData/schwung/modules/tools/movy/setlists.json';
export const SETLISTS_VERSION = 1;
export const MAX_SETLISTS = 16;
export const MAX_SL_SONGS = 32;
export const NAME_LEN = 12;

export interface SlSong { uuid: string; name: string }
export interface Setlist { id: string; name: string; songs: SlSong[] }
export interface SetlistStore { active: string; lists: Setlist[] }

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
        const songs: SlSong[] = [];
        for (const s of Array.isArray(l.songs) ? l.songs : []) {
            const uuid = str(s?.uuid, 64);
            if (uuid && songs.length < MAX_SL_SONGS) songs.push({ uuid, name: str(s.name, 48) });
        }
        out.lists.push({ id, name: str(l.name, NAME_LEN) || 'SETLIST', songs });
    }
    const a = str(o.active, 24);
    out.active = out.lists.some((l) => l.id === a) ? a : '';
    return out;
}

export function slSerialize(st: SetlistStore): string {
    return JSON.stringify({ v: SETLISTS_VERSION, active: st.active, lists: st.lists });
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
    st.lists.splice(i + 1, 0, { id: slUniqueId(ids), name: base + ' ' + n, songs: l.songs.map((s) => ({ ...s })) });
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
