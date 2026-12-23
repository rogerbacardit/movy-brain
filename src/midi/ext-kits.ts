/* ext-kits.ts — random kit and favourite kits for the module the knobs edit,
 * driven by an external controller (midi/ext-knob-map.ts): push encoder 3 =
 * random, push encoder 2 = toggle favourite, turn encoder 2 = walk favourites.
 *
 * The pure rules are model/kit-favorites.ts; the list itself is the page
 * layer's preset door (renderer/schwung-preset-knob.ts `peek` / `jump`), so a
 * jump is ONE write — never a step per entry, each of which loads a kit.
 * Favourites live in a file of their own, outside the code, so an update of
 * movy or Schwung does not take them.
 */

import { pageOwnerOf } from '../app/page-owner.js';
import { appState } from '../app/state.js';
import { mlog } from '../log.js';
import { seqToast, TOAST_TTL } from '../seq/render.js';
import { componentPort } from '../track/registry.js';
import { moduleReadKey } from '../chain/config.js';
import { platform } from '../platform/index.js';
import { knobModel } from './router.js';
import { extBaseForget } from './ext-param.js';
import { countDetents } from '../seq/detent.js';
import {
    loadFavorites, saveFavorites, isFavorite, toggleFavorite, listFavorites,
    stepFavorite, pickRandomIndex, type FavStore,
} from '../model/kit-favorites.js';

/* The file is read once and kept: a toggle is rare and a read is a host call. */
let store: FavStore | null = null;
export const favs = (): FavStore => store ?? (store = loadFavorites((p) => platform.readFile(p)));

/** Toggle one favourite of module `id` and save the file (the favourites page's delete,
 *  the web kits page's star). False when the file could not be written. */
export function favToggleSaved(id: string, key: string): boolean {
    store = toggleFavorite(favs(), id, key);
    const ok = saveFavorites(store, (p, d) => platform.writeFile(p, d));
    mlog('kits: fav toggled by a page, saved=' + ok);
    return ok;
}

/* The name of the kit now loaded, as a toast. The module names a kit only once it
 * has loaded it, so the toast waits a few ticks (~0.35 s at ~196 ticks/s) before
 * it asks. Called from the tick (app/tick.ts). */
const TOAST_WAIT = 70;
let toastIn = 0;
let toastPrefix = '';
export function announceKit(prefix: string): void { toastPrefix = prefix; toastIn = TOAST_WAIT; }

/* And the header names the kit for a few seconds, in the place that names the pad
 * (see app/tick.ts `schwungChromeFor`). A kit has dozens of pads, so the pad name
 * said nothing about which kit had just loaded. */
const HEADER_MS = 4000;
const HEADER_CHARS = 17;                 /* what fits beside the "T1" and the pad icon */
let headerText = '';
let headerUntil = 0;
export function kitHeaderLabel(): string { return headerText; }
function showKitInHeader(name: string): void {
    headerText = name.slice(0, HEADER_CHARS);
    headerUntil = Date.now() + HEADER_MS;
    appState.dirty = true;
}

export function kitToastTick(): void {
    if (headerText && Date.now() > headerUntil) { headerText = ''; appState.dirty = true; }
    if (toastIn <= 0 || --toastIn > 0) return;
    const t = target();
    const at = t ? t.page.presetPeek() : null;
    const name = at && at.name ? at.name : '';
    seqToast((toastPrefix + (name || '?')).slice(0, 26));
    if (name) showKitInHeader(name);
}

/* One favourite per FAV_DETENTS of the encoder's values (it sends a few per click). */
const FAV_DETENTS = 6;
const favAccum: number[] = [];

/* A favourite is "bank|index|name": the bank and index to jump to, and the name
 * to tell the entry apart if a module update reorders its list. */
export const keyOf = (bank: number | null, index: number, name: string | null): string =>
    `${bank ?? ''}|${index}|${name ?? ''}`;

export interface Target { page: NonNullable<ReturnType<typeof pageOwnerOf>['page']>; ref: ReturnType<typeof pageOwnerOf>['ref']; id: string }

export function target(): Target | null {
    const model = knobModel();
    const owner = pageOwnerOf(model);
    if (!owner.page) { mlog('kits: no page under the knobs (module still loading, or none)'); return null; }
    /* The id the module reports for itself wins over the component key, so a
     * favourite is filed under the module and not under "synth". */
    let realId = '';
    try {
        if (owner.ref) realId = String(componentPort(owner.ref.track, owner.ref.componentKey).getParam(moduleReadKey(owner.ref.componentKey)) || '');
    } catch { /* the port may not answer yet */ }
    const id = (model as { moduleId?: string }).moduleId || realId || (owner.ref ? owner.ref.componentKey : '');
    if (!id) mlog('kits: page found but no module id');
    return id ? { page: owner.page, ref: owner.ref, id } : null;
}

