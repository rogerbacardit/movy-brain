/* The real WebCtx for brain/web-service.ts: wires the live Brain, the setlist store
 * and the platform together. Kept apart so web-service.ts stays testable with fakes. */

import { platform } from '../platform/index.js';
import { currentSetUuid } from '../seq/set-session.js';
import { libState } from '../seq/sets-lib.js';
import { uuidToUiStatePath } from '../seq/set-context.js';
import { brainData, brainEnabled, brainWebApply, brainWebEditing, brainWebPlaying } from './live.js';
import { SETLISTS_PATH, type SetlistStore, slParse, slSerialize } from './setlists.js';
import { safeRead, safeWrite } from './safe-file.js';
import { store, pl, ui, list } from './setlist-state.js';
import { plCur, plReset } from './setlist-play.js';
import { seqState } from '../seq/state.js';
import { seqCmd } from '../seq/engine.js';
import { appState } from '../app/state.js';
import { type WebCtx, webServiceTick } from './web-service.js';
import type { KitsCtx } from './web-kits.js';
import type { PadCtx } from './web-pad.js';
import type { GenCtx } from './web-gen.js';
import { makeCtx } from './web-make-bind.js';
import { componentPort } from '../track/registry.js';
import { moduleReadKey } from '../chain/config.js';
import { favs, favToggleSaved } from '../midi/ext-kits.js';
import { listFavorites } from '../model/kit-favorites.js';
import { extBaseForget } from '../midi/ext-param.js';
import { seqToast } from '../seq/render.js';
import { beginGesture } from '../undo/edit.js';
import { setChainParam } from '../chain/set-param.js';
import { recordParamOp } from '../undo/record.js';

/* Brain off: setlist-live's store is not loaded, so the file is the truth (and we write it). */
let fileRaw = '', fileStore: SetlistStore = slParse(null);

function setlists(): SetlistStore {
    if (brainEnabled()) return store;
    const raw = safeRead(SETLISTS_PATH) ?? '';
    if (raw !== fileRaw) { fileRaw = raw; fileStore = slParse(raw); }
    return fileStore;
}

function setSetlists(s: SetlistStore): boolean {
    if (brainEnabled()) {          // the UI's own store, saved by its own debounced flush
        store.active = s.active; store.lists = s.lists; store.archived = s.archived;
        plReset(pl); ui.dirtyAt = Date.now(); appState.dirty = true;
        return true;
    }
    const out = slSerialize(s);
    if (!safeWrite(SETLISTS_PATH, out)) return false;
    fileRaw = out; fileStore = slParse(out);
    return true;
}

/** The liveset entry that is playing (Brain on + transport running), or null. */
function nowPlaying(): { list: string; pos: number } | null {
    const l = list();
    if (!l || !brainEnabled() || !seqState.playing) return null;
    const pos = plCur(pl, l, currentSetUuid());
    return pos >= 0 ? { list: l.id, pos } : null;
}

/** The first KB of a file as text ('' when it cannot be read). */
function head(path: string): string {
    const f = std.open(path, 'rb');
    if (!f) return '';
    try {
        const b = new ArrayBuffer(1024), n = f.read(b, 0, 1024);
        return String.fromCharCode(...new Uint8Array(b, 0, Math.max(0, n)));
    } finally { f.close(); }
}

/* Track 1's synth, for the /kits page. */
const kits: KitsCtx = {
    get: (k) => componentPort(0, 'synth').getParam('synth:' + k),
    set: (k, v) => { componentPort(0, 'synth').setParam('synth:' + k, v); },
    moduleId: () => String(componentPort(0, 'synth').getParam(moduleReadKey('synth')) || ''),
    readdir: (p) => { try { return os.readdir(p)[0] ?? []; } catch { return []; } },
    isDir: (p) => { try { return (os.stat(p)[0].mode & 0xF000) === 0x4000; } catch { return false; } },
    head,
    favs: () => listFavorites(favs(), 'dr32'),
    favToggle: (key) => favToggleSaved('dr32', key),
    loaded: (name) => {
        extBaseForget({ track: 0, componentKey: 'synth' });
        seqToast(('T1 ' + name).slice(0, 26));
        appState.dirty = true;
    },
};

/* Track 1's focused DR32 pad, for the panel of the /kits page. */
const pad: PadCtx = {
    getMany: (ks) => componentPort(0, 'synth').getMany(ks.map((k) => 'synth:' + k)),
    set: (k, v) => { componentPort(0, 'synth').setParam('synth:' + k, v); appState.dirty = true; },
    edit: (k, v, old, label) => {           // like a knob turn: one drag is one undo
        beginGesture('webpad:' + k, 'EDIT', 'T1 ' + label, false);
        setChainParam(componentPort(0, 'synth'), 'synth:' + k, v, old);
        appState.dirty = true;
    },
};

/* RithmGen on any track, for the same page. A MIDI FX is reached through its track's port. */
const gen: GenCtx = {
    getMany: (t, ks) => componentPort(t, 'midi_fx1').getMany(ks),
    edit: (t, k, v, old) => {
        beginGesture('webgen:' + t + k, 'EDIT', 'T' + (t + 1) + ' RITHMGEN', false);
        setChainParam(componentPort(t, 'midi_fx1'), k, v, old);
        appState.dirty = true;
    },
    editWhole: (t, ck, k, v, was, now) => {
        beginGesture('webgen:' + t + k, 'EDIT', 'T' + (t + 1) + ' RITHMGEN', false);
        recordParamOp(t, ck + ':state', was, now);
        componentPort(t, ck).setParam(ck + ':' + k, v);
        appState.dirty = true;
    },
};

const ctx: WebCtx = {
    popOp: () => platform.webPopOp(),
    publish: (j, r) => platform.webPublish(j, r),
    io: platform,
    openId: currentSetUuid,
    setIds: () => (libState()?.rows ?? []).map((r) => r.id),
    uiStatePath: uuidToUiStatePath,
    openBrain: brainData,
    applyOpen: brainWebApply,
    editing: brainWebEditing,
    playing: brainWebPlaying,
    nowPlaying,
    clipExists: (t, s) => ((seqState.session[t]?.exist ?? 0) & (1 << s)) !== 0,
    seq: seqCmd,
    kits,
    pad,
    gen,
    make: makeCtx,
    setlists,
    setSetlists,
};

/** The host's onWebTick (host/ui_web.c): ~20 Hz, only while the web server runs. */
export const onWebTick = (): void => webServiceTick(ctx);
