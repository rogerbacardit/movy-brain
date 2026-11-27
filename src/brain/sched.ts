/* Brain scheduler — which scene plays when, as a pure state machine.
 *
 * It owns no clock and no engine: `schedBar` is called once for every NEW bar
 * the transport reaches (the glue in live.ts reads the engine's master tick)
 * and answers with ACTIONS — launch a scene, set the BPM, stop — that the glue
 * turns into engine commands. Keeping it pure is what lets the tests drive a
 * whole concert in microseconds.
 *
 * Timing. A scene launch is quantised by the engine to the NEXT bar, so a
 * launch is issued during the LAST bar of a step and lands exactly on the
 * boundary. `queued` is that launch in flight; it becomes the playing segment
 * at the next `schedBar`. A segment is a step of a song, or the BPM ramp of a
 * `transition` ending. `remaining` is bars left in it INCLUDING the current one.
 *
 * Controls. Hold freezes the countdown on the current scene (and recalls a
 * launch already in flight by launching the current scene again). Skip goes to
 * the next step at the next bar, hold or not. Both do nothing during a ramp
 * (hold) or while a launch is already in flight (skip). */

import { type BrainSet, type BrainSong, stepBarsOf } from './model.js';

export const TICKS_PER_BAR = 384;   // mirror of seq-core: 96 PPQN x 16 steps / 4

export type BrainAction =
    | { kind: 'launch'; scene: number }
    | { kind: 'bpm'; x100: number }
    | { kind: 'stop' };

export type Phase = 'off' | 'intro' | 'song' | 'ended';

/** A stretch of the performance: one step of a song, or a transition ramp. */
interface Seg {
    kind: 'step' | 'ramp' | 'end';
    song: number;
    step: number;        // step index; for a ramp, the last step
    scene: number;
    bars: number;
    startBar: number;
    from: number;        // ramp: BPM x100 at the start
    to: number;          // ramp: BPM x100 at the end (== from: no ramp)
}

export interface Sched {
    phase: Phase;
    seg: Seg | null;
    queued: Seg | null;
    held: boolean;
    skip: boolean;
    lastBar: number;
}

export function schedNew(): Sched {
    return { phase: 'off', seg: null, queued: null, held: false, skip: false, lastBar: -1 };
}

const bpmAction = (bpm: number): BrainAction[] =>
    bpm > 0 ? [{ kind: 'bpm', x100: Math.round(bpm * 100) }] : [];

function stepSeg(b: BrainSet, song: number, step: number, startBar: number): Seg {
    const s = b.songs[song];
    return { kind: 'step', song, step, scene: s.order[step], bars: stepBarsOf(s, step),
        startBar, from: 0, to: 0 };
}

/** Transport (re)started from the top: the intro loops, or the song begins. */
export function schedPlay(st: Sched, b: BrainSet): BrainAction[] {
    st.queued = null; st.held = false; st.skip = false; st.lastBar = -1;
    if (b.songs.length === 0) { st.phase = 'off'; st.seg = null; return []; }
    if (b.intro >= 0) {
        st.phase = 'intro';
        st.seg = null;
        return [{ kind: 'launch', scene: b.intro }];
    }
    st.phase = 'song';
    st.seg = stepSeg(b, 0, 0, 0);
    return [{ kind: 'launch', scene: st.seg.scene }, ...bpmAction(b.songs[0].bpm)];
}

/** Brain switched on (or the transport stopped): wait for Play / Skip. */
export function schedArm(st: Sched): void {
    st.phase = 'intro'; st.seg = null; st.queued = null;
    st.held = false; st.skip = false; st.lastBar = -1;
}

export function schedOff(st: Sched): void {
    st.phase = 'off'; st.seg = null; st.queued = null;
    st.held = false; st.skip = false; st.lastBar = -1;
}

export function schedHold(st: Sched, on: boolean): BrainAction[] {
    if (st.phase !== 'song' || !st.seg || st.seg.kind === 'ramp') { st.held = false; return []; }
    st.held = on;
    /* Pressed with the next scene already in flight: launching the current one
     * again replaces the queued launch, so the song stays where it is. */
    if (on && st.queued && st.seg.kind === 'step') {
        st.queued = null;
        return [{ kind: 'launch', scene: st.seg.scene }];
    }
    return [];
}

export function schedSkip(st: Sched): void {
    /* A launch already in flight IS the skip (or the step ending on its own). */
    if (st.queued) return;
    if (st.phase === 'intro' || st.phase === 'song') st.skip = true;
}

