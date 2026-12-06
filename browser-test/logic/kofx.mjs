/* browser-test/logic/kofx.mjs — Brain's KO FX (brain/kofx.ts): momentary
 * master-chain effect on Live's third pad row.
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, ok, _log } from './harness.mjs';

export async function run() {
    _log('\nbrain KO FX (movy-kofx on the master chain):');
    const K = await import('../../dist/esm/brain/kofx.js');
    const L = await import('../../dist/esm/brain/live.js');
    const { encodeBulk, decodeBulk } = await import('../../dist/esm/track/bulk.js');
    const { serializeUiState, applyUiState } = await import('../../dist/esm/seq/ui-state.js');

    const saved = { set: globalThis.host_module_set_param, get: globalThis.host_module_get_param, bulk: globalThis.shadow_get_params };
    const writes = [];
    let mods = ['', '', '', ''];          // what the 4 master positions hold
    const kn = {};                        // module-side fx / knob echo (only what the test needs)
    globalThis.host_module_set_param = (k, v) => {
        writes.push([k, v]);
        const m = k.match(/^mfx:fx(\d):module$/);
        if (m) mods[+m[1] - 1] = v;
        return true;
    };
    const answer = (k) => {
        const m = k.match(/^mfx:fx(\d):(.*)$/);
        if (!m) return null;
        if (m[2] === 'module') return mods[+m[1] - 1];
        return null;
    };
    globalThis.host_module_get_param = (k) => answer(k);
    globalThis.shadow_get_params = (_a, _b, payload) => encodeBulk(decodeBulk(payload).map((k) => answer(k) ?? ''));

    const settle = () => { for (let i = 0; i < 40 && K.kofxState() !== 'ready'; i++) K.kofxTick(0); };
    const fresh = (o) => { writes.length = 0; K.kofxReset(); K.kofxLoad(o); settle(); };
    const tail = () => writes.splice(0).map((w) => w[0].replace('mfx:', '') + '=' + w[1]);
    const PAD = 68;                       // PAD_MIN in the pads' note range

    try {
        /* ---- slot choice: last empty position, never a user's FX ---- */
        mods = ['reverb', '', 'delay', ''];
        fresh(undefined);
        eq('loads into the LAST empty slot', K.kofxSlot(), 4);
        ok('the load went to mfx:fx4:module', writes.some((w) => w[0] === 'mfx:fx4:module' && w[1] === 'movy-kofx'));
        ok('and reached ready', K.kofxState() === 'ready');
        eq('the user\'s FX are untouched', mods.slice(0, 3).join(), 'reverb,,delay');
        mods = ['a', 'b', 'c', 'd']; fresh(undefined);
        eq('all four taken: it does NOT load', K.kofxState(), 'full');
        mods = ['a', 'b', 'movy-kofx', 'd']; fresh(undefined);
        eq('an existing movy-kofx is reused, in place', K.kofxSlot() + ':' + K.kofxState(), '3:ready');
        mods = ['', '', '', 'x']; fresh(undefined);
        eq('with the last taken, the last empty one', K.kofxSlot(), 3);

        /* ---- pad down / up: only sets, fx before active ---- */
        mods = ['', '', '', '']; fresh(undefined); tail();
        L.brainPad(PAD + 8 + 3, PAD, false);
        eq('pad 11 down: fx=3 then active=1', tail().join(), 'fx4:fx=3,fx4:active=1');
        L.brainPadUp(PAD + 8 + 3, PAD);
        eq('release: active=0', tail().join(), 'fx4:active=0');
        L.brainPad(PAD + 8, PAD, true);
        ok('Shift+pad does NOT activate', !tail().some((w) => w.includes('active')) && !K.kofxActive() && K.kofxVM() === null);
        L.brainPadUp(PAD + 8, PAD); eq('and its release sends nothing', tail().join(), '');
        L.brainPad(PAD + 7, PAD, false); L.brainPad(PAD + 16, PAD, false); L.brainPad(PAD + 24, PAD, false);
        eq('pads outside row 3 send nothing to the master', tail().join(), '');
        L.brainPadUp(PAD + 7, PAD); L.brainPadUp(PAD + 16, PAD); L.brainPadUp(PAD + 24, PAD); tail();

        /* ---- two pads: the last wins, release returns to the other ---- */
        L.brainPad(PAD + 8 + 1, PAD, false); tail();
        L.brainPad(PAD + 8 + 5, PAD, false);
        eq('second pad takes over', tail().join(), 'fx4:fx=5,fx4:active=1');
        L.brainPadUp(PAD + 8 + 5, PAD);
        eq('releasing it goes back to the first', tail().join(), 'fx4:fx=1,fx4:active=1');
        L.brainPadUp(PAD + 8 + 1, PAD);
        eq('releasing the last silences', tail().join(), 'fx4:active=0');
        L.brainPad(PAD + 8 + 1, PAD, false); L.brainPad(PAD + 8 + 5, PAD, false); tail();
        L.brainPadUp(PAD + 8 + 1, PAD);
        eq('releasing the OLDER pad changes nothing', tail().join(), '');
        L.brainPadUp(PAD + 8 + 5, PAD);
        eq('then the last release is active=0', tail().join(), 'fx4:active=0');

        /* ---- knobs: effect mode vs macros ---- */
        const bpmCalls = writes.length;
        L.brainKnob(2, 5, false);
        eq('no effect held: the knob is a macro, nothing to the master', tail().join(), '');
        L.brainPad(PAD + 8 + 1, PAD, false); tail();
        L.brainKnob(2, 10, false);
        eq('effect held: K3 of the mode (STUTTER K3 0.00 + 0.10)', tail().join(), 'fx4:k3=0.1');
        L.brainKnob(0, -100, false);
        eq('clamped at 0', tail().join(), 'fx4:k1=0');
        eq('stored per mode', K.kofxData().k[1][2] + ',' + K.kofxData().k[0][2], '0.1,0.5');
        const vm = K.kofxVM();
        eq('the screen gets the name and 8 labelled values', vm.name + '|' + vm.cells.length + '|' + vm.cells[2].label + '=' + vm.cells[2].value, 'STUTTER|8|DCY=10');
        L.brainPadUp(PAD + 8 + 1, PAD); tail();
        ok('no VM once released', K.kofxVM() === null);
        ok('pad LEDs: row 3 has its own colour, idle vs active',
            L.brainPadColor(9) === 115 && (L.brainPad(PAD + 9, PAD, false), L.brainPadColor(9)) === 120);
        L.brainPadUp(PAD + 9, PAD); tail();

        /* ---- Shift + pad: reset that mode to the factory values ---- */
        K.kofxData().k[3][0] = 0.9; K.kofxData().k[3][7] = 0.1; K.kofxData().k[2][1] = 0.9; tail();
        L.brainPad(PAD + 8 + 3, PAD, true);
        eq('reset: fx first, then k1..k8 at the UNISON defaults, no active',
            tail().join(), 'fx4:fx=3,fx4:k1=0,fx4:k2=0.4,fx4:k3=0.5,fx4:k4=0.7,fx4:k5=0.5,fx4:k6=0.1,fx4:k7=0.5,fx4:k8=0.6');
        eq('stored in the Set, only that mode', K.kofxData().k[3].join() + '|' + K.kofxData().k[2][1], '0,0.4,0.5,0.7,0.5,0.1,0.5,0.6|0.9');
        eq('persisted by serialize', JSON.parse(serializeUiState()).brain.kofx.k[3][7], 0.6);
        L.brainPadUp(PAD + 8 + 3, PAD);
        ok('Shift released / pad up: nothing active or hanging', tail().length === 0 && !K.kofxActive());
        L.brainPad(PAD + 8 + 5, PAD, false); tail();
        L.brainPad(PAD + 8 + 3, PAD, true);
        ok('reset while another pad is held: that mode is selected again', tail().slice(-1)[0] === 'fx4:fx=5' && K.kofxMode() === 5);
        L.brainPadUp(PAD + 8 + 3, PAD); L.brainPadUp(PAD + 8 + 5, PAD); tail();
        K.kofxData().k[3][0] = 0.9;
        L.brainPad(PAD + 8 + 3, PAD, false); tail();
        eq('Shift pressed AFTER the pad (the call carries no shift) does not reset', K.kofxData().k[3][0], 0.9);
        L.brainPadUp(PAD + 8 + 3, PAD); tail();

        /* ---- progress bar present in the effect view ---- */
        {
            const { renderBrainView } = await import('../../dist/esm/renderer/brain-view.js');
            const drawn = [];
            const sv = globalThis.fill_rect, so = globalThis.draw_rect;
            globalThis.fill_rect = (x, y, w, h, c) => { drawn.push([x, y, w, h, c]); if (sv) sv(x, y, w, h, c); };
            const vm = { phase: 'song', song: { name: 'X', key: '', end: 'stop', transitionBars: 4, bars: 8 }, step: 2, total: 4, remaining: 5, held: false,
                queued: false, ramp: false, songIdx: 0, armed: -1, scene: 1, bars: 8, next: { kind: 'none' }, bpm: 120, playing: true, enabled: true,
                scenes: 32, scenePage: 0, scenePages: 4, songPage: 0, songPages: 1, list: null, nextText: '', armedName: '', warn: '',
                kofx: { mode: 1, name: 'STUTTER', cells: new Array(8).fill(0).map((_, j) => ({ label: 'K' + j, value: '50' })) } };
            try { renderBrainView(vm); } catch (e) { drawn.push(['err', String(e)]); }
            globalThis.fill_rect = sv; void so;
            ok('KO view draws the progress fill (50% = 44px) on the last rows', drawn.some((d) => d[1] >= 57 && d[2] === 44 && d[4] === 1));
        }

        /* ---- per Set persistence ---- */
        K.kofxData().k[4][3] = 0.9;
        const blob = serializeUiState();
        const o = JSON.parse(blob).brain.kofx;
        eq('ui-state carries brain.kofx v1', o.v + ',' + o.k.length + ',' + o.k[0].length + ',' + o.mask + ',' + o.slot, '1,8,8,65535,4');
        eq('knob values are in it', o.k[4][3], 0.9);
        const legacy = JSON.parse(blob); delete legacy.brain.kofx;
        mods = ['', '', '', '']; K.kofxReset();
        applyUiState(JSON.stringify(legacy));
        eq('a Set without kofx loads with the defaults', K.kofxData().k[4][3] + ',' + K.kofxData().mask, '0.5,65535');
        applyUiState(blob);
        eq('a Set with kofx restores the values', K.kofxData().k[4][3], 0.9);

        /* ---- Set switch: module gone, reload + reapply K ---- */
        mods = ['', '', '', '']; writes.length = 0;
        K.kofxReset(); K.kofxLoad(JSON.parse(blob).brain.kofx); settle();
        mods = ['', '', '', ''];            // the next Set's chain document replaced the master
        writes.length = 0;
        K.kofxLoad(JSON.parse(blob).brain.kofx);
        ok('after a Set switch it is pending, pads do nothing', !K.kofxPadDown(0));
        for (let i = 0; i < 10; i++) K.kofxTick(3);
        ok('chain loads still queued: it waits', K.kofxState() === 'pending' && writes.length === 0);
        settle();
        const w = writes.map((x) => x[0].replace('mfx:', '') + '=' + x[1]);
        ok('it reloaded the module', w[0] === 'fx4:module=movy-kofx');
        const i4 = w.indexOf('fx4:fx=4');
        ok('and replayed the Set values, fx before the k of that mode', i4 > 0 && w[i4 + 4] === 'fx4:k4=0.9');
        eq('ending transparent: fx=0 then active=0', w.slice(-2).join(), 'fx4:fx=0,fx4:active=0');
        const before = writes.length; mods = ['', '', '', ''];
        K.kofxLoad(undefined);
        ok('a reset Set re-checks too', K.kofxState() === 'pending' && writes.length === before);
    } finally {
        globalThis.host_module_set_param = saved.set;
        globalThis.host_module_get_param = saved.get;
        globalThis.shadow_get_params = saved.bulk;
        K.kofxReset();
    }
}
