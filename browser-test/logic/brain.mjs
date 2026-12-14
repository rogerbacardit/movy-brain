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

    eq('pages: 7 scenes and 7 songs, 32 of each = 5 pages', [M.SCENE_PAGE, M.SONG_PAGE, M.SCENE_PAGES, M.MAX_SONGS, M.SCENES].join(), '7,7,5,32,32');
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
    const wild = M.brainParse({ v: 1, intro: 99, songs: [{ order: [0, 99, -1, 2, 'x'], bars: 0, end: 'zzz', bpm: 5 }] });
    eq('out-of-range scenes dropped', wild.songs[0].order.join(','), '0,2');
    eq('bars clamped, end falls back to stop, bpm to the floor',
        [wild.songs[0].bars, wild.songs[0].end, wild.songs[0].bpm, wild.intro].join(','), '1,stop,20,31');
    eq('order capped at 128 steps', M.brainParse({ v: 1, songs: [{ order: new Array(300).fill(1) }] }).songs[0].order.length, 128);
    eq('songs capped at 32', M.brainParse({ v: 1, songs: new Array(40).fill({ order: [0] }) }).songs.length, 32);
    eq('scenes 0-31 are valid, 32 is not', M.brainParse({ v: 1, songs: [{ order: [0, 31, 32, 8] }] }).songs[0].order.join(','), '0,31,8');
    eq('an 8-scene Set (old file) loads unchanged', M.brainParse({ v: 1, intro: 2, songs: [{ order: [0, 7], fill: 7, bridge: 1, cues: [[], [], [{ t: 'cc', dev: 0, a: 1, b: 2 }]] }] }).songs[0].cues.length, 32);
    eq('fill / bridge / intro up to 31', (() => { const q = M.brainParse({ v: 1, intro: 31, songs: [{ order: [0], fill: 31, bridge: 40 }] }); return [q.intro, q.songs[0].fill, q.songs[0].bridge].join(); })(), '31,31,31');
    eq('default song takes scenes above 8', M.defaultSong((1 << 31) | 1).order.join(','), '0,31');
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

    /* ---- engine status with 32 slots (sess=) ---- */
    const ST = await import('../../dist/esm/seq/state.js');
    ST.sessionFromStr('80000001.v.-.u,03.0.1.0');
    eq('sess= 8-hex bitmap + base-32 slots (new engine)', JSON.stringify(ST.seqState.session[0]), JSON.stringify({ exist: parseInt('80000001', 16), playing: 31, queued: -1, selected: 30 }));
    eq('sess= old 2-hex / digit groups still parse', JSON.stringify(ST.seqState.session[1]), JSON.stringify({ exist: 3, playing: 0, queued: 1, selected: 0 }));
    eq('slot 31 bit is testable', (ST.seqState.session[0].exist & (1 << 31)) !== 0, true);
    ST.songFromStr('0:1,31,40');
    eq('song= takes scenes up to 31', ST.seqState.songScenes.join(), '1,31');

    /* ---- scene jump (Live scene pad) ---- */
    const jl = (a) => a.map((x) => 'L' + x.scene + (x.song !== undefined ? '@' + x.song : '')).join(' ');
    b = mk({ bars: 4 }, [0, 1, 2]);
    st = started(b);
    drive(st, b, 0, 0);
    eq('jump launches the scene (with its song, for the cues) and shows it as playing', [jl(S.schedJump(st, b, 9)), S.schedReadout(st, b, 0).scene].join('|'), 'L9@0|9');
    eq('the song keeps counting: the step still ends on its own bar and goes to the NEXT step',
        drive(st, b, 1, 3), '3:L1');
    eq('the next step landing clears the jump', (drive(st, b, 4, 4), st.jump + ',' + S.schedReadout(st, b, 4).scene), '-1,1');
    st = started(b); drive(st, b, 0, 0);
    S.schedJump(st, b, 31); S.schedSkip(st);
    eq('Skip after a jump goes to the step after the one interrupted', drive(st, b, 1, 1), '1:L1');
    st = started(b); drive(st, b, 0, 0);
    eq('jump to the scene already sounding does nothing', S.schedJump(st, b, 0).length, 0);
    eq('jump past the last scene does nothing', S.schedJump(st, b, 32).length, 0);
    st = started(b); drive(st, b, 0, 2);
    S.schedJump(st, b, 20); S.schedHold(st, true);
    eq('hold after a jump freezes it on the jumped scene (a recall keeps the jumped scene)',
        [drive(st, b, 3, 12), st.jump].join('|'), '|20');
    eq('releasing hold resumes the countdown', (S.schedHold(st, false), drive(st, b, 13, 14)), '13:L1');
    st = started(b); drive(st, b, 0, 3);
    eq('jump while the next step is in flight is ignored (the last bar)', [st.queued !== null, S.schedJump(st, b, 5).length].join(), 'true,0');
    st = S.schedNew(); S.schedPlay(st, M.emptyBrain());
    eq('jump with no song does nothing', S.schedJump(st, M.emptyBrain(), 1).length, 0);
    const ib = { v: 1, intro: 2, songs: mk({}).songs };
    st = S.schedNew(); S.schedPlay(st, ib);
    eq('jump during the intro does nothing', S.schedJump(st, ib, 1).length, 0);
    b = mk({ bars: 4, fill: 6 }, [0, 1]);
    st = started(b); drive(st, b, 0, 0); S.schedJump(st, b, 12);
    eq('a fill after a jump returns to the jumped scene', [jl(S.schedFill(st, b)), drive(st, b, 1, 1)].join('|'), 'L6|1:L12');

    /* ---- fase B: editing ---- */
    const E = await import('../../dist/esm/brain/edit.js');
    const D = await import('../../dist/esm/brain/devices.js');
    const C = await import('../../dist/esm/brain/cues.js');
    const K = await import('../../dist/esm/brain/knobs.js');
    const song = M.newSong('E', [0, 1, 2]);
    eq('insert goes after the cursor and returns its index', [M.songInsertStep(song, 0, 5), song.order.join('')].join(), '1,0512');
    eq('insert at -1 goes on top', (M.songInsertStep(song, -1, 7), song.order.join('')), '70512');
    eq('move swaps with the neighbour (bars follow)', (M.songStepBarsAdd(song, 0, 3), M.songMoveStep(song, 0, 1), [song.order.join(''), song.stepBars.join('')].join()), '07512,03000');
    eq('remove keeps at least one step', (() => { const o = M.newSong('x', [4]); M.songRemoveStep(o, 0); return o.order.length; })(), 1);
    eq('step bars override then clear', (M.songStepBarsAdd(song, 1, 2), M.songStepBarsAdd(song, 1, -9), M.stepBarsOf(song, 1)), song.bars);
    const bb = M.emptyBrain();
    eq('add song names do not collide', (M.brainAddSong(bb), M.brainDeleteSong(bb, 0), M.brainAddSong(bb), bb.songs[0].name), 'SONG 1');
    eq('song count capped', (() => { const q = M.emptyBrain(); for (let k = 0; k < 40; k++) M.brainAddSong(q); return q.songs.length; })(), 32);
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
    {
        const mb = { v: 1, intro: -1, songs: [M.newSong('A', [0]), M.newSong('B', [0]), M.newSong('C', [0])] };
        eq('move song 0 earlier is refused', M.brainMoveSong(mb, 0, -1), -1);
        eq('move song 0 later swaps', [M.brainMoveSong(mb, 0, 1), mb.songs.map(x => x.name).join('')].join(), '1,BAC');
        const ms = S.schedNew(); ms.armed = 1; ms.seg = { kind: 'step', song: 0, step: 0, scene: 0, bars: 1, startBar: 0, from: 0, to: 0 };
        ms.queued = { ...ms.seg, song: 1 };
        S.schedSwap(ms, 0, 1);
        eq('swap remaps armed, playing and queued song', [ms.armed, ms.seg.song, ms.queued.song].join(), '0,1,0');
        ms.armed = 2; S.schedSwap(ms, 0, 1);
        eq('swap leaves other songs alone', ms.armed, 2);
    }
    eq('Back at Live is not consumed', [E.edBack(ed), E.edBack(ed)].join(), 'true,false');
    const so = M.newSong('K', [0]);
    const kb = { v: 1, intro: -1, songs: [so] }, ke = { ...E.edNew(), mode: 'song' };
    /* `k` = the setting; the physical knob comes from the layout. */
    const turn = (k, d, now = 0, shift = false) => E.edKnob(ke, kb, K.SONG_LAYOUT.indexOf(k), d, now, shift);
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
    eq('BRIDGE clamps at the last scene', (turn(4, 4 * 99), so.bridge), 31);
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

    /* ---- Fase C: fill ---- */
    const fb = () => ({ v: 1, intro: -1, songs: [{ ...M.newSong('F', [0, 1, 2]), bars: 4, fill: 5 }] });
    b = fb(); st = started(b);
    eq('fill pad launches the fill scene (flagged: no cue cancel)', (drive(st, b, 0, 0), S.schedFill(st, b).map((a) => a.scene + ':' + a.fill).join()), '5:true');
    eq('a fill in flight ignores a second press', S.schedFill(st, b).length, 0);
    eq('fill returns to the section the bar after (recall of scene 0)', drive(st, b, 1, 1), '1:L0');
    eq('and the section keeps its bar count: advance still lands on bar 4', drive(st, b, 2, 4), '3:L1');
    b = fb(); b.songs[0].fill = -1; st = started(b); drive(st, b, 0, 0);
    eq('no fill scene: pad does nothing', S.schedFill(st, b).length, 0);
    b = fb(); st = started(b); drive(st, b, 0, 2);
    S.schedFill(st, b);
    eq('fill bar is the last bar of the step: the advance launch wins, no recall', drive(st, b, 3, 3), '3:L1');
    b = fb(); st = started(b); drive(st, b, 0, 3);   // 3:L1 queued
    eq('fill with the next step queued takes its first bar', S.schedFill(st, b).map((a) => a.scene).join(), '5');
    eq('then returns to the new section', drive(st, b, 4, 4), '4:L1');
    b = fb(); st = started(b); drive(st, b, 0, 0); S.schedFill(st, b); S.schedHold(st, true);
    eq('hold + fill: returns and holds the countdown', (drive(st, b, 1, 5), S.schedReadout(st, b, 5).remaining), 4);
    eq('readout flags', (() => { const t = started(fb()); const r = S.schedReadout(t, fb(), 0); return r.hasFill + ',' + r.filling; })(), 'true,false');
    eq('fill round trips; garbage clamps', M.brainParse(M.brainSerialize(fb())).songs[0].fill + ',' + M.brainParse({ v: 1, songs: [{ order: [0], fill: 99 }] }).songs[0].fill, '5,31');

    /* ---- Fase C: macros ---- */
    const MA = await import('../../dist/esm/brain/macros.js');
    const MK = await import('../../dist/esm/brain/macro-knobs.js');
    const KN = await import('../../dist/esm/brain/knobs.js');
    const mdevs = [{ name: 'PRO-800', channel: 4, clockOut: true, leadMs: 0, acceptsPc: true }];
    eq('macros default: 8, all unassigned', MA.macrosNorm(null).map((m) => m.cc).join(), '-1,-1,-1,-1,-1,-1,-1,-1');
    eq('macros survive save / load with their values', (() => {
        const o = M.newSong('M', [0]); o.macros[2] = { dev: 0, cc: 74, val: 90 };
        return JSON.stringify(M.brainParse(JSON.parse(JSON.stringify(M.brainSerialize({ v: 1, intro: -1, songs: [o] })))).songs[0].macros[2]);
    })(), '{"dev":0,"cc":74,"val":90}');
    eq('wild macro values clamp', JSON.stringify(MA.macroNorm({ dev: 99, cc: 500, val: -4 })), '{"dev":15,"cc":127,"val":0}');
    eq('macro packet = CC on the device channel', MA.macroMsg({ dev: 0, cc: 74, val: 90 }, mdevs).join(), '11,179,74,90');
    const acc = KN.knobsNew();
    eq('unassigned macro does nothing', MK.macroTurn(acc[0], { dev: 0, cc: -1, val: 0 }, 3, 100), null);
    eq('assigned macro turns its value', MK.macroTurn(acc[1], { dev: 0, cc: 74, val: 10 }, 1, 100).val, 11);
    eq('value clamps at 127', MK.macroTurn(acc[2], { dev: 0, cc: 74, val: 127 }, 1, 100), null);
    eq('assign: turn picks the CC, Shift the device', [MK.macroAssign(acc[3], { dev: 0, cc: -1, val: 0 }, 1, 100, false).cc,
        MK.macroAssign(acc[4], { dev: 0, cc: 5, val: 0 }, 4, 100, true).dev].join(), '0,1');
    eq('macro cell shows device + CC, or the knob number when free', MA.macroCells([{ dev: 0, cc: 74, val: 0 }, { dev: 0, cc: -1, val: 0 }], mdevs).map((c) => c.label + '/' + c.value).join(), 'PRO-800/CC74,K2/--');

    /* ---- Fase C: devices page, clock, panic ---- */
    const DV = await import('../../dist/esm/brain/devices.js');
    const DE = await import('../../dist/esm/brain/devedit.js');
    const P = await import('../../dist/esm/brain/panic.js');
    const dl = [];
    eq('click on [ADD] makes a device on the next channel', (DE.devAdd(dl, 0), dl[0].name + '/' + dl[0].channel), 'DEV 1/1');
    const ka = KN.knobsNew();
    DE.devKnob(ka[0], dl, 0, 0, 8, 100);
    eq('knob 1 = channel (4 detents per step)', dl[0].channel, 3);
    DE.devKnob(ka[1], dl, 0, 1, 4, 100);
    eq('knob 2 = clock_out', dl[0].clockOut, true);
    DE.devKnob(ka[2], dl, 0, 2, 3, 100);
    eq('knob 3 = lead_ms in steps of 5', dl[0].leadMs, 15);
    DE.devKnob(ka[3], dl, 0, 3, -4, 100);
    eq('knob 4 = accepts_pc', dl[0].acceptsPc, false);
    eq('edits survive devices.json round trip', JSON.stringify(DV.devicesParse(DV.devicesSerialize(dl))), JSON.stringify(dl));
    eq('delete removes the device', (DE.devRemove(dl, 0), dl.length), 0);
    eq('clock: no devices.json = on', DV.clockWanted([]), true);
    eq('clock: every device clock_out=false disables it entirely', DV.clockWanted([{ ...dl[0], clockOut: false }, { name: 'B', channel: 2, clockOut: false, leadMs: 0, acceptsPc: true }]), false);
    eq('clock: one wanting it turns the single USB bus on', DV.clockWanted([{ name: 'B', channel: 2, clockOut: true, leadMs: 0, acceptsPc: true }]), true);
    const msgs = P.panicMsgs();
    eq('panic = notes off + sound off on 16 channels, then Stop', [msgs.length, msgs[0].join(), msgs[msgs.length - 1].join()].join('|'), '33|11,176,123,0|15,252,0,0');
    eq('panic pad is index 7, held 5 s', P.PANIC_PAD + ',' + P.PANIC_MS, '7,5000');
    eq('panic not before 5 s held', [P.panicDue(1000, 5999), P.panicDue(1000, 6000), P.panicDue(0, 99999)].join(), 'false,true,false');
    eq('panic countdown by elapsed time',
        [0, 999, 1000, 1999, 2000, 3000, 4000, 4999, 5000].map((e) => P.panicCount(10, 10 + e)).join(), '0,0,4,4,3,2,1,1,0');
    {
        let toggles = 0, prev = P.panicBlink(1, 1);
        const per = [0, 0];
        for (let e = 0; e < 5000; e += 10) { const b = P.panicBlink(1, 1 + e); if (b !== prev) { toggles++; per[e < 2500 ? 0 : 1]++; } prev = b; }
        eq('panic blink gets faster (more toggles in the second half)', per[1] > per[0] && toggles > 10, true);
    }

    /* ---- per-section options: glide on the last section, mute mask, INTRO ---- */
    {
        const sg = (o) => ({ ...M.newSong('S', [0, 1]), bars: 1, bpm: 100, ...o });
        const gl = { v: 1, intro: -1, songs: [sg({ stepEnd: [{ glide: false, ramp: 0 }, { glide: true, ramp: 3 }] }), { ...sg({}), bpm: 140 }] };
        eq('GLIDE on the last section ramps its bars toward the next song', drive(started(gl), gl, 0, 6), '0:L1 4:L0 5:B14000 5:L1');
        const stg = started(gl); drive(stg, gl, 0, 2);
        eq('...and the ramp is as long as the glide', S.schedRampBpm(stg, 5 * 384 - 1), 13998);
        const gm = { v: 1, intro: -1, songs: [sg({ stepEnd: [{ glide: true, ramp: 3 }, { glide: false, ramp: 0 }] })] };
        eq('GLIDE on a middle section is inert', drive(started(gm), gm, 0, 3), '0:L1 2:STOP');
        const mu = { v: 1, intro: -1, songs: [sg({ stepMute: [0b01, 0b10] })] };
        const stm = S.schedNew();
        eq('Play carries the first section mask', S.schedPlay(stm, mu)[0].mute, 1);
        eq('the next section launch carries its mask', S.schedBar(stm, mu, 0, BPM)[0].mute, 2);
        eq('no stepMute = no mute field', S.schedPlay(S.schedNew(), mk({}))[0].mute, undefined);
        const it = { v: 1, intro: -1, songs: [sg({ stepIntro: 1 })] };
        const sti = S.schedNew();
        eq('INTRO section loops before the song', [S.schedPlay(sti, it)[0].scene, sti.phase].join(), '1,intro');
        eq('Skip from the intro starts the song at step 1', (S.schedSkip(sti), S.schedBar(sti, it, 0, BPM)[0].scene), 0);
    }

    /* ---- readout carries the section extras for the Live screen ---- */
    {
        const sg = (o) => ({ ...M.newSong('S', [0, 1]), bars: 1, bpm: 100, ...o });
        const bx = { v: 1, intro: -1, songs: [sg({ stepMute: [0b101, 0], stepIntro: 1, stepEnd: [{ glide: false, ramp: 0 }, { glide: true, ramp: 4 }] })] };
        const ts = S.schedNew(); S.schedPlay(ts, bx);
        eq('Play with an INTRO section loops it first', ts.phase, 'intro');
        S.schedSkip(ts); S.schedBar(ts, bx, 0, BPM); S.schedBar(ts, bx, 1, BPM);
        const r0 = S.schedReadout(ts, bx, 1);
        eq('readout step 1: mute mask, no intro, ramp bars', [r0.mute, r0.intro, r0.rampBars].join(), '5,false,4');
        S.schedBar(ts, bx, 2, BPM);
        eq('readout step 2: no mute, is the intro section', [S.schedReadout(ts, bx, 2).mute, S.schedReadout(ts, bx, 2).intro].join(), '0,true');
        const plain = S.schedReadout(started(mk({})), mk({}), 0);
        eq('readout: plain song has no extras', [plain.mute, plain.intro, plain.rampBars].join(), '0,false,0');
    }
}
