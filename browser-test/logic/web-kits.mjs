/* browser-test/logic/web-kits.mjs — the /kits page's Move side (brain/web-kits.ts) with
 * a fake DR32 that behaves like dsp/dr32.c: a list scanned once, a cursor, a deferred load.
 * Run by browser-test/logic.mjs. */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nweb-kits (DR32 kits into T1):');
    const K = await import('../../dist/esm/brain/web-kits.js');
    const C = K.KIT_CORE, U = K.KIT_USER;
    const DRUM = '{"kind":"drumRack"', files = {
        [C + '/Electronic/808 Kit.json']: DRUM, [C + '/Electronic/LD Kit.json']: DRUM, [C + '/Electronic/Lay Down Kit.json']: DRUM,
        [C + '/Acoustic/Tamuz Kit.json']: DRUM, [U + '/Mine.ablpreset']: DRUM, [U + '/Bass.ablpreset']: '{"kind":"x"', [U + '/sub/Deep.json']: DRUM,
    };
    const isDir = (p) => Object.keys(files).some((f) => f.startsWith(p + '/'));
    const readdir = (p) => ['.', '..', ...new Set(Object.keys(files).filter((f) => f.startsWith(p + '/')).map((f) => f.slice(p.length + 1).split('/')[0]))];
    /* Category order as the real one: Init first, then in readdir order. */
    const CATS = { Init: [['Init', 'dr32:init']], Electronic: [], Acoustic: [], 'My Kits': [] };
    CATS.Electronic = ['808 Kit', 'Lay Down Kit', 'LD Kit'].map((n) => [n, C + '/Electronic/' + n + '.json']);
    CATS.Acoustic = [['Tamuz Kit', C + '/Acoustic/Tamuz Kit.json']];
    CATS['My Kits'] = [['Deep', U + '/sub/Deep.json'], ['Mine', U + '/Mine.ablpreset']];
    const f = { mod: 'dr32', cat: 0, idx: 0, kit: 'dr32:init', pend: null, loads: [], landed: [], scanned: true, favs: ['3|0|Tamuz Kit', '2|7|Mine', '1|9|Gone Kit'], saves: true };
    const names = () => (f.scanned ? Object.keys(CATS) : ['Init']);
    const cur = () => CATS[names()[f.cat]];
    const ctx = {
        moduleId: () => f.mod, isDir, readdir, head: (p) => files[p] ?? '',
        loaded: (n) => f.landed.push(n), favs: () => [...f.favs],
        favToggle: (k) => { const i = f.favs.indexOf(k); if (i < 0) f.favs.push(k); else f.favs.splice(i, 1); return f.saves; },
        get: (k) => ({ kit: f.kit, kit_cat: String(f.cat), kit_index: String(f.idx), kit_count: String(cur().length), kit_name: cur()[f.idx][0],
            kit_cat_items: JSON.stringify(names().map((label, index) => ({ index, label }))) })[k] ?? null,
        set: (k, v) => {
            if (k === 'kit_cat') { f.cat = +v; const i = cur().findIndex((e) => e[1] === f.kit); f.idx = Math.max(0, i); f.pend = i >= 0 ? null : 0; }
            if (k === 'kit_index') { f.idx = +v; f.pend = +v; }
        },
    };
    const settle = () => { if (f.pend !== null) { f.kit = cur()[f.pend][1]; f.loads.push(f.kit); f.pend = null; } };
    const run_ = (n) => { for (let i = 0; i < n; i++) { K.kitsTick(ctx); settle(); } };

    K.kitsReset();
    K.kitsTick(ctx);
    eq('nothing is published until a page asks', K.kitsSnap(), undefined);
    eq('a load before the list is refused', K.kitOp(ctx, { op: 'kitLoad', cat: 'Electronic', name: '808 Kit' }), 'no such kit');
    K.kitOp(ctx, { op: 'kitList' }); run_(4);
    eq('drum racks only, by category, in the module\'s order', ['Electronic', 'Acoustic', 'My Kits'].map((c) => K.kitsSnap().list[c].join('|')).join(),
        '808 Kit|Lay Down Kit|LD Kit,Tamuz Kit,Deep|Mine');

    eq('a load is accepted', K.kitOp(ctx, { op: 'kitLoad', cat: 'Electronic', name: 'LD Kit' }), null);
    eq('and shown as loading', K.kitsSnap().load.st, 'loading');
    run_(5);
    eq('one kit loaded, the right one', f.loads.join(), C + '/Electronic/LD Kit.json');
    eq('reported with what T1 now holds', [K.kitsSnap().load.st, K.kitsSnap().t1.kit, f.landed.join()].join(), 'ok,Electronic/LD Kit,LD Kit');

    /* A kit saved after the module scanned its folders shifts OUR positions, not its. */
    files[U + '/Alpha.json'] = DRUM; f.loads = [];
    K.kitOp(ctx, { op: 'kitList' }); run_(4);
    K.kitOp(ctx, { op: 'kitLoad', cat: 'My Kits', name: 'Deep' }); run_(5);
    eq('shifted list: found by name, only that one loads', f.loads.join(), U + '/sub/Deep.json');
    K.kitOp(ctx, { op: 'kitLoad', cat: 'My Kits', name: 'Alpha' }); run_(5);
    eq('a kit the module does not list: an error, and nothing loads', [K.kitsSnap().load.st, f.loads.length].join(), 'error,1');

    /* Favourites: the Move's own list (bank|index|name). '3|0|Tamuz Kit' is filed under another bank. */
    f.favs[0] = '2|0|Tamuz Kit'; K.kitOp(ctx, { op: 'kitList' }); run_(20);
    eq('starred kits are told by name and bank', K.kitsSnap().favs.join(), 'Acoustic/Tamuz Kit');
    eq('star', K.kitOp(ctx, { op: 'kitFav', cat: 'Electronic', name: 'LD Kit', on: true }), null);
    eq('filed as the Move files it', f.favs.at(-1), '1|2|LD Kit');
    K.kitOp(ctx, { op: 'kitFav', cat: 'Electronic', name: 'LD Kit', on: true });
    eq('starring twice changes nothing', [f.favs.length, K.kitsSnap().favs.join('|')].join(), '4,Acoustic/Tamuz Kit|Electronic/LD Kit');
    K.kitOp(ctx, { op: 'kitFav', cat: 'Electronic', name: 'LD Kit', on: false });
    eq('unstar removes only that one', f.favs.join(), '2|0|Tamuz Kit,2|7|Mine,1|9|Gone Kit');
    f.saves = false;
    eq('a failed save is reported', K.kitOp(ctx, { op: 'kitFav', cat: 'Electronic', name: '808 Kit', on: true }), 'could not save the favourites');
    f.saves = true;

    f.scanned = false; f.cat = 0; f.idx = 0; f.loads = [];
    K.kitOp(ctx, { op: 'kitLoad', cat: 'Acoustic', name: 'Tamuz Kit' }); run_(5);
    eq('module still scanning: waits', [K.kitsSnap().load.st, f.loads.length].join(), 'loading,0');
    f.scanned = true; run_(5);
    eq('then loads', [K.kitsSnap().load.st, f.loads.join()].join(), 'ok,' + C + '/Acoustic/Tamuz Kit.json');

    f.mod = 'dx7'; f.loads = [];
    eq('T1 without DR32 is refused', K.kitOp(ctx, { op: 'kitLoad', cat: 'Electronic', name: '808 Kit' }), 'T1 has no DR32');
    run_(5);
    eq('and T1 is left alone', [f.loads.length, K.kitsSnap().t1.mod].join(), '0,dx7');
    run_(20 * 60 * 5);
    eq('the page is gone: stops', K.kitsSnap(), undefined);
    K.kitsReset();
}
