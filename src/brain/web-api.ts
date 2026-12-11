/* Brain web manager — the pure operation layer (plans/2026-11-29-brain-web-manager.md,
 * contract: plans/web-manager/api-v2.md).
 *
 * No I/O, no host globals: `snapshot` turns the editable state into a JSON-ready
 * object and `applyOp` applies ONE op from a fixed set, on a copy, through the
 * Brain's own validators and limits (model.ts, setlists.ts). Unknown ops and
 * out-of-range values are rejected, never clamped silently. The caller (the UI
 * tick) owns persistence and the scheduler hand-off. The ops live in
 * web-api-song.ts (Sets, songs, sections) and web-api-ls.ts (livesets). */

import { type BrainSet, type BrainSong, MAX_ORDER, MAX_SONGS, MAX_TRACKS, SCENES, brainParse, brainSerialize, stepBarsOf } from './model.js';
import { type SetlistStore, ARCHIVED_ID, MAX_ARCHIVED, MAX_SETLISTS, MAX_SL_SONGS } from './setlists.js';
import { effSong } from './over.js';
import { type WebState } from './web-api-util.js';
import * as S from './web-api-song.js';
import * as L from './web-api-ls.js';
import * as P from './web-api-step.js';

export type { WebState };
export type WebOp = { op: string; [k: string]: unknown };
export interface OpResult { ok: boolean; state: WebState; error?: string }

export const webStateNew = (brains: { [setId: string]: BrainSet }, setlists: SetlistStore, v = 1): WebState => ({ v, brains, setlists });

type Fn = (st: WebState, op: any) => string | null;
const OPS: { [name: string]: Fn } = {
    songSet: S.songSet, songSteps: S.songSteps, songAdd: S.songAdd, songDel: S.songDel,
    setSceneName: S.setSceneName, setSetColor: S.setSetColor,
    stepBars: P.stepBars, stepAdd: P.stepAdd, stepDel: P.stepDel, stepMove: P.stepMove,
    stepScene: P.stepScene, stepEnd: P.stepEnd, stepMute: P.stepMute, stepIntro: P.stepIntro,
    lsAdd: L.lsAdd, lsDel: L.lsDel, lsRename: L.lsRename, lsClone: L.lsClone, lsSongAdd: L.lsSongAdd, lsSongMove: L.lsSongMove,
    lsSongOver: L.lsSongOver, lsSongReset: L.lsSongReset, lsSongDefault: L.lsSongDefault, lsSongArchive: L.lsSongArchive,
    lsSongRestore: L.lsSongRestore, lsSongDeleteForever: L.lsSongDeleteForever,
    setlistOrder: L.setlistOrder, setlistSongSet: L.setlistSongSet, setlistSongDel: L.setlistSongDel,
};
const ALIAS: { [name: string]: string } = {
    setlistAdd: 'lsAdd', setlistDel: 'lsDel', setlistRename: 'lsRename', setlistSongAdd: 'lsSongAdd', setlistSongMove: 'lsSongMove',
};
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

const stepsView = (s: BrainSong) => s.order.map((scene, i) => ({
    scene, bars: stepBarsOf(s, i), glide: s.stepEnd?.[i]?.glide ?? false, ramp: s.stepEnd?.[i]?.ramp ?? 0,
    mute: s.stepMute?.[i] ?? 0, intro: s.stepIntro === i,
}));

/** JSON-serialisable view of the state (fresh copies, safe to stringify and ship). */
export function snapshot(st: WebState): any {
    const brains: any = {};
    for (const id of Object.keys(st.brains)) {
        const b = brainSerialize(st.brains[id]);
        brains[id] = {
            intro: b.intro,
            sceneNames: b.sceneNames ? b.sceneNames.slice() : new Array(SCENES).fill(''),
            color: b.color ?? -1,
            songs: b.songs.map((s) => ({
                name: s.name, bpm: s.bpm, key: s.key, end: s.end, ramp: s.transitionBars, bridge: s.bridge,
                bars: s.bars, order: s.order.slice(), stepBars: s.stepBars.some((x) => x > 0) ? s.stepBars.slice() : [],
                stepEnd: s.stepEnd ?? [], stepMute: s.stepMute ?? [], stepIntro: s.stepIntro ?? -1,
                steps: stepsView(s),
            })),
        };
    }
    const lsView = (l: { id: string; name: string; songs: any[] }, extra: object) => ({
        id: l.id, name: l.name, ...extra,
        songs: l.songs.map((x) => {
            const o: any = { set: x.uuid, name: x.name };
            if (x.from) o.from = x.from;
            const base = st.brains[x.uuid]?.songs[0];
            if (x.over) {
                o.over = JSON.parse(JSON.stringify(x.over));
                if (base) { const e = effSong(base, x.over); o.eff = { bpm: e.bpm, key: e.key, end: e.end, steps: stepsView(e) }; }
            }
            return o;
        }),
    });
    return {
        v: st.v,
        limits: { livesets: MAX_SETLISTS, livesetSongs: MAX_SL_SONGS, sections: MAX_ORDER, tracks: MAX_TRACKS,
            scenes: SCENES, setSongs: MAX_SONGS, archived: MAX_ARCHIVED },
        brains,
        setlists: [
            ...st.setlists.lists.map((l) => lsView(l, { active: l.id === st.setlists.active })),
            lsView(st.setlists.archived ?? { id: ARCHIVED_ID, name: 'ARCHIVED', songs: [] }, { active: false, archived: true }),
        ],
    };
}

const fail = (state: WebState, error: string): OpResult => ({ ok: false, state, error });

function clone(st: WebState): WebState {
    const brains: { [id: string]: BrainSet } = {};
    for (const id of Object.keys(st.brains)) brains[id] = brainParse(JSON.parse(JSON.stringify(brainSerialize(st.brains[id]))));
    return { v: st.v, brains, setlists: JSON.parse(JSON.stringify(st.setlists)) };
}

/** Apply `op` to a copy of `state`. On success the copy comes back with `v` + 1 (or
 *  the same `v` when the op changed nothing); on failure the original, untouched. */
export function applyOp(state: WebState, op: WebOp): OpResult {
    if (!op || typeof op !== 'object' || typeof op.op !== 'string') return fail(state, 'bad op');
    const name = has(ALIAS, op.op) ? ALIAS[op.op] : op.op;
    if (!has(OPS, name)) return fail(state, 'unknown op');
    const next = clone(state);
    const err = OPS[name](next, op);
    if (err) return fail(state, err);
    if (JSON.stringify(snapshot({ ...next, v: 0 })) !== JSON.stringify(snapshot({ ...state, v: 0 }))) next.v = state.v + 1;
    return { ok: true, state: next };
}

