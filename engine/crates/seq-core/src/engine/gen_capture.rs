//! Capture for notes a MIDI FX GENERATES (a rhythm generator, an arp on its own
//! clock). They never pass through `live_note_on`, so without this Capture says
//! "Nothing to capture" while a beat is playing.
//!
//! Kept apart from the pad buffer (`capture.rs`) on purpose. A generator never
//! pauses, and that buffer is built around a player who does: its loop-wrap rule
//! would drop the take once per pass, and — the ring being shared by every
//! track — would throw away what you are playing on another one. Input from the
//! pads always wins; only when there is none does Capture take the generator's.
//!
//! What it keeps is WHOLE transport bars, the last 4 at most (1, 2 or 4), laid
//! out at the phrase position they were heard at. No tempo is estimated: a
//! generator is on the grid already.

use super::Engine;
use crate::track::NUM_TRACKS;
use crate::{STEPS_PER_BAR, TICKS_PER_BAR};
use std::collections::VecDeque;

/// Shared by every track. A dense generator emits ~140 events a bar.
const GEN_MAX_EVENTS: usize = 4096;
const GEN_MAX_BARS: u32 = 4;
/// A module reads the position published at the start of a block, so its note is
/// stamped a tick or two late. Landing within this of a 1/32-triplet line means
/// it was ON it.
const SNAP_GRID: u32 = 4;
const SNAP_TICKS: u32 = 1;

#[derive(Clone, Copy)]
struct GenEvent {
    tick: u32,
    clip_tick: u32,
    track: u8,
    on: bool,
    pitch: u8,
    vel: u8,
}

/// A generator's take was just written: the caller tells the module, which must
/// fall silent or every note sounds twice (clip + generator).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct GenCaptured {
    pub track: usize,
    /// True: the clip launches on the next bar, so go quiet there. False: now.
    pub at_next_bar: bool,
}

pub(super) struct GenCapture {
    ev: VecDeque<GenEvent>,
    /// Nothing before this tick is offered again (set by a commit).
    from: [u32; NUM_TRACKS],
    last_on: [Option<u32>; NUM_TRACKS],
    /// Notes in the take Capture would write; refreshed once per bar, because
    /// the status line carries it every block.
    count: [usize; NUM_TRACKS],
    count_bar: [u32; NUM_TRACKS],
    /// Transport position when it last stopped: a take survives Stop.
    stopped_at: u32,
    done: Option<GenCaptured>,
}

impl GenCapture {
    pub(super) fn new() -> Self {
        GenCapture {
            ev: VecDeque::with_capacity(GEN_MAX_EVENTS),
            from: [0; NUM_TRACKS],
            last_on: [None; NUM_TRACKS],
            count: [0; NUM_TRACKS],
            count_bar: [0; NUM_TRACKS],
            stopped_at: 0,
            done: None,
        }
    }

    /// The transport restarted: ticks begin again at 0.
    pub(super) fn restart(&mut self) {
        self.ev.clear();
        self.from = [0; NUM_TRACKS];
        self.last_on = [None; NUM_TRACKS];
        self.count = [0; NUM_TRACKS];
        self.count_bar = [0; NUM_TRACKS];
    }

    pub(super) fn stopped(&mut self, tick: u32) {
        self.stopped_at = tick;
    }

    /// `(first bar, bars)` of the take available at transport bar `now_bar`.
    fn take(&self, track: usize, now_bar: u32, max_bars: u32) -> Option<(u32, u32)> {
        let last = self.last_on[track]? / TICKS_PER_BAR;
        let head = self.ev.iter().find(|e| e.track == track as u8 && e.on)?.tick / TICKS_PER_BAR;
        // The oldest bar held may have lost its start (the ring rolled, or the
        // module was loaded mid-bar). Bar 0 begins with the transport.
        let whole = if head == 0 { 0 } else { head + 1 };
        let first = whole.max(self.from[track].div_ceil(TICKS_PER_BAR));
        let end = now_bar.min(last + 1);
        let have = end.saturating_sub(first).min(max_bars).min(GEN_MAX_BARS);
        let n = match have {
            0 => return None,
            1 => 1,
            2 | 3 => 2,
            _ => 4,
        };
        Some((end - n, n))
    }

