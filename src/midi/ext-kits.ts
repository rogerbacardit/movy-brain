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
const favs = (): FavStore => store ?? (store = loadFavorites((p) => platform.readFile(p)));

/* One favourite per FAV_DETENTS of the encoder's values (it sends a few per click). */
const FAV_DETENTS = 6;
const favAccum: number[] = [];

/* A favourite is "bank|index|name": the bank and index to jump to, and the name
 * to tell the entry apart if a module update reorders its list. */
const keyOf = (bank: number | null, index: number, name: string | null): string =>
    `${bank ?? ''}|${index}|${name ?? ''}`;

interface Target { page: NonNullable<ReturnType<typeof pageOwnerOf>['page']>; ref: ReturnType<typeof pageOwnerOf>['ref']; id: string }

function target(): Target | null {
    const model = knobModel();
    const owner = pageOwnerOf(model);
    if (!owner.page) return null;
    const id = (model as { moduleId?: string }).moduleId || (owner.ref ? owner.ref.componentKey : '');
    return id ? { page: owner.page, ref: owner.ref, id } : null;
}

const landed = (t: Target): void => { extBaseForget(t.ref); appState.dirty = true; };

/** Push encoder 3: a random kit of the current bank; with Shift, of a random bank. */
export function kitRandom(anyBank: boolean): void {
    const t = target();
    const at = t ? t.page.presetPeek() : null;
    if (!t || !at || at.count < 1) return;
    let bank = at.bank;
    let count = at.count;
    if (anyBank && at.banks.length > 1) {
        bank = at.banks[pickRandomIndex(at.banks.length, at.banks.indexOf(at.bank ?? -1))];
        /* The new bank's size is not known until it is selected; the module
         * clamps an index past its end, so draw from the old count. */
        count = Math.max(count, 1);
    }
    const index = pickRandomIndex(count, bank === at.bank ? at.index : -1);
    if (index >= 0 && t.page.presetJump(index, bank === at.bank ? null : bank)) landed(t);
}

/** Push encoder 2: add the kit now loaded to the favourites, or take it out. */
export function kitFavToggle(): void {
    const t = target();
    const at = t ? t.page.presetPeek() : null;
    if (!t || !at || !at.name) return;
    store = toggleFavorite(favs(), t.id, keyOf(at.bank, at.index, at.name));
    saveFavorites(store, (p, d) => platform.writeFile(p, d));
}

/** Turn encoder 2: the next or previous favourite of this module. */
export function kitFavTurn(delta: number): void {
    const steps = countDetents(favAccum, 0, delta, FAV_DETENTS);
    if (!steps) return;
    const t = target();
    const at = t ? t.page.presetPeek() : null;
    if (!t || !at) return;
    const list = listFavorites(favs(), t.id);
    const here = keyOf(at.bank, at.index, at.name);
    const key = stepFavorite(list, isFavorite(favs(), t.id, here) ? here : null, steps > 0 ? 1 : -1);
    if (!key) return;
    const [bank, index] = key.split('|');
    if (t.page.presetJump(parseInt(index, 10), bank === '' ? null : parseInt(bank, 10))) landed(t);
}
