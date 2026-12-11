/* Web ops on livesets (setlists.json): list CRUD, songs, per-liveset overrides and
 * the ARCHIVED system liveset (plans/web-manager/api-v2.md). */

import {
    type Setlist, MAX_ARCHIVED, MAX_SETLISTS, MAX_SL_SONGS, NAME_LEN, archivedOf, slAdd, slAddSong, slDuplicate,
    slMove, slRemove, slRemoveSong, slSongCopy,
} from './setlists.js';
import { KEYS } from './model.js';
import { OVER_FIELDS, type SongOver, bpmOk, effSong, overStepsCheck } from './over.js';
import { type WebState, isInt, normList, validSetId } from './web-api-util.js';

function nameOf(v: unknown): string | null {
    if (typeof v !== 'string' || !v.trim()) return null;
    return v.trim().toUpperCase();
}

export function lsAdd(st: WebState, op: any): string | null {
    let name: string | null = null;
    if (op.name !== undefined) {
        name = nameOf(op.name);
        if (name === null) return 'name must be a non-empty string';
        if (name.length > NAME_LEN) return 'name too long';
    }
    const i = slAdd(st.setlists);
    if (i < 0) return 'too many setlists';
    if (name) st.setlists.lists[i].name = name;
    return null;
}

export function lsDel(st: WebState, op: any): string | null {
    const l = normList(st, op.list);
    if (typeof l === 'string') return l;
    slRemove(st.setlists, st.setlists.lists.indexOf(l));
    return null;
}

export function lsRename(st: WebState, op: any): string | null {
    const l = normList(st, op.list);
    if (typeof l === 'string') return l;
    const n = nameOf(op.name);
    if (n === null) return 'name must be a non-empty string';
    if (n.length > NAME_LEN) return 'name too long';
    l.name = n;
    return null;
}

export function lsClone(st: WebState, op: any): string | null {
    const l = normList(st, op.list);
    if (typeof l === 'string') return l;
    return slDuplicate(st.setlists, st.setlists.lists.indexOf(l)) < 0 ? 'too many setlists' : null;
}

export function lsSongAdd(st: WebState, op: any): string | null {
    const l = normList(st, op.list);
    if (typeof l === 'string') return l;
    if (!validSetId(op.set)) return 'bad set id';
    if (l.songs.length >= MAX_SL_SONGS) return 'setlist is full';
    const at = op.at === undefined ? l.songs.length : op.at;
    if (!isInt(at, 0, l.songs.length)) return 'song index out of range';
    slAddSong(l, op.set, typeof op.name === 'string' ? op.name : '');
    if (at < l.songs.length - 1) l.songs.splice(at, 0, l.songs.pop()!);
    return null;
}

/** `dir` (-1/+1 swap) or `to` (new index, drag and drop). */
export function lsSongMove(st: WebState, op: any): string | null {
    const l = normList(st, op.list);
    if (typeof l === 'string') return l;
    if (!isInt(op.song, 0, l.songs.length - 1)) return 'song index out of range';
    if (op.to !== undefined) {
        if (!isInt(op.to, 0, l.songs.length - 1)) return 'song index out of range';
        l.songs.splice(op.to, 0, l.songs.splice(op.song, 1)[0]);
        return null;
    }
    if (op.dir !== -1 && op.dir !== 1) return 'dir must be -1 or 1';
    return slMove(l.songs, op.song, op.dir) < 0 ? 'song cannot move that way' : null;
}

function entryOf(st: WebState, op: any) {
    const l = normList(st, op.list);
    if (typeof l === 'string') return l;
    if (!isInt(op.song, 0, l.songs.length - 1)) return 'song index out of range';
    return { l, e: l.songs[op.song] };
}

/** field = bpm|key|end|steps; value null unsets it. */
export function lsSongOver(st: WebState, op: any): string | null {
    const f = entryOf(st, op);
    if (typeof f === 'string') return f;
    const f2 = op.field, v = op.value;
    if (typeof f2 !== 'string' || !OVER_FIELDS.includes(f2)) return 'bad override field';
    const o: any = { ...f.e.over };
    if (v === null) delete o[f2];
    else if (f2 === 'bpm') { if (!bpmOk(v)) return 'bpm out of range'; o.bpm = Math.round(v * 10) / 10; }
    else if (f2 === 'key') { if (typeof v !== 'string' || !KEYS.includes(v)) return 'unknown key'; o.key = v; }
    else if (f2 === 'end') { if (v !== 'stop' && v !== 'next' && v !== 'transition') return 'unknown end mode'; o.end = v; }
    else { const s = overStepsCheck(v); if (typeof s === 'string') return s; o.steps = s; }
    if (Object.keys(o).length) f.e.over = o as SongOver; else delete f.e.over;
    return null;
}

