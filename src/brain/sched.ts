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
 * (hold) or while a launch is already in flight (skip).
 *
 * Jump (`schedJump`, a scene pad on Live) launches any scene at the next bar
 * WITHOUT touching the song's position: the step, its bar count and hold all
 * carry on, only `st.jump` remembers which scene is actually sounding. The next
 * step launched (when the time of the step in course runs out, or on Skip)
 * is the one after the step it interrupted, and clears the jump. */

import { type BrainSet, type BrainSong, SCENES, stepBarsOf } from './model.js';
import { endModeOf, introSceneOf, muteOf, rampBarsOf } from './sched-ext.js';

export const TICKS_PER_BAR = 384;   // mirror of seq-core: 96 PPQN x 16 steps / 4

/* `launch.song` is the song whose section starts (its cues are sent); absent
 * for intro, and for a hold that re-launches the scene already playing. */
export type BrainAction =
    | { kind: 'launch'; scene: number; song?: number; fill?: true; now?: true; mute?: number }
    | { kind: 'bpm'; x100: number }
    | { kind: 'stop' }
    /* The song is over and the next one lives in another Set (live-setlist.ts): open it. */
    | { kind: 'handoff' };

export type Phase = 'off' | 'intro' | 'song' | 'ended';

/** A stretch of the performance: one step of a song, or a transition ramp. */
interface Seg {
    kind: 'step' | 'ramp' | 'end' | 'hand';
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
    /** Setlist: the song armed to start when the current one ends; -1 = none. */
    armed: number;
    /** Scene launched by hand over the step in course (see `schedJump`); -1 = the step's own. */
    jump: number;
    /** Fill: the bar the fill scene plays on (it returns to the section after it); -1 = none. */
    fillBar: number;
    /** Setlist: BPM x100 of the next song when it is in ANOTHER Set (0 = unknown tempo), -1 = none. */
    foreign: number;
    /** `foreign` was picked by hand (it wins over an end mode of `stop`). */
    foreignArmed: boolean;
}

export function schedNew(): Sched {
    return { phase: 'off', seg: null, queued: null, held: false, skip: false, lastBar: -1, armed: -1, jump: -1, fillBar: -1, foreign: -1, foreignArmed: false };
}

const bpmAction = (bpm: number): BrainAction[] =>
    bpm > 0 ? [{ kind: 'bpm', x100: Math.round(bpm * 100) }] : [];

const mu = (b: BrainSet, song: number, step: number): { mute?: number } => {
    const m = muteOf(b.songs[song], step);
    return m === undefined ? {} : { mute: m };
};

function stepSeg(b: BrainSet, song: number, step: number, startBar: number): Seg {
    const s = b.songs[song];
    return { kind: 'step', song, step, scene: s.order[step], bars: stepBarsOf(s, step),
        startBar, from: 0, to: 0 };
}

/** Transport (re)started from the top: the intro loops, or the song begins. */
export function schedPlay(st: Sched, b: BrainSet): BrainAction[] {
    st.queued = null; st.held = false; st.skip = false; st.lastBar = -1; st.fillBar = -1; st.jump = -1;
    if (b.songs.length === 0) { st.phase = 'off'; st.seg = null; return []; }
    /* A song picked before Play starts the show; otherwise the intro, or song 1. */
    const first = st.armed >= 0 && st.armed < b.songs.length ? st.armed : 0;
    const intro = introSceneOf(b);
    if (intro >= 0 && st.armed < 0) {
        st.phase = 'intro';
        st.seg = null;
        const k = b.songs[0].stepIntro;
        return [{ kind: 'launch', scene: intro, ...(k !== undefined ? mu(b, 0, k) : {}) }];
    }
    st.phase = 'song';
    st.armed = -1;
    st.seg = stepSeg(b, first, 0, 0);
    return [{ kind: 'launch', scene: st.seg.scene, song: first, ...mu(b, first, 0) }, ...bpmAction(b.songs[first].bpm)];
}

/** A setlist hand-over swapped in on `bar`: step 1 of the song begins ON this
 *  bar (the engine launched `launched` with the swap; any other scene is a
 *  normal launch that lands on the next bar). */
