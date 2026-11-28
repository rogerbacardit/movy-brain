//! Applying a Set's chains without blocking the audio thread.
//!
//! Child of `chain_slots` (it works on that struct's private state). The audio
//! thread does three cheap things here: PLAN (a pure diff), SUBMIT (push specs
//! to the loader), and SWAP (install a finished instance, hand the old one back
//! for teardown). The old chain keeps sounding until its replacement is ready.

use super::*;
use crate::chain_loader::{CompSpec, Spec, Target};
use crate::chain_plan::{baseline_states, plan, wanted_of, Item};
use crate::chain_stage::{Arrival, Mode};

fn lfo_writes(items: &[Item], slot: usize) -> Vec<(String, String)> {
    items.iter().filter(|i| i.slot == slot).flat_map(|i| crate::chain_state::lfo_pairs(&i.lfo)).collect()
}

impl ChainSlots {
    pub fn can_load_async(&self) -> bool {
        self.loader.is_some()
    }

    /// A committed Set still has builds outstanding: not safe to save.
    pub fn restoring(&self) -> bool {
        self.stage.pending() > 0
    }

    /// `<uuid>:<ready 0/1>` of the preloaded Set, or `-`.
    pub fn preload_status(&self) -> String {
        self.stage.status()
    }

    pub fn preload_ready_for(&self, uuid: &str) -> bool {
        self.stage.ready_for(uuid)
    }

    fn retire(&mut self, old: Option<ChainInstance>) {
        let Some(inst) = old else { return };
        match &self.loader {
            Some(l) => {
                if let Err(back) = l.retire(inst) {
                    self.stash.push(back);
                }
            }
            None => drop(inst),
        }
    }

    fn submit(&mut self, epoch: u32, t: Target, comps: Vec<CompSpec>, writes: Vec<(String, String)>) {
        let ok = self.loader.as_ref().is_some_and(|l| l.submit(Spec { epoch, target: t, comps, writes }));
        if ok {
            self.stage.add_want(t);
        } else {
            host::log(&format!("chain loader full: {:?} not built", t));
        }
    }

    /// Per audio block: retry the stash, then swap in whatever finished.
    pub fn poll_loader(&mut self) {
        if let Some(l) = &self.loader {
            while let Some(i) = self.stash.pop() {
                if let Err(back) = l.retire(i) {
                    self.stash.push(back);
                    break;
                }
            }
        }
        while let Some(b) = self.loader.as_ref().and_then(|l| l.take()) {
            let (epoch, target) = (b.epoch, b.target);
            match self.stage.arrive(epoch, target, b) {
                Arrival::Swap(b) => self.install(b),
                Arrival::Stale(b) => self.retire(b.inst),
                Arrival::Staged => {}
            }
        }
    }

    fn install(&mut self, b: Built) {
        let Built { target, inst, mods, continuous, ms, .. } = b;
        let Some(inst) = inst else {
            host::log(&format!("{:?}: build failed, keeping the previous chain", target));
            return;
        };
        match target {
            Target::Track(s) => {
                let old = self.slots[s].replace(inst);
                self.retire(old);
                for (c, m) in &mods {
                    self.pin.on_load(s, c, m);
                    host::log(&format!("chain {}: {} = {}", s, c, m));
                }
                self.idle.wake(s);
            }
            Target::Bus(n) => {
                let old = self.send_slots[n].replace(inst);
                self.retire(old);
                for (c, m) in &mods {
                    self.pin.on_load(send_index(n), c, m);
                }
                self.sends.discard(n);
                self.sends.ui_clear(n);
                self.send_loaded[n] = !mods.is_empty();
                self.sends.set_continuous(n, continuous);
                host::log(&format!("send {}: {}", n, mods.first().map_or("", |m| m.1.as_str())));
            }
            Target::Master => {
                let old = self.master.inst.replace(inst);
                self.retire(old);
                for pos in 0..MASTER_FX {
                    let m = mods.iter().find(|(c, _)| fx_position(c) == Some(pos)).map_or("", |(_, m)| m.as_str());
                    self.master.note_loaded(pos, m);
                }
                self.master.flush_held();
                host::log(&format!("master: {} component(s)", mods.len()));
            }
        }
        self.generation = self.generation.wrapping_add(1);
        if ms >= 20 {
            host::log(&format!("{:?}: built off the audio thread in {} ms", target, ms));
        }
    }

    fn detach(&mut self, t: Target) {
        let old = match t {
            Target::Track(s) => {
                self.idle.forget(s);
                self.audible[s] = false;
                self.slots[s].take()
            }
            Target::Bus(n) => {
                self.send_loaded[n] = false;
                self.sends.discard(n);
                self.sends.ui_clear(n);
                self.send_slots[n].take()
            }
            Target::Master => {
                for pos in 0..MASTER_FX {
                    self.master.note_loaded(pos, "");
                }
                self.master.inst.take()
            }
        };
        self.retire(old);
        self.generation = self.generation.wrapping_add(1);
    }

