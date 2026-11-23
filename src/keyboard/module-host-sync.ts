/* Host state a module can opt in to hearing (keyboard/module-feedback.ts
 * documents the keys): `track_mute_param` follows the track's mute (solo
 * included) and `transport_param` follows Move's transport. One cheap pass per
 * UI tick; a module that declares neither is never touched. */

import { appState, padOwnerModel } from '../app/state.js';
import { portFor } from '../track/registry.js';
import { TRACK_COUNT } from '../track/ref.js';
import { seqState } from '../seq/state.js';
import type { FeedbackKeys } from './module-feedback.js';

interface Sent { keys: FeedbackKeys; mute: boolean }
const sent: (Sent | null)[] = new Array(TRACK_COUNT).fill(null) as (Sent | null)[];
let lastPlaying: boolean | null = null;

/** Write mute / transport to the modules that declared them. Mute is written
 *  when it changes and once whenever the module (its declared keys) is new on
 *  the track, so a loaded Set starts consistent. Transport is written on every
 *  play/stop edge of Move's transport (never at boot). */
export function hostSyncTick(): void {
    const playing = seqState.playing;
    const edge = lastPlaying !== null && playing !== lastPlaying;
    lastPlaying = playing;
    for (let t = 0; t < TRACK_COUNT; t++) {
        const model = padOwnerModel(t);
        const keys = model?.getFeedbackKeys() ?? null;
        if (!model || !keys || (!keys.muteKey && !keys.transportKey)) { sent[t] = null; continue; }
        const mute = seqState.muted[t] === true;
        const prev = sent[t];
        if (keys.muteKey && (!prev || prev.keys !== keys || prev.mute !== mute)) {
            portFor(t).setParam(model.getComponentKey() + ':' + keys.muteKey, mute ? '1' : '0');
        }
        sent[t] = { keys, mute };
        if (edge && keys.transportKey) {
            portFor(t).setParam(model.getComponentKey() + ':' + keys.transportKey, playing ? 'play' : 'stop');
        }
    }
}

export function hostSyncReset(): void { sent.fill(null); lastPlaying = null; }