    fn recount(&mut self, track: usize, now_bar: u32) {
        self.count_bar[track] = now_bar;
        self.count[track] = self.take(track, now_bar, GEN_MAX_BARS).map_or(0, |(b, n)| {
            let (lo, hi) = (b * TICKS_PER_BAR, (b + n) * TICKS_PER_BAR);
            self.ev
                .iter()
                .filter(|e| e.track == track as u8 && e.on && (lo..hi).contains(&e.tick))
                .count()
        });
    }
}

fn snap(tick: u32) -> u32 {
    let r = tick % SNAP_GRID;
    if r <= SNAP_TICKS { tick - r } else { tick }
}

impl Engine {
    /// A note a MIDI FX on `track` generated during the block just rendered.
    pub fn generated_note(&mut self, track: usize, pitch: u8, vel: u8, on: bool) {
        // A note-off that arrives as the transport stops closes nothing we need:
        // an open note is closed at the end of the take.
        if track >= NUM_TRACKS || !self.playing || self.count_in_left > 0 {
            return;
        }
        // Tick 0 is SERVICED as the counter reaches 1 (see `beat_position`).
        let raw = (self.master_tick as u32).saturating_sub(1);
        let tick = snap(raw);
        let clip_tick = self.tracks[track].pos_tick.saturating_sub(self.master_tick as u32 - tick.min(self.master_tick as u32));
        let g = &mut self.gen;
        let bar = tick / TICKS_PER_BAR;
        if g.count_bar[track] != bar {
            g.recount(track, bar);
        }
        if g.ev.len() == GEN_MAX_EVENTS {
            g.ev.pop_front();
        }
        g.ev.push_back(GenEvent { tick, clip_tick, track: track as u8, on, pitch, vel });
        if on {
            g.last_on[track] = Some(tick);
        }
    }

    fn gen_now(&self) -> u32 {
        if self.playing { self.master_tick as u32 } else { self.gen.stopped_at }
    }

    /// Generated notes Capture would keep, 0 once the generator has been silent
    /// for two bars.
    pub(super) fn gen_pending(&self, track: usize) -> usize {
        match self.gen.last_on.get(track) {
            Some(Some(t)) if self.gen_now().saturating_sub(*t) <= 2 * TICKS_PER_BAR => self.gen.count[track],
            _ => 0,
        }
    }

