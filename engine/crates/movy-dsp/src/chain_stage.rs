//! The handoff state machine between "being built off-thread" and "sounding".
//!
//! One `Stage` exists, so at most ONE Set is ever preloaded (the memory bound).
//! It is pure bookkeeping, generic over what a built chain is, so every rule is
//! testable without a chain host:
//!
//! * `Preload` — instances arrive and WAIT (`ready`) for a `set open` of that uuid.
//! * `Commit`  — instances are swapped in the moment they arrive (a plain open,
//!   or a preload that was promoted before it finished).
//! * Every job carries the epoch it was issued under. A result of an older
//!   epoch is `Stale`: the caller hands it back to the worker to tear down.
//!   That is how cancel/replace works without ever touching a job in flight.

use crate::chain_loader::Target;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Preload,
    Commit,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Arrival<T> {
    Stale(T),
    Staged,
    Swap(T),
}

pub struct Stage<T> {
    epoch: u32,
    uuid: String,
    mode: Mode,
    active: bool,
    want: Vec<Target>,
    ready: Vec<(Target, T)>,
}

impl<T> Stage<T> {
    pub fn new() -> Self {
        Self { epoch: 0, uuid: String::new(), mode: Mode::Commit, active: false,
               want: Vec::new(), ready: Vec::new() }
    }

    pub fn epoch(&self) -> u32 {
        self.epoch
    }

    /// Start a new round, replacing whatever was there. Returns the new epoch
    /// and the staged results the old round no longer owns.
    pub fn begin(&mut self, mode: Mode, uuid: &str, targets: Vec<Target>) -> (u32, Vec<T>) {
        let dropped = self.ready.drain(..).map(|(_, t)| t).collect();
        self.epoch = self.epoch.wrapping_add(1);
        self.uuid = uuid.to_string();
        self.mode = mode;
        self.active = true;
        self.want = targets;
        (self.epoch, dropped)
    }

    /// Forget the round (cancel). Same epoch bump, so late results go stale.
    pub fn cancel(&mut self) -> Vec<T> {
        let dropped = self.ready.drain(..).map(|(_, t)| t).collect();
        self.epoch = self.epoch.wrapping_add(1);
        self.active = false;
        self.want.clear();
        dropped
    }

    pub fn arrive(&mut self, epoch: u32, target: Target, item: T) -> Arrival<T> {
        if !self.active || epoch != self.epoch {
            return Arrival::Stale(item);
        }
        let Some(i) = self.want.iter().position(|w| *w == target) else {
            return Arrival::Stale(item);
        };
        self.want.swap_remove(i);
        match self.mode {
            Mode::Commit => Arrival::Swap(item),
            Mode::Preload => {
                self.ready.push((target, item));
                Arrival::Staged
            }
        }
    }

    /// A `set open <uuid>` for the staged Set: the round becomes a commit.
    /// `Some(ready)` are the instances to swap in right now; the rest swap as
    /// they arrive. `None` when this Set is not the one staged.
    pub fn promote(&mut self, uuid: &str) -> Option<Vec<(Target, T)>> {
        if !self.active || self.mode != Mode::Preload || self.uuid != uuid {
            return None;
        }
        self.mode = Mode::Commit;
        Some(self.ready.drain(..).collect())
    }

    /// Whether `target` is already built, or being built, this round.
    pub fn covers(&self, target: &Target) -> bool {
        self.want.contains(target) || self.ready.iter().any(|(t, _)| t == target)
    }

    pub fn add_want(&mut self, target: Target) {
        self.want.push(target);
    }

    /// A submit the worker refused: the build is not owed after all.
    pub fn drop_want(&mut self, target: &Target) {
        self.want.retain(|w| w != target);
    }

    pub fn is_preload(&self) -> bool {
        self.active && self.mode == Mode::Preload
    }

    /// Builds still owed to a COMMITTED round: what the UI sees as pending.
    pub fn pending(&self) -> usize {
        if self.active && self.mode == Mode::Commit { self.want.len() } else { 0 }
    }

    /// Whether this Set is staged and complete (`Preload`, nothing owed).
    pub fn ready_for(&self, uuid: &str) -> bool {
        self.active && self.mode == Mode::Preload && self.uuid == uuid && self.want.is_empty()
    }

