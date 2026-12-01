/* browser-test/logic/kit-favorites.mjs — pure kit-favorites logic tests.
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, _log } from './harness.mjs';

export async function run() {
    const {
        FAV_PATH,
        parseFavorites,
        serializeFavorites,
        isFavorite,
        toggleFavorite,
        listFavorites,
        stepFavorite,
        pickRandomIndex,
        loadFavorites,
        saveFavorites,
    } = await import('../../dist/esm/model/kit-favorites.js');

    /* ── FAV_PATH ──────────────────────────────────────────────────────── */
    _log('\nTest: FAV_PATH constant');
    eq('path is the expected file', FAV_PATH, '/data/UserData/movy-favorites.json');

    /* ── parseFavorites ───────────────────────────────────────────────── */
    _log('\nTest: parseFavorites — tolerant parsing');

    eq('null → empty', JSON.stringify(parseFavorites(null)), '{}');
    eq('empty string → empty', JSON.stringify(parseFavorites('')), '{}');
    eq('broken JSON → empty', JSON.stringify(parseFavorites('{bad')), '{}');
    eq('JSON array → empty', JSON.stringify(parseFavorites('[1,2]')), '{}');
    eq('JSON string → empty', JSON.stringify(parseFavorites('"hi"')), '{}');
    eq('JSON number → empty', JSON.stringify(parseFavorites('42')), '{}');

    const ok = parseFavorites(
        '{"dr32":["kick","snare"],"dx7":["epiano","strings"]}',
    );
    eq('valid: two modules', Object.keys(ok).length, 2);
    eq('valid: dr32 list', ok.dr32.join(','), 'kick,snare');

    /* Entries with non-array values are dropped. */
    const mixed = parseFavorites(
        '{"dr32":["kick"],"dx7":"not-array","d1":[1,"pad",null]}',
    );
    eq('mixed: dr32 kept', JSON.stringify(mixed.dr32), '["kick"]');
    eq('mixed: dx7 dropped', mixed.dx7, undefined);
    eq('mixed: d1 filtered to strings', JSON.stringify(mixed.d1), '["pad"]');

    /* Module key with all-non-string array is dropped. */
    const allbad = parseFavorites('{"dr32":[1,2,3]}');
    eq('all-non-string → key absent', allbad.dr32, undefined);

    /* ── serializeFavorites ───────────────────────────────────────────── */
    _log('\nTest: serializeFavorites');
    eq(
        'pretty 2-space indent',
        serializeFavorites({ dr32: ['kick'] }),
        '{\n  "dr32": [\n    "kick"\n  ]\n}',
    );
    eq('empty → {}', serializeFavorites({}), '{}');

    /* ── isFavorite ───────────────────────────────────────────────────── */
    _log('\nTest: isFavorite');
    const store = { dr32: ['kick', 'snare'] };
    eq('present → true', isFavorite(store, 'dr32', 'kick'), true);
    eq('absent key → false', isFavorite(store, 'dr32', 'tom'), false);
    eq('absent module → false', isFavorite(store, 'dx7', 'epiano'), false);

    /* ── toggleFavorite ───────────────────────────────────────────────── */
    _log('\nTest: toggleFavorite — immutable');

    const orig = { dr32: ['kick'] };
    const toggledOn = toggleFavorite(orig, 'dx7', 'epiano');
    eq('add: original untouched', orig.dx7, undefined);
    eq('add: new key present', JSON.stringify(toggledOn.dx7), '["epiano"]');
    eq('add: dr32 still there', JSON.stringify(toggledOn.dr32), '["kick"]');

    const toggledOff = toggleFavorite(toggledOn, 'dr32', 'kick');
    eq('remove: dr32 key gone', toggledOff.dr32, undefined);
    eq('remove: dx7 untouched', JSON.stringify(toggledOn.dx7), '["epiano"]');

    /* Toggle on (add), then off (remove) in sequence. */
    let s = {};
    s = toggleFavorite(s, 'dr32', 'kick');
    eq('first toggle adds', JSON.stringify(s.dr32), '["kick"]');
    s = toggleFavorite(s, 'dr32', 'kick');
    eq('second toggle removes key', s.dr32, undefined);

    /* Order is preserved: new item appended. */
    const withList = { dr32: ['a', 'b'] };
    const appended = toggleFavorite(withList, 'dr32', 'c');
    eq('append order', JSON.stringify(appended.dr32), '["a","b","c"]');

    /* ── listFavorites ────────────────────────────────────────────────── */
    _log('\nTest: listFavorites');
    eq('copy: content matches',
       JSON.stringify(listFavorites({ dr32: ['x'] }, 'dr32')), '["x"]');
    eq('copy: mutation safe',
       (() => {
           const store = { dr32: ['a'] };
           const copy = listFavorites(store, 'dr32');
           copy.push('b');
           return store.dr32.length === 1;
       })(),
       true);
    eq('missing module → []', JSON.stringify(listFavorites({}, 'dr32')), '[]');

    /* ── stepFavorite ─────────────────────────────────────────────────── */
    _log('\nTest: stepFavorite');

    const list = ['a', 'b', 'c'];
    eq('forward: b→c', stepFavorite(list, 'b', 1), 'c');
    eq('forward: wrap c→a', stepFavorite(list, 'c', 1), 'a');
    eq('backward: b→a', stepFavorite(list, 'b', -1), 'a');
    eq('backward: wrap a→c', stepFavorite(list, 'a', -1), 'c');
    eq('empty list → null', stepFavorite([], 'a', 1), null);
    eq('null current, dir=1 → first', stepFavorite(list, null, 1), 'a');
    eq('null current, dir=-1 → last', stepFavorite(list, null, -1), 'c');
    eq('missing current, dir=1 → first', stepFavorite(list, 'z', 1), 'a');
    eq('missing current, dir=-1 → last', stepFavorite(list, 'z', -1), 'c');

    /* Single-element list. */
    eq('one element, forward → itself', stepFavorite(['only'], 'only', 1), 'only');
    eq('one element, backward → itself', stepFavorite(['only'], 'only', -1), 'only');

    /* ── pickRandomIndex ──────────────────────────────────────────────── */
    _log('\nTest: pickRandomIndex');

    eq('count 0 → -1', pickRandomIndex(0, 0, () => 0.5), -1);
    eq('count -1 → -1', pickRandomIndex(-1, 0, () => 0.5), -1);
    eq('count 1 → 0', pickRandomIndex(1, 0, () => 0.5), 0);

    /* Deterministic: rnd always returns 0 → candidate 0, shifted past current. */
    eq('count 3, current 0, rnd=0 → 1',
       pickRandomIndex(3, 0, () => 0), 1);
    eq('count 3, current 1, rnd=0 → 0',
       pickRandomIndex(3, 1, () => 0), 0);
    eq('count 3, current 2, rnd=0 → 0',
       pickRandomIndex(3, 2, () => 0), 0);

    /* Never equals current over many trials. */
    {
        let collisions = 0;
        for (let t = 0; t < 1000; t++) {
            const v = pickRandomIndex(10, 5, () => Math.random());
            if (v === 5) collisions++;
        }
        eq('1000 trials, no collision with current', collisions, 0);
    }

    /* ── loadFavorites ────────────────────────────────────────────────── */
    _log('\nTest: loadFavorites');

    eq('valid read → parsed',
       JSON.stringify(loadFavorites(() => '{"dr32":["kick"]}')),
       '{"dr32":["kick"]}');
    eq('read returns null → empty',
       JSON.stringify(loadFavorites(() => null)), '{}');
    eq('read throws → empty',
       JSON.stringify(loadFavorites(() => { throw new Error('boom'); })),
       '{}');

    /* ── saveFavorites ────────────────────────────────────────────────── */
    _log('\nTest: saveFavorites');

    {
        const calls = [];
        const goodWrite = (path, data) => { calls.push([path, data]); return true; };
        eq('good write → true',
           saveFavorites({ dr32: ['kick'] }, goodWrite), true);
        eq('path correct', calls[0][0], '/data/UserData/movy-favorites.json');
        eq('data is JSON', calls[0][1].includes('"dr32"'), true);
    }

    {
        eq('write returns undefined → true',
           saveFavorites({}, () => undefined), true);
        eq('write returns false → false',
           saveFavorites({}, () => false), false);
    }

    eq('write throws → false',
       saveFavorites({}, () => { throw new Error('fail'); }), false);
}
