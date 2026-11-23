/* browser-test/logic/pad-owner.mjs — who owns a track's pads (model/pad-owner.ts). */
import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\npad owner (midi_fx1 vs synth):');
    const { pickPadOwner } = await import('../../dist/esm/model/pad-owner.js');
    const mk = (id, keys, pads) => ({ id, getFeedbackKeys: () => keys, getDrumConfig: () => pads ? { padCount: pads } : null });
    const synth = mk('synth', null, 0);
    eq('plain fx + synth -> synth', pickPadOwner([mk('fx', null, 0), synth]).id, 'synth');
    eq('fx declares drums -> fx', pickPadOwner([mk('fx', null, 32), synth]).id, 'fx');
    eq('fx declares feedback -> fx', pickPadOwner([mk('fx', { ledsKey: 'x' }, 0), synth]).id, 'fx');
    eq('fx wins over a drum synth', pickPadOwner([mk('fx', { ledsKey: 'x' }, 0), mk('synth', null, 16)]).id, 'fx');
    eq('no fx -> synth', pickPadOwner([undefined, synth]).id, 'synth');
    eq('empty -> undefined', pickPadOwner([]), undefined);
    eq('null -> undefined', pickPadOwner(null), undefined);
}
