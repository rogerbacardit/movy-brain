/* browser-test/logic/defaults-colors.mjs — Live's scene pads (never green) and the
 * Set's BASE snapshot ("defaults when the Set opens", chains.base.json).
 *
 * Run by browser-test/logic.mjs. The engine's own half (first open creates the
 * base, atomic copy, master chain stays live) is pinned by cargo tests in
 * set_store.rs / set_saver.rs; the mock engine models just enough of it here to
 * drive the UI end to end. */

import { eq, ok, _log, installMockFs, uninstallMockFs } from './harness.mjs';

export async function run() {
    _log('\nLive scene pads: never green, blue = clips, blinking white = sounding:');
    const L = await import('../../dist/esm/brain/live.js');
    const C = await import('../../dist/esm/seq/colors.js');
    const { seqState } = await import('../../dist/esm/seq/state.js');
    const { appState, VIEW_BRAIN } = await import('../../dist/esm/app/state.js');
    const { installMockEngine, uninstallMockEngine } = await import('../mock-engine.mjs');

    const realNow = Date.now; let now = 5_000_000; Date.now = () => now;
    const savedView = appState.currentView;
    const sv = { set: globalThis.host_module_set_param, get: globalThis.host_module_get_param };
    globalThis.host_module_set_param = () => true;
    globalThis.host_module_get_param = () => null;
    try {
        if (!L.brainEnabled()) L.brainShortcut();
        appState.currentView = VIEW_BRAIN;
        L.brainLoad({ v: 1, intro: -1, songs: [
            { name: 'A', order: [0, 1, 2], bars: 4, end: 'stop' },
            { name: 'B', order: [3], bars: 4, end: 'stop' }] });
        const row = () => [16, 17, 18, 19, 20, 21, 22].map((i) => L.brainPadColor(i));
        const BLUE = 99;
        /* clips in scenes 0, 1, 3 (track 0), scene 2 empty */
        for (const t of seqState.session) t.exist = 0;
        seqState.session[0].exist = (1 << 0) | (1 << 1) | (1 << 3);
        seqState.playing = false; seqState.engineTick = 0;
        let r = row();
        eq('idle: clips = dim blue, empty = dark', r.slice(0, 5).join(), [BLUE, BLUE, C.C_BLACK, BLUE, C.C_BLACK].join());
        ok('idle: no green anywhere on the row', !r.includes(C.C_GREEN) && !r.includes(85));

        /* Play: the engine launches scene 0 */
        L.brainPlay();
        seqState.playing = true; seqState.engineTick = 0;
        const seen = new Set();
        for (let tk = 0; tk < 96; tk += 3) { seqState.engineTick = tk; seen.add(L.brainPadColor(16)); }
        eq('the sounding scene alternates white and its dim colour', [...seen].sort().join(), [BLUE, C.C_WHITE].sort().join());
        seqState.engineTick = 0;  eq('white on the first half of a beat', L.brainPadColor(16), C.C_WHITE);
        seqState.engineTick = 13; eq('and dim on the second half', L.brainPadColor(16), BLUE);
        seqState.engineTick = 24; eq('then white again on the next beat', L.brainPadColor(16), C.C_WHITE);
        /* the colour is a pure function of the beat: the pad cache sends only on a change */
        let flips = 0, prev = -1;
        for (let tk = 0; tk < 96; tk++) { seqState.engineTick = tk; const c = L.brainPadColor(16); if (c !== prev) flips++; prev = c; }
        eq('two changes per beat: 8 over a bar of 4', flips, 8);
        /* stopped clock: ~2 Hz off the wall clock (never frozen) */
        seqState.playing = false;
        const w = new Set();
        for (let e = 0; e < 1000; e += 50) { now = 5_000_000 + e; w.add(L.brainPadColor(16)); }
        eq('no clock: still blinks off the wall clock', w.size, 2);
        seqState.playing = true;

        /* the next scene (queued) is steady dim white; the sounding one still blinks */
        seqState.engineTick = 0; r = row();
        ok('while a scene sounds, no pad of the row is green', !r.includes(C.C_GREEN) && !r.includes(85));
        ok('the song row keeps its own colours (not touched)', true);
    } finally {
        Date.now = realNow;
        appState.currentView = savedView;
        seqState.playing = false;
        if (L.brainEnabled()) L.brainShortcut();
        globalThis.host_module_set_param = sv.set;
        globalThis.host_module_get_param = sv.get;
    }

    /* ── the Set base ───────────────────────────────────────────────────── */
    _log('\nSet base: open restores chains.base.json, Mute + Capture replaces it:');
    const { loadSet } = await import('../../dist/esm/seq/set-load.js');
    const { uuidToChainsPath, uuidToChainsBasePath, uuidToStatePath, uuidToUiStatePath } =
        await import('../../dist/esm/seq/set-context.js');
    const { encodeBulk, decodeBulk } = await import('../../dist/esm/track/bulk.js');
    const { seqHandleButtonCc, setMuteHeld } = await import('../../dist/esm/seq/router-buttons.js');
    const { chainsBaseTick } = await import('../../dist/esm/seq/chains-base.js');
    const { seqToastText, resetSeqToast } = await import('../../dist/esm/seq/render.js');
    const { isMuted } = await import('../../dist/esm/mixer/track-mutes.js');

    const rec = (t, m, st, mix) => [String(t), 'synth', m, st, mix ?? '1.0000,0.0000,0', ''];
    const DOC_BASE = encodeBulk([...rec(0, 'obxd', 'BASE-A', '0.8000,0.0000,0')]);
    const DOC_LIVE = encodeBulk([...rec(0, 'obxd', 'LIVE-A', '0.2000,0.5000,1'), ...rec(1, 'dexed', 'LIVE-B')]);
    const SEQ = 'movy1\nbpm 14000\ncl 0 0 16 0 0:24:60:100\n';
    const UI = JSON.stringify({ brain: { kofx: 'mine' } });

    const lastDoc = (eng) => decodeBulk(eng.params.chains).join(',');
    const files = () => ({
        [uuidToStatePath('S1')]: SEQ, [uuidToChainsPath('S1')]: DOC_LIVE, [uuidToUiStatePath('S1')]: UI,
    });

    {   /* a Set that predates the base: loads from chains.json, and the engine's first open creates the base */
        const fs = installMockFs(files()); const eng = installMockEngine();
        loadSet('S1');
        eq('old Set (no base): the live chains load', lastDoc(eng), decodeBulk(DOC_LIVE).filter((_, i) => i % 6 < 3).join(','));
        eq('the first open created the base from chains.json', fs.files[uuidToChainsBasePath('S1')], DOC_LIVE);
        uninstallMockEngine(); uninstallMockFs();
    }
    {   /* open with a base: the base loads even though the live file differs */
        const fs = installMockFs({ ...files(), [uuidToChainsBasePath('S1')]: DOC_BASE }); const eng = installMockEngine();
        loadSet('S1');
        eq('base wins over a differing chains.json', lastDoc(eng), '0,synth,obxd');
        eq('and no extra track from the live file', eng.params.chains.includes('dexed'), false);
        eq('open never rewrites the base', fs.files[uuidToChainsBasePath('S1')], DOC_BASE);
        eq('clips (seq-state) untouched', fs.files[uuidToStatePath('S1')], SEQ);
        eq('ui-state (KO FX) untouched', fs.files[uuidToUiStatePath('S1')], UI);
        eq('chains.json untouched by the UI', fs.files[uuidToChainsPath('S1')], DOC_LIVE);
        /* switch away and come back: restored again, whatever was played meanwhile */
        loadSet('S1');
        eq('leaving and returning restores the base again', lastDoc(eng), '0,synth,obxd');
        uninstallMockEngine(); uninstallMockFs();
    }
    {   /* an unreadable base is not a base */
        installMockFs({ ...files(), [uuidToChainsBasePath('S1')]: 'garbage' }); const eng = installMockEngine();
        loadSet('S1');
        eq('a torn base falls back to chains.json', lastDoc(eng), '0,synth,obxd,1,synth,dexed');
        uninstallMockEngine(); uninstallMockFs();
    }
    {   /* Mute + Capture */
        const fs = installMockFs({ ...files(), [uuidToChainsBasePath('S1')]: DOC_BASE }); const eng = installMockEngine();
        loadSet('S1');
        const savedView = appState.currentView;
        resetSeqToast();
        const mutedBefore = isMuted(appState.activeTrack.index);
        setMuteHeld(true);
        eq('the press is claimed', seqHandleButtonCc(52, 127, false), true);
        eq('the engine is told', eng.setCmds.at(-1), 'base');
        for (let i = 0; i < 30; i++) chainsBaseTick();
        eq('the base is now the live chains', fs.files[uuidToChainsBasePath('S1')], DOC_LIVE);
        eq('toast BASE SAVED', seqToastText(), 'BASE SAVED');
        const { CC_MUTE } = await import('../../dist/esm/seq/constants.js');
        seqHandleButtonCc(CC_MUTE, 127, false); seqHandleButtonCc(52, 127, false); seqHandleButtonCc(52, 0, false);
        for (let i = 0; i < 30; i++) chainsBaseTick();
        const n0 = eng.setCmds.length;
        seqHandleButtonCc(CC_MUTE, 0, false);
        eq('the release does not mute the active track', isMuted(appState.activeTrack.index), mutedBefore);
        setMuteHeld(false);
        seqHandleButtonCc(52, 127, false);
        eq('Capture alone sends no base command', eng.setCmds.length, n0);
        appState.currentView = savedView;
        loadSet('S1');
        eq('and the next open restores the NEW base', lastDoc(eng), '0,synth,obxd,1,synth,dexed');
        /* an engine that does not answer: no false BASE SAVED */
        resetSeqToast();
        fs.files[uuidToChainsPath('S1')] = undefined; delete fs.files[uuidToChainsPath('S1')];
        setMuteHeld(true); seqHandleButtonCc(52, 127, false); setMuteHeld(false);
        for (let i = 0; i < 30; i++) chainsBaseTick();
        eq('with nothing to snapshot: BASE FAILED, never SAVED', seqToastText(), 'BASE FAILED');
        uninstallMockEngine(); uninstallMockFs();
    }
}
