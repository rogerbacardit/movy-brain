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
    setlists,
    setSetlists,
};

/** The host's onWebTick (host/ui_web.c): ~20 Hz, only while the web server runs. */
export const onWebTick = (): void => webServiceTick(ctx);