    /// Whole-set replace, like `set_chain_set`, but built off-thread. `uuid`
    /// names the Set so a finished preload of it is swapped in at once.
    pub fn apply_set(&mut self, uuid: &str, items: &[Item], baseline: Option<&str>) {
        let mi = master_index();
        self.master.set_imported(items.iter().any(|w| w.slot == mi && w.comp == IMPORT_MARK));
        self.master.drop_held();
        self.mixes.iter_mut().for_each(|m| *m = TrackMix::default());
        for l in self.auto_lanes.iter_mut() {
            l.iter_mut().for_each(|t| *t = LaneTarget::None);
        }
        let base = if self.restoring() { None } else { baseline.map(baseline_states) };
        let p = plan(items, &self.desired, base.as_ref());
        for t in &p.clear {
            for (c, _) in self.desired[t.slot()].clone() {
                self.pin.on_load(t.slot(), &c, "");
            }
            self.detach(*t);
        }
        for slot in 0..DOC_SLOTS {
            self.desired[slot] = wanted_of(items, slot).into_iter().map(|c| (c.component, c.module)).collect();
        }
        let mut swapped: Vec<Target> = Vec::new();
        let epoch = match self.stage.promote(uuid) {
            Some(ready) => {
                for (t, b) in ready {
                    swapped.push(t);
                    self.install(b);
                }
                self.stage.epoch()
            }
            None => {
                let (e, dropped) = self.stage.begin(Mode::Commit, uuid, Vec::new());
                for d in dropped {
                    self.retire(d.inst);
                }
                e
            }
        };
        for (t, comps) in p.build {
            if !swapped.contains(&t) && !self.stage.covers(&t) {
                self.submit(epoch, t, comps, lfo_writes(items, t.slot()));
            }
        }
        for it in items {
            if it.slot < MOVY_CHAINS && !it.mix.is_empty() {
                if let Some(mix) = crate::parse_mix(&it.mix) {
                    self.set_mix(it.slot, mix);
                }
            }
        }
        /* Kept chains take their LFOs directly (an untouched instance); built
         * ones carry theirs in the spec. */
        for t in &p.keep {
            for (k, v) in lfo_writes(items, t.slot()) {
                match t {
                    Target::Master => self.master_param(&k, &v),
                    Target::Track(s) => self.set_param(*s, &k, &v),
                    Target::Bus(_) => {}
                }
            }
        }
        self.generation = self.generation.wrapping_add(1);
    }

    /// Build a Set ahead of its open. Refused while a commit is still landing.
    pub fn preload(&mut self, uuid: &str, items: &[Item], baseline: Option<&str>) -> bool {
        if self.loader.is_none() || self.restoring() {
            return false;
        }
        let base = baseline.map(baseline_states);
        let p = plan(items, &self.desired, base.as_ref());
        let (epoch, dropped) = self.stage.begin(Mode::Preload, uuid, Vec::new());
        for d in dropped {
            self.retire(d.inst);
        }
        for (t, comps) in p.build {
            self.submit(epoch, t, comps, lfo_writes(items, t.slot()));
        }
        true
    }

