/* browser-test/logic/live-logic.mjs — Blackstar Live Logic footswitch: the
 * recogniser (midi/live-logic.ts), the forwarding to a pedal_param module
 * (midi/external.ts + keyboard/module-input.ts) and the extmap that keeps the
 * pedal's notes from sounding (track/ext-route.ts).
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, lastMusicalOp, _log } from './harness.mjs';

export async function run() {
    _log('\nLive Logic pedal:');
    const { liveLogicEvent, pedalValue } = await import('../../dist/esm/midi/live-logic.js');
    const { feedbackKeysOf } = await import('../../dist/esm/keyboard/module-feedback.js');
    const { installMockEngine, uninstallMockEngine } = await import('../mock-engine.mjs');
    const { seqEngineTick, resetSeqEngine } = await import('../../dist/esm/seq/engine.js');
    const { resetSeqState } = await import('../../dist/esm/seq/state.js');
    const { resetStepRec } = await import('../../dist/esm/seq/step-rec.js');
    const { resetSeqChord } = await import('../../dist/esm/seq/router-pads.js');
    const { selectTrack } = await import('../../dist/esm/track/focus.js');
    const { appState } = await import('../../dist/esm/app/state.js');
    const { onMidiMessageExternal } = await import('../../dist/esm/midi/external.js');

    const v = (...b) => { const e = liveLogicEvent(b); return e ? pedalValue(e) : null; };
    eq('switch 1 press', v(0x90, 1, 127), '1:d');
    eq('switch 4 release (Note Off)', v(0x80, 4, 0), '4:u');
    eq('switch 2 release as Note On vel 0', v(0x90, 2, 0), '2:u');
    eq('switch 5 is PC 1 (press only)', v(0xC0, 1, 0), '5:d');
    eq('switch 6 is PC 2, also as 2 bytes', v(0xC0, 2), '6:d');
    eq('note 5 is not a switch', v(0x90, 5, 127), null);
    eq('note 60 is not a switch', v(0x90, 60, 100), null);
    eq('note 1 on another channel is not a switch', v(0x91, 1, 127), null);
    eq('PC 3 is not a switch', v(0xC0, 3, 0), null);
    eq('PATCH mode (PC on ch6) is ignored', v(0xC5, 1, 0), null);
    eq('a CC is not a switch', v(0xB0, 1, 127), null);
    for (const c of [[0xF0, 0, 0], [0x74, 1, 0], [0x4D, 0x43, 1], [0, 0x46, 1], [0, 3, 0xF7]])
        eq('SysEx chunk ' + c.join(',') + ' is not an event', liveLogicEvent(c), null);
    eq('pedal_param is a declared key', feedbackKeysOf({ pedal_param: 'pedal' }).pedalKey, 'pedal');
    eq('track_mute_param / transport_param are declared keys', [feedbackKeysOf({ track_mute_param: 'm' }).muteKey, feedbackKeysOf({ transport_param: 't' }).transportKey].join(), 'm,t');
    eq('a module declaring neither has no mute/transport key', feedbackKeysOf({ pedal_param: 'p' }).muteKey, null);

    const engine = installMockEngine();
    const reset = () => { resetSeqEngine(); resetSeqState(); resetStepRec(); resetSeqChord(); engine.reset(); };
    const lastOp = () => lastMusicalOp(engine.ops);
    const ext = (...b) => { onMidiMessageExternal(b); seqEngineTick(); };
    const withSlot = (t, keys) => {
        const prev = appState.trackModels[t];
        appState.trackModels[t] = [prev?.[0], {
            getDrumConfig: () => null, getFeedbackKeys: () => keys, getComponentKey: () => 'synth',
        }, ...(prev?.slice(2) ?? [])];
        return () => { appState.trackModels[t] = prev; };
    };
    const pedalKeys = { pedalKey: 'pedal' };
    const written = (t) => engine.params['ch' + t + ':synth:pedal'];
    const sysex = [[0xF0, 0, 0], [0x74, 1, 0], [0x4D, 0x43, 1], [0, 0x46, 1], [0, 1, 0xF7]];

    /* No module declares pedal_param: today's behaviour, notes record. */
    reset(); selectTrack(2); seqEngineTick(); seqEngineTick();
    ext(0x90, 1, 127);
    eq('without a pedal module a ch1 note still records', lastOp(), 'non 2 1 127');
    ext(0x80, 1, 0);
    eq('and the extmap is untouched', engine.params.extmap, '2');

    /* The active track declares it. */
    reset();
    const u2 = withSlot(2, pedalKeys), u5 = withSlot(5, pedalKeys);
    selectTrack(5); seqEngineTick(); seqEngineTick();
    const n0 = engine.ops.length;
    ext(0x90, 3, 127);
    eq('a press reaches the active pedal track', written(5), '3:d');
    ext(0x80, 3, 0);
    eq('the release too', written(5), '3:u');
    ext(0xC0, 2, 0);
    eq('PC 2 is switch 6', written(5), '6:d');
    for (const c of sysex) ext(...c);
    eq('SysEx chunks write nothing new', written(5), '6:d');
    eq('and nothing was recorded', engine.ops.length, n0);

    /* Only another track declares it: the lowest index wins over a later one. */
    selectTrack(3); seqEngineTick();
    engine.params['ch2:synth:pedal'] = undefined;
    ext(0x90, 1, 127);
    eq('else the lowest-index declaring track', written(2), '1:d');
    eq('not the later one', written(5), '6:d');
    u2(); u5();

    /* extmap: pedal notes dead, CCs and other notes alive. */
    reset();
    const u3 = withSlot(3, pedalKeys);
    selectTrack(3); seqEngineTick(); seqEngineTick();
    const m = engine.params.extmap.split(';');
    eq('a pedal module adds a channel-1 route', m.length, 2);
    eq('the active destination is unchanged', m[0], '3');
    eq('ch1 lists notes 36..127 only (1-4 dead)', m[1].startsWith('1:3,36,37,38,') && m[1].endsWith(',126,127'), true);
    eq('ch1 list has 92 notes', m[1].split(',').length - 1, 92);
    u3();
    seqEngineTick();
    eq('unloading the module restores the plain route', engine.params.extmap, '3');

    uninstallMockEngine();
    reset();
}
