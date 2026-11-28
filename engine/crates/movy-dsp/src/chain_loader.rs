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
                let mut reaper = Reaper::default();
                loop {
                    reaper.drain(&r);
                    if let Some(spec) = j.pop() {
                        let mut b = build(spec);
                        if let Some(inst) = b.inst.as_mut() {
                            reaper.register(inst, b.mods.iter().map(|(_, m)| m.clone()).collect());
                        }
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

/// Worker-side destruction policy for retired instances.
///
/// A module's `.so` keeps the host-API pointer of the NEWEST instance it was
/// initialised with (obxd: `g_host`, logged through in `destroy_instance`), and
/// that struct is freed with the chain instance that owns it. So the newest
/// live instance of a module must outlive every older one: it is parked until
/// it is the only live instance of each of its modules. Retired instances are
/// processed oldest first, so a batch that retires them all unwinds in order.
#[derive(Default)]
struct Reaper {
    /// module -> creation `seq` of every live (built, not yet destroyed) instance.
    live: std::collections::HashMap<String, Vec<u64>>,
    parked: Vec<ChainInstance>,
}

impl Reaper {
    /// A freshly built instance, with the modules it loaded.
    fn register(&mut self, inst: &mut ChainInstance, mods: Vec<String>) {
        for m in &mods {
            self.live.entry(m.clone()).or_default().push(inst.seq());
        }
        inst.set_mods(mods);
    }

    fn blocked(&self, inst: &ChainInstance) -> bool {
        let me = inst.seq();
        inst.mods().iter().any(|m| {
            self.live.get(m).is_some_and(|v| v.iter().any(|&s| s < me) && v.iter().all(|&s| s <= me))
        })
    }

    /// Take retired instances in, then destroy whatever is allowed to go.
    fn retire(&mut self, batch: Vec<ChainInstance>) {
        self.parked.extend(batch);
        self.parked.sort_by_key(|i| i.seq());
        let mut i = 0;
        while i < self.parked.len() {
            if self.blocked(&self.parked[i]) {
                i += 1;
                continue;
            }
            let inst = self.parked.remove(i);
            for m in inst.mods() {
                if let Some(v) = self.live.get_mut(m) {
                    v.retain(|&s| s != inst.seq());
                }
            }
            drop(inst);
            // Destroying one can unblock an older-position entry: rescan.
            i = 0;
        }
    }

    fn drain(&mut self, r: &Ring<ChainInstance>) {
        let mut batch = Vec::new();
        while let Some(old) = r.pop() {
            batch.push(old);
        }
        if batch.is_empty() {
            return;
        }
        std::thread::sleep(Duration::from_millis(5));
        while let Some(old) = r.pop() {
            batch.push(old);
        }
        self.retire(batch);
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
    use crate::ffi::plugin_api_v2_t;
    use core::ffi::c_void;
    use std::sync::Mutex;

    static ORDER: Mutex<Vec<usize>> = Mutex::new(Vec::new());

    unsafe extern "C" fn note_destroy(i: *mut c_void) {
        ORDER.lock().unwrap().push(i as usize);
    }

    fn mk(api: &'static plugin_api_v2_t, tag: usize, module: &str, r: &mut Reaper) -> ChainInstance {
        let mut c = ChainInstance::for_test(api);
        c.set_inst_for_test(tag as *mut c_void);
        r.register(&mut c, vec![module.to_string()]);
        c
    }

    fn fake_api() -> &'static plugin_api_v2_t {
        Box::leak(Box::new(plugin_api_v2_t {
            api_version: 0, create_instance: None, destroy_instance: Some(note_destroy),
            on_midi: None, set_param: None, get_param: None, get_error: None, render_block: None,
        }))
    }

    fn order() -> Vec<usize> {
        ORDER.lock().unwrap().clone()
    }

    /* obxd SIGSEGV: its `g_host` lives inside the newest instance. The tag
     * ranges keep these tests independent (ORDER is shared): each uses its own. */
    #[test]
    fn newest_retired_alone_is_deferred() {
        let (api, mut r) = (fake_api(), Reaper::default());
        let a = mk(api, 1001, "obxd", &mut r);
        let b = mk(api, 1002, "obxd", &mut r);
        r.retire(vec![b]);
        assert!(!order().contains(&1002), "the newest waits while an older one lives");
        assert_eq!(r.parked.len(), 1);
        let _keep = a;
    }

    #[test]
    fn older_retired_later_destroys_both_old_first() {
        let (api, mut r) = (fake_api(), Reaper::default());
        let a = mk(api, 2001, "obxd", &mut r);
        let b = mk(api, 2002, "obxd", &mut r);
        r.retire(vec![b]);
        r.retire(vec![a]);
        let o: Vec<usize> = order().into_iter().filter(|t| (2001..2003).contains(t)).collect();
        assert_eq!(o, vec![2001, 2002]);
        assert!(r.parked.is_empty());
    }

    #[test]
    fn interleaved_retires_never_free_the_newest_first() {
        let (api, mut r) = (fake_api(), Reaper::default());
        let a = mk(api, 3001, "obxd", &mut r);
        let b = mk(api, 3002, "obxd", &mut r);
        let c = mk(api, 3003, "obxd", &mut r);
        let other = mk(api, 3009, "moog", &mut r);
        r.retire(vec![c, other]);           // newest parked; moog is alone, goes
        r.retire(vec![a]);                   // oldest goes; b still lives
        r.retire(vec![b]);                   // now b, then c
        let o: Vec<usize> = order().into_iter().filter(|t| (3001..3010).contains(t)).collect();
        assert_eq!(o, vec![3009, 3001, 3002, 3003]);
    }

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
