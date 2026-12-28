/* favs-load.ts — a favourite of a module that is NOT loaded yet: load the module
 * on the track under the knobs, wait until its preset list answers, then jump to
 * the favourite. Driven from the tick (favsLoadTick). */

import { pageRefOf } from '../app/page-owner.js';
import { mlog } from '../log.js';
import { seqToast, TOAST_TTL } from '../seq/render.js';
import { componentPort } from '../track/registry.js';
import { releaseAllLive } from '../keyboard/release.js';
import { knobModel } from './router.js';
import { target, landed, announceKit } from './ext-kits.js';

const CHECK_EVERY = 12;       /* ticks between polls (~60 ms) */
const GIVE_UP = 800;          /* ticks (~4 s) */
interface Pending { id: string; key: string; left: number }
let pending: Pending | null = null;

/** Begin loading module `id` for favourite `key`. False: no track to load into. */
export function startFavLoad(id: string, key: string, label: string): boolean {
    const ref = pageRefOf(knobModel());
    if (!ref) return false;
    releaseAllLive();
    componentPort(ref.track, 'synth').setParam('synth:module', id);
    pending = { id, key, left: GIVE_UP };
    mlog('favs: load module ' + id + ' on t' + ref.track + ' for ' + key);
    seqToast(('CARGANDO ' + label).slice(0, 26), TOAST_TTL * 3);
    return true;
}

export function favsLoadTick(): void {
    if (!pending) return;
    if (--pending.left <= 0) {
        seqToast('NO SE PUDO CARGAR', TOAST_TTL * 3);
        pending = null;
        return;
    }
    if (pending.left % CHECK_EVERY !== 0) return;
    const t = target();
    if (!t || t.id !== pending.id) return;
    const [bank, index] = pending.key.split('|');
    if (t.page.presetJump(parseInt(index, 10), bank === '' ? null : parseInt(bank, 10))) {
        landed(t);
        announceKit('FAV ');
        pending = null;
    }
}
