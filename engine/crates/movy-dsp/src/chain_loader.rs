//! The chain loader: module loads happen HERE, never in the audio callback.
//!
//! A chain module load is a blocking `dlopen` plus a preset/sample read
//! (78-530 ms for a Set's worth, `briefs/07-CAMBIO-DE-SET.md`). The old path ran
//! it inside `set_param` on the audio thread, one per block. Now a worker
//! builds a COMPLETE instance off to the side (create, every component's module
//! and state, FX mode) and the audio thread only swaps a finished pointer in.
//!
//! Three lock-free `Ring`s, one producer and one consumer each:
//!   jobs   audio  -> worker   what to build
//!   done   worker -> audio    what was built
//!   retire audio  -> worker   the instance a swap replaced, so `destroy_instance`
//!                             and `dlclose` happen on the worker, not at the swap.
//! The old chain keeps sounding until its replacement is in `done`.

use crate::chain_host::{ChainHost, ChainInstance};
use crate::chain_slots::{master_index, send_index};
use crate::spsc::Ring;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{JoinHandle, Thread};
use std::time::{Duration, Instant};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Target {
    Track(usize),
    Bus(usize),
    Master,
}

impl Target {
    /// The slot in the shared document space.
    pub fn slot(self) -> usize {
        match self {
            Target::Track(s) => s,
            Target::Bus(b) => send_index(b),
            Target::Master => master_index(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompSpec {
    pub component: String,
    pub module: String,
    /// Module-preset blob, or empty.
    pub state: String,
}

/// One instance to build: everything its Set says about it.
#[derive(Clone, Debug)]
pub struct Spec {
    pub epoch: u32,
    pub target: Target,
    pub comps: Vec<CompSpec>,
    /// Plain param writes applied after the modules exist (the LFOs).
    pub writes: Vec<(String, String)>,
}

pub struct Built {
    pub epoch: u32,
    pub target: Target,
    /// `None` when the instance could not be created: the caller keeps the old one.
    pub inst: Option<ChainInstance>,
    pub mods: Vec<(String, String)>,
    pub continuous: bool,
    pub ms: u32,
}

pub type BuildFn = Box<dyn FnMut(Spec) -> Built + Send>;

pub struct Loader {
    jobs: Arc<Ring<Spec>>,
    done: Arc<Ring<Built>>,
    retire: Arc<Ring<ChainInstance>>,
    stop: Arc<AtomicBool>,
    thread: Thread,
    _join: JoinHandle<()>,
}

const RING: usize = 128;

impl Loader {
    pub fn start(mut build: BuildFn) -> Self {
        let jobs: Arc<Ring<Spec>> = Arc::new(Ring::new(RING));
        let done: Arc<Ring<Built>> = Arc::new(Ring::new(RING));
        let retire: Arc<Ring<ChainInstance>> = Arc::new(Ring::new(RING));
        let stop = Arc::new(AtomicBool::new(false));
        let (j, d, r, s) = (jobs.clone(), done.clone(), retire.clone(), stop.clone());
        let join = std::thread::Builder::new()
            .name("movy-chain-loader".into())
            .spawn(move || {
                crate::threads::leave_audio_core();
                loop {
                    while let Some(old) = r.pop() {
                        drop(old);
                    }
                    if let Some(spec) = j.pop() {
                        let mut b = build(spec);
                        while let Err(back) = d.push(b) {
                            b = back;
                            if s.load(Ordering::Relaxed) {
                                return;
                            }
                            std::thread::sleep(Duration::from_millis(2));
                        }
                        continue;
                    }
                    if s.load(Ordering::Relaxed) {
                        return;
                    }
                    std::thread::park_timeout(Duration::from_millis(25));
                }
            })
            .expect("chain loader thread");
        let thread = join.thread().clone();
        Self { jobs, done, retire, stop, thread, _join: join }
    }

    /// Audio side. `false` when the ring is full (the caller keeps the old chain).
    pub fn submit(&self, spec: Spec) -> bool {
        let ok = self.jobs.push(spec).is_ok();
        self.thread.unpark();
        ok
    }

    pub fn take(&self) -> Option<Built> {
        self.done.pop()
    }

    /// Hand a replaced instance to the worker. `Err` gives it back when full.
    pub fn retire(&self, inst: ChainInstance) -> Result<(), ChainInstance> {
        let r = self.retire.push(inst);
        self.thread.unpark();
        r
    }

    pub fn in_flight(&self) -> usize {
        self.jobs.len() + self.done.len()
    }
}

impl Drop for Loader {
    fn drop(&mut self) {
        /* Not joined: a build may be mid-dlopen and the caller may be the audio
         * thread. The worker sees the flag after its current job and exits. */
        self.stop.store(true, Ordering::Relaxed);
        self.thread.unpark();
    }
}

/// The real builder: `create_instance`, then each component's module and state.
pub fn host_builder(host: ChainHost, module_dir: String) -> BuildFn {
    Box::new(move |s: Spec| {
        let t0 = Instant::now();
        let mut mods = Vec::new();
        let mut continuous = false;
        let inst = host.create_instance(&module_dir).map(|mut inst| {
            for c in s.comps.iter().filter(|c| !c.module.is_empty()) {
                inst.set_param(&format!("{}:module", c.component), &c.module);
                if !c.state.is_empty() {
                    inst.set_param(&format!("{}:state", c.component), &c.state);
                }
                mods.push((c.component.clone(), c.module.clone()));
            }
            for (k, v) in &s.writes {
                inst.set_param(k, v);
            }
            match s.target {
                Target::Track(_) => inst.set_external_fx_mode(inst.supports_split()),
                _ => inst.set_external_fx_mode(true),
            }
            if matches!(s.target, Target::Bus(_)) {
                continuous = inst.fx_requires_continuous();
            }
            inst
        });
        Built { epoch: s.epoch, target: s.target, inst, mods, continuous,
                ms: t0.elapsed().as_millis() as u32 }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(epoch: u32, slot: usize) -> Spec {
        Spec { epoch, target: Target::Track(slot), comps: vec![], writes: vec![] }
    }

    #[test]
    fn the_worker_builds_off_thread_and_returns_in_order() {
        let main = std::thread::current().id();
        let l = Loader::start(Box::new(move |s| {
            assert_ne!(std::thread::current().id(), main, "never on the caller's thread");
            Built { epoch: s.epoch, target: s.target, inst: None, mods: vec![], continuous: false, ms: 0 }
        }));
        for i in 0..5 { assert!(l.submit(spec(7, i))); }
        let mut got = Vec::new();
        let t0 = Instant::now();
        while got.len() < 5 && t0.elapsed() < Duration::from_secs(5) {
            if let Some(b) = l.take() { got.push(b.target.slot()); } else { std::thread::yield_now(); }
        }
        assert_eq!(got, vec![0, 1, 2, 3, 4]);
    }

    #[test]
    fn submit_and_take_never_wait_for_a_slow_build() {
        let l = Loader::start(Box::new(|s| {
            std::thread::sleep(Duration::from_millis(300));
            Built { epoch: s.epoch, target: s.target, inst: None, mods: vec![], continuous: false, ms: 300 }
        }));
        let t0 = Instant::now();
        assert!(l.submit(spec(1, 0)));
        assert!(l.take().is_none());
        assert!(t0.elapsed() < Duration::from_millis(20),
                "the audio-side calls must not block on the load: {:?}", t0.elapsed());
    }
}