export function schedEnter(st: Sched, b: BrainSet, bar: number, launched: number): BrainAction[] {
    schedArm(st);
    if (b.songs.length === 0) return [];
    st.phase = 'song'; st.armed = -1; st.lastBar = bar; st.jump = -1;
    st.seg = stepSeg(b, 0, 0, bar);
    const now = st.seg.scene === launched;
    if (!now) st.seg.startBar = bar + 1;
    return [{ kind: 'launch', scene: st.seg.scene, song: 0, ...mu(b, 0, 0), ...(now ? { now: true as const } : {}) }, ...bpmAction(b.songs[0].bpm)];
}

/** Brain switched on (or the transport stopped): wait for Play / Skip. */
export function schedArm(st: Sched): void {
    st.phase = 'intro'; st.seg = null; st.queued = null;
    st.held = false; st.skip = false; st.lastBar = -1; st.fillBar = -1; st.jump = -1;
}

export function schedOff(st: Sched): void {
    st.phase = 'off'; st.seg = null; st.queued = null;
    st.held = false; st.skip = false; st.lastBar = -1; st.armed = -1; st.fillBar = -1; st.jump = -1;
}

export function schedHold(st: Sched, on: boolean): BrainAction[] {
    if (st.phase !== 'song' || !st.seg || st.seg.kind === 'ramp') { st.held = false; return []; }
    st.held = on;
    /* Pressed with the next scene already in flight: launching the current one
     * again replaces the queued launch, so the song stays where it is. */
    if (on && st.queued && st.seg.kind === 'step') {
        st.queued = null;
        return [{ kind: 'launch', scene: st.jump >= 0 ? st.jump : st.seg.scene }];     // a recall: no cues
    }
    return [];
}

/** Setlist: pick `song`. Plain = armed, it starts when the current song ends
 *  (picking the armed one again disarms). `now` (Shift) = at the next bar: the
 *  engine quantises a launch to the bar line, so issuing it now lands there. */
export function schedPick(st: Sched, b: BrainSet, song: number, now: boolean): BrainAction[] {
    if (song < 0 || song >= b.songs.length) return [];
    if (!now || (st.phase !== 'song' && st.phase !== 'intro')) {
        st.armed = st.armed === song ? -1 : song;
        return [];
    }
    st.armed = song; st.held = false; st.skip = false; st.fillBar = -1; st.jump = -1;
    st.queued = stepSeg(b, song, 0, Math.max(st.lastBar, 0) + 1);
    return [{ kind: 'launch', scene: st.queued.scene, song, ...mu(b, song, 0) }];
}

/** Fill pad: play the song's fill scene for one bar (lands on the next bar line),
 *  then back to the section. Nothing without a fill, outside a step, during a
 *  ramp, or while a fill is already in flight. With the next step's launch
 *  already queued (the last bar), the fill takes that step's first bar. */
export function schedFill(st: Sched, b: BrainSet): BrainAction[] {
    const seg = st.seg;
    if (st.phase !== 'song' || !seg || seg.kind !== 'step' || st.fillBar >= 0) return [];
    if (st.queued && st.queued.kind !== 'step') return [];
    const song = b.songs[st.queued ? st.queued.song : seg.song];
    if (!song || song.fill < 0) return [];
    st.fillBar = st.lastBar + 1;
    return [{ kind: 'launch', scene: song.fill, fill: true }];
}

/** Scene pad on Live: play `scene` from the next bar, whatever the song says,
 *  and carry on with the song's own order afterwards (see the header). Nothing
 *  outside a step of a running song, while a launch (the next step's, or a
 *  fill) is in flight, or for the scene already sounding. The song's cues for
 *  that scene go out like any section start. */
