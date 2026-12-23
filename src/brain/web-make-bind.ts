/* The real MakeCtx for brain/web-make.ts: the tracks' synths and the engine. */

import { platform } from '../platform/index.js';
import { currentSetUuid } from '../seq/set-session.js';
import { seqState } from '../seq/state.js';
import { requestLabelSync, seqCmd } from '../seq/engine.js';
import { seqToast } from '../seq/render.js';
import { appState } from '../app/state.js';
import { componentPort } from '../track/registry.js';
import { moduleReadKey } from '../chain/config.js';
import { swapModule } from '../browser/swap-module.js';
import { extBaseForget } from '../midi/ext-param.js';
import { undoableEdit } from '../undo/edit.js';
import { beginEdit, endEdit, CLOSE } from '../undo/group.js';
import { recordPresetState } from '../undo/record.js';
import { clipTarget } from '../undo/label.js';
import { isMuted, isSoloed, toggleMute, toggleSolo } from '../mixer/track-mutes.js';
import type { MakeCtx } from './web-make.js';

const SYNTHS = '/data/UserData/schwung/modules/sound_generators/';

export const makeCtx: MakeCtx = {
    openId: currentSetUuid,
    clipExists: (t, s) => ((seqState.session[t]?.exist ?? 0) & (1 << s)) !== 0,
    moduleId: (t) => String(componentPort(t, 'synth').getParam(moduleReadKey('synth')) || ''),
    hasModule: (id) => !!platform.readFile(SYNTHS + id + '/module.json'),
    swap: (t, id) => swapModule(t, 'synth', id, id),
    beforePreset: (t) => {
        beginEdit({ key: 'webpreset:' + t, verb: 'PRESET', target: 'T' + (t + 1), close: CLOSE.IMMEDIATE, seq: true });
        try { recordPresetState(t, 'synth'); } finally { endEdit(); }
    },
    get: (t, k) => componentPort(t, 'synth').getParam('synth:' + k),
    set: (t, k, v) => { componentPort(t, 'synth').setParam('synth:' + k, v); },
    edit: (t, s, cmds) => {
        undoableEdit('WRITE CLIP', clipTarget(t, s), () => { for (const c of cmds) seqCmd(c); });
        requestLabelSync();
        seqToast('T' + (t + 1) + ' CLIP ' + (s + 1));
    },
    seq: seqCmd,
    muted: isMuted, soloed: isSoloed, toggleMute, toggleSolo,
    loaded: (t, name) => {
        extBaseForget({ track: t, componentKey: 'synth' });
        seqToast(('T' + (t + 1) + ' ' + name).slice(0, 26));
        appState.dirty = true;
    },
};
