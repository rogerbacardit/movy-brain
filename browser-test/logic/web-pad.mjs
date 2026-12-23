/* browser-test/logic/web-pad.mjs — the DR32 panel of the /kits page (brain/web-pad.ts)
 * with a fake module that answers like dsp/dr32_params.c. Run by browser-test/logic.mjs. */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nweb-pad (DR32 pad panel):');
    const P = await import('../../dist/esm/brain/web-pad.js');
    const pad = (i) => ({ sample: `/data/x/Hit ${i}.wav`, frames: '9', start: '0', end: '1', transpose: '0', detune: '0', choke: '0', volume: '-3.5',
        atk_knob: '0.0000', hold_knob: '0.3569', dcy_knob: '0.5000', env_mode: 'Trigger', cutoff: '22000', resonance: '0', peak_db: '0', filter_type: 'Lowpass', filter_on: '0', waveform: '-5,5' });
    const f = { dr: true, cur: 1, engine: '0', link: 'One', kit: '/k/a.json', pads: Array.from({ length: 33 }, (_, i) => pad(i)), reads: [], edits: [] };
    const get = (k) => {
        if (!f.dr) return null;
        const head = { kit: f.kit, ui_current_pad: String(f.cur), ui_engine: f.engine, link: f.link };
        if (k in head) return head[k];
        const m = /^pad(\d*)_(.+)$/.exec(k);
        return f.pads[m[1] || f.cur][m[2]] ?? null;
    };
    const ctx = {
        getMany: (ks) => { f.reads.push(ks); return ks.map(get); },
        set: (k, v) => { if (k === 'ui_current_pad') f.cur = +v; },
        edit: (k, v, old, label) => { const m = /^pad(\d+)_(.+)$/.exec(k); f.pads[m[1]][m[2]] = v; f.edits.push([k, v, old, label].join()); },
    };
    const run_ = (n) => { for (let i = 0; i < n; i++) P.padTick(ctx); };
    const op = (o) => P.padOp(ctx, o);

    P.padReset(); run_(50);
    eq('nothing is read or published until a page asks', [f.reads.length, P.padSnap()].join(), '0,');
    eq('watch', op({ op: 'padWatch' }), null); run_(1);
    let s = P.padSnap();
    eq('the pad in focus, at once', [s.n, s.v.volume, s.v.filter_type, s.names[1], s.synth].join(), '1,-3.5,Lowpass,Hit 2,false');
    eq('all 14 cells and the gain that swaps with resonance', Object.keys(s.v).length, 15);
    eq('the waveform waits one look', s.wave, ''); run_(5);
    eq('then comes', P.padSnap().wave, '-5,5');
    f.reads = []; run_(100);
    eq('idle cost: 4 round trips a second, nothing else', [f.reads.length, new Set(f.reads.map((r) => r.length)).size].join(), '20,1');

    eq('an edit', op({ op: 'padSet', pad: 1, k: 'cutoff', v: 1200.123456 }), null);
    eq('names the pad, keeps the old value for undo', f.edits.at(-1), 'pad1_cutoff,1200.1235,22000,PAD 1');
    eq('and shows before the next look', P.padSnap().v.cutoff, '1200.1235');
    op({ op: 'padSet', pad: 1, k: 'cutoff', v: 99999 }); op({ op: 'padSet', pad: 1, k: 'transpose', v: -3.4 });
    eq('clamped; whole numbers stay whole', [f.pads[1].cutoff, f.pads[1].transpose].join(), '22000,-3');
    op({ op: 'padSet', pad: 1, k: 'filter_type', v: 'Peak' });
    eq('an option by name', f.pads[1].filter_type, 'Peak');
    const n = f.edits.length;
    eq('junk is refused', [op({ op: 'padSet', pad: 1, k: 'filter_type', v: 'Nope' }), op({ op: 'padSet', pad: 1, k: 'sample', v: 'x' }), op({ op: 'padSet', pad: 1, k: 'constructor', v: 1 }),
        op({ op: 'padSet', pad: 1, k: 'cutoff', v: '5' }), op({ op: 'padSet', pad: 33, k: 'cutoff', v: 5 }), op({ op: 'padPick', pad: 0 })].join(), Array(6).fill('bad op').join());
    op({ op: 'padSet', pad: 1, k: 'transpose', v: -3 });
    eq('and neither that nor the same value writes', f.edits.length, n);

    op({ op: 'padPick', pad: 5 }); run_(1);
    eq('picking a pad moves the module', [f.cur, P.padSnap().n].join(), '5,5');
    f.cur = 7; run_(5);
    eq('a pad pressed on the Move moves the page', P.padSnap().n, 7);
    eq('an edit for the pad left behind is refused', op({ op: 'padSet', pad: 5, k: 'volume', v: 0 }), 'that pad is no longer selected');
    f.engine = '3'; run_(5);
    eq('a synth pad: no sample parameters', [P.padSnap().synth, op({ op: 'padSet', pad: 7, k: 'start', v: 0.5 }), op({ op: 'padSet', pad: 7, k: 'volume', v: 0 })].join(), 'true,bad op,');
    f.kit = '/k/b.json'; f.pads[2].sample = '/y/New Snare.aif'; run_(5);
    eq('a new kit: new names', P.padSnap().names[1], 'New Snare');
    f.dr = false; run_(5);
    eq('no DR32: said, and edits refused', [P.padSnap(), op({ op: 'padSet', pad: 7, k: 'volume', v: 1 })].join(), ',T1 has no DR32');
    run_(20 * 60 * 3 + 1); f.reads = []; run_(50);
    eq('the page is gone: stops', [P.padSnap(), f.reads.length].join(), ',0');
    P.padReset();
}
