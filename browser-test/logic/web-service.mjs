/* browser-test/logic/web-service.mjs — the web manager's UI-tick side (brain/web-service.ts),
 * with fakes for the mailbox, the files and the live Brain.
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nweb-service (mailbox, live hand-off, files, publish):');
    const M = await import('../../dist/esm/brain/model.js');
    const S = await import('../../dist/esm/brain/web-service.js');

    const j = (x) => JSON.stringify(x);
    function mk() {
        const f = { ops: [], pub: [], files: {}, writes: [], applied: 0, editing: false, playing: false, throwOps: false };
        f.open = { v: 1, intro: -1, songs: [M.newSong('A', [0, 1]), M.newSong('B', [2])] };
        f.setlists = { active: '', lists: [{ id: 'sl1', name: 'TOUR', songs: [{ uuid: 'u1', name: 'ONE' }] }] };
        f.files['/s/u2/ui-state.json'] = j({ keep: 7, brain: M.brainSerialize({ v: 1, intro: -1, songs: [M.newSong('C', [4])] }) });
        f.ctx = {
            popOp: () => f.ops.shift() ?? null,
            publish: (json, rev) => { f.pub.push({ json: JSON.parse(json), rev }); return true; },
            io: {
                readFile: (p) => f.files[p] ?? null,
                writeFile: (p, c) => { f.writes.push(p); f.files[p] = c; return true; },
                ensureDir: () => true,
            },
            openId: () => 'u1',
            setIds: () => ['u1', 'u2'],
            uiStatePath: (id) => '/s/' + id + '/ui-state.json',
            openBrain: () => f.open,
            applyOpen: (b) => { f.applied++; f.open = b; },
            editing: (song) => f.editing,
            playing: () => f.playing,
            setlists: () => f.setlists,
            setSetlists: (s) => { f.setlists = s; return true; },
        };
        return f;
    }
    const last = (f) => f.pub[f.pub.length - 1].json;

    /* ---- idle / publish only on change ---- */
    S.webServiceReset();
    let f = mk();
    S.webServiceTick(f.ctx);
    eq('first tick publishes once', f.pub.length, 1);
    eq('snapshot has the open Set and the loaded one', Object.keys(last(f).brains).sort().join(), 'u1,u2');
    S.webServiceTick(f.ctx); S.webServiceTick(f.ctx);
    eq('nothing changed: nothing published', f.pub.length, 1);

    /* ---- ops on the open Set go through applyOpen, never a file write ---- */
    f.ops.push(j({ op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: 128, id: 'a1' }));
    S.webServiceTick(f.ctx);
    eq('op applied through the live hand-off', [f.applied, f.open.songs[0].bpm].join(), '1,128');
    eq('open Set is not written by the service', f.writes.length, 0);
    eq('published with the result', [f.pub.length, last(f).lastOps[0].ok, last(f).lastOps[0].id, last(f).brains.u1.songs[0].bpm].join(), '2,true,a1,128');

    /* ---- editing on the Move refuses; playing refuses deletes ---- */
    f.editing = true;
    f.ops.push(j({ op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: 100 }));
    S.webServiceTick(f.ctx);
    eq('refused while the knob editor has the song', [f.open.songs[0].bpm, last(f).lastOps.at(-1).error].join(), '128,editing on the Move');
    f.editing = false; f.playing = true;
    f.ops.push(j({ op: 'songDel', set: 'u1', song: 1 }));
    S.webServiceTick(f.ctx);
    eq('a playing Set keeps its songs', [f.open.songs.length, last(f).lastOps.at(-1).ok].join(), '2,false');
    f.playing = false;

    /* ---- a closed Set: ui-state.json is rewritten, other fields kept, via safeWrite (.bak) ---- */
    f.ops.push(j({ op: 'songSet', set: 'u2', song: 0, field: 'name', value: 'Z' }));
    S.webServiceTick(f.ctx);
    const saved = JSON.parse(f.files['/s/u2/ui-state.json']);
    eq('closed Set written with its other fields intact', [saved.keep, saved.brain.songs[0].name].join(), '7,Z');
    eq('safeWrite kept the previous copy', '/s/u2/ui-state.json.bak' in f.files, true);
    eq('the open Set was not touched', f.applied, 1);
    eq('snapshot shows the new name', last(f).brains.u2.songs[0].name, 'Z');

    /* ---- an unreadable closed Set is never overwritten ---- */
    f.files['/s/u2/ui-state.json'] = '{broken'; delete f.files['/s/u2/ui-state.json.bak'];
    const n = f.writes.length;
    f.ops.push(j({ op: 'songAdd', set: 'u2' }));
    S.webServiceTick(f.ctx);
    eq('unreadable file: op fails, nothing written', [f.writes.length, last(f).lastOps.at(-1).ok].join(), n + ',false');

    /* ---- setlists ---- */
    f.ops.push(j({ op: 'setlistRename', list: 'sl1', name: 'GIG' }));
    S.webServiceTick(f.ctx);
    eq('setlist op goes to the setlist store', f.setlists.lists[0].name, 'GIG');

    /* ---- bad input, and the per-tick cap ---- */
    S.webServiceReset(); f = mk();
    f.ops.push('not json', j({ op: 'nope' }), j(5), j({ op: 'songSet', set: 'zz', song: 0, field: 'bpm', value: 1 }));
    S.webServiceTick(f.ctx);
    eq('bad ops are logged, not thrown', last(f).lastOps.map((o) => o.ok).join(), 'false,false,false,false');
    S.webServiceReset(); f = mk();
    for (let i = 0; i < 6; i++) f.ops.push(j({ op: 'setlistAdd' }));
    S.webServiceTick(f.ctx);
    eq('at most 4 ops per tick', [f.ops.length, f.setlists.lists.length].join(), '2,5');
    S.webServiceTick(f.ctx);
    eq('the rest on the next tick', f.ops.length, 0);
    eq('lastOps keeps the last 8', last(f).lastOps.length, 6);

    /* ---- the playing marker (fresh service state) ---- */
    S.webServiceReset();
    const g = mk();
    g.ctx.nowPlaying = () => ({ list: 'L1', pos: 2 });
    S.webServiceTick(g.ctx);
    eq('snapshot.playing carries list + pos', JSON.stringify(last(g).playing), '{"list":"L1","pos":2}');
    g.ctx.nowPlaying = () => null;
    g.ops.push(j({ op: 'songSet', set: 'u1', song: 0, field: 'bpm', value: 111 }));
    S.webServiceTick(g.ctx);
    eq('not playing: no playing key', last(g).playing, undefined);

    /* ---- clip ops on the open Set: engine verbs, nothing else ---- */
    S.webServiceReset();
    const c = mk();
    const cmds = [], have = new Set(['3:0', '3:2']);
    c.ctx.clipExists = (tr, sl) => have.has(tr + ':' + sl);
    c.ctx.seq = (x) => cmds.push(x);
    const run1 = (o) => { cmds.length = 0; c.ops.push(j(o)); S.webServiceTick(c.ctx); const r = last(c).lastOps.at(-1); return (r.ok ? 'ok' : r.error) + '|' + cmds.join(';'); };
    eq('clipDel sends clipdelat', run1({ op: 'clipDel', set: 'u1', track: 3, slot: 2 }), 'ok|clipdelat 3 2');
    eq('clipDel on an empty slot', run1({ op: 'clipDel', set: 'u1', track: 3, slot: 5 }), 'no clip there|');
    eq('clipCopy = copy + paste', run1({ op: 'clipCopy', set: 'u1', track: 3, from: 0, to: 1 }), 'ok|clipcopy 3 0;clippaste 3 1');
    eq('clipCopy onto a clip is refused...', run1({ op: 'clipCopy', set: 'u1', track: 3, from: 0, to: 2 }), 'slot occupied|');
    eq('...unless replace', run1({ op: 'clipCopy', set: 'u1', track: 3, from: 0, to: 2, replace: true }), 'ok|clipcopy 3 0;clippaste 3 2');
    eq('clipMove = copy + paste + delete the source', run1({ op: 'clipMove', set: 'u1', track: 3, from: 0, to: 4 }), 'ok|clipcopy 3 0;clippaste 3 4;clipdelat 3 0');
    eq('a closed Set is refused', run1({ op: 'clipDel', set: 'u2', track: 3, slot: 0 }), 'open this Set on the Move to edit its clips|');
    eq('bad track', run1({ op: 'clipDel', set: 'u1', track: 16, slot: 0 }), 'track out of range|');
    eq('same slot', run1({ op: 'clipMove', set: 'u1', track: 3, from: 0, to: 0 }), 'same slot|');
    c.playing = true;
    eq('no delete / move while playing', [run1({ op: 'clipDel', set: 'u1', track: 3, slot: 0 }), run1({ op: 'clipMove', set: 'u1', track: 3, from: 0, to: 4 })].join(' / '), 'stop before editing clips| / stop before editing clips|');
    eq('copy is fine while playing', run1({ op: 'clipCopy', set: 'u1', track: 3, from: 0, to: 4 }), 'ok|clipcopy 3 0;clippaste 3 4');
    eq('snapshot says which Set is open', last(c).open, 'u1');
}