export const landed = (t: Target): void => { extBaseForget(t.ref); appState.dirty = true; };

/** Push encoder 3: a random kit of the current bank; with Shift — or when the bank
 *  has nothing to draw from, like DR32's one-kit "Init" — of another bank. */
export function kitRandom(anyBank: boolean): void {
    const t = target();
    const at = t ? t.page.presetPeek() : null;
    mlog(`kits: random module=${t ? t.id : '-'} door=${at ? `bank=${at.bank} banks=${at.banks.length} index=${at.index}/${at.count} name=${at.name}` : 'NONE (module has no preset list)'}`);
    if (!t || !at) return;
    const others = at.banks.filter((b) => b !== at.bank);
    if ((anyBank || at.count <= 1) && others.length > 0) {
        const bank = others[Math.floor(Math.random() * others.length)];
        if (!t.page.presetJump(0, bank)) return;
        /* The new bank's size is only known once it is selected. If it came back
         * (the module answers a frame later at times), draw inside it; if not, the
         * next press does, because the list is then the new bank's. */
        const now = t.page.presetPeek();
        if (now && now.bank === bank && now.count > 1) {
            const index = pickRandomIndex(now.count, 0);
            if (index > 0) t.page.presetJump(index, null);
        }
        mlog(`kits: random -> bank ${bank}, size ${now ? now.count : '?'}`);
        landed(t);
        announceKit('KIT ');
        return;
    }
    if (at.count < 1) return;
    const index = pickRandomIndex(at.count, at.index);
    if (index >= 0 && t.page.presetJump(index, null)) { landed(t); announceKit('KIT '); }
}

/** Push encoder 2: add the kit now loaded to the favourites, or take it out. */
export function kitFavToggle(): void {
    const t = target();
    const at = t ? t.page.presetPeek() : null;
    mlog(`kits: fav module=${t ? t.id : '-'} door=${at ? `index=${at.index}/${at.count} name=${JSON.stringify(at.name)}` : 'NONE (module has no preset list)'}`);
    if (!t || !at || !at.name) return;
    store = toggleFavorite(favs(), t.id, keyOf(at.bank, at.index, at.name));
    mlog('kits: fav saved=' + saveFavorites(store, (p, d) => platform.writeFile(p, d)));
    seqToast(`FAV ${isFavorite(store, t.id, keyOf(at.bank, at.index, at.name)) ? '+' : '-'} ${at.name}`.slice(0, 26), TOAST_TTL * 3);
    showKitInHeader(at.name);
}

/* Mute + jog: walk EVERY kit of the module, a few detents per kit, rolling on into the
 * next (or previous) bank at the end, so a whole kit changes in one gesture. */
const KIT_DETENTS = 2;
const kitAccum: number[] = [];
export function kitStepAll(delta: number): void {
    const steps = countDetents(kitAccum, 0, delta, KIT_DETENTS);
    if (!steps) return;
    const t = target();
    const at = t ? t.page.presetPeek() : null;
    if (!t || !at || at.count < 1) return;
    const dir = steps > 0 ? 1 : -1;
    let index = at.index + steps;
    if (index >= 0 && index < at.count) {
        if (t.page.presetJump(index, null)) { landed(t); announceKit('KIT '); }
        return;
    }
    const banks = at.banks;
    const pos = at.bank === null ? -1 : banks.indexOf(at.bank);
    if (banks.length > 1 && pos >= 0) {
        const bank = banks[(pos + dir + banks.length) % banks.length];
        if (!t.page.presetJump(0, bank)) return;
        const now = t.page.presetPeek();
        if (dir < 0 && now && now.bank === bank && now.count > 1) t.page.presetJump(now.count - 1, null);
        landed(t); announceKit('KIT ');
        return;
    }
    index = ((index % at.count) + at.count) % at.count;
    if (t.page.presetJump(index, null)) { landed(t); announceKit('KIT '); }
}

/** Turn encoder 2: the next or previous favourite of this module. */
export function kitFavTurn(delta: number): void {
    const steps = countDetents(favAccum, 0, delta, FAV_DETENTS);
    if (!steps) return;
    mlog('kits: favTurn steps=' + steps);
    const t = target();
    const at = t ? t.page.presetPeek() : null;
    if (!t || !at) return;
    const list = listFavorites(favs(), t.id);
    const here = keyOf(at.bank, at.index, at.name);
    const key = stepFavorite(list, isFavorite(favs(), t.id, here) ? here : null, steps > 0 ? 1 : -1);
    if (!key) return;
    const [bank, index] = key.split('|');
    if (t.page.presetJump(parseInt(index, 10), bank === '' ? null : parseInt(bank, 10))) { landed(t); announceKit('FAV '); }
}
