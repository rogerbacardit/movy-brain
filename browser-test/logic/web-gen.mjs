/* browser-test/logic/web-gen.mjs — the RithmGen panel of the /kits page (brain/web-gen.ts)
 * with a fake module that answers like movy-rithmgen/src/rithmgen.c. Run by browser-test/logic.mjs. */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nweb-gen (RithmGen panel):');
    const G = await import('../../dist/esm/brain/web-gen.js');
    const f = { at: '0midi_fx1', reads: [], edits: [], leds: '7F777773' + '78'.repeat(12),
        v: { style: 1, density: 50, variation: 30, triplet: 0, layers: 16, swap: 0, repeat: 0, rate: 1, gate: 1, pos: 2, decay: 20, play: 1, follow: 0, seed: 4 } };
    const get = (t, k) => {
        const ck = k.slice(0, 8), rest = k.slice(8);
        if (t + ck !== f.at) return rest === '_module' ? 'other' : null;
        return { _module: 'rithmgen', ':state': JSON.stringify(f.v), ':status_text': '12:INDU 90BPM L16 #4', ':step_leds': f.leds,
            ':chain_params': JSON.stringify([{ key: 'density' }, { key: 'style', options: ['a', 'b', 'c'], short_options: ['A', 'B', 'C'] }]) }[rest] ?? null;
    };
    const ctx = {
        getMany: (t, ks) => { f.reads.push([t, ...ks]); return ks.map((k) => get(t, k)); },
        edit: (t, k, v, old) => { f.v[k.slice(9)] = +v; f.edits.push([t, k, v, old].join()); },
        editWhole: (t, ck, k, v, was, now) => {
            f.edits.push([t, ck, k, v, was, now]);
            if (k === 'style') Object.assign(f.v, { style: +v, density: 70, layers: 8 }); else f.v.seed++;
        },
    };
    const run_ = (n) => { for (let i = 0; i < n; i++) G.genTick(ctx); };
    const set = (k, v, t = 1) => G.genOp(ctx, { op: 'genSet', t, k, v });

    G.genReset(); run_(50);
    eq('nothing is read or published until a page asks', [f.reads.length, G.genSnap()].join(), '0,');
    eq('watch', G.genOp(ctx, { op: 'genWatch' }), null); run_(1);
    let s = G.genSnap();
    eq('T1 found at once', [s.t, s.ck, s.v.density, s.text, s.styles.join('')].join(), '1,midi_fx1,50,INDU 90BPM L16 #4,abc');
    eq('the playhead is left out of the steps', s.steps, '7F777773' + '73777777'.repeat(3));
    f.reads = []; run_(100);
    eq('idle cost: 4 round trips a second', f.reads.length, 20);

    eq('an edit', set('density', 61.4), null);
    eq('is whole, with the old value for undo', f.edits.at(-1), '0,midi_fx1:density,61,50');
    eq('and shows before the next look', G.genSnap().v.density, 61);
    set('layers', 0); set('rate', 99);
    eq('clamped', [f.v.layers, f.v.rate].join(), '1,4');
    const before = JSON.stringify(f.v);
    set('style', 2);
    eq('a style: undo restores the whole state, earlier edits included', [f.edits.at(-1)[4] === before, f.edits.at(-1)[5]].join(), 'true,{"style":2}');
    run_(1); s = G.genSnap();
    eq('and what it reset is read on the next tick', [s.v.style, s.v.density, s.v.layers].join(), '2,70,8');
    set('regen', 1); run_(1);
    eq('NEW: next seed, undoable', [G.genSnap().v.seed, JSON.parse(f.edits.at(-1)[4]).seed, f.edits.at(-1)[5]].join(), '5,4,{"seed":5}');
    const n = f.edits.length;
    eq('junk is refused', [set('seed', 3), set('constructor', 1), set('density', '5'), set('density', NaN)].join(), Array(4).fill('bad op').join());
    set('style', 2); eq('and neither that nor the same value writes', f.edits.length, n);
    set('style', 99); eq('no style past the list', f.v.style, 2);

    f.at = '4midi_fx2'; run_(5 * 6);
    eq('moved to T5, second slot: followed', [G.genSnap().t, G.genSnap().ck].join(), '5,midi_fx2');
    eq('an edit meant for the old track is refused', set('density', 1), 'RithmGen is on another track');
    f.at = ''; run_(5);
    eq('gone: still looking', G.genSnap(), undefined); run_(5 * 16);
    eq('on no track: said, and edits refused', [G.genSnap() === null, set('density', 1)].join(), 'true,no RithmGen');
    run_(20 * 60 * 3 + 1); f.reads = []; run_(50);
    eq('the page is gone: stops', [G.genSnap(), f.reads.length].join(), ',0');
    G.genReset();
}