    /// Write the generator's last whole bars into the active clip of `track`.
    /// An empty clip is sized to them; one with notes keeps its length and gets
    /// an overdub, like a pad capture.
    pub(super) fn gen_commit(&mut self, track: usize) -> bool {
        if self.gen_pending(track) == 0 {
            return false;
        }
        let a = self.tracks[track].active_clip;
        self.tracks[track].active_mut().ensure_exists();
        let (fresh, span, loop_start, snum, sden) = {
            let c = self.tracks[track].active();
            (c.notes.is_empty(), c.length_ticks().max(1), c.loop_start_ticks(), c.scale_num, c.scale_den)
        };
        let now_bar = snap(self.gen_now().saturating_sub(1)) / TICKS_PER_BAR;
        let max_bars = if fresh { GEN_MAX_BARS } else { span.div_ceil(TICKS_PER_BAR) };
        let Some((first, bars)) = self.gen.take(track, now_bar, max_bars) else { return false };
        let (lo, hi) = (first * TICKS_PER_BAR, (first + bars) * TICKS_PER_BAR);
        // Only the clip under the playhead has a position the notes were heard at.
        let heard = self.tracks[track].playing_slot == Some(a);
        let transpose = self.active_clip_transpose(track);
        let evs: Vec<GenEvent> = self.gen.ev.iter().filter(|e| e.track == track as u8 && e.tick >= lo).copied().collect();
        let mut wrote = false;
        for (i, ev) in evs.iter().enumerate() {
            if !ev.on || ev.tick >= hi {
                continue;
            }
            let end = evs[i + 1..].iter().find(|o| o.pitch == ev.pitch).map_or(hi, |o| o.tick);
            let gate = end.saturating_sub(ev.tick).max(1);
            let tick = if fresh {
                // Bar k of the clip is bar k of the phrase, so a fill the
                // generator plays every fourth bar still closes the loop.
                loop_start + (ev.tick / TICKS_PER_BAR % bars) * TICKS_PER_BAR + ev.tick % TICKS_PER_BAR
            } else if heard {
                ev.clip_tick % span
            } else {
                loop_start + ev.tick % span
            };
            let stored = (ev.pitch as i32 - transpose).clamp(0, 127) as u8;
            let clip = self.tracks[track].active();
            if clip.notes.iter().any(|n| n.pitch == stored && n.tick.abs_diff(tick) <= SNAP_GRID) {
                continue; // already there: an earlier capture of the same groove
            }
            let step = self.anchor_step(tick, snum, sden);
            self.tracks[track].active_mut().add_note_raw(step, tick, gate, stored, ev.vel);
            wrote = true;
        }
        self.gen.from[track] = self.gen_now();
        self.gen.count[track] = 0;
        if !wrote {
            return false;
        }
        if fresh {
            self.tracks[track].clips[a].length_steps = (bars * STEPS_PER_BAR) as u16;
        }
        if self.playing {
            if fresh {
                // Launched on the bar, like any first take.
                self.tracks[track].queued_slot = Some(a);
                self.tracks[track].pending_stop = false;
            } else {
                self.ensure_selected_playing(track);
            }
        }
        self.gen.done = Some(GenCaptured { track, at_next_bar: self.playing && fresh });
        self.capture_gen = self.capture_gen.wrapping_add(1);
        self.dirty = true;
        true
    }