    /// `<uuid>:<0|1>`, or `-` when nothing is staged.
    pub fn status(&self) -> String {
        if self.active && self.mode == Mode::Preload {
            format!("{}:{}", self.uuid, u8::from(self.want.is_empty()))
        } else {
            "-".to_string()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(n: usize) -> Target { Target::Track(n) }

    #[test]
    fn a_preloaded_chain_waits_and_a_commit_releases_it() {
        let mut s: Stage<&str> = Stage::new();
        let (e, _) = s.begin(Mode::Preload, "B", vec![t(0), t(1)]);
        assert_eq!(s.status(), "B:0");
        assert_eq!(s.arrive(e, t(0), "c0"), Arrival::Staged);
        assert_eq!(s.pending(), 0, "a preload is background: nothing is pending");
        assert_eq!(s.arrive(e, t(1), "c1"), Arrival::Staged);
        assert_eq!(s.status(), "B:1");
        assert!(s.ready_for("B") && !s.ready_for("C"));
        let mut r = s.promote("B").expect("same Set");
        r.sort_by_key(|(t, _)| format!("{t:?}"));
        assert_eq!(r.len(), 2);
        assert_eq!(s.status(), "-", "committed: no longer a preload");
    }

    #[test]
    fn a_commit_before_the_preload_finished_swaps_on_arrival() {
        let mut s: Stage<&str> = Stage::new();
        let (e, _) = s.begin(Mode::Preload, "B", vec![t(0), t(1)]);
        assert_eq!(s.arrive(e, t(0), "c0"), Arrival::Staged);
        assert_eq!(s.promote("B").unwrap().len(), 1);
        assert_eq!(s.pending(), 1, "one build still owed, the UI sees it");
        assert_eq!(s.arrive(e, t(1), "c1"), Arrival::Swap("c1"));
        assert_eq!(s.pending(), 0);
    }

    #[test]
    fn another_set_cancels_and_late_results_go_stale() {
        let mut s: Stage<&str> = Stage::new();
        let (e1, _) = s.begin(Mode::Preload, "B", vec![t(0), t(1)]);
        assert_eq!(s.arrive(e1, t(0), "old"), Arrival::Staged);
        let (e2, dropped) = s.begin(Mode::Preload, "C", vec![t(0)]);
        assert_eq!(dropped, vec!["old"], "the staged chain goes back for teardown");
        assert_eq!(s.arrive(e1, t(1), "late"), Arrival::Stale("late"));
        assert_eq!(s.arrive(e2, t(0), "new"), Arrival::Staged);
        assert_eq!(s.status(), "C:1");
        assert!(s.promote("B").is_none(), "B is gone");
    }

    #[test]
    fn a_plain_open_replaces_a_preload_of_another_set() {
        let mut s: Stage<&str> = Stage::new();
        s.begin(Mode::Preload, "B", vec![t(0)]);
        let (e, _) = s.begin(Mode::Commit, "C", vec![t(2)]);
        assert_eq!(s.status(), "-");
        assert_eq!(s.pending(), 1);
        assert_eq!(s.arrive(e, t(2), "x"), Arrival::Swap("x"));
    }

    #[test]
    fn an_unwanted_or_duplicate_result_is_stale_and_cancel_clears() {
        let mut s: Stage<&str> = Stage::new();
        let (e, _) = s.begin(Mode::Commit, "B", vec![t(0)]);
        assert_eq!(s.arrive(e, t(5), "x"), Arrival::Stale("x"));
        assert_eq!(s.arrive(e, t(0), "a"), Arrival::Swap("a"));
        assert_eq!(s.arrive(e, t(0), "dup"), Arrival::Stale("dup"));
        s.begin(Mode::Preload, "B", vec![t(1)]);
        s.arrive(s.epoch(), t(1), "k");
        assert_eq!(s.cancel(), vec!["k"]);
        assert_eq!(s.status(), "-");
    }

    #[test]
    fn an_empty_preload_is_ready_at_once_and_covers_tracks_what_it_builds() {
        let mut s: Stage<&str> = Stage::new();
        s.begin(Mode::Preload, "B", vec![]);
        assert_eq!(s.status(), "B:1");
        s.add_want(t(3));
        assert!(s.covers(&t(3)) && !s.covers(&t(4)));
    }
}
