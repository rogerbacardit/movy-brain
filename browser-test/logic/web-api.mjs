/* browser-test/logic/web-api.mjs — Brain web manager ops (brain/web-api.ts), pure.
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nweb-api (snapshot + ops):');
    const M = await import('../../dist/esm/brain/model.js');
    const W = await import('../../dist/esm/brain/web-api.js');

    const mk = () => {
        const brains = { u1: { v: 1, intro: -1, songs: [M.newSong('A', [0, 1]), M.newSong('B', [2])] },
            u2: { v: 1, intro: -1, songs: [M.newSong('C', [4])] } };
        const setlists = { active: 'sl1', lists: [{ id: 'sl1', name: 'TOUR', songs: [
            { uuid: 'u1', name: 'ONE' }, { uuid: 'u2', name: 'TWO' }, { uuid: 'u3', name: 'THREE' }] }] };
        return W.webStateNew(brains, setlists, 5);
    };
    const j = (x) => JSON.stringify(x);
    const s0 = mk();

    /* ---- snapshot ---- */
    eq('snapshot is stable', j(W.snapshot(s0)), j(W.snapshot(mk())));
    eq('snapshot is JSON round-trippable', j(JSON.parse(j(W.snapshot(s0)))), j(W.snapshot(s0)));
    const sn = W.snapshot(s0);
    eq('snapshot carries version, brains per Set, setlists', [sn.v, Object.keys(sn.brains).length, sn.brains.u1.songs.length, sn.setlists.length].join(), '5,2,2,2');   // the 2nd is ARCHIVED, always last
    eq('snapshot song fields', [sn.brains.u1.songs[0].name, sn.brains.u1.songs[0].bpm, sn.brains.u1.songs[0].end, sn.brains.u1.songs[0].ramp, sn.brains.u1.songs[0].order.join('')].join(), 'A,0,stop,4,01');
    eq('snapshot setlist order + Set per song', sn.setlists[0].songs.map((x) => x.set).join(), 'u1,u2,u3');
    sn.brains.u1.songs[0].order.push(9);
    eq('snapshot is a copy', s0.brains.u1.songs[0].order.length, 2);

    /* ---- valid ops (each checked on the result, and the original untouched) ---- */
    const before = j(W.snapshot(s0));
    const ok = (label, op, check) => {
        const r = W.applyOp(s0, op);
        eq(label + ' accepted', r.ok, true);
        eq(label, check(r.state), true);
        eq(label + ': version +1', r.state.v, 6);
        eq(label + ': original untouched', j(W.snapshot(s0)), before);
    };
    ok('songSet name', { op: 'songSet', set: 'u1', song: 0, field: 'name', value: ' NEW ' }, (s) => s.brains.u1.songs[0].name === 'NEW');
    ok('songSet bpm', { op: 'songSet', set: 'u1', song: 1, field: 'bpm', value: 128.5 }, (s) => s.brains.u1.songs[1].bpm === 128.5);
    eq('songSet bpm 0 (leave tempo) accepted', W.applyOp(W.applyOp(s0, { op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: 90 }).state,
        { op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: 0 }).state.brains.u1.songs[0].bpm, 0);
    ok('songSet key', { op: 'songSet', set: 'u1', song: 0, field: 'key', value: 'A#m' }, (s) => s.brains.u1.songs[0].key === 'A#m');
    ok('songSet end', { op: 'songSet', set: 'u1', song: 0, field: 'end', value: 'transition' }, (s) => s.brains.u1.songs[0].end === 'transition');
    ok('songSet ramp', { op: 'songSet', set: 'u1', song: 0, field: 'ramp', value: 8 }, (s) => s.brains.u1.songs[0].transitionBars === 8);
    ok('songSet intro', { op: 'songSet', set: 'u1', song: 0, field: 'intro', value: 3 }, (s) => s.brains.u1.intro === 3);
    ok('songSet bridge', { op: 'songSet', set: 'u1', song: 0, field: 'bridge', value: 5 }, (s) => s.brains.u1.songs[0].bridge === 5);
    ok('songSteps scenes', { op: 'songSteps', set: 'u1', song: 0, steps: [7, 0, 0, 3] }, (s) => s.brains.u1.songs[0].order.join('') === '7003');
    ok('songSteps with bars', { op: 'songSteps', set: 'u1', song: 0, steps: [{ scene: 1, bars: 2 }, 2] }, (s) => s.brains.u1.songs[0].stepBars.join() === '2,0');
    ok('songSteps 128 steps', { op: 'songSteps', set: 'u1', song: 0, steps: new Array(128).fill(1) }, (s) => s.brains.u1.songs[0].order.length === 128);
    ok('songSet on another Set', { op: 'songSet', set: 'u2', song: 0, field: 'name', value: 'Z' }, (s) => s.brains.u2.songs[0].name === 'Z' && s.brains.u1.songs[0].name === 'A');
    ok('songAdd', { op: 'songAdd', set: 'u1' }, (s) => s.brains.u1.songs.length === 3);
    ok('songAdd with order', { op: 'songAdd', set: 'u2', order: [3, 3] }, (s) => s.brains.u2.songs[1].order.join('') === '33');
    ok('songAdd creates the Brain of a new Set', { op: 'songAdd', set: 'u9' }, (s) => s.brains.u9.songs.length === 1);
    ok('songDel', { op: 'songDel', set: 'u1', song: 0 }, (s) => s.brains.u1.songs.length === 1 && s.brains.u1.songs[0].name === 'B');
    ok('stepBars', { op: 'stepBars', set: 'u1', song: 0, step: 1, bars: 8 }, (s) => s.brains.u1.songs[0].stepBars.join() === '0,8');
    ok('stepAdd repeats a scene with other bars', { op: 'stepAdd', set: 'u1', song: 0, at: 1, scene: 0, bars: 2 },
        (s) => s.brains.u1.songs[0].order.join('') === '010' && s.brains.u1.songs[0].stepBars.join() === '0,0,2');
    ok('stepAdd at top', { op: 'stepAdd', set: 'u1', song: 0, at: -1, scene: 5 }, (s) => s.brains.u1.songs[0].order.join('') === '501');
    ok('stepDel', { op: 'stepDel', set: 'u1', song: 0, step: 0 }, (s) => s.brains.u1.songs[0].order.join('') === '1');
    ok('stepMove', { op: 'stepMove', set: 'u1', song: 0, step: 0, dir: 1 }, (s) => s.brains.u1.songs[0].order.join('') === '10');
    ok('setlistAdd', { op: 'setlistAdd' }, (s) => s.setlists.lists.length === 2);
    ok('setlistDel', { op: 'setlistDel', list: 'sl1' }, (s) => s.setlists.lists.length === 0);
    ok('setlistSongAdd', { op: 'setlistSongAdd', list: 'sl1', set: 'u2', name: 'TWO' }, (s) => s.setlists.lists[0].songs.length === 4);
    ok('setlistSongDel', { op: 'setlistSongDel', list: 'sl1', song: 0 }, (s) => s.setlists.lists[0].songs.map((x) => x.uuid).join() === 'u2,u3');
    ok('setlistSongMove', { op: 'setlistSongMove', list: 'sl1', song: 0, dir: 1 }, (s) => s.setlists.lists[0].songs.map((x) => x.uuid).join() === 'u2,u1,u3');
    /* repeated step with different durations, then back to back stepBars */
    const rep = W.applyOp(W.applyOp(s0, { op: 'stepAdd', set: 'u1', song: 0, at: 0, scene: 0, bars: 2 }).state,
        { op: 'stepBars', set: 'u1', song: 0, step: 0, bars: 16 }).state;
    eq('same scene twice, durations 16 and 2', W.snapshot(rep).brains.u1.songs[0].steps.map((x) => x.scene + ':' + x.bars).join(), '0:16,0:2,1:4');
    ok('setlistRename', { op: 'setlistRename', list: 'sl1', name: 'GIG' }, (s) => s.setlists.lists[0].name === 'GIG');
    ok('setlistOrder', { op: 'setlistOrder', list: 'sl1', order: [2, 0, 1] }, (s) => s.setlists.lists[0].songs.map((x) => x.uuid).join() === 'u3,u1,u2');
    ok('setlistSongSet replace', { op: 'setlistSongSet', list: 'sl1', song: 1, set: 'u9', name: 'NINE' }, (s) => s.setlists.lists[0].songs[1].uuid === 'u9');
    ok('setlistSongSet append', { op: 'setlistSongSet', list: 'sl1', song: 3, set: 'u4' }, (s) => s.setlists.lists[0].songs.length === 4);

    /* ---- rejections: ok false, original returned, no version change ---- */
    const bad = (label, op) => {
        const r = W.applyOp(s0, op);
        eq('reject ' + label, [r.ok, typeof r.error, r.state === s0].join(), 'false,string,true');
    };
    bad('unknown op', { op: 'eval', code: '1' });
    bad('null op', null);
    bad('no set', { op: 'songSet', song: 0, field: 'name', value: 'x' });
    bad('unknown set', { op: 'songSet', set: 'nope', song: 0, field: 'name', value: 'x' });
    bad('__proto__ set', { op: 'songAdd', set: '__proto__' });
    bad('songAdd bad scene', { op: 'songAdd', set: 'u1', order: [32] });
    bad('songDel unknown set', { op: 'songDel', set: 'nope', song: 0 });
    bad('songDel bad index', { op: 'songDel', set: 'u1', song: 2 });
    bad('stepBars 65', { op: 'stepBars', set: 'u1', song: 0, step: 0, bars: 65 });
    bad('stepBars bad step', { op: 'stepBars', set: 'u1', song: 0, step: 2, bars: 4 });
    bad('stepBars fractional', { op: 'stepBars', set: 'u1', song: 0, step: 0, bars: 1.5 });
    bad('stepAdd at out of range', { op: 'stepAdd', set: 'u1', song: 0, at: 2, scene: 0 });
    bad('stepAdd scene 32', { op: 'stepAdd', set: 'u1', song: 0, at: 0, scene: 32 });
    bad('stepAdd bars -1', { op: 'stepAdd', set: 'u1', song: 0, at: 0, scene: 0, bars: -1 });
    bad('stepDel last step', { op: 'stepDel', set: 'u1', song: 1, step: 0 });
    bad('stepDel bad step', { op: 'stepDel', set: 'u1', song: 0, step: 5 });
    bad('stepMove past the end', { op: 'stepMove', set: 'u1', song: 0, step: 1, dir: 1 });
    bad('stepMove bad dir', { op: 'stepMove', set: 'u1', song: 0, step: 0, dir: 2 });
    bad('setlistDel unknown', { op: 'setlistDel', list: 'zz' });
    bad('setlistSongAdd unknown list', { op: 'setlistSongAdd', list: 'zz', set: 'u1' });
    bad('setlistSongAdd empty set', { op: 'setlistSongAdd', list: 'sl1', set: '' });
    bad('setlistSongDel bad index', { op: 'setlistSongDel', list: 'sl1', song: 3 });
    bad('setlistSongMove first up', { op: 'setlistSongMove', list: 'sl1', song: 0, dir: -1 });
    bad('setlistSongMove bad dir', { op: 'setlistSongMove', list: 'sl1', song: 0, dir: 0 });
    /* limits: 32 songs per setlist, 16 setlists, 128 steps, 32 songs per Set */
    let full = s0;
    for (let i = 0; i < 29; i++) full = W.applyOp(full, { op: 'setlistSongAdd', list: 'sl1', set: 'x' + i }).state;
    eq('setlist fills to 32', full.setlists.lists[0].songs.length, 32);
    eq('33rd song rejected', W.applyOp(full, { op: 'setlistSongAdd', list: 'sl1', set: 'y' }).ok, false);
    let sls = s0;
    for (let i = 0; i < 15; i++) sls = W.applyOp(sls, { op: 'setlistAdd' }).state;
    eq('16 setlists', sls.setlists.lists.length, 16);
    eq('17th setlist rejected', W.applyOp(sls, { op: 'setlistAdd' }).ok, false);
    const big = W.applyOp(s0, { op: 'songSteps', set: 'u1', song: 0, steps: new Array(128).fill(1) }).state;
    eq('129th step rejected', W.applyOp(big, { op: 'stepAdd', set: 'u1', song: 0, at: 0, scene: 0 }).ok, false);
    let sg = s0;
    for (let i = 0; i < 30; i++) sg = W.applyOp(sg, { op: 'songAdd', set: 'u1' }).state;
    eq('32 songs per Set', sg.brains.u1.songs.length, 32);
    eq('33rd song rejected', W.applyOp(sg, { op: 'songAdd', set: 'u1' }).ok, false);
    bad('unknown field', { op: 'songSet', set: 'u1', song: 0, field: 'cues', value: 1 });
    bad('bad song index', { op: 'songSet', set: 'u1', song: 2, field: 'name', value: 'x' });
    bad('negative song index', { op: 'songSet', set: 'u1', song: -1, field: 'name', value: 'x' });
    bad('empty name', { op: 'songSet', set: 'u1', song: 0, field: 'name', value: '  ' });
    bad('bpm too low', { op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: 19 });
    bad('bpm too high', { op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: 301 });
    bad('bpm NaN', { op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: NaN });
    bad('bpm string', { op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: '120' });
    bad('unknown key', { op: 'songSet', set: 'u1', song: 0, field: 'key', value: 'H' });
    bad('unknown end', { op: 'songSet', set: 'u1', song: 0, field: 'end', value: 'loop' });
    bad('ramp 0', { op: 'songSet', set: 'u1', song: 0, field: 'ramp', value: 0 });
    bad('ramp 33', { op: 'songSet', set: 'u1', song: 0, field: 'ramp', value: 33 });
    bad('intro 32', { op: 'songSet', set: 'u1', song: 0, field: 'intro', value: 32 });
    bad('bridge -2', { op: 'songSet', set: 'u1', song: 0, field: 'bridge', value: -2 });
    bad('empty steps', { op: 'songSteps', set: 'u1', song: 0, steps: [] });
    bad('129 steps', { op: 'songSteps', set: 'u1', song: 0, steps: new Array(129).fill(0) });
    bad('scene 32', { op: 'songSteps', set: 'u1', song: 0, steps: [32] });
    bad('scene 1.5', { op: 'songSteps', set: 'u1', song: 0, steps: [1.5] });
    bad('step bars 65', { op: 'songSteps', set: 'u1', song: 0, steps: [{ scene: 0, bars: 65 }] });
    bad('steps not an array', { op: 'songSteps', set: 'u1', song: 0, steps: 'x' });
    bad('setlist rename unknown list', { op: 'setlistRename', list: 'nope', name: 'x' });
    bad('setlist rename empty', { op: 'setlistRename', list: 'sl1', name: '' });
    bad('order wrong length', { op: 'setlistOrder', list: 'sl1', order: [0, 1] });
    bad('order duplicate', { op: 'setlistOrder', list: 'sl1', order: [0, 0, 1] });
    bad('order out of range', { op: 'setlistOrder', list: 'sl1', order: [0, 1, 3] });
    bad('setlistSongSet index past end+1', { op: 'setlistSongSet', list: 'sl1', song: 4, set: 'x' });
    bad('setlistSongSet empty set', { op: 'setlistSongSet', list: 'sl1', song: 0, set: '' });
    bad('setlistSongSet unknown list', { op: 'setlistSongSet', list: 'zz', song: 0, set: 'x' });

    /* ---- version ---- */
    eq('no-op keeps the version', W.applyOp(s0, { op: 'songSet', set: 'u1', song: 0, field: 'end', value: 'stop' }).state.v, 5);
    const r1 = W.applyOp(s0, { op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: 100 });
    const r2 = W.applyOp(r1.state, { op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: 110 });
    eq('version climbs one per change', [r1.state.v, r2.state.v].join(), '6,7');
    eq('the second op did not touch the first result', r1.state.brains.u1.songs[0].bpm, 100);
}