function advance(st: Sched, b: BrainSet, bar: number, bpmX100: number): BrainAction[] {
    const seg = st.seg;
    if (st.phase === 'intro' || !seg) {
        /* Intro -> the first step of the first song. */
        st.queued = stepSeg(b, 0, 0, bar + 1);
        return [{ kind: 'launch', scene: st.queued.scene }];
    }
    const song = b.songs[seg.song];
    if (seg.kind === 'step' && seg.step + 1 < song.order.length) {
        st.queued = stepSeg(b, seg.song, seg.step + 1, bar + 1);
        return [{ kind: 'launch', scene: st.queued.scene }];
    }
    const nextSong = seg.song + 1 < b.songs.length ? seg.song + 1 : -1;
    const toNext = (): BrainAction[] => {
        st.queued = stepSeg(b, nextSong, 0, bar + 1);
        return [{ kind: 'launch', scene: st.queued.scene }];
    };
    if (seg.kind === 'ramp') {
        if (nextSong >= 0) return toNext();
        st.queued = { ...seg, kind: 'end', startBar: bar + 1 };
        return [];
    }
    /* The last step of the song. */
    if (song.end === 'next' && nextSong >= 0) return toNext();
    if (song.end === 'transition') {
        const target = nextSong >= 0 ? b.songs[nextSong].bpm * 100 : 0;
        const from = bpmX100 > 0 ? bpmX100 : song.bpm * 100;
        const scene = song.bridge >= 0 ? song.bridge : seg.scene;
        st.queued = { kind: 'ramp', song: seg.song, step: seg.step, scene, bars: song.transitionBars,
            startBar: bar + 1, from, to: target > 0 ? Math.round(target) : from };
        return song.bridge >= 0 ? [{ kind: 'launch', scene }] : [];
    }
    st.queued = { ...seg, kind: 'end', startBar: bar + 1 };
    return [];
}

/** A new bar began (`bar` = master tick / TICKS_PER_BAR). `bpmX100` is the
 *  engine's current tempo. Returns what to do now. */
export function schedBar(st: Sched, b: BrainSet, bar: number, bpmX100: number): BrainAction[] {
    if (st.phase === 'off' || st.phase === 'ended' || b.songs.length === 0) return [];
    const out: BrainAction[] = [];
    const passed = st.lastBar < 0 ? 0 : Math.max(0, bar - st.lastBar);
    st.lastBar = bar;

    /* The launch issued last bar lands now. */
    if (st.queued) {
        const q = st.queued;
        st.queued = null;
        if (q.kind === 'end') {
            st.phase = 'ended'; st.seg = null;
            return [{ kind: 'stop' }];
        }
        q.startBar = bar;
        st.seg = q;
        st.phase = 'song';
        if (q.kind === 'step' && q.step === 0) out.push(...bpmAction(b.songs[q.song].bpm));
        if (q.kind === 'ramp') st.held = false;
    } else if (st.held && st.seg) {
        st.seg.startBar += passed;          // the countdown stands still
    }

    const seg = st.seg;
    const want = st.skip;
    st.skip = false;
    if (want) {
        st.held = false;
        out.push(...advance(st, b, bar, bpmX100));
        return out;
    }
    if (!seg || st.held) return out;
    const remaining = seg.bars - (bar - seg.startBar);
    if (remaining <= 1) out.push(...advance(st, b, bar, bpmX100));
    return out;
}

/** Ramp tempo (BPM x100) at `tick`, or -1 when no ramp is running. */
export function schedRampBpm(st: Sched, tick: number): number {
    const seg = st.seg;
    if (st.phase !== 'song' || !seg || seg.kind !== 'ramp' || seg.to === seg.from) return -1;
    const p = (tick - seg.startBar * TICKS_PER_BAR) / (seg.bars * TICKS_PER_BAR);
    const c = p < 0 ? 0 : p > 1 ? 1 : p;
    return Math.round(seg.from + (seg.to - seg.from) * c);
}

export interface Readout {
    phase: Phase;
    song: BrainSong | null;
    step: number;        // 1-based, 0 = none
    total: number;
    remaining: number;   // bars, 0 = n/a
    held: boolean;
    queued: boolean;
    ramp: boolean;
}

export function schedReadout(st: Sched, b: BrainSet, bar: number): Readout {
    const seg = st.seg;
    const song = seg ? b.songs[seg.song] ?? null : b.songs[0] ?? null;
    return {
        phase: st.phase, song,
        step: seg ? seg.step + 1 : 0,
        total: song ? song.order.length : 0,
        remaining: seg ? Math.max(0, seg.bars - (bar - seg.startBar)) : 0,
        held: st.held, queued: !!st.queued, ramp: !!seg && seg.kind === 'ramp',
    };
}