export function schedJump(st: Sched, b: BrainSet, scene: number): BrainAction[] {
    const seg = st.seg;
    if (st.phase !== 'song' || !seg || seg.kind !== 'step' || st.queued || st.fillBar >= 0) return [];
    if (!b.songs[seg.song] || scene < 0 || scene >= SCENES || scene === (st.jump >= 0 ? st.jump : seg.scene)) return [];
    st.jump = scene;
    return [{ kind: 'launch', scene, song: seg.song }];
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
        const first = st.armed >= 0 && st.armed < b.songs.length ? st.armed : 0;
        st.queued = stepSeg(b, first, 0, bar + 1);
        return [{ kind: 'launch', scene: st.queued.scene, song: first, ...mu(b, first, 0) }];
    }
    const song = b.songs[seg.song];
    if (seg.kind === 'step' && seg.step + 1 < song.order.length) {
        st.queued = stepSeg(b, seg.song, seg.step + 1, bar + 1);
        return [{ kind: 'launch', scene: st.queued.scene, song: seg.song, ...mu(b, seg.song, seg.step + 1) }];
    }
    const armed = st.armed >= 0 && st.armed < b.songs.length ? st.armed : -1;
    const nextSong = armed >= 0 ? armed : seg.song + 1 < b.songs.length ? seg.song + 1 : -1;
    const toNext = (): BrainAction[] => {
        st.queued = stepSeg(b, nextSong, 0, bar + 1);
        return [{ kind: 'launch', scene: st.queued.scene, song: nextSong, ...mu(b, nextSong, 0) }];
    };
    /* The next song is in another Set: end of the song (or of its ramp) hands over. */
    const foGo = st.foreign >= 0 && st.armed < 0 && (st.foreignArmed || endModeOf(song) !== 'stop');
    const handoff = (): BrainAction[] => {
        st.queued = { ...seg, kind: 'hand', startBar: bar + 1 };
        return [{ kind: 'handoff' }];
    };
    if (seg.kind === 'ramp') {
        if (foGo) return handoff();
        if (nextSong >= 0) return toNext();
        st.queued = { ...seg, kind: 'end', startBar: bar + 1 };
        return [];
    }
    /* The last step of the song. */
    /* An armed song wins over the end mode — except a transition, which still
     * ramps (towards the armed song's tempo) before it enters. */
    if (armed >= 0 && endModeOf(song) !== 'transition') return toNext();
    if (foGo && endModeOf(song) !== 'transition') return handoff();
    if (endModeOf(song) === 'next' && nextSong >= 0) return toNext();
    if (endModeOf(song) === 'transition') {
        const target = foGo ? st.foreign : nextSong >= 0 ? b.songs[nextSong].bpm * 100 : 0;
        const from = bpmX100 > 0 ? bpmX100 : song.bpm * 100;
        const scene = song.bridge >= 0 ? song.bridge : seg.scene;
        st.queued = { kind: 'ramp', song: seg.song, step: seg.step, scene, bars: rampBarsOf(song),
            startBar: bar + 1, from, to: target > 0 ? Math.round(target) : from };
        return song.bridge >= 0 ? [{ kind: 'launch', scene, song: seg.song, ...mu(b, seg.song, seg.step) }] : [];
    }
    st.queued = { ...seg, kind: 'end', startBar: bar + 1 };
    return [];
}

/** A new bar began (`bar` = master tick / TICKS_PER_BAR). `bpmX100` is the
 *  engine's current tempo. Returns what to do now. */
export function schedBar(st: Sched, b: BrainSet, bar: number, bpmX100: number): BrainAction[] {
    const out = barCore(st, b, bar, bpmX100);
    if (st.fillBar < 0 || bar < st.fillBar) return out;
    /* The fill bar is playing: unless this bar already launches / stops, go
     * back to the section (a recall, no cues). The fill took one of the
     * section's bars, so the position and bar count are untouched. */
    st.fillBar = -1;
    if (st.phase === 'song' && st.seg && st.seg.kind === 'step' && !out.some((a) => a.kind !== 'bpm'))
        out.push({ kind: 'launch', scene: st.jump >= 0 ? st.jump : st.seg.scene, fill: true });
    return out;
}

