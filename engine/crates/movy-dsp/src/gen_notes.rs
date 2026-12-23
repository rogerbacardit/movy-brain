//! Notes a module reports as GENERATED, on their way to Capture.
//!
//! A MIDI FX that plays on its own clock hands its notes to the synth inside
//! the chain host, where movy never sees them. It can report each one with
//! `midi_send_internal({CIN 0x09 | 0x08, status, note, velocity})` — cable 0,
//! which this host has no other use for (movy-host refuses it: there are no
//! schwung slots to deliver to). The report makes no sound; it is only what
//! Capture may keep (`seq_core::engine::gen_capture`).
//!
//! `midi_send_external`, the USB path to a computer, never comes through here.
//!
//! One queue per chain and one producer per queue, exactly as `midi_out`: the
//! chain is known from the render scope, or from `TickScope` for a sleeping
//! chain, whose MIDI FX ticks on the audio thread outside any render.

use crate::chain_slots::MOVY_CHAINS;
use std::cell::{Cell, UnsafeCell};
use std::sync::atomic::{AtomicUsize, Ordering};

/// Per block. A 16-voice hit is 32 messages, offs included.
const CAP: usize = 64;

thread_local! {
    static TICKING: Cell<usize> = const { Cell::new(usize::MAX) };
}

/// Marks `chain`'s timers as running on this thread.
pub struct TickScope;

impl TickScope {
    pub fn enter(chain: usize) -> Self {
        TICKING.with(|c| c.set(chain));
        TickScope
    }
}

impl Drop for TickScope {
    fn drop(&mut self) {
        TICKING.with(|c| c.set(usize::MAX));
    }
}

pub struct GenNotes {
    q: [UnsafeCell<[[u8; 3]; CAP]>; MOVY_CHAINS],
    n: [AtomicUsize; MOVY_CHAINS],
}

// Safe by the per-chain ownership `midi_out::MidiOut` documents.
unsafe impl Sync for GenNotes {}

pub static NOTES: GenNotes = GenNotes::new();

impl GenNotes {
    const fn new() -> Self {
        GenNotes {
            q: [const { UnsafeCell::new([[0; 3]; CAP]) }; MOVY_CHAINS],
            n: [const { AtomicUsize::new(0) }; MOVY_CHAINS],
        }
    }

    /// Take `msg` if it is a note reported by a chain running on this thread.
    /// False: not ours, the caller carries on as it always did.
    pub fn offer(&self, msg: &[u8]) -> bool {
        let &[cin @ (0x08 | 0x09), status, note, vel] = msg else { return false };
        if status >> 4 != cin || note > 127 {
            return false;
        }
        let chain = match TICKING.with(|c| c.get()) {
            usize::MAX => crate::midi_out::current_chain(),
            c => c,
        };
        if chain >= MOVY_CHAINS {
            return false;
        }
        let n = self.n[chain].load(Ordering::Relaxed);
        if n < CAP {
            // Safe: this thread owns `chain` while it renders or ticks.
            unsafe { (*self.q[chain].get())[n] = [status, note, vel.min(127)] };
            self.n[chain].store(n + 1, Ordering::Relaxed);
        }
        true
    }

    /// Everything reported this block, as (chain, note, velocity, on). Audio
    /// thread, after the join.
    pub fn drain(&self, mut f: impl FnMut(usize, u8, u8, bool)) {
        for chain in 0..MOVY_CHAINS {
            let n = self.n[chain].swap(0, Ordering::Relaxed).min(CAP);
            for i in 0..n {
                // Safe: every producer is joined.
                let [status, note, vel] = unsafe { (*self.q[chain].get())[i] };
                f(chain, note, vel, status >> 4 == 9 && vel > 0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::midi_out::Scope;

    fn drained(q: &GenNotes) -> Vec<(usize, u8, u8, bool)> {
        let mut v = Vec::new();
        q.drain(|c, n, vel, on| v.push((c, n, vel, on)));
        v
    }

    #[test]
    fn a_report_carries_the_chain_it_came_from_rendering_or_ticking() {
        let q = GenNotes::new();
        {
            let _s = Scope::enter(3);
            assert!(q.offer(&[0x09, 0x99, 36, 110]));
            assert!(q.offer(&[0x08, 0x89, 36, 0]));
        }
        {
            let _t = TickScope::enter(1);
            assert!(q.offer(&[0x09, 0x99, 38, 90]));
        }
        assert_eq!(drained(&q), vec![(1, 38, 90, true), (3, 36, 110, true), (3, 36, 0, false)]);
        assert!(drained(&q).is_empty());
    }

    #[test]
    fn anything_else_keeps_its_old_path() {
        let q = GenNotes::new();
        assert!(!q.offer(&[0x09, 0x99, 36, 110]), "outside a chain");
        let _s = Scope::enter(0);
        assert!(!q.offer(&[0x29, 0x99, 36, 110]), "a USB cable packet");
        assert!(!q.offer(&[0x0B, 0xB0, 7, 100]), "a CC");
        assert!(!q.offer(&[0x90, 36, 100]), "raw MIDI");
        assert!(drained(&q).is_empty());
    }

    #[test]
    fn a_send_bus_is_not_a_track() {
        let q = GenNotes::new();
        let _s = Scope::enter(MOVY_CHAINS);
        assert!(!q.offer(&[0x09, 0x99, 36, 110]));
    }
}
