/* What the SETLISTS screens show: ListVMs for renderer/brain-view.ts. */

import { currentSetUuid } from '../seq/set-session.js';
import type { BrainSet } from './model.js';
import type { ListVM } from './live.js';
import { MAX_SETLISTS, MAX_SL_SONGS } from './setlists.js';
import { plCur } from './setlist-play.js';
import { infoOf, infoText, nameOf } from './setlist-info.js';
import { list, pl, sl, store } from './setlist-state.js';
import { pickRows } from './setlist-live.js';
import { platform } from '../platform/index.js';
import { webLine } from './web-line.js';

export function slListVM(live: BrainSet): ListVM | null {
    const cur = currentSetUuid();
    if (sl.level === 'lists') {
        const rows = store.lists.map((l) => (l.id === store.active ? '> ' : '') + l.name);
        const right = store.lists.map((l) => String(l.songs.length));
        if (store.lists.length < MAX_SETLISTS) rows.push('[NEW]');
        rows.push('[THIS SET]', '[DEVICES]');
        const del = sl.confirm ? store.lists[sl.cur] : undefined;
        return { title: 'SETLISTS', right: store.lists.length + '/' + MAX_SETLISTS, rows, rowsRight: right, sel: sl.cur,
            detail: webLine(platform.webInfo()), footer: [], confirm: del ? 'DELETE ' + del.name + '?' : '' };
    }
    const l = list();
    if (!l) return null;
    if (sl.level === 'songs') {
        const at = plCur(pl, l, cur);
        const rows = l.songs.map((s, i) => (i + 1) + ' ' + nameOf(s.uuid, s.name) + (i === pl.armed ? ' NEXT' : i === at ? ' >' : ''));
        const open = { bpm: live.songs[0]?.bpm ?? 0, key: live.songs[0]?.key ?? '', scene: -1 };
        const right = l.songs.map((s) => infoText(s.uuid === cur ? open : infoOf(s.uuid)));
        if (l.songs.length < MAX_SL_SONGS) rows.push('[ADD]');
        return { title: l.name, right: l.songs.length + '/' + MAX_SL_SONGS, rows, rowsRight: right, sel: sl.sel,
            detail: '', footer: [], confirm: '' };
    }
    const pick = pickRows();
    return { title: 'ADD SET', right: pick.length + ' SETS', rows: pick.map((p) => p.name), sel: sl.pick,
        detail: '', footer: [], confirm: '' };
}
