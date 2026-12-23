/* Put a module in a chain slot as ONE undoable edit. Shared by the Move's own browser
 * (handler.ts) and the web manager (brain/web-make.ts), so a sound changed from
 * outside is undone like one changed by hand. */

import { componentPort } from '../track/registry.js';
import { moduleReadKey } from '../chain/config.js';
import { releaseAllLive } from '../keyboard/release.js';
import { captureLfoAssignments, captureModuleState, dumpModuleParams } from '../undo/module-dump.js';
import { mlog } from '../log.js';
import { addModuleOp, beginEdit, endEdit, CLOSE } from '../undo/group.js';

/** `slot` is a track index; `id` '' clears the slot. */
export function swapModule(slot: number, componentKey: string, id: string, name: string): void {
    // The outgoing module is about to be torn down; its notes must be released
    // while it is still there to receive the off.
    releaseAllLive();
    /* Dump BEFORE the write: schwung tears the outgoing module down, and after
     * that its params are unrecoverable. A reselect of the same module records
     * nothing — it changes no state worth an undo press. */
    const prevId = componentPort(slot, componentKey).getParam(moduleReadKey(componentKey)) || '';
    const changed = prevId !== id;
    if (changed) {
        /* Prefer schwung's own whole-module blob; the per-param dump is the
         * fallback for modules that expose none. Skipping the dump when the
         * blob works also spares a module swap ~100 blocking param reads. */
        const state = captureModuleState(slot, componentKey);
        const dump = state === null
            ? dumpModuleParams(slot, componentKey)
            : { params: [] as [string, string][], leadCount: 0 };
        if (state !== null) mlog('undo: captured module state (' + state.length + ' bytes)');
        beginEdit({
            key: 'module:' + slot + ':' + componentKey,
            verb: id ? 'LOAD MODULE' : 'CLEAR SLOT',
            target: 'T' + (slot + 1),
            detail: (name || id || 'NONE').toUpperCase(),
            close: CLOSE.IMMEDIATE, seq: true,
        });
        const ids = (x: string) => (x === '' ? [] : [x]);
        addModuleOp({
            slot, componentKey,
            oldWrite: prevId,
            newWrite: id,
            oldIds: ids(prevId),
            newIds: ids(id),
            oldLfo: captureLfoAssignments(slot, componentKey),
            oldState: state ?? undefined,
            oldParams: dump.params,
            leadCount: dump.leadCount,
        });
    }
    componentPort(slot, componentKey).setParam(componentKey + ':module', id);
    if (changed) endEdit();
}
