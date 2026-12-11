/* browser-test/logic/setlists.mjs — live setlists: the data (brain/setlists.ts),
 * the screens' state machine (setlist-nav.ts), the arming / preload state
 * machine (setlist-play.ts) and the scheduler's hand-over to another Set.
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nsetlists (concerts):');
    const SL = await import('../../dist/esm/brain/setlists.js');
    const N = await import('../../dist/esm/brain/setlist-nav.js');
    const P = await import('../../dist/esm/brain/setlist-play.js');
    const S = await import('../../dist/esm/brain/sched.js');
    const M = await import('../../dist/esm/brain/model.js');
    const SRC = await import('../../dist/esm/seq/set-source.js');

    /* ---- data ---- */
    const st = SL.slStoreNew();
    eq('new setlist is SETLIST 1', (SL.slAdd(st), st.lists[0].name), 'SETLIST 1');
    SL.slAddSong(st.lists[0], 'u1', 'ONE'); SL.slAddSong(st.lists[0], 'u2', 'TWO'); SL.slAddSong(st.lists[0], 'u3', 'THREE');
    st.active = st.lists[0].id;
    const rt = SL.slParse(SL.slSerialize(st));
    eq('round trip keeps songs, order, active', rt.lists[0].songs.map((s) => s.uuid).join() + '|' + (rt.active === rt.lists[0].id), 'u1,u2,u3|true');
    eq('newer version is dropped', SL.slParse('{"v":9,"lists":[{"id":"a","name":"X","songs":[]}]}').lists.length, 0);
    eq('garbage is no setlists', SL.slParse('xx').lists.length, 0);
    eq('unknown active is cleared', SL.slParse('{"v":1,"active":"zz","lists":[{"id":"a","name":"X","songs":[]}]}').active, '');
    eq('duplicate ids are made unique', new Set(SL.slParse('{"v":1,"lists":[{"id":"a","name":"X"},{"id":"a","name":"Y"}]}').lists.map((l) => l.id)).size, 2);
    eq('songs capped at 32', SL.slParse(JSON.stringify({ v: 1, lists: [{ id: 'a', name: 'X', songs: new Array(40).fill({ uuid: 'q' }) }] })).lists[0].songs.length, 32);
    const big = SL.slStoreNew(); for (let i = 0; i < 20; i++) SL.slAdd(big);
    eq('setlists capped at 16', big.lists.length, 16);
    eq('move swaps and returns the new index', (SL.slMove(st.lists[0].songs, 0, 1), st.lists[0].songs.map((s) => s.uuid).join()), 'u2,u1,u3');
    eq('move off the end does nothing', SL.slMove(st.lists[0].songs, 2, 1), -1);
    eq('duplicate copies the songs under a new name and id', (() => {
        const n = SL.slDuplicate(st, 0);
        return [st.lists[n].name, st.lists[n].songs.length, st.lists[n].id !== st.lists[0].id].join();
    })(), 'SETLIST 2,3,true');
    eq('removing the active setlist clears active', (SL.slRemove(st, 0), st.active), '');

    /* ---- screens ---- */
    const s2 = SL.slStoreNew(); SL.slAdd(s2); SL.slAdd(s2);
    const sl = N.slNew();
    const pick = [{ uuid: 'a', name: 'A' }, { uuid: 'b', name: 'B' }, { uuid: 'c', name: 'C' }];
    N.slOpen(sl, s2);
    eq('lists level: 2 setlists + [NEW] + [THIS SET] + [DEVICES]', N.listsRows(s2), 5);
    N.slClick(sl, s2, pick);
    eq('click opens a setlist and makes it active', [sl.level, s2.active === s2.lists[0].id].join(), 'songs,true');
    N.slClick(sl, s2, pick);
    eq('click on [ADD] opens the Set picker', sl.level, 'pick');
    sl.pick = 1; N.slClick(sl, s2, pick);
    sl.sel = 1; N.slClick(sl, s2, pick);
    sl.pick = 0; N.slClick(sl, s2, pick);
    eq('picking adds the Sets in order', s2.lists[0].songs.map((s) => s.uuid).join(), 'b,a');
    sl.sel = 0;
    eq('click on a song opens its editor', JSON.stringify(N.slClick(sl, s2, pick)), '{"kind":"edit","uuid":"b"}');
    eq('+ / - reorder the songs', (N.slMoveItem(sl, s2, 1), s2.lists[0].songs.map((s) => s.uuid).join() + '@' + sl.sel), 'a,b@1');
    N.slDelete(sl, s2);
    eq('Delete removes a song at once', s2.lists[0].songs.map((s) => s.uuid).join(), 'a');
    eq('Back climbs songs -> lists -> off', [N.slBack(sl), sl.level, N.slBack(sl), sl.level].join(), 'true,lists,true,off');
    N.slOpen(sl, s2); sl.cur = 1;
    N.slDelete(sl, s2);
    eq('first Delete on a setlist only arms it', [sl.confirm, s2.lists.length].join(), 'true,2');
    N.slJog(sl, s2, 0, 1);
    eq('turning the jog disarms', sl.confirm, false);
    sl.cur = 1;
    N.slDelete(sl, s2); N.slDelete(sl, s2);
    eq('second Delete removes it', s2.lists.length, 1);
    eq('Copy duplicates the setlist under the cursor', (sl.cur = 0, N.slCopy(sl, s2), s2.lists.length + ',' + sl.cur), '2,1');
    sl.cur = s2.lists.length + 1;
    eq('[THIS SET] row', N.slClick(sl, s2, pick).kind, 'thisSet');
    sl.cur = s2.lists.length + 2;
    eq('[DEVICES] row (reachable from the SETLISTS level)', N.slClick(sl, s2, pick).kind, 'devices');

    /* ---- arming / preload ---- */
    const L = { id: 'x', name: 'X', songs: ['u1', 'u2', 'u3', 'u4'].map((u) => ({ uuid: u, name: u })) };
    const kinds = (a) => a.map((x) => x.kind + (x.uuid ? ':' + x.uuid : '')).join();
    let pl = P.plNew();
    eq('arming a song of another Set preloads it right away', kinds(P.plArm(pl, L, 2, 'u1', false, 0)), 'preload:u3');
    eq('armed, not due (it waits for the song to end)', [pl.armed, pl.due].join(), '2,false');
    eq('nothing opens while not due', P.plTick(pl, L, 'u3:1', 10), null);
    eq('same pad again disarms and drops the preload', kinds(P.plArm(pl, L, 2, 'u1', false, 20)) + '|' + pl.armed, 'unpreload|-1');
    eq('a song in the open Set is Brain\'s own', kinds(P.plArm(pl, L, 0, 'u1', false, 30)), 'local');
    P.plArm(pl, L, 2, 'u1', false, 0);
    P.plHandoff(pl, L, 'u1', 1000);
    eq('handoff makes the armed target due', [pl.due, pl.target].join(), 'true,2');
    eq('not ready: it waits, never blocks', P.plTick(pl, L, 'u3:0', 1100), null);
    eq('ready: opens on the bar', JSON.stringify(P.plTick(pl, L, 'u3:1', 1200)), '{"kind":"open","uuid":"u3","idx":2}');
    eq('after the open the song is the current one', P.plCur(pl, L, 'u3'), 2);
    pl = P.plNew();
    P.plHandoff(pl, L, 'u2', 0);
    eq('no armed song: the next of the setlist', pl.target, 2);
    eq('preload not asked yet: asks it while waiting', kinds([P.plTick(pl, L, '-', 10)]), 'preload:u3');
    eq('still not ready past 8 s: opens anyway', P.plTick(pl, L, 'u3:0', 9000).kind, 'open');
    pl = P.plNew();
    eq('Shift = due at once (still preloads first)', kinds(P.plArm(pl, L, 1, 'u1', true, 0)) + '|' + pl.due, 'preload:u2|true');
    eq('...and opens as soon as the preload is ready', P.plTick(pl, L, 'u2:1', 5).kind, 'open');
    eq('last song: no next target', P.plTarget(P.plNew(), L, 'u4'), -1);
    eq('warm-up preloads the next song', kinds([P.plWarm(P.plNew(), L, 'u1')]), 'preload:u2');

    /* ---- scheduler: next song in another Set ---- */
    const act = (a) => (a.kind === 'launch' ? 'L' + a.scene : a.kind === 'bpm' ? 'B' + a.x100 : a.kind === 'handoff' ? 'HAND' : 'STOP');
    const drive = (s, b, from, to) => {
        const out = [];
        for (let bar = from; bar <= to; bar++) for (const a of S.schedBar(s, b, bar, 12000)) out.push(bar + ':' + act(a));
        return out.join(' ');
    };
    const start = (b, foreign, armed) => { const s = S.schedNew(); s.foreign = foreign; s.foreignArmed = armed; S.schedPlay(s, b); return s; };
    const one = (end, extra = {}) => ({ v: 1, intro: -1, songs: [{ ...M.newSong('A', [0, 1]), bars: 1, end, bpm: 120, transitionBars: 2, ...extra }] });
    let b = one('next');
    eq('end next: the song ends, then it hands over (during its last bar)', drive(start(b, 14000, false), b, 0, 4), '0:L1 1:HAND');
    b = one('stop');
    eq('end stop and nothing armed: it just stops', drive(start(b, 14000, false), b, 0, 4), '0:L1 2:STOP');
    eq('end stop but the song was armed by hand: it hands over', drive(start(b, 14000, true), b, 0, 4), '0:L1 1:HAND');
    eq('no foreign song: unchanged', drive(start(b, -1, false), b, 0, 4), '0:L1 2:STOP');
    b = one('transition');
    let s = start(b, 14000, false);
    eq('transition: ramp first, hand over when it ends', drive(s, b, 0, 5), '0:L1 3:HAND');
    s = start(b, 14000, false); drive(s, b, 0, 2);
    eq('the ramp runs to the next song\'s tempo', [S.schedRampBpm(s, 384 * 2), S.schedRampBpm(s, 384 * 3), S.schedRampBpm(s, 384 * 4)].join(), '12000,13000,14000');
    s = start(b, 0, false); drive(s, b, 0, 2);
    eq('unknown tempo (0): no ramp, the tempo holds', S.schedRampBpm(s, 384 * 3), -1);
    s = start(one('next'), 14000, false);
    eq('readout says the next song is in the setlist', (drive(s, one('next'), 0, 0), S.schedReadout(s, one('next'), 0).next.kind), 'scene');
    eq('...and from the last step', (drive(s, one('next'), 1, 1), S.schedReadout(s, one('next'), 1).next.kind), 'setlist');
    eq('after the hand-over the scheduler is ended, no stop issued', (drive(s, one('next'), 2, 3), s.phase), 'ended');

    /* ---- entering a song from another Set: step 1 begins ON the entry bar ---- */
    {
        const b = one('stop'); const e = S.schedNew();
        const acts = S.schedEnter(e, b, 7, 0);
        eq('entry: step 1 starts on the entry bar, launched by the engine with the swap',
            [e.seg.step, e.seg.startBar, acts[0].scene, acts[0].now === true].join(), '0,7,0,true');
        eq('entry: its bars count from the entry bar (1-bar step: step 2 is issued on the next bar)',
            drive(e, b, 8, 8), '8:L1');
        const e2 = S.schedNew();
        eq('entry with an unlaunched scene falls back to a normal launch a bar later',
            [S.schedEnter(e2, b, 7, -1)[0].now === true, e2.seg.startBar].join(), 'false,8');
        const PADS = await import('../../dist/esm/brain/setlist-pads.js');
        const ST = await import('../../dist/esm/brain/setlist-state.js');
        ST.ui.pendingStart = true; ST.ui.entryBar = 7;
        eq('Brain starts on the entry bar itself, not the one after', [PADS.slTick(7, true), PADS.slTick(8, true)].join(), 'true,false');
        SRC.wantSetAtBar('abc', 2);
        eq('the entry scene rides the bar open', [SRC.barSceneFor('abc'), SRC.barSceneFor('zzz')].join(), '2,-1');
    }

    /* ---- torn writes: setlists.json / devices.json keep a .bak ---- */
    {
        const F = await import('../../dist/esm/brain/safe-file.js');
        const files = new Map();
        const io = { readFile: (p) => files.get(p) ?? null, writeFile: (p, c) => (files.set(p, c), true) };
        const P = '/x/setlists.json';
        F.safeWrite(P, '{"v":1,"n":1}', io);
        eq('first write has no .bak yet', files.has(P + '.bak'), false);
        F.safeWrite(P, '{"v":1,"n":2}', io);
        eq('the next write keeps the previous good copy as .bak', files.get(P + '.bak'), '{"v":1,"n":1}');
        eq('a good main file is read as is', F.safeRead(P, io), '{"v":1,"n":2}');
        files.set(P, '{"v":1,"n":3,"songs":[');                   // torn mid-write
        eq('a torn main file loads the .bak', F.safeRead(P, io), '{"v":1,"n":1}');
        F.safeWrite(P, '{"v":1,"n":4}', io);
        eq('a torn main file is never promoted to .bak', files.get(P + '.bak'), '{"v":1,"n":1}');
        files.delete(P); files.delete(P + '.bak');
        eq('nothing at all reads as null', F.safeRead(P, io), null);
        files.set(P, 'xx'); files.set(P + '.bak', 'yy');
        eq('both unusable: the main text, the parsers decide', F.safeRead(P, io), 'xx');
        const rt = SL.slParse(F.safeRead('/x/s.json', { readFile: (p) => (p === '/x/s.json' ? '{"v":1,"lis' : SL.slSerialize(st)), writeFile: () => true }));
        eq('setlists recover from the .bak end to end', rt.lists.length, st.lists.length);
    }

    /* ---- Set switch on the bar ---- */
    SRC.wantSetAtBar('abc');
    eq('a bar open is flagged for that Set only', [SRC.barOpenFor('abc'), SRC.barOpenFor('zzz'), SRC.wantedSet()].join(), 'true,false,abc');
    eq('brainLoad takes the flag once', [SRC.takeBarOpen(), SRC.takeBarOpen()].join(), 'true,false');

    /* ---- the web manager's PIN on the SETLISTS screen ---- */
    {
        const WL = await import('../../dist/esm/brain/web-line.js');
        eq('web off: no line', WL.webLine(null), '');
        eq('web on: PIN and port', WL.webLine('7750|4711'), 'PIN 4711  WEB :7750');
    }
}
