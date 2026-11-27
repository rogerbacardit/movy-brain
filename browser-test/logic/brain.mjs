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
}
