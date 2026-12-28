/* favs-page.ts — the favourite-kits page (VIEW_FAVS). Hold Mute and press
 * Capture to open it. Level 1 lists the modules that have favourites (the loaded
 * one first); a click opens level 2, the kits of that module. Click a kit of the
 * loaded module to jump to it; Shift+click deletes it; Back goes up a level, then
 * out. The page owns jog, click and Back while it is up (favsPageIntercept).
 * Ported from the binary post-ui-favs-night.patch into source. */

import { appState, VIEW_FAVS } from '../app/state.js';
import { openParamPage, closeParamPage } from '../seq/param-page.js';
import { seqToast, TOAST_TTL } from '../seq/render.js';
import { seqState } from '../seq/state.js';
import { muteHeld, muteMarkGestured } from '../seq/router.js';
import { moduleDisplayName } from '../modules/loader.js';
import { listFavorites } from '../model/kit-favorites.js';
import { favs, favToggleSaved, target, landed, announceKit } from './ext-kits.js';
import { startFavLoad } from './favs-load.js';
import type { FavsVM } from '../renderer/favs-view.js';

const CC_CAPTURE = 52;

interface FavRow { id: string; key: string; name: string; n: number }
export const favsPage = {
    level: 1, mod: '', selected: 0, loaded: '', loadedCk: 'synth', mods: [] as FavRow[], rows: [] as FavRow[],
};
let favsOpenSwallow = false;

export function favModName(id: string): string {
    if (id === 'synth') return 'SYNTH (SIN MODULO)';
    const cks = id === favsPage.loaded ? [favsPage.loadedCk, 'synth'] : ['synth', 'fx1', 'midi_fx1'];
    for (const ck of cks) {
        const n = moduleDisplayName(id, ck);
        if (n && n !== id) return String(n).toUpperCase();
    }
    return String(id).toUpperCase();
}

export function favsPageActive(): boolean { return appState.currentView === VIEW_FAVS; }

export function favsPageBuild(): void {
    const store = favs();
    const t = target();
    favsPage.loaded = t ? t.id : '';
    favsPage.loadedCk = t && t.ref ? t.ref.componentKey : 'synth';
    const mods: FavRow[] = [];
    for (const id of Object.keys(store).sort()) {
        const n = listFavorites(store, id).length;
        if (n > 0) mods.push({ id, key: '', name: '', n });
    }
    const li = mods.findIndex((m) => m.id === favsPage.loaded);
    if (li > 0) mods.unshift(mods.splice(li, 1)[0]);
    favsPage.mods = mods;
    if (favsPage.level === 2 && !mods.some((m) => m.id === favsPage.mod)) favsPage.level = 1;
    const kits: FavRow[] = [];
    if (favsPage.level === 2) {
        for (const key of listFavorites(store, favsPage.mod)) {
            const p = key.split('|');
            kits.push({ id: favsPage.mod, key, name: p.slice(2).join('|') || '#' + p[1], n: 0 });
        }
    }
    favsPage.rows = favsPage.level === 2 ? kits : mods;
    if (favsPage.selected >= favsPage.rows.length) favsPage.selected = favsPage.rows.length - 1;
    if (favsPage.selected < 0) favsPage.selected = 0;
}

export function openFavsPage(): void {
    favsPage.selected = 0; favsPage.level = 1; favsPage.mod = '';
    favsPageBuild();
    openParamPage(VIEW_FAVS);
    appState.dirty = true;
}

export function favsPageJog(delta: number): void {
    const i = favsPage.selected + (delta > 0 ? 1 : -1);
    if (i >= 0 && i < favsPage.rows.length) favsPage.selected = i;
}

export function favsPageBack(): void {
    if (favsPage.level === 2 && favsPage.mods.length > 0) {
        favsPage.level = 1;
        favsPage.selected = Math.max(0, favsPage.mods.findIndex((m) => m.id === favsPage.mod));
        favsPageBuild();
        return;
    }
    appState.currentView = closeParamPage();
}

export function favsPageClick(): void {
    const row = favsPage.rows[favsPage.selected];
    if (!row) return;
    if (favsPage.level === 1) {
        favsPage.level = 2; favsPage.mod = row.id; favsPage.selected = 0;
        favsPageBuild();
        return;
    }
    if (appState.shiftHeld) {
        favToggleSaved(row.id, row.key);
        favsPageBuild();
        seqToast(('FAV - ' + row.name).slice(0, 26), TOAST_TTL * 3);
        return;
    }
    const t = target();
    if (!t || t.id !== row.id) {
        if (startFavLoad(row.id, row.key, favModName(row.id))) appState.currentView = closeParamPage();
        else seqToast('NO HAY PISTA', TOAST_TTL * 3);
        return;
    }
    const [bank, index] = row.key.split('|');
    if (t.page.presetJump(parseInt(index, 10), bank === '' ? null : parseInt(bank, 10))) {
        landed(t);
        announceKit('FAV ');
        appState.currentView = closeParamPage();
    } else {
        seqToast('NO SE PUDO CARGAR', TOAST_TTL * 3);
    }
}

/** What the screen shows: pure data for renderer/favs-view.ts. */
export function favsPageVM(): FavsVM {
    const l2 = favsPage.level === 2;
    return {
        title: l2 ? favModName(favsPage.mod) : 'FAVORITOS',
        right: l2 ? (favsPage.selected + 1) + '/' + favsPage.rows.length : null,
        rows: favsPage.rows.map((r) => l2 ? r.name
            : (r.id === favsPage.loaded ? '> ' : '  ') + favModName(r.id) + '  (' + r.n + ')'),
        selected: favsPage.selected,
    };
}

/** True when `data` was this page's: Mute + Capture opens it; while it is up it
 *  takes jog, click and Back (level 2 only — level 1's Back leaves the page by
 *  the ordinary route). */
export function favsPageIntercept(data: number[]): boolean {
    if ((data[0] & 0xF0) !== 0xB0) return false;
    const k = data[1], v = data[2];
    if (k === CC_CAPTURE && v === 0 && favsOpenSwallow) { favsOpenSwallow = false; return true; }
    if (!favsPageActive()) {
        if (k !== CC_CAPTURE || v === 0 || !muteHeld() || appState.shiftHeld || seqState.sessionMode) return false;
        muteMarkGestured();
        favsOpenSwallow = true;
        openFavsPage();
        return true;
    }
    if (k === MoveBack && v > 0 && favsPage.level === 2) { favsPageBack(); appState.dirty = true; return true; }
    if (k === MoveMainKnob) {
        const delta = decodeDelta(v);
        if (delta !== 0) favsPageJog(delta);
        appState.dirty = true;
        return true;
    }
    if (k === MoveMainButton) {
        if (v > 0) favsPageClick();
        appState.dirty = true;
        return true;
    }
    return false;
}
