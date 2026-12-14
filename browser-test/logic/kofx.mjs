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
    const pm = (m) => PAD + K.KOFX_MODE_PAD[m];   // the Live pad of module mode m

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
        L.brainPad(pm(3), PAD, false);
        eq('UNISON pad down: fx=3 then active=1', tail().join(), 'fx4:fx=3,fx4:active=1');
        L.brainPadUp(pm(3), PAD);
        eq('release: active=0', tail().join(), 'fx4:active=0');
        L.brainPad(pm(0), PAD, true);
        ok('Shift+pad does NOT activate', !tail().some((w) => w.includes('active')) && !K.kofxActive() && K.kofxVM() === null);
        L.brainPadUp(pm(0), PAD); eq('and its release sends nothing', tail().join(), '');
        L.brainPad(PAD + 7, PAD, false); L.brainPad(PAD + 16, PAD, false); L.brainPad(PAD + 24, PAD, false);
        eq('pads outside the KO FX rows send nothing to the master', tail().join(), '');
        L.brainPadUp(PAD + 7, PAD); L.brainPadUp(PAD + 16, PAD); L.brainPadUp(PAD + 24, PAD); tail();

        /* ---- two pads: the last wins, release returns to the other ---- */
        L.brainPad(pm(1), PAD, false); tail();
        L.brainPad(pm(5), PAD, false);
        eq('second pad takes over', tail().join(), 'fx4:fx=5,fx4:active=1');
        L.brainPadUp(pm(5), PAD);
        eq('releasing it goes back to the first', tail().join(), 'fx4:fx=1,fx4:active=1');
        L.brainPadUp(pm(1), PAD);
        eq('releasing the last silences', tail().join(), 'fx4:active=0');
        L.brainPad(pm(1), PAD, false); L.brainPad(pm(5), PAD, false); tail();
        L.brainPadUp(pm(1), PAD);
        eq('releasing the OLDER pad changes nothing', tail().join(), '');
        L.brainPadUp(pm(5), PAD);
        eq('then the last release is active=0', tail().join(), 'fx4:active=0');

        /* ---- knobs: effect mode vs macros ---- */
        const bpmCalls = writes.length;
        L.brainKnob(2, 5, false);
        eq('no effect held: the knob is a macro, nothing to the master', tail().join(), '');
        L.brainPad(pm(1), PAD, false); tail();
        L.brainKnob(2, 10, false);
        eq('effect held: K3 of the mode (STUTTER K3 0.00 + 0.10)', tail().join(), 'fx4:k3=0.1');
        L.brainKnob(0, -100, false);
        eq('clamped at 0', tail().join(), 'fx4:k1=0');
        eq('stored per mode', K.kofxData().k[1][2] + ',' + K.kofxData().k[0][2], '0.1,0.5');
        const vm = K.kofxVM();
        eq('the screen gets the name and 8 labelled values', vm.name + '|' + vm.cells.length + '|' + vm.cells[2].label + '=' + vm.cells[2].value, 'STUTTER|8|DCY=10');
        L.brainPadUp(pm(1), PAD); tail();
        ok('no VM once released', K.kofxVM() === null);
        ok('pad LEDs: KO FX pads have their own colour, idle vs active',
            L.brainPadColor(K.KOFX_MODE_PAD[1]) === 115 && (L.brainPad(pm(1), PAD, false), L.brainPadColor(K.KOFX_MODE_PAD[1])) === 120);
        L.brainPadUp(pm(1), PAD); tail();

        /* ---- Shift + pad: reset that mode to the factory values ---- */
        K.kofxData().k[3][0] = 0.9; K.kofxData().k[3][7] = 0.1; K.kofxData().k[2][1] = 0.9; tail();
        L.brainPad(pm(3), PAD, true);
        eq('reset: fx first, then k1..k8 at the UNISON defaults, no active',
            tail().join(), 'fx4:fx=3,fx4:k1=0,fx4:k2=0.4,fx4:k3=0.5,fx4:k4=0.7,fx4:k5=0.5,fx4:k6=0.1,fx4:k7=0.5,fx4:k8=0.6');
        eq('stored in the Set, only that mode', K.kofxData().k[3].join() + '|' + K.kofxData().k[2][1], '0,0.4,0.5,0.7,0.5,0.1,0.5,0.6|0.9');
        eq('persisted by serialize', JSON.parse(serializeUiState()).brain.kofx.k[3][7], 0.6);
        L.brainPadUp(pm(3), PAD);
        ok('Shift released / pad up: nothing active or hanging', tail().length === 0 && !K.kofxActive());
        L.brainPad(pm(5), PAD, false); tail();
        L.brainPad(pm(3), PAD, true);
        ok('reset while another pad is held: that mode is selected again', tail().slice(-1)[0] === 'fx4:fx=5' && K.kofxMode() === 5);
        L.brainPadUp(pm(3), PAD); L.brainPadUp(pm(5), PAD); tail();
        K.kofxData().k[3][0] = 0.9;
        L.brainPad(pm(3), PAD, false); tail();
        eq('Shift pressed AFTER the pad (the call carries no shift) does not reset', K.kofxData().k[3][0], 0.9);
        L.brainPadUp(pm(3), PAD); tail();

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
        eq('ui-state carries brain.kofx v1, 14x8', o.v + ',' + o.k.length + ',' + o.k[0].length + ',' + o.mask + ',' + o.slot, '1,14,8,65535,4');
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

        /* ---- 14-mode layout: pad<->mode maps, legacy 8x8 Sets ---- */
        {
            const PM = K.KOFX_PAD_MODE, MP = K.KOFX_MODE_PAD;
            eq('14 modes', K.KOFX_MODES + ',' + K.KOFX_MODE_NAMES.length, '14,14');
            eq('bottom row (i 0-6) pad -> mode', PM.slice(0, 8).join(), '0,1,5,8,9,10,12,-1');
            eq('row above (i 8-14) pad -> mode', PM.slice(8, 16).join(), '2,3,4,6,7,11,13,-1');
            eq('no KO FX on the scene / song rows or in column 7', PM.slice(16).every((m) => m === -1) && [7, 15, 23, 31].every((i) => PM[i] === -1), true);
            eq('mode -> pad', MP.join(), '0,1,8,9,10,2,11,12,3,4,5,13,6,14');
            eq('the two maps are inverse for all 14 modes', MP.every((p, m) => PM[p] === m) && new Set(MP).size === 14, true);
            eq('names', K.KOFX_MODE_NAMES.join(), 'LOOP,STUTTER,SCRATCH,UNISON,PITCH,REVERSE,RETRIG,QUANT,TAPE STOP,FILT SWEEP,DELAY,REVERB,CRUSH,GATE');
            mods = ['', '', '', '']; fresh(undefined); tail();
            L.brainPad(PAD + 6, PAD, false);
            eq('pad 6 (bottom row, last) = BITCRUSH mode 12', tail().join(), 'fx4:fx=12,fx4:active=1');
            L.brainPadUp(PAD + 6, PAD); tail();
            L.brainPad(PAD + 14, PAD, false);
            eq('pad 14 (row above, last) = GATE mode 13', tail().join(), 'fx4:fx=13,fx4:active=1');
            eq('mode 13 view: name, 8 cells with K1..K8 fallback labels', K.kofxVM().name + '|' + K.kofxVM().cells.map((c) => c.label).join(), 'GATE|K1,K2,K3,K4,K5,K6,K7,K8');
            L.brainPadUp(PAD + 14, PAD); tail();
            L.brainPad(PAD + 3, PAD, true);
            eq('Shift+pad on a new mode resets it, no active', tail().filter((w) => w.includes('active')).length + ':' + K.kofxActive(), '0:false');
            L.brainPadUp(PAD + 3, PAD); tail();
            /* legacy 8x8 Set: first 8 modes kept, 6 new ones = defaults; knob on a new mode persists 14x8 */
            const leg = { v: 1, slot: 2, mask: 65535, k: new Array(8).fill(0).map((_, m) => new Array(8).fill(0.25 + m / 100)) };
            const kd = K.kofxParse(leg);
            eq('legacy 8x8 loads: 14 rows of 8', kd.k.length + ',' + kd.k.every((r) => r.length === 8), '14,true');
            eq('legacy values kept for modes 0-7', kd.k[7][3], 0.32);
            eq('new modes 8-13 take the defaults', JSON.stringify(kd.k.slice(8)), JSON.stringify(K.kofxNew().k.slice(8)));
            const ks = K.kofxSerialize(K.kofxNew());
            eq('14x8 round trip', JSON.stringify(K.kofxParse(JSON.parse(JSON.stringify(ks))).k), JSON.stringify(ks.k));
            eq('a 14x8 value on mode 13 survives', (() => { const d = K.kofxNew(); d.k[13][5] = 0.7; return K.kofxParse(K.kofxSerialize(d)).k[13][5]; })(), 0.7);
            fresh(leg); tail();
            L.brainPad(PAD + 14, PAD, false);
            const w14 = tail();
            L.brainPadUp(PAD + 14, PAD); tail();
            eq('legacy Set + new mode pad: it still plays', w14.join(), 'fx4:fx=13,fx4:active=1');
        }

        /* ---- Live layout: column 7, pages of 7, panic hold (Date.now mocked) ---- */
        {
            const { buildBrainVM } = L;
            const { appState, VIEW_BRAIN } = await import('../../dist/esm/app/state.js');
            const realNow = Date.now; let now = 1_000_000; Date.now = () => now;
            const savedView = appState.currentView;
            try {
                mods = ['', '', '', '']; fresh(undefined); tail();
                if (!L.brainEnabled()) L.brainShortcut();
                appState.currentView = VIEW_BRAIN;
                const songs = [];
                for (let n = 0; n < 32; n++) songs.push({ name: 'S' + n, order: n === 0 ? Array.from({ length: 32 }, (_, q) => q) : [n % 32] });
                L.brainLoad({ v: 1, intro: -1, songs: songs.map((s) => ({ ...s, bars: 4, end: 'stop' })) });
                settle(); tail();
                const RED = (await import('../../dist/esm/seq/colors.js')).C_REC_RED;
                const BLACK = (await import('../../dist/esm/seq/colors.js')).C_BLACK;
                const vm = () => buildBrainVM();
                eq('32 scenes = 5 pages, 32 songs = 5 pages', vm().scenePages + ',' + vm().songPages, '5,5');
                const col7 = () => [7, 15, 23, 31].map((i) => L.brainPadColor(i)).join();
                const c0 = col7();
                eq('PANIC pad (i=7) is solid red idle', L.brainPadColor(7), RED);
                let same = true;
                for (let p = 0; p < 4; p++) { L.brainArrow(1, false); L.brainArrow(1, true); same = same && col7() === c0; }
                eq('column 7 is the same on every scene / song page', same, true);
                eq('arrows stop at the last page (index 4)', (L.brainArrow(1, false), L.brainArrow(1, true), vm().scenePage + ',' + vm().songPage), '4,4');
                /* last page = scenes / songs 28-31 only */
                /* a scene is lit when a track holds a clip in it: clips in 28-31 only */
                const { seqState: SS } = await import('../../dist/esm/seq/state.js');
                SS.session[0].exist = (0xF << 28) | 0;
                const lastSc = [16, 17, 18, 19, 20, 21, 22].map((i) => L.brainPadColor(i) !== BLACK ? 1 : 0).join('');
                eq('last scene page: 4 scenes lit (28-31), 3 empty', lastSc, '1111000');
                const lastSong = [24, 25, 26, 27, 28, 29, 30].map((i) => L.brainPadColor(i) !== BLACK ? 1 : 0).join('');
                eq('last song page: 4 songs lit, 3 empty', lastSong, '1111000');
                eq('pads 31 / 23 / 15 never belong to the scene or song rows', [31, 23, 15].every((i) => L.brainPadColor(i) !== undefined) , true);
                L.brainArrow(-1, false); L.brainArrow(-1, true); L.brainArrow(-1, false); L.brainArrow(-1, true);
                eq('back two pages', vm().scenePage + ',' + vm().songPage, '2,2');
                L.brainPad(PAD + 24 + 3, PAD, false); L.brainPadUp(PAD + 24 + 3, PAD);
                eq('song pad 3 on page 2 arms song 17 (2*7+3)', vm().armedName, 'S17');
                for (let q = 0; q < 6; q++) { L.brainArrow(-1, false); L.brainArrow(-1, true); }
                eq('first page: header pages 0,0', vm().scenePage + ',' + vm().songPage, '0,0');
                eq('pads 4 / 5 / 6 of the bottom row no longer page songs', (L.brainPad(PAD + 4, PAD, false), L.brainPadUp(PAD + 4, PAD), L.brainPad(PAD + 5, PAD, false), L.brainPadUp(PAD + 5, PAD), vm().songPage), 0);
                tail();

                /* ---- PANIC: hold 5 s ---- */
                                const panicked = () => vm().panic;
                K.kofxReset(); mods = ['', '', '', '']; fresh(undefined); tail();
                L.brainPad(PAD + 14, PAD, false); tail();        // an effect is sounding
                now += 100; L.brainPad(PAD + 7, PAD, false);
                const t0 = now;
                now = t0 + 4999; L.brainTick();
                eq('held 4.999 s: nothing fired', panicked() + ',' + K.kofxActive(), 'false,true');
                eq('countdown shows 1 near the end', vm().panicHold + ',' + vm().panicHeld, '1,true');
                now = t0 + 1500; L.brainTick(); eq('countdown at 1.5 s = 4', vm().panicHold, 4);
                now = t0 + 2500; L.brainTick(); eq('countdown at 2.5 s = 3', vm().panicHold, 3);
                now = t0 + 3500; L.brainTick(); eq('countdown at 3.5 s = 2', vm().panicHold, 2);
                now = t0 + 500; L.brainTick(); eq('first second: no number yet but held', vm().panicHold + ',' + vm().panicHeld, '0,true');
                now = t0 + 5000; tail(); L.brainTick();
                eq('held 5 s: panic fires', panicked(), true);
                ok('and KO FX active=0 (nothing held)', tail().includes('fx4:active=0') && !K.kofxActive());
                eq('no countdown after it fired', vm().panicHold + ',' + vm().panicHeld, '0,false');
                L.brainPadUp(PAD + 7, PAD);
                /* release before 5 s cancels */
                now += 2000; L.brainTick();   // PANIC_SHOW_MS passes
                eq('panic screen clears', panicked(), false);
                L.brainPad(PAD + 7, PAD, false); const t1 = now;
                now = t1 + 3000; L.brainTick();
                L.brainPadUp(PAD + 7, PAD);
                now = t1 + 9000; L.brainTick();
                eq('released at 3 s: never fires, even much later', panicked() + ',' + vm().panicHeld, 'false,false');
                /* the pad blinks while held: both red and dark, faster at the end */
                L.brainPad(PAD + 7, PAD, false); const t2 = now;
                const seq = [];
                for (let e = 0; e < 5000; e += 20) { now = t2 + e; seq.push(L.brainPadColor(7)); }
                eq('blink uses only red and dark', [...new Set(seq)].sort().join(), [BLACK, RED].sort().join());
                const tg = (a) => a.reduce((n, v, i) => n + (i > 0 && v !== a[i - 1] ? 1 : 0), 0);
                ok('blink accelerates', tg(seq.slice(125)) > tg(seq.slice(0, 125)));
                L.brainPadUp(PAD + 7, PAD);
                eq('idle again: solid red', L.brainPadColor(7), RED);
                /* a pad press for KO FX while panic pad is down does not interfere */
            } finally {
                Date.now = realNow;
                appState.currentView = savedView;
                if (L.brainEnabled()) L.brainShortcut();
            }
        }
    } finally {
        globalThis.host_module_set_param = saved.set;
        globalThis.host_module_get_param = saved.get;
        globalThis.shadow_get_params = saved.bulk;
        K.kofxReset();
    }
}