function barCore(st: Sched, b: BrainSet, bar: number, bpmX100: number): BrainAction[] {
    if (st.phase === 'off' || st.phase === 'ended' || b.songs.length === 0) return [];
    const out: BrainAction[] = [];
    const passed = st.lastBar < 0 ? 0 : Math.max(0, bar - st.lastBar);
    st.lastBar = bar;

    /* The launch issued last bar lands now. */
    if (st.queued) {
        const q = st.queued;
        st.queued = null;
        if (q.kind === 'hand') { st.phase = 'ended'; st.seg = null; return []; }
        if (q.kind === 'end') {
            st.phase = 'ended'; st.seg = null;
            return [{ kind: 'stop' }];
        }
        q.startBar = bar;
        st.seg = q;
        st.jump = -1;
        st.phase = 'song';
        if (q.kind === 'step' && q.step === 0) {
            out.push(...bpmAction(b.songs[q.song].bpm));
            if (q.song === st.armed) st.armed = -1;     // the armed song has started
        }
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

/** The songs were edited under a running show: keep the state on what exists. A
 *  step past the new end is clamped to the last one; a missing song stops the
 *  show (it waits for Play / Skip again). */
export function schedFix(st: Sched, b: BrainSet): void {
    if (st.armed >= b.songs.length) st.armed = -1;
    for (const seg of [st.seg, st.queued]) {
        if (!seg) continue;
        const song = b.songs[seg.song];
        if (!song) { schedArm(st); return; }
        if (seg.step >= song.order.length) seg.step = song.order.length - 1;
    }
}

/** Songs `a` and `b` swapped places: follow them (armed, playing and queued segment). */
export function schedSwap(st: Sched, a: number, b: number): void {
    const m = (n: number): number => (n === a ? b : n === b ? a : n);
    if (st.armed >= 0) st.armed = m(st.armed);
    for (const seg of [st.seg, st.queued]) if (seg) seg.song = m(seg.song);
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
    songIdx: number;     // song playing (or first), -1 = none
    armed: number;
    scene: number;       // scene playing, -1 = none
    bars: number;        // length of the segment playing (0 = n/a)
    next: Next;          // what comes after it
    hasFill: boolean;    // the song has a fill scene
    filling: boolean;    // a fill is in flight / playing
    mute: number;        // muted-track mask of the section playing (0 = none)
    intro: boolean;      // the section playing is the INTRO one
    rampBars: number;    // the song ends with a tempo ramp of this many bars (0 = no ramp)
}

/** What follows the current segment: for the Live screen's preview. */
export type Next =
    | { kind: 'none' }
    | { kind: 'scene'; scene: number }
    | { kind: 'song'; song: number }
    | { kind: 'ramp'; song: number }      // transition (song = target, -1 = none)
    | { kind: 'setlist' }                 // the next song of the setlist, in another Set
    | { kind: 'end' };

function nextOf(st: Sched, b: BrainSet): Next {
    const seg = st.seg;
    if (!seg) return { kind: 'none' };
    const song = b.songs[seg.song];
    if (!song) return { kind: 'none' };
    const armed = st.armed >= 0 && st.armed < b.songs.length ? st.armed : -1;
    const nextSong = armed >= 0 ? armed : seg.song + 1 < b.songs.length ? seg.song + 1 : -1;
    const foGo = st.foreign >= 0 && st.armed < 0 && (st.foreignArmed || endModeOf(song) !== 'stop');
    if (seg.kind === 'ramp') return foGo ? { kind: 'setlist' } : nextSong >= 0 ? { kind: 'song', song: nextSong } : { kind: 'end' };
    if (seg.step + 1 < song.order.length) return { kind: 'scene', scene: song.order[seg.step + 1] };
    if (foGo && endModeOf(song) !== 'transition') return { kind: 'setlist' };
    if (armed >= 0 && endModeOf(song) !== 'transition') return { kind: 'song', song: armed };
    if (endModeOf(song) === 'transition') return { kind: 'ramp', song: foGo ? -1 : nextSong };
    if (endModeOf(song) === 'next' && nextSong >= 0) return { kind: 'song', song: nextSong };
    return { kind: 'end' };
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
        songIdx: song ? (seg ? seg.song : 0) : -1, armed: st.armed, scene: seg ? (st.jump >= 0 && seg.kind === 'step' ? st.jump : seg.scene) : -1,
        bars: seg ? seg.bars : 0, next: nextOf(st, b),
        hasFill: !!song && song.fill >= 0, filling: st.fillBar >= 0,
        mute: seg && song ? song.stepMute?.[seg.step] ?? 0 : 0,
        intro: !!seg && !!song && seg.kind === 'step' && song.stepIntro === seg.step,
        rampBars: song && endModeOf(song) === 'transition' ? rampBarsOf(song) : 0,
    };
}
