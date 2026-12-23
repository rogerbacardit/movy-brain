/* browser-test/logic/web-make.mjs — sounds and notes from outside (brain/web-make.ts), with a
 * fake synth that comes up late. Run by browser-test/logic.mjs. */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nweb-make (sound + clip from the MCP):');
    const W = await import('../../dist/esm/brain/web-make.js');
    const mk = () => {
        const f = { mods: { 0: 'dr32' }, clips: new Set(['1:0']), params: {}, cmds: [], sets: [], swaps: 0, undo: 0, landed: [], boot: 0, drop: 0 };
        f.mute = new Set(); f.solo = 0; f.flips = 0;
        f.names = ['J-Bass', 'Defender', 'Disco'];
        f.ctx = {
            openId: () => 'u1', clipExists: (t, s) => f.clips.has(t + ':' + s),
            moduleId: (t) => (f.boot > 0 ? (f.boot--, '') : f.mods[t] ?? ''),
            hasModule: (id) => ['chonk', 'dr32'].includes(id),
            swap: (t, id) => { f.swaps++; f.mods[t] = id; f.boot = 2; f.params = { preset: '0' }; },
            beforePreset: () => { f.undo++; },
            get: (t, k) => (k === 'preset_name' ? f.names[+f.params.preset] : f.params[k]) ?? null,
            set: (t, k, v) => { f.sets.push(k + '=' + v); if (f.drop > 0) f.drop--; else f.params[k] = v; },
            edit: (t, s, c) => { f.cmds.push(...c); }, seq: (c) => f.cmds.push(c), loaded: (t, n) => f.landed.push(t + ':' + n),
            muted: (t) => f.mute.has(t), soloed: (t) => f.solo === t,
            toggleMute: (t) => { f.flips++; if (!f.mute.delete(t)) f.mute.add(t); },
            toggleSolo: (t) => { f.flips++; f.solo = f.solo === t ? -1 : t; },
        };
        W.makeReset();
        return f;
    };
    const ticks = (f, n) => { for (let i = 0; i < n; i++) W.makeTick(f.ctx); };
    const P = { key: 'preset', index: 2, name: 'Disco', nameKey: 'preset_name' };
    const snd = (o) => ({ op: 'soundLoad', set: 'u1', track: 1, module: 'chonk', preset: P, ...o });

    let f = mk();
    eq('nothing published before the first load', W.makeSnap(), undefined);
    eq('a load is accepted', W.makeOp(f.ctx, snd()), null);
    eq('a second one waits', W.makeOp(f.ctx, snd({ track: 2 })), 'still loading the last sound');
    f.drop = 1;
    ticks(f, 40);
    eq('it lands, writing again what a booting module dropped', JSON.stringify([W.makeSnap().st, W.makeSnap().preset, f.sets.length, f.landed]), '["ok","Disco",2,["1:Disco"]]');
    f = mk();
    eq('a track with a sound is kept', W.makeOp(f.ctx, snd({ track: 0 })), 'track has dr32');
    eq('...and nothing was touched', f.swaps, 0);
    eq('unless replace', W.makeOp(f.ctx, snd({ track: 0, replace: true })) + '|' + f.swaps, 'null|1');
    f = mk(); f.mods[1] = 'chonk'; f.params = { preset: '0' };
    W.makeOp(f.ctx, snd({ replace: true })); ticks(f, 20);
    eq('same module: only the preset, with an undo point', [f.swaps, f.undo, W.makeSnap().st].join(), '0,1,ok');
    f = mk(); W.makeOp(f.ctx, snd({ preset: { ...P, name: 'Other' } })); ticks(f, 400);
    eq('another name at that position is said', W.makeSnap().error + '|' + W.makeSnap().preset, 'that position holds another preset|Disco');
    f = mk();
    eq('not installed / bad preset / closed Set', [snd({ module: 'nope' }), snd({ module: '../x' }), snd({ preset: { key: 'a:b', index: 1 } }), snd({ set: 'u2' })].map((o) => W.makeOp(f.ctx, o)).join('|'),
        'module not installed|module not installed|bad preset|that Set is not the one open on the Move');

    const clip = (o) => ({ op: 'clipWrite', set: 'u1', track: 1, slot: 3, steps: 16, notes: [[0, 40, 100, 24], [6, 43, 80, 48]], ...o });
    f = mk();
    eq('a clip is written', W.makeOp(f.ctx, clip()) + '|' + f.cmds.join(';'), 'null|clipsel 1 3;loop 1 0 16;clen 1 16;addp 1 0 0 40 100;slen 1 0 0 40 24;addp 1 6 6 43 80;slen 1 6 6 43 48;clen 1 16');
    f = mk();
    eq('an occupied slot is kept', W.makeOp(f.ctx, clip({ slot: 0 })) + f.cmds.length, 'slot occupied0');
    W.makeOp(f.ctx, clip({ slot: 0, replace: true }));
    eq('replace empties it in place, never deletes it', f.cmds.slice(0, 2).join(';') + '|' + f.cmds.some((c) => c.startsWith('clipdel')), 'clipsel 1 0;del 1 0 255 -1|false');
    f = mk();
    const bad = [[[16, 40, 100, 24]], [[0, 128, 100, 24]], [[0, 40, 0, 24]], [[0, 40, 100, 0]], [[0, 40, 9, 24], [0, 40, 9, 24]], []];
    eq('one bad note rejects the clip whole', bad.map((notes) => W.makeOp(f.ctx, clip({ notes }))).join('|') + f.cmds.length, 'bad note|bad note|bad note|bad note|two equal notes on one step|bad notes0');
    eq('launch needs a clip', [W.makeOp(f.ctx, { op: 'clipLaunch', set: 'u1', track: 1, slot: 9 }), W.makeOp(f.ctx, { op: 'clipLaunch', set: 'u1', track: 1, slot: 0 })].join('|') + f.cmds, 'no clip there|launch 1 0');

    f = mk();
    const mix = (op, track, on) => W.makeOp(f.ctx, { op, set: 'u1', track, on });
    eq('the mix says which track is soloed', JSON.stringify(W.mixSnap(f.ctx)), '{"mute":[],"solo":0}');
    mix('trackMute', 1, true); mix('trackMute', 1, true); mix('trackSolo', 0, false); mix('trackSolo', 0, false);
    eq('mute and solo are set, not flipped', JSON.stringify(W.mixSnap(f.ctx)) + f.flips, '{"mute":[1],"solo":-1}2');
    eq('un-soloing another track leaves the solo', (mix('trackSolo', 3, true), mix('trackSolo', 0, false), f.solo), 3);
    eq('on must be a boolean', mix('trackMute', 1, 1) + '|' + mix('trackSolo', 16, true), 'on must be true or false|track out of range');
}