export function lsSongReset(st: WebState, op: any): string | null {
    const f = entryOf(st, op);
    if (typeof f === 'string') return f;
    delete f.e.over;
    return null;
}

/** The liveset entry's effective song becomes the Set's default (its first Brain song); the entry's overrides are dropped. */
export function lsSongDefault(st: WebState, op: any): string | null {
    const f = entryOf(st, op);
    if (typeof f === 'string') return f;
    const b = st.brains[f.e.uuid];
    if (!b || b.songs.length === 0) return 'set has no song';
    if (!f.e.over) return null;
    b.songs[0] = effSong(b.songs[0], f.e.over);
    delete f.e.over;
    return null;
}

export function lsSongArchive(st: WebState, op: any): string | null {
    const f = entryOf(st, op);
    if (typeof f === 'string') return f;
    const a = archivedOf(st.setlists);
    if (a.songs.length >= MAX_ARCHIVED) return 'archive is full';
    const e = slSongCopy(f.e);
    e.from = f.l.name.slice(0, NAME_LEN);
    slRemoveSong(f.l, op.song);
    a.songs.push(e);
    return null;
}

/** ARCHIVED song `song` back into liveset `to` (default: the one named like its `from`). */
export function lsSongRestore(st: WebState, op: any): string | null {
    const a = st.setlists.archived;
    if (!a || !isInt(op.song, 0, a.songs.length - 1)) return 'no such song';
    const e = a.songs[op.song];
    let l: Setlist | string | undefined;
    if (op.to !== undefined) l = normList(st, op.to);
    else l = st.setlists.lists.find((x) => x.name === e.from);
    if (!l) return 'no target liveset';
    if (typeof l === 'string') return l;
    if (l.songs.length >= MAX_SL_SONGS) return 'setlist is full';
    a.songs.splice(op.song, 1);
    delete e.from;
    l.songs.push(e);
    return null;
}

export function lsSongDeleteForever(st: WebState, op: any): string | null {
    const a = st.setlists.archived;
    if (!a || !isInt(op.song, 0, a.songs.length - 1)) return 'no such song';
    a.songs.splice(op.song, 1);
    return null;
}

/* legacy setlist* ops that are not aliases */

export function setlistOrder(st: WebState, op: any): string | null {
    const l = normList(st, op.list);
    if (typeof l === 'string') return l;
    const n = l.songs.length;
    if (!Array.isArray(op.order) || op.order.length !== n) return 'order must list every song once';
    const seen = new Set<number>();
    for (const i of op.order) {
        if (!isInt(i, 0, n - 1) || seen.has(i)) return 'order must be a permutation';
        seen.add(i);
    }
    l.songs = op.order.map((i: number) => l.songs[i]);
    return null;
}

export function setlistSongSet(st: WebState, op: any): string | null {
    const l = normList(st, op.list);
    if (typeof l === 'string') return l;
    if (!isInt(op.song, 0, Math.min(l.songs.length, MAX_SL_SONGS - 1))) return 'song index out of range';
    if (typeof op.set !== 'string' || !op.set || op.set.length > 64) return 'bad set id';
    const name = typeof op.name === 'string' ? op.name.slice(0, 48) : '';
    if (op.song === l.songs.length) l.songs.push({ uuid: op.set, name });   // one past the end appends
    else {
        const old = l.songs[op.song];
        l.songs[op.song] = { uuid: op.set, name: name || (old.uuid === op.set ? old.name : '') };
        if (old.uuid === op.set && old.over) l.songs[op.song].over = old.over;   // another Set: overrides no longer apply
    }
    return null;
}

export function setlistSongDel(st: WebState, op: any): string | null {
    const l = normList(st, op.list);
    if (typeof l === 'string') return l;
    if (!isInt(op.song, 0, l.songs.length - 1)) return 'song index out of range';
    slRemoveSong(l, op.song);
    return null;
}