    /// Drop a preload (and what it built). A committed round is left alone.
    pub fn cancel_preload(&mut self) {
        if self.stage.is_preload() {
            for d in self.stage.cancel() {
                self.retire(d.inst);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chain_loader::{Built, BuildFn, Loader};
    use crate::ffi::plugin_api_v2_t;
    use core::ffi::c_void;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::{Duration, Instant};

    /* Which thread tore instances down: the point of the retire ring. */
    static DESTROYED_ON_CALLER: AtomicUsize = AtomicUsize::new(0);
    static DESTROYED: AtomicUsize = AtomicUsize::new(0);
    thread_local! { static IS_CALLER: std::cell::Cell<bool> = const { std::cell::Cell::new(false) }; }

    unsafe extern "C" fn fake_destroy(_i: *mut c_void) {
        DESTROYED.fetch_add(1, Ordering::SeqCst);
        if IS_CALLER.with(|c| c.get()) {
            DESTROYED_ON_CALLER.fetch_add(1, Ordering::SeqCst);
        }
    }

    fn api() -> &'static plugin_api_v2_t {
        Box::leak(Box::new(plugin_api_v2_t {
            api_version: 0, create_instance: None, destroy_instance: Some(fake_destroy),
            on_midi: None, set_param: None, get_param: None, get_error: None, render_block: None,
        }))
    }

    fn builder(delay_ms: u64) -> BuildFn {
        let a = api();
        Box::new(move |s| {
            std::thread::sleep(Duration::from_millis(delay_ms));
            let mut inst = ChainInstance::for_test(a);
            inst.set_inst_for_test((s.target.slot() + 1) as *mut c_void);
            let mods = s.comps.iter().map(|c| (c.component.clone(), c.module.clone())).collect();
            Built { epoch: s.epoch, target: s.target, inst: Some(inst), mods, continuous: false, ms: delay_ms as u32 }
        })
    }

    fn slots_with(delay_ms: u64) -> ChainSlots {
        IS_CALLER.with(|c| c.set(true));
        let mut s = ChainSlots::new();
        s.loader = Some(Loader::start(builder(delay_ms)));
        s
    }

    fn items(rows: &[(usize, &str)]) -> Vec<Item> {
        rows.iter().map(|(slot, m)| Item { slot: *slot, comp: "synth".into(), module: m.to_string(), ..Default::default() }).collect()
    }

    fn settle(s: &mut ChainSlots, until: impl Fn(&ChainSlots) -> bool) {
        let t0 = Instant::now();
        while !until(s) && t0.elapsed() < Duration::from_secs(5) {
            s.poll_loader();
            std::thread::sleep(Duration::from_millis(1));
        }
        assert!(until(s), "timed out");
    }

    #[test]
    fn a_plain_open_keeps_the_old_chain_until_the_new_one_is_built() {
        let mut s = slots_with(120);
        s.apply_set("A", &items(&[(0, "obxd")]), None);
        settle(&mut s, |s| s.slots[0].is_some());
        let first = s.slots[0].is_some();
        let t0 = Instant::now();
        s.apply_set("B", &items(&[(0, "dexed")]), None);
        assert!(t0.elapsed() < Duration::from_millis(30), "apply never waits for a load");
        assert!(first && s.slots[0].is_some(), "the old chain still sounds");
        assert!(s.restoring() && s.pending_loads() == 1, "the UI sees the set as not yet playable");
        settle(&mut s, |s| !s.restoring());
        assert_eq!(s.desired[0], vec![("synth".to_string(), "dexed".to_string())]);
    }

    #[test]
    fn the_old_instance_is_torn_down_by_the_worker_never_the_caller() {
        let before = DESTROYED.load(Ordering::SeqCst);
        let mut s = slots_with(5);
        s.apply_set("A", &items(&[(0, "a")]), None);
        settle(&mut s, |s| !s.restoring());
        s.apply_set("B", &items(&[(0, "b")]), None);
        settle(&mut s, |s| !s.restoring());
        let t0 = Instant::now();
        while DESTROYED.load(Ordering::SeqCst) == before && t0.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(DESTROYED.load(Ordering::SeqCst) > before, "the replaced chain is destroyed");
        assert_eq!(DESTROYED_ON_CALLER.load(Ordering::SeqCst), 0, "never on the audio thread");
    }

    #[test]
    fn a_finished_preload_swaps_in_inside_the_open_itself() {
        let mut s = slots_with(30);
        assert!(s.preload("B", &items(&[(0, "obxd"), (1, "dexed")]), None));
        assert_eq!(s.preload_status(), "B:0");
        assert!(s.slots[0].is_none(), "preloading touches nothing that sounds");
        settle(&mut s, |s| s.preload_ready_for("B"));
        assert_eq!(s.preload_status(), "B:1");
        assert!(s.slots[0].is_none() && s.slots[1].is_none());
        let t0 = Instant::now();
        s.apply_set("B", &items(&[(0, "obxd"), (1, "dexed")]), None);
        assert!(s.slots[0].is_some() && s.slots[1].is_some(), "swapped before apply returned");
        assert!(!s.restoring(), "nothing left to wait for");
        assert!(t0.elapsed() < Duration::from_millis(30), "{:?}", t0.elapsed());
        assert_eq!(s.preload_status(), "-");
    }

    #[test]
    fn opening_a_preload_before_it_finishes_swaps_the_rest_on_arrival() {
        let mut s = slots_with(60);
        s.preload("B", &items(&[(0, "a"), (1, "b"), (2, "c")]), None);
        s.apply_set("B", &items(&[(0, "a"), (1, "b"), (2, "c")]), None);
        assert!(s.restoring());
        settle(&mut s, |s| !s.restoring());
        assert!(s.slots[0].is_some() && s.slots[1].is_some() && s.slots[2].is_some());
    }

    #[test]
    fn a_second_preload_replaces_the_first_and_only_one_is_held() {
        let mut s = slots_with(10);
        s.preload("B", &items(&[(0, "a")]), None);
        settle(&mut s, |s| s.preload_ready_for("B"));
        s.preload("C", &items(&[(1, "z")]), None);
        assert_eq!(s.preload_status(), "C:0");
        settle(&mut s, |s| s.preload_ready_for("C"));
        s.apply_set("B", &items(&[(0, "a")]), None);
        assert!(s.restoring(), "B was dropped: opening it is a plain open that builds");
        settle(&mut s, |s| !s.restoring());
        s.cancel_preload();
        assert_eq!(s.preload_status(), "-");
    }

    #[test]
    fn the_audio_side_costs_microseconds_while_a_slow_build_runs() {
        let mut s = slots_with(300);
        s.apply_set("A", &items(&(0..8).map(|i| (i, "m")).collect::<Vec<_>>()), None);
        let t0 = Instant::now();
        for _ in 0..2000 {
            s.poll_loader();
        }
        let per_call_us = t0.elapsed().as_micros() as f64 / 2000.0;
        assert!(per_call_us < 50.0, "idle poll must stay cheap: {per_call_us} us");
        settle(&mut s, |s| !s.restoring());
    }

    #[test]
    fn without_a_loader_nothing_is_async() {
        let mut s = ChainSlots::new();
        assert!(!s.can_load_async() && !s.preload("B", &items(&[(0, "a")]), None));
    }
}
