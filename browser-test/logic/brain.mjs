/* browser-test/logic/brain.mjs — Brain: the song data (brain/model.ts) and the
 * scheduler (brain/sched.ts), driven bar by bar with no engine behind them.
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nbrain (songs + scheduler):');
    const M = await import('../../dist/esm/brain/model.js');
    const S = await import('../../dist/esm/brain/sched.js');

    /* ---- data model ---- */
    eq('default song = scenes that hold a clip, in order', M.defaultSong(0b00000101).order.join(','), '0,2');
    eq('default song with no clips = scenes 1..8', M.defaultSong(0).order.join(','), '0,1,2,3,4,5,6,7');
    const b0 = { v: 1, intro: 3, songs: [{ ...M.newSong('A', [0, 1, 1, 0]), end: 'transition', bridge: 5, bpm: 120 }] };
    const rt = M.brainParse(JSON.parse(JSON.stringify(M.brainSerialize(b0))));
    eq('round trip keeps the order (repeats too)', rt.songs[0].order.join(','), '0,1,1,0');
    eq('round trip keeps end mode / bridge / bpm / intro',
        [rt.songs[0].end, rt.songs[0].bridge, rt.songs[0].bpm, rt.intro].join(','), 'transition,5,120,3');
    eq('a newer version is dropped to no songs', M.brainParse({ v: 99, songs: [{ order: [0] }] }).songs.length, 0);
    eq('garbage is no songs', M.brainParse('x').songs.length, 0);
    const wild = M.brainParse({ v: 1, intro: 99, songs: [{ order: [0, 9, -1, 2, 'x'], bars: 0, end: 'zzz', bpm: 5 }] });
    eq('out-of-range scenes dropped', wild.songs[0].order.join(','), '0,2');
    eq('bars clamped, end falls back to stop, bpm to the floor',
        [wild.songs[0].bars, wild.songs[0].end, wild.songs[0].bpm, wild.intro].join(','), '1,stop,20,7');
    eq('order capped at 128 steps', M.brainParse({ v: 1, songs: [{ order: new Array(300).fill(1) }] }).songs[0].order.length, 128);
    eq('songs capped at 8', M.brainParse({ v: 1, songs: new Array(20).fill({ order: [0] }) }).songs.length, 8);
    eq('per-step bars override the song default',
        [M.stepBarsOf({ bars: 4, stepBars: [0, 2] }, 0), M.stepBarsOf({ bars: 4, stepBars: [0, 2] }, 1)].join(','), '4,2');

    /* ---- scheduler ---- */
    const BPM = 12000;
    /* Drive bars `from..to`; log every action with the bar it was issued on. */
    const drive = (st, b, from, to) => {
        const log = [];
        for (let bar = from; bar <= to; bar++) {
            for (const a of S.schedBar(st, b, bar, BPM)) {
                log.push(bar + ':' + (a.kind === 'launch' ? 'L' + a.scene : a.kind === 'bpm' ? 'B' + a.x100 : 'STOP'));
            }
        }
        return log.join(' ');
    };
    const mk = (over, order = [0, 1, 2]) => ({ v: 1, intro: -1, songs: [{ ...M.newSong('S', order), bars: 2, ...over }] });
    const started = (b) => { const st = S.schedNew(); S.schedPlay(st, b); return st; };

    let b = mk({});
    let st = S.schedNew();
    eq('Play launches the first step now', S.schedPlay(st, b).map((a) => a.scene).join(), '0');
    /* 2 bars/step: the next scene is launched in the LAST bar so it lands on the boundary. */
    eq('auto-advance: launch in the last bar of each step, stop after the last',
        drive(st, b, 0, 7), '1:L1 3:L2 6:STOP');
    eq('phase ends', st.phase, 'ended');

    b = mk({}, [0, 1, 1, 0]);
    eq('repeats are separate steps (launching the same scene again)', drive(started(b), b, 0, 7), '1:L1 3:L1 5:L0');

    b = mk({ bars: 1 });
    eq('1 bar per step launches every bar', drive(started(b), b, 0, 4), '0:L1 1:L2 3:STOP');

    /* hold / skip */
    b = mk({ bars: 4 }, [0, 1, 2]);
    st = started(b);
    S.schedHold(st, true);
    eq('hold freezes the countdown', drive(st, b, 0, 9), '');
    S.schedHold(st, false);
    eq('release resumes with the bars that were left', drive(st, b, 10, 13), '12:L1');
    st = started(b);
    drive(st, b, 0, 2);
    S.schedSkip(st);
    eq('skip goes to the next step at the next bar', drive(st, b, 3, 3), '3:L1');
    S.schedSkip(st);
    eq('a second skip while the launch is in flight does nothing', drive(st, b, 4, 4), '');
    st = started(b);
    drive(st, b, 0, 2);
    drive(st, b, 3, 3);
    eq('hold while the next launch is in flight recalls it', S.schedHold(st, true).map((a) => 'L' + a.scene).join(), 'L0');
    eq('and the song stays put', drive(st, b, 4, 9), '');

    /* intro */
    b = { ...mk({ bars: 2 }), intro: 5 };
    st = S.schedNew();
    eq('with an intro, Play launches it', S.schedPlay(st, b).map((a) => a.scene).join(), '5');
    eq('the intro loops with no auto-advance', drive(st, b, 0, 20), '');
    S.schedSkip(st);
    eq('skip launches the first step', drive(st, b, 21, 21), '21:L0');
    eq('then the song runs', drive(st, b, 22, 25), '23:L1 25:L2');

    /* end modes */
    const two = [{ ...M.newSong('A', [0, 1]), bars: 1, end: 'next', bpm: 100 }, { ...M.newSong('B', [2]), bars: 1, bpm: 140 }];
    b = { v: 1, intro: -1, songs: two };
    st = S.schedNew();
    eq('start sets the first song BPM', S.schedPlay(st, b).filter((a) => a.kind === 'bpm').map((a) => a.x100).join(), '10000');
    eq('next: jumps to the next song, tempo jumps on its first bar, then stops',
        drive(st, b, 0, 4), '0:L1 1:L2 2:B14000 3:STOP');

    const tr = [{ ...M.newSong('A', [0]), bars: 1, end: 'transition', transitionBars: 4, bpm: 100 }, { ...M.newSong('B', [2]), bars: 1, bpm: 140 }];
    b = { v: 1, intro: -1, songs: tr };
    st = started(b);
    eq('transition: no launch during the ramp, then the next song at its tempo',
        drive(st, b, 0, 6), '4:L2 5:B14000 6:STOP');
    /* The ramp is linear over its N bars: from the tempo it found (12000) to the next song's. */
    st = started(b);
    drive(st, b, 0, 1);
    eq('ramp starts at the tempo it found', S.schedRampBpm(st, 384), 12000);
    eq('ramp midpoint', S.schedRampBpm(st, 384 * 3), 13000);
    eq('ramp end', S.schedRampBpm(st, 384 * 5), 14000);
    eq('no ramp outside the transition', S.schedRampBpm(started(b), 0), -1);

    const br = [{ ...M.newSong('A', [0]), bars: 1, end: 'transition', transitionBars: 2, bridge: 6 }];
    b = { v: 1, intro: -1, songs: br };
    eq('transition with a bridge launches the bridge scene, then stops when the ramp ends',
        drive(started(b), b, 0, 4), '0:L6 3:STOP');

    /* stop / re-arm */
    st = started(mk({}));
    S.schedArm(st);
    S.schedSkip(st);
    eq('stopped: back to waiting (Skip starts the song)', drive(st, mk({}), 5, 5), '5:L0');
    eq('a Set with no songs does nothing', S.schedPlay(S.schedNew(), M.emptyBrain()).length, 0);
    st = S.schedNew(); S.schedOff(st);
    eq('off does nothing', drive(st, mk({}), 0, 9), '');

    /* ---- fase B: editing ---- */
    const E = await import('../../dist/esm/brain/edit.js');
    const D = await import('../../dist/esm/brain/devices.js');
    const C = await import('../../dist/esm/brain/cues.js');
    const song = M.newSong('E', [0, 1, 2]);
    eq('insert goes after the cursor and returns its index', [M.songInsertStep(song, 0, 5), song.order.join('')].join(), '1,0512');
    eq('insert at -1 goes on top', (M.songInsertStep(song, -1, 7), song.order.join('')), '70512');
    eq('move swaps with the neighbour (bars follow)', (M.songStepBarsAdd(song, 0, 3), M.songMoveStep(song, 0, 1), [song.order.join(''), song.stepBars.join('')].join()), '07512,03000');
    eq('remove keeps at least one step', (() => { const o = M.newSong('x', [4]); M.songRemoveStep(o, 0); return o.order.length; })(), 1);
    eq('step bars override then clear', (M.songStepBarsAdd(song, 1, 2), M.songStepBarsAdd(song, 1, -9), M.stepBarsOf(song, 1)), song.bars);
    const bb = M.emptyBrain();
    eq('add song names do not collide', (M.brainAddSong(bb), M.brainDeleteSong(bb, 0), M.brainAddSong(bb), bb.songs[0].name), 'SONG 1');
    eq('song count capped', (() => { const q = M.emptyBrain(); for (let k = 0; k < 12; k++) M.brainAddSong(q); return q.songs.length; })(), 8);
    eq('key round trip, bad key dropped', [M.brainParse(M.brainSerialize({ v: 1, intro: -1, songs: [{ ...M.newSong('K', [0]), key: 'F#m' }] })).songs[0].key,
        M.brainParse({ v: 1, songs: [{ order: [0], key: 'H9' }] }).songs[0].key].join(), 'F#m,');
    /* the editor state machine */
    const eb = { v: 1, intro: -1, songs: [M.newSong('A', [0, 1])] };
    const ed = E.edNew();
    E.edClick(ed, eb, 0);
    eq('click on Live opens the songs list', ed.mode, 'songs');
    ed.list = 1;
    eq('click on [NEW] adds a song and opens it', [E.edClick(ed, eb, 0), eb.songs.length, ed.mode, ed.song].join(), 'true,2,song,1');
    E.edClick(ed, eb, 0);
    eq('SEQUENCE opens the step editor', ed.mode, 'seq');
    eq('scene pad inserts after the cursor', [E.edScene(ed, eb, 4, false, 0), eb.songs[1].order.join(''), ed.cur].join(), 'true,04,1');
    eq('knob 1 moves the step', [E.edKnob(ed, eb, 0, -1), eb.songs[1].order.join(''), ed.cur].join(), 'true,40,0');
    eq('knob 2 sets bars on the step', (E.edKnob(ed, eb, 1, 2), eb.songs[1].stepBars[0]), 2);
    eq('delete removes the step', [E.edDelete(ed, eb), eb.songs[1].order.join('')].join(), 'true,0');
    eq('Shift + scene pad opens its cues and Back returns to seq', [E.edScene(ed, eb, 2, true, 0), ed.mode, E.edBack(ed), ed.mode].join(), 'false,cues,true,seq');
    E.edScene(ed, eb, 2, true, 0);
    eq('click on [ADD] adds a PC cue', [E.edClick(ed, eb, 0), eb.songs[1].cues[2][0].t].join(), 'true,pc');
    E.edKnob(ed, eb, 2, 5); E.edKnob(ed, eb, 3, 3);
    eq('cue knobs edit program and bank (1 detent each)', [eb.songs[1].cues[2][0].a, eb.songs[1].cues[2][0].b].join(), '5,2');
    E.edKnob(ed, eb, 0, 5);
    eq('cue type needs 6 detents: 5 do nothing', eb.songs[1].cues[2][0].t, 'pc');
    E.edKnob(ed, eb, 0, 1);
    eq('the 6th changes the cue type', eb.songs[1].cues[2][0].t, 'cc');
    eq('cue survives a round trip', M.brainParse(JSON.parse(JSON.stringify(M.brainSerialize(eb)))).songs[1].cues[2].length, 1);
    E.edBack(ed); E.edBack(ed); E.edBack(ed);
    eq('delete a song needs the confirm', [E.edDelete(ed, eb), eb.songs.length, ed.confirm, E.edDelete(ed, eb), eb.songs.length].join(), 'false,2,true,true,1');
    eq('Back at Live is not consumed', [E.edBack(ed), E.edBack(ed)].join(), 'true,false');
    const so = M.newSong('K', [0]);
    const kb = { v: 1, intro: -1, songs: [so] }, ke = { ...E.edNew(), mode: 'song' };
    const turn = (k, d, now = 0, shift = false) => E.edKnob(ke, kb, k, d, now, shift);
    eq('BPM knob: up from SET lands on the floor', (turn(5, 1), so.bpm), 20);
    eq('BPM: 1 per detent', (turn(5, 3), so.bpm), 23);
    eq('BPM: Shift = 0.1', (turn(5, 2, 0, true), so.bpm), 23.2);
    eq('BPM: down below the floor = SET', (turn(5, -300), so.bpm), 0);
    so.bpm = 120;
    eq('BPM: a fast turn accelerates', (turn(5, 1, 1000), turn(5, 1, 1005), turn(5, 1, 1010), turn(5, 1, 1015), so.bpm), 120 + 1 + 5 + 5 + 5);
    so.bpm = 120;
    eq('BPM: a slow turn does not', (turn(5, 1, 5000), turn(5, 1, 5100), turn(5, 1, 5200), so.bpm), 123);
    eq('song knob 1 = cell 0 does nothing', [turn(0, 9), ke.mode].join(), 'false,song');
    so.end = 'stop';
    eq('END needs 6 detents per step', [turn(2, 5), so.end, turn(2, 1), so.end, turn(2, 12), so.end].join(), 'false,stop,true,next,true,stop');
    eq('END wraps back', (turn(2, -6), so.end), 'transition');
    so.key = '';
    eq('KEY: 4 detents per step', [turn(6, 3), so.key, turn(6, 1), so.key].join(), 'false,,true,C');
    kb.intro = -1;
    eq('INTRO: 4 detents per step, reversal drops the residue', (turn(7, 3), turn(7, -3), kb.intro, turn(7, 4), kb.intro), 0);
    eq('BARS: 2 detents per step', (so.bars = 8, turn(1, 1), so.bars, turn(1, 1), so.bars), 9);
    eq('BRIDGE clamps at the last scene', (turn(4, 4 * 99), so.bridge), 7);
    eq('a small knob never jumps: 1 step per 4 detents even when fast', (kb.intro = -1, turn(7, 4, 9000), turn(7, 4, 9001), turn(7, 4, 9002), kb.intro), 2);
    eq('BPM 0.1 survives a round trip', (so.bpm = 124.5, M.brainParse(JSON.parse(JSON.stringify(M.brainSerialize(kb)))).songs[0].bpm), 124.5);

    /* ---- devices + cues ---- */
    const devs = D.devicesParse(JSON.stringify({ v: 1, devices: [
        { name: 'MB', channel: 2, clock_out: true, lead_ms: 30 },
        { name: 'P800', channel: 4, accepts_pc: false },
        { name: 'B2', channel: 2, lead_ms: 9999 }] }));
    eq('devices parse (defaults, clamp)', devs.map((d) => [d.channel, d.clockOut, d.leadMs, d.acceptsPc].join(':')).join(' '), '2:true:30:true 4:false:0:false 2:false:500:true');
    eq('garbage devices = none', D.devicesParse('{{').length, 0);
    eq('clock only with clock_out devices (none configured = on)', [D.clockWanted([]), D.clockWanted(devs), D.clockWanted([devs[1]])].join(), 'true,true,false');
    eq('shared channels reported, not blocked', D.sharedChannels(devs).join(), '2');
    const pc = { t: 'pc', dev: 0, a: 12, b: 3, c: -1 };
    const outs = C.cueCompile([pc, { t: 'pc', dev: 1, a: 1, b: -1, c: -1 }, { t: 'mute', dev: 2, a: 0, b: 1, c: -1 }, { t: 'tempo', dev: 0, a: 90, b: 4, c: -1 }], devs, 1000);
    eq('PC with bank = CC0 then PC, lead_ms early, on its channel',
        outs.filter((o) => o.kind === 'midi').map((o) => o.at + ':' + o.msg.slice(1).join('.')).join(' '), '970:177.0.3 970:193.12.0');
    eq('a device that does not accept PC is skipped', outs.filter((o) => o.kind === 'midi').length, 2);
    eq('mute and tempo land on the bar line', outs.filter((o) => o.kind !== 'midi').map((o) => o.kind + o.at).join(), 'mute1000,tempo1000');
    eq('ms to the next bar at 120 BPM from a bar start', Math.round(C.msToBoundary(0, 12000, 384)), 2000);
    const q = C.cueQueueNew();
    C.cueEnqueue(q, outs);
    const sent = [];
    C.cueFlush(q, 969, (o) => sent.push(o));
    eq('nothing before its time', sent.length, 0);
    C.cueFlush(q, 970, (o) => sent.push(o));
    eq('the MIDI leaves at boundary - lead', sent.length, 2);
    C.cueFlush(q, 1000, (o) => sent.push(o));
    eq('internal cues follow on the bar line', sent.length, 4);
    C.cueEnqueue(q, outs); C.cueCancel(q);
    eq('cancel drops what is pending', q.items.length, 0);
    eq('tempo ramp is linear', C.cueRampAt({ from: 12000, to: 14000, tick0: 0, bars: 4 }, 768, 384).x100, 13000);

    /* ---- setlist ---- */
    const sl = [{ ...M.newSong('A', [0, 1]), bars: 1, end: 'stop' }, { ...M.newSong('B', [2]), bars: 1 }, { ...M.newSong('C', [3]), bars: 1 }];
    b = { v: 1, intro: -1, songs: sl };
    st = started(b);
    S.schedPick(st, b, 2, false);
    eq('an armed song starts after the current one ends (even with end=stop)', drive(st, b, 0, 4), '0:L1 1:L3 3:STOP');
    st = started(b);
    S.schedPick(st, b, 1, false); S.schedPick(st, b, 1, false);
    eq('picking the armed song again disarms', st.armed, -1);
    st = started(b);
    drive(st, b, 0, 0);
    eq('Shift+pick launches at once (lands next bar), with the song for its cues',
        S.schedPick(st, b, 2, true).map((a) => 'L' + a.scene + '/' + a.song).join(), 'L3/2');
    eq('and the armed flag clears when it lands', (drive(st, b, 1, 1), st.armed), -1);
    eq('a skipped step recalled by hold carries no song (no cues)', (() => {
        const t = started(b); drive(t, b, 0, 0); return S.schedHold(t, true).map((a) => a.song).join('|');
    })(), '');
    st = started(b);
    eq('Fix clamps a step past the new end', (st.seg.step = 9, S.schedFix(st, b), st.seg.step), 1);
    eq('launch actions carry their song', S.schedPlay(S.schedNew(), b)[0].song, 0);
    eq('readout: next scene / end of set', [S.schedReadout(started(b), b, 0).next.kind, (() => { const t = started(b); t.armed = -1; t.seg.step = 1; return S.schedReadout(t, b, 0).next.kind; })()].join(), 'scene,end');
}