    /// One-shot: the generator whose take was just written, if any.
    pub fn take_gen_captured(&mut self) -> Option<GenCaptured> {
        self.gen.done.take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BAR: u64 = TICKS_PER_BAR as u64;

    /// Run block by block with a four-on-the-floor generator on track 0 that
    /// plays a crash on each phrase's first bar — reading the published
    /// position and emitting after the block, as a real module does.
    fn run(e: &mut Engine, ticks: u64, state: &mut i64) {
        let mut out = Vec::new();
        let until = e.master_tick + ticks;
        while e.master_tick < until {
            e.advance_block(128, &mut out);
            let Some(beat) = e.beat_position() else { continue };
            let sixteenth = (beat * 4.0 + 1e-6).floor() as i64;
            while *state < sixteenth {
                *state += 1;
                match *state % 4 {
                    0 => {
                        e.generated_note(0, 36, 110, true);
                        if *state % 64 == 0 {
                            e.generated_note(0, 49, 90, true);
                        }
                    }
                    1 => {
                        e.generated_note(0, 36, 0, false);
                        e.generated_note(0, 49, 0, false);
                    }
                    _ => {}
                }
            }
        }
    }

    fn started() -> (Engine, i64) {
        let mut e = Engine::new(44100, 12000);
        e.play();
        (e, -1)
    }

    fn kicks(e: &Engine) -> Vec<u32> {
        let mut v: Vec<u32> = e.tracks[0].active().notes.iter().filter(|n| n.pitch == 36).map(|n| n.tick).collect();
        v.sort_unstable();
        v
    }

    #[test]
    fn a_generated_beat_lands_on_the_grid_as_whole_bars() {
        let (mut e, mut s) = started();
        run(&mut e, BAR + BAR / 2, &mut s);
        assert!(e.capture_pending(0) > 0);
        assert!(e.capture_commit(0));
        assert_eq!(kicks(&e), vec![0, 96, 192, 288], "one whole bar, on the beat");
        assert_eq!(e.tracks[0].active().length_steps, 16);
        assert_eq!(e.take_gen_captured(), Some(GenCaptured { track: 0, at_next_bar: true }));
        assert_eq!(e.take_gen_captured(), None, "told once");
    }

    #[test]
    fn a_long_run_keeps_the_last_four_bars_in_phrase_order() {
        let (mut e, mut s) = started();
        run(&mut e, 6 * BAR + BAR / 2, &mut s);
        assert!(e.capture_commit(0));
        assert_eq!(e.tracks[0].active().length_steps, 64);
        assert_eq!(kicks(&e).len(), 16);
        let crash: Vec<u32> = e.tracks[0].active().notes.iter().filter(|n| n.pitch == 49).map(|n| n.tick).collect();
        assert_eq!(crash, vec![0], "the phrase still opens on its crash");
    }

    #[test]
    fn nothing_is_offered_before_a_whole_bar_has_played() {
        let (mut e, mut s) = started();
        run(&mut e, BAR / 2, &mut s);
        assert_eq!(e.capture_pending(0), 0);
        assert!(!e.capture_commit(0));
        assert!(e.tracks[0].active().notes.is_empty());
    }

    #[test]
    fn a_generator_never_disturbs_what_the_pads_buffered() {
        // The pad ring clears itself when a position is played over again, for
        // every track at once; a generator plays over every position each pass.
        let (mut e, mut s) = started();
        e.live_note_on(1, 60, 100);
        e.live_note_off(1, 60);
        run(&mut e, 3 * BAR, &mut s);
        assert_eq!(e.capture_pending(1), 1);
        assert!(e.capture_commit(1));
        assert_eq!(e.tracks[1].active().notes.len(), 1);
        assert!(e.tracks[0].active().notes.is_empty());
    }

    #[test]
    fn pads_win_and_a_second_press_takes_the_generator() {
        let (mut e, mut s) = started();
        run(&mut e, 2 * BAR, &mut s);
        e.live_note_on(0, 60, 100);
        e.live_note_off(0, 60);
        assert!(e.capture_commit(0));
        assert_eq!(e.take_gen_captured(), None);
        assert!(kicks(&e).is_empty());
        assert!(e.capture_commit(0));
        assert!(!kicks(&e).is_empty());
    }

    #[test]
    fn the_take_survives_stop_and_not_a_restart() {
        let (mut e, mut s) = started();
        run(&mut e, 2 * BAR + 10, &mut s);
        e.stop(&mut Vec::new());
        assert!(e.capture_pending(0) > 0);
        let mut again = e;
        assert!(again.capture_commit(0));
        assert_eq!(kicks(&again).len(), 8);
        assert_eq!(again.take_gen_captured(), Some(GenCaptured { track: 0, at_next_bar: false }));
        let (mut e, mut s) = started();
        run(&mut e, 2 * BAR + 10, &mut s);
        e.stop(&mut Vec::new());
        e.play();
        assert_eq!(e.capture_pending(0), 0);
    }

    #[test]
    fn capturing_the_same_groove_again_does_not_double_it() {
        let (mut e, mut s) = started();
        run(&mut e, BAR + 10, &mut s);
        assert!(e.capture_commit(0));
        let n = e.tracks[0].active().notes.len();
        run(&mut e, 3 * BAR, &mut s);
        e.capture_commit(0);
        assert!(e.tracks[0].active().notes.len() <= n + 1, "at most the crash");
        assert_eq!(e.tracks[0].active().length_steps, 16, "an overdub keeps the length");
    }

    #[test]
    fn a_generator_gone_quiet_stops_being_offered() {
        let (mut e, mut s) = started();
        run(&mut e, 2 * BAR, &mut s);
        s = i64::MAX;
        run(&mut e, 3 * BAR, &mut s);
        assert_eq!(e.capture_pending(0), 0);
    }
}
