/* browser-test/logic/web-api-v2.mjs — design v8 additions: scene names, color, section end/mute/intro,
 * per-liveset overrides, ARCHIVED, and old/new serialisation round trips. Run by logic.mjs. */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nweb-api v2 (v8 model, overrides, ARCHIVED, round trips):');
    const M = await import('../../dist/esm/brain/model.js');
    const W = await import('../../dist/esm/brain/web-api.js');
    const L = await import('../../dist/esm/brain/setlists.js');
    const O = await import('../../dist/esm/brain/over.js');
    const j = (x) => JSON.stringify(x);

    const mk = () => W.webStateNew(
        { u1: { v: 1, intro: -1, songs: [M.newSong('A', [0, 1, 2]), M.newSong('B', [2])] }, u2: { v: 1, intro: -1, songs: [M.newSong('C', [4])] } },
        { active: '', lists: [{ id: 'sl1', name: 'TOUR', songs: [{ uuid: 'u1', name: 'ONE' }, { uuid: 'u2', name: 'TWO' }] }, { id: 'sl2', name: 'GIG', songs: [] }] }, 1);
    const s0 = mk();
    const ap = (st, op) => { const r = W.applyOp(st, op); if (!r.ok) throw new Error(op.op + ': ' + r.error); return r.state; };
    const bad = (label, op, st = s0) => { const r = W.applyOp(st, op); eq('reject ' + label, [r.ok, typeof r.error].join(), 'false,string'); };

    /* ---- old data: nothing new appears ---- */
    const oldJson = j(M.brainSerialize(s0.brains.u1));
    eq('old brain serialises without new keys', /sceneNames|color|stepEnd|stepMute|stepIntro/.test(oldJson), false);
    const sn0 = W.snapshot(s0);
    eq('snapshot defaults', [sn0.brains.u1.sceneNames.join('|'), sn0.brains.u1.color, sn0.brains.u1.songs[0].stepIntro, sn0.brains.u1.songs[0].steps[0].glide, sn0.brains.u1.songs[0].steps[0].mute].join(), '|||||||||||||||||||||||||||||||,-1,-1,false,0');
    eq('ARCHIVED is always the last liveset', [sn0.setlists.length, sn0.setlists[2].id, sn0.setlists[2].archived].join(), '3,archived,true');
    eq('limits published', [sn0.limits.livesets, sn0.limits.sections, sn0.limits.livesetSongs].join(), '16,128,32');

    /* ---- scene names + color ---- */
    let s = ap(s0, { op: 'setSceneName', set: 'u1', scene: 2, name: ' chorus ' });
    eq('scene name uppercased', W.snapshot(s).brains.u1.sceneNames[2], 'CHORUS');
    eq('scene name persisted in the brain json', M.brainSerialize(s.brains.u1).sceneNames[2], 'CHORUS');
    s = ap(s, { op: 'setSceneName', set: 'u1', scene: 2, name: '' });
    eq('clearing the last name drops the field', 'sceneNames' in M.brainSerialize(s.brains.u1), false);
    bad('scene name too long', { op: 'setSceneName', set: 'u1', scene: 0, name: 'ABCDEFGHI' });
    bad('scene name non-ascii', { op: 'setSceneName', set: 'u1', scene: 0, name: 'ñ' });
    bad('scene 32', { op: 'setSceneName', set: 'u1', scene: 32, name: 'X' });
    bad('scene name unknown set', { op: 'setSceneName', set: 'zz', scene: 0, name: 'X' });
    s = ap(s0, { op: 'setSetColor', set: 'u2', color: 15 });
    eq('color set', [W.snapshot(s).brains.u2.color, M.brainSerialize(s.brains.u2).color].join(), '15,15');
    eq('color -1 unsets', 'color' in M.brainSerialize(ap(s, { op: 'setSetColor', set: 'u2', color: -1 }).brains.u2), false);
    bad('color 16', { op: 'setSetColor', set: 'u2', color: 16 });

    /* ---- sections: end / mute / intro, and they follow insert / move / delete ---- */
    s = ap(s0, { op: 'stepEnd', set: 'u1', song: 0, step: 1, glide: true, ramp: 8 });
    s = ap(s, { op: 'stepMute', set: 'u1', song: 0, step: 2, mask: 0x0005 });
    s = ap(s, { op: 'stepIntro', set: 'u1', song: 0, step: 0 });
    let st = W.snapshot(s).brains.u1.songs[0].steps;
    eq('end/mute/intro published', st.map((x) => [x.glide ? 1 : 0, x.ramp, x.mute, x.intro ? 1 : 0].join(':')).join(), '0:0:0:1,1:8:0:0,0:0:5:0');
    s = ap(s, { op: 'stepAdd', set: 'u1', song: 0, at: -1, scene: 7 });
    st = W.snapshot(s).brains.u1.songs[0];
    eq('insert at top shifts end/mute/intro', [st.stepIntro, st.steps.map((x) => x.ramp).join(), st.steps.map((x) => x.mute).join()].join('|'), '1|0,0,8,0|0,0,0,5');
    s = ap(s, { op: 'stepMove', set: 'u1', song: 0, step: 1, dir: 1 });
    eq('move carries the intro marker', W.snapshot(s).brains.u1.songs[0].stepIntro, 2);
    s = ap(s, { op: 'stepDel', set: 'u1', song: 0, step: 2 });
    eq('deleting the INTRO clears it', W.snapshot(s).brains.u1.songs[0].stepIntro, -1);
    s = ap(s, { op: 'stepScene', set: 'u1', song: 0, step: 0, scene: 4 });
    eq('stepScene', s.brains.u1.songs[0].order[0], 4);
    const reset = ap(ap(s0, { op: 'stepEnd', set: 'u1', song: 0, step: 0, ramp: 4 }), { op: 'stepEnd', set: 'u1', song: 0, step: 0, ramp: 0 });
    eq('back to defaults drops the arrays', 'stepEnd' in reset.brains.u1.songs[0], false);
    for (const [l, op] of [['stepEnd nothing', { step: 0 }], ['stepEnd glide str', { step: 0, glide: 'y' }], ['stepEnd ramp 17', { step: 0, ramp: 17 }]]) bad(l, { op: 'stepEnd', set: 'u1', song: 0, ...op });
    bad('stepEnd bad step', { op: 'stepEnd', set: 'u1', song: 0, step: 3, ramp: 1 });
    bad('stepMute 65536', { op: 'stepMute', set: 'u1', song: 0, step: 0, mask: 65536 });
    bad('stepIntro 3', { op: 'stepIntro', set: 'u1', song: 0, step: 3 });
    bad('stepScene 32', { op: 'stepScene', set: 'u1', song: 0, step: 0, scene: 32 });

    /* ---- old json with end/mute round trip ---- */
    const rt = (b) => M.brainSerialize(M.brainParse(JSON.parse(j(M.brainSerialize(b)))));
    const sj = rt(s.brains.u1);
    eq('new data round trips (stable after one pass)', j(rt(sj)), j(sj));
    eq('new fields survive', j([sj.songs[0].stepEnd[1], sj.songs[0].stepMute]), '[{"glide":true,"ramp":8},[0,0,5]]');
    const odd = M.brainParse({ v: 1, intro: -1, songs: [{ order: [0, 1], stepEnd: [{ glide: true, ramp: 99 }], stepMute: [70000], stepIntro: 9 }] });
    eq('tolerant of bad / short arrays', j([odd.songs[0].stepEnd, odd.songs[0].stepMute, odd.songs[0].stepIntro]), '[[{"glide":true,"ramp":16},{"glide":false,"ramp":0}],[65535,0],null]');

    /* ---- livesets: overrides via sections ---- */
    let o = ap(s0, { op: 'lsSongOver', list: 'sl1', song: 0, field: 'bpm', value: 140 });
    o = ap(o, { op: 'lsSongOver', list: 'sl1', song: 0, field: 'key', value: 'Am' });
    o = ap(o, { op: 'stepBars', list: 'sl1', pos: 0, step: 1, bars: 16 });
    o = ap(o, { op: 'stepEnd', list: 'sl1', pos: 0, step: 0, glide: true, ramp: 2 });
    const e0 = W.snapshot(o).setlists[0].songs[0];
    eq('over stored', [e0.over.bpm, e0.over.key, e0.over.steps.stepBars.join(), e0.over.steps.order.join('')].join(), '140,Am,0,16,0,012');
    eq('eff merges base + over', [e0.eff.bpm, e0.eff.key, e0.eff.steps.map((x) => x.bars).join(), e0.eff.steps[0].glide].join(), '140,Am,4,16,4,true');
    eq('the Set default is untouched', [o.brains.u1.songs[0].bpm, o.brains.u1.songs[0].stepBars.some((x) => x > 0)].join(), '0,false');
    eq('the other liveset entry has no over', 'over' in W.snapshot(o).setlists[0].songs[1], false);
    o = ap(o, { op: 'lsSongOver', list: 'sl1', song: 0, field: 'steps', value: null });
    eq('unset steps keeps bpm', j(Object.keys(o.setlists.lists[0].songs[0].over)), '["bpm","key"]');
    const od = ap(o, { op: 'lsSongDefault', list: 'sl1', song: 0 });
    eq('SAVE AS SET DEFAULT: the Set takes the effective config, the entry drops over',
        [od.brains.u1.songs[0].bpm, od.brains.u1.songs[0].key, 'over' in od.setlists.lists[0].songs[0]].join(), '140,Am,false');
    eq('...and the liveset still plays the same', W.snapshot(od).setlists[0].songs[0].over, undefined);
    bad('SAVE AS SET DEFAULT on a missing song', { op: 'lsSongDefault', list: 'sl1', song: 9 });
    o = ap(o, { op: 'lsSongReset', list: 'sl1', song: 0 });
    eq('reset drops over', 'over' in o.setlists.lists[0].songs[0], false);
    eq('editing steps back to the base drops over', 'over' in ap(ap(s0, { op: 'stepBars', list: 'sl1', pos: 0, step: 0, bars: 8 }), { op: 'stepBars', list: 'sl1', pos: 0, step: 0, bars: 0 }).setlists.lists[0].songs[0], false);
    o = ap(s0, { op: 'lsSongOver', list: 'sl1', song: 1, field: 'steps', value: { order: [4, 4], stepBars: [2, 3], stepIntro: 1 } });
    eq('steps override object', j(o.setlists.lists[0].songs[1].over.steps), '{"order":[4,4],"stepBars":[2,3],"stepIntro":1}');
    bad('over unknown field', { op: 'lsSongOver', list: 'sl1', song: 0, field: 'cues', value: 1 });
    bad('over bpm 5', { op: 'lsSongOver', list: 'sl1', song: 0, field: 'bpm', value: 5 });
    bad('over steps arrays mismatch', { op: 'lsSongOver', list: 'sl1', song: 0, field: 'steps', value: { order: [0, 1], stepBars: [1] } });
    bad('over steps scene 32', { op: 'lsSongOver', list: 'sl1', song: 0, field: 'steps', value: { order: [32] } });
    bad('over steps intro out of range', { op: 'lsSongOver', list: 'sl1', song: 0, field: 'steps', value: { order: [0], stepIntro: 1 } });
    bad('over bad song', { op: 'lsSongOver', list: 'sl1', song: 5, field: 'bpm', value: 100 });
    bad('section op on missing liveset song', { op: 'stepBars', list: 'sl1', pos: 9, step: 0, bars: 1 });
    bad('section op on a Set without songs', { op: 'stepBars', list: 'sl1', pos: 0, step: 0, bars: 1 }, ap(s0, { op: 'songDel', set: 'u1', song: 0 }) && W.webStateNew({ u1: { v: 1, intro: -1, songs: [] } }, s0.setlists, 1));

    /* ---- livesets CRUD ---- */
    eq('lsAdd with name', ap(s0, { op: 'lsAdd', name: 'club' }).setlists.lists[2].name, 'CLUB');
    eq('lsRename uppercases', ap(s0, { op: 'lsRename', list: 'sl2', name: 'festival' }).setlists.lists[1].name, 'FESTIVAL');
    bad('lsRename too long', { op: 'lsRename', list: 'sl2', name: 'ABCDEFGHIJKLM' });
    bad('lsRename ARCHIVED', { op: 'lsRename', list: 'archived', name: 'X' });
    bad('lsDel ARCHIVED', { op: 'lsDel', list: 'archived' });
    bad('lsClone ARCHIVED', { op: 'lsClone', list: 'archived' });
    bad('lsSongAdd to ARCHIVED', { op: 'lsSongAdd', list: 'archived', set: 'u1' });
    bad('lsSongMove in ARCHIVED', { op: 'lsSongMove', list: 'archived', song: 0, to: 1 });
    bad('lsSongOver in ARCHIVED', { op: 'lsSongOver', list: 'archived', song: 0, field: 'bpm', value: 100 });
    o = ap(ap(s0, { op: 'lsSongOver', list: 'sl1', song: 0, field: 'bpm', value: 99 }), { op: 'lsClone', list: 'sl1' });
    eq('lsClone deep copies incl over, after the original', [o.setlists.lists[1].songs[0].over.bpm, o.setlists.lists[1].id !== 'sl1', o.setlists.lists[1].name].join(), '99,true,TOUR 2');
    o.setlists.lists[1].songs[0].over.bpm = 1;
    eq('clone is independent', o.setlists.lists[0].songs[0].over.bpm, 99);
    o = ap(s0, { op: 'lsSongAdd', list: 'sl1', set: 'u2', at: 0 });
    eq('lsSongAdd at', o.setlists.lists[0].songs.map((x) => x.uuid).join(), 'u2,u1,u2');
    o = ap(s0, { op: 'lsSongMove', list: 'sl1', song: 0, to: 1 });
    eq('lsSongMove to', o.setlists.lists[0].songs.map((x) => x.uuid).join(), 'u2,u1');
    bad('lsSongMove to out of range', { op: 'lsSongMove', list: 'sl1', song: 0, to: 2 });
    let sls = s0; for (let i = 0; i < 14; i++) sls = ap(sls, { op: 'lsAdd' });
    eq('16 livesets then lsAdd/lsClone rejected', [W.applyOp(sls, { op: 'lsAdd' }).ok, W.applyOp(sls, { op: 'lsClone', list: 'sl1' }).ok].join(), 'false,false');
    eq('ARCHIVED does not count for the 16', ap(ap(sls, { op: 'lsSongArchive', list: 'sl1', song: 0 }), { op: 'lsSongRestore', song: 0 }).setlists.lists.length, 16);

    /* ---- ARCHIVED ---- */
    o = ap(ap(s0, { op: 'lsSongOver', list: 'sl1', song: 0, field: 'bpm', value: 150 }), { op: 'lsSongArchive', list: 'sl1', song: 0 });
    let a = W.snapshot(o).setlists[2];
    eq('archive moves the song with from + over', [o.setlists.lists[0].songs.length, a.songs.length, a.songs[0].from, a.songs[0].over.bpm].join(), '1,1,TOUR,150');
    eq('archived serialises under "archived" only', [L.slSerialize(o.setlists).includes('"archived":{"songs"'), JSON.parse(L.slSerialize(o.setlists)).lists.length].join(), 'true,2');
    const back = L.slParse(L.slSerialize(o.setlists));
    eq('archived round trips', j(back.archived), j(o.setlists.archived));
    o = ap(o, { op: 'lsSongRestore', song: 0 });
    eq('restore goes back to the origin liveset, from cleared, over kept', [o.setlists.lists[0].songs.length, 'from' in o.setlists.lists[0].songs[1], o.setlists.lists[0].songs[1].over.bpm, W.snapshot(o).setlists[2].songs.length].join(), '2,false,150,0');
    o = ap(ap(s0, { op: 'lsSongArchive', list: 'sl1', song: 0 }), { op: 'lsSongRestore', song: 0, to: 'sl2' });
    eq('restore to another liveset', o.setlists.lists[1].songs.length, 1);
    eq('deleteForever', ap(ap(s0, { op: 'lsSongArchive', list: 'sl1', song: 0 }), { op: 'lsSongDeleteForever', song: 0 }).setlists.archived.songs.length, 0);
    bad('restore with nothing archived', { op: 'lsSongRestore', song: 0 });
    bad('deleteForever with nothing archived', { op: 'lsSongDeleteForever', song: 0 });
    let big = s0;
    for (let i = 0; i < 40; i++) big = ap(ap(big, { op: 'lsSongAdd', list: 'sl2', set: 'x' + i }), { op: 'lsSongArchive', list: 'sl2', song: 0 });
    eq('ARCHIVED holds more than 32', big.setlists.archived.songs.length, 40);
    eq('restoring into a full liveset is rejected', W.applyOp(ap(big, { op: 'lsSongRestore', song: 39, to: 'sl2' }), { op: 'noop' }).ok, false);
    let full = big; for (let i = 0; i < 32; i++) full = ap(full, { op: 'lsSongAdd', list: 'sl2', set: 'y' + i });
    bad('restore into a full liveset', { op: 'lsSongRestore', song: 0, to: 'sl2' }, full);
    bad('restore without origin', { op: 'lsSongRestore', song: 0 }, ap(ap(s0, { op: 'lsSongArchive', list: 'sl1', song: 0 }), { op: 'lsDel', list: 'sl1' }));
    eq('legacy setlistSongSet to another Set drops over', 'over' in ap(ap(s0, { op: 'lsSongOver', list: 'sl1', song: 0, field: 'bpm', value: 99 }), { op: 'setlistSongSet', list: 'sl1', song: 0, set: 'u2' }).setlists.lists[0].songs[0], false);

    /* ---- setlists.json: old file reads and rewrites identically; new fields round trip ---- */
    const oldFile = '{"v":1,"active":"sl1","lists":[{"id":"sl1","name":"TOUR","songs":[{"uuid":"u1","name":"ONE"}]}]}';
    eq('old setlists.json round trips byte for byte', L.slSerialize(L.slParse(oldFile)), oldFile);
    const newFile = L.slSerialize(o.setlists);
    eq('new setlists.json round trips', L.slSerialize(L.slParse(newFile)), newFile);
    const junk = L.slParse(j({ v: 1, active: '', lists: [{ id: 'a', name: 'X', songs: [{ uuid: 'u', name: 'n', over: { bpm: 5, key: 'H', end: 'x', steps: { order: [99] } }, from: 5 }] }], archived: 'no' }));
    eq('junk overrides are dropped, song kept', j(junk.lists[0].songs), '[{"uuid":"u","name":"n"}]');
    eq('effSong without over equals base', j(O.effSong(s0.brains.u1.songs[0])), j(s0.brains.u1.songs[0]));
}
