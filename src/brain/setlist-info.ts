/* What a setlist row shows about a Set: its name, BPM and key.
 *
 * The name comes from the Set library's list (the Sets page's source); BPM and
 * key from the Set's own ui-state.json (its first Brain song). That file can be
 * big, so it is read at most once per Set and cached: a row that is on screen
 * costs a Map lookup. The OPEN Set is never read — its live Brain data is
 * passed in, so an edit shows at once. */

import { readUiBlob } from '../seq/persist-store.js';
import { libState } from '../seq/sets-lib.js';

export interface SetInfo { bpm: number; key: string; scene: number }   // scene: song 1's first step, -1 = unknown

const cache = new Map<string, SetInfo>();

export function infoReset(): void { cache.clear(); }
export function infoForget(uuid: string): void { cache.delete(uuid); }

/** BPM + key of the Set's first Brain song ({0, ''} when none or unreadable). */
export function infoOf(uuid: string): SetInfo {
    let i = cache.get(uuid);
    if (i) return i;
    i = { bpm: 0, key: '', scene: -1 };
    try {
        const raw = readUiBlob(uuid);
        const s = raw ? JSON.parse(raw)?.brain?.songs?.[0] : null;
        if (s && typeof s === 'object') {
            i = { bpm: typeof s.bpm === 'number' && s.bpm > 0 ? s.bpm : 0, key: typeof s.key === 'string' ? s.key.slice(0, 3) : '',
                scene: Number.isInteger(s.order?.[0]) && s.order[0] >= 0 ? s.order[0] : -1 };
        }
    } catch { /* no info */ }
    cache.set(uuid, i);
    return i;
}

/** The Set's name in the library, or `fallback` (a deleted Set keeps its saved name). */
export function nameOf(uuid: string, fallback: string): string {
    const r = libState()?.rows.find((x) => x.id === uuid);
    return r ? r.name : fallback;
}

/** "120 AM", "98", "-" — the right-hand text of a row. */
export function infoText(i: SetInfo): string {
    return (i.bpm > 0 ? String(Math.round(i.bpm)) : '-') + (i.key ? ' ' + i.key : '');
}
